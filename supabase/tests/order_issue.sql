-- Проверки 20261058_order_issue.sql: выдача заказа атомарно в базе.
-- Запускать ПОСЛЕ desk_rows_rls.sql (хелперы tst.*, участники workspace W:
-- O — Owner, TL — Тимлид, TLO — Тимлид + ОС, T1..T3 — технари, OS1/OS2 — ОС,
-- V — Viewer; стол P1 — T1 (правят ещё T3 и V), P2 — T2).
-- Настоящую параллельность одна сессия psql не даёт: гонку здесь проверяет
-- ПОСЛЕДОВАТЕЛЬНОСТЬ, которую дают замки (`for update` строки заказа,
-- advisory-замок вкладки), — второй вызов видит итог первого.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
truncate tst.results;
\ir ../migrations/20261010_orders.sql
\ir ../migrations/20261044_random_server.sql
\ir ../migrations/20261058_order_issue.sql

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

-- Текст и подсказка отказа: 'NV410|already_issued|Заказ уже выдан: Тимур'.
create or replace function tst.jerr(uid text, sql text) returns text language plpgsql as $$
declare v text; st text; h text; m text;
begin
  perform set_config('request.jwt.claims', tst.claims(uid), true);
  execute 'set local role anon';
  execute sql into v;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return 'ok:' || coalesce(v, 'null');
exception when others then
  get stacked diagnostics st = returned_sqlstate, h = pg_exception_hint, m = message_text;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return st || '|' || coalesce(h, '') || '|' || m;
end;
$$;

-- ---------------------------------------------------------------------
-- А. order_write('assign'): только из «Открыт».
-- ---------------------------------------------------------------------
select tst.run('OS1', $q$select order_write('W', 'i1', 'create', '{"client":"Аня"}'::jsonb)$q$);
select tst.expect('ОС выдаёт открытый', tst.jval('OS1', $q$select order_write('W', 'i1', 'assign', '{"uid":"T1","name":"Тимур"}'::jsonb) ->> 'status'$q$), 'assigned');
select tst.expect('повтор той же выдачи — без ошибки',
  tst.jval('OS1', $q$select order_write('W', 'i1', 'assign', '{"uid":"T1","name":"Тимур"}'::jsonb) ->> 'assignedUid'$q$), 'T1');
select tst.expect('повтор не пишет (rev прежний)',
  (select (rev = (select (tst.jval('TL', $q$select order_write('W', 'i1', 'assign', '{"uid":"T1","name":"Тимур"}'::jsonb) ->> 'rev'$q$))::bigint))::text
   from public.work_orders where id = 'i1'), 'true');
select tst.expect('вторая выдача другому — отказ «уже выдан» с именем',
  tst.jerr('TL', $q$select order_write('W', 'i1', 'assign', '{"uid":"T2","name":"Толя"}'::jsonb)::text$q$),
  'NV410|already_issued|Заказ уже выдан: Тимур');
select tst.expect('после отказа заказ у первого', (select status || '|' || assigned_uid from public.work_orders where id = 'i1'), 'assigned|T1');
select tst.expect('Owner тоже не перебивает без «Переназначить»',
  tst.jval('O', $q$select order_write('W', 'i1', 'assign', '{"uid":"T3"}'::jsonb)::text$q$), 'error:NV410');
select tst.expect('переназначить с устаревшим fromUid — отказ',
  tst.jval('TL', $q$select order_write('W', 'i1', 'assign', '{"uid":"T2","fromUid":"T3"}'::jsonb)::text$q$), 'error:NV410');
select tst.expect('«Переназначить» (fromUid = нынешний) — проходит',
  tst.jval('TL', $q$select order_write('W', 'i1', 'assign', '{"uid":"T2","name":"Толя","fromUid":"T1"}'::jsonb) ->> 'assignedUid'$q$), 'T2');
select tst.expect('второе «Переназначить» по старому снимку — отказ',
  tst.jval('OS1', $q$select order_write('W', 'i1', 'assign', '{"uid":"T3","fromUid":"T1"}'::jsonb)::text$q$), 'error:NV410');
select tst.run('T2', $q$select order_write('W', 'i1', 'take', '{"pageId":"P2","subPageId":null,"rowId":"row_i1"}'::jsonb)$q$);
select tst.expect('взятый в стол не выдаётся другому',
  tst.jerr('O', $q$select order_write('W', 'i1', 'assign', '{"uid":"T1","fromUid":"T2"}'::jsonb)::text$q$),
  'NV410|already_issued|Заказ уже выдан: Толя');
select tst.expect('взятый — повтор тому же без ошибки и без смены статуса',
  tst.jval('OS1', $q$select order_write('W', 'i1', 'assign', '{"uid":"T2"}'::jsonb) ->> 'status'$q$), 'taken');
select tst.run('OS1', $q$select order_write('W', 'i2', 'create', '{"client":"Боря"}'::jsonb)$q$);
select tst.run('OS1', $q$select order_write('W', 'i2', 'cancel', '{"cancelled":true}'::jsonb)$q$);
select tst.expect('отменённый не выдаётся',
  split_part(tst.jerr('OS1', $q$select order_write('W', 'i2', 'assign', '{"uid":"T1"}'::jsonb)::text$q$), '|', 2), 'cancelled');
select tst.run('OS1', $q$select order_write('W', 'i2', 'cancel', '{"cancelled":false}'::jsonb)$q$);
select tst.expect('технарь не выдаёт', tst.jval('T1', $q$select order_write('W', 'i2', 'assign', '{"uid":"T1"}'::jsonb)::text$q$), 'error:42501');
select tst.expect('чужой ОС не выдаёт', tst.jval('OS2', $q$select order_write('W', 'i2', 'assign', '{"uid":"T1"}'::jsonb)::text$q$), 'error:42501');
select tst.expect('Viewer не выдаёт', tst.jval('V', $q$select order_write('W', 'i2', 'assign', '{"uid":"T1"}'::jsonb)::text$q$), 'error:42501');
select tst.expect('Тимлид + ОС выдаёт чужой открытый', tst.jval('TLO', $q$select order_write('W', 'i2', 'assign', '{"uid":"T3","name":"Тима"}'::jsonb) ->> 'assignedUid'$q$), 'T3');
select tst.expect('отзыв по-прежнему работает', tst.jval('OS1', $q$select order_write('W', 'i2', 'unassign', '{}'::jsonb) ->> 'status'$q$), 'open');
select tst.expect('после отзыва выдаётся снова', tst.jval('OS1', $q$select order_write('W', 'i2', 'assign', '{"uid":"T1"}'::jsonb) ->> 'assignedUid'$q$), 'T1');

-- ---------------------------------------------------------------------
-- Б. random_draw: бросок под замком и выдача в той же транзакции.
-- ---------------------------------------------------------------------
select tst.run('O', $q$select random_settings_set('W', '{}'::jsonb)$q$);
select tst.run('OS1', $q$select order_write('W', 'd1', 'create', '{"client":"Вика"}'::jsonb)$q$);
create temp table draw1 as
  select tst.jval('OS1', $q$select random_draw('W', 'd1', 'Вика', '[{"uid":"T1","name":"Тимур","count":0},{"uid":"T2","name":"Толя","count":0}]', null, 'Анна')::text$q$)::jsonb as r;
select tst.expect('бросок вернул победителя из барабана', ((select r ->> 'winner' from draw1) in ('T1', 'T2'))::text, 'true');
select tst.expect('бросок сразу выдал заказ', coalesce((select r ->> 'assigned' from draw1), 'null'), 'true');
select tst.expect('в базе выдан победителю с его подписью',
  coalesce((select status || '|' || assigned_uid || '|' || (data ->> 'assignedName') || '|' || (data ->> 'assignedBy') from public.work_orders where id = 'd1'), 'null'),
  (select 'assigned|' || (r ->> 'winner') || '|' || case r ->> 'winner' when 'T1' then 'Тимур' else 'Толя' end || '|OS1' from draw1));
select tst.expect('ответ несёт заказ с rev', coalesce((select ((r -> 'order' ->> 'rev')::bigint > 0)::text from draw1), 'null'), 'true');
select tst.expect('спин записан', (select count(*)::text from public.random_spins where order_id = 'd1'), '1');
select tst.expect('второй бросок того же заказа — отказ «уже выдан»',
  split_part(tst.jerr('TL', $q$select random_draw('W', 'd1', 'Вика', '[{"uid":"T3","name":"Тима","count":0}]', null, 'TL')::text$q$), '|', 1), 'NV410');
select tst.expect('отказанный бросок не пишет спин', (select count(*)::text from public.random_spins where order_id = 'd1'), '1');
select tst.expect('выдача с клиента тому же победителю — безвредный повтор',
  tst.jval('OS1', format($q$select order_write('W', 'd1', 'assign', '{"uid":"%s"}'::jsonb) ->> 'assignedUid'$q$, (select r ->> 'winner' from draw1))),
  (select r ->> 'winner' from draw1));
select tst.expect('выдача с клиента другому по снимку «открыт» — отказ',
  tst.jval('OS1', format($q$select order_write('W', 'd1', 'assign', '{"uid":"%s"}'::jsonb)::text$q$, (select case r ->> 'winner' when 'T1' then 'T2' else 'T1' end from draw1))),
  'error:NV410');
select tst.run('OS1', $q$select order_write('W', 'd2', 'create', '{"client":"Гена"}'::jsonb)$q$);
select tst.expect('чужой ОС не крутит чужой заказ', tst.jval('OS2', $q$select random_draw('W', 'd2', 'Гена', '[{"uid":"T1","name":"a","count":0}]', null, 'x')::text$q$), 'error:42501');
select tst.expect('технарь не крутит', tst.jval('T1', $q$select random_draw('W', 'd2', 'Гена', '[{"uid":"T1","name":"a","count":0}]', null, 'x')::text$q$), 'error:42501');
select tst.expect('после отказов d2 открыт', (select status from public.work_orders where id = 'd2'), 'open');
select tst.expect('заказа нет в таблице (Firestore) — бросок по-старому',
  tst.jval('OS2', $q$select (random_draw('W', 'fs_only', 'Старый', '[{"uid":"T1","name":"a","count":0}]', null, 'x') ? 'assigned')::text$q$), 'false');
select tst.expect('бросок без заказа — по-старому',
  tst.jval('TL', $q$select random_draw('W', null, 'Просто', '[{"uid":"T2","name":"b","count":0}]', null, 'x') ->> 'winner'$q$), 'T2');
select tst.run('OS1', $q$select order_write('W', 'd3', 'create', '{"client":"Дина"}'::jsonb)$q$);
select tst.run('OS1', $q$select order_write('W', 'd3', 'delete', '{}'::jsonb)$q$);
select tst.expect('удалённый заказ — P0002', tst.jval('OS1', $q$select random_draw('W', 'd3', 'Дина', '[{"uid":"T1","name":"a","count":0}]', null, 'x')::text$q$), 'error:P0002');
select tst.expect('ядро броска закрыто API-ролям',
  (has_function_privilege('anon', 'public.random_draw_core(text,text,text,jsonb,numeric,text,text)', 'execute')
   or has_function_privilege('authenticated', 'public.random_draw_core(text,text,text,jsonb,numeric,text,text)', 'execute'))::text, 'false');

-- random_redraw — «Переназначить» через барабан.
select tst.run('OS1', $q$select order_write('W', 'd4', 'create', '{"client":"Ева"}'::jsonb)$q$);
select tst.run('OS1', $q$select order_write('W', 'd4', 'assign', '{"uid":"T1","name":"Тимур"}'::jsonb)$q$);
select tst.expect('redraw у открытого — отказ', tst.jval('OS1', $q$select random_redraw('W', 'd2', 'T1', 'Гена', '[{"uid":"T2","name":"b","count":0}]', null, 'x')::text$q$), 'error:NV410');
select tst.expect('redraw с чужим «было» — отказ', tst.jval('OS1', $q$select random_redraw('W', 'd4', 'T3', 'Ева', '[{"uid":"T2","name":"b","count":0}]', null, 'x')::text$q$), 'error:NV410');
select tst.expect('redraw с верным «было» — переназначен',
  tst.jval('OS1', $q$select random_redraw('W', 'd4', 'T1', 'Ева', '[{"uid":"T2","name":"Толя","count":0}]', null, 'x') ->> 'winner'$q$), 'T2');
select tst.expect('в базе d4 у T2', (select status || '|' || assigned_uid from public.work_orders where id = 'd4'), 'assigned|T2');
select tst.expect('клиент дописывает выдачу с fromUid T1 — повтор, не ошибка',
  tst.jval('OS1', $q$select order_write('W', 'd4', 'assign', '{"uid":"T2","fromUid":"T1"}'::jsonb) ->> 'assignedUid'$q$), 'T2');

-- ---------------------------------------------------------------------
-- В. order_take_slot: место в столе без гонки.
-- ---------------------------------------------------------------------
insert into public.desk_rows (workspace_id, page_id, tab_id, id, cells, extras, attachments, sort_order, created_at, updated_at) values
  ('W', 'P1', 'month-2026-12', 'b1', '{"client":"Занято"}', null, null, 0, 1000, 1000),
  ('W', 'P1', 'month-2026-12', 'b2', '{"client":"  ","price":null}', null, null, 1, 1000, 1000),
  ('W', 'P1', 'month-2026-12', 'bx', '{}', '{"note":"визитка"}', null, 1.5, 1000, 1000),
  ('W', 'P1', 'month-2026-12', 'ba', '{}', null, '[{"name":"f.png"}]', 1.6, 1000, 1000),
  ('W', 'P1', 'month-2026-12', 'b3', '{"client":""}', '{"note":"  ","persons":null}', '[]', 2, 1000, 1000);
select tst.run('OS1', $q$select order_write('W', 's1', 'create', '{"client":"Слот1"}'::jsonb)$q$);
select tst.run('OS1', $q$select order_write('W', 's1', 'assign', '{"uid":"T1","name":"Тимур"}'::jsonb)$q$);
select tst.run('OS1', $q$select order_write('W', 's2', 'create', '{"client":"Слот2"}'::jsonb)$q$);
select tst.run('OS1', $q$select order_write('W', 's2', 'assign', '{"uid":"T1","name":"Тимур"}'::jsonb)$q$);
select tst.run('OS1', $q$select order_write('W', 's3', 'create', '{"client":"Слот3"}'::jsonb)$q$);
select tst.run('OS1', $q$select order_write('W', 's3', 'assign', '{"uid":"T1","name":"Тимур"}'::jsonb)$q$);

select tst.expect('первый заезд — первый пустой слот',
  tst.jval('T1', $q$select order_take_slot('W', 'P1', 'month-2026-12', 's1') ->> 'rowId'$q$), 'b2');
select tst.expect('слот сразу помечен заказом', (select order_id from public.desk_rows where page_id = 'P1' and tab_id = 'month-2026-12' and id = 'b2'), 's1');
select tst.expect('повтор заезда — та же строка (mine)',
  tst.jval('T1', $q$select (order_take_slot('W', 'P1', 'month-2026-12', 's1') ->> 'rowId') || '|' || (order_take_slot('W', 'P1', 'month-2026-12', 's1') ->> 'state')$q$), 'b2|mine');
select tst.expect('сессия Owner за технаря — та же строка',
  tst.jval('O', $q$select order_take_slot('W', 'P1', 'month-2026-12', 's1') ->> 'rowId'$q$), 'b2');
select tst.expect('второй заказ — СЛЕДУЮЩИЙ пустой слот (визитка и файл — не пустые)',
  tst.jval('T1', $q$select order_take_slot('W', 'P1', 'month-2026-12', 's2') ->> 'rowId'$q$), 'b3');
select tst.expect('третий заказ — новая строка в конец',
  tst.jval('T1', $q$select (order_take_slot('W', 'P1', 'month-2026-12', 's3') - 'cells' - 'extras' - 'attachments' - 'filledAt')::text$q$),
  '{"rowId": "row_s3", "state": "new", "tabId": "month-2026-12"}');
select tst.expect('новая строка: order_id, подсветка, порядок max+1',
  (select order_id || '|' || highlight::text || '|' || sort_order::text from public.desk_rows where page_id = 'P1' and tab_id = 'month-2026-12' and id = 'row_s3'),
  's3|true|3');
select tst.expect('одна строка на заказ', (select count(*)::text from public.desk_rows where order_id in ('s1', 's2', 's3')), '3');
select tst.expect('строка заказа находится и с другой вкладки стола',
  tst.jval('T1', $q$select (order_take_slot('W', 'P1', 'month-2027-01', 's1') ->> 'tabId')$q$), 'month-2026-12');
select tst.expect('на чужой вкладке ничего не завелось', (select count(*)::text from public.desk_rows where tab_id = 'month-2027-01'), '0');
select tst.run('T1', $q$select order_write('W', 's1', 'take', '{"pageId":"P1","subPageId":"month-2026-12","rowId":"b2"}'::jsonb)$q$);
select tst.expect('после take повтор отдаёт ту же строку',
  tst.jval('T1', $q$select order_take_slot('W', 'P1', 'month-2026-12', 's1') ->> 'rowId'$q$), 'b2');

select tst.expect('чужой технарь в чужой стол — отказ', tst.jval('T2', $q$select order_take_slot('W', 'P1', 'month-2026-12', 's2')::text$q$), 'error:42501');
select tst.expect('ОС в стол технаря — отказ', tst.jval('OS1', $q$select order_take_slot('W', 'P1', 'month-2026-12', 's2')::text$q$), 'error:42501');
select tst.expect('Тимлид в стол технаря — отказ', tst.jval('TL', $q$select order_take_slot('W', 'P1', 'month-2026-12', 's2')::text$q$), 'error:42501');
select tst.run('OS1', $q$select order_write('W', 's4', 'create', '{"client":"Слот4"}'::jsonb)$q$);
select tst.expect('открытый (не выданный) заказ места не получает — NV411',
  tst.jval('T1', $q$select order_take_slot('W', 'P1', 'month-2026-12', 's4')::text$q$), 'error:NV411');
select tst.run('OS1', $q$select order_write('W', 's4', 'assign', '{"uid":"T2","name":"Толя"}'::jsonb)$q$);
select tst.expect('заказ выдан другому — T1 место не берёт',
  tst.jval('T1', $q$select order_take_slot('W', 'P1', 'month-2026-12', 's4')::text$q$), 'error:42501');
select tst.expect('заказ из Firestore (нет в таблице) — место даётся',
  tst.jval('T1', $q$select order_take_slot('W', 'P1', 'month-2026-12', 'fsorder1') ->> 'state'$q$), 'new');
select tst.expect('кривой id — отказ', tst.jval('T1', $q$select order_take_slot('W', 'P1', '', 'a b')::text$q$), 'error:22023');
select tst.expect('посторонний — отказ', tst.jval('X', $q$select order_take_slot('W', 'P1', '', 's2')::text$q$), 'error:42501');

-- «Переназначить», когда технарь уже забирает заказ — поздно.
select tst.run('OS1', $q$select order_write('W', 's5', 'create', '{"client":"Слот5"}'::jsonb)$q$);
select tst.run('OS1', $q$select order_write('W', 's5', 'assign', '{"uid":"T1","name":"Тимур"}'::jsonb)$q$);
select tst.run('T1', $q$select order_take_slot('W', 'P1', 'month-2026-12', 's5')$q$);
select tst.expect('переназначить после занятия слота — отказ picking',
  split_part(tst.jerr('TL', $q$select order_write('W', 's5', 'assign', '{"uid":"T2","fromUid":"T1"}'::jsonb)::text$q$), '|', 2), 'picking');
select tst.expect('redraw после занятия слота — отказ',
  tst.jval('OS1', $q$select random_redraw('W', 's5', 'T1', 'Слот5', '[{"uid":"T2","name":"b","count":0}]', null, 'x')::text$q$), 'error:NV410');

-- Строка-источник на СТОЛЕ ОС с order_id переназначению не мешает.
select tst.run('OS1', $q$select order_write('W', 's6', 'create', '{"client":"Слот6"}'::jsonb)$q$);
select tst.run('OS1', $q$select order_write('W', 's6', 'assign', '{"uid":"T1","name":"Тимур"}'::jsonb)$q$);
insert into public.desk_rows (workspace_id, page_id, tab_id, id, cells, sort_order, created_at, updated_at, order_id)
values ('W', 'osdesk_OS1', '', 'src6', '{"c":"Слот6"}'::jsonb, 1, 1, 1, 's6');
select tst.expect('строка стола ОС не блокирует «Переназначить»',
  tst.jval('TL', $q$select order_write('W', 's6', 'assign', '{"uid":"T2","name":"Толя","fromUid":"T1"}'::jsonb) ->> 'assignedUid'$q$), 'T2');
select tst.expect('…и строка-источник ОС не тронута', (select coalesce(order_id, 'null') from public.desk_rows where id = 'src6'), 's6');

-- Брошенная бронь (заезд оборвался > 2 мин назад) освобождается при переназначении.
select tst.run('OS1', $q$select order_write('W', 's7', 'create', '{"client":"Слот7"}'::jsonb)$q$);
select tst.run('OS1', $q$select order_write('W', 's7', 'assign', '{"uid":"T1","name":"Тимур"}'::jsonb)$q$);
select tst.run('T1', $q$select order_take_slot('W', 'P1', 'month-2026-12', 's7')$q$);
create temp table t7 as select page_id, tab_id, id from public.desk_rows where order_id = 's7';
update public.desk_rows set updated_at = updated_at - 300000 where order_id = 's7';
select tst.expect('просроченная бронь — «Переназначить» проходит',
  tst.jval('TL', $q$select order_write('W', 's7', 'assign', '{"uid":"T2","name":"Толя","fromUid":"T1"}'::jsonb) ->> 'assignedUid'$q$), 'T2');
select tst.expect('…и бронь снята со слота',
  (select coalesce(d.order_id, 'null') from public.desk_rows d join t7 using (page_id, tab_id, id)), 'null');

-- Отзыв снимает бронь сразу (даже свежую).
select tst.run('OS1', $q$select order_write('W', 's8', 'create', '{"client":"Слот8"}'::jsonb)$q$);
select tst.run('OS1', $q$select order_write('W', 's8', 'assign', '{"uid":"T1","name":"Тимур"}'::jsonb)$q$);
select tst.run('T1', $q$select order_take_slot('W', 'P1', 'month-2026-12', 's8')$q$);
select tst.expect('бронь есть', (select count(*)::text from public.desk_rows where order_id = 's8'), '1');
select tst.run('OS1', $q$select order_write('W', 's8', 'unassign', '{}'::jsonb)$q$);
select tst.expect('отзыв снял бронь пустого слота', (select count(*)::text from public.desk_rows where order_id = 's8'), '0');

-- Заполненную строку отзыв не трогает.
select tst.run('OS1', $q$select order_write('W', 's9', 'create', '{"client":"Слот9"}'::jsonb)$q$);
select tst.run('OS1', $q$select order_write('W', 's9', 'assign', '{"uid":"T1","name":"Тимур"}'::jsonb)$q$);
select tst.run('T1', $q$select order_take_slot('W', 'P1', 'month-2026-12', 's9')$q$);
update public.desk_rows set cells = '{"c":"Слот9"}'::jsonb where order_id = 's9';
select tst.run('OS1', $q$select order_write('W', 's9', 'cancel', '{}'::jsonb)$q$);
select tst.expect('заполненная строка остаётся с меткой заказа', (select count(*)::text from public.desk_rows where order_id = 's9'), '1');

-- Старая бронь заказа, который уже не ждёт стола, — свободный слот.
insert into public.desk_rows (workspace_id, page_id, tab_id, id, cells, sort_order, created_at, updated_at, order_id)
values ('W', 'P1', 'month-2026-12', 'ghost', '{}'::jsonb, -1000, 1, 1, 'ghost_order');
select tst.run('OS1', $q$select order_write('W', 's10', 'create', '{"client":"Слот10"}'::jsonb)$q$);
select tst.run('OS1', $q$select order_write('W', 's10', 'assign', '{"uid":"T1","name":"Тимур"}'::jsonb)$q$);
select tst.expect('брошенная бронь чужого заказа занимается как пустой слот',
  tst.jval('T1', $q$select order_take_slot('W', 'P1', 'month-2026-12', 's10') ->> 'rowId'$q$), 'ghost');
select tst.expect('…и теперь помечена новым заказом', (select order_id from public.desk_rows where id = 'ghost'), 's10');

-- ---------------------------------------------------------------------
-- Г. Повторный накат.
-- ---------------------------------------------------------------------
\ir ../migrations/20261058_order_issue.sql
select tst.expect('после повторного наката выдача та же', (select status || '|' || assigned_uid from public.work_orders where id = 's5'), 'assigned|T1');
select tst.expect('после повторного наката повтор выдачи — без ошибки',
  tst.jval('OS1', $q$select order_write('W', 's5', 'assign', '{"uid":"T1"}'::jsonb) ->> 'assignedUid'$q$), 'T1');
select tst.expect('после повторного наката слот тот же',
  tst.jval('T1', $q$select order_take_slot('W', 'P1', 'month-2026-12', 's5') ->> 'state'$q$), 'mine');
select tst.expect('random_draw одна (нет перегрузки — PostgREST не спотыкается)',
  (select count(*)::text from pg_proc where proname = 'random_draw' and pronamespace = 'public'::regnamespace), '1');
select tst.expect('версия схемы не опускалась', (public.nova_schema_version() >= '20261044')::text, 'true');

select case when ok then '  OK  ' else 'FAIL  ' end || label || case when ok then '' else '  → ' || got end
from tst.results order by n;
select format('ПРОВЕРОК (выдача): %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
