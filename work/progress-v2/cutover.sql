-- Only after locking the source, comparing it with a verified backup in the
-- same transaction, and successfully replaying every archived log off-site.
do $$begin
 if exists(select from ielts_v2.inventory where archived<>head_seq) or
 (select count(*) from ielts_v2.inventory where head_seq>0)<>(select count(*) from public.user_data)
 then raise exception 'archive required';end if;
end$$;
revoke all on public.user_progress_ops,public.user_sync_state,public.user_data from public,anon,authenticated;
-- Keep the anonymous uptime probe empty. Deny authenticated legacy reads explicitly.
grant select(user_id) on public.user_data to anon;
revoke all on function public.push_progress_ops(jsonb) from public,anon,authenticated;
create function ielts_v2.closed() returns trigger language plpgsql set search_path=pg_catalog as $$
begin raise exception 'upgrade_required' using errcode='42501';end$$;
revoke all on function ielts_v2.closed() from public,anon,authenticated;
create trigger frozen_snapshot before insert or update on public.user_data for each statement execute function ielts_v2.closed();
create trigger frozen_ops before insert or update on public.user_progress_ops for each statement execute function ielts_v2.closed();
grant execute on function ielts_v2.exchange(int,text,uuid,bigint,bigint,jsonb) to authenticated;
create function public.sync_progress_v2(p_version integer,p_action text,p_epoch uuid default null,
 p_after bigint default 0,p_until bigint default null,p_ops jsonb default '[]')
 returns jsonb language sql security invoker set search_path='' as $$
 select ielts_v2.exchange(p_version,p_action,p_epoch,p_after,p_until,p_ops)
$$;
revoke all on function public.sync_progress_v2(integer,text,uuid,bigint,bigint,jsonb) from public,anon;
grant execute on function public.sync_progress_v2(integer,text,uuid,bigint,bigint,jsonb) to authenticated;
notify pgrst,'reload schema';
