-- Owner ratings are per CRM user and month, independent of imported survey rows.
alter table public.tech_arena_reports
  add column if not exists quality_by_uid jsonb not null default '{}'::jsonb;

create or replace function public.tech_arena_quality_set(
  p_workspace text, p_period text, p_uid text, p_quality integer
) returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform public.abs_sheet_owner_guard(p_workspace,true);
  if coalesce(length(trim(p_uid)),0) not between 1 and 160 or p_quality not between 0 and 100
    then raise exception 'Invalid quality rating'; end if;

  update public.tech_arena_reports
    set quality_by_uid = case when p_quality is null then quality_by_uid - p_uid
      else jsonb_set(quality_by_uid,array[p_uid],to_jsonb(p_quality)) end
    where workspace_id=p_workspace and period=p_period;
  if not found then raise exception 'No monthly survey'; end if;
  return true;
end $$;

create or replace function public.tech_arena_overview(p_workspace text,p_period text)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare
  -- Performs the existing workspace membership check before reading any scores.
  report jsonb := public.tech_arena_report(p_workspace,p_period);
begin
  return report || jsonb_build_object('quality',coalesce((
    select quality_by_uid from public.tech_arena_reports
    where workspace_id=p_workspace and period=p_period
  ),'{}'::jsonb));
end $$;

revoke all on function public.tech_arena_quality_set(text,text,text,integer), public.tech_arena_overview(text,text) from public;
grant execute on function public.tech_arena_quality_set(text,text,text,integer), public.tech_arena_overview(text,text) to anon,authenticated;
