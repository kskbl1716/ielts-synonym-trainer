-- Upgrade v2 in one transaction. The existing server job calls tick().
-- No client changes, external export confirmation, endpoint or cursor reset.
-- On rollback, pause tick and retain read support for already written segments.
-- Physical layout only. Original object bodies stay readable. In a w1 array
-- one word identifies up to six independent fields. Null slots are absent
-- fields. Deletion markers, counters and clocks remain complete JSON values.
create or replace function ielts_v2.store_body(p text)
returns text language plpgsql immutable strict set search_path=pg_catalog,pg_temp as $$
declare
 b jsonb:=p::jsonb;
 d jsonb;
 stored text;
begin
 -- Use a binary UUID vector only for the site's normal, numbered tab IDs.
 -- Imported writer names and recovery IDs keep their full dictionary.
 d:=b->'d';
 -- Check first, outside string_agg: SQL evaluates aggregate arguments
 -- even when a surrounding CASE would select the unencoded dictionary.
 if (select bool_and(value ~ '^tab-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
     and min(key::int)=1 and max(key::int)=count(*) from jsonb_each_text(d)) then
   select to_jsonb(encode(string_agg(uuid_send(substr(value,5)::uuid),
        ''::bytea order by key::int),'base64')) into d from jsonb_each_text(d);
 end if;

 with fields as materialized (
   select cell,k,v,word,
     case when cell then case k
       when '["review",'||q||']' then 'r'
       when '["notebook",'||q||',"last"]' then 'l' end
     else case k
       when '["stats",'||q||',"seen"]' then 's'
       when '["stats",'||q||',"correct"]' then 'c'
       when '["stats",'||q||',"wrong"]' then 'w'
       when '["notebook",'||q||',"count"]' then 'n' end
     end slot
   from (
     select true cell,key k,value v from jsonb_each(b->'cells')
     union all select false,key,value from jsonb_each(b->'counters')
   ) src
   cross join lateral (select k::jsonb->>1 word offset 0) x
   cross join lateral (select to_jsonb(word)::text q offset 0) y
 ), grouped as (
   select word,jsonb_object_agg(slot,v) f from fields where slot is not null group by word
 ), ordered as (
   select word,f from grouped order by f#>'{r,1}',word collate "C"
 )
 select jsonb_build_array('w1',
   (select jsonb_build_array(jsonb_agg(word),jsonb_agg(f->'s'),jsonb_agg(f->'c'),
      jsonb_agg(f->'w'),jsonb_agg(f->'r'),jsonb_agg(f->'n'),jsonb_agg(f->'l')) from ordered),
   coalesce(jsonb_object_agg(k,v) filter(where cell),'{}'),
   coalesce(jsonb_object_agg(k,v) filter(where not cell),'{}'),d)::text
 into stored from fields where slot is null;
 -- Small, non-word and unusual snapshots benefit little from transposition.
 if octet_length(stored)>=octet_length(p) or stored is null then return p;end if;
 return stored;
end$$;
revoke all on function ielts_v2.store_body(text) from public,anon,authenticated;

create or replace function ielts_v2.load_body(p text)
returns text language plpgsql immutable strict set search_path=pg_catalog,pg_temp as $$
declare b jsonb; a jsonb; d jsonb; buf bytea; original text;
begin
 if left(p,1)='{' then return p; end if;
 b:=p::jsonb;
 if (b->>0) is distinct from 'w1' then raise exception 'unknown segment layout';end if;
 a:=b->1; d:=b->4;
 if jsonb_typeof(d)='string' then
   buf:=decode(b->>4,'base64');
   if octet_length(buf)%16<>0 then raise exception 'bad dictionary size';end if;
   select jsonb_object_agg(i/16+1,'tab-'||encode(substring(buf,i+1,16),'hex')::uuid::text)
     into d from generate_series(0,octet_length(buf)-1,16) i;
 end if;
 select jsonb_build_object('d',d,
        'cells',(b->2)||coalesce(jsonb_object_agg(k,v) filter(where cell),'{}'),
        'counters',(b->3)||coalesce(jsonb_object_agg(k,v) filter(where not cell),'{}'))::text
 into original
 from rows from (
   jsonb_array_elements(nullif(a->0,'null')),jsonb_array_elements(nullif(a->1,'null')),
   jsonb_array_elements(nullif(a->2,'null')),jsonb_array_elements(nullif(a->3,'null')),
   jsonb_array_elements(nullif(a->4,'null')),jsonb_array_elements(nullif(a->5,'null')),
   jsonb_array_elements(nullif(a->6,'null'))
 ) f(q,s,c,w,r,n,l)
 cross join lateral (values
   (false,'["stats",'||q::text||',"seen"]',s),
   (false,'["stats",'||q::text||',"correct"]',c),
   (false,'["stats",'||q::text||',"wrong"]',w),
   (true,'["review",'||q::text||']',r),
   (false,'["notebook",'||q::text||',"count"]',n),
   (true,'["notebook",'||q::text||',"last"]',l)
 ) x(cell,k,v) where v<>'null'::jsonb;
 return original;
end$$;
revoke all on function ielts_v2.load_body(text) from public,anon,authenticated;

-- Same client wire protocol. Bound by restored bytes and a page count.
-- A client cursor may be inside the first fragment. Never skip a gap.
create or replace function ielts_v2.read_segments(p_after bigint,p_until bigint) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare rec record; body text; bytes integer:=0; page jsonb[]:='{}';
begin
 for rec in select s.first_seq,s.last_seq,s.body,s.checksum from ielts_v2.segment s
   where s.uid=auth.uid() and s.last_seq>p_after and s.last_seq<=p_until
   order by s.last_seq limit 32
 loop
   body:=ielts_v2.load_body(rec.body);
   bytes:=bytes+octet_length(body);
   exit when bytes>1600000 and cardinality(page)>0;
   if sha256(convert_to(body,'UTF8')) is distinct from rec.checksum then
     raise exception 'segment checksum mismatch';
   end if;
   page:=array_append(page,jsonb_build_object('lo',rec.first_seq,'hi',rec.last_seq,
     'wire',1,'body',replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(body,'~','~~'),'[\"stats\",\"','~0'),'[\"notebook\",\"','~1'),'[\"review\",\"','~2'),'\",\"seen\"]','~3'),'\",\"wrong\"]','~4'),'\",\"correct\"]','~5'),'\",\"count\"]','~6'),'\",\"last\"]','~7'),'{"int": ','~8'),', "last": "','~9'),'", "next": "','~a'),'", "lapses": ','~b'),'": [{','~c'),'": [','~d'),', ','~e'),'": ','~f'),'sha',encode(rec.checksum,'hex')));
 end loop;
 return to_jsonb(page);
end$$;
revoke all on function ielts_v2.read_segments(bigint,bigint) from public,anon,authenticated;

-- JavaScript compares the writer part of a clock as UTF-16 code units.
-- In C collation put supplementary characters between U+D7FF and U+E000.
-- Prefix U+D7FF itself too, so the mapping also preserves complete strings.
create or replace function ielts_v2.clock_key(w text)
returns text language sql immutable strict set search_path=pg_catalog,pg_temp as $$
 select regexp_replace(w collate "C",U&'[\D7FF\+010000-\+10FFFF]',U&'\D7FF\\&','g')
$$;
revoke all on function ielts_v2.clock_key(text) from public,anon,authenticated;

-- Apply atomically on the existing v2 schema. Does not advance export cursors.
-- The client wire format, epochs and operation identities stay unchanged.
create or replace function ielts_v2.pack_range(u uuid, prev bigint, stop_at bigint)
returns text language plpgsql stable strict set search_path=pg_catalog,ielts_v2,pg_temp as $$
declare packed text; pack jsonb; unpack jsonb; nr int; batch bigint:=stop_at-prev;
begin
 if batch not between 1 and 2000 then raise exception 'unsafe range'; end if;
 select count(*) into nr from user_progress_ops where user_id=u and seq>prev and seq<=stop_at;
 if nr<>batch then raise exception 'source gap'; end if;
 select coalesce(jsonb_object_agg(w,i::text),'{}'),coalesce(jsonb_object_agg(i::text,w),'{}') into pack,unpack from (
 select w,row_number() over(order by w) i from (
 select distinct jsonb_object_keys(c.value->'writers') w from user_progress_ops o cross join lateral jsonb_each(payload->'counters') c where user_id=u and seq>prev and seq<=stop_at
 ) uniq) indexed;
 with src as materialized (
 select payload b from user_progress_ops where user_id=u and seq>prev and seq<=stop_at
 ), cells as (
 select e.key k,e.value v,dense_rank() over(partition by e.key order by (e.value->'clock'->>0)::bigint desc,(e.value->'clock'->>1)::bigint desc,
         (case when char_length(t.w)=octet_length(t.w) then t.w
               else ielts_v2.clock_key(t.w) end) collate "C" desc) pos
 from src cross join lateral jsonb_each(b->'cells') e
 cross join lateral (select e.value->'clock'->>2 w) t
 ), ctr as (
 select e.key k,e.value->'base' base,e.value->'writers' writers,
 dense_rank() over(partition by e.key order by (e.value#>>'{base,clock,0}')::bigint desc,(e.value#>>'{base,clock,1}')::bigint desc,
         (case when char_length(t.w)=octet_length(t.w) then t.w
               else ielts_v2.clock_key(t.w) end) collate "C" desc) pos
 from src cross join lateral jsonb_each(b->'counters') e
 cross join lateral (select e.value#>>'{base,clock,2}' w) t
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
 select case when coalesce(max(copies),1)=1 then jsonb_build_object('d',unpack,
 'cells',coalesce(jsonb_object_agg(k,val) filter(where typ=0),'{}'),
 'counters',coalesce(jsonb_object_agg(k,val) filter(where typ=1),'{}'))::text end into packed from encoded;
 if octet_length(packed)>4194304 then return null;end if;
 return packed;
end$$;
revoke all on function ielts_v2.pack_range(uuid,bigint,bigint) from public,anon,authenticated;

-- A segment may replace raw rows only if it reproduces the same packed state
-- and every original operation id in sequence order. Check the retained copy
-- again at the next rotation, before deleting a single row.
create or replace function ielts_v2.check_range(u uuid, lo bigint, hi bigint, expected text)
returns void language plpgsql set search_path=pg_catalog,ielts_v2,pg_temp as $$
begin
 if expected is null or not exists(
   select 1 from segment where uid=u and first_seq=lo and last_seq=hi
   and ielts_v2.load_body(body) collate "C"=expected and checksum=sha256(convert_to(expected,'UTF8'))
 ) then raise exception 'segment mismatch'; end if;
 if exists(
   select 1 from (
     select min(seq) first_seq,array_agg(op_id order by seq) ids
     from user_progress_ops where user_id=u and seq between lo and hi group by (seq-lo)/500
   ) a full join (
     select first_seq,ids from receipts where uid=u and first_seq between lo and hi
   ) b using(first_seq) where a.ids is distinct from b.ids
 ) then raise exception 'receipt mismatch'; end if;
end$$;
revoke all on function ielts_v2.check_range(uuid,bigint,bigint,text) from public,anon,authenticated;

create or replace function ielts_v2.advance(u uuid,batch int default 1000,keep int default 200)
returns bigint language plpgsql set search_path=pg_catalog,ielts_v2,pg_temp as $$
declare h bigint; prev bigint; lo bigint; stop_at bigint; packed text; retired bigint;
begin
 if batch is null or batch not between 1 and 2000 or keep is null or keep<1 then raise exception 'unsafe batch';end if;
 if not pg_try_advisory_xact_lock(8163,hashtext(u::text)) then return -1;end if;
 select head_seq into strict h from user_sync_state where user_id=u;
 select coalesce(max(last_seq),0) into prev from segment where uid=u;
 if h-prev<batch+keep then return prev;end if;
 if prev>0 then
   select first_seq into strict lo from segment where uid=u and last_seq=prev;
   if exists(select 1 from (
     select first_seq,lag(last_seq,1,0::bigint) over(order by last_seq) prior_hi
     from segment where uid=u
   ) chain where first_seq<>prior_hi+1) then raise exception 'broken chain'; end if;
   perform check_range(u,lo,prev,pack_range(u,lo-1,prev));
 end if;
 -- A couple of individually valid imports can exceed the response budget
 -- together. Stop at an operation boundary, and never split a single row.
 select coalesce(min(seq)-1,prev+batch) into stop_at
 from (select seq,sum(octet_length(payload::text)) over(order by seq) bytes
       from user_progress_ops where user_id=u and seq>prev and seq<=prev+batch) t
 where bytes>4194304 and seq>prev+1;
 loop
   packed:=pack_range(u,prev,stop_at);
   exit when packed is not null;
   if stop_at<=prev+1 then raise exception 'unpackable operation';end if;
   -- Equal clocks with different legacy cells stay separate. The client
   -- applies its usual tie rules. Do not pick a winner in the database.
   stop_at:=prev+(stop_at-prev)/2;
 end loop;
 insert into segment values(u,prev+1,stop_at,ielts_v2.store_body(packed),sha256(convert_to(packed,'UTF8')));
 insert into receipts select u,min(seq),array_agg(op_id order by seq) from user_progress_ops
 where user_id=u and seq>prev and seq<=stop_at group by (seq-prev-1)/500;
 perform check_range(u,prev+1,stop_at,packed);
 -- Push and known() cannot observe a gap between the log and the receipts.
 if not pg_try_advisory_xact_lock(hashtext('ielts_ops:'||u::text),hashtext('seq:'||reverse(u::text))) then raise exception 'writer busy' using errcode='55P03';end if;
 if prev>0 then
   delete from user_progress_ops where user_id=u and seq between lo and prev;
   get diagnostics retired=row_count;
   if retired<>prev-lo+1 then raise exception 'prune mismatch';end if;
 end if;
 return stop_at;
end$$;
revoke all on function ielts_v2.advance(uuid,int,int) from public,anon,authenticated;

create or replace function ielts_v2.advance_small(u uuid) returns bigint
language sql set search_path=pg_catalog as $$select ielts_v2.advance(u,150,150)$$;
revoke all on function ielts_v2.advance_small(uuid) from public,anon,authenticated;

create or replace function ielts_v2.tick() returns int language plpgsql
set search_path=pg_catalog,ielts_v2,pg_temp as $$
declare a uuid; done bigint;
begin
 select s.user_id into a from user_sync_state s
 left join deferred d on s.user_id=d.uid
 cross join lateral (select coalesce(max(last_seq),0) cut from segment where uid=s.user_id) f
 where s.head_seq-cut>=300 and (d.uid is null or d.retry_at<=now())
 order by s.head_seq-cut desc,s.updated_at,s.user_id limit 1;
 if a is null then return 0;end if;
 begin
  done:=advance_small(a);
  if done<0 then return 0;end if;
  delete from deferred where uid=a;
  return 1;
 exception when lock_not_available then return 0;
 when others then
  insert into deferred values(a,now()+interval '30 minutes',sqlstate)
  on conflict(uid) do update set retry_at=excluded.retry_at,reason=excluded.reason;
  return -1;
 end;
end$$;
revoke all on function ielts_v2.tick() from public,anon,authenticated;

-- Let PostgreSQL reuse short-lived pages between batches. Scope the change
-- to the append/prune table. Do not change global workers, cadence or indexes.
alter table ielts_v2.user_progress_ops set (
  autovacuum_vacuum_threshold=300,
  autovacuum_vacuum_scale_factor=0.02,
  autovacuum_vacuum_cost_delay=1,
  autovacuum_vacuum_cost_limit=1000
);
