lock table ielts_v2.stage in access exclusive mode;
revoke insert on ielts_v2.stage from ielts_archiver;
do $$
begin
 if exists(select from ielts_v2.members) then raise exception 'cannot rerun';end if;
 if exists(select from ielts_v2.stage s full join
    (select * from public.user_data d where not exists(select from public.user_progress_ops o where o.user_id=d.user_id)) d
    using(user_id) where d.user_id is null or s.user_id is null or
    (data?'_progress' and data->'_progress' is distinct from meta) or
    meta->>'version' is distinct from '1' or octet_length(meta::text)>4194304) then raise exception 'stage mismatch';end if;
end$$;
insert into ielts_v2.members select id from auth.users where deleted_at is null;
insert into ielts_v2.cut(uid) select id from ielts_v2.members;
insert into ielts_v2.user_progress_ops(user_id,seq,op_id,kind,payload,created_at)
 select user_id,seq,op_id,kind,payload,created_at from public.user_progress_ops;
insert into ielts_v2.user_progress_ops(user_id,seq,op_id,kind,payload)
 select user_id,1,'initial-v2-'||user_id,'bootstrap',meta from ielts_v2.stage;
insert into ielts_v2.user_sync_state(user_id,head_seq)
 select m.id,coalesce(max(o.seq),0) from ielts_v2.members m left join ielts_v2.user_progress_ops o on o.user_id=m.id group by m.id;
do $$begin
 if exists(select from ielts_v2.user_sync_state s where head_seq<>(select count(*) from ielts_v2.user_progress_ops o where s.user_id=o.user_id))
 or exists(select user_id,seq,op_id,kind,payload,created_at from public.user_progress_ops except select user_id,seq,op_id,kind,payload,created_at from ielts_v2.user_progress_ops)
 then raise exception 'log mismatch';end if;
end$$;
drop table ielts_v2.stage;
