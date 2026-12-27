-- Phase 1. Private versioned progress log. No old endpoint changes here.
create table ielts_v2.members(id uuid primary key references auth.users(id) on delete cascade);
alter table ielts_v2.members enable row level security;
create table ielts_v2.cut(uid uuid primary key references ielts_v2.members on delete cascade,
 epoch uuid not null default gen_random_uuid(), archived bigint not null default 0 check(archived>=0));
alter table ielts_v2.cut enable row level security;
create table ielts_v2.receipts(uid uuid references ielts_v2.members on delete cascade, first_seq bigint,ids text[] not null,primary key(uid,first_seq));
alter table ielts_v2.receipts enable row level security;
CREATE TABLE IF NOT EXISTS ielts_v2.user_sync_state (
  user_id UUID PRIMARY KEY REFERENCES ielts_v2.members(id) ON DELETE CASCADE,
  head_seq BIGINT NOT NULL DEFAULT 0 CHECK (head_seq >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE ielts_v2.user_sync_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_sync_state_select_own" ON ielts_v2.user_sync_state;
DROP POLICY IF EXISTS "user_sync_state_insert_own" ON ielts_v2.user_sync_state;
DROP POLICY IF EXISTS "user_sync_state_update_own" ON ielts_v2.user_sync_state;

CREATE POLICY "user_sync_state_select_own"
  ON ielts_v2.user_sync_state FOR SELECT
  USING (auth.uid() = user_id);

-- 2. Append-only idempotent operation log ordered by per-user monotonic seq
CREATE TABLE IF NOT EXISTS ielts_v2.user_progress_ops (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES ielts_v2.members(id) ON DELETE CASCADE,
  seq BIGINT NOT NULL CHECK (seq > 0),
  op_id TEXT NOT NULL CHECK (char_length(op_id) BETWEEN 1 AND 200 AND op_id = btrim(op_id)),
  kind TEXT NOT NULL CHECK (kind IN ('delta', 'replace', 'bootstrap')),
  payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT user_progress_ops_uid_op_key UNIQUE (user_id, op_id),
  CONSTRAINT user_progress_ops_uid_seq_key UNIQUE (user_id, seq)
);

ALTER TABLE ielts_v2.user_progress_ops ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION ielts_v2.push_progress_ops(p_ops JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  old_ids text[];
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
    FROM ielts_v2.user_sync_state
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

  INSERT INTO ielts_v2.user_sync_state (user_id, head_seq)
  VALUES (v_uid, 0)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT head_seq INTO v_head
  FROM ielts_v2.user_sync_state
  WHERE user_id = v_uid
  FOR UPDATE;

  select array_agg(v) into old_ids from
    (select value->>'op_id' v from jsonb_array_elements(p_ops)) q
    where exists(select 1 from ielts_v2.receipts r where r.uid=v_uid and v=any(r.ids));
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
    FROM ielts_v2.user_progress_ops
    WHERE user_id = v_uid AND op_id = v_op_id;

    IF v_existing_seq IS NOT NULL OR v_op_id=ANY(old_ids) THEN
      IF NOT (v_op_id = ANY(v_acked)) THEN
        v_acked := array_append(v_acked, v_op_id);
      END IF;
      CONTINUE;
    END IF;

    v_head := v_head + 1;

    INSERT INTO ielts_v2.user_progress_ops (user_id, seq, op_id, kind, payload)
    VALUES (v_uid, v_head, v_op_id, v_kind, v_payload);

    IF v_min_new_seq IS NULL OR v_head < v_min_new_seq THEN
      v_min_new_seq := v_head;
    END IF;
    IF v_max_new_seq IS NULL OR v_head > v_max_new_seq THEN
      v_max_new_seq := v_head;
    END IF;
    v_acked := array_append(v_acked, v_op_id);
  END LOOP;

  UPDATE ielts_v2.user_sync_state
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

REVOKE ALL ON FUNCTION ielts_v2.push_progress_ops(JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION ielts_v2.push_progress_ops(JSONB) FROM authenticated;
create table ielts_v2.segment(
 uid uuid references ielts_v2.members on delete cascade,
 first_seq bigint not null,last_seq bigint not null, body text not null, checksum bytea not null,
 primary key(uid,last_seq),unique(uid,first_seq),check(last_seq>=first_seq));
alter table ielts_v2.segment enable row level security;
revoke all on ielts_v2.segment from public,anon,authenticated;
create function ielts_v2.advance(u uuid, batch int default 1000, keep int default 200)
returns bigint language plpgsql set search_path=pg_catalog,ielts_v2,pg_temp as $$
declare h bigint; prev bigint; stop_at bigint; packed text; pack jsonb; unpack jsonb; nr int;
begin
 if batch not between 1 and 2000 or keep<1 then raise exception 'unsafe batch';end if;
 if not pg_try_advisory_xact_lock(8163,hashtext(u::text)) then return -1;end if;
 select head_seq into strict h from user_sync_state where user_id=u;
 select coalesce(max(last_seq),0) into prev from segment where uid=u;
 if h-prev<batch+keep then return prev;end if;
 -- Never retire even one operation until a durable off-database export covers it.
 if not exists(select from cut where uid=u and archived>=prev+batch) then return -1;end if;
 stop_at:=prev+batch;
 if prev>0 and not exists(select from segment where uid=u and last_seq=prev and sha256(convert_to(body,'UTF8'))=checksum) then raise exception 'bad segment';end if;
 select count(*) into nr from user_progress_ops where user_id=u and seq>prev and seq<=stop_at;
 if nr<>batch then raise exception 'source gap'; end if;
 select coalesce(jsonb_object_agg(w,i::text),'{}'),coalesce(jsonb_object_agg(i::text,w),'{}') into pack,unpack from (
 select w,row_number() over(order by w) i from (
 select distinct jsonb_object_keys(c.value->'writers') w from user_progress_ops o cross join lateral jsonb_each(payload->'counters') c where user_id=u and seq>prev and seq<=stop_at
 ) uniq) indexed;
 with src as materialized (
 select payload b from user_progress_ops where user_id=u and seq>prev and seq<=stop_at
 ), cells as (
 select e.key k,e.value v,dense_rank() over(partition by e.key order by (e.value->'clock'->>0)::bigint desc,(e.value->'clock'->>1)::bigint desc,(e.value->'clock'->>2) collate "C" desc) pos
 from src cross join lateral jsonb_each(b->'cells') e
 ), ctr as (
 select e.key k,e.value->'base' base,e.value->'writers' writers,
 dense_rank() over(partition by e.key order by (e.value#>>'{base,clock,0}')::bigint desc,(e.value#>>'{base,clock,1}')::bigint desc,(e.value#>>'{base,clock,2}') collate "C" desc) pos
 from src cross join lateral jsonb_each(b->'counters') e
 ), bases as (
 -- Equal epochs follow ProgressState.mergeCounter, including re-learning after a reset.
 select k,jsonb_build_object('clock',base->'clock','value',max((base->>'value')::bigint))
    || case when bool_or(base?'deleted') then jsonb_build_object('deleted',bool_and(coalesce((base->>'deleted')::boolean,false))) else '{}'::jsonb end bv
 from ctr where pos=1 group by k,base->'clock'
 ), writers as (
 select k,jsonb_object_agg(w,v) vals from (
 select k,t.key w,max(t.value::bigint) v from ctr cross join lateral jsonb_each_text(writers) t where pos=1 group by k,t.key
 ) x group by k
 ), items as (
 select distinct 0 typ,k,v from cells where pos=1
 union all select 1,k,jsonb_build_object('base',bv,'writers',coalesce(vals,'{}')) from bases left join writers using(k)

 ), uniq as (select typ,k,v,count(*) over(partition by typ,k) copies from items),
 compact as (
 select k,typ,copies,
 case when typ=0 then v else
 (select jsonb_object_agg(pack->>w.key,w.value) from jsonb_each(v->'writers') w) end writers,v
 from uniq
 ), encoded as (
 select k,typ,copies,
 case when typ=1 then
 case when v->'base'='{"clock":[0,0,"legacy"],"value":0,"deleted":false}'::jsonb then jsonb_build_array(coalesce(writers,'{}'))
 else jsonb_build_array(coalesce(writers,'{}'),v->'base') end
 when v->'deleted'='false'::jsonb and pack ? (v#>>'{clock,2}') and v-'value'-'deleted'-'clock'='{}'::jsonb
 then jsonb_build_array(v->'value',v#>'{clock,0}',v#>'{clock,1}',pack->(v#>>'{clock,2}'))
 else v end val from compact
 )
 select case when max(copies)=1 then jsonb_build_object('d',unpack,
 'cells',coalesce(jsonb_object_agg(k,val) filter(where typ=0),'{}'),
 'counters',coalesce(jsonb_object_agg(k,val) filter(where typ=1),'{}'))::text end into packed from encoded;
 if packed is null or octet_length(packed)>4194304 then raise exception 'ambiguous or oversize';end if;
 insert into segment values(u,prev+1,stop_at,packed,sha256(convert_to(packed,'UTF8')));
 insert into receipts select u,min(seq),array_agg(op_id order by seq) from user_progress_ops
 where user_id=u and seq>prev and seq<=stop_at group by (seq-prev-1)/500;
 -- Serialize only the final prune with push, preventing a retry from missing both records.
 if not pg_try_advisory_xact_lock(hashtext('ielts_ops:'||u::text),hashtext('seq:'||reverse(u::text))) then raise exception 'writer busy' using errcode='55P03';end if;
 delete from user_progress_ops where user_id=u and seq<=prev;
 return stop_at;
end$$;
revoke all on function ielts_v2.advance(uuid,int,int) from public,anon,authenticated;
-- One account per transaction. A blocked account must not starve others.
create table ielts_v2.deferred(uid uuid primary key references ielts_v2.members on delete cascade, retry_at timestamptz not null, reason text not null);
alter table ielts_v2.deferred enable row level security;
revoke all on ielts_v2.deferred from public,anon,authenticated;
create or replace function ielts_v2.read_segments(p_after bigint,p_until bigint) returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 with candidates as materialized (
 select first_seq,last_seq,body,checksum from ielts_v2.segment where uid=auth.uid() and last_seq>p_after and last_seq<=p_until order by last_seq limit 5
 ), bounded as (
 select *,sum(octet_length(body)) over(order by last_seq) bytes from candidates)
 select coalesce(jsonb_agg(jsonb_build_object('lo',first_seq,'hi',last_seq,'wire',1,'body',replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(body,'~','~~'),'[\"stats\",\"','~0'),'[\"notebook\",\"','~1'),'[\"review\",\"','~2'),'\",\"seen\"]','~3'),'\",\"wrong\"]','~4'),'\",\"correct\"]','~5'),'\",\"count\"]','~6'),'\",\"last\"]','~7'),'{"int": ','~8'),', "last": "','~9'),'", "next": "','~a'),'", "lapses": ','~b'),'": [{','~c'),'": [','~d'),', ','~e'),'": ','~f'),'sha',encode(checksum,'hex')) order by last_seq),'[]')
 from bounded where bytes<=1600000 or first_seq<=p_after+1
$$;
create or replace function ielts_v2.advance_small(u uuid) returns bigint language sql set search_path=pg_catalog as $$select ielts_v2.advance(u,500,200)$$;
revoke all on function ielts_v2.advance_small(uuid) from public,anon,authenticated;
create or replace function ielts_v2.tick() returns int language plpgsql
set search_path=pg_catalog,ielts_v2,pg_temp as $$
declare a uuid; done bigint;
begin
 select s.user_id into a from user_sync_state s
 left join deferred d on s.user_id=d.uid
 cross join lateral (select coalesce(max(last_seq),0) cut from segment where uid=s.user_id) f
 where s.head_seq-cut>=700 and exists(select from ielts_v2.cut c where c.uid=s.user_id and c.archived>=f.cut+500) and (d.uid is null or d.retry_at<=now())
 order by s.head_seq-cut desc,s.updated_at limit 1;
 if a is null then return 0;end if;
 begin
  done:=advance_small(a);
  if done<0 then return 0;end if;
  delete from deferred where uid=a;
  return 1;
 exception when others then
  insert into deferred values(a,now()+interval '1 minute',sqlstate)
  on conflict(uid) do update set retry_at=excluded.retry_at,reason=excluded.reason;
  return -1;
 end;
end$$;
revoke all on function ielts_v2.tick() from public,anon,authenticated;
alter table ielts_v2.user_progress_ops set (autovacuum_vacuum_threshold=500,autovacuum_vacuum_scale_factor=0.04);
-- Keep private tables out of both versions of the Data API.
revoke all on all tables in schema ielts_v2 from public,anon,authenticated;
revoke all on all functions in schema ielts_v2 from public,anon,authenticated;
grant usage on schema ielts_v2 to authenticated;
create or replace function ielts_v2.exchange(p_version int,p_action text,p_epoch uuid default null,p_after bigint default 0,
 p_until bigint default null,p_ops jsonb default '[]') returns jsonb language plpgsql security definer
 set search_path=pg_catalog,ielts_v2,pg_temp as $$
declare u uuid:=auth.uid(); e uuid; h bigint; result jsonb;
begin
 if u is null or p_version is distinct from 2 then raise exception 'upgrade_required' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtext('ielts_ops:'||u::text),hashtext('seq:'||reverse(u::text)));
 if p_action='status' and not exists(select from members where id=u) then
  insert into members values(u);
  insert into cut(uid) values(u);
  insert into user_sync_state(user_id) values(u);
 end if;
 select epoch,head_seq into strict e,h from cut join user_sync_state on uid=user_id where uid=u;
 if p_action='status' then return jsonb_build_object('epoch',e,'head',h);end if;
 if p_epoch is distinct from e or p_after is null or p_after<0 or p_after>h then raise exception 'replay_required';end if;
 if p_action='pull' then
   select coalesce(jsonb_agg(to_jsonb(x) order by seq),'[]') into result from
    (select seq,op_id,kind,payload from user_progress_ops where user_id=u and seq>p_after order by seq limit 200) x;
 elsif p_action='segments' and p_until<=h then result:=read_segments(p_after,p_until);
 elsif p_action='known' and jsonb_array_length(p_ops)<=200 then
   select coalesce(jsonb_agg(id),'[]') into result from jsonb_array_elements_text(p_ops) t(id)
   where exists(select from user_progress_ops where user_id=u and op_id=t.id)
    or exists(select from receipts where uid=u and t.id=any(ids));
 elsif p_action='push' then
   if p_after<>h then raise exception 'stale_head';end if;
   result:=push_progress_ops(p_ops);
 else raise exception 'invalid_request';end if;
 return result;
end$$;
revoke all on function ielts_v2.exchange(int,text,uuid,bigint,bigint,jsonb) from public,anon;
revoke all on function ielts_v2.exchange(int,text,uuid,bigint,bigint,jsonb) from authenticated;
-- Never grant a client direct access to progress rows.
create view ielts_v2.inventory as
 select uid,epoch,archived,head_seq from ielts_v2.cut join ielts_v2.user_sync_state on user_id=uid;
create view ielts_v2.stream as
 select user_id,seq,op_id,kind,payload,created_at from ielts_v2.user_progress_ops;
revoke all on ielts_v2.inventory,ielts_v2.stream from public,anon,authenticated;
grant select on ielts_v2.inventory,ielts_v2.stream to ielts_archiver;
create function ielts_v2.confirm_export(u uuid,e uuid,lo bigint,hi bigint,checksum text)
 returns void language plpgsql security definer set search_path=pg_catalog,ielts_v2,pg_temp as $$
declare digest text;n bigint;
begin
 if not exists(select from cut where uid=u and epoch=e and archived=lo-1) or hi<lo or hi-lo>=200 then raise exception 'archive cursor';end if;
 select count(*),encode(sha256(convert_to(jsonb_agg(to_jsonb(t) order by seq)::text,'UTF8')),'hex') into n,digest from stream t where user_id=u and seq between lo and hi;
 if n<>hi-lo+1 or digest is distinct from checksum then raise exception 'archive integrity';end if;
 update cut set archived=hi where uid=u and epoch=e and archived=lo-1;
 if not found then raise exception 'archive changed';end if;
end$$;
revoke all on function ielts_v2.confirm_export(uuid,uuid,bigint,bigint,text) from public,anon,authenticated;
grant execute on function ielts_v2.confirm_export(uuid,uuid,bigint,bigint,text) to ielts_archiver;
