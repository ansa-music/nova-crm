-- Separate from ABS. Only the generating owner receives the write key.
create table if not exists public.tech_arena_sync (
  workspace_id text primary key,
  key_hash bytea not null,
  issuer text not null,
  snapshot jsonb
);
alter table public.tech_arena_sync enable row level security;
revoke all on public.tech_arena_sync from public, anon, authenticated;

create or replace function public.tech_arena_key(p_workspace text)
returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare
  me text := public.abs_sheet_owner_guard(p_workspace,true);
  secret text := gen_random_uuid()::text || gen_random_uuid()::text;
begin
  insert into public.tech_arena_sync(workspace_id,key_hash,issuer)
  values(p_workspace,sha256(convert_to(secret,'UTF8')),me)
  on conflict(workspace_id) do update set key_hash=excluded.key_hash,issuer=excluded.issuer;
  return secret;
end $$;

create or replace function public.tech_arena_push(p_workspace text,p_key text,p_data jsonb)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare
  r jsonb;
  v jsonb;
begin
  perform 1 from public.tech_arena_sync where workspace_id=p_workspace
    and key_hash=sha256(convert_to(p_key,'UTF8')) for update;
  if not found then raise exception 'Invalid key' using errcode='42501'; end if;
  if length(p_data::text)>64000 or (p_data->>'month') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'
    or p_data->>'month' is null or jsonb_typeof(p_data->'rows') is distinct from 'array'
    or p_data - 'rows' - 'month' <> '{}'::jsonb then raise exception 'Invalid snapshot'; end if;
  if jsonb_array_length(p_data->'rows') not between 1 and 200 then raise exception 'Invalid count'; end if;
  for r in select value from jsonb_array_elements(p_data->'rows') loop
    if jsonb_typeof(r)<>'array' or jsonb_array_length(r)<>7 or jsonb_typeof(r->0)<>'string'
      or length(trim(r->>0)) not between 1 and 100 or jsonb_typeof(r->1) not in ('number','null')
      then raise exception 'Invalid row'; end if;
    for v in select value from jsonb_array_elements(r) offset 2 loop
      if v <> 'null'::jsonb and (jsonb_typeof(v)<>'number' or (v::text)::numeric not between 0 and 100)
        then raise exception 'Invalid score'; end if;
    end loop;
  end loop;
  update public.tech_arena_sync set snapshot=p_data where workspace_id=p_workspace and snapshot is distinct from p_data;
  return true;
end $$;

create or replace function public.tech_arena_read(p_workspace text)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if public.rows_uid() is null or not coalesce(public.rows_is_member(p_workspace),false)
    then raise exception 'Not a member' using errcode='42501'; end if;
  return (select snapshot from public.tech_arena_sync where workspace_id=p_workspace);
end $$;

revoke all on function public.tech_arena_key(text),public.tech_arena_push(text,text,jsonb),public.tech_arena_read(text) from public;
grant execute on function public.tech_arena_key(text),public.tech_arena_push(text,text,jsonb),public.tech_arena_read(text) to anon,authenticated;
