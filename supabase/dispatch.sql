-- Dispatch notes: every dispatch made from Customer Delivery is kept here, exactly as it was issued.
-- Run once in Supabase -> SQL Editor, after supabase/schema.sql (it uses the same tracker_check secret).
-- Records are only ever added: there is no update or delete function, so a PDF can always be reproduced as it was.

create table if not exists tracker_dispatches (
  id text primary key, created_at timestamptz not null default now(), customer text not null, payload jsonb not null
);
create index if not exists tracker_dispatches_created on tracker_dispatches(created_at desc);
alter table tracker_dispatches enable row level security;
revoke all on tracker_dispatches from anon, authenticated;

create or replace function tracker_dispatch_save(p_secret text, p_dispatch jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform tracker_check(p_secret);
  insert into tracker_dispatches (id, customer, payload) values (p_dispatch->>'id', p_dispatch->>'customer', p_dispatch);
end $$;

-- Newest first, at most 500.
create or replace function tracker_dispatch_list(p_secret text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform tracker_check(p_secret);
  return coalesce((select jsonb_agg(t.payload order by t.created_at desc, t.id desc) from (select payload, created_at, id from tracker_dispatches order by created_at desc, id desc limit 500) t), '[]'::jsonb);
end $$;

revoke all on function tracker_dispatch_save(text, jsonb), tracker_dispatch_list(text) from public;
grant execute on function tracker_dispatch_save(text, jsonb), tracker_dispatch_list(text) to anon, authenticated;
