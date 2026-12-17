-- =====================================================================
-- Nova CRM — у человека один стол его роли, прошлый — в «Неактуальных».
--
-- Просьба владельца 17.12.2026: стажёр/Тимлид становится технарём — у него
-- сразу ОДИН стол, второго не бывает; технарь становится ОС — открывается
-- стол ОС, стол технаря уходит в архив (заказы целы, зайти можно кнопкой
-- «Прошлый стол»); вернули роль — прежний стол возвращается из архива.
--
-- 1. tech_desk_ensure — полная копия из 20261065 (правки — только здесь или
--    новее): из столов, где человек ответственный, первым берётся тот, что
--    он завёл сам; столы, где он лишь ответственный, — запасом (стажёр,
--    которому стол завёл Owner, получает именно его).
-- 2. Триггер core_docs_61_role_desks на документ участника — при смене роли,
--    второй роли или статуса:
--      стал/остался технарём  → живым остаётся один стол (тот, что отдал
--                               tech_desk_ensure), остальные СВОИ столы
--                               (createdBy = он) — в «Неактуальные»;
--      перестал быть технарём → свои столы технаря — в «Неактуальные»;
--      перестал быть ОС       → osdesk_{uid} — в «Неактуальные»;
--      стал ОС                → osdesk_{uid} из «Неактуальных» — обратно.
--    Owner и Admin не трогаются (у них столов бывает несколько). Чужие столы,
--    где человек только ответственный, не трогаются. Ничего не удаляется.
-- Файл повторяемый.
-- =====================================================================

create or replace function public.tech_desk_ensure(p_workspace text, p_uid text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  m jsonb;
  st jsonb;
  cur record;
  v_name text;
  v_base text;
  v_id text;
  v_cols jsonb;
  v_order numeric;
  v_period text;
  v_color text;
  colors text[] := array['243 75% 59%','271 81% 56%','199 89% 48%','152 60% 40%','38 92% 50%','0 72% 51%','330 81% 60%','24 75% 50%'];
  n integer := 1;
begin
  if coalesce(p_uid, '') = '' or p_uid !~ '^[A-Za-z0-9_-]{1,128}$' or not public.desk_auto_live(p_workspace) then
    return null;
  end if;
  select c.data into m from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'member' and c.parent_id = '' and c.id = p_uid and not c.deleted;
  if not found or not (public.member_is_tech(m) or coalesce(m ->> 'role', '') = 'owner') then
    return null;
  end if;

  -- Двое разом (одобрение и «Создать стол») — один стол.
  perform pg_advisory_xact_lock(hashtextextended('tech_desk:' || p_workspace || '/' || p_uid, 0));

  select c.id, c.data into cur from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and not c.deleted
    and c.data ->> 'responsibleUserId' = p_uid
    and coalesce(c.data -> 'osDesk', 'false'::jsonb) <> 'true'::jsonb
    and coalesce(c.data -> 'isDashboard', 'false'::jsonb) <> 'true'::jsonb
  -- 20261068: свой стол (завёл он сам или база за него) — раньше стола, где
  -- он только ответственный (Тимлид вёл чужие столы до смены роли).
  order by coalesce(c.data -> 'inactive', 'false'::jsonb) = 'true'::jsonb,
           coalesce(c.data ->> 'createdBy', '') <> p_uid,
           case when jsonb_typeof(c.data -> 'order') = 'number' then (c.data ->> 'order')::numeric else 0 end, c.id
  limit 1
  for update;
  if found then
    if coalesce(cur.data -> 'inactive', 'false'::jsonb) <> 'true'::jsonb then
      return jsonb_build_object('pageId', cur.id, 'state', 'exists', 'name', cur.data ->> 'name');
    end if;
    update public.core_docs c
    set data = (c.data - 'inactive' - 'inactiveAt' - 'inactiveBy') || jsonb_build_object('updatedAt', v_now)
    where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and c.id = cur.id;
    return jsonb_build_object('pageId', cur.id, 'state', 'restored', 'name', cur.data ->> 'name');
  end if;

  select c.data into st from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace and not c.deleted;
  v_period := public.rows_period_now(p_workspace);
  if st is null or v_period is null then
    return null;
  end if;
  v_cols := public.desk_template_columns(st);
  if jsonb_array_length(v_cols) = 0 then
    return null;
  end if;

  -- Имя стола — рабочий ник; занято другим столом — «Ник 2».
  v_base := left(coalesce(nullif(btrim(m ->> 'techNick'), ''), nullif(btrim(m ->> 'nickname'), ''), nullif(btrim(m ->> 'name'), ''), 'Стол'), 40);
  v_name := v_base;
  while n < 50 and exists (
    select 1 from public.core_docs c
    where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and not c.deleted
      and public.nova_lower_ru(btrim(c.data ->> 'name')) = public.nova_lower_ru(v_name)
  ) loop
    n := n + 1;
    v_name := v_base || ' ' || n;
  end loop;

  select coalesce(max(case when jsonb_typeof(c.data -> 'order') = 'number' then (c.data ->> 'order')::numeric end), -1) + 1 into v_order
  from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and not c.deleted;
  v_color := colors[1 + (v_order::bigint % array_length(colors, 1))::integer];
  v_id := 'page_' || p_uid || '_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);

  insert into public.core_docs (workspace_id, kind, parent_id, id, data)
  values (p_workspace, 'page', '', v_id, jsonb_build_object(
    'id', v_id,
    'workspaceId', p_workspace,
    'name', v_name,
    'icon', 'LayoutGrid',
    'color', v_color,
    'order', v_order,
    'allowedUsers', jsonb_build_array(p_uid),
    'editableUsers', '[]'::jsonb,
    'responsibleUserId', p_uid,
    'createdBy', p_uid,
    'visibility', 'public',
    'columns', v_cols,
    'hideMainTab', true,
    -- Стол завела база: сессия технаря допишет тень в Firestore.
    'autoCreated', true,
    'defaultSubPageId', 'month-' || v_period,
    'autoMonthKey', v_period,
    'autoMonthSubPageId', 'month-' || v_period,
    'osFieldKeys', public.desk_order_keys(v_cols) || jsonb_build_object('tabId', 'month-' || v_period, 'at', v_now),
    'createdAt', v_now,
    'updatedAt', v_now));
  insert into public.core_docs (workspace_id, kind, parent_id, id, data)
  values (p_workspace, 'subpage', v_id, 'month-' || v_period, jsonb_build_object(
    'id', 'month-' || v_period,
    'pageId', v_id,
    'workspaceId', p_workspace,
    'name', public.desk_period_label(v_period, st -> 'periods'),
    'color', v_color,
    'icon', 'LayoutGrid',
    'order', 0,
    'isArchived', false,
    'monthKey', v_period,
    'columns', v_cols,
    'createdAt', v_now,
    'updatedAt', v_now,
    'createdBy', p_uid));
  return jsonb_build_object('pageId', v_id, 'state', 'created', 'name', v_name);
end;
$$;
revoke all on function public.tech_desk_ensure(text, text) from public, anon, authenticated;

-- Участник с ролью ОС (основной или второй) и в работе.
create or replace function public.member_is_os(d jsonb) returns boolean
language sql immutable
set search_path = public, pg_temp
as $$
  select coalesce(d ->> 'status', 'active') = 'active'
    and (coalesce(d ->> 'role', '') = 'os'
      or coalesce(case when jsonb_typeof(d -> 'extraRoles') = 'array' then d -> 'extraRoles' ? 'os' end, false))
$$;
revoke all on function public.member_is_os(jsonb) from public, anon, authenticated;

-- Стол в «Неактуальные» / обратно — те же поля, что пишет setPageInactive.
create or replace function public.desk_set_inactive(p_workspace text, p_page text, p_inactive boolean) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  if p_inactive then
    update public.core_docs c
    set data = c.data || jsonb_build_object('inactive', true, 'inactiveAt', v_now, 'inactiveBy', 'nova:role', 'updatedAt', v_now)
    where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and c.id = p_page and not c.deleted
      and coalesce(c.data -> 'inactive', 'false'::jsonb) <> 'true'::jsonb;
  else
    update public.core_docs c
    set data = (c.data - 'inactive' - 'inactiveAt' - 'inactiveBy') || jsonb_build_object('updatedAt', v_now)
    where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and c.id = p_page and not c.deleted
      and coalesce(c.data -> 'inactive', 'false'::jsonb) = 'true'::jsonb;
  end if;
end;
$$;
revoke all on function public.desk_set_inactive(text, text, boolean) from public, anon, authenticated;

create or replace function public.desk_role_tidy(p_workspace text, p_uid text, p_old jsonb, p_new jsonb) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  was_tech boolean := public.member_is_tech(coalesce(p_old, '{}'::jsonb));
  is_tech boolean := public.member_is_tech(p_new);
  was_os boolean := public.member_is_os(coalesce(p_old, '{}'::jsonb));
  is_os boolean := public.member_is_os(p_new);
  v_keep text;
  r record;
begin
  if coalesce(p_new ->> 'role', '') in ('owner', 'admin') or not public.desk_auto_live(p_workspace) then
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tech_desk:' || p_workspace || '/' || p_uid, 0));

  if is_tech then
    v_keep := public.tech_desk_ensure(p_workspace, p_uid) ->> 'pageId';
  end if;
  if is_tech or was_tech then
    for r in
      select c.id from public.core_docs c
      where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and not c.deleted
        and c.data ->> 'responsibleUserId' = p_uid
        and c.data ->> 'createdBy' = p_uid
        and coalesce(c.data -> 'osDesk', 'false'::jsonb) <> 'true'::jsonb
        and coalesce(c.data -> 'isDashboard', 'false'::jsonb) <> 'true'::jsonb
        and coalesce(c.data -> 'inactive', 'false'::jsonb) <> 'true'::jsonb
        and c.id is distinct from v_keep
    loop
      perform public.desk_set_inactive(p_workspace, r.id, true);
    end loop;
  end if;

  if was_os and not is_os then
    perform public.desk_set_inactive(p_workspace, 'osdesk_' || p_uid, true);
  elsif is_os and not was_os then
    perform public.desk_set_inactive(p_workspace, 'osdesk_' || p_uid, false);
  end if;
end;
$$;
revoke all on function public.desk_role_tidy(text, text, jsonb, jsonb) from public, anon, authenticated;

-- Только когда поменялись роль, вторая роль или статус (фото, «был в сети»,
-- ник сюда не доходят). Удаление участника столы не трогает — как раньше.
create or replace function public.core_docs_role_desks() returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if new.kind <> 'member' or new.deleted or new.parent_id <> '' then
    return new;
  end if;
  if tg_op = 'UPDATE' and not old.deleted
     and coalesce(old.data ->> 'role', '') = coalesce(new.data ->> 'role', '')
     and coalesce(old.data -> 'extraRoles', '[]'::jsonb) = coalesce(new.data -> 'extraRoles', '[]'::jsonb)
     and coalesce(old.data ->> 'status', 'active') = coalesce(new.data ->> 'status', 'active') then
    return new;
  end if;
  begin
    perform public.desk_role_tidy(new.workspace_id, new.id,
      case when tg_op = 'UPDATE' and not old.deleted then old.data end, new.data);
  exception when others then
    raise warning 'desk_role_tidy %/%: %', new.workspace_id, new.id, sqlerrm;
  end;
  return new;
end;
$$;
revoke all on function public.core_docs_role_desks() from public, anon, authenticated;

drop trigger if exists core_docs_61_role_desks on public.core_docs;
create trigger core_docs_61_role_desks
  after insert or update on public.core_docs
  for each row when (new.kind = 'member')
  execute function public.core_docs_role_desks();
