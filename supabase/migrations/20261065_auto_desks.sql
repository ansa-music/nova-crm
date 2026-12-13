-- =====================================================================
-- Nova CRM — стол технаря сам и заказ в столе сразу.
--
-- 1. СТОЛ НОВОМУ ТЕХНАРЮ. Раньше стол заводил сам технарь («Новый стол»), и
--    пока он этого не сделал, заказу было некуда лечь. Теперь стол заводит
--    база в той же транзакции, в которой человек стал технарём: одобрение
--    заявки, приглашение, «Взять в команду» у стажёра, смена роли, вторая
--    роль. Один триггер на документ участника — все пути сразу.
--      tech_desk_ensure(ws, uid)  — внутренняя: есть живой стол — отдаёт его,
--                                   есть «неактуальный» — возвращает в работу,
--                                   нет — заводит (столбцы шаблона, вкладка
--                                   текущего периода, карта столбцов);
--      desk_ensure(ws, uid)       — RPC для руководства (и за себя): кнопка
--                                   «Создать стол» тем, у кого его нет.
-- 2. ЗАКАЗ — В СТОЛ СРАЗУ. Раньше строку писала вкладка самого технаря: сайт
--    у него закрыт — заказ висел «Выдан». order_deliver(ws, id) кладёт
--    выданный заказ в стол назначенного одной транзакцией: место, ячейки,
--    визитка, подсветка, «в столе». Зовёт выдающий сразу после выдачи;
--    автозаезд технаря остался страховкой.
--
-- Работает только там, где столы и участники в Supabase (rows_core_live) и
-- хранилище живое. Существующих функций не меняет. Файл повторяемый.
-- =====================================================================

-- Нижний регистр кириллицы без оглядки на локаль базы.
create or replace function public.nova_lower_ru(p text) returns text
language sql immutable
set search_path = public, pg_temp
as $$
  select translate(lower(coalesce(p, '')),
    'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ', 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя')
$$;
revoke all on function public.nova_lower_ru(text) from public, anon, authenticated;

-- Хранилище компании живое и компания действует (без оглядки на то, кто зовёт).
create or replace function public.desk_auto_live(p_workspace text) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select w.live and public.nova_tenant_active(w.status, w.trial_until)
    from public.rows_workspaces w where w.workspace_id = p_workspace), false)
    and coalesce(public.rows_core_live(p_workspace), false)
$$;
revoke all on function public.desk_auto_live(text) from public, anon, authenticated;

-- Документ участника описывает работающего технаря.
create or replace function public.member_is_tech(d jsonb) returns boolean
language sql immutable
set search_path = public, pg_temp
as $$
  select coalesce(d ->> 'status', 'active') = 'active'
    and (coalesce(d ->> 'role', '') = 'manager'
      or coalesce(case when jsonb_typeof(d -> 'extraRoles') = 'array' then d -> 'extraRoles' ? 'manager' end, false))
$$;
revoke all on function public.member_is_tech(jsonb) from public, anon, authenticated;

-- Название периода — как periodLabel (src/utils/periods.ts).
create or replace function public.desk_period_label(p_key text, p_periods jsonb) returns text
language plpgsql immutable
set search_path = public, pg_temp
as $$
declare
  nom text[] := array['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
  gen text[] := array['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
  y integer;
  m integer;
  last_day integer;
  split integer := 15;
begin
  if p_key !~ '^[0-9]{4}-(0[1-9]|1[0-2])(-[12])?$' then
    return p_key;
  end if;
  y := substr(p_key, 1, 4)::integer;
  m := substr(p_key, 6, 2)::integer;
  if length(p_key) = 7 then
    return nom[m] || ' ' || y;
  end if;
  if jsonb_typeof(p_periods -> 'splitDay') = 'number' then
    split := greatest(10, least(20, trunc((p_periods ->> 'splitDay')::numeric)::integer));
  end if;
  last_day := extract(day from (make_date(y, m, 1) + interval '1 month - 1 day'))::integer;
  split := least(split, last_day - 1);
  if right(p_key, 1) = '1' then
    return '1–' || split || ' ' || gen[m] || ' ' || y;
  end if;
  return (split + 1) || '–' || last_day || ' ' || gen[m] || ' ' || y;
end;
$$;
revoke all on function public.desk_period_label(text, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Какой столбец что значит — findQuickOrderColumns + mergeColumnPicks
-- (src/utils/quickOrder.ts): сначала видимые столбцы, потом скрытые; сверху —
-- столбец статуса. Менять вместе с клиентом.
-- ---------------------------------------------------------------------
create or replace function public.desk_order_keys(p_cols jsonb) returns jsonb
language plpgsql immutable
set search_path = public, pg_temp
as $$
declare
  c record;
  l_client text; t_text text;
  l_phone text;
  l_os text; t_os text;
  t_price text; l_price text;
  l_persons text; l_minutes text;
  t_link text; l_link text;
  t_date text;
  l_deadline text;
  t_status text;
begin
  if p_cols is null or jsonb_typeof(p_cols) <> 'array' then
    return '{}'::jsonb;
  end if;
  for c in
    select e.value ->> 'key' as k, coalesce(e.value ->> 'type', 'text') as t,
           btrim(public.nova_lower_ru(e.value ->> 'label')) as l
    from jsonb_array_elements(p_cols) with ordinality as e(value, ord)
    where jsonb_typeof(e.value) = 'object' and coalesce(e.value ->> 'key', '') <> ''
    order by coalesce(e.value -> 'hidden', 'false'::jsonb) = 'true'::jsonb, e.ord
  loop
    if l_client is null and c.l ~ 'клиент|назван|имя' then l_client := c.k; end if;
    if t_text is null and c.t = 'text' then t_text := c.k; end if;
    if l_phone is null and c.l ~ 'номер|тел|phone' then l_phone := c.k; end if;
    if l_os is null and (c.l = 'ос' or c.l ~ '\mos\M') then l_os := c.k; end if;
    if t_os is null and c.t = 'responsible' then t_os := c.k; end if;
    if t_price is null and c.t = 'currency' then t_price := c.k; end if;
    if l_price is null and c.l ~ 'цена|сумм|чек' then l_price := c.k; end if;
    if l_persons is null and c.l ~ 'перс' then l_persons := c.k; end if;
    if l_minutes is null and c.l ~ 'мин' then l_minutes := c.k; end if;
    if t_link is null and c.t = 'url' then t_link := c.k; end if;
    if l_link is null and c.l ~ 'ссылк|сайт|link|url' then l_link := c.k; end if;
    if t_date is null and c.t = 'date' then t_date := c.k; end if;
    if l_deadline is null and c.l ~ 'дедлайн|сдач|срок|deadline' then l_deadline := c.k; end if;
    if t_status is null and c.t = 'status' then t_status := c.k; end if;
  end loop;
  return jsonb_strip_nulls(jsonb_build_object(
    'client', coalesce(l_client, t_text),
    'phone', l_phone,
    'os', coalesce(l_os, t_os),
    'price', coalesce(t_price, l_price),
    'persons', l_persons,
    'minutes', l_minutes,
    'link', coalesce(t_link, l_link),
    'date', t_date,
    'deadline', l_deadline,
    'status', t_status));
end;
$$;
revoke all on function public.desk_order_keys(jsonb) from public, anon, authenticated;

-- Статус «В работе» списка workspace — findInProgressStatusOption.
create or replace function public.desk_in_progress_status(p_options jsonb) returns text
language sql immutable
set search_path = public, pg_temp
as $$
  select case
    when jsonb_typeof(p_options) is distinct from 'array' or jsonb_array_length(p_options) = 0 then 'in_progress'
    else coalesce(
      (select o.value ->> 'value' from jsonb_array_elements(p_options) with ordinality as o(value, ord)
       where public.nova_lower_ru(o.value ->> 'label') !~ '(^|\s)не(\s|$)'
         and public.nova_lower_ru(o.value ->> 'label') ~ 'в работе|работа|progress'
       order by o.ord limit 1),
      (select o.value ->> 'value' from jsonb_array_elements(p_options) as o(value)
       where o.value ->> 'value' = 'in_progress' limit 1))
  end
$$;
revoke all on function public.desk_in_progress_status(jsonb) from public, anon, authenticated;

-- Столбцы нового стола: шаблон «Конструктора» компании, иначе обычный набор.
create or replace function public.desk_template_columns(p_settings jsonb) returns jsonb
language plpgsql volatile
set search_path = public, pg_temp
as $$
declare
  tpl jsonb := p_settings -> 'site' -> 'deskTemplate' -> 'columns';
  c record;
  t text;
  k text;
  seen text[] := '{}';
  one jsonb;
  out_cols jsonb := '[]'::jsonb;
  n integer := 0;
begin
  if jsonb_typeof(tpl) is distinct from 'array' or jsonb_array_length(tpl) = 0 then
    tpl := '[
      {"key":"name","label":"Название","type":"text","width":220},
      {"key":"number","label":"Номер","type":"text","width":140},
      {"key":"status","label":"Статус","type":"status","width":150},
      {"key":"price","label":"Цена","type":"currency","width":140},
      {"key":"responsible","label":"ОС","type":"responsible","width":160}
    ]'::jsonb;
  end if;
  for c in select e.value as v from jsonb_array_elements(tpl) with ordinality as e(value, ord) order by e.ord limit 30 loop
    if jsonb_typeof(c.v) <> 'object' or coalesce(btrim(c.v ->> 'label'), '') = '' then
      continue;
    end if;
    t := coalesce(nullif(c.v ->> 'type', ''), 'text');
    -- Своё поле, которого у компании нет, — обычный текст (templateColumnsFor).
    if t = 'custom' and not exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(p_settings -> 'customFields') = 'array' then p_settings -> 'customFields' else '[]'::jsonb end) f
      where f ->> 'id' = c.v ->> 'customFieldId'
    ) then
      t := 'text';
    end if;
    k := coalesce(nullif(c.v ->> 'key', ''), 'col' || (n + 1));
    while k = any (seen) loop k := k || '_'; end loop;
    seen := seen || k;
    one := jsonb_build_object(
      'id', 'col_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 14),
      'key', k,
      'label', left(btrim(c.v ->> 'label'), 40),
      'type', t,
      'width', case when jsonb_typeof(c.v -> 'width') = 'number' then c.v -> 'width' else '150'::jsonb end,
      'order', n);
    if t = 'custom' then
      one := one || jsonb_build_object('customFieldId', c.v ->> 'customFieldId');
    end if;
    out_cols := out_cols || jsonb_build_array(one);
    n := n + 1;
  end loop;
  return out_cols;
end;
$$;
revoke all on function public.desk_template_columns(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Вкладка текущего периода стола: {tab, columns}. Как ensureMonthTab
-- (monthTabService.ts): та, что уже ведёт автопилот; id month-{период};
-- monthKey; имя («Декабрь 2026», «декабрь»); иначе — новая, со столбцами
-- вкладки, на которой стол открывается сейчас. Документ СТОЛА не трогаем:
-- «открывать по умолчанию» и автоперенос незавершённых делает автопилот, и
-- он смотрит на autoMonthKey.
-- ---------------------------------------------------------------------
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
  if v_period is null then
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

-- ---------------------------------------------------------------------
-- Стол технаря: есть — он, «неактуальный» — вернуть в работу, нет — завести.
-- Возвращает {pageId, state: exists | restored | created, name}; null — нельзя.
-- ---------------------------------------------------------------------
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
  order by coalesce(c.data -> 'inactive', 'false'::jsonb) = 'true'::jsonb,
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

-- Человек СТАЛ технарём (новый участник, смена роли, вторая роль, вернули) —
-- стол появляется сам. Обычные правки участника (фото, «был в сети», ник)
-- сюда не доходят. Сбой стола не отменяет приём человека.
create or replace function public.core_docs_tech_desk() returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if new.kind <> 'member' or new.deleted or not public.member_is_tech(new.data) then
    return new;
  end if;
  if tg_op = 'UPDATE' and not old.deleted and public.member_is_tech(old.data) then
    return new;
  end if;
  begin
    perform public.tech_desk_ensure(new.workspace_id, new.id);
  exception when others then
    raise warning 'tech_desk_ensure %/%: %', new.workspace_id, new.id, sqlerrm;
  end;
  return new;
end;
$$;
revoke all on function public.core_docs_tech_desk() from public, anon, authenticated;

drop trigger if exists core_docs_60_tech_desk on public.core_docs;
create trigger core_docs_60_tech_desk
  after insert or update on public.core_docs
  for each row when (new.kind = 'member')
  execute function public.core_docs_tech_desk();

-- «Создать стол» тому, у кого его нет: Owner, Тимлид — любому технарю,
-- технарь — себе.
create or replace function public.desk_ensure(p_workspace text, p_uid text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  r jsonb;
begin
  if me is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'desk_ensure: не участник workspace' using errcode = '42501';
  end if;
  if not (coalesce(public.rows_is_owner(p_workspace), false)
          or coalesce(public.rows_is_teamlead(p_workspace), false)
          or (p_uid = me and coalesce(public.rows_has_role(p_workspace, 'manager'), false))) then
    raise exception 'desk_ensure: столы заводят Owner и Тимлид' using errcode = '42501';
  end if;
  r := public.tech_desk_ensure(p_workspace, p_uid);
  if r is null then
    raise exception 'desk_ensure: человек не работает технарём или столы ещё не в Supabase' using errcode = 'P0002';
  end if;
  return r;
end;
$$;
revoke all on function public.desk_ensure(text, text) from public;
grant execute on function public.desk_ensure(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Счётчики стола (+1 заказ) — чтобы «занят» и «в работе» было видно сразу, а
-- не когда технарь откроет стол. Точные цифры перепишет сам стол.
-- ---------------------------------------------------------------------
create or replace function public.desk_load_bump(p_workspace text, p_page text, p_tab text, p_status text, p_os text, p_price numeric)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  d jsonb;
  s text := coalesce(nullif(p_status, ''), '_none');
  day text := to_char(now() at time zone coalesce(public.rows_tz(p_workspace), 'Asia/Almaty'), 'DD');
begin
  select l.data into d from public.desk_loads l
  where l.workspace_id = p_workspace and l.page_id = p_page and l.sub_page_id = p_tab for update;
  if not found then
    return;
  end if;
  d := public.nova_jnum_add(d, array['total'], 1);
  d := public.nova_jnum_add(d, array['statusCounts', s], 1);
  d := public.nova_jnum_add(d, array['dayCounts', day], 1);
  if coalesce(p_os, '') <> '' then
    d := public.nova_jnum_add(d, array['osCounts', p_os], 1);
  end if;
  if coalesce(p_price, 0) > 0 then
    d := public.nova_jnum_add(d, array['grandTotal'], p_price);
    d := public.nova_jnum_add(d, array['statusSums', s], p_price);
    d := public.nova_jnum_add(d, array['daySums', day], p_price);
  end if;
  update public.desk_loads l set data = d
  where l.workspace_id = p_workspace and l.page_id = p_page and l.sub_page_id = p_tab;
exception when others then
  return; -- счётчик — не повод терять заказ
end;
$$;

create or replace function public.nova_jnum_add(d jsonb, p_path text[], p_add numeric) returns jsonb
language plpgsql immutable
set search_path = public, pg_temp
as $$
declare
  base jsonb := case when jsonb_typeof(d) = 'object' then d else '{}'::jsonb end;
  cur numeric := 0;
begin
  if cardinality(p_path) = 2 and jsonb_typeof(base -> p_path[1]) is distinct from 'object' then
    base := base || jsonb_build_object(p_path[1], '{}'::jsonb);
  end if;
  if jsonb_typeof(base #> p_path) = 'number' then
    cur := (base #>> p_path)::numeric;
  end if;
  return jsonb_set(base, p_path, to_jsonb(cur + p_add), true);
end;
$$;
revoke all on function public.desk_load_bump(text, text, text, text, text, numeric) from public, anon, authenticated;
revoke all on function public.nova_jnum_add(jsonb, text[], numeric) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Выданный заказ — в стол назначенного, одной транзакцией.
-- Ответ: {state, order?, pageId?, tabId?, rowId?, deskName?}
--   delivered — положили сейчас; already — уже в столе;
--   os        — заказ со стола ОС, его везёт сессия ОС;
--   picking   — технарь сам забирает его прямо сейчас;
--   client    — эту компанию раскладывает браузер (NOVA Studio) или
--               хранилище не в Supabase;
--   no_desk   — стол завести не удалось;
--   not_assigned — заказ уже не «Выдан» (отозван, отменён, перевыдан).
-- Кто может: сам назначенный, Owner, Тимлид, ОС — автор заказа.
-- ---------------------------------------------------------------------
create or replace function public.order_deliver(p_workspace text, p_id text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_full boolean;
  o public.work_orders%rowtype;
  x public.desk_rows%rowtype;
  d jsonb;
  st jsonb;
  desk record;
  made jsonb;
  tabinfo jsonb;
  v_tab text;
  keys jsonb;
  v_cells jsonb := '{}'::jsonb;
  v_extras jsonb;
  v_status text;
  v_note text;
  v_link text;
  v_new_id text;
  v_sort double precision;
  v_tech boolean;
begin
  if me is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'order_deliver: не участник workspace' using errcode = '42501';
  end if;
  if p_id is null or p_id !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'order_deliver: неверный id заказа' using errcode = '22023';
  end if;
  select * into o from public.work_orders w
  where w.workspace_id = p_workspace and w.id = p_id
  for update;
  if not found or o.deleted then
    raise exception 'order_deliver: заказа нет' using errcode = 'P0002';
  end if;
  v_full := coalesce(public.rows_is_owner(p_workspace), false) or coalesce(public.rows_is_teamlead(p_workspace), false);
  if not (v_full or coalesce(o.assigned_uid = me, false)
          or (coalesce(public.rows_has_role(p_workspace, 'os'), false) and o.created_by = me)) then
    raise exception 'order_deliver: заказом распоряжаются его ОС, Тимлид и Owner' using errcode = '42501';
  end if;
  d := o.data;
  if o.status = 'taken' then
    return jsonb_build_object('state', 'already', 'pageId', d ->> 'takenPageId', 'tabId', d ->> 'takenSubPageId', 'rowId', d ->> 'takenRowId',
      'order', d || jsonb_build_object('rev', o.rev, 'deleted', o.deleted));
  end if;
  if o.status <> 'assigned' or coalesce(o.assigned_uid, '') = '' then
    return jsonb_build_object('state', 'not_assigned');
  end if;
  if jsonb_typeof(d -> 'osSource') = 'object' then
    return jsonb_build_object('state', 'os');
  end if;
  if not public.desk_auto_live(p_workspace) then
    return jsonb_build_object('state', 'client');
  end if;
  select c.data into st from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace and not c.deleted;
  -- В студии «Тип работы» и «Тема» едут первой строкой пожеланий — их
  -- раскладывает браузер (studioOrderDeskCells).
  if st is null or st -> 'site' ->> 'profile' = 'studio' then
    return jsonb_build_object('state', 'client');
  end if;

  -- Стол назначенного — тот же, что выбирает его автозаезд: первый живой.
  select c.id, c.data into desk from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and not c.deleted
    and c.data ->> 'responsibleUserId' = o.assigned_uid
    and coalesce(c.data -> 'osDesk', 'false'::jsonb) <> 'true'::jsonb
    and coalesce(c.data -> 'inactive', 'false'::jsonb) <> 'true'::jsonb
    and coalesce(c.data -> 'isDashboard', 'false'::jsonb) <> 'true'::jsonb
  order by case when jsonb_typeof(c.data -> 'order') = 'number' then (c.data ->> 'order')::numeric else 0 end, c.id
  limit 1;
  if not found then
    made := public.tech_desk_ensure(p_workspace, o.assigned_uid);
    if made is null then
      return jsonb_build_object('state', 'no_desk');
    end if;
    select c.id, c.data into desk from public.core_docs c
    where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and c.id = made ->> 'pageId' and not c.deleted;
  end if;

  -- Месячный стол (isMonthlyDesk) — во вкладку периода, иначе в «Основную».
  select coalesce(public.member_is_tech(c.data) or c.data ->> 'role' = 'owner', false) into v_tech
  from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'member' and c.parent_id = '' and c.id = o.assigned_uid and not c.deleted;
  if coalesce(v_tech, false) or coalesce(desk.data -> 'technicianDesk', 'false'::jsonb) = 'true'::jsonb then
    tabinfo := public.desk_period_tab(p_workspace, desk.id);
  else
    tabinfo := jsonb_build_object('tab', '', 'columns', desk.data -> 'columns');
  end if;
  if tabinfo is null then
    return jsonb_build_object('state', 'client');
  end if;
  v_tab := tabinfo ->> 'tab';
  keys := public.desk_order_keys(tabinfo -> 'columns');
  if keys ->> 'client' is null then
    return jsonb_build_object('state', 'client');
  end if;

  -- Ячейки — buildQuickOrderRow: пустое не пишем.
  if coalesce(btrim(d ->> 'client'), '') <> '' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'client', btrim(d ->> 'client'));
  end if;
  if keys ? 'phone' and coalesce(btrim(d ->> 'phone'), '') <> '' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'phone', btrim(d ->> 'phone'));
  end if;
  if keys ? 'os' and coalesce(btrim(d ->> 'osValue'), '') <> '' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'os', btrim(d ->> 'osValue'));
  end if;
  if keys ? 'price' and jsonb_typeof(d -> 'price') = 'number' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'price', d -> 'price');
  end if;
  v_link := coalesce(btrim(d ->> 'link'), '');
  if keys ? 'link' and v_link <> '' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'link', v_link);
  end if;
  if keys ? 'deadline' and jsonb_typeof(d -> 'deadline') = 'number' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'deadline', d -> 'deadline');
  end if;
  if keys ? 'persons' and jsonb_typeof(d -> 'persons') = 'number' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'persons', d -> 'persons');
  end if;
  if keys ? 'minutes' and jsonb_typeof(d -> 'minutes') = 'number' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'minutes', d -> 'minutes');
  end if;
  v_status := public.desk_in_progress_status(st -> 'statusOptions');
  if keys ? 'status' and coalesce(v_status, '') <> '' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'status', v_status);
  end if;

  -- Визитка — normalizeRowExtras.
  v_note := coalesce(btrim(d ->> 'note'), '');
  v_extras := jsonb_strip_nulls(jsonb_build_object(
    'persons', case when jsonb_typeof(d -> 'persons') = 'number' then d -> 'persons' end,
    'minutes', case when jsonb_typeof(d -> 'minutes') = 'number' then d -> 'minutes' end,
    'note', nullif(v_note, ''),
    'link', nullif(v_link, ''),
    'deadline', case when jsonb_typeof(d -> 'deadline') = 'number' then d -> 'deadline' end));
  if v_extras = '{}'::jsonb then
    v_extras := null;
  end if;

  -- Место — те же правила и тот же замок, что у order_take_slot (20261058).
  perform pg_advisory_xact_lock(hashtextextended('order_take_slot:' || p_workspace || '/' || desk.id || '/' || v_tab, 0));
  v_new_id := 'row_' || regexp_replace(p_id, '[^A-Za-z0-9_-]', '', 'g');
  select * into x from public.desk_rows r
  where r.workspace_id = p_workspace and r.page_id = desk.id
    and (r.order_id = p_id or (r.tab_id = v_tab and r.id = v_new_id))
  order by (r.tab_id = v_tab) desc, (r.order_id = p_id) desc nulls last, r.id
  limit 1
  for update;
  if found and public.order_row_empty(x) and me is distinct from o.assigned_uid
     and x.updated_at > v_now - 20000 then
    -- Вкладка технаря уже заняла слот и вот-вот впишет ячейки — не мешаем.
    return jsonb_build_object('state', 'picking', 'pageId', desk.id);
  end if;
  if not found then
    select * into x from public.desk_rows r
    where r.workspace_id = p_workspace and r.page_id = desk.id and r.tab_id = v_tab
      and public.order_slot_blank(r)
    order by r.sort_order, r.id
    limit 1
    for update;
  end if;

  if x.id is null then
    select coalesce(max(r.sort_order), 0) + 1 into v_sort from public.desk_rows r
    where r.workspace_id = p_workspace and r.page_id = desk.id and r.tab_id = v_tab;
    insert into public.desk_rows (workspace_id, page_id, tab_id, id, cells, extras, sort_order, created_at, updated_at, order_id, highlight)
    values (p_workspace, desk.id, v_tab, v_new_id, v_cells, v_extras, v_sort, v_now, v_now, p_id, true)
    returning * into x;
    perform public.desk_load_bump(p_workspace, desk.id, v_tab, v_cells ->> (keys ->> 'status'), d ->> 'osValue', case when jsonb_typeof(d -> 'price') = 'number' then (d ->> 'price')::numeric end);
  elsif public.order_row_empty(x) then
    update public.desk_rows r
    set cells = coalesce(r.cells, '{}'::jsonb) || v_cells, extras = v_extras, order_id = p_id,
        highlight = true, filled_at = v_now, updated_at = v_now
    where r.workspace_id = x.workspace_id and r.page_id = x.page_id and r.tab_id = x.tab_id and r.id = x.id
    returning * into x;
    perform public.desk_load_bump(p_workspace, desk.id, v_tab, v_cells ->> (keys ->> 'status'), d ->> 'osValue', case when jsonb_typeof(d -> 'price') = 'number' then (d ->> 'price')::numeric end);
  else
    -- Строка уже заполнена (заезд оборвался перед «в столе») — только метка.
    update public.desk_rows r set order_id = p_id, updated_at = v_now
    where r.workspace_id = x.workspace_id and r.page_id = x.page_id and r.tab_id = x.tab_id and r.id = x.id
      and r.order_id is distinct from p_id;
  end if;

  d := d || jsonb_build_object(
    'status', 'taken', 'takenAt', v_now,
    'takenPageId', desk.id,
    'takenSubPageId', case when x.tab_id = '' then 'null'::jsonb else to_jsonb(x.tab_id) end,
    'takenRowId', x.id,
    'updatedAt', v_now);
  update public.work_orders w set data = d, status = 'taken', updated_at = v_now
  where w.workspace_id = p_workspace and w.id = p_id
  returning * into o;
  return jsonb_build_object('state', 'delivered', 'pageId', desk.id, 'tabId', nullif(x.tab_id, ''), 'rowId', x.id,
    'deskName', desk.data ->> 'name', 'deskCreated', coalesce(made ->> 'state' = 'created', false),
    'order', o.data || jsonb_build_object('rev', o.rev, 'deleted', o.deleted));
end;
$$;
revoke all on function public.order_deliver(text, text) from public;
grant execute on function public.order_deliver(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- «Взять в команду» — копия 20261056 с новым уведомлением: стол теперь
-- заводит триггер выше в этой же транзакции. Правки функции — только в самом
-- новом файле, где она есть.
-- ---------------------------------------------------------------------
create or replace function public.intern_promote(p_workspace text, p_id text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  i public.interns;
  v_ws public.core_docs%rowtype;
  meta record;
  r jsonb;
  v_opt jsonb;
  taken record;
  v_member jsonb;
  v_email text;
  v_owner text;
  now_ms bigint := (extract(epoch from now()) * 1000)::bigint;
begin
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(p_workspace)
     or p_workspace not in (select public.rows_writable_workspaces()) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
  select * into i from public.interns x where x.workspace_id = p_workspace and x.id = p_id for update;
  if not found then
    raise exception 'interns: intern not found' using errcode = 'P0002';
  end if;
  if i.promoted_at is not null then
    raise exception 'interns: already promoted' using errcode = '22023';
  end if;
  if i.archived then
    raise exception 'interns: intern archived' using errcode = '22023';
  end if;
  if i.uid is null or i.approved_at is null or coalesce(btrim(i.nick), '') = '' then
    raise exception 'interns: not approved' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.core_docs c
    where c.workspace_id = p_workspace and c.kind = 'meta' and c.parent_id = '' and c.id = 'imported_member' and not c.deleted
  ) then
    raise exception 'interns: members not in supabase' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.core_docs c
    where c.workspace_id = p_workspace and c.kind = 'member' and c.parent_id = '' and c.id = i.uid and not c.deleted
  ) then
    raise exception 'interns: already member' using errcode = '23505';
  end if;
  if not public.core_seat_free(p_workspace) then
    raise exception 'interns: no seats' using errcode = '42501';
  end if;

  -- Ник технаря: тот же, что дали стажёру. Есть в списке и свободен — берём,
  -- нет — заводим (как core_approve_join); закреплён за другим — отказ.
  select * into meta from public.core_nick_meta('tech');
  select * into v_ws from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace for update;
  r := public.core_nick_resolve(
    case when found and not v_ws.deleted then v_ws.data -> meta.list_key else '[]'::jsonb end,
    jsonb_build_object('newNick', i.nick), null, null);
  v_opt := r -> 'option';
  select c.data into taken from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'member' and c.parent_id = '' and not c.deleted
    and c.id <> i.uid and c.data ->> meta.value_key = v_opt ->> 'value' limit 1;
  if found then
    raise exception 'interns: nick taken: %', public.core_member_label(taken.data) using errcode = '23505';
  end if;
  if (r ->> 'changed')::boolean then
    insert into public.core_docs (workspace_id, kind, parent_id, id, data)
    values (p_workspace, 'workspace', '', p_workspace, jsonb_build_object(meta.list_key, r -> 'options'))
    on conflict (workspace_id, kind, parent_id, id) do update
      set data = public.core_docs.data || jsonb_build_object(meta.list_key, r -> 'options'), deleted = false;
  end if;

  v_email := lower(coalesce(i.account_email, ''));
  v_member := jsonb_build_object(
    'uid', i.uid, 'email', v_email, 'name', coalesce(nullif(i.account_name, ''), i.name), 'photoURL', null,
    'role', 'manager', 'status', 'active', 'invitedAt', now_ms, 'invitedBy', me, 'joinedAt', now_ms,
    meta.label_key, v_opt ->> 'label', meta.value_key, v_opt ->> 'value');
  insert into public.core_docs (workspace_id, kind, parent_id, id, data)
  values (p_workspace, 'member', '', i.uid, v_member)
  on conflict (workspace_id, kind, parent_id, id) do update set data = excluded.data, deleted = false;
  if v_email <> '' then
    update public.core_docs c set deleted = true
    where c.workspace_id = p_workspace and c.kind = 'invite' and c.parent_id = '' and c.id = v_email and not c.deleted;
  end if;

  -- Стажировка закончена: открытое задание и очередь (20261066) закрываются
  -- одной командой — иначе очередь выдала бы следующее; запись — в архив с пометкой.
  update public.intern_tasks set status = 'cancelled'
  where workspace_id = p_workspace and intern_id = i.id and status in ('queued', 'active', 'submitted');
  update public.interns set promoted_at = now(), promoted_by = me, archived = true
  where workspace_id = p_workspace and id = i.id;

  -- Владельцу — знать, что в команде новый человек (если взял не он сам).
  select w.owner_id into v_owner from public.rows_workspaces w where w.workspace_id = p_workspace;
  if v_owner is not null and v_owner <> me then
    perform public.intern_notify(p_workspace, v_owner, me, '',
      'intern-promoted-' || i.id,
      'Стажёр взят в команду',
      coalesce(i.nick, i.name) || ' теперь в команде: роль «Технарь», ник «' || (v_opt ->> 'label') || '». Стол уже создан.',
      '/users');
  end if;
  -- Стол завёл триггер участника (core_docs_60_tech_desk) — вернуть его адрес.
  return jsonb_build_object('uid', i.uid, 'nickLabel', v_opt ->> 'label', 'deskId', (
    select c.id from public.core_docs c
    where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and not c.deleted
      and c.data ->> 'responsibleUserId' = i.uid
      and coalesce(c.data -> 'osDesk', 'false'::jsonb) <> 'true'::jsonb
      and coalesce(c.data -> 'inactive', 'false'::jsonb) <> 'true'::jsonb
    order by c.id limit 1
  ));
end;
$$;
revoke all on function public.intern_promote(text, text) from public, anon, authenticated;
grant execute on function public.intern_promote(text, text) to anon, authenticated;
