-- Проверки 20261065_auto_desks.sql: стол новому технарю и заказ в столе сразу.
-- Запускать ПОСЛЕ desk_rows_rls.sql на базе со всеми миграциями.
truncate tst.results;

create or replace function tst.jval(uid text, sql text) returns text language plpgsql as $$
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
  return 'error:' || sqlstate;
end;
$$;

-- Workspace WA: столы и участники в Supabase.
insert into public.rows_workspaces (workspace_id, owner_id, live) values ('WA', 'AO', true);
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WA', 'workspace', '', 'WA', '{"statusOptions":[{"value":"new","label":"Новый"},{"value":"nw","label":"Не в работе"},{"value":"wip","label":"В работе"},{"value":"done","label":"Готово"}]}');
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WA', 'member', '', 'AO', '{"uid":"AO","role":"owner","status":"active","name":"Owner"}'),
  ('WA', 'member', '', 'OLD', '{"uid":"OLD","role":"manager","status":"active","name":"Старый","techNick":"Старый"}'),
  ('WA', 'member', '', 'ATL', '{"uid":"ATL","role":"teamlead","status":"active","name":"Тимлид"}'),
  ('WA', 'member', '', 'AOS', '{"uid":"AOS","role":"os","status":"active","name":"ОС","osNickValue":"os1"}'),
  ('WA', 'member', '', 'AOS2', '{"uid":"AOS2","role":"os","status":"active","name":"ОС2"}'),
  ('WA', 'member', '', 'AV', '{"uid":"AV","role":"viewer","status":"active","name":"Зритель"}');
create function tst.desks(u text) returns text language sql as $$
  select count(*)::text from public.core_docs where workspace_id = 'WA' and kind = 'page' and not deleted and data ->> 'responsibleUserId' = u $$;
create function tst.desk(u text) returns public.core_docs language sql as $$
  select c from public.core_docs c where workspace_id = 'WA' and kind = 'page' and not deleted and data ->> 'responsibleUserId' = u order by id limit 1 $$;
create function tst.tab() returns text language sql as $$ select 'month-' || public.rows_period_now('WA') $$;

select tst.expect('до переноса участников стол сам не заводится', tst.desks('OLD'), '0');
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WA', 'meta', '', 'imported_page', '{}'), ('WA', 'meta', '', 'imported_member', '{}');

-- ---- 1. Стол новому технарю ----
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WA', 'member', '', 'N1', '{"uid":"N1","role":"manager","status":"active","name":"Настоящее Имя","techNick":"Искра"}');
select tst.expect('новый технарь — стол создан', tst.desks('N1'), '1');
select tst.expect('стол назван ником', (tst.desk('N1')).data ->> 'name', 'Искра');
select tst.expect('id стола несёт uid хозяина', ((tst.desk('N1')).id like 'page\_N1\_%')::text, 'true');
select tst.expect('стол его: создатель, ответственный, доступ',
  (tst.desk('N1')).data ->> 'createdBy' || ((tst.desk('N1')).data ->> 'allowedUsers'), 'N1["N1"]');
select tst.expect('вкладка текущего периода заведена',
  (select count(*)::text from public.core_docs where kind = 'subpage' and parent_id = (tst.desk('N1')).id and id = tst.tab()), '1');
select tst.expect('вкладка открывается по умолчанию', (tst.desk('N1')).data ->> 'defaultSubPageId', tst.tab());
select tst.expect('карта столбцов готова для ОС',
  (tst.desk('N1')).data -> 'osFieldKeys' ->> 'client' || ',' || ((tst.desk('N1')).data -> 'osFieldKeys' ->> 'phone') || ',' || ((tst.desk('N1')).data -> 'osFieldKeys' ->> 'price') || ',' || ((tst.desk('N1')).data -> 'osFieldKeys' ->> 'status') || ',' || ((tst.desk('N1')).data -> 'osFieldKeys' ->> 'os'),
  'name,number,price,status,responsible');
select tst.expect('технарь правит свой новый стол', tst.jval('N1', format('select public.rows_can_edit_page(''WA'', %L)::text', (tst.desk('N1')).id)), 'true');
select tst.expect('копия прав стола есть', (select responsible_uid from public.rows_page_acl where page_id = (tst.desk('N1')).id), 'N1');
update public.core_docs set data = data || '{"photoURL":"x"}' where workspace_id = 'WA' and kind = 'member' and id = 'N1';
select tst.expect('правка участника второй стол не заводит', tst.desks('N1'), '1');
update public.core_docs set data = data || '{"extraRoles":["manager"]}' where workspace_id = 'WA' and kind = 'member' and id = 'AOS2';
select tst.expect('вторая роль «Технарь» — стол создан', tst.desks('AOS2'), '1');
select tst.expect('просто ОС — стола нет', tst.desks('AOS'), '0');
select tst.expect('зритель — стола нет', tst.desks('AV'), '0');
update public.core_docs set data = data || '{"role":"manager"}' where workspace_id = 'WA' and kind = 'member' and id = 'AV';
select tst.expect('смена роли на Технаря — стол создан', tst.desks('AV'), '1');
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WA', 'member', '', 'N2', '{"uid":"N2","role":"manager","status":"active","name":"Б","techNick":"искра"}');
select tst.expect('такое имя стола занято — «искра 2»', (tst.desk('N2')).data ->> 'name', 'искра 2');
-- Ушёл (стол в неактуальные) и вернулся.
update public.core_docs set data = data || '{"inactive":true,"inactiveAt":1}' where kind = 'page' and id = (tst.desk('N2')).id;
update public.core_docs set deleted = true where workspace_id = 'WA' and kind = 'member' and id = 'N2';
update public.core_docs set deleted = false where workspace_id = 'WA' and kind = 'member' and id = 'N2';
select tst.expect('вернулся — прежний стол снова в работе, без второго',
  tst.desks('N2') || ':' || coalesce((tst.desk('N2')).data ->> 'inactive', 'нет'), '1:нет');

select tst.expect('Тимлид заводит стол тому, у кого нет', tst.jval('ATL', $q$select desk_ensure('WA','OLD') ->> 'state'$q$), 'created');
select tst.expect('повтор — тот же стол', tst.jval('AO', $q$select desk_ensure('WA','OLD') ->> 'state'$q$), 'exists');
select tst.expect('ОС столы другим не заводит', tst.jval('AOS', $q$select desk_ensure('WA','N1')::text$q$), 'error:42501');
select tst.expect('посторонний — отказ', tst.jval('ZZ', $q$select desk_ensure('WA','N1')::text$q$), 'error:42501');
select tst.expect('не технарю стол не заводится', tst.jval('AO', $q$select desk_ensure('WA','AOS')::text$q$), 'error:P0002');

-- ---- 2. Заказ в стол сразу ----
select tst.run('AOS', $q$select order_write('WA','w1','create','{"client":"Аня","phone":"+7 700 000 00 00","price":45000,"persons":2,"minutes":3,"note":" Тёплые тона ","link":"https://ex.kz/1","osValue":"os1","deadline":1797000000000}'::jsonb)$q$);
select tst.expect('не выдан — не кладём', tst.jval('AOS', $q$select order_deliver('WA','w1') ->> 'state'$q$), 'not_assigned');
select tst.run('AOS', $q$select order_write('WA','w1','assign','{"uid":"N1","name":"Искра"}'::jsonb)$q$);
select tst.expect('чужой ОС — отказ', tst.jval('AOS2', $q$select order_deliver('WA','w1')::text$q$), 'error:42501');
select tst.expect('другой технарь — отказ', tst.jval('N2', $q$select order_deliver('WA','w1')::text$q$), 'error:42501');
insert into public.desk_loads (workspace_id, page_id, responsible_uid, month_key, sub_page_id, data)
  values ('WA', (tst.desk('N1')).id, 'N1', public.rows_period_now('WA'), tst.tab(), '{"total":1,"statusCounts":{"done":1}}');
select tst.expect('ОС-автор: заказ лёг в стол', tst.jval('AOS', $q$select order_deliver('WA','w1') ->> 'state'$q$), 'delivered');
create function tst.row(o text) returns public.desk_rows language sql as $$ select r from public.desk_rows r where workspace_id = 'WA' and order_id = o limit 1 $$;
select tst.expect('строка во вкладке периода его стола', (tst.row('w1')).page_id || '/' || (tst.row('w1')).tab_id, (tst.desk('N1')).id || '/' || tst.tab());
select tst.expect('ячейки: имя, номер, цена, ОС, статус «В работе»',
  (tst.row('w1')).cells ->> 'name' || '|' || ((tst.row('w1')).cells ->> 'number') || '|' || ((tst.row('w1')).cells ->> 'price') || '|' || ((tst.row('w1')).cells ->> 'responsible') || '|' || ((tst.row('w1')).cells ->> 'status'),
  'Аня|+7 700 000 00 00|45000|os1|wip');
select tst.expect('визитка целиком', (tst.row('w1')).extras::text,
  '{"link": "https://ex.kz/1", "note": "Тёплые тона", "minutes": 3, "persons": 2, "deadline": 1797000000000}');
select tst.expect('строка подсвечена', (tst.row('w1')).highlight::text, 'true');
select tst.expect('заказ «В столе» с адресом',
  (select status || ':' || (data ->> 'takenPageId' = (tst.desk('N1')).id)::text || ':' || (data ->> 'takenRowId' = (tst.row('w1')).id)::text from public.work_orders where id = 'w1' and workspace_id = 'WA'), 'taken:true:true');
select tst.expect('счётчик стола: +1 в работе', (select (data ->> 'total') || ':' || (data -> 'statusCounts' ->> 'wip') || ':' || (data ->> 'grandTotal') from public.desk_loads where workspace_id = 'WA' and responsible_uid = 'N1'), '2:1:45000');
select tst.expect('повтор — уже в столе', tst.jval('AO', $q$select order_deliver('WA','w1') ->> 'state'$q$), 'already');
select tst.expect('дубля строки нет', (select count(*)::text from public.desk_rows where workspace_id = 'WA' and order_id = 'w1'), '1');

-- Пустой слот занимается первым.
insert into public.desk_rows (workspace_id, page_id, tab_id, id, cells, sort_order, created_at, updated_at)
  values ('WA', (tst.desk('N1')).id, tst.tab(), 'slot', '{"name":""}', 0.5, 1000, 1000);
select tst.run('AO', $q$select order_write('WA','w2','create','{"client":"Боря"}'::jsonb)$q$);
select tst.run('AO', $q$select order_write('WA','w2','assign','{"uid":"N1","name":"Искра"}'::jsonb)$q$);
select tst.expect('Тимлид кладёт чужой заказ', tst.jval('ATL', $q$select order_deliver('WA','w2') ->> 'rowId'$q$), 'slot');
select tst.expect('время внесения — сейчас', ((tst.row('w2')).filled_at > 1000000)::text, 'true');

-- Перевыдать: строка уходит, заказ открыт, можно выдать другому.
select tst.run('AO', $q$select order_reissue('WA','w2')$q$);
select tst.expect('перевыдача убрала строку', (select count(*)::text from public.desk_rows where workspace_id = 'WA' and order_id = 'w2'), '0');
select tst.run('AO', $q$select order_write('WA','w2','assign','{"uid":"N2","name":"искра"}'::jsonb)$q$);

-- Стола нет вовсе (Owner удалил) — заводится на лету.
update public.core_docs set deleted = true where kind = 'page' and id = (tst.desk('N2')).id;
select tst.expect('стола нет — заведён и заказ в нём', tst.jval('AO', $q$select (r ->> 'state') || ':' || (r ->> 'deskCreated') from order_deliver('WA','w2') r$q$), 'delivered:true');

-- Технарь сам забирает прямо сейчас — не мешаем; сам себе — кладём.
select tst.run('AO', $q$select order_write('WA','w3','create','{"client":"Вика"}'::jsonb)$q$);
select tst.run('AO', $q$select order_write('WA','w3','assign','{"uid":"N1","name":"Искра"}'::jsonb)$q$);
select tst.run('N1', format($q$select order_take_slot('WA', %L, %L, 'w3')$q$, (tst.desk('N1')).id, tst.tab()));
select tst.expect('вкладка технаря пишет сейчас', tst.jval('AO', $q$select order_deliver('WA','w3') ->> 'state'$q$), 'picking');
select tst.expect('сам технарь кладёт', tst.jval('N1', $q$select order_deliver('WA','w3') ->> 'state'$q$), 'delivered');
select tst.expect('в бронь легли данные', (tst.row('w3')).cells ->> 'name', 'Вика');

-- Нет вкладки нового периода: заводится, столбцы — с открытой вкладки, автопилот не сбит.
update public.core_docs set id = 'month-2020-01', data = data || '{"id":"month-2020-01","monthKey":"2020-01","name":"Январь 2020"}' where kind = 'subpage' and parent_id = (tst.desk('AV')).id;
update public.core_docs set data = data || '{"defaultSubPageId":"month-2020-01","autoMonthKey":"2020-01","autoMonthSubPageId":"month-2020-01"}' where kind = 'page' and id = (tst.desk('AV')).id;
select tst.run('AO', $q$select order_write('WA','w4','create','{"client":"Гена"}'::jsonb)$q$);
select tst.run('AO', $q$select order_write('WA','w4','assign','{"uid":"AV","name":"Зритель"}'::jsonb)$q$);
select tst.expect('новый период — заказ в новой вкладке', tst.jval('AO', $q$select order_deliver('WA','w4') ->> 'tabId'$q$), tst.tab());
select tst.expect('вкладка заведена, месяц стола не тронут',
  (select count(*)::text from public.core_docs where kind = 'subpage' and parent_id = (tst.desk('AV')).id and id = tst.tab()) || ':' || ((tst.desk('AV')).data ->> 'autoMonthKey'), '1:2020-01');

-- Вкладка, названная руками.
delete from public.core_docs where kind = 'subpage' and parent_id = (tst.desk('AV')).id and id = tst.tab();
update public.core_docs set id = 'hand', data = (data - 'monthKey') || jsonb_build_object('name', upper(public.desk_period_label(left(public.rows_period_now('WA'), 7), null))) where kind = 'subpage' and parent_id = (tst.desk('AV')).id;
select tst.expect('узнаёт вкладку месяца по имени', public.desk_period_tab('WA', (tst.desk('AV')).id) ->> 'tab', 'hand');

-- Заказ со стола ОС и студия — не здесь.
select tst.run('AOS', $q$select order_write('WA','w5','create','{"client":"Д","osSource":{"pageId":"p","rowId":"r","tabId":null}}'::jsonb)$q$);
select tst.run('AOS', $q$select order_write('WA','w5','assign','{"uid":"N1","name":"Искра"}'::jsonb)$q$);
select tst.expect('заказ со стола ОС везёт ОС', tst.jval('AOS', $q$select order_deliver('WA','w5') ->> 'state'$q$), 'os');
update public.core_docs set data = data || '{"site":{"profile":"studio"}}' where kind = 'workspace' and id = 'WA';
select tst.run('AO', $q$select order_write('WA','w6','create','{"client":"Е"}'::jsonb)$q$);
select tst.run('AO', $q$select order_write('WA','w6','assign','{"uid":"N1","name":"Искра"}'::jsonb)$q$);
select tst.expect('студия — кладёт браузер', tst.jval('AO', $q$select order_deliver('WA','w6') ->> 'state'$q$), 'client');

-- Шаблон столбцов компании.
update public.core_docs set data = (data - 'site') || '{"site":{"deskTemplate":{"columns":[{"key":"who","label":"Клиент","type":"text","width":200},{"key":"x","label":"Тип","type":"custom","customFieldId":"nope"}]}}}' where kind = 'workspace' and id = 'WA';
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values ('WA', 'member', '', 'N3', '{"uid":"N3","role":"manager","status":"active","name":"Ю"}');
select tst.expect('стол по шаблону компании', (select string_agg(c ->> 'key' || ':' || (c ->> 'type'), ',' order by (c ->> 'order')::int) from jsonb_array_elements((tst.desk('N3')).data -> 'columns') c), 'who:text,x:text');

select tst.expect('подпись половины месяца', public.desk_period_label('2026-02-2', '{"splitDay":15}'), '16–28 февраля 2026');
select tst.expect('внутренние функции закрыты',
  (has_function_privilege('anon', 'public.tech_desk_ensure(text,text)', 'execute') or has_function_privilege('anon', 'public.desk_period_tab(text,text)', 'execute')
   or has_function_privilege('anon', 'public.desk_load_bump(text,text,text,text,text,numeric)', 'execute'))::text, 'false');

\ir ../migrations/20261065_auto_desks.sql
select tst.expect('повторный накат — столов не прибавилось', tst.desks('N1') || tst.desks('OLD'), '11');

select case when ok then '  OK  ' else 'FAIL  ' end || label || case when ok then '' else '  → ' || coalesce(got, 'null') end
from tst.results order by n;
select format('ПРОВЕРОК: %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where ok is not true)) from tst.results;
