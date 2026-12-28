-- Optional operational rollback. Stop only background compaction. No data,
-- reader, session, receipt, sequence or RPC changes. Wait for any already
-- active maintenance transaction to finish before inspecting the result.
-- Reapply cloud-only.sql atomically to resume.
create or replace function ielts_v2.tick() returns int language sql
set search_path=pg_catalog,pg_temp as $$select 0$$;
revoke all on function ielts_v2.tick() from public,anon,authenticated;
