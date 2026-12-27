-- =====================================================================
-- Проверки 20261078_fin_only.sql: месяц ведётся только по Google-таблице.
-- Запускать ПОСЛЕ desk_rows_rls.sql (хелперы tst.*). Имена вымышленные.
-- Часы базы не подменить: «до / после» — это finFrom относительно текущего
-- месяца (tst.m(0) — этот, tst.m(1) — следующий, tst.m(-1) — прошлый).
-- Компания WFO: FO Owner, FTL Тимлид, FTM Тимлид + Технарь, FT1 и FT2 технари,
-- FS1 и FS2 ОС, FV наблюдающая роль, FX посторонний. WFS1..WFS9 — для засева.
-- =====================================================================
\set ON_ERROR_STOP 1
set client_min_messages = warning;
truncate tst.results;

-- Ответ от лица человека; наш отказ — «финстол», прочие — код.
create or replace function tst.val(uid text, sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', tst.claims(uid), true);
  execute 'set local role anon';
  execute sql into v;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
exception when others then
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return 'error:' || case when sqlerrm like '%«Финстоле»%' then 'финстол' else sqlstate end;
end;
$$;
create or replace function tst.m(n int) returns text language sql stable as $$
  select to_char(date_trunc('month', now() at time zone 'Asia/Almaty') + make_interval(months => n), 'YYYY-MM') $$;
-- Настройка компании — мимо прав; null — убрать совсем.
create or replace function tst.fin(ws text, v text) returns void language sql as $$
  update public.core_docs set data = case
    when v is null then data - 'periods'
    else jsonb_set(data, '{periods}', coalesce(data -> 'periods', '{}') || jsonb_build_object('finFrom', v)) end
  where workspace_id = ws and kind = 'workspace' and id = ws $$;
create or replace function tst.finof(ws text) returns text language sql as $$
  select coalesce(data -> 'periods' ->> 'finFrom', 'нет') from public.core_docs where workspace_id = ws and kind = 'workspace' and id = ws $$;
create or replace function tst.tabs(page text) returns text language sql as $$
  select coalesce(string_agg(id, ',' order by id), '') from public.core_docs
  where workspace_id = 'WFO' and kind = 'subpage' and parent_id = page and not deleted $$;
create or replace function tst.rows(page text, tab text) returns text language sql as $$
  select coalesce(string_agg(id, ',' order by sort_order, id), '') from public.desk_rows
  where workspace_id = 'WFO' and page_id = page and tab_id = tab $$;
create or replace function tst.deskof(u text) returns public.core_docs language sql as $$
  select c from public.core_docs c where workspace_id = 'WFO' and kind = 'page' and not deleted and data ->> 'responsibleUserId' = u order by id limit 1 $$;
grant execute on function tst.m(int) to anon;

-- ---------------------------------------------------------------------
-- 1. Засев.
-- ---------------------------------------------------------------------
insert into public.rows_workspaces (workspace_id, owner_id, live, status) values
  ('WFS1', 'FO', true, 'active'), ('WFS2', 'FO', true, 'active'), ('WFS3', 'FO', true, 'active'), ('WFS4', 'FO', true, 'active'),
  ('WFS5', 'FO', true, 'active'), ('WFS6', 'FO', false, 'active'), ('WFS7', 'FO', true, 'suspended'), ('WFS8', 'FO', true, 'active'),
  ('WFS9', 'FO', true, 'active'), ('WFS0', 'FO', true, 'active');
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WFS1', 'workspace', '', 'WFS1', '{"name":"Без периодов"}'),
  ('WFS2', 'workspace', '', 'WFS2', '{"name":"Половины","periods":{"from":"2026-10","splitDay":15,"until":"2027-03"},"hideAmounts":true}'),
  ('WFS3', 'workspace', '', 'WFS3', '{"periods":{"finFrom":""}}'),
  ('WFS4', 'workspace', '', 'WFS4', '{"name":"Таблица не подключена"}'),
  ('WFS5', 'workspace', '', 'WFS5', '{"site":{"profile":"studio"}}'),
  ('WFS6', 'workspace', '', 'WFS6', '{"name":"Хранилище закрыто"}'),
  ('WFS7', 'workspace', '', 'WFS7', '{"name":"Не действует"}'),
  ('WFS8', 'workspace', '', 'WFS8', '{"periods":{"finFrom":"2027-05"}}'),
  ('WFS9', 'workspace', '', 'WFS9', '{"periods":null}'),
  ('WFS0', 'workspace', '', 'WFS0', '{"name":"Финстол выключен"}');
insert into public.os_sheet (workspace_id, token, source) values
  ('WFS1', repeat('1', 64), 'SheetSEED00001'), ('WFS2', repeat('2', 64), 'SheetSEED00002'), ('WFS3', repeat('3', 64), 'SheetSEED00003'),
  ('WFS5', repeat('5', 64), 'SheetSEED00005'), ('WFS6', repeat('6', 64), 'SheetSEED00006'), ('WFS7', repeat('7', 64), 'SheetSEED00007'),
  ('WFS8', repeat('8', 64), 'SheetSEED00008'), ('WFS9', repeat('9', 64), 'SheetSEED00009');
-- Запись есть, но скрипт ещё не вставлен — это не «подключена».
insert into public.os_sheet (workspace_id, desks_on) values ('WFS4', true);
insert into public.os_sheet (workspace_id, token, source, desks_on) values ('WFS0', repeat('0', 64), 'SheetSEED00000', false);
create temp table f74_rev as select workspace_id, rev from public.core_docs where kind = 'workspace' and workspace_id like 'WFS_';

\ir ../migrations/20261078_fin_only.sql
create or replace function tst.seeded() returns text language sql stable as $$
  select case when now() < '2027-02-01 00:00+05'::timestamptz then '2027-01' else 'нет' end $$;
select tst.expect('засев: подключена таблица, периодов не было', tst.finof('WFS1'), tst.seeded());
select tst.expect('засев: периоды были пустым значением', tst.finof('WFS9'), tst.seeded());
select tst.expect('засев: прочие поля периодов и настроек на месте',
  (select (data - 'periods') || ((data -> 'periods') - 'finFrom') from public.core_docs where workspace_id = 'WFS2' and kind = 'workspace')::text,
  '{"from": "2026-10", "name": "Половины", "until": "2027-03", "splitDay": 15, "hideAmounts": true}');
select tst.expect('засев: и включено', tst.finof('WFS2'), tst.seeded());
select tst.expect('засев: выключенное Owner не включается', tst.finof('WFS3'), '');
select tst.expect('засев: таблица не подключена — не трогаем', tst.finof('WFS4'), 'нет');
select tst.expect('засев: Owner выключил таблицу на столах — «Свою» не отнимаем', tst.finof('WFS0'), 'нет');
select tst.expect('засев: студию не трогаем', tst.finof('WFS5'), 'нет');
select tst.expect('засев: недействующих не трогаем', tst.finof('WFS6') || tst.finof('WFS7'), 'нетнет');
select tst.expect('засев: другой месяц не перебивается', tst.finof('WFS8'), '2027-05');
select tst.expect('засев доходит до открытых вкладок: номер правки вырос только у включённых',
  (select string_agg(c.workspace_id, ',' order by c.workspace_id) from public.core_docs c join f74_rev f using (workspace_id) where c.kind = 'workspace' and c.rev > f.rev),
  case when tst.seeded() = '2027-01' then 'WFS1,WFS2,WFS9' end);
-- Owner выключил — следующий накат не включает снова и лишнего не пишет.
select tst.fin('WFS1', '');
truncate f74_rev;
insert into f74_rev select workspace_id, rev from public.core_docs where kind = 'workspace' and workspace_id like 'WFS_';
\ir ../migrations/20261078_fin_only.sql
select tst.expect('второй накат: выключенное осталось выключенным', tst.finof('WFS1'), '');
select tst.expect('второй накат: ни одной записи',
  (select count(*)::text from public.core_docs c join f74_rev f using (workspace_id) where c.kind = 'workspace' and c.rev <> f.rev), '0');

-- ---------------------------------------------------------------------
-- 2. Какой период ведётся по таблице.
-- ---------------------------------------------------------------------
insert into public.rows_workspaces (workspace_id, owner_id, live, status, tech_sync) values ('WFO', 'FO', true, 'active', true);
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WFO', 'workspace', '', 'WFO', '{"techFillsAll":true,"osManagedDesks":false,"statusOptions":[{"value":"wip","label":"В работе"}],
    "responsibleOptions":[{"value":"o1","label":"Веста"},{"value":"o2","label":"Мира"},{"value":"o9","label":"Ничей"}],
    "techNickOptions":[{"value":"t1","label":"Сокол"},{"value":"t2","label":"Искра"},{"value":"t3","label":"Двое"}]}'),
  ('WFO', 'member', '', 'FO', '{"uid":"FO","role":"owner","status":"active"}'),
  ('WFO', 'member', '', 'FTL', '{"uid":"FTL","role":"teamlead","status":"active"}'),
  ('WFO', 'member', '', 'FTM', '{"uid":"FTM","role":"teamlead","extraRoles":["manager"],"status":"active"}'),
  ('WFO', 'member', '', 'FT1', '{"uid":"FT1","role":"manager","status":"active","techNick":"Сокол","techNickValue":"t1"}'),
  ('WFO', 'member', '', 'FT2', '{"uid":"FT2","role":"manager","status":"active","techNick":"Искра","techNickValue":"t2"}'),
  ('WFO', 'member', '', 'FS1', '{"uid":"FS1","role":"os","status":"active","osNick":"Веста","osNickValue":"o1"}'),
  ('WFO', 'member', '', 'FS2', '{"uid":"FS2","role":"os","status":"active","osNick":"Мира","osNickValue":"o2"}'),
  ('WFO', 'member', '', 'FV', '{"uid":"FV","role":"viewer","status":"active"}'),
  ('WFO', 'meta', '', 'imported_page', '{}'), ('WFO', 'meta', '', 'imported_member', '{}');

create or replace function tst.finp(v text, keys text) returns text language plpgsql as $$
begin
  perform tst.fin('WFO', v);
  return (select string_agg(case when public.fin_only_period('WFO', k) then '1' else '0' end, '' order by i) from unnest(string_to_array(keys, ' ')) with ordinality u(k, i));
end;
$$;
select tst.expect('месяцы: до — нет, с него и дальше — да', tst.finp('2027-01', '2026-01 2026-12 2027-01 2027-02 2028-01'), '00111');
select tst.expect('половины месяца — как их месяц', tst.finp('2027-01', '2026-12-2 2027-01-1 2027-01-2'), '011');
select tst.expect('пусто и мусор — по-старому', tst.finp('', '2027-01') || tst.finp('2027-13', '2027-12') || tst.finp('2027', '2027-12') || tst.finp(null, '2027-12'), '0000');
update public.core_docs set data = jsonb_set(data, '{periods}', '{"finFrom":202701}') where workspace_id = 'WFO' and kind = 'workspace';
select tst.expect('число вместо строки — по-старому', public.fin_only_period('WFO', '2027-05')::text, 'false');
update public.core_docs set data = data - 'periods' where workspace_id = 'WFO' and kind = 'workspace';
select tst.expect('периода нет — false, а не null', public.fin_only_period('WFO', null)::text || public.fin_only_now('WFO')::text || public.fin_only_now('НЕТ')::text, 'falsefalsefalse');
select tst.fin('WFO', tst.m(1));
select tst.expect('со следующего месяца — сейчас ещё нет', public.fin_only_now('WFO')::text, 'false');
select tst.fin('WFO', tst.m(0));
select tst.expect('с этого месяца — сейчас да', public.fin_only_now('WFO')::text, 'true');
select tst.fin('WFO', tst.m(-2));
select tst.expect('с позапрошлого — тоже', public.fin_only_now('WFO')::text, 'true');
select tst.expect('внутренние функции закрыты для сайта',
  (select coalesce(string_agg(p.oid::regprocedure::text, ' '), 'все закрыты') from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('fin_only_from', 'fin_only_period', 'fin_only_now', 'fin_only_tab', 'core_docs_fin_tab', 'desk_rows_fin_tab', 'desk_period_tab',
       'tech_desk_ensure', 'os_sheet_desk', 'os_sheet_owners', 'os_sheet_keep_name', 'core_docs_keep_name', 'people_keep_name')
     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))), 'все закрыты');
select tst.expect('а те, что зовёт сайт, открыты',
  (select count(*)::text from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('rows_carry_over', 'rows_tech_sync', 'os_queue_delivered')
     and has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')), '3');

-- Старая вкладка Owner сохраняет периоды без нового поля — настройка не пропадает.
select tst.fin('WFO', '2027-01');
select tst.expect('старая вкладка Owner сохранила половины месяца',
  tst.val('FO', $q$select core_write('WFO', '[{"kind":"workspace","id":"WFO","op":"merge","data":{"periods":{"from":"2026-12","splitDay":15,"until":null}}}]'::jsonb) -> 0 -> 'data' -> 'periods' ->> 'splitDay'$q$), '15');
select tst.expect('…и настройка «по таблице» осталась', tst.finof('WFO'), '2027-01');
select tst.expect('новая вкладка Owner выключает пустым значением',
  tst.val('FO', $q$select core_write('WFO', '[{"kind":"workspace","id":"WFO","op":"merge","data":{"periods":{"from":null,"splitDay":null,"finFrom":""}}}]'::jsonb) -> 0 -> 'data' -> 'periods' ->> 'finFrom'$q$), '');
select tst.expect('Тимлид настройку не меняет',
  tst.val('FTL', $q$select core_write('WFO', '[{"kind":"workspace","id":"WFO","op":"merge","data":{"periods":{"finFrom":"2026-01"}}}]'::jsonb)::text$q$), 'error:42501');
select tst.fin('WFO', null);

-- ---------------------------------------------------------------------
-- 3. Столы и вкладки. Столы FT1, FT2 и FS1 — заведены раньше.
-- ---------------------------------------------------------------------
insert into public.core_docs (workspace_id, kind, parent_id, id, data)
select 'WFO', 'page', '', p.id, jsonb_build_object('id', p.id, 'name', p.id, 'responsibleUserId', p.resp, 'createdBy', p.resp,
    'allowedUsers', jsonb_build_array(p.resp), 'hideMainTab', true, 'autoMonthKey', tst.m(0), 'autoMonthSubPageId', 'month-' || tst.m(0), 'defaultSubPageId', 'month-' || tst.m(0),
    'columns', '[{"key":"client","label":"Имя","type":"text"},{"key":"st","label":"Статус","type":"status"},{"key":"os","label":"Ответственный","type":"responsible"}]'::jsonb,
    'osFieldKeys', jsonb_build_object('tabId', 'month-' || tst.m(0), 'at', 1, 'client', 'client', 'status', 'st', 'os', 'os'))
from (values ('fp1', 'FT1'), ('fp2', 'FT2')) p(id, resp);
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WFO', 'page', '', 'osdesk_FS1', '{"id":"osdesk_FS1","osDesk":true,"responsibleUserId":"FS1","createdBy":"FS1","allowedUsers":["FS1"],"columns":[{"key":"client","label":"Имя","type":"text"},{"key":"status","label":"Статус","type":"status"},{"key":"technician","label":"Технарь","type":"technician"}]}'),
  ('WFO', 'page', '', 'osdesk_FS2', '{"id":"osdesk_FS2","osDesk":true,"responsibleUserId":"FS2","createdBy":"FS2","allowedUsers":["FS2"],"columns":[{"key":"client","label":"Имя","type":"text"},{"key":"status","label":"Статус","type":"status"},{"key":"technician","label":"Технарь","type":"technician"}]}');
insert into public.core_docs (workspace_id, kind, parent_id, id, data)
select 'WFO', 'subpage', p.id, 'month-' || tst.m(n), jsonb_build_object('id', 'month-' || tst.m(n), 'pageId', p.id, 'name', tst.m(n), 'monthKey', tst.m(n), 'order', n + 5, 'columns', p.data -> 'columns')
from public.core_docs p, generate_series(-2, 0) n where p.workspace_id = 'WFO' and p.kind = 'page' and p.id in ('fp1', 'osdesk_FS1');

-- Вкладку заводит вошедший человек — как автопилот старой вкладки браузера.
create or replace function tst.mktab(uid text, page text, id text, extra text default '{}') returns text language sql as $$
  select tst.val(uid, format('select core_write(''WFO'', %L::jsonb) -> 0 ->> ''id''', jsonb_build_array(jsonb_build_object(
    'kind', 'subpage', 'page', page, 'id', id, 'op', 'create', 'data', jsonb_build_object('id', id, 'pageId', page, 'name', 'Вкладка', 'order', 9, 'columns', '[]'::jsonb) || extra::jsonb))))
$$;
create or replace function tst.uptab(uid text, page text, id text, patch text) returns text language sql as $$
  select tst.val(uid, format('select core_write(''WFO'', %L::jsonb) -> 0 ->> ''id''', jsonb_build_array(jsonb_build_object(
    'kind', 'subpage', 'page', page, 'id', id, 'op', 'merge', 'data', patch::jsonb))))
$$;

-- «До»: настройка со следующего месяца.
select tst.fin('WFO', tst.m(1));
select tst.expect('до: вкладку этого месяца база находит', public.desk_period_tab('WFO', 'fp1') ->> 'tab', 'month-' || tst.m(0));
select tst.expect('до: и заводит, где её не было', (public.desk_period_tab('WFO', 'fp2') ->> 'tab') || '=' || tst.tabs('fp2'), 'month-' || tst.m(0) || '=month-' || tst.m(0));
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values ('WFO', 'member', '', 'FN0', '{"uid":"FN0","role":"manager","status":"active","techNick":"Новый Ноль"}');
select tst.expect('до: новому технарю — стол со вкладкой месяца',
  tst.tabs((tst.deskof('FN0')).id) || '|' || ((tst.deskof('FN0')).data ->> 'autoMonthKey') || '|' || ((tst.deskof('FN0')).data -> 'osFieldKeys' ->> 'tabId'),
  'month-' || tst.m(0) || '|' || tst.m(0) || '|month-' || tst.m(0));
select tst.expect('до: вкладку СЛЕДУЮЩЕГО месяца заранее уже не завести', tst.mktab('FT1', 'fp1', 'month-' || tst.m(1), format('{"monthKey":"%s"}', tst.m(1))), 'error:финстол');
select tst.expect('…и Owner тоже', tst.mktab('FO', 'fp1', 'month-' || tst.m(1)), 'error:финстол');
select tst.expect('…и под другим id с пометкой месяца', tst.mktab('FT1', 'fp1', 'tab_x', format('{"monthKey":"%s"}', tst.m(1))), 'error:финстол');
select tst.expect('…и половину месяца', tst.mktab('FT1', 'fp1', 'month-' || tst.m(1) || '-1'), 'error:финстол');
select tst.expect('своя вкладка без месяца заводится', tst.mktab('FT1', 'fp1', 'tab_own'), 'tab_own');
select tst.expect('чужому столу по-прежнему отказ в правах', tst.mktab('FT2', 'fp1', 'tab_hack'), 'error:42501');

-- «После»: этот месяц уже по таблице.
select tst.fin('WFO', tst.m(0));
delete from public.core_docs where workspace_id = 'WFO' and kind = 'subpage' and parent_id = 'fp2';
select tst.expect('после: вкладку не находит, даже если она есть', coalesce(public.desk_period_tab('WFO', 'fp1')::text, 'null'), 'null');
select tst.expect('после: и не заводит', coalesce(public.desk_period_tab('WFO', 'fp2')::text, 'null') || tst.tabs('fp2'), 'null');
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values ('WFO', 'member', '', 'FN1', '{"uid":"FN1","role":"manager","status":"active","techNick":"Новый Один"}');
select tst.expect('после: стол новому технарю есть, назван ником', (tst.deskof('FN1')).data ->> 'name', 'Новый Один');
select tst.expect('после: без вкладок', tst.tabs((tst.deskof('FN1')).id), '');
select tst.expect('после: и без отметок о вкладке месяца',
  ((tst.deskof('FN1')).data ?| array['autoMonthKey', 'autoMonthSubPageId', 'defaultSubPageId', 'osFieldKeys'])::text, 'false');
select tst.expect('после: остальное у стола как обычно',
  (select string_agg(k, ',' order by k) from jsonb_object_keys((tst.deskof('FN0')).data) k where k not in (select jsonb_object_keys((tst.deskof('FN1')).data))),
  'autoMonthKey,autoMonthSubPageId,defaultSubPageId,osFieldKeys');
select tst.expect('после: права на стол записаны', (select responsible_uid from public.rows_page_acl where workspace_id = 'WFO' and page_id = (tst.deskof('FN1')).id), 'FN1');
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values ('WFO', 'member', '', 'FN2', '{"uid":"FN2","role":"viewer","status":"active","techNick":"Новый Два"}');
select tst.expect('после: «Создать стол» не технарю — нет', tst.val('FO', $q$select desk_ensure('WFO', 'FN2')::text$q$), 'error:P0002');
update public.core_docs set data = data || '{"role":"manager"}' where workspace_id = 'WFO' and kind = 'member' and id = 'FN2';
select tst.expect('после: смена роли завела один стол без вкладок', (tst.deskof('FN2')).data ->> 'name' || '|' || tst.tabs((tst.deskof('FN2')).id), 'Новый Два|');
select tst.expect('после: «Создать стол» второй раз — тот же стол', tst.val('FO', $q$select desk_ensure('WFO', 'FN2') ->> 'state'$q$), 'exists');
select tst.expect('после: столы, заведённые раньше, не тронуты', (tst.deskof('FT1')).data ->> 'autoMonthKey', tst.m(0));

select tst.expect('после: вкладку месяца со стола не завести', tst.mktab('FT2', 'fp2', 'month-' || tst.m(0)), 'error:финстол');
select tst.expect('после: вкладку прошлого месяца — можно', tst.mktab('FT2', 'fp2', 'month-' || tst.m(-1)), 'month-' || tst.m(-1));
select tst.expect('после: заведённую раньше вкладку этого месяца можно переименовать', tst.uptab('FT1', 'fp1', 'month-' || tst.m(0), '{"name":"Моё"}'), 'month-' || tst.m(0));
select tst.expect('после: и убрать в архив', tst.uptab('FT1', 'fp1', 'month-' || tst.m(0), '{"isArchived":true}'), 'month-' || tst.m(0));
select tst.expect('после: свою вкладку месяцем не назначить', tst.uptab('FT1', 'fp1', 'tab_own', format('{"monthKey":"%s"}', tst.m(0))), 'error:финстол');
update public.core_docs set deleted = true where workspace_id = 'WFO' and kind = 'subpage' and parent_id = 'fp1' and id = 'month-' || tst.m(0);
select tst.expect('после: удалённую вкладку месяца не вернуть', tst.mktab('FT1', 'fp1', 'month-' || tst.m(0), format('{"monthKey":"%s"}', tst.m(0))), 'error:финстол');
update public.core_docs set deleted = false where workspace_id = 'WFO' and kind = 'subpage' and parent_id = 'fp1' and id = 'month-' || tst.m(0);

-- «Выключено»: всё заводится снова — в том числе на столе, созданном без вкладки.
select tst.fin('WFO', '');
select tst.expect('выключено: на столе без вкладок база заводит месяц', public.desk_period_tab('WFO', (tst.deskof('FN1')).id) ->> 'tab', 'month-' || tst.m(0));
select tst.expect('выключено: вкладку заводит и сам технарь (автопилот)', tst.mktab('FN2', (tst.deskof('FN2')).id, 'month-' || tst.m(0), format('{"monthKey":"%s"}', tst.m(0))), 'month-' || tst.m(0));

-- Половины месяца: сегодня — половина, она тоже по таблице.
update public.core_docs set data = jsonb_set(data, '{periods}', jsonb_build_object('from', tst.m(0), 'splitDay', 15, 'finFrom', tst.m(0))) where workspace_id = 'WFO' and kind = 'workspace';
select tst.expect('половины: сейчас половина месяца и она по таблице', (public.rows_period_now('WFO') like tst.m(0) || '-_')::text || public.fin_only_now('WFO'), 'truetrue');
select tst.expect('половины: вкладки нет', coalesce(public.desk_period_tab('WFO', 'fp2')::text, 'null'), 'null');
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values ('WFO', 'member', '', 'FN3', '{"uid":"FN3","role":"manager","status":"active","techNick":"Новый Три"}');
select tst.expect('половины: новому технарю стол без вкладок', (tst.deskof('FN3')).data ->> 'name' || '|' || tst.tabs((tst.deskof('FN3')).id), 'Новый Три|');
select tst.expect('половины: со стола не завести', tst.mktab('FT2', 'fp2', 'month-' || public.rows_period_now('WFO')), 'error:финстол');
update public.core_docs set data = jsonb_set(data, '{periods}', jsonb_build_object('from', tst.m(0), 'splitDay', 15, 'finFrom', tst.m(1))) where workspace_id = 'WFO' and kind = 'workspace';
select tst.expect('половины до включения: вкладка половины заводится', public.desk_period_tab('WFO', 'fp2') ->> 'tab', 'month-' || public.rows_period_now('WFO'));
delete from public.core_docs where workspace_id = 'WFO' and kind = 'subpage' and parent_id = 'fp2';

-- Студия: настройка не действует, что бы в ней ни стояло.
update public.core_docs set data = (data - 'periods') || jsonb_build_object('site', '{"profile":"studio"}'::jsonb, 'periods', jsonb_build_object('finFrom', tst.m(-1))) where workspace_id = 'WFO' and kind = 'workspace';
select tst.expect('студия: по-старому', public.fin_only_now('WFO')::text || (public.desk_period_tab('WFO', 'fp1') ->> 'tab'), 'falsemonth-' || tst.m(0));
select tst.expect('студия: вкладка заводится', tst.mktab('FT2', 'fp2', 'month-' || tst.m(0)), 'month-' || tst.m(0));
delete from public.core_docs where workspace_id = 'WFO' and kind = 'subpage' and parent_id = 'fp2';
update public.core_docs set data = data - 'site' - 'periods' where workspace_id = 'WFO' and kind = 'workspace';

-- ---------------------------------------------------------------------
-- 4. Перенос строк: решает месяц, В КОТОРЫЙ несут.
-- ---------------------------------------------------------------------
insert into public.desk_rows (workspace_id, page_id, tab_id, id, cells, sort_order, created_at, updated_at)
select 'WFO', 'fp1', 'month-' || tst.m(-1), 'c' || n, jsonb_build_object('client', 'Клиент ' || n), n, 1000, 1000 from generate_series(1, 5) n;
create or replace function tst.carry(uid text, a int, b text, ids text) returns text language sql as $$
  select tst.val(uid, format('select r ->> ''moved'' || (r ->> ''skipped'') from rows_carry_over(''WFO'', ''fp1'', %L, %L, %L::text[]) r', 'month-' || tst.m(a), b, ids))
$$;
select tst.fin('WFO', tst.m(1));
select tst.expect('до: незавершённое переносится в этот месяц', tst.carry('FT1', -1, 'month-' || tst.m(0), '{c1}'), '["c1"][]');
select tst.expect('до: а в следующий — уже нечего', tst.carry('FT1', 0, 'month-' || tst.m(1), '{c1}'), '[]["c1"]');
select tst.fin('WFO', tst.m(0));
create temp table f74_rows as select id, tab_id, rev, updated_at, cells from public.desk_rows where workspace_id = 'WFO';
select tst.expect('после: «нечего переносить», ответ той же формы', tst.carry('FT1', -1, 'month-' || tst.m(0), '{c3,c2,c3,нет}'), '[]["c2", "c3", "нет"]');
select tst.expect('после: пустой список — как раньше', tst.carry('FT1', -1, 'month-' || tst.m(0), '{}'), '[][]');
select tst.expect('после: Owner тоже не переносит', tst.carry('FO', -1, 'month-' || tst.m(0), '{c2}'), '[]["c2"]');
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values ('WFO', 'subpage', 'fp1', 'hand_tab', jsonb_build_object('id', 'hand_tab', 'name', 'Месяц', 'monthKey', tst.m(0)));
select tst.expect('после: вкладка со своим id, но этого месяца — тоже нет', tst.carry('FT1', -1, 'hand_tab', '{c2}'), '[]["c2"]');
select tst.expect('после: строки не тронуты вовсе',
  (select count(*)::text from f74_rows f join public.desk_rows d on d.workspace_id = 'WFO' and d.id = f.id and d.tab_id = f.tab_id and d.rev = f.rev and d.updated_at = f.updated_at and d.cells = f.cells),
  (select count(*)::text from f74_rows));
select tst.expect('после: чужому — отказ, а не «нечего»', tst.carry('FT2', -1, 'month-' || tst.m(0), '{c2}'), 'error:42501');
select tst.expect('после: постороннему и без входа — отказ', tst.carry('FX', -1, 'month-' || tst.m(0), '{c2}') || tst.carry('__anon_key__', -1, 'month-' || tst.m(0), '{c2}'), 'error:42501error:42501');
select tst.expect('после: между прошлыми вкладками переносится', tst.carry('FT1', -1, 'month-' || tst.m(-2), '{c4}') || tst.rows('fp1', 'month-' || tst.m(-2)), '["c4"][]c4');
select tst.expect('после: и на «Основную»', tst.carry('FT1', -1, '', '{c5}') || tst.rows('fp1', ''), '["c5"][]c5');
select tst.expect('после: из этого месяца в прошлый — можно', tst.carry('FT1', 0, 'month-' || tst.m(-1), '{c1}'), '["c1"][]');
select tst.fin('WFO', '');
select tst.expect('выключено: снова переносится', tst.carry('FT1', -1, 'month-' || tst.m(0), '{c1}'), '["c1"][]');

-- Метка переноса живёт до конца транзакции, а набор бывает одной транзакцией.
select set_config('nova.carry_over', '', false);

-- ---------------------------------------------------------------------
-- 5. Новые строки в такой месяц не ложатся ничем, прошлое правится.
-- ---------------------------------------------------------------------
create or replace function tst.ins(uid text, page text, tab text, id text) returns text language sql as $$
  select tst.val(uid, format('insert into desk_rows (workspace_id, page_id, tab_id, id, cells, sort_order, created_at, updated_at) values (''WFO'', %L, %L, %L, ''{"client":"Новый"}'', 50, 1, 1)
    on conflict (workspace_id, page_id, tab_id, id) do update set cells = excluded.cells, updated_at = excluded.updated_at returning id', page, tab, id))
$$;
select tst.expect('выключено: строка в этот месяц — можно', tst.ins('FT1', 'fp1', 'month-' || tst.m(0), 'n1'), 'n1');
select tst.fin('WFO', tst.m(0));
select tst.expect('после: новая строка в этот месяц — нет', tst.ins('FT1', 'fp1', 'month-' || tst.m(0), 'n2'), 'error:финстол');
select tst.expect('после: и во вкладку, помеченную этим месяцем', tst.ins('FT1', 'fp1', 'hand_tab', 'n2'), 'error:финстол');
select tst.expect('после: и rows_patch новую не заведёт', tst.val('FT1', format($q$select rows_patch('WFO', 'fp1', %L, 'n2', '{"client":"Новый"}'::jsonb)::text$q$, 'month-' || tst.m(0))), 'error:финстол');
select tst.expect('после: уже лежащая строка сохраняется поверх', tst.ins('FT1', 'fp1', 'month-' || tst.m(0), 'c1'), 'c1');
select tst.expect('после: и правится по ячейкам', tst.try('FT1', format($q$select rows_patch('WFO', 'fp1', %L, 'c1', '{"client":"Правка"}'::jsonb)$q$, 'month-' || tst.m(0))), 'ok:1');
select tst.expect('после: и удаляется', tst.try('FT1', format($q$delete from desk_rows where workspace_id = 'WFO' and page_id = 'fp1' and tab_id = %L and id = 'c1'$q$, 'month-' || tst.m(0))), 'ok:1');
select tst.expect('после: в прошлый месяц строка добавляется', tst.ins('FT1', 'fp1', 'month-' || tst.m(-1), 'n3'), 'n3');
select tst.expect('после: чужому на том же столе — отказ в правах, а не про «Финстол»', tst.ins('FT2', 'fp1', 'month-' || tst.m(0), 'n4'), 'error:42501');

-- Забор заказа ОС: карта столбцов — от прошлого месяца, стол ОС — в новом.
update public.core_docs set data = jsonb_set(data, '{osFieldKeys,tabId}', to_jsonb('month-' || tst.m(-1))) where workspace_id = 'WFO' and kind = 'page' and id = 'fp1';
insert into public.desk_rows (workspace_id, page_id, tab_id, id, cells, sort_order, created_at, updated_at) values
  ('WFO', 'fp1', 'month-' || tst.m(-1), 'k1', '{"client":"Забор","os":"o1"}', 20, 1000, 1000);
create or replace function tst.claim(tab text) returns text language sql as $$
  select tst.val('FS1', format('select rows_os_claim_order(''WFO'', ''fp1'', %L, ''k1'', null, %L, ''{"client":"Забор"}''::jsonb, null, ''h1'') ->> ''status''', 'month-' || tst.m(-1), tab))
$$;
select tst.expect('после: ОС не заберёт заказ во вкладку этого месяца', tst.claim('month-' || tst.m(0)), 'error:финстол');
select tst.expect('…строка технаря осталась ничьей, на столе ОС пусто',
  (select coalesce(os_uid, '-') from public.desk_rows where workspace_id = 'WFO' and id = 'k1') || tst.rows('osdesk_FS1', 'month-' || tst.m(0)), '-');
select tst.expect('после: в прошлую вкладку — забирает', tst.claim('month-' || tst.m(-1)), 'claimed');
-- «Переназначить» другому ОС.
create or replace function tst.mv(tab text) returns text language sql as $$
  select tst.val('FO', format('select lead_move_os(''WFO'', ''osdesk_FS1'', %L, ''adopt_k1'', ''osdesk_FS2'', %L) ->> ''tab''', 'month-' || tst.m(-1), tab))
$$;
select tst.expect('после: переназначить во вкладку этого месяца нельзя', tst.mv('month-' || tst.m(0)), 'error:финстол');
select tst.expect('…заказ на месте', tst.rows('osdesk_FS1', 'month-' || tst.m(-1)) || '|' || tst.rows('osdesk_FS2', 'month-' || tst.m(0)), 'adopt_k1|');
select tst.expect('после: в прошлую — можно', tst.mv('month-' || tst.m(-1)), 'month-' || tst.m(-1));

-- ---------------------------------------------------------------------
-- 6. Технарь «заполняет сам» → стол ОС (rows_tech_sync).
-- ---------------------------------------------------------------------
update public.core_docs set data = jsonb_set(data, '{osFieldKeys,tabId}', to_jsonb('month-' || tst.m(0))) where workspace_id = 'WFO' and kind = 'page' and id = 'fp1';
insert into public.desk_rows (workspace_id, page_id, tab_id, id, cells, sort_order, created_at, updated_at) values
  ('WFO', 'fp1', 'month-' || tst.m(0), 's1', '{"client":"Связь","os":"o1","st":"wip"}', 30, 1000, 1000),
  ('WFO', 'fp1', 'month-' || tst.m(0), 's2', '{"client":"Без связи","os":"o1"}', 31, 1000, 1000);
create or replace function tst.sync(uid text, ids text, force text default 'false') returns text language sql as $$
  select tst.val(uid, format('select (j ->> ''status'') || coalesce((select string_agg((i ->> ''row'') || '':'' || (i ->> ''code'') || case when i ? ''osFixed'' then '':остался'' else '''' end, '','') from jsonb_array_elements(j -> ''items'') i), '''')
    from rows_tech_sync(''WFO'', ''fp1'', %L, %L::jsonb, %s) j', 'month-' || tst.m(0),
    case when ids is not null then (select jsonb_agg(jsonb_build_object('row', x))::text from unnest(string_to_array(ids, ',')) x) end, force))
$$;
select tst.fin('WFO', tst.m(1));
select tst.expect('до: заказ уезжает на стол ОС', tst.sync('FT1', 's1'), 'oks1:linked');
select tst.fin('WFO', tst.m(0));
create temp table f74_os as select tab_id, id, rev from public.desk_rows where workspace_id = 'WFO' and page_id like 'osdesk_%';
select tst.expect('после: новый заказ на стол ОС не кладётся', tst.sync('FT1', 's2'), 'oks2:no_keys');
select tst.expect('после: и по «Передать ОС» от Owner', tst.sync('FO', 's2', 'true'), 'oks2:no_keys');
select tst.expect('после: и при проверке всей вкладки', tst.sync('FT1', null) || '.', 'ok.');
update public.desk_rows set cells = cells || '{"os":"o2"}' where workspace_id = 'WFO' and page_id = 'fp1' and id = 's1';
select tst.expect('после: сменили ОС у связанного — заказ остаётся у прежнего, и об этом сказано', (tst.sync('FT1', 's1') ~ '^oks1:[a-z_]+:остался$')::text, 'true');
select tst.expect('…связь цела', (select os_uid from public.desk_rows where workspace_id = 'WFO' and page_id = 'fp1' and id = 's1'), 'FS1');
update public.desk_rows set cells = cells || '{"os":"o1"}' where workspace_id = 'WFO' and page_id = 'fp1' and id = 's1';
select tst.expect('после: ник прежний — без этой пометки', (tst.sync('FT1', 's1') ~ 'остался')::text, 'false');
select tst.expect('после: на столах ОС ни одной строки не прибавилось и не пропало',
  (select count(*)::text from f74_os) || (select count(*)::text from public.desk_rows d join f74_os using (tab_id, id) where d.workspace_id = 'WFO' and d.page_id like 'osdesk_%'),
  (select count(*)::text || count(*)::text from public.desk_rows where workspace_id = 'WFO' and page_id like 'osdesk_%'));
select tst.run('FT1', format($q$select rows_patch('WFO', 'fp1', %L, 's1', '{"st":"done"}'::jsonb)$q$, 'month-' || tst.m(0)));
select tst.expect('после: правка уже связанного заказа доезжает до ОС', (select cells ->> 'status' from public.desk_rows where workspace_id = 'WFO' and page_id = 'osdesk_FS1' and mirror_row_id = 's1'), 'done');
select tst.expect('после: не редактору — отказ', tst.sync('FT2', 's2'), 'error:42501');
select tst.fin('WFO', '');
select tst.expect('выключено: заказ снова уезжает', tst.sync('FT1', 's2'), 'oks2:linked');

-- ---------------------------------------------------------------------
-- 7. «Финстол» чужого стола.
-- ---------------------------------------------------------------------
insert into public.os_sheet (workspace_id, token, source) values ('WFO', repeat('f', 64), 'SheetFINONLY01');
select tst.expect('передача листа', tst.val('__anon_key__', $q$select os_sheet_push('WFO', repeat('f', 64), 'SheetFINONLY01', '{"v":1,"id":"SheetFINONLY01","title":"Данные","sheets":["Январь"],"tabs":[
 {"name":"Январь","gid":5,"fr":1,"fc":0,"hdr":1,"w":[120,90,100,100,80],"hc":[],"hr":[],"m":[],"key":[0],"cols":[{"k":"t"},{"k":"t"},{"k":"l"},{"k":"l"},{"k":"t"}],"st":{},
  "rows":[["Имя","Номер","Менеджер ОС","Технарь","Комментарий"],["Клиент А","1","Веста","Сокол","личное"],["Клиент Б","2","Мира","Искра","личное"],["Клиент В","3","Веста","Искра","личное"]],
  "s":[["","","","",""],["","","","",""],["","","","",""],["","","","",""]],"fx":[null,null,null,null]}]}'::jsonb) ->> 'changed'$q$), 'true');
create or replace function tst.see(uid text, page text) returns text language sql as $$
  select tst.val(uid, format('select case when j ->> ''allowed'' = ''true'' then coalesce((select string_agg(r -> 1 ->> 0, '','' order by (r ->> 0)::int) from jsonb_array_elements(j -> ''tabs'' -> 0 -> ''rows'') r), ''пусто'') else ''нет'' end from os_sheet_mine(''WFO'', %L) j', page))
$$;
-- Кто что видит: Owner, Тимлид, Тимлид+Технарь, технарь, второй технарь, ОС, второй ОС, Viewer, посторонний.
create or replace function tst.seeall(page text) returns text language sql as $$
  select string_agg(u || '=' || replace(tst.see(u, page), 'Клиент ', ''), ' ' order by i) from unnest(array['FO', 'FTL', 'FTM', 'FT1', 'FT2', 'FS1', 'FS2', 'FV', 'FX']) with ordinality x(u, i)
$$;
select tst.fin('WFO', tst.m(1));
create temp table f74_see as select tst.seeall('fp1') as tech, tst.seeall('osdesk_FS1') as os;
select tst.expect('до: стол технаря — руководство и он сам', (select tech from f74_see), 'FO=А FTL=нет FTM=А FT1=А FT2=нет FS1=нет FS2=нет FV=нет FX=error:42501');
select tst.expect('до: стол ОС — руководство и он сам', (select os from f74_see), 'FO=А,В FTL=А,В FTM=А,В FT1=нет FT2=нет FS1=А,В FS2=нет FV=нет FX=error:42501');
select tst.fin('WFO', tst.m(0));
select tst.expect('после: стол технаря — ещё и ОС (они читают столы технарей)', tst.seeall('fp1'), 'FO=А FTL=нет FTM=А FT1=А FT2=нет FS1=А FS2=А FV=нет FX=error:42501');
select tst.expect('после: стол ОС — ещё и другие ОС, но не технари', tst.seeall('osdesk_FS1'), 'FO=А,В FTL=А,В FTM=А,В FT1=нет FT2=нет FS1=А,В FS2=А,В FV=нет FX=error:42501');
update public.core_docs set data = data || '{"allowedUsers":["FT1","FT2","FV"]}' where workspace_id = 'WFO' and kind = 'page' and id = 'fp1';
select tst.expect('после: стол открыли коллеге — видит и «Финстол»', tst.see('FT2', 'fp1') || tst.see('FV', 'fp1'), 'Клиент АКлиент А');
update public.core_docs set data = data || '{"allowedUsers":["FT1","FT2","FS1"],"ownerOnly":true}' where workspace_id = 'WFO' and kind = 'page' and id = 'fp1';
select tst.expect('после: стол «только для Owner» — только Owner', tst.seeall('fp1'), 'FO=А FTL=нет FTM=нет FT1=нет FT2=нет FS1=нет FS2=нет FV=нет FX=error:42501');
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WFO', 'page', '', 'fp1b', '{"id":"fp1b","name":"Второй","responsibleUserId":"FT1","createdBy":"FO","allowedUsers":["FT1","FT2","FV"]}');
select tst.expect('после: второй живой стол не обходит «только для Owner»', tst.see('FT2', 'fp1b') || tst.see('FS1', 'fp1b') || tst.see('FV', 'fp1b'), 'нетнетнет');
update public.core_docs set data = data - 'ownerOnly' where workspace_id = 'WFO' and kind = 'page' and id = 'fp1';
select tst.expect('после: второй живой стол открыт коллеге — видит', tst.see('FT2', 'fp1b'), 'Клиент А');
update public.core_docs set data = data || '{"inactive":true}' where workspace_id = 'WFO' and kind = 'page' and id = 'fp1b';
select tst.expect('после: прошлый стол из «Неактуальных» нынешних клиентов чужим не открывает', tst.seeall('fp1b'), 'FO=А FTL=нет FTM=А FT1=А FT2=нет FS1=нет FS2=нет FV=нет FX=error:42501');
update public.core_docs set data = data || '{"inactive":true}' where workspace_id = 'WFO' and kind = 'page' and id = 'fp1';
select tst.expect('после: живого стола не осталось — тоже закрыто', tst.see('FT2', 'fp1b') || tst.see('FS1', 'fp1b'), 'нетнет');
update public.core_docs set data = data - 'inactive' where workspace_id = 'WFO' and kind = 'page' and id = 'fp1';
delete from public.core_docs where workspace_id = 'WFO' and kind = 'page' and id = 'fp1b';
delete from public.rows_page_acl where workspace_id = 'WFO' and page_id = 'fp1b';
update public.core_docs set data = (data - 'ownerOnly') || '{"allowedUsers":["FT1"]}' where workspace_id = 'WFO' and kind = 'page' and id = 'fp1';
update public.core_docs set data = data || '{"extraRoles":["os"]}' where workspace_id = 'WFO' and kind = 'member' and id = 'FT2';
select tst.expect('после: ОС второй ролью — тоже ОС', tst.see('FT2', 'osdesk_FS1'), 'Клиент А,Клиент В');
update public.core_docs set data = data - 'extraRoles' where workspace_id = 'WFO' and kind = 'member' and id = 'FT2';
select tst.expect('чужой «Финстол»: ни ссылки на таблицу, ни номера листа, ни комментариев',
  tst.val('FS2', $q$select coalesce(j ->> 'source', '-') || coalesce(j -> 'tabs' -> 0 ->> 'gid', '-') || (j ->> 'lead') || (j::text ~ 'личное|Комментарий')::text from os_sheet_mine('WFO', 'osdesk_FS1') j$q$), '--falsefalse');
update public.core_docs set data = data || '{"hideAmounts":true}' where workspace_id = 'WFO' and kind = 'workspace';
select tst.expect('чужой «Финстол»: «скрыть суммы» — строк нет', tst.val('FS2', $q$select (j ->> 'amountsHidden') || (j ? 'tabs')::text from os_sheet_mine('WFO', 'osdesk_FS1') j$q$), 'truefalse');
update public.core_docs set data = data - 'hideAmounts' where workspace_id = 'WFO' and kind = 'workspace';
update public.os_sheet set desks_on = false where workspace_id = 'WFO';
select tst.expect('чужой «Финстол»: Owner выключил у всех — строк нет', tst.val('FS2', $q$select (j ->> 'off') || (j ? 'tabs')::text from os_sheet_mine('WFO', 'osdesk_FS1') j$q$), 'truefalse');
update public.os_sheet set desks_on = true where workspace_id = 'WFO';
select tst.fin('WFO', '');
select tst.expect('выключено: как до', tst.seeall('fp1') || tst.seeall('osdesk_FS1'), (select tech || os from f74_see));

-- ---------------------------------------------------------------------
-- 8. «Очередь ОС»: выдача без строки на столе.
-- ---------------------------------------------------------------------
select tst.run('FO', $q$select os_queue_set_responsible('WFO', 'FS2', true)$q$);
select tst.run('FO', $q$select os_queue_add('WFO', 'FS1', 'day')$q$);
create or replace function tst.issue(client text) returns text language plpgsql as $$
declare v text;
begin
  v := tst.val('FS2', format('select os_queue_issue(''WFO'', ''day'', ''FS1'', %s, %L::jsonb) -> ''issue'' ->> ''id''',
    (select rev from public.os_queue_settings where workspace_id = 'WFO'), jsonb_build_object('summary', jsonb_build_object('client', client))));
  perform set_config('tst.f74_id', v, false);
  perform set_config('tst.f74_tok', tst.val('FS1', format('select os_queue_claim(''WFO'', %L) ->> ''claimToken''', v)), false);
  return v;
end;
$$;
create or replace function tst.deliv(uid text, page text, rw text, tok text default null) returns text language sql as $$
  select tst.val(uid, format('select (j ->> ''status'') || '':'' || coalesce(j -> ''desk'' ->> ''row'', ''без строки'') from os_queue_delivered(''WFO'', %L, %L, %L, '''', %L) j',
    current_setting('tst.f74_id'), coalesce(tok, current_setting('tst.f74_tok')), page, rw))
$$;
select tst.fin('WFO', tst.m(1));
select tst.issue('Первый');
select tst.expect('до: без адреса строки — отказ', tst.deliv('FS1', null, null) || tst.deliv('FS1', '', '') || tst.deliv('FS1', 'osdesk_FS1', ' '), 'error:22023error:22023error:22023');
select tst.expect('до: с адресом — доставлена', tst.deliv('FS1', 'osdesk_FS1', 'q1'), 'delivered:q1');
select tst.fin('WFO', tst.m(0));
select tst.issue('Второй');
select tst.expect('после: чужой сессии — отказ', tst.deliv('FS2', null, null), 'error:42501');
select tst.expect('после: со старым пропуском — отказ', tst.deliv('FS1', null, null, 'старый'), 'error:42501');
select tst.expect('после: технарю и постороннему — отказ', tst.deliv('FT1', null, null) || tst.deliv('FX', null, null), 'error:42501error:42501');
select tst.expect('после: без адреса — доставлена', tst.deliv('FS1', null, null), 'delivered:без строки');
select tst.expect('…в журнале время и кто, адреса нет, захват снят',
  (select concat_ws('|', status, delivered_by, delivered_at is not null, desk_page is null and desk_tab is null and desk_row is null, claim_at is null) from public.os_queue_issues where id = current_setting('tst.f74_id')), 'delivered|FS1|t|t|t');
select tst.expect('после: повтор того же захвата не вредит', tst.deliv('FS1', '', ''), 'delivered:без строки');
select tst.issue('Третий');
select tst.expect('после: половина адреса — без адреса', tst.deliv('FS1', 'osdesk_FS1', ''), 'delivered:без строки');
select tst.expect('…и половина не записана', (select (desk_page is null)::text from public.os_queue_issues where id = current_setting('tst.f74_id')), 'true');
select tst.issue('Четвёртый');
select tst.expect('после: адрес есть — запоминается (старая вкладка ОС)', tst.deliv('FS1', 'osdesk_FS1', 'q4'), 'delivered:q4');
-- Старая вкладка положила заказ в «Основную», названную этим месяцем: ОС её больше не видит.
update public.core_docs set data = data || jsonb_build_object('mainTabMonthKey', tst.m(0)) where workspace_id = 'WFO' and kind = 'page' and id = 'osdesk_FS1';
select tst.issue('Ничей');
select tst.expect('после: адрес во вкладке этого месяца — считаем, что строки нет', tst.deliv('FS1', 'osdesk_FS1', 'q5'), 'delivered:без строки');
update public.core_docs set data = data - 'mainTabMonthKey' where workspace_id = 'WFO' and kind = 'page' and id = 'osdesk_FS1';
delete from public.os_queue_issues where id = current_setting('tst.f74_id');
-- Журнал очереди: свои выдачи без строки видны неделю, остальное — 36 часов.
create or replace function tst.qlog(uid text) returns text language sql as $$
  select tst.val(uid, $q$select coalesce(string_agg(i -> 'summary' ->> 'client', ',' order by i -> 'summary' ->> 'client'), '-') from jsonb_array_elements(os_queue_get('WFO') -> 'issues') i$q$) $$;
select tst.expect('журнал: свежее видно всем, кто смотрит', tst.qlog('FS1') || '|' || tst.qlog('FS2'), 'Второй,Первый,Третий,Четвёртый|Второй,Первый,Третий,Четвёртый');
update public.os_queue_issues set issued_at = issued_at - 3 * 86400000 where workspace_id = 'WFO';
select tst.expect('журнал: через три дня — получателю только невписанные', tst.qlog('FS1') || '|' || tst.qlog('FS2'), 'Второй,Третий|-');
update public.os_queue_issues set status = 'cancelled' where workspace_id = 'WFO' and summary ->> 'client' = 'Второй';
select tst.expect('журнал: отменённая не возвращается', tst.qlog('FS1'), 'Третий');
update public.os_queue_issues set status = 'delivered' where workspace_id = 'WFO' and summary ->> 'client' = 'Второй';
select tst.fin('WFO', tst.m(1));
select tst.expect('журнал: столы Nova — прежние 36 часов', tst.qlog('FS1'), '-');
select tst.fin('WFO', tst.m(0));
update public.os_queue_issues set issued_at = issued_at - 5 * 86400000 where workspace_id = 'WFO';
select tst.expect('журнал: старше недели — нет', tst.qlog('FS1'), '-');
update public.os_queue_issues set issued_at = issued_at + 8 * 86400000::bigint where workspace_id = 'WFO';
select tst.fin('WFO', '');
select tst.issue('Пятый');
select tst.expect('выключено: адрес снова обязателен', tst.deliv('FS1', null, null), 'error:22023');

-- ---------------------------------------------------------------------
-- 9. Ник переименовали: строки таблицы со старым именем — всё ещё его.
-- ---------------------------------------------------------------------
create or replace function tst.pins() returns text language sql as $$
  select coalesce(string_agg(concat_ws(':', kind, name, coalesce(uid, '-')), ' ' order by kind, name), '') from public.os_sheet_people where workspace_id = 'WFO' $$;
create or replace function tst.ren(kind text, val text, label text) returns text language sql as $$
  select tst.val('FO', format('select core_nick_rename(''WFO'', %L, %L, %L) ->> ''label''', kind, val, label)) $$;
select tst.expect('до переименования', tst.see('FS1', 'osdesk_FS1'), 'Клиент А,Клиент В');
select tst.expect('Owner переименовал ОС', tst.ren('os', 'o1', 'Астра'), 'Астра');
select tst.expect('старое имя закреплено за тем же человеком', tst.pins(), 'os:Веста:FS1');
select tst.expect('его строки на месте', tst.see('FS1', 'osdesk_FS1'), 'Клиент А,Клиент В');
select tst.expect('имена человека — прежнее и новое', tst.val('FS1', $q$select os_sheet_mine('WFO', 'osdesk_FS1', null, false) ->> 'names'$q$), '["Астра", "Веста"]');
select tst.expect('второй раз — держатся оба прежних', tst.ren('os', 'o1', 'Комета') || tst.pins(), 'Кометаos:Астра:FS1 os:Веста:FS1');
select tst.expect('только регистр и пробелы — закреплять нечего', tst.ren('os', 'o1', 'КОМЕТА') || tst.pins(), 'КОМЕТАos:Астра:FS1 os:Веста:FS1');
select tst.expect('ник, который никто не носит, — не закрепляем', tst.ren('os', 'o9', 'Ничейный') || tst.pins(), 'Ничейныйos:Астра:FS1 os:Веста:FS1');
select tst.expect('технарь — свой столбец', tst.ren('tech', 't1', 'Ястреб') || tst.see('FT1', 'fp1') || tst.pins(), 'ЯстребКлиент Аos:Астра:FS1 os:Веста:FS1 tech:Сокол:FT1');

-- Старое имя взял ником другой: клиенты — тому, кто носит его сейчас.
select tst.expect('другой взял старое имя', tst.ren('os', 'o2', 'Веста'), 'Веста');
select tst.expect('строки — у нового владельца имени, вместе с его прежним', tst.see('FS2', 'osdesk_FS2') || '|' || tst.see('FS1', 'osdesk_FS1'), 'Клиент А,Клиент Б,Клиент В|пусто');
select tst.expect('он тоже переименовался — имя держится за последним', tst.ren('os', 'o2', 'Вега') || tst.see('FS2', 'osdesk_FS2') || '|' || tst.see('FS1', 'osdesk_FS1'), 'ВегаКлиент А,Клиент Б,Клиент В|пусто');
select tst.expect('…и запись одна', tst.pins(), 'os:Астра:FS1 os:Веста:FS2 os:Мира:FS2 tech:Сокол:FT1');

-- Решение руководства не перебивается.
delete from public.os_sheet_people where workspace_id = 'WFO';
select tst.expect('руководство решило: «Вега» — ничьё', tst.val('FTL', $q$select os_sheet_assign('WFO', 'os', 'Вега', '')::text$q$), '{"ok": true}');
select tst.expect('переименование решение не трогает', tst.ren('os', 'o2', 'Мира') || tst.pins(), 'Мираos:Вега:-');
select tst.expect('руководство закрепило имя за другим', tst.val('FTL', $q$select os_sheet_assign('WFO', 'os', 'КОМЕТА', 'FS2')::text$q$), '{"ok": true}');
select tst.expect('…и это тоже не трогает', tst.ren('os', 'o1', 'Веста') || tst.pins(), 'Вестаos:Вега:- os:КОМЕТА:FS2');
select tst.expect('автоматическую запись руководство меняет', tst.ren('os', 'o1', 'Луч') || tst.val('FTL', $q$select os_sheet_assign('WFO', 'os', 'Веста', 'FS2')::text$q$) || tst.pins(), 'Луч{"ok": true}os:Вега:- os:Веста:FS2 os:КОМЕТА:FS2');
select tst.expect('…и теперь это решение держится, даже если имя вернулось ником', tst.ren('os', 'o1', 'Веста') || tst.see('FS1', 'osdesk_FS1'), 'Вестапусто');
delete from public.os_sheet_people where workspace_id = 'WFO';

-- Ник у двоих и обмен никами: имя не наше — не закрепляем.
update public.core_docs set data = data || '{"techNick":"Двое","techNickValue":"t3"}' where workspace_id = 'WFO' and kind = 'member' and id in ('FN1', 'FN2');
select tst.expect('ник у двоих — ничей и после переименования', tst.ren('tech', 't3', 'Оба') || tst.pins(), 'Оба');
update public.core_docs set data = data || '{"responsibleOptions":[{"value":"o1","label":"Мира"},{"value":"o2","label":"Веста"}]}' where workspace_id = 'WFO' and kind = 'workspace';
select tst.expect('поменялись никами — прежние имена не держим', tst.pins() || tst.see('FS1', 'osdesk_FS1'), 'Клиент Б');
update public.core_docs set data = data || '{"responsibleOptions":[{"value":"o1","label":"Веста"},{"value":"o2","label":"Мира"}]}' where workspace_id = 'WFO' and kind = 'workspace';

-- Раздел «Люди»: ник человека с двумя ролями.
insert into public.people (workspace_id, id, nick, nick_lower, roles, uid) values ('WFO', 't2', 'Искра', lower('Искра'), '{tech,os}', 'FT2');
select tst.expect('«Люди»: переименование', tst.val('FO', $q$select person_rename('WFO', 't2', 'Молния') ->> 'nick'$q$), 'Молния');
select tst.expect('«Люди»: имя держится в обеих ролях', tst.pins() || tst.see('FT2', 'fp2'), 'os:Искра:FT2 tech:Искра:FT2Клиент Б,Клиент В');

-- Сбой этой части переименования не отменяет.
set constraints all immediate; -- счётчики по таблице (20261080) отложены до конца транзакции
alter table public.os_sheet_people add constraint tst_fail check (name <> 'Веста' and name <> 'Молния');
select tst.expect('закрепить не вышло — ник всё равно сменился', tst.ren('os', 'o1', 'Заря') || tst.val('FO', $q$select person_rename('WFO', 't2', 'Гроза') ->> 'nick'$q$), 'ЗаряГроза');
select tst.expect('…и у самого человека', (select string_agg(coalesce(data ->> 'osNick', data ->> 'techNick'), ',' order by id) from public.core_docs where workspace_id = 'WFO' and kind = 'member' and id in ('FS1', 'FT2')), 'Заря,Гроза');
alter table public.os_sheet_people drop constraint tst_fail;

-- Накат ещё раз: данные и права на месте.
create temp table f74_all as select (select count(*) from public.desk_rows where workspace_id = 'WFO') as r, (select count(*) from public.core_docs where workspace_id = 'WFO') as d, tst.pins() as p;
\ir ../migrations/20261078_fin_only.sql
select tst.expect('повторный накат ничего не меняет',
  ((select r from f74_all) = (select count(*) from public.desk_rows where workspace_id = 'WFO') and (select d from f74_all) = (select count(*) from public.core_docs where workspace_id = 'WFO') and (select p from f74_all) = tst.pins())::text, 'true');
select tst.expect('повторный накат: выключено — и осталось выключенным', tst.finof('WFO'), '');

select case when ok then '  OK  ' else 'FAIL  ' end || label || case when ok then '' else '  → ' || coalesce(got, 'null') end
from tst.results order by n;
select format('ПРОВЕРОК: %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where ok is not true)) from tst.results;
