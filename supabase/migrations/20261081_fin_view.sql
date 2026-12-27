-- 20261081 — просмотр «Финстолов». Только добавления, идемпотентно.
-- Описание — в CLAUDE.md («fin_viewers»). Текст миграций уходит в сборку сайта.
-- os_sheet_desk — ПОЛНАЯ копия из 20261078; правки — только здесь или новее.

create table if not exists public.fin_viewers (
  workspace_id text not null,
  uid text not null,
  set_at timestamptz not null default now(),
  primary key (workspace_id, uid)
);
alter table public.fin_viewers enable row level security;
revoke all on public.fin_viewers from public, anon, authenticated;

create or replace function public.fin_viewer(p_workspace text) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(public.rows_is_member(p_workspace), false)
    and exists (select 1 from public.fin_viewers v where v.workspace_id = p_workspace and v.uid = public.rows_uid())
$$;
revoke all on function public.fin_viewer(text) from public, anon, authenticated;

-- Столы, чей «Финстол» открывается: живой стол нынешнего участника. Закрытый
-- «только для Owner» — нет, и в обход него через другой стол того же человека тоже.
create or replace function public.fin_view_pages(p_workspace text) returns table (page text, person text, kind text)
language sql stable security definer
set search_path = public, pg_temp
as $$
  with live as (
    select c.id, c.data ->> 'responsibleUserId' as uid, coalesce(c.data -> 'technicianDesk', 'false'::jsonb) = 'true'::jsonb as tech
    from public.core_docs c
    where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and not c.deleted
      and coalesce(c.data -> 'inactive', 'false'::jsonb) <> 'true'::jsonb
      and coalesce(c.data -> 'isDashboard', 'false'::jsonb) <> 'true'::jsonb
  ), hidden as materialized (
    select h.page_id from public.rows_owner_only_hidden() h where h.workspace_id = p_workspace
  )
  select a.page_id, a.responsible_uid, case when a.os_desk then 'os' else 'tech' end
  from public.rows_page_acl a
  join live l on l.id = a.page_id
  join public.rows_workspaces w on w.workspace_id = a.workspace_id
  left join public.rows_members m on m.workspace_id = a.workspace_id and m.uid = a.responsible_uid
  where a.workspace_id = p_workspace
    and (m.uid is not null or w.owner_id = a.responsible_uid)
    and (a.os_desk or l.tech or w.owner_id = a.responsible_uid or m.role in ('owner', 'manager') or 'manager' = any (m.extra_roles))
    and not exists (
      select 1 from hidden h
      where h.page_id = a.page_id
         or exists (select 1 from live x where x.id = h.page_id and x.uid = a.responsible_uid))
$$;
revoke all on function public.fin_view_pages(text) from public, anon, authenticated;

create or replace function public.os_sheet_desk(p_workspace text, p_page text)
returns table (person text, kind text, lead boolean, allowed boolean)
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
begin
  if me is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'not a member' using errcode = '42501';
  end if;
  lead := p_workspace in (select public.rows_lead_workspaces());
  select a.responsible_uid, case when a.os_desk then 'os' else 'tech' end into person, kind
  from public.rows_page_acl a where a.workspace_id = p_workspace and a.page_id = p_page;
  allowed := kind is not null
    and coalesce(public.rows_can_access_page(p_workspace, p_page), false)
    and (lead or coalesce(person = me, false)
      -- 20261078: столов Nova за этот месяц нет, «Финстол» — единственный вид
      -- чужого стола. Стол ОС — только ОС: там телефоны и деньги его клиентов.
      or (public.fin_only_now(p_workspace) and case
        when kind = 'os' then coalesce(public.rows_has_role(p_workspace, 'os'), false)
        -- os_sheet_mine отдаёт ВСЕ нынешние сделки человека, а не этого стола. Чужому —
        -- только с живого стола (не из «Неактуальных») и не в обход другого живого
        -- стола этого человека, закрытого «только для Owner».
        else exists (
            select 1 from public.core_docs c
            where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and c.id = p_page and not c.deleted
              and coalesce(c.data -> 'inactive', 'false'::jsonb) <> 'true'::jsonb
              and coalesce(c.data -> 'isDashboard', 'false'::jsonb) <> 'true'::jsonb)
          and not exists (
            select 1 from public.rows_owner_only_hidden() h
            join public.core_docs c on c.workspace_id = h.workspace_id and c.kind = 'page' and c.parent_id = '' and c.id = h.page_id
            where h.workspace_id = p_workspace and not c.deleted and c.data ->> 'responsibleUserId' = person
              and coalesce(c.data -> 'inactive', 'false'::jsonb) <> 'true'::jsonb)
        end));
  -- 20261081: открыто этому человеку лично — в любом месяце и у любого стола.
  if not allowed and kind is not null and public.fin_viewer(p_workspace) then
    allowed := exists (select 1 from public.fin_view_pages(p_workspace) v where v.page = p_page);
  end if;
  return next;
end;
$$;
revoke all on function public.os_sheet_desk(text, text) from public, anon, authenticated;

-- Что открыто МНЕ. Кому не открыто — ответ один на всех, без причины.
create or replace function public.fin_view_desks(p_workspace text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
begin
  if me is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'not a member' using errcode = '42501';
  end if;
  if not (public.fin_viewer(p_workspace) or coalesce(public.rows_is_owner(p_workspace), false))
     or not exists (select 1 from public.os_sheet s where s.workspace_id = p_workspace and s.token is not null) then
    return jsonb_build_object('on', false);
  end if;
  return jsonb_build_object('on', true, 'desks', coalesce((
    select jsonb_agg(jsonb_build_object('page', d.page, 'uid', d.person, 'kind', d.kind) order by d.kind desc, d.page)
    from (select distinct on (v.person, v.kind) v.page, v.person, v.kind
          from public.fin_view_pages(p_workspace) v where v.person <> me order by v.person, v.kind, v.page) d), '[]'::jsonb));
end;
$$;
revoke all on function public.fin_view_desks(text) from public;
grant execute on function public.fin_view_desks(text) to anon, authenticated;

create or replace function public.fin_viewers_get(p_workspace text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if not coalesce(public.rows_is_owner(p_workspace), false) then
    raise exception 'нет доступа' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(v.uid order by v.set_at, v.uid) from public.fin_viewers v where v.workspace_id = p_workspace), '[]'::jsonb);
end;
$$;
revoke all on function public.fin_viewers_get(text) from public;
grant execute on function public.fin_viewers_get(text) to anon, authenticated;

create or replace function public.fin_viewers_set(p_workspace text, p_uid text, p_on boolean) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  if not coalesce(public.rows_is_owner(p_workspace), false) then
    raise exception 'нет доступа' using errcode = '42501';
  end if;
  if coalesce(p_on, false) then
    if not exists (select 1 from public.rows_members m where m.workspace_id = p_workspace and m.uid = p_uid) then
      raise exception 'Человека нет в команде' using errcode = '22023';
    end if;
    insert into public.fin_viewers (workspace_id, uid) values (p_workspace, p_uid) on conflict do nothing;
  else
    delete from public.fin_viewers v where v.workspace_id = p_workspace and v.uid = p_uid;
  end if;
  return public.fin_viewers_get(p_workspace);
end;
$$;
revoke all on function public.fin_viewers_set(text, text, boolean) from public;
grant execute on function public.fin_viewers_set(text, text, boolean) to anon, authenticated;

-- Человека убрали из команды: вернут — право само не оживёт.
create or replace function public.fin_viewers_clean() returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  delete from public.fin_viewers v where v.workspace_id = old.workspace_id and v.uid = old.uid;
  return null;
end;
$$;
revoke all on function public.fin_viewers_clean() from public, anon, authenticated;
drop trigger if exists rows_members_80_fin_view on public.rows_members;
create trigger rows_members_80_fin_view after delete on public.rows_members
  for each row execute function public.fin_viewers_clean();
