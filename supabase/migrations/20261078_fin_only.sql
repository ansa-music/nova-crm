-- =====================================================================
-- Nova CRM — с января столы только по Google-таблице, «Финстол» (26.12.2026).
--
-- Просьба: «с января всё шло от ориг финки, только с финстола — и у ОС, и у
-- технарей», «новый месяц ничего из своего стола не надо переносить».
--
-- Настройка — periods.finFrom документа workspace: месяц «YYYY-MM», с которого
-- столы ведутся только по таблице; "" или нет поля — столы Nova, как раньше.
-- Двойник на клиенте — isFinPeriod (src/utils/periods.ts). Менять вместе.
--
-- Что здесь:
--   1. Включение с января 2027 там, где подключена таблица (один раз).
--   2. Вкладка и строки такого месяца на столах Nova не заводятся: ни одной
--      функцией базы, ни старой вкладкой браузера.
--   3. «Финстол» чужого стола: стол технаря — кто его читает, стол ОС — ОС.
--   4. «Очередь ОС»: выдача доставлена и без строки на столе.
--   5. Ник переименовали — строки таблицы со старым именем остаются за человеком.
-- Прошлые месяцы не трогаются: решает месяц, В КОТОРЫЙ пишут, а не сегодня.
--
-- Скрипт повторяемый. Накатывать ДО выкладки сайта.
-- =====================================================================

-- С какого месяца столы ведутся только по таблице; '' — по-старому. У студии
-- таблицы нет, для неё всегда ''.
create or replace function public.fin_only_from(p_workspace text) returns text
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select c.data -> 'periods' ->> 'finFrom'
    from public.core_docs c
    where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace and not c.deleted
      and coalesce(c.data -> 'site' ->> 'profile', '') <> 'studio'
      and jsonb_typeof(c.data -> 'periods' -> 'finFrom') = 'string'
      and c.data -> 'periods' ->> 'finFrom' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'), '')
$$;
revoke all on function public.fin_only_from(text) from public, anon, authenticated;

-- Период (целый месяц или половина) ведётся только по таблице.
create or replace function public.fin_only_period(p_workspace text, p_key text) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select f.v <> '' and coalesce(left(p_key, 7) >= f.v, false) from (select public.fin_only_from(p_workspace) as v) f
$$;
revoke all on function public.fin_only_period(text, text) from public, anon, authenticated;

-- То же для периода, который идёт сейчас.
create or replace function public.fin_only_now(p_workspace text) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select public.fin_only_period(p_workspace, public.rows_period_now(p_workspace))
$$;
revoke all on function public.fin_only_now(text) from public, anon, authenticated;

-- Вкладка стола — месяца, который ведётся по таблице: по имени вкладки
-- (month-<период>) или по её документу.
create or replace function public.fin_only_tab(p_workspace text, p_page text, p_tab text) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select public.fin_only_period(p_workspace, substring(p_tab from '^month-([0-9]{4}-[0-9]{2}(-[12])?)$'))
    or exists (
      select 1 from public.core_docs s
      where s.workspace_id = p_workspace and s.kind = 'subpage' and s.parent_id = p_page and s.id = p_tab
        and public.fin_only_period(p_workspace, s.data ->> 'monthKey'))
$$;
revoke all on function public.fin_only_tab(text, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 1. Включение. Один раз: поле уже есть (и пустое — «выключил Owner») — не
--    трогаем, а с февраля 2027 повторный накат никому ничего не включит.
-- ---------------------------------------------------------------------
update public.core_docs c
set data = jsonb_set(c.data, '{periods}',
  case when jsonb_typeof(c.data -> 'periods') = 'object' then c.data -> 'periods' else '{}'::jsonb end || '{"finFrom":"2027-01"}'::jsonb)
where c.kind = 'workspace' and c.parent_id = '' and c.id = c.workspace_id and not c.deleted
  and now() < '2027-02-01 00:00+05'::timestamptz
  and coalesce(c.data -> 'site' ->> 'profile', '') <> 'studio'
  and not coalesce(c.data -> 'periods' ? 'finFrom', false)
  and exists (select 1 from public.rows_workspaces w
    where w.workspace_id = c.workspace_id and w.live and public.nova_tenant_active(w.status, w.trial_until))
  and exists (select 1 from public.os_sheet s
    -- Owner выключил таблицу на столах — «Финстола» нет, и «Свою» не отнимаем.
    where s.workspace_id = c.workspace_id and s.token is not null and s.source is not null and s.desks_on);

-- ---------------------------------------------------------------------
-- 2. Вкладка и строки такого месяца на столах Nova не заводятся.
-- ---------------------------------------------------------------------

-- Старая вкладка браузера о настройке не знает: автопилот завёл бы январь,
-- сделал его главным на столе и затёр счётчики. Действует только для вошедших:
-- у миграций токена нет. Правка уже заведённой вкладки проходит.
create or replace function public.core_docs_fin_tab() returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if public.rows_uid() is not null
     and (tg_op = 'INSERT' or old.deleted or old.data ->> 'monthKey' is distinct from new.data ->> 'monthKey')
     and (public.fin_only_period(new.workspace_id, substring(new.id from '^month-([0-9]{4}-[0-9]{2}(-[12])?)$'))
       or public.fin_only_period(new.workspace_id, new.data ->> 'monthKey')) then
    raise exception 'Этот месяц ведётся в «Финстоле» — вкладку на столе не заводим. Обновите страницу.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.core_docs_fin_tab() from public, anon, authenticated;
drop trigger if exists core_docs_15_fin_tab on public.core_docs;
create trigger core_docs_15_fin_tab before insert or update on public.core_docs
  for each row when (new.kind = 'subpage' and not new.deleted)
  execute function public.core_docs_fin_tab();

-- То же для строк: забор заказа ОС, «Переназначить», вставка с сайта. Вкладка
-- января могла появиться до этого файла — новых строк в ней не будет, а уже
-- лежащие правятся как раньше: AFTER INSERT на «сохранить поверх» не срабатывает.
create or replace function public.desk_rows_fin_tab() returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if public.rows_uid() is not null and public.fin_only_tab(new.workspace_id, new.page_id, new.tab_id) then
    raise exception 'За этот месяц заказы ведутся в «Финстоле» — на стол их не добавить. Обновите страницу.' using errcode = '22023';
  end if;
  return null;
end;
$$;
revoke all on function public.desk_rows_fin_tab() from public, anon, authenticated;
drop trigger if exists desk_rows_fin_tab on public.desk_rows;
create trigger desk_rows_fin_tab after insert on public.desk_rows
  for each row when (new.tab_id <> '')
  execute function public.desk_rows_fin_tab();

-- Копия из 20261065 (там же и единственный, кто её зовёт, — order_deliver: на
-- null отвечает «client»).
create or replace function public.desk_period_tab(p_workspace text, p_page text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  pg jsonb;
  st jsonb;
  v_period text;
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_tz text := public.rows_tz(p_workspace);
  sub record;
  src jsonb;
  cols jsonb;
  stems text[] := array['январ','феврал','март','апрел','ма[йя]','июн','июл','август','сентябр','октябр','ноябр','декабр'];
  toks text[];
  named integer[];
  t text;
  i integer;
  yr text;
  born text;
  weak_id text;
  weak_cols jsonb;
  v_order numeric;
begin
  select c.data into pg from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and c.id = p_page and not c.deleted;
  if not found then
    return null;
  end if;
  v_period := public.rows_period_now(p_workspace);
  -- 20261078: за этот месяц столы ведутся по таблице — вкладку не ищем и не заводим.
  if v_period is null or public.fin_only_period(p_workspace, v_period) then
    return null;
  end if;

  select s.id, s.data into sub from public.core_docs s
  where s.workspace_id = p_workspace and s.kind = 'subpage' and s.parent_id = p_page and not s.deleted
    and coalesce(s.data ->> 'personalOwnerUid', '') = ''
    and ((pg ->> 'autoMonthKey' = v_period and s.id = pg ->> 'autoMonthSubPageId')
      or s.id = 'month-' || v_period
      or (s.data ->> 'monthKey' = v_period and coalesce(s.data -> 'isArchived', 'false'::jsonb) <> 'true'::jsonb))
  order by (pg ->> 'autoMonthKey' = v_period and s.id = pg ->> 'autoMonthSubPageId') desc nulls last,
           (s.id = 'month-' || v_period) desc, s.id
  limit 1;
  if found then
    cols := case when jsonb_typeof(sub.data -> 'columns') = 'array' and jsonb_array_length(sub.data -> 'columns') > 0
                 then sub.data -> 'columns' else pg -> 'columns' end;
    return jsonb_build_object('tab', sub.id, 'columns', cols);
  end if;

  -- Целый месяц — ещё и вкладка, названная руками (matchMonthName).
  if length(v_period) = 7 then
    for sub in
      select s.id, s.data from public.core_docs s
      where s.workspace_id = p_workspace and s.kind = 'subpage' and s.parent_id = p_page and not s.deleted
        and coalesce(s.data ->> 'personalOwnerUid', '') = ''
        and coalesce(s.data -> 'isArchived', 'false'::jsonb) <> 'true'::jsonb
      order by case when jsonb_typeof(s.data -> 'createdAt') = 'number' then (s.data ->> 'createdAt')::numeric else 0 end desc, s.id
    loop
      toks := regexp_split_to_array(public.nova_lower_ru(sub.data ->> 'name'), '[^0-9a-zа-яё]+');
      named := '{}';
      yr := null;
      foreach t in array toks loop
        for i in 1 .. 12 loop
          if t ~ ('^' || stems[i] || case when i = 5 then '$' else '' end) and not (i = any (named)) then
            named := named || i;
          end if;
        end loop;
        if yr is null and t ~ '^[0-9]{4}$' then yr := t; end if;
      end loop;
      if yr is null then
        foreach t in array toks loop
          if yr is null and t ~ '^[0-9]{2}$' then yr := substr(v_period, 1, 2) || t; end if;
        end loop;
      end if;
      if cardinality(named) <> 1 or named[1] <> substr(v_period, 6, 2)::integer then
        continue;
      end if;
      cols := case when jsonb_typeof(sub.data -> 'columns') = 'array' and jsonb_array_length(sub.data -> 'columns') > 0
                   then sub.data -> 'columns' else pg -> 'columns' end;
      if yr is not null then
        if yr = substr(v_period, 1, 4) then
          return jsonb_build_object('tab', sub.id, 'columns', cols);
        end if;
        continue;
      end if;
      if weak_id is null and jsonb_typeof(sub.data -> 'createdAt') = 'number' then
        born := to_char(to_timestamp((sub.data ->> 'createdAt')::numeric / 1000.0) at time zone coalesce(v_tz, 'Asia/Almaty'), 'YYYY-MM');
        if born = v_period or born = to_char(to_date(v_period || '-01', 'YYYY-MM-DD') - interval '1 day', 'YYYY-MM') then
          weak_id := sub.id;
          weak_cols := cols;
        end if;
      end if;
    end loop;
    if weak_id is not null then
      return jsonb_build_object('tab', weak_id, 'columns', weak_cols);
    end if;
  end if;

  -- Вкладки ещё нет — заводим (columnSource + createMonthTabOnce).
  select s.data into src from public.core_docs s
  where s.workspace_id = p_workspace and s.kind = 'subpage' and s.parent_id = p_page and not s.deleted
    and coalesce(s.data ->> 'personalOwnerUid', '') = ''
    and coalesce(s.data -> 'isArchived', 'false'::jsonb) <> 'true'::jsonb
    and (s.id = pg ->> 'defaultSubPageId' or coalesce(pg -> 'hideMainTab', 'false'::jsonb) = 'true'::jsonb)
  order by (s.id = pg ->> 'defaultSubPageId') desc nulls last,
           case when jsonb_typeof(s.data -> 'order') = 'number' then (s.data ->> 'order')::numeric else 0 end desc, s.id desc
  limit 1;
  cols := case when jsonb_typeof(src -> 'columns') = 'array' and jsonb_array_length(src -> 'columns') > 0
               then src -> 'columns' else pg -> 'columns' end;
  if jsonb_typeof(cols) is distinct from 'array' or jsonb_array_length(cols) = 0 then
    return null;
  end if;
  select coalesce(max(case when jsonb_typeof(s.data -> 'order') = 'number' then (s.data ->> 'order')::numeric end), -1) + 1 into v_order
  from public.core_docs s
  where s.workspace_id = p_workspace and s.kind = 'subpage' and s.parent_id = p_page and not s.deleted;
  select c.data into st from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace and not c.deleted;

  insert into public.core_docs (workspace_id, kind, parent_id, id, data)
  values (p_workspace, 'subpage', p_page, 'month-' || v_period, jsonb_build_object(
    'id', 'month-' || v_period,
    'pageId', p_page,
    'workspaceId', p_workspace,
    'name', public.desk_period_label(v_period, st -> 'periods'),
    'color', coalesce(src -> 'color', pg -> 'color', '"199 89% 48%"'::jsonb),
    'icon', coalesce(src -> 'icon', pg -> 'icon', '"LayoutGrid"'::jsonb),
    'order', v_order,
    'isArchived', false,
    'monthKey', v_period,
    'columns', cols,
    'createdAt', v_now,
    'updatedAt', v_now,
    'createdBy', coalesce(pg ->> 'responsibleUserId', pg ->> 'createdBy', '')))
  on conflict (workspace_id, kind, parent_id, id) do update
    set data = excluded.data, deleted = false
    where public.core_docs.deleted;
  return jsonb_build_object('tab', 'month-' || v_period, 'columns', cols);
end;
$$;
revoke all on function public.desk_period_tab(text, text) from public, anon, authenticated;

-- Копия из 20261068. Через неё идут все столы, которые заводит база:
-- одобрение участника, смена роли, стажёр → технарь, «Создать стол».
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
  v_fin boolean;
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
  v_fin := public.fin_only_period(p_workspace, v_period);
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
    'createdAt', v_now,
    'updatedAt', v_now)
    -- 20261078: месяц ведётся по таблице — стол без вкладки и без отметки о ней.
    -- Выключат настройку — автопилот сам увидит, что вкладки месяца нет.
    || case when v_fin then '{}'::jsonb else jsonb_build_object(
      'defaultSubPageId', 'month-' || v_period,
      'autoMonthKey', v_period,
      'autoMonthSubPageId', 'month-' || v_period,
      'osFieldKeys', public.desk_order_keys(v_cols) || jsonb_build_object('tabId', 'month-' || v_period, 'at', v_now)) end);
  if v_fin then
    return jsonb_build_object('pageId', v_id, 'state', 'created', 'name', v_name);
  end if;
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

-- Копия из 20261041.
create or replace function public.rows_carry_over(
  p_workspace text,
  p_page text,
  p_from_tab text,
  p_to_tab text,
  p_rows text[]
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  from_tab text := coalesce(p_from_tab, '');
  to_tab text := coalesce(p_to_tab, '');
  base double precision;
  now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  moved text[];
begin
  if me is null then
    raise exception 'no token' using errcode = '42501';
  end if;
  if from_tab = to_tab then
    raise exception 'same tab' using errcode = '22023';
  end if;
  if p_workspace not in (select public.rows_writable_workspaces()) then
    raise exception 'rows storage is not writable' using errcode = '42501';
  end if;
  if not ((p_workspace in (select public.rows_edit_all_workspaces())
           or (p_workspace, p_page) in (select e.workspace_id, e.page_id from public.rows_editable_pages() e))
          and (p_workspace, p_page) not in (select h.workspace_id, h.page_id from public.rows_owner_only_hidden() h)) then
    raise exception 'not a desk editor' using errcode = '42501';
  end if;
  if coalesce(array_length(p_rows, 1), 0) = 0 then
    return jsonb_build_object('moved', '[]'::jsonb, 'skipped', '[]'::jsonb);
  end if;

  -- 20261078: этот месяц ведётся по таблице — в него ничего не переносим. Ответ
  -- как «нечего переносить»: старая вкладка браузера его понимает.
  if public.fin_only_tab(p_workspace, p_page, to_tab) then
    return jsonb_build_object('moved', '[]'::jsonb,
      'skipped', to_jsonb(array(select distinct x from unnest(p_rows) x order by x)));
  end if;

  perform set_config('nova.carry_over', '1', true);
  base := public.rows_append_order(p_workspace, p_page, to_tab);

  with src as (
    select r.id, row_number() over (order by r.sort_order, r.created_at, r.id) - 1 as n
    from public.desk_rows r
    where r.workspace_id = p_workspace and r.page_id = p_page and r.tab_id = from_tab and r.id = any (p_rows)
      and not exists (
        select 1 from public.desk_rows t
        where t.workspace_id = p_workspace and t.page_id = p_page and t.tab_id = to_tab and t.id = r.id
      )
  ), upd as (
    update public.desk_rows d
    set tab_id = to_tab,
        sort_order = base + src.n,
        carried_from = from_tab,
        carried_at = now_ms,
        updated_at = now_ms
    from src
    where d.workspace_id = p_workspace and d.page_id = p_page and d.tab_id = from_tab and d.id = src.id
    returning d.id
  )
  select coalesce(array_agg(id order by id), '{}'::text[]) into moved from upd;

  -- Адреса: источник на столе ОС смотрит на копию → новая вкладка копии.
  update public.desk_rows s
  set mirror_tab_id = to_tab
  where s.workspace_id = p_workspace and s.mirror_page_id = p_page
    and coalesce(s.mirror_tab_id, '') = from_tab and s.mirror_row_id = any (moved);
  -- Копии перенесённых источников (перенос на столе ОС) → новая вкладка источника.
  update public.desk_rows c
  set src_tab_id = to_tab
  where c.workspace_id = p_workspace and c.src_page_id = p_page
    and coalesce(c.src_tab_id, '') = from_tab and c.src_row_id = any (moved);
  -- Оценка заказа ключуется адресом строки; её период (month_key) не меняем.
  update public.order_ratings o
  set tab_id = to_tab
  where o.workspace_id = p_workspace and o.page_id = p_page and o.tab_id = from_tab and o.row_id = any (moved)
    and not exists (
      select 1 from public.order_ratings x
      where x.workspace_id = p_workspace and x.page_id = p_page and x.tab_id = to_tab and x.row_id = o.row_id
    );

  return jsonb_build_object(
    'moved', to_jsonb(moved),
    'skipped', to_jsonb(array(select s.x from (select unnest(p_rows) as x except select unnest(moved)) s order by s.x))
  );
end;
$$;
revoke all on function public.rows_carry_over(text, text, text, text, text[]) from public;
grant execute on function public.rows_carry_over(text, text, text, text, text[]) to anon, authenticated;

-- Копия из 20261045.
create or replace function public.rows_tech_sync(
  p_workspace text,
  p_page text,
  p_tab text,
  p_items jsonb default null,
  p_force boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  tab text := coalesce(p_tab, '');
  force boolean := coalesce(p_force, false);
  edit_all boolean;
  acl public.rows_page_acl%rowtype;
  tk jsonb;
  period text;
  fin boolean;
  ids text[];
  rid text;
  item jsonb;
  items jsonb := '[]'::jsonb;
  more boolean := false;
  prev_timeout text;
begin
  if me is null then
    raise exception 'rows_tech_sync: нужен вход' using errcode = '42501';
  end if;
  if p_workspace is null or p_workspace not in (select public.rows_writable_workspaces()) then
    raise exception 'rows_tech_sync: хранилище строк закрыто' using errcode = '42501';
  end if;
  if p_items is not null and jsonb_typeof(p_items) <> 'null' then
    if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 50 or exists (
      select 1 from jsonb_array_elements(p_items) e
      where jsonb_typeof(e.value) <> 'object'
         or coalesce(jsonb_typeof(e.value -> 'row'), '') <> 'string'
         or e.value ->> 'row' = ''
    ) then
      raise exception 'rows_tech_sync: p_items — массив до 50 элементов {row}' using errcode = '22023';
    end if;
  end if;

  select * into acl from public.rows_page_acl a where a.workspace_id = p_workspace and a.page_id = p_page;
  if not found or acl.os_desk or starts_with(coalesce(p_page, ''), 'osdesk_') or acl.responsible_uid is null then
    return jsonb_build_object('status', 'out_of_scope', 'items', '[]'::jsonb);
  end if;
  edit_all := p_workspace in (select public.rows_edit_all_workspaces());
  if not edit_all and not ((p_workspace, p_page) in (select e.workspace_id, e.page_id from public.rows_editable_pages() e)) then
    raise exception 'rows_tech_sync: не редактор стола' using errcode = '42501';
  end if;
  -- Стол «только для Owner» ведёт только Owner (Тимлид+ его строк не видит).
  if exists (select 1 from public.rows_owner_only o where o.workspace_id = p_workspace and o.page_id = p_page)
     and not coalesce(public.rows_is_owner(p_workspace), false) then
    raise exception 'rows_tech_sync: стол только для Owner' using errcode = '42501';
  end if;
  if force and not edit_all then
    raise exception 'rows_tech_sync: «Передать ОС» — Owner или Тимлид+' using errcode = '42501';
  end if;
  if not coalesce(public.rows_tech_fills(p_workspace, p_page), false) then
    return jsonb_build_object('status', 'out_of_scope', 'items', '[]'::jsonb);
  end if;
  if not coalesce((select w.tech_sync from public.rows_workspaces w where w.workspace_id = p_workspace), false) then
    return jsonb_build_object('status', 'off', 'items', '[]'::jsonb);
  end if;
  if not coalesce(public.rows_core_live(p_workspace), false) then
    return jsonb_build_object('status', 'no_core', 'items', '[]'::jsonb);
  end if;

  tk := public.rows_tech_keys(p_workspace, p_page);
  period := public.rows_period_now(p_workspace);
  fin := public.fin_only_period(p_workspace, period);

  if p_items is null or jsonb_typeof(p_items) = 'null' then
    -- Все несвязанные строки вкладки с ником в столбце ОС.
    if tk is not null and tk ->> 'tabId' = tab and not fin then
      select coalesce(array_agg(q.id), '{}') into ids from (
        select x.id from public.desk_rows x
        where x.workspace_id = p_workspace and x.page_id = p_page and x.tab_id = tab
          and x.os_uid is null and btrim(coalesce(x.cells ->> (tk ->> 'os'), '')) <> ''
        order by x.sort_order, x.id
        limit 201
        for update skip locked
      ) q;
      if cardinality(ids) > 200 then
        more := true;
        ids := ids[1:200];
      end if;
    else
      ids := '{}';
    end if;
  else
    select coalesce(array_agg(q.id order by q.id), '{}') into ids from (
      select distinct e.value ->> 'row' as id from jsonb_array_elements(p_items) e
    ) q;
  end if;

  -- Ждать чужую правку строки дольше нельзя: пачка держит замки прежних
  -- строк. Не дождались — busy, клиент повторит.
  prev_timeout := current_setting('lock_timeout', true);
  perform set_config('lock_timeout', '400ms', true);
  foreach rid in array ids loop
    begin
      -- 20261078: месяц ведётся по таблице — новый заказ на стол ОС не кладём.
      -- Без карты столбцов у связанных строк догоняется только статус: заказ
      -- прошлого месяца не снимется с прежнего ОС, ведь положить его некуда.
      item := public.rows_tech_sync_item(p_workspace, p_page, tab, rid, force, acl.responsible_uid,
        case when not fin then tk end, case when not fin then period end);
      if fin and tk ->> 'tabId' = tab and exists (
        select 1 from public.desk_rows x
        left join public.rows_members m on m.workspace_id = x.workspace_id and m.uid = x.os_uid
        where x.workspace_id = p_workspace and x.page_id = p_page and x.tab_id = tab and x.id = rid and x.os_uid is not null
          and public.rows_js_trim(x.cells ->> (tk ->> 'os')) <> coalesce(public.rows_js_trim(m.os_nick_value), '')
      ) then
        -- Ник сменили, а заказ у прежнего ОС — скажем, как для начатого заказа.
        item := item || jsonb_build_object('osFixed', true);
      end if;
    exception
      when lock_not_available or deadlock_detected then
        item := jsonb_build_object('row', rid, 'code', 'busy');
      when unique_violation then
        item := jsonb_build_object('row', rid, 'code', 'src_conflict');
      when others then
        item := jsonb_build_object('row', rid, 'code', 'error', 'detail', sqlstate);
    end;
    items := items || jsonb_build_array(item);
  end loop;
  perform set_config('lock_timeout', coalesce(nullif(prev_timeout, ''), '0'), true);

  return jsonb_build_object('status', 'ok', 'period', period, 'items', items, 'more', more);
end;
$$;
revoke all on function public.rows_tech_sync(text, text, text, jsonb, boolean) from public;
grant execute on function public.rows_tech_sync(text, text, text, jsonb, boolean) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. «Финстол» чужого стола. Копия из 20261070. Ссылку на таблицу и листы
--    по-прежнему видит только руководство (lead), «Комментарий» и «Почта» не
--    отдаются никому, «скрыть суммы» действует и здесь (os_sheet_mine).
-- ---------------------------------------------------------------------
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
  return next;
end;
$$;
revoke all on function public.os_sheet_desk(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. «Очередь ОС». Копия из 20261064.
-- ---------------------------------------------------------------------
create or replace function public.os_queue_delivered(p_workspace text, p_id text, p_token text, p_page text, p_tab text, p_row text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  r public.os_queue_issues%rowtype;
  v_at boolean := nullif(btrim(coalesce(p_page, '')), '') is not null and nullif(btrim(coalesce(p_row, '')), '') is not null;
begin
  perform public.os_queue_require_view(p_workspace);
  -- 20261078: старая вкладка положила заказ в январь «Своей» (заведён заранее или
  -- так назвали «Основную») — ОС его там не увидит: считаем, что строки нет.
  if v_at and (public.fin_only_tab(p_workspace, p_page, coalesce(p_tab, '')) or coalesce(p_tab, '') = '' and exists (
      select 1 from public.core_docs c
      where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and c.id = p_page
        and public.fin_only_period(p_workspace, c.data ->> 'mainTabMonthKey'))) then
    v_at := false;
  end if;
  -- Месяц ведётся по таблице — строки на столе нет, заказ ОС впишет сам.
  if not v_at and not public.fin_only_now(p_workspace) then
    raise exception 'Нужен адрес строки' using errcode = '22023';
  end if;
  select * into r from public.os_queue_issues where workspace_id = p_workspace and id = p_id for update;
  if not found then
    raise exception 'Выдачи нет' using errcode = 'P0002';
  end if;
  -- Токен проверяется независимо от статуса: отменили, пока строка ложилась
  -- (захват протух), — адрес запоминаем, статус оставляем «отменена», клиент
  -- подскажет удалить строку. Чужой или старый токен — отказ.
  if p_token is null or r.claim_token is distinct from p_token or r.claim_uid is distinct from me then
    raise exception 'Выдачу сейчас довозит другая сессия' using errcode = '42501';
  end if;
  update public.os_queue_issues set
    status = case when status = 'cancelled' then status else 'delivered' end,
    delivered_at = coalesce(delivered_at, public.os_queue_now_ms()), delivered_by = me,
    desk_page = case when v_at then left(p_page, 200) end,
    desk_tab = case when v_at then left(coalesce(p_tab, ''), 200) end,
    desk_row = case when v_at then left(p_row, 200) end,
    claim_at = null, next_try_at = null, last_error = null
  where workspace_id = p_workspace and id = p_id
  returning * into r;
  return public.os_queue_issue_json(r, true);
end;
$$;
revoke all on function public.os_queue_delivered(text, text, text, text, text, text) from public;
grant execute on function public.os_queue_delivered(text, text, text, text, text, text) to anon, authenticated;

create or replace function public.os_queue_state(p_workspace text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_manage boolean := public.os_queue_can_manage(p_workspace);
  v_lead boolean := public.os_queue_is_lead(p_workspace);
  v_now bigint := public.os_queue_now_ms();
  v_fin boolean := public.fin_only_now(p_workspace);
begin
  return jsonb_build_object(
    'settings', coalesce((
      select jsonb_build_object('dayStart', s.day_start, 'nightStart', s.night_start, 'rev', s.rev, 'updatedAt', s.updated_at)
      from public.os_queue_settings s where s.workspace_id = p_workspace
    ), jsonb_build_object('dayStart', 540, 'nightStart', 1260, 'rev', 0, 'updatedAt', 0)),
    'canManage', v_manage,
    'canAssign', v_lead,
    'isOs', public.os_queue_is_os(p_workspace, me),
    'now', v_now,
    'responsibles', coalesce((
      select jsonb_agg(r.uid order by r.added_at, r.uid)
      from public.os_queue_responsibles r where r.workspace_id = p_workspace
    ), '[]'::jsonb),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
          'uid', m.uid, 'shift', m.shift, 'pos', m.pos, 'paused', m.paused,
          'eligible', public.os_queue_is_os(p_workspace, m.uid))
        order by m.shift, m.pos, m.uid)
      from public.os_queue_members m where m.workspace_id = p_workspace
    ), '[]'::jsonb),
    'next', jsonb_build_object(
      'day', public.os_queue_next(p_workspace, 'day'),
      'night', public.os_queue_next(p_workspace, 'night')),
    'templates', jsonb_build_object(
      'day', coalesce((select to_jsonb(t.uids) from public.os_queue_templates t where t.workspace_id = p_workspace and t.shift = 'day'), '[]'::jsonb),
      'night', coalesce((select to_jsonb(t.uids) from public.os_queue_templates t where t.workspace_id = p_workspace and t.shift = 'night'), '[]'::jsonb)),
    -- Журнал за 36 часов: хватает на «сегодня» и на ночную смену через полночь.
    -- Разобранный заказ (payload) — только тем, кто выдаёт, и получателю.
    -- 20261078: свои выдачи без строки на столе — неделю: их вписывают в таблицу руками.
    'issues', coalesce((
      select jsonb_agg(public.os_queue_issue_json(i, v_manage or i.recipient_uid = me) order by i.issued_at desc)
      from public.os_queue_issues i
      where i.workspace_id = p_workspace
        and (i.issued_at > v_now - 36 * 3600000 or v_fin and i.issued_at > v_now - 7 * 86400000 and i.recipient_uid = me and i.status <> 'cancelled' and i.desk_row is null)
        and i.id in (
          select x.id from public.os_queue_issues x
          where x.workspace_id = p_workspace
            and (x.issued_at > v_now - 36 * 3600000 or v_fin and x.issued_at > v_now - 7 * 86400000 and x.recipient_uid = me and x.status <> 'cancelled' and x.desk_row is null)
          order by x.issued_at desc
          limit 300)
    ), '[]'::jsonb));
end;
$$;
revoke all on function public.os_queue_state(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Ник переименовали, а в таблице ещё стоит прежнее имя. Оно остаётся за
--    человеком записью в os_sheet_people с пометкой 'nova:rename': решение
--    руководства она не перебивает, а сама уступает и ему, и новому владельцу
--    этого ника — иначе чужие клиенты ушли бы прежнему.
-- ---------------------------------------------------------------------
create or replace function public.os_sheet_keep_name(p_workspace text, p_kind text, p_uid text, p_old text, p_new text) returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_key text := public.os_sheet_name_key(p_old);
begin
  if coalesce(v_key, '') = '' or v_key = public.os_sheet_name_key(p_new)
     or not exists (select 1 from public.rows_members m where m.workspace_id = p_workspace and m.uid = p_uid) then
    return;
  end if;
  -- Имя держалось за тем, кто носил его раньше, — теперь за последним.
  delete from public.os_sheet_people p
  where p.workspace_id = p_workspace and p.kind = p_kind and p.key = v_key and p.updated_by = 'nova:rename' and p.uid is distinct from p_uid;
  -- Этим именем зовётся кто-то ещё — не закрепляем.
  if exists (select 1 from public.os_sheet_owners(p_workspace, p_kind) o where o.key = v_key and o.uid is distinct from p_uid) then
    return;
  end if;
  insert into public.os_sheet_people as p (workspace_id, kind, key, name, uid, updated_at, updated_by)
  values (p_workspace, p_kind, v_key, left(public.rows_js_trim(p_old), 100), p_uid, now(), 'nova:rename')
  on conflict (workspace_id, kind, key) do nothing;
end;
$$;
revoke all on function public.os_sheet_keep_name(text, text, text, text, text) from public, anon, authenticated;

-- Подпись ника меняют core_nick_rename, person_rename и редактор вариантов —
-- все они пишут список в документ workspace.
create or replace function public.core_docs_keep_name() returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  k record;
  x record;
begin
  for k in select * from (values ('os', 'responsibleOptions', 'osNickValue'), ('tech', 'techNickOptions', 'techNickValue')) v(kind, list, val) loop
    if old.data -> k.list is not distinct from new.data -> k.list
       or jsonb_typeof(old.data -> k.list) is distinct from 'array' or jsonb_typeof(new.data -> k.list) is distinct from 'array' then
      continue;
    end if;
    for x in
      select min(m.id) as uid, a.o ->> 'label' as was, b.o ->> 'label' as label
      from jsonb_array_elements(old.data -> k.list) a(o)
      join jsonb_array_elements(new.data -> k.list) b(o) on b.o ->> 'value' = a.o ->> 'value' and b.o ->> 'label' is distinct from a.o ->> 'label'
      join public.core_docs m on m.workspace_id = new.workspace_id and m.kind = 'member' and m.parent_id = '' and not m.deleted
        and m.data ->> k.val = a.o ->> 'value'
      group by 2, 3 having count(distinct m.id) = 1
    loop
      perform public.os_sheet_keep_name(new.workspace_id, k.kind, x.uid, x.was, x.label);
    end loop;
  end loop;
  return null;
exception when others then
  -- Имя в таблице — не повод отменять переименование.
  raise warning 'core_docs_keep_name: %', sqlstate;
  return null;
end;
$$;
revoke all on function public.core_docs_keep_name() from public, anon, authenticated;
drop trigger if exists core_docs_70_keep_name on public.core_docs;
create trigger core_docs_70_keep_name after update on public.core_docs
  for each row when (new.kind = 'workspace' and not new.deleted)
  execute function public.core_docs_keep_name();

-- У человека с двумя ролями ник может быть только здесь (в списке — одной роли).
create or replace function public.people_keep_name() returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_kind text;
begin
  foreach v_kind in array array['os', 'tech'] loop
    if v_kind = any (new.roles) then
      perform public.os_sheet_keep_name(new.workspace_id, v_kind, new.uid, old.nick, new.nick);
    end if;
  end loop;
  return null;
exception when others then
  raise warning 'people_keep_name: %', sqlstate;
  return null;
end;
$$;
revoke all on function public.people_keep_name() from public, anon, authenticated;
drop trigger if exists people_keep_name on public.people;
create trigger people_keep_name after update of nick on public.people
  for each row when (new.uid is not null and old.nick is distinct from new.nick)
  execute function public.people_keep_name();

-- Копия из 20261070: прежнее имя уступает тому, кто носит его сейчас.
create or replace function public.os_sheet_owners(p_workspace text, p_kind text)
returns table (uid text, name text, key text)
language sql stable security definer
set search_path = public, pg_temp
as $$
  with link as (
    select p.uid, p.name, p.key, coalesce(p.updated_by = 'nova:rename', false) as kept from public.os_sheet_people p
    where p.workspace_id = p_workspace and p.kind = p_kind
  ), member as (
    select c.id as uid, c.data from public.core_docs c
    where c.workspace_id = p_workspace and c.kind = 'member' and c.parent_id = '' and not c.deleted
      and exists (select 1 from public.rows_members m where m.workspace_id = p_workspace and m.uid = c.id)
  ), option as (
    select o ->> 'value' as value, o ->> 'label' as label
    from public.core_docs w,
         jsonb_array_elements(case when jsonb_typeof(w.data -> (case p_kind when 'os' then 'responsibleOptions' else 'techNickOptions' end)) = 'array'
           then w.data -> (case p_kind when 'os' then 'responsibleOptions' else 'techNickOptions' end) else '[]'::jsonb end) o
    where w.workspace_id = p_workspace and w.kind = 'workspace' and w.parent_id = '' and w.id = p_workspace
      and jsonb_typeof(o) = 'object'
  ), nick as (
    -- Подпись из списка ников, а сохранённая у человека копия — только без неё:
    -- переименовали ник в списке — старое имя уже может быть чужим.
    select m.uid, coalesce(nullif(public.rows_js_trim(o.label), ''), m.data ->> (case p_kind when 'os' then 'osNick' else 'techNick' end)) as name
    from member m
    left join option o on o.value = nullif(m.data ->> (case p_kind when 'os' then 'osNickValue' else 'techNickValue' end), '')
    union
    select p.uid, p.nick from public.people p
    join public.rows_members m on m.workspace_id = p.workspace_id and m.uid = p.uid
    where p.workspace_id = p_workspace and not p.archived and p_kind = any (p.roles)
  ), auto as (
    select n.uid, public.rows_js_trim(n.name) as name, public.os_sheet_name_key(n.name) as key from nick n
    where public.os_sheet_name_key(n.name) <> ''
      -- Об этом имени руководство уже решило.
      and not exists (select 1 from link l where l.key = public.os_sheet_name_key(n.name) and not l.kept)
  )
  -- 20261078: прежнее имя держится за человеком, пока его не взял ником другой.
  select l.uid, l.name, l.key from link l
  where not l.kept or not exists (select 1 from auto a where a.key = l.key)
  union all
  -- Ник у двоих — ничей, пока руководство не свяжет.
  select case when count(distinct a.uid) = 1 then min(a.uid) end, min(a.name), a.key from auto a group by a.key
$$;
revoke all on function public.os_sheet_owners(text, text) from public, anon, authenticated;
