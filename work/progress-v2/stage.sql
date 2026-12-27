create table ielts_v2.stage(user_id uuid primary key, meta jsonb not null);
alter table ielts_v2.stage enable row level security;
create policy insert_stage on ielts_v2.stage for insert to ielts_archiver with check (true);
grant insert on ielts_v2.stage to ielts_archiver;
revoke all on ielts_v2.stage from public,anon,authenticated;
