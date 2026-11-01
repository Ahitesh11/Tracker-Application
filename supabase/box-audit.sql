-- Box audit: container lists (Rahul-1, Rahul-6, ...) and the result of checking every received box photo.
-- Run once in Supabase -> SQL Editor, after supabase/schema.sql (it uses the same tracker_check secret).
-- Separate tables on purpose: a receiving run can hold 1000+ boxes, too many for the single workspace record.

create table if not exists tracker_container_lists (
  container_id text primary key, pi text not null, supplier text not null, payload jsonb not null, updated_at timestamptz not null default now()
);
create index if not exists tracker_container_lists_pi on tracker_container_lists(pi);
create table if not exists tracker_box_checks (
  id text primary key, pi text not null, container_id text not null, status text not null
    check (status in ('MATCH', 'MISMATCH', 'UNKNOWN_ID', 'UNREADABLE')),
  payload jsonb not null, created_at timestamptz not null default now()
);
create index if not exists tracker_box_checks_pi on tracker_box_checks(pi, created_at);

alter table tracker_container_lists enable row level security;
alter table tracker_box_checks enable row level security;
revoke all on tracker_container_lists, tracker_box_checks from anon, authenticated;

-- Replaces the container lists of one PI (a PI's lists are always saved together).
create or replace function tracker_box_lists_save(p_secret text, p_pi text, p_lists jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform tracker_check(p_secret);
  delete from tracker_container_lists where pi = p_pi;
  insert into tracker_container_lists (container_id, pi, supplier, payload)
  select e->>'containerId', p_pi, e->>'supplier', e from jsonb_array_elements(p_lists) as t(e);
end $$;

create or replace function tracker_box_lists_read(p_secret text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform tracker_check(p_secret);
  return coalesce((select jsonb_agg(payload || jsonb_build_object('pi', pi) order by container_id) from tracker_container_lists), '[]'::jsonb);
end $$;

-- Saves checked boxes. A box that was checked again (same id) is replaced by its newest result.
create or replace function tracker_box_checks_save(p_secret text, p_checks jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform tracker_check(p_secret);
  insert into tracker_box_checks (id, pi, container_id, status, payload)
  select e->>'id', e->>'pi', coalesce(e->>'containerRead', ''), e->>'status', e from jsonb_array_elements(p_checks) as t(e)
  on conflict (id) do update set status = excluded.status, container_id = excluded.container_id, payload = excluded.payload, created_at = now();
end $$;

create or replace function tracker_box_checks_read(p_secret text, p_pi text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform tracker_check(p_secret);
  return coalesce((select jsonb_agg(payload order by created_at, id) from tracker_box_checks where pi = p_pi), '[]'::jsonb);
end $$;

revoke all on function tracker_box_lists_save(text, text, jsonb), tracker_box_lists_read(text), tracker_box_checks_save(text, jsonb), tracker_box_checks_read(text, text) from public;
grant execute on function tracker_box_lists_save(text, text, jsonb), tracker_box_lists_read(text), tracker_box_checks_save(text, jsonb), tracker_box_checks_read(text, text) to anon, authenticated;
