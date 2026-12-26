-- Aggregate scores only. No individual answers or comments.
create table if not exists public.tech_arena_reports (
  workspace_id text not null,
  period text not null,
  scores jsonb not null,
  saved_at timestamptz not null default now(),
  primary key (workspace_id,period)
);
alter table public.tech_arena_reports enable row level security;
revoke all on public.tech_arena_reports from public,anon,authenticated;

create or replace function public.tech_arena_report_save(p_workspace text,p_period text,p_scores jsonb)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare
  r jsonb;
  v jsonb;
begin
  perform public.abs_sheet_owner_guard(p_workspace,true);
  if p_period !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' or jsonb_typeof(p_scores) is distinct from 'array'
    or length(p_scores::text)>64000 or jsonb_array_length(p_scores) not between 1 and 200
    then raise exception 'Invalid report'; end if;
  for r in select value from jsonb_array_elements(p_scores) loop
    if jsonb_typeof(r)<>'array' or jsonb_array_length(r)<>7 or jsonb_typeof(r->0)<>'string'
      or length(trim(r->>0)) not between 1 and 80 or jsonb_typeof(r->1)<>'number' or (r->>1) !~ '^[0-9]{1,5}$'
      then raise exception 'Invalid report row'; end if;
    for v in select value from jsonb_array_elements(r) offset 2 loop
      if v <> 'null'::jsonb and (jsonb_typeof(v)<>'number' or (v::text)::numeric not between 0 and 100)
        then raise exception 'Invalid score'; end if;
    end loop;
  end loop;
  if exists(select 1 from jsonb_array_elements(p_scores) s group by lower(trim(s->>0)) having count(*)>1)
    then raise exception 'Duplicate technician'; end if;
  insert into public.tech_arena_reports(workspace_id,period,scores) values(p_workspace,p_period,p_scores)
    on conflict(workspace_id,period) do update set scores=excluded.scores,saved_at=now();
  return true;
end $$;

-- Limit the team projection to names and earned amounts from this specific payroll sheet.
create or replace function public.tech_arena_report(p_workspace text,p_period text)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare
  report public.tech_arena_reports;
  pay jsonb;
  stamped timestamptz;
begin
  if public.rows_uid() is null or not coalesce(public.rows_is_member(p_workspace),false)
    then raise exception 'Not a member' using errcode='42501'; end if;
  select * into report from public.tech_arena_reports where workspace_id=p_workspace and period=p_period;
  select jsonb_agg(jsonb_build_object('name', t->>'name', 'pairs', (
    select jsonb_agg(jsonb_build_array(r->>1,r->>11))
    from jsonb_array_elements(t->'rows') r
    where length(trim(r->>1)) between 1 and 80 and r->>11 ~ '^[0-9₸.,+[:space:]  -]+$'
  ))),max(s.seen_at)
  into pay,stamped
  from public.abs_sheet s cross join lateral jsonb_array_elements(s.payload->'tabs') t
  where s.workspace_id=p_workspace and s.token is not null
    and s.payload->>'id'='1EyyhVfVPtDC9rv45ZvmoRp5R-tnoTXaEvwOUjpZdYgs'
    and t->>'name' ~* 'OUTPUT[[:space:]]+Тех'
    and exists(select 1 from jsonb_array_elements(t->'rows') h where h->>11='Заработано' and h->>1='Имя МОП');
  return jsonb_build_object('pay',pay,'checked',stamped,'scores',report.scores,'saved',report.saved_at);
end $$;
revoke all on function public.tech_arena_report(text,text), public.tech_arena_report_save(text,text,jsonb) from public;
grant execute on function public.tech_arena_report(text,text), public.tech_arena_report_save(text,text,jsonb) to anon,authenticated;
