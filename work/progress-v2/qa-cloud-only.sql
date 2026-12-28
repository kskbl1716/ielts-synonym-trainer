-- Isolated test database only, authenticated roles and stub auth.users required.
-- These tests never use the export client. All synthetic edits roll back.
begin;
do $$
declare u uuid:=gen_random_uuid(); e uuid; v jsonb; n int; p text; t text; j jsonb;
begin
 insert into auth.users(id) values(u);
 perform set_config('request.jwt.claim.sub',u::text,true);
 e:=(ielts_v2.exchange(2,'status')->>'epoch')::uuid;
 -- Deleted values, non-word paths, alias-like strings and custom writer IDs
 -- must survive with the same bytes. A missing slot must not become a zero.
 for n in 0..2 loop
   j:=jsonb_build_object('d',case n when 0 then '{}'::jsonb when 1 then
      '{"1":"tab-ae0bc641-5435-4852-b6f4-6d5bbae87250"}'::jsonb else '{"1":"restored-x","2":"device-zh"}'::jsonb end,
     'cells',jsonb_build_object('["settings","voiceName"]',jsonb_build_object('value','音~1\🦆","last','clock',jsonb_build_array(1,2,'device-zh')),
               '["list","wordbook","cat"]','{"clock":[1,2,"old"],"value":null,"deleted":true}'::jsonb),
     'counters','{"[\"dayStats\",\"2026-12-28\",\"n\"]":[{}]}'::jsonb);
   p:=j::text;
   if ielts_v2.load_body(ielts_v2.store_body(p)) is distinct from p then raise exception 'sparse round trip';end if;
   p:=jsonb_set(j,'{counters}', (select jsonb_object_agg('["stats",'||to_jsonb(word)::text||',"seen"]',
       jsonb_build_array('{"1":23}'::jsonb,'{"clock":[9,2,"a"],"value":5,"deleted":false}'::jsonb))
       from (select 'escape~f~0~e~a~9"\\中文🦆'||g word from generate_series(1,100) g) z))::text;
   t:=ielts_v2.store_body(p);
   if left(t,1)<>'[' or ielts_v2.load_body(t) is distinct from p or ielts_v2.load_body(p) is distinct from p then raise exception 'w1 or old format mismatch';end if;
 end loop;
 insert into ielts_v2.user_progress_ops(user_id,seq,op_id,kind,payload)
 select u,g,'id-'||g,'delta',jsonb_build_object('cells','{}'::jsonb,'counters',
 jsonb_build_object('["stats","test'||g||'","seen"]',jsonb_build_object('base','{"clock":[0,0,"legacy"],"value":0,"deleted":false}'::jsonb,'writers',jsonb_build_object('phone',g))))
 from generate_series(1,450) g;
 update ielts_v2.user_sync_state set head_seq=299 where user_id=u;
 if ielts_v2.advance_small(u)<>0 then raise exception 'early compaction';end if;
 update ielts_v2.user_sync_state set head_seq=300 where user_id=u;
 if ielts_v2.advance_small(u)<>150 then raise exception 'first batch';end if;
 if (select count(*) from ielts_v2.user_progress_ops where user_id=u)<>450 then raise exception 'early prune';end if;
 update ielts_v2.user_sync_state set head_seq=450 where user_id=u;
 for n in 1..7 loop
  begin
   case n
    when 1 then update ielts_v2.segment set checksum='bad' where uid=u;
    when 2 then update ielts_v2.receipts set ids[1]='bad' where uid=u;
    when 3 then delete from ielts_v2.user_progress_ops where user_id=u and seq=205;
    when 4 then update ielts_v2.segment set body='{}',checksum=sha256(convert_to('{}','UTF8')) where uid=u;
    when 5 then delete from ielts_v2.user_progress_ops where user_id=u and seq=1;
    when 6 then delete from ielts_v2.receipts where uid=u;
    when 7 then update ielts_v2.segment set first_seq=2 where uid=u;
   end case;
   perform ielts_v2.advance_small(u);
   raise exception 'unexpected success %',n;
  exception when raise_exception then
   if sqlerrm<> (case n when 2 then 'receipt mismatch' when 3 then 'source gap' when 5 then 'source gap' when 6 then 'receipt mismatch' when 7 then 'broken chain' else 'segment mismatch' end) then raise;end if;
  end;
 end loop;
 if (select count(*) from ielts_v2.user_progress_ops where user_id=u)<>450 then raise exception 'unsafe cleanup';end if;
 if ielts_v2.advance_small(u)<>300 then raise exception 'second batch';end if;
 if (select min(seq) from ielts_v2.user_progress_ops where user_id=u)<>151 or (select archived from ielts_v2.cut where uid=u)<>0 then raise exception 'wrong range';end if;
 if (ielts_v2.exchange(2,'segments',e,50,150)->0->>'lo')::int<>1 then raise exception 'offline overlap';end if;
 if ielts_v2.exchange(2,'known',e,0,null,'["id-1","new"]')<>'["id-1"]'::jsonb then raise exception 'receipt missing';end if;
 v:=ielts_v2.exchange(2,'push',e,450,null,'[{"op_id":"id-1","kind":"delta","payload":{"cells":{},"counters":{}}}]');
 if (v->>'head_seq')::int<>450 or v->'acked'<>'["id-1"]'::jsonb then raise exception 'retry counted';end if;
 for n in 1..2 loop
   v:=ielts_v2.exchange(2,'push',e,449+n,null,'[{"op_id":"id-1","kind":"delta","payload":{"cells":{},"counters":{}}},{"op_id":"first-new","kind":"delta","payload":{"cells":{},"counters":{}}}]');
   if (v->>'head_seq')::int<>451 or jsonb_array_length(v->'acked')<>2 then raise exception 'mixed old/new duplication'; end if;
 end loop;
end$$;
rollback;

-- Non-BMP and private-use clock writers with identical times. The later
-- clock in JavaScript must win for both a counter epoch and a scalar cell.
begin;
do $$
declare u uuid:=gen_random_uuid(); v jsonb; w text; n int; k text:='["stats","cat","seen"]';
begin
  insert into auth.users(id) values(u);
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform ielts_v2.exchange(2,'status');
  if not (ielts_v2.clock_key(chr(55295)||'z') collate "C"<ielts_v2.clock_key(chr(65536)) and
          ielts_v2.clock_key(chr(1114111)) collate "C"<ielts_v2.clock_key(chr(57344))) then
    raise exception 'clock ordering at surrogate boundaries';
  end if;
  for n in 1..2 loop
    w:='import-'||case n when 1 then '😀' else chr(57344) end;
    v:=jsonb_build_object('value',n+10,'clock',jsonb_build_array(4,0,w));
    insert into ielts_v2.user_progress_ops(user_id,seq,op_id,kind,payload)
    values(u,n,'import-'||n,'replace', jsonb_build_object(
      'version',1,'cells',jsonb_build_object('["goal"]',v),
      'counters',jsonb_build_object(k,jsonb_build_object('base',v,'writers','{}'::jsonb))));
  end loop;
  v:=ielts_v2.pack_range(u,0,2)::jsonb;
  if v#>>array['counters',k,'1','value'] is distinct from '12' or
     v#>>array['cells','["goal"]','value'] is distinct from '12' then
    raise exception 'UTF-16 writer tie breaker mismatch';
  end if;
end$$;
rollback;
