-- «Оригинал» на столе (23.12.2026): кнопка на столе переключает его на
-- Google-таблицу ОС — и человек видит в ней ТОЛЬКО свои заказы.
--
-- Просьба: «оригинальная таблица в столах, типа кнопка — с обычного она
-- переключается на оригинал, у каждого на столе отображаются только его
-- заказы, чужих нет» и «оригинал никто не может менять».
--
-- Таблица уже приезжает в базу («Таблица ОС», 20261053_os_sheet.sql) — здесь
-- только чтение её копии. Ничего не пишется ни в копию, ни в очередь правок:
-- функции записи у этого вида нет.
--
--  * Чужие строки отсекает БАЗА (`os_sheet_mine`), а не клиент: на стол уходят
--    только строки, где в столбце человека стоит его имя. Стол ОС — столбец
--    «Менеджер ОС» / «МОС» / «ОС», остальные — «тех» / «Технарь».
--  * Читают двое: сам ответственный за стол и руководство. Столы ОС открыты
--    на чтение всей команде — «Оригинал» на них чужим не открывается.
--  * Имя в таблице = ник, который человеку закрепило РУКОВОДСТВО (techNick /
--    osNick / people.nick). Имя, которое человек меняет себе сам (nickname),
--    не годится: иначе технарь назвался бы чужим именем и увидел чужие заказы.
--    Имя в таблице другое («Уми» — Умишка) — руководство один раз говорит, чьё
--    оно (`os_sheet_assign`), и это сильнее ника. Похожие имена сами не
--    сходятся («Альбина» и «Альбина И» — разные), ник у двоих — ничей.
--  * Шапка — одна строка с названиями столбцов (их там не меньше двух:
--    одинокое «ОС» бывает и в сводке над шапкой, и в чужом заказе).
--    Закреплённым строкам листа не верим: закрепят пять — четыре чужих заказа
--    уехали бы «шапкой».
--  * Скрытые в таблице столбцы не отдаются вовсе, «Комментарий» и «Почта» —
--    тоже («убери комментарий и почту»), и руководству. Скрытые строки — отдаются:
--    в таблице их прячет чей-то фильтр, а заказ всё равно свой.
--  * «Скрыть суммы» — таблица (в ней деньги) остаётся только руководству.
--  * Owner выключает и включает «Оригинал» на всех столах разом (`desks_on`,
--    `os_sheet_desks_set`). Выключено — данных не получает никто, кроме Owner
--    (и список имён тоже): ему вид открыт, чтобы проверить имена до включения.
--
-- Файл повторяемый, существующих функций не меняет, nova_schema_version НЕ
-- поднимает: нет функции — клиент кнопку не показывает.

-- Чьё имя из таблицы — решение руководства. Одно имя — один человек (ключ),
-- у человека имён может быть несколько. uid пуст — «ничьё»: ник не подставлять.
create table if not exists public.os_sheet_people (
  workspace_id text not null references public.rows_workspaces (workspace_id) on delete cascade,
  kind text not null check (kind in ('os', 'tech')),
  key text not null check (key <> ''),
  name text not null,
  uid text,
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (workspace_id, kind, key)
);
alter table public.os_sheet_people enable row level security;
alter table public.os_sheet add column if not exists desks_on boolean not null default true;
revoke all on public.os_sheet_people from public, anon, authenticated;

-- Имя для сравнения: регистр, «ё» и лишние пробелы (в том числе неразрывные) не важны.
create or replace function public.os_sheet_name_key(p text) returns text
language sql immutable
set search_path = public, pg_temp
as $$
  select replace(lower(public.rows_js_trim(regexp_replace(coalesce(p, ''), U&'[\\s\00A0\202F]+', ' ', 'g'))), 'ё', 'е')
$$;
revoke all on function public.os_sheet_name_key(text) from public, anon, authenticated;

-- Имена в ячейке человека: обычно одно, у общего заказа — через запятую.
-- Ячейка целиком — чей-то ник («Али+») — тогда не делим: иначе заказ «Али+»
-- увидел бы «Али».
create or replace function public.os_sheet_cell_names(p text, p_known text[]) returns setof text
language sql immutable
set search_path = public, pg_temp
as $$
  select public.rows_js_trim(t) from unnest(
    case when public.os_sheet_name_key(p) = any (coalesce(p_known, '{}')) then array[p]
         else regexp_split_to_array(coalesce(p, ''), '[,;/+\n]') end) t
$$;
revoke all on function public.os_sheet_cell_names(text, text[]) from public, anon, authenticated;

drop function if exists public.os_sheet_cell_keys(text);
create or replace function public.os_sheet_cell_keys(p text, p_known text[]) returns text[]
language sql immutable
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(distinct public.os_sheet_name_key(t)) filter (where public.os_sheet_name_key(t) <> ''), '{}')
  from public.os_sheet_cell_names(p, p_known) t
$$;
revoke all on function public.os_sheet_cell_keys(text, text[]) from public, anon, authenticated;

-- Чьё имя: что решило руководство, а об остальных именах — закреплённый ник.
-- uid пуст — имя известно, но ничьё: так решило руководство или ник у двоих.
create or replace function public.os_sheet_owners(p_workspace text, p_kind text)
returns table (uid text, name text, key text)
language sql stable security definer
set search_path = public, pg_temp
as $$
  with link as (
    select p.uid, p.name, p.key from public.os_sheet_people p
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
      and not exists (select 1 from link l where l.key = public.os_sheet_name_key(n.name))
  )
  select l.uid, l.name, l.key from link l
  union all
  -- Ник у двоих — ничей, пока руководство не свяжет.
  select case when count(distinct a.uid) = 1 then min(a.uid) end, min(a.name), a.key from auto a group by a.key
$$;
revoke all on function public.os_sheet_owners(text, text) from public, anon, authenticated;

-- Стол: чей он, вид и может ли спрашивающий смотреть его «Оригинал».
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
    and (lead or coalesce(person = me, false));
  return next;
end;
$$;
revoke all on function public.os_sheet_desk(text, text) from public, anon, authenticated;

-- Сколько в строке названий столбцов — по ним шапка отличается от заказа и сводки.
create or replace function public.os_sheet_titles(p_cells jsonb) returns int
language sql immutable
set search_path = public, pg_temp
as $$
  select count(*)::int from jsonb_array_elements_text(coalesce(p_cells, '[]')) x(v)
  where public.os_sheet_name_key(x.v) ~ ('^(менеджер ос|мос|ос|технарь|тех|техник|имя|имя клиента|клиент|фио|столбец [0-9]+|дат[аы]( .*)?|номер( .*)?'
    || '|телефон( .*)?|почта( [(].*)?|комм?ентари[ий]|.*касса|метод оплаты|статус( .*)?|сумма( .*)?|цена|чек|апсейл|остаток|ссылка|длительность( .*)?)$')
$$;
revoke all on function public.os_sheet_titles(jsonb) from public, anon, authenticated;

-- Столбец человека на листе: строка шапки и номер столбца (нет — пусто).
-- Шапка — та из первых строк, где есть и ОС, и технарь, иначе та, где названий
-- больше. Одно слово «ОС» — ещё не шапка: лист без шапки лучше не показать.
create or replace function public.os_sheet_person_col(p_workspace text, p_tab text, p_kind text)
returns table (head int, col int)
language sql stable security definer
set search_path = public, pg_temp
as $$
  with want as (
    select w.os, w.tech, case p_kind when 'os' then w.os else w.tech end as labels
    from (select array['менеджер ос', 'мос', 'ос'] as os, array['технарь', 'тех', 'техник'] as tech) w
  ), top as (
    select o.r, o.cells, public.os_sheet_titles(o.cells) as titles,
      (select array_agg(public.os_sheet_name_key(v)) from jsonb_array_elements_text(o.cells) v) as keys
    from public.os_sheet_rows o
    where o.workspace_id = p_workspace and o.tab = p_tab and o.r < 10
  )
  select t.r, (x.i - 1)::int
  from want, top t, jsonb_array_elements_text(t.cells) with ordinality as x(v, i)
  where t.titles >= 2 and public.os_sheet_name_key(x.v) = any (want.labels)
  order by (t.keys && want.os and t.keys && want.tech) desc, t.titles desc, t.r,
    array_position(want.labels, public.os_sheet_name_key(x.v)), x.i
  limit 1
$$;
revoke all on function public.os_sheet_person_col(text, text, text) from public, anon, authenticated;

-- Столбец, который на столах не показываем: «Комментарий», «Почта (обязательно
-- для lavatop)». По началу названия: «Длительность коментарий» — длительность.
create or replace function public.os_sheet_private_col(p_title text) returns boolean
language sql immutable
set search_path = public, pg_temp
as $$
  select public.os_sheet_name_key(p_title) ~ '^(комм?ент|почт|эл[а-я]*[. -]*почт|e-?mail|имейл|емейл)'
$$;
revoke all on function public.os_sheet_private_col(text) from public, anon, authenticated;

-- «Оригинал» стола: листы копии, в каждом — шапка и строки ТОЛЬКО этого
-- человека. `p_stamp` — отпечаток прошлого ответа: ничего не сменилось —
-- `same`, без строк. `p_rows = false` — только «есть ли что показать» (кнопка).
create or replace function public.os_sheet_mine(p_workspace text, p_page text, p_stamp text default null, p_rows boolean default true)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  d record;
  s public.os_sheet;
  my_names text[];
  my_keys text[];
  known text[];
  no_money boolean;
  is_on boolean;
  stamp text;
  base jsonb;
  t jsonb;
  tab_name text;
  pc record;
  vis int[];
  hit text[];
  own jsonb;
  head jsonb;
  tabs jsonb := '[]';
begin
  select * into d from public.os_sheet_desk(p_workspace, p_page);
  if not d.allowed then
    return jsonb_build_object('allowed', false);
  end if;
  select * into s from public.os_sheet where workspace_id = p_workspace;
  is_on := coalesce(s.desks_on, true);
  if not is_on and not coalesce(public.rows_is_owner(p_workspace), false) then
    return jsonb_build_object('allowed', true, 'off', true);
  end if;
  base := jsonb_build_object('allowed', true, 'off', not is_on, 'lead', d.lead, 'kind', d.kind, 'person', d.person,
    'connected', s.workspace_id is not null and s.token is not null);
  if s.workspace_id is null or s.token is null then
    return base;
  end if;
  select coalesce(c.data -> 'hideAmounts' = 'true'::jsonb, false) into no_money
  from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace;
  if coalesce(no_money, false) and not d.lead then
    return base || jsonb_build_object('amountsHidden', true);
  end if;
  select coalesce(array_agg(o.name order by o.name) filter (where o.uid = d.person), '{}'),
         coalesce(array_agg(o.key order by o.key) filter (where o.uid = d.person), '{}'),
         -- Имена с разделителем внутри: по ним ячейку не делим.
         coalesce(array_agg(o.key order by o.key) filter (where o.key ~ '[,;/+\n]'), '{}')
    into my_names, my_keys, known
  from public.os_sheet_owners(p_workspace, d.kind) o;
  base := base || jsonb_build_object(
    'names', to_jsonb(my_names),
    'title', s.title,
    'source', case when d.lead then s.source end,
    'pushedAt', (extract(epoch from s.pushed_at) * 1000)::bigint,
    'seenAt', (extract(epoch from s.seen_at) * 1000)::bigint);
  if not coalesce(p_rows, true) then
    return base;
  end if;
  stamp := md5(concat_ws('|', s.ver, s.meta_ver, d.kind, d.person, my_keys::text, known::text));
  base := base || jsonb_build_object('stamp', stamp);
  if p_stamp is not null and p_stamp = stamp then
    return base || jsonb_build_object('same', true);
  end if;

  for t in select x.value from jsonb_array_elements(coalesce(s.meta -> 'tabs', '[]')) with ordinality as x(value, i) order by x.i loop
    tab_name := t ->> 'name';
    pc := null;
    select * into pc from public.os_sheet_person_col(p_workspace, tab_name, d.kind);
    if pc.col is null then
      tabs := tabs || jsonb_build_object('name', tab_name, 'noColumn', true);
      continue;
    end if;
    -- Видимые столбцы листа: скрытые в таблице, комментарий и почту не отдаём.
    -- Название бывает и строкой выше шапки, и второй её строкой.
    select coalesce(array_agg(g.i order by g.i), '{}') into vis
    from generate_series(0, jsonb_array_length(coalesce(t -> 'cols', '[]')) - 1) g(i)
    where not coalesce(t -> 'hc' @> to_jsonb(g.i), false)
      and not exists (select 1 from public.os_sheet_rows h
        where h.workspace_id = p_workspace and h.tab = tab_name
          and (h.r <= pc.head or (h.r = pc.head + 1 and public.os_sheet_titles(h.cells) >= 2))
          and public.os_sheet_private_col(h.cells ->> g.i));
    select jsonb_build_array(
        (select coalesce(jsonb_agg(coalesce(o.cells -> v.c, '""') order by v.n), '[]') from unnest(vis) with ordinality v(c, n)),
        (select coalesce(jsonb_agg(coalesce(o.styles -> v.c, '""') order by v.n), '[]') from unnest(vis) with ordinality v(c, n)))
      into head
    from public.os_sheet_rows o
    where o.workspace_id = p_workspace and o.tab = tab_name and o.r = pc.head;
    -- Разных значений в столбце — десятки, строк — тысячи: сверяем значения, а
    -- не каждую строку (materialized — иначе проверка уедет под distinct).
    with seen as materialized (
      select distinct o.cells ->> pc.col as v from public.os_sheet_rows o
      where o.workspace_id = p_workspace and o.tab = tab_name and o.r > pc.head
    )
    select array_agg(seen.v) into hit from seen where public.os_sheet_cell_keys(seen.v, known) && my_keys;
    own := '[]';
    if hit is not null then
      select coalesce(jsonb_agg(jsonb_build_array(o.r,
          (select coalesce(jsonb_agg(coalesce(o.cells -> v.c, '""') order by v.n), '[]') from unnest(vis) with ordinality v(c, n)),
          (select coalesce(jsonb_agg(coalesce(o.styles -> v.c, '""') order by v.n), '[]') from unnest(vis) with ordinality v(c, n))) order by o.r), '[]')
        into own
      from public.os_sheet_rows o
      where o.workspace_id = p_workspace and o.tab = tab_name and o.r > pc.head
        and o.cells ->> pc.col = any (hit);
    end if;
    tabs := tabs || jsonb_build_object(
      'name', tab_name,
      'gid', case when d.lead then t -> 'gid' end,
      'w', (select coalesce(jsonb_agg(t -> 'w' -> v.c order by v.n), '[]') from unnest(vis) with ordinality v(c, n)),
      -- Только вид столбца: варианты выпадающих списков — имена всей команды.
      'k', (select coalesce(jsonb_agg(t -> 'cols' -> v.c ->> 'k' order by v.n), '[]') from unnest(vis) with ordinality v(c, n)),
      'st', coalesce(t -> 'st', '{}'),
      'head', head,
      'rows', own);
  end loop;
  return base || jsonb_build_object('tabs', tabs);
end;
$$;
revoke all on function public.os_sheet_mine(text, text, text, boolean) from public;
grant execute on function public.os_sheet_mine(text, text, text, boolean) to anon, authenticated;

-- «Оригинал» на столах: включить или выключить у всех (только Owner).
create or replace function public.os_sheet_desks_set(p_workspace text, p_on boolean) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.os_sheet_owner_guard(p_workspace, true);
begin
  if p_on is null then
    raise exception 'bad value' using errcode = '22023';
  end if;
  insert into public.os_sheet as s (workspace_id, desks_on, updated_at, updated_by)
  values (p_workspace, p_on, now(), me)
  on conflict (workspace_id) do update set desks_on = excluded.desks_on, updated_at = now(), updated_by = excluded.updated_by;
  return jsonb_build_object('ok', true, 'on', p_on);
end;
$$;
revoke all on function public.os_sheet_desks_set(text, boolean) from public;
grant execute on function public.os_sheet_desks_set(text, boolean) to anon, authenticated;

-- Права на «кто есть кто» — руководство; выключено — только Owner.
create or replace function public.os_sheet_lead_guard(p_workspace text, p_kind text) returns void
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if public.rows_uid() is null or p_workspace is null or p_workspace not in (select public.rows_lead_workspaces()) then
    raise exception 'only lead' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('os', 'tech') then
    raise exception 'bad kind' using errcode = '22023';
  end if;
  if not coalesce(public.rows_is_owner(p_workspace), false)
     and exists (select 1 from public.os_sheet s where s.workspace_id = p_workspace and not s.desks_on) then
    raise exception 'desks off' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.os_sheet_lead_guard(text, text) from public, anon, authenticated;

-- Все имена из столбца ОС / технаря: сколько заказов и чьё имя сейчас.
create or replace function public.os_sheet_names(p_workspace text, p_kind text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  out_names jsonb;
begin
  perform public.os_sheet_lead_guard(p_workspace, p_kind);
  -- Лист за листом: столбец человека ищется один раз на лист, а не на строку.
  with tab as materialized (
    select t.value ->> 'name' as name
    from public.os_sheet s cross join lateral jsonb_array_elements(coalesce(s.meta -> 'tabs', '[]')) t
    where s.workspace_id = p_workspace and s.token is not null
  ), col as materialized (
    select tab.name, pc.head, pc.col from tab cross join lateral public.os_sheet_person_col(p_workspace, tab.name, p_kind) pc
  ), owner as materialized (
    select * from public.os_sheet_owners(p_workspace, p_kind)
  ), raw as materialized (
    select o.cells ->> col.col as v, count(*) as n
    from col join public.os_sheet_rows o on o.workspace_id = p_workspace and o.tab = col.name and o.r > col.head
    group by 1
  ), cell as (
    select x.v as name, public.os_sheet_name_key(x.v) as key, raw.n
    from raw cross join lateral public.os_sheet_cell_names(raw.v, (select array_agg(o.key) from owner o)) x(v)
  ), grouped as (
    select c.key, min(c.name) as name, sum(c.n)::bigint as n from cell c where c.key <> '' group by c.key
    order by 3 desc, 2 limit 300
  )
  -- `set`: решило руководство (uid пуст — «ничьё»), иначе имя нашлось по нику.
  select coalesce(jsonb_agg(jsonb_build_object('name', left(g.name, 100), 'n', g.n, 'uid', o.uid,
           'set', exists (select 1 from public.os_sheet_people p where p.workspace_id = p_workspace and p.kind = p_kind and p.key = g.key))
           order by g.name), '[]')
    into out_names
  from grouped g
  left join owner o on o.key = g.key;
  return jsonb_build_object('kind', p_kind, 'names', out_names);
end;
$$;
revoke all on function public.os_sheet_names(text, text) from public;
grant execute on function public.os_sheet_names(text, text) to anon, authenticated;

-- Чьё имя (только руководство): uid — этого человека, '' — ничьё, null — снова по нику.
create or replace function public.os_sheet_assign(p_workspace text, p_kind text, p_name text, p_uid text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_name text := public.rows_js_trim(p_name);
  v_key text := public.os_sheet_name_key(p_name);
begin
  perform public.os_sheet_lead_guard(p_workspace, p_kind);
  if p_workspace not in (select public.rows_writable_workspaces()) then
    raise exception 'workspace is read-only' using errcode = '42501';
  end if;
  -- С разделителем внутри — только чей-то ник целиком («Али+»), а не два имени сразу.
  if v_key = '' or length(v_name) > 100
     or (v_name ~ '[,;/+\n]' and not exists (select 1 from public.os_sheet_owners(p_workspace, p_kind) o where o.key = v_key)) then
    raise exception 'bad name' using errcode = '22023';
  end if;
  if p_uid is null then
    delete from public.os_sheet_people where workspace_id = p_workspace and kind = p_kind and key = v_key;
    return jsonb_build_object('ok', true);
  end if;
  if p_uid <> '' and not exists (select 1 from public.rows_members m where m.workspace_id = p_workspace and m.uid = p_uid) then
    raise exception 'no such member' using errcode = '22023';
  end if;
  insert into public.os_sheet_people as p (workspace_id, kind, key, name, uid, updated_at, updated_by)
  values (p_workspace, p_kind, v_key, v_name, nullif(p_uid, ''), now(), public.rows_uid())
  on conflict (workspace_id, kind, key) do update
    set name = excluded.name, uid = excluded.uid, updated_at = now(), updated_by = excluded.updated_by;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.os_sheet_assign(text, text, text, text) from public;
grant execute on function public.os_sheet_assign(text, text, text, text) to anon, authenticated;
