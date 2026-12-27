-- Проверки 20261079_fin_orders.sql: заказы «Фортуны», когда столы ведутся по
-- Google-таблице (periods.finFrom). Запускать ПОСЛЕ desk_rows_rls.sql на базе
-- со всеми миграциями. Часы базы не подменить, поэтому «ещё не начался» и «уже
-- идёт» задаёт finFrom: следующий месяц и текущий.
truncate tst.results;
-- Повторный накат: и сам файл повторяемый, и соседний набор мог вернуть прежние
-- order_write и order_deliver, накатив свои миграции заново.
\ir ../migrations/20261079_fin_orders.sql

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
-- Отказ целиком: 'NV415|sheet|Этот заказ уже на «Заказах»: Клиент А'.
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

-- Компания FO: столы и участники в Supabase.
insert into public.rows_workspaces (workspace_id, owner_id, live) values ('FO', 'FO_O', true);
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('FO', 'workspace', '', 'FO', '{"statusOptions":[{"value":"wip","label":"В работе"},{"value":"done","label":"Готово"}]}'),
  ('FO', 'meta', '', 'imported_page', '{}'), ('FO', 'meta', '', 'imported_member', '{}'),
  ('FO', 'member', '', 'FO_O', '{"uid":"FO_O","role":"owner","status":"active","name":"Владелец"}'),
  ('FO', 'member', '', 'FO_TL', '{"uid":"FO_TL","role":"teamlead","status":"active","name":"Тимлид"}'),
  ('FO', 'member', '', 'FO_OS', '{"uid":"FO_OS","role":"os","status":"active","name":"ОС один","osNickValue":"fo_os1"}'),
  ('FO', 'member', '', 'FO_OS2', '{"uid":"FO_OS2","role":"os","status":"active","name":"ОС два","osNickValue":"fo_os2"}'),
  ('FO', 'member', '', 'FO_V', '{"uid":"FO_V","role":"viewer","status":"active","name":"Зритель"}'),
  ('FO', 'member', '', 'FO_T1', '{"uid":"FO_T1","role":"manager","status":"active","name":"Т1","techNick":"Клён"}'),
  ('FO', 'member', '', 'FO_T2', '{"uid":"FO_T2","role":"manager","status":"active","name":"Т2","techNick":"Дуб"}'),
  ('FO', 'member', '', 'FO_T3', '{"uid":"FO_T3","role":"manager","status":"active","name":"Т3","techNick":"Ива"}');

create function tst.fo_from(k text, more jsonb default '{}') returns void language sql as $$
  update public.core_docs set data = data || jsonb_build_object('periods', jsonb_build_object('finFrom', k) || more)
  where workspace_id = 'FO' and kind = 'workspace' and id = 'FO' $$;
create function tst.fo_month(shift integer) returns text language sql as $$
  select to_char(to_date(left(public.rows_period_now('FO'), 7), 'YYYY-MM') + make_interval(months => shift), 'YYYY-MM') $$;
create function tst.fo_desk(u text) returns text language sql as $$
  select c.id from public.core_docs c where workspace_id = 'FO' and kind = 'page' and not deleted and data ->> 'responsibleUserId' = u order by id limit 1 $$;
create function tst.fo_tab() returns text language sql as $$ select 'month-' || public.rows_period_now('FO') $$;
-- Заказ сделки таблицы с ключом k.
create function tst.fo_new(who text, id text, k text, more jsonb default '{}') returns text language sql as $$
  select tst.jerr(who, format('select order_write(%L, %L, %L, %L::jsonb) ->> %L', 'FO', id, 'create',
    jsonb_build_object('client', 'Клиент ' || id, 'phone', '+7 700 000 00 00', 'price', 45000, 'osValue', 'fo_os1',
      'sheetSource', jsonb_build_object('tab', 'Лист', 'row', 12, 'key', k, 'contact', 'phone:7000000000', 'day', '2027-01-14', 'kind', 'order')) || more, 'id')) $$;
create function tst.fo_op(who text, id text, op text, args jsonb default '{}') returns text language sql as $$
  select tst.jerr(who, format('select order_write(%L, %L, %L, %L::jsonb) ->> %L', 'FO', id, op, args, 'status')) $$;
create function tst.fo_give(who text, id text, tech text) returns text language sql as $$
  select tst.fo_op(who, id, 'assign', jsonb_build_object('uid', tech, 'name', 'Имя ' || tech)) $$;
create function tst.fo_deliver(who text, id text) returns text language sql as $$
  select tst.jerr(who, format('select (r - %L)::text from order_deliver(%L, %L) r', 'order', 'FO', id)) $$;
create function tst.fo_d(i text) returns jsonb language sql as $$ select data from public.work_orders where workspace_id = 'FO' and id = i $$;
create function tst.fo_st(i text) returns text language sql as $$
  select status || '|' || (status = data ->> 'status')::text || '|' || coalesce(assigned_uid, '-') || '|' || coalesce(data ->> 'takenVia', '-')
    || '|' || coalesce(data ->> 'takenPageId', '-') || coalesce(data ->> 'takenSubPageId', '-') || coalesce(data ->> 'takenRowId', '-')
  from public.work_orders where workspace_id = 'FO' and id = i $$;
create function tst.fo_rows() returns text language sql as $$ select count(*)::text from public.desk_rows where workspace_id = 'FO' $$;
create function tst.fo_fin(desk text, nick text) returns text language sql as $$
  select 'ok:' || jsonb_build_object('fin', true, 'state', 'already', 'pageId', null, 'tabId', null, 'rowId', null, 'deskId', desk, 'deskName', nick)::text $$;

-- ---- 1. Финский период ещё не начался: всё по-старому, плюс sheetSource ----
select tst.fo_from(tst.fo_month(1));
select tst.expect('сделка таблицы — заказ создан', tst.fo_new('FO_OS', 'fa1', 'order|phone:1|2027-01-14|ос'), 'ok:fa1');
select tst.expect('sheetSource лежит в заказе как прислан', (tst.fo_d('fa1') -> 'sheetSource')::text,
  '{"day": "2027-01-14", "key": "order|phone:1|2027-01-14|ос", "row": 12, "tab": "Лист", "kind": "order", "contact": "phone:7000000000"}');
select tst.expect('та же сделка второй раз — отказ с именем клиента', tst.fo_new('FO_OS', 'fa2', 'order|phone:1|2027-01-14|ос'),
  'NV415|sheet|Этот заказ уже на «Заказах»: Клиент fa1');
select tst.expect('другой выдающий — тот же отказ', tst.fo_new('FO_TL', 'fa2', 'order|phone:1|2027-01-14|ос'),
  'NV415|sheet|Этот заказ уже на «Заказах»: Клиент fa1');
select tst.expect('отказ заказа не оставил', (select count(*)::text from public.work_orders where workspace_id = 'FO'), '1');
select tst.expect('повтор с тем же id — тот же заказ', tst.fo_new('FO_OS', 'fa1', 'order|phone:1|2027-01-14|ос'), 'ok:fa1');
select tst.expect('чужой id — отказ, как раньше', left(tst.fo_new('FO_OS2', 'fa1', 'order|phone:9||'), 6), '42501|');
select tst.expect('другая сделка того же клиента — можно', tst.fo_new('FO_OS', 'fa3', 'upsell|phone:1|2027-01-14|ос',
  '{"sheetSource":{"key":"upsell|phone:1|2027-01-14|ос","kind":"upsell","row":"12","day":"14.01.2027","tab":5}}'), 'ok:fa3');
select tst.expect('кривые поля — пусто, а не отказ', (tst.fo_d('fa3') -> 'sheetSource')::text,
  '{"day": null, "key": "upsell|phone:1|2027-01-14|ос", "row": null, "tab": "", "kind": "upsell", "contact": ""}');
select tst.fo_new('FO_OS', 'fa4', repeat('к', 500), jsonb_build_object('sheetSource', jsonb_build_object('key', repeat('к', 500), 'tab', repeat('л', 200), 'contact', repeat('т', 200))));
select tst.expect('длинные поля обрезаны',
  (select length(s ->> 'key') || '/' || length(s ->> 'tab') || '/' || length(s ->> 'contact') from (select tst.fo_d('fa4') -> 'sheetSource' as s) q), '400/100/120');
select tst.expect('без ключа поля нет', tst.fo_new('FO_OS', 'fa5', ' ') || tst.fo_new('FO_OS', 'fa6', '', '{"sheetSource":"x"}') || tst.fo_new('FO_OS', 'fa7', '', '{"sheetSource":null}')
  || (tst.fo_d('fa5') ? 'sheetSource')::text || (tst.fo_d('fa6') ? 'sheetSource')::text || (tst.fo_d('fa7') ? 'sheetSource')::text, 'ok:fa5ok:fa6ok:fa7falsefalsefalse');
select tst.expect('технарь сделку не выставит', left(tst.fo_new('FO_T1', 'fa8', 'k8'), 6), '42501|');

select tst.expect('выдан', tst.fo_give('FO_OS', 'fa1', 'FO_T1'), 'ok:assigned');
select tst.expect('выданный держит сделку', tst.fo_new('FO_OS', 'fa2', 'order|phone:1|2027-01-14|ос'), 'NV415|sheet|Этот заказ уже на «Заказах»: Клиент fa1');
select tst.expect('заказ лёг строкой в стол', tst.jval('FO_OS', $q$select order_deliver('FO','fa1') ->> 'state'$q$), 'delivered');
select tst.expect('с адресом и без метки «без строки»', tst.fo_st('fa1'), 'taken|true|FO_T1|-|' || tst.fo_desk('FO_T1') || tst.fo_tab() || 'row_fa1');
select tst.expect('повтор — «уже», с адресом и без fin', tst.jval('FO_OS', $q$select (r ->> 'state') || (r ->> 'rowId') || (r ? 'fin')::text from order_deliver('FO','fa1') r$q$), 'alreadyrow_fa1false');
select tst.expect('взятый держит сделку — отказ с именем технаря', tst.fo_new('FO_OS', 'fa2', 'order|phone:1|2027-01-14|ос'), 'NV415|sheet|Этот заказ уже выдан: Имя FO_T1');
select tst.fo_new('FO_OS', 'fos1', '', '{"osSource":{"pageId":"osdesk_FO_OS","tabId":null,"rowId":"src"}}');
select tst.fo_give('FO_OS', 'fos1', 'FO_T1');
select tst.expect('заказ со стола ОС пока везёт ОС', tst.jval('FO_OS', $q$select order_deliver('FO','fos1')::text$q$), '{"state": "os"}');
select tst.fo_new('FO_OS', 'fos2', '', '{"osSource":{"pageId":"osdesk_FO_OS","tabId":null,"rowId":"r2"}}');
select tst.fo_give('FO_OS', 'fos2', 'FO_T1');
select tst.expect('ОС довёз — адрес строки на месте', tst.fo_op('FO_OS', 'fos2', 'take', '{"pageId":"p","subPageId":"t","rowId":"r"}') || tst.fo_st('fos2'), 'ok:takentaken|true|FO_T1|-|ptr');
select tst.expect('перевыдать его — на столе ОС', left(tst.jerr('FO_OS', $q$select order_reissue('FO','fos2')::text$q$), 6), 'NV409|');
select tst.fo_new('FO_OS', 'fa9', 'k9');
select tst.fo_give('FO_OS', 'fa9', 'FO_T1');
select tst.expect('место в столе даётся', tst.jval('FO_T1', format($q$select order_take_slot('FO', %L, %L, 'fa9') ->> 'state'$q$, tst.fo_desk('FO_T1'), tst.fo_tab())), 'new');
select tst.expect('взятый строкой перевыдаётся', tst.jval('FO_OS', $q$select order_reissue('FO','fa1') ->> 'status'$q$), 'open');
select tst.expect('и строка уходит из стола', (select count(*)::text from public.desk_rows where workspace_id = 'FO' and order_id = 'fa1'), '0');

-- ---- 2. Финский период идёт: выдан → сразу взят, строк нет ----
create temp table fo_was as select tst.fo_rows() as n;
select tst.fo_from(tst.fo_month(0));
select tst.expect('выдан', tst.fo_give('FO_OS', 'fa1', 'FO_T1'), 'ok:assigned');
select tst.expect('чужой ОС и другой технарь — отказ', left(tst.fo_deliver('FO_OS2', 'fa1'), 6) || left(tst.fo_deliver('FO_T2', 'fa1'), 6), '42501|42501|');
select tst.expect('взят без строки: ответ', tst.fo_deliver('FO_OS', 'fa1'), tst.fo_fin(tst.fo_desk('FO_T1'), 'Клён'));
select tst.expect('взят без строки: заказ', tst.fo_st('fa1'), 'taken|true|FO_T1|fin|---');
select tst.expect('время «взят» стоит, сделка на месте', (tst.fo_d('fa1') ->> 'takenAt' = tst.fo_d('fa1') ->> 'updatedAt')::text || (tst.fo_d('fa1') -> 'sheetSource' ->> 'row'), 'true12');
create temp table fo_rev as select rev from public.work_orders where workspace_id = 'FO' and id = 'fa1';
select tst.expect('повтор автора, технаря и Тимлида — тот же ответ',
  (tst.fo_deliver('FO_OS', 'fa1') = tst.fo_fin(tst.fo_desk('FO_T1'), 'Клён') and tst.fo_deliver('FO_T1', 'fa1') = tst.fo_deliver('FO_TL', 'fa1'))::text, 'true');
select tst.expect('ответ несёт заказ', tst.jval('FO_T1', $q$select (r -> 'order' ->> 'takenVia') || (r -> 'order' ->> 'deleted') || ((r -> 'order' ->> 'rev')::bigint > 0)::text from order_deliver('FO','fa1') r$q$), 'finfalsetrue');
select tst.expect('повторы заказ не переписывают', ((select rev from fo_rev) = (select rev from public.work_orders where workspace_id = 'FO' and id = 'fa1'))::text, 'true');
select tst.expect('взятый без строки держит сделку', tst.fo_new('FO_TL', 'fa2', 'order|phone:1|2027-01-14|ос'), 'NV415|sheet|Этот заказ уже выдан: Имя FO_T1');
select tst.expect('не выдан — не взят', tst.jval('FO_OS', $q$select order_deliver('FO','fa3')::text$q$), '{"state": "not_assigned"}');
select tst.expect('заказ со стола ОС прошлого месяца — тоже взят', tst.fo_deliver('FO_OS', 'fos1') || tst.fo_st('fos1'),
  tst.fo_fin(tst.fo_desk('FO_T1'), 'Клён') || 'taken|true|FO_T1|fin|---');
-- Стола нет: заводится; завести нельзя — заказ всё равно взят.
update public.core_docs set deleted = true where workspace_id = 'FO' and kind = 'page' and id = tst.fo_desk('FO_T2');
select tst.fo_give('FO_OS', 'fa3', 'FO_T2');
select tst.expect('стола не было — ответ с новым', tst.fo_deliver('FO_OS', 'fa3'), tst.fo_fin(tst.fo_desk('FO_T2'), 'Дуб'));
select tst.fo_give('FO_OS', 'fa4', 'FO_V');
select tst.expect('стола быть не может — deskId пуст, заказ взят', tst.fo_deliver('FO_OS', 'fa4') || tst.fo_st('fa4'), tst.fo_fin(null, null) || 'taken|true|FO_V|fin|---');
update public.core_docs set deleted = true where workspace_id = 'FO' and kind = 'page' and id = tst.fo_desk('FO_T3');
create function tst.fo_boom() returns trigger language plpgsql as $$ begin raise exception 'сбой'; end $$;
create trigger fo_boom before insert on public.core_docs for each row when (new.kind = 'page' and new.data ->> 'responsibleUserId' = 'FO_T3') execute function tst.fo_boom();
select tst.fo_give('FO_OS', 'fa5', 'FO_T3');
select tst.expect('стол не завёлся из-за сбоя — заказ взят', tst.fo_deliver('FO_OS', 'fa5') || tst.fo_st('fa5'), tst.fo_fin(null, null) || 'taken|true|FO_T3|fin|---');
drop trigger fo_boom on public.core_docs;

-- ---- 3. Вкладки, открытые до обновления ----
select tst.expect('технарь шлёт адрес уже взятого — заказ как был', tst.fo_op('FO_T1', 'fa1', 'take', '{"pageId":"p","rowId":"r"}') || tst.fo_st('fa1'), 'ok:takentaken|true|FO_T1|fin|---');
select tst.expect('то же от ОС и перенос строки', tst.fo_op('FO_OS', 'fa1', 'take', '{"pageId":"p","rowId":"r"}') || tst.fo_op('FO_T1', 'fa1', 'retab', '{"subPageId":"t","rowId":"r"}') || tst.fo_st('fa1'),
  'ok:takenok:takentaken|true|FO_T1|fin|---');
select tst.expect('чужим по-прежнему отказ', left(tst.fo_op('FO_T2', 'fa1', 'take', '{"pageId":"p","rowId":"r"}'), 6) || left(tst.fo_op('FO_OS2', 'fa1', 'retab', '{"rowId":"r"}'), 6), '42501|42501|');
select tst.fo_give('FO_OS', 'fa6', 'FO_T1');
select tst.expect('места в столе нет — вкладка отступает', left(tst.jerr('FO_T1', format($q$select order_take_slot('FO', %L, %L, 'fa6')::text$q$, tst.fo_desk('FO_T1'), tst.fo_tab())), 19), 'NV411|not_assigned|');
select tst.expect('и для уже взятого', left(tst.jerr('FO_T1', format($q$select order_take_slot('FO', %L, %L, 'fa1')::text$q$, tst.fo_desk('FO_T1'), tst.fo_tab())), 19), 'NV411|not_assigned|');
select tst.expect('«забрал в стол» выданного — взят без строки', tst.fo_op('FO_T1', 'fa6', 'take', '{"pageId":"p","subPageId":"t","rowId":"r"}') || tst.fo_st('fa6'), 'ok:takentaken|true|FO_T1|fin|---');
select tst.expect('ОС отдал сам открытый заказ прошлого месяца — адрес остаётся', tst.fo_op('FO_OS', 'fa7', 'take', '{"pageId":"p","subPageId":"t","rowId":"r"}') || tst.fo_st('fa7'), 'ok:takentaken|true|-|-|ptr');
select tst.expect('ни одной новой строки', tst.fo_rows(), (select n from fo_was));

-- ---- 4. Выдать, перевыдать, отозвать, отменить ----
select tst.expect('повтор выдачи тому же — как есть', tst.fo_give('FO_OS', 'fa1', 'FO_T1') || tst.fo_st('fa1'), 'ok:takentaken|true|FO_T1|fin|---');
select tst.expect('другому — отказ с именем', tst.fo_give('FO_OS', 'fa1', 'FO_T2'), 'NV410|already_issued|Заказ уже выдан: Имя FO_T1');
select tst.expect('и «Переназначить» — тоже', tst.fo_op('FO_OS', 'fa1', 'assign', '{"uid":"FO_T2","fromUid":"FO_T1"}'), 'NV410|already_issued|Заказ уже выдан: Имя FO_T1');
select tst.expect('правка взятого — отказ, как у любого взятого', left(tst.jerr('FO_OS', $q$select order_edit('FO','fa1','{"note":"x"}')::text$q$), 6), '42501|');
select tst.expect('чужой ОС не перевыдаёт', left(tst.jerr('FO_OS2', $q$select order_reissue('FO','fa1')::text$q$), 6), '42501|');
select tst.expect('перевыдан — снова открыт', tst.jval('FO_OS', $q$select order_reissue('FO','fa1') ->> 'status'$q$) || tst.fo_st('fa1'), 'openopen|true|-|-|---');
select tst.expect('метка снята, сделка осталась, откликов нет', (tst.fo_d('fa1') ? 'takenVia')::text || (tst.fo_d('fa1') -> 'sheetSource' ->> 'key') || (tst.fo_d('fa1') ->> 'claims'), 'falseorder|phone:1|2027-01-14|ос{}');
select tst.expect('открытый правится, сделка та же', tst.jval('FO_OS', $q$select (r ->> 'phone') || (r -> 'sheetSource' ->> 'row') from order_edit('FO','fa1','{"phone":"+7 701"}') r$q$), '+7 70112');
select tst.expect('выдан другому — взят им', tst.fo_give('FO_OS', 'fa1', 'FO_T2') || tst.fo_deliver('FO_T2', 'fa1') || tst.fo_st('fa1'),
  'ok:assigned' || tst.fo_fin(tst.fo_desk('FO_T2'), 'Дуб') || 'taken|true|FO_T2|fin|---');
select tst.expect('заказ со стола ОС, взятый без строки, перевыдаётся', tst.jval('FO_OS', $q$select (r ->> 'status') || (r -> 'osSource' ->> 'rowId') from order_reissue('FO','fos1') r$q$) || tst.fo_st('fos1'), 'opensrcopen|true|-|-|---');
select tst.expect('а лежащий строкой у технаря — на столе ОС, как раньше', left(tst.jerr('FO_OS', $q$select order_reissue('FO','fos2')::text$q$), 6), 'NV409|');
select tst.expect('отозван — метка снята', tst.fo_op('FO_OS', 'fa6', 'unassign') || (tst.fo_d('fa6') ? 'takenVia')::text, 'ok:openfalse');
select tst.expect('отменён — метка снята', tst.fo_op('FO_OS', 'fa1', 'cancel') || (tst.fo_d('fa1') ? 'takenVia')::text, 'ok:cancelledfalse');
select tst.expect('отменённый сделку не держит', tst.fo_new('FO_TL', 'fb1', 'order|phone:1|2027-01-14|ос'), 'ok:fb1');
select tst.expect('вернуть отменённый — сделка уже у другого заказа', tst.fo_op('FO_OS', 'fa1', 'cancel', '{"cancelled":false}'), 'NV415|sheet|Этот заказ уже на «Заказах»: Клиент fb1');
select tst.expect('в обход, «отозвать» отменённый, — тоже отказ', left(tst.fo_op('FO_OS', 'fa1', 'unassign'), 12) || tst.fo_st('fa1'), 'NV415|sheet|cancelled|true|-|-|---');
select tst.expect('удалили второй — первый возвращается', tst.fo_op('FO_TL', 'fb1', 'delete') || tst.fo_op('FO_OS', 'fa1', 'cancel', '{"cancelled":false}'), 'ok:openok:open');
select tst.expect('удалённый сделку не держит', tst.fo_op('FO_OS', 'fa1', 'delete') || tst.fo_new('FO_OS', 'fb2', 'order|phone:1|2027-01-14|ос'), 'ok:openok:fb2');

-- ---- 5. Отклики, запросы отклика, удаление строки ----
select tst.expect('отклик на заказ из таблицы', tst.fo_op('FO_T1', 'fb2', 'claim', '{"name":"Клён"}') || (tst.fo_d('fb2') -> 'claims' ? 'FO_T1')::text, 'ok:opentrue');
select tst.expect('отклик за технаря', tst.jval('FO_TL', $q$select (order_claim_for('FO','fb2','{"uid":"FO_T2","on":true,"name":"Дуб"}') -> 'claims' ? 'FO_T2')::text$q$), 'true');
select tst.expect('запрос отклика и согласие', tst.jval('FO_TL', format($q$select (order_claim_request_decide('FO', %L, true) -> 'order' -> 'claims' ? 'FO_T3')::text$q$,
  tst.jval('FO_T3', $q$select order_claim_request('FO','fb2','{"name":"Ива"}') ->> 'id'$q$))), 'true');
select tst.expect('запрос на взятый без строки — «уже выдан»', left(tst.jerr('FO_T2', $q$select order_claim_request('FO','fa3','{}')::text$q$), 6), 'NV410|');
select tst.expect('убрать строку, которой нет, — ничего', tst.jval('FO_OS', $q$select rows_drop_order_row('FO','','','','fa3')::text$q$), 'false');

-- ---- 6. «Рандом»: тайные запреты узнают ОС заказа из таблицы, где osSource нет ----
insert into public.people (workspace_id, id, nick, nick_lower, roles, uid, aliases)
  values ('FO', 'fo_p1', 'ОС один', 'ос один', '{os}', 'FO_OS', '{fo_old}') on conflict do nothing;
select tst.run('FO_O', $q$select random_blocks_set('FO', '{"FO_OS":["FO_T1","FO_T2"]}')$q$);
create function tst.fo_draw(author text, os text) returns text language sql as $$
  select string_agg(distinct w, ',' order by w) from (
    select tst.fo_new(author, 'd_' || md5(author || os) || g, 'draw|' || author || os || g, jsonb_build_object('osValue', os)) as made,
      tst.jval('FO_O', format($q$select random_draw('FO', %L, 'x', '[{"uid":"FO_T1","name":"Клён"},{"uid":"FO_T2","name":"Дуб"},{"uid":"FO_T3","name":"Ива"}]', null, 'x') ->> 'winner'$q$, 'd_' || md5(author || os) || g)) as w
    from generate_series(1, 40) g offset 0) q $$;
select tst.expect('выставила сама ОС: запрет действует', tst.fo_draw('FO_OS', 'fo_os1'), 'FO_T3');
select tst.expect('сама, поле «ОС» пустое', tst.fo_draw('FO_OS', ''), 'FO_T3');
select tst.expect('выставил Тимлид за ОС', tst.fo_draw('FO_TL', 'fo_os1'), 'FO_T3');
select tst.expect('Владелец за ОС, прежний ник', tst.fo_draw('FO_O', 'fo_old'), 'FO_T3');
select tst.expect('другой ОС за неё', tst.fo_draw('FO_OS2', 'fo_os1'), 'FO_T3');
create function tst.fo_draw_key(author text, os_name text) returns text language sql as $$
  select string_agg(distinct w, ',' order by w) from (
    select tst.fo_new(author, 'k_' || md5(author || os_name) || g, 'order|phone:' || g || '|2027-01-14|' || os_name, '{"osValue":""}') as made,
      tst.jval('FO_O', format($q$select random_draw('FO', %L, 'x', '[{"uid":"FO_T1","name":"Клён"},{"uid":"FO_T2","name":"Дуб"},{"uid":"FO_T3","name":"Ива"}]', null, 'x') ->> 'winner'$q$, 'k_' || md5(author || os_name) || g)) as w
    from generate_series(1, 40) g offset 0) q $$;
select tst.expect('Тимлид за ОС без варианта ника: узнаём по имени в таблице', tst.fo_draw_key('FO_TL', 'ос один'), 'FO_T3');
select tst.expect('имя в таблице ничьё — выпадают все', tst.fo_draw_key('FO_TL', 'кто-то'), 'FO_T1,FO_T2,FO_T3');
select tst.expect('заказ другого ОС — выпадают все', tst.fo_draw('FO_OS2', 'fo_os2'), 'FO_T1,FO_T2,FO_T3');
select tst.fo_new('FO_OS', 'fr1', 'k-fr1');
select tst.expect('выпал — выдан, доставка — взят без строки',
  tst.jval('FO_OS', $q$select (r ->> 'winner') || (r -> 'order' ->> 'status') from random_draw('FO', 'fr1', 'x', '[{"uid":"FO_T3","name":"Ива"}]', null, 'x') r$q$)
    || (tst.fo_deliver('FO_OS', 'fr1') like '%"fin": true%')::text || tst.fo_st('fr1'), 'FO_T3assignedtruetaken|true|FO_T3|fin|---');
select tst.expect('второй бросок взятого — отказ', left(tst.jerr('FO_OS', $q$select random_draw('FO', 'fr1', 'x', '[{"uid":"FO_T2"}]', null, 'x')::text$q$), 21), 'NV410|already_issued|');

-- ---- 7. Очередь «300к+»: счёт по id заказа, без строки стола ----
select tst.run('FO_O', $q$select big_queue_set_lists('FO', '{FO_T3,FO_T1}', '{}')$q$);
select tst.expect('получил — ушёл из очереди, +1', tst.jval('FO_OS', $q$select (r ->> 'queue') || (r ->> 'pool') || (r ->> 'counts') from big_queue_took('FO', 'FO_T3', 'order:fr1') r$q$), '["FO_T1"]["FO_T3"]{"FO_T3": 1}');
select tst.expect('повтор не считается дважды', tst.jval('FO_OS', $q$select big_queue_took('FO', 'FO_T3', 'order:fr1') ->> 'counts'$q$), '{"FO_T3": 1}');
select tst.jval('FO_OS', $q$select order_reissue('FO','fr1')::text$q$);
select tst.expect('перевыдан другому — счёт перешёл', tst.jval('FO_OS', $q$select big_queue_took('FO', 'FO_T1', 'order:fr1') ->> 'counts'$q$), '{"FO_T1": 1}');
select tst.expect('весь набор не завёл в столах ни строки', tst.fo_rows(), (select n from fo_was));

-- ---- 8. Половины месяца, выключатель, студия ----
select tst.fo_from(tst.fo_month(0), jsonb_build_object('splitDay', 15, 'from', tst.fo_month(-1)));
select tst.fo_new('FO_OS', 'fh1', 'k-fh1');
select tst.fo_give('FO_OS', 'fh1', 'FO_T1');
select tst.expect('половины месяца — то же', length(public.rows_period_now('FO'))::text || (tst.fo_deliver('FO_OS', 'fh1') like '%"fin": true%')::text, '9true');
select tst.fo_from('');
select tst.expect('выключили: взятый без строки отвечает так же', (tst.fo_deliver('FO_OS', 'fh1') like '%"fin": true%')::text, 'true');
select tst.expect('и перевыдаётся', tst.jval('FO_OS', $q$select order_reissue('FO','fh1') ->> 'status'$q$), 'open');
select tst.fo_give('FO_OS', 'fh1', 'FO_T1');
select tst.expect('а новый выданный снова ложится строкой', tst.jval('FO_OS', $q$select (r ->> 'state') || (r ->> 'rowId') from order_deliver('FO','fh1') r$q$) || coalesce(tst.fo_d('fh1') ->> 'takenVia', '-'), 'deliveredrow_fh1-');
select tst.fo_from(tst.fo_month(0));
update public.core_docs set data = data || '{"site":{"profile":"studio"}}' where workspace_id = 'FO' and kind = 'workspace' and id = 'FO';
select tst.fo_new('FO_O', 'fs1', 'k-fs1');
select tst.fo_give('FO_O', 'fs1', 'FO_T1');
select tst.expect('студия — кладёт браузер, как раньше', tst.jval('FO_O', $q$select order_deliver('FO','fs1')::text$q$), '{"state": "client"}');
update public.core_docs set data = data - 'site' where workspace_id = 'FO' and kind = 'workspace' and id = 'FO';

-- ---- 8а. Строка легла в «Своей», а отметка «взят» пришла уже в новом месяце ----
select tst.fo_from(tst.fo_month(1));
select tst.fo_new('FO_OS', 'fl1', 'order|phone:77|2027-01-14|ос');
select tst.fo_give('FO_OS', 'fl1', 'FO_T1');
insert into public.desk_rows (workspace_id, page_id, tab_id, id, cells, order_id, created_at, updated_at)
values ('FO', tst.fo_desk('FO_T1'), 'month-x', 'late1', '{"c1":"Клиент"}', 'fl1', 1, 1) on conflict do nothing;
select tst.fo_from(tst.fo_month(0));
select tst.fo_deliver('FO_T1', 'fl1');
select tst.expect('отметка опоздала: взят, адрес легшей строки запомнен', tst.fo_st('fl1'), 'taken|true|FO_T1|fin|' || tst.fo_desk('FO_T1') || 'month-xlate1');
select tst.expect('перевыдаётся', tst.jval('FO_OS', $q$select order_reissue('FO','fl1') ->> 'status'$q$), 'open');
select tst.expect('…и строка у прежнего технаря убрана', (select count(*)::text from public.desk_rows where workspace_id = 'FO' and id = 'late1'), '0');

-- ---- 9. Права ----
select tst.expect('проверка сделки закрыта снаружи', has_function_privilege('anon', 'public.order_sheet_guard(text,text,text)', 'execute')::text, 'false');
select tst.expect('функции заказа открыты вкладкам',
  (has_function_privilege('anon', 'public.order_write(text,text,text,jsonb)', 'execute') and has_function_privilege('anon', 'public.order_deliver(text,text)', 'execute')
   and has_function_privilege('anon', 'public.order_reissue(text,text)', 'execute') and has_function_privilege('anon', 'public.order_take_slot(text,text,text,text)', 'execute'))::text, 'true');

select case when ok then '  OK  ' else 'FAIL  ' end || label || case when ok then '' else '  → ' || coalesce(got, 'null') end
from tst.results order by n;
select format('ПРОВЕРОК: %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where ok is not true)) from tst.results;
