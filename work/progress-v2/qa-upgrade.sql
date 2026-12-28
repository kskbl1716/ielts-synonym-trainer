-- Use qa-cloud.sh only. The throwaway server has no other databases in use.
create role authenticated;
create role anon;
create role ielts_archiver;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as
  'select current_setting(''request.jwt.claim.sub'',true)::uuid';
grant usage on schema auth to authenticated;
create schema ielts_v2;
revoke all on schema ielts_v2 from public,anon,authenticated;
\ir protocol.sql
grant execute on function ielts_v2.exchange(int,text,uuid,bigint,bigint,jsonb) to authenticated;

create schema fixture;
insert into auth.users select md5('lab'||i)::uuid from generate_series(1,2) i;
insert into ielts_v2.members select id from auth.users;
insert into ielts_v2.user_sync_state(user_id) select id from auth.users;
insert into ielts_v2.cut(uid) select id from auth.users;
create function fixture.feed(i int,n int) returns void language plpgsql as $$
declare u uuid:=md5('lab'||i)::uuid; lo bigint;
begin
 select head_seq into strict lo from ielts_v2.user_sync_state where user_id=u;
 insert into ielts_v2.user_progress_ops(user_id,seq,op_id,kind,payload)
 select u,g,'op-'||g,'delta',
     jsonb_build_object('cells','{}'::jsonb,'counters',
       (select jsonb_object_agg('["stats","word-'||g||'","'||field||'"]',
        jsonb_build_object('base','{"clock":[0,0,"legacy"],"value":0,"deleted":false}'::jsonb,
                           'writers',jsonb_build_object('tab-'||md5('lab1')::uuid::text,1)))
        from (values ('seen'),('correct')) f(field)))
 from generate_series(lo+1,n) g;
 update ielts_v2.user_sync_state set head_seq=n where user_id=u;
end$$;

-- Real old format and export gate. Roll back only the fixtures at the end.
begin;
select fixture.feed(1,1500);
do $$
begin
 if ielts_v2.tick()<>0 then raise exception 'old gate not exercised';end if;
 update ielts_v2.cut set archived=1000 where uid=md5('lab1')::uuid;
 if ielts_v2.tick()<>1 then raise exception 'old first rotation';end if;
 if ielts_v2.tick()<>1 then raise exception 'old second rotation';end if;
 if (select min(seq) from ielts_v2.user_progress_ops)<>501 then raise exception 'old boundary';end if;
end$$;
create temporary table before_upgrade as select * from ielts_v2.segment;
\ir cloud-only.sql
do $$
declare u uuid:=md5('lab1')::uuid; b uuid:=md5('lab2')::uuid; ret int;
begin
 if exists(select * from before_upgrade except select * from ielts_v2.segment) then raise exception 'rewritten history';end if;
 if ielts_v2.tick()<>1 then raise exception 'old transition stalled';end if;
 if not exists(select from ielts_v2.segment where uid=u and first_seq=1001 and left(body,1)='[') then raise exception 'w1 absent';end if;
 if (select min(seq) from ielts_v2.user_progress_ops where user_id=u)<>1001 then raise exception 'old prune';end if;
 perform set_config('request.jwt.claim.sub',u::text,true);
 if jsonb_array_length(ielts_v2.read_segments(0,1000))<>2 then raise exception 'old read';end if;
 if jsonb_array_length(ielts_v2.read_segments(902,1150))<>2 or
    (ielts_v2.read_segments(902,1150)->-1->>'hi')::int<>1150 then raise exception 'mixed read';end if;
 -- Invalid receipt must abort cleanup of the retained raw copy. A bad
 -- account must not prevent a second account from being compacted.
 perform fixture.feed(1,2400);
 perform fixture.feed(2,700);
 update ielts_v2.receipts set ids[1]='bad' where uid=u and first_seq=1001;
 if ielts_v2.tick()<>-1 then raise exception 'bad receipt not blocked';end if;
 if not exists(select from ielts_v2.deferred where uid=u) or
   (select min(seq) from ielts_v2.user_progress_ops where user_id=u)<>1001 then raise exception 'invalid deferral';end if;
 ret:=ielts_v2.tick(); if ret<>1 or not exists(select from ielts_v2.segment where uid=b) then raise exception 'starved peer % %',ret,(select array_agg(reason) from ielts_v2.deferred);end if;
 update ielts_v2.receipts set ids[1]=(select op_id from ielts_v2.user_progress_ops where user_id=u and seq=1001)
    where uid=u and first_seq=1001;
 update ielts_v2.deferred set retry_at=now() where uid=u;
 ret:=ielts_v2.tick(); if ret<>1 or exists(select from ielts_v2.deferred where uid=u) then raise exception 'recovery failed'; end if;
 if exists(select from ielts_v2.cut where archived<>case when uid=u then 1000 else 0 end) then raise exception 'archiver depended on';end if;
end$$;
rollback;
\echo PASS upgrade from original v2, old and new formats, damaged receipt, isolated deferral
begin;
\ir cloud-only.sql
commit;
\ir qa-cloud-only.sql
\echo PASS codec, rotation, checksum, gap, missing receipt, retry, Unicode clocks
begin;
do $$
declare u uuid:=md5('lab1')::uuid;
begin
 perform fixture.feed(1,900);
 update ielts_v2.user_progress_ops set payload=jsonb_build_object('cells',jsonb_build_object(
   '["goal"]',jsonb_build_object('value',seq+11,'clock','[0,0,"legacy"]'::jsonb)),'counters','{}'::jsonb)
 where seq in (1,2) and user_id=u;
 if ielts_v2.tick()<>1 then raise exception 'tie blocked first rotation';end if;
 if (select max(last_seq) from ielts_v2.segment where uid=u)<>1 then raise exception 'tie flattened';end if;
 if ielts_v2.tick()<>1 then raise exception 'tie blocked next rotation';end if;
 if (select min(seq) from ielts_v2.user_progress_ops where user_id=u)<>2 then raise exception 'wrong tail';end if;
 if not exists(select 1 from ielts_v2.segment where uid=u and (ielts_v2.load_body(body)::jsonb->'cells'->'["goal"]'->>'value')::int=12) then raise exception 'first value not saved';end if;
 if not exists(select 1 from ielts_v2.segment where uid=u and (ielts_v2.load_body(body)::jsonb->'cells'->'["goal"]'->>'value')::int=13) then raise exception 'second value not saved';end if;
end$$;
rollback;
-- Two individually legal snapshots whose union exceeds the legacy 4 MiB
-- segment limit. Keep each operation intact while making forward progress.
begin;
do $$
declare u uuid:=md5('lab1')::uuid; result int;
begin
 perform fixture.feed(1,1000);
 for i in 1..2 loop
  update ielts_v2.user_progress_ops set payload=(
    select jsonb_build_object('version',1,'cells',jsonb_object_agg(
     '["list","wordbook",'||to_jsonb('test-'||i||'-'||g||repeat('word',1350))::text||']',
     jsonb_build_object('clock',jsonb_build_array(10,g,'importer'),'value',true,'deleted',false)),
     'counters','{}'::jsonb)
    from generate_series(1,400) g)
    where user_id=u and seq=i;
 end loop;
 if exists(select from ielts_v2.user_progress_ops where user_id=u and octet_length(payload::text)>4194304) then raise exception 'invalid sample';end if;
 result:=ielts_v2.tick();
 if result<>1 then raise exception 'large snapshot blocked compression';end if;
 if (select max(last_seq) from ielts_v2.segment where uid=u)<>1 then raise exception 'first operation boundary';end if;
 if ielts_v2.tick()<>1 then raise exception 'second part';end if;
 perform set_config('request.jwt.claim.sub',u::text,true);
 if jsonb_array_length(ielts_v2.read_segments(0,1000))<>1 then raise exception 'oversized response';end if;
 if (select count(*) from ielts_v2.user_progress_ops where user_id=u)<>999 then raise exception 'wrong retention';end if;
end$$;
rollback;
\echo PASS conflicting legacy cells and large snapshots
begin;
select fixture.feed(1,850);
\ir pause-compression.sql
do $$
begin
 if ielts_v2.tick()<>0 then raise exception 'pause failed';end if;
 perform fixture.feed(1,851);
end$$;
\ir cloud-only.sql
do $$
begin
 if ielts_v2.tick()<>1 then raise exception 'resume failed';end if;
 if (select count(*) from ielts_v2.user_progress_ops)<>851 then raise exception 'lost data during pause';end if;
 if exists(select 1 from pg_proc p where p.pronamespace='ielts_v2'::regnamespace
   and (has_function_privilege('anon',p.oid,'execute') or
   (has_function_privilege('authenticated',p.oid,'execute') and proname<>'exchange'))) then raise exception 'unexpected public access';end if;
 if not has_function_privilege('authenticated','ielts_v2.exchange(int,text,uuid,bigint,bigint,jsonb)','execute') then raise exception 'sync not available';end if;
end$$;
rollback;
\echo PASS pause, new records, resume and private maintenance permissions
