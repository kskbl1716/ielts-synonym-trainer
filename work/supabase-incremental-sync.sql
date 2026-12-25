-- Stage 3B: Incremental CRDT Cloud Sync Migration for Supabase
-- Run once in Supabase Dashboard -> SQL Editor. Safe to re-run (idempotent).
-- Keeps existing public.user_data table intact for backward compatibility & bootstrap.

-- 1. Per-user monotonic sequence state (written exclusively by SECURITY DEFINER RPC)
CREATE TABLE IF NOT EXISTS public.user_sync_state (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  head_seq BIGINT NOT NULL DEFAULT 0 CHECK (head_seq >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.user_sync_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_sync_state_select_own" ON public.user_sync_state;
DROP POLICY IF EXISTS "user_sync_state_insert_own" ON public.user_sync_state;
DROP POLICY IF EXISTS "user_sync_state_update_own" ON public.user_sync_state;

CREATE POLICY "user_sync_state_select_own"
  ON public.user_sync_state FOR SELECT
  USING (auth.uid() = user_id);

-- 2. Append-only idempotent operation log ordered by per-user monotonic seq
CREATE TABLE IF NOT EXISTS public.user_progress_ops (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  seq BIGINT NOT NULL CHECK (seq > 0),
  op_id TEXT NOT NULL CHECK (char_length(op_id) BETWEEN 1 AND 200 AND op_id = btrim(op_id)),
  kind TEXT NOT NULL CHECK (kind IN ('delta', 'replace', 'bootstrap')),
  payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT user_progress_ops_uid_op_key UNIQUE (user_id, op_id),
  CONSTRAINT user_progress_ops_uid_seq_key UNIQUE (user_id, seq)
);

CREATE INDEX IF NOT EXISTS user_progress_ops_user_seq_idx
  ON public.user_progress_ops (user_id, seq);

ALTER TABLE public.user_progress_ops ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_progress_ops_select_own" ON public.user_progress_ops;
DROP POLICY IF EXISTS "user_progress_ops_insert_own" ON public.user_progress_ops;

CREATE POLICY "user_progress_ops_select_own"
  ON public.user_progress_ops FOR SELECT
  USING (auth.uid() = user_id);

-- Direct client INSERT/UPDATE/DELETE blocked; all writes must pass push_progress_ops validation.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.user_sync_state FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.user_progress_ops FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.user_sync_state TO authenticated;
GRANT SELECT ON TABLE public.user_progress_ops TO authenticated;

-- 3. Idempotent batch push RPC (SECURITY DEFINER so clients cannot forge seq/head_seq directly):
-- Serializes only within the same auth.uid() via 64-bit advisory lock so
-- concurrent devices never produce PostgreSQL MVCC visibility gaps in seq.
CREATE OR REPLACE FUNCTION public.push_progress_ops(p_ops JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_head BIGINT := 0;
  v_item JSONB;
  v_op_id TEXT;
  v_kind TEXT;
  v_payload JSONB;
  v_existing_seq BIGINT;
  v_min_new_seq BIGINT := NULL;
  v_max_new_seq BIGINT := NULL;
  v_acked TEXT[] := ARRAY[]::TEXT[];
  v_payload_bytes INTEGER;
  v_total_bytes INTEGER := 0;
  v_top_key TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  IF p_ops IS NULL OR jsonb_typeof(p_ops) <> 'array' THEN
    RAISE EXCEPTION 'p_ops must be a JSON array' USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_ops) = 0 THEN
    SELECT COALESCE(head_seq, 0) INTO v_head
    FROM public.user_sync_state
    WHERE user_id = v_uid;
    RETURN jsonb_build_object(
      'head_seq', COALESCE(v_head, 0),
      'min_new_seq', NULL,
      'max_new_seq', NULL,
      'acked', '[]'::JSONB
    );
  END IF;

  IF jsonb_array_length(p_ops) > 200 THEN
    RAISE EXCEPTION 'p_ops batch limit exceeded (max 200)' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext('ielts_ops:' || v_uid::text),
    hashtext('seq:' || reverse(v_uid::text))
  );

  INSERT INTO public.user_sync_state (user_id, head_seq)
  VALUES (v_uid, 0)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT head_seq INTO v_head
  FROM public.user_sync_state
  WHERE user_id = v_uid
  FOR UPDATE;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_ops) AS value
  LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'each op must be a JSON object' USING ERRCODE = '22023';
    END IF;

    v_op_id := v_item->>'op_id';
    v_kind := COALESCE(v_item->>'kind', '');
    v_payload := v_item->'payload';

    IF v_op_id IS NULL OR v_op_id <> btrim(v_op_id) OR char_length(v_op_id) < 1 OR char_length(v_op_id) > 200 THEN
      RAISE EXCEPTION 'invalid op_id' USING ERRCODE = '22023';
    END IF;

    IF v_kind NOT IN ('delta', 'replace', 'bootstrap') THEN
      RAISE EXCEPTION 'invalid op kind: %', v_kind USING ERRCODE = '22023';
    END IF;

    IF v_payload IS NULL OR jsonb_typeof(v_payload) <> 'object' THEN
      RAISE EXCEPTION 'invalid op payload for %', v_op_id USING ERRCODE = '22023';
    END IF;

    IF NOT (v_payload ? 'cells') OR jsonb_typeof(v_payload->'cells') <> 'object'
       OR NOT (v_payload ? 'counters') OR jsonb_typeof(v_payload->'counters') <> 'object' THEN
      RAISE EXCEPTION 'invalid payload cells/counters for %', v_op_id USING ERRCODE = '22023';
    END IF;

    IF (v_payload ? 'version') AND (jsonb_typeof(v_payload->'version') <> 'number' OR (v_payload->'version')::text IS DISTINCT FROM '1') THEN
      RAISE EXCEPTION 'invalid payload version for %', v_op_id USING ERRCODE = '22023';
    END IF;

    FOR v_top_key IN SELECT jsonb_object_keys(v_payload)
    LOOP
      IF v_top_key NOT IN ('version', 'cells', 'counters') THEN
        RAISE EXCEPTION 'unexpected payload key % for %', v_top_key, v_op_id USING ERRCODE = '22023';
      END IF;
    END LOOP;

    IF v_kind IN ('replace', 'bootstrap') AND (v_payload->>'version' IS DISTINCT FROM '1') THEN
      RAISE EXCEPTION 'replace/bootstrap payload requires version=1' USING ERRCODE = '22023';
    END IF;

    v_payload_bytes := octet_length(v_payload::text);
    IF v_payload_bytes > 4194304 THEN
      RAISE EXCEPTION 'op payload exceeds 4MB limit' USING ERRCODE = '22023';
    END IF;
    v_total_bytes := v_total_bytes + v_payload_bytes;
    IF v_total_bytes > 8388608 THEN
      RAISE EXCEPTION 'batch payload exceeds 8MB limit' USING ERRCODE = '22023';
    END IF;

    SELECT seq INTO v_existing_seq
    FROM public.user_progress_ops
    WHERE user_id = v_uid AND op_id = v_op_id;

    IF v_existing_seq IS NOT NULL THEN
      IF NOT (v_op_id = ANY(v_acked)) THEN
        v_acked := array_append(v_acked, v_op_id);
      END IF;
      CONTINUE;
    END IF;

    v_head := v_head + 1;

    INSERT INTO public.user_progress_ops (user_id, seq, op_id, kind, payload)
    VALUES (v_uid, v_head, v_op_id, v_kind, v_payload);

    IF v_min_new_seq IS NULL OR v_head < v_min_new_seq THEN
      v_min_new_seq := v_head;
    END IF;
    IF v_max_new_seq IS NULL OR v_head > v_max_new_seq THEN
      v_max_new_seq := v_head;
    END IF;
    v_acked := array_append(v_acked, v_op_id);
  END LOOP;

  UPDATE public.user_sync_state
  SET head_seq = v_head, updated_at = now()
  WHERE user_id = v_uid;

  RETURN jsonb_build_object(
    'head_seq', v_head,
    'min_new_seq', v_min_new_seq,
    'max_new_seq', v_max_new_seq,
    'acked', to_jsonb(v_acked)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.push_progress_ops(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.push_progress_ops(JSONB) TO authenticated;
