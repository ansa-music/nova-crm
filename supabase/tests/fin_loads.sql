-- Проверки 20261080_fin_loads.sql: счётчики столов и сводка ОС по копии
-- Google-таблицы. Запускать ПОСЛЕ desk_rows_rls.sql (хелперы tst.*) на базе со
-- всеми миграциями. Часы базы не подменить: finFrom — текущий месяц, листы
-- называются от него. Имена и номера вымышленные.
-- Полное совпадение с «Финстолом» (buildFinDesk) сверяется отдельно, прогоном
-- случайных листов через обе стороны; здесь — смысл чисел, триггеры и права.
truncate tst.results;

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
  return 'error:' || sqlstate;
end;
$$;
-- Конец транзакции для отложенных триггеров.
create or replace function tst.fl_commit() returns void language plpgsql as $$
begin
  set constraints all immediate;
  set constraints all deferred;
end;
$$;
-- Месяц периода со сдвигом: ключ, название, дата «05.12.2026», дата без года.
create or replace function tst.fl_key(k int) returns text language sql as $$
  select to_char(date_trunc('month', now() at time zone 'Asia/Almaty') + make_interval(months => k), 'YYYY-MM') $$;
create or replace function tst.fl_word(k int) returns text language sql as $$
  select (array['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'])[right(tst.fl_key(k), 2)::int] $$;
create or replace function tst.fl_d(k int, d int, y boolean default true) returns text language sql as $$
  select lpad(d::text, 2, '0') || '.' || right(tst.fl_key(k), 2) || case when y then '.' || left(tst.fl_key(k), 4) else '' end $$;
create or replace function tst.fl_ms(k int, d int) returns text language sql as $$
  select (extract(epoch from least((tst.fl_key(k) || '-' || lpad(d::text, 2, '0'))::date, (now() at time zone 'Asia/Almaty')::date)::timestamp)::bigint * 1000)::text $$;
create or replace function tst.fl_from(k text, more jsonb default '{}') returns void language sql as $$
  update public.core_docs set data = data || jsonb_build_object('periods', jsonb_build_object('finFrom', k) || more)
  where workspace_id = 'WFL' and kind = 'workspace' and id = 'WFL' $$;
create or replace function tst.fl(page text, f text) returns text language sql as $$
  select l.data ->> f from public.desk_loads l where l.workspace_id = 'WFL' and l.page_id = page $$;
create or replace function tst.fl_row(page text) returns text language sql as $$
  select concat_ws(' ', l.month_key, l.sub_page_id, l.responsible_uid, l.data ->> 'src') from public.desk_loads l where l.workspace_id = 'WFL' and l.page_id = page $$;

-- ---- Компания: столы и люди ----
insert into public.rows_workspaces (workspace_id, owner_id, live) values ('WFL', 'FL_O', true);
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WFL', 'workspace', '', 'WFL', '{"ownerId":"FL_O","responsibleOptions":[{"value":"ov1","label":"Веста"},{"value":"ov2","label":"Ирис"},{"value":"ov9","label":"Старый Ос"}],"techNickOptions":[{"value":"tv1","label":"Сокол"},{"value":"tv2","label":"Искра"},{"value":"tv3","label":"Луна"},{"value":"tv5","label":"Орёл"},{"value":"tv6","label":"Север"}]}'),
  ('WFL', 'member', '', 'FL_O', '{"uid":"FL_O","role":"owner","status":"active","name":"Владелец","techNick":"Орёл","techNickValue":"tv5"}'),
  ('WFL', 'member', '', 'FL_TL', '{"uid":"FL_TL","role":"teamlead","status":"active","name":"Тимлид"}'),
  ('WFL', 'member', '', 'FL_T1', '{"uid":"FL_T1","role":"manager","status":"active","name":"Т1","techNick":"Сокол","techNickValue":"tv1"}'),
  ('WFL', 'member', '', 'FL_T2', '{"uid":"FL_T2","role":"manager","status":"active","name":"Т2","techNick":"Искра","techNickValue":"tv2"}'),
  ('WFL', 'member', '', 'FL_T3', '{"uid":"FL_T3","role":"manager","status":"active","name":"Т3","techNick":"Луна","techNickValue":"tv3"}'),
  ('WFL', 'member', '', 'FL_T4', '{"uid":"FL_T4","role":"manager","status":"active","name":"Т4"}'),
  ('WFL', 'member', '', 'FL_S1', '{"uid":"FL_S1","role":"os","status":"active","name":"Настоящее имя","osNick":"Веста","osNickValue":"ov1"}'),
  ('WFL', 'member', '', 'FL_S2', '{"uid":"FL_S2","role":"os","extraRoles":["manager"],"status":"active","name":"С2","osNick":"Ирис","osNickValue":"ov2","techNick":"Север","techNickValue":"tv6"}'),
  ('WFL', 'member', '', 'FL_V', '{"uid":"FL_V","role":"viewer","status":"active","name":"Зритель"}'),
  ('WFL', 'page', '', 'fl_t1', '{"name":"Сокол","responsibleUserId":"FL_T1","createdBy":"FL_T1","allowedUsers":["FL_T1"],"order":2}'),
  ('WFL', 'page', '', 'fl_t1_x', '{"name":"Архив","responsibleUserId":"FL_T1","createdBy":"FL_T1","allowedUsers":["FL_T1"],"order":1,"inactive":true}'),
  ('WFL', 'page', '', 'fl_t2', '{"name":"Искра","responsibleUserId":"FL_T2","createdBy":"FL_T2","allowedUsers":["FL_T2"]}'),
  ('WFL', 'page', '', 'fl_t3', '{"name":"Луна","responsibleUserId":"FL_T3","createdBy":"FL_T3","allowedUsers":["FL_T3"]}'),
  ('WFL', 'page', '', 'fl_t4', '{"name":"Т4","responsibleUserId":"FL_T4","createdBy":"FL_T4","allowedUsers":["FL_T4"]}'),
  -- Два живых стола сразу бывают только у Owner (20261068).
  ('WFL', 'page', '', 'fl_o', '{"name":"Владелец","responsibleUserId":"FL_O","createdBy":"FL_O","allowedUsers":["FL_O"],"order":1}'),
  ('WFL', 'page', '', 'fl_o_b', '{"name":"Второй","responsibleUserId":"FL_O","createdBy":"FL_O","allowedUsers":["FL_O"],"order":5}'),
  ('WFL', 'page', '', 'fl_s2', '{"name":"Север","responsibleUserId":"FL_S2","createdBy":"FL_S2","allowedUsers":["FL_S2"]}'),
  ('WFL', 'page', '', 'osdesk_FL_S2', '{"name":"Стол ОС","osDesk":true,"responsibleUserId":"FL_S2","createdBy":"FL_S2","allowedUsers":["FL_S2"],"order":-1}'),
  ('WFL', 'page', '', 'fl_tl', '{"name":"Тимлид","responsibleUserId":"FL_TL","createdBy":"FL_TL","allowedUsers":["FL_TL"]}'),
  ('WFL', 'meta', '', 'imported_page', '{}'), ('WFL', 'meta', '', 'imported_member', '{}');
select tst.expect('этапы: слова таблицы',
  (select string_agg(public.fin_stage(s), ',' order by i) from unnest(array['Сценарий утверждён', 'В РАБОТЕ', ' ждём  оплату ', 'Успешно завершено', 'Не завершено', 'Клиент пропал', '—', null, 'Завершение']) with ordinality x(s, i)),
  'prep,work,wait,done,other,lost,none,none,other');

-- ---- Таблица ----
create temp table fl_p (k text primary key, v jsonb);
grant all on fl_p to anon;
create or replace function tst.fl_tab(name text, rows jsonb, more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('name', name, 'gid', 1, 'fr', 1, 'fc', 0, 'hdr', 1, 'st', '{}'::jsonb, 'key', '[0]'::jsonb,
    'cols', (select jsonb_agg('{"k":"t"}'::jsonb) from jsonb_array_elements(rows -> 0)), 'rows', rows) || more $$;
insert into fl_p select 'past', tst.fl_tab(tst.fl_word(-1) || ' оформление', jsonb_build_array(
  '["Имя","Номер телефона","Дата","Грязная касса","Чистая касса","Статус","Менеджер ОС","Технарь"]'::jsonb,
  -- К1 переехал на «Остатки» нового месяца: там уже «ждём оплату».
  jsonb_build_array('Клиент 1', '87010000001', tst.fl_d(-1, 5), '50 000', '25000', 'В работе', 'Веста', 'Сокол'),
  jsonb_build_array('Клиент 2', '+7 701 000 00 02', tst.fl_d(-1, 6), '40000', '40000', 'Успешно', 'Веста', 'Сокол')));
insert into fl_p select 'rest', tst.fl_tab('Остатки заказов до ' || tst.fl_word(0), jsonb_build_array(
  '["Column 1","Номер","Дата заказа","Грязная касса","Чистая касса","Статус","МОС","тех"]'::jsonb,
  jsonb_build_array('Клиент 1', '77010000001', tst.fl_d(-1, 5, false), '50000', '25000', 'Ждём оплату', 'веста', 'Сокол'),
  jsonb_build_array('Клиент 3', '77010000003', tst.fl_d(-1, 7), '30000', '', 'В работе', 'Ирис', 'Искра'),
  jsonb_build_array('Клиент 9', '77010000009', tst.fl_d(-1, 8), '30000', '', 'На правках', 'Ирис', 'Орёл')));
insert into fl_p select 'new', tst.fl_tab(tst.fl_word(0) || ' ОФОРМЛЕНИЕ', jsonb_build_array(
  '["Имя клиента","Номер клиента","Дата","Дата","Грязная касса","Чистая касса","Статус заказа","ОС","Техник"]'::jsonb,
  jsonb_build_array('Клиент 4', '77010000004', 'x', tst.fl_d(0, 1), '20000', '20000', 'В работе', 'Веста', 'Сокол'),
  jsonb_build_array('Клиент 5', '77010000005', 'x', tst.fl_d(0, 1), '30000 ₸', '-', 'Сценарий утверждён', 'Ирис', 'Сокол, Искра'),
  jsonb_build_array('Клиент 6', '77010000006', 'x', tst.fl_d(0, 20), '10000', '', 'Отказ', 'Веста', 'искра '),
  -- Вторая оплата того же заказа — не второй заказ.
  jsonb_build_array('Клиент 4', '87010000004', 'x', tst.fl_d(0, 1), '5000,5', '', 'В работе', 'Веста', 'Сокол'),
  jsonb_build_array('Клиент 7', '', 'x', '', 'уточнить', '', '', 'Старый ос', 'Сокол'),
  jsonb_build_array('Клиент 8', '77010000008', 'x', tst.fl_d(0, 2), '7000', '', 'В работе', 'Чужой', 'Безымянный'),
  -- Пустая заготовка с именем технаря — не заказ.
  '["","","x","-","-","","","Веста","Сокол"]'::jsonb), '{"hc":[2]}');
insert into fl_p select 'up', tst.fl_tab('Апсейлы ОС ' || tst.fl_word(0), jsonb_build_array(
  '["Имя","Телефон","Дата апсейла","Дата оформления","Сумма апсейла","Вошедшая сумма апсейла","Статус","ОС","Технарь"]'::jsonb,
  jsonb_build_array('Клиент 4', '77010000004', tst.fl_d(0, 2), tst.fl_d(0, 1), '15000', '15000', 'Готово', 'Веста', 'Сокол')));
grant select on fl_p to anon;
create or replace function tst.fl_push(variadic keys text[]) returns text language sql as $$
  select tst.val('__anon_key__', format($q$select os_sheet_push('WFL', repeat('c', 64), 'SheetFICTION', jsonb_build_object('v', 1, 'id', 'SheetFICTION', 'title', 'Данные',
    'tabs', (select jsonb_agg(p.v order by array_position(%1$L::text[], p.k)) from fl_p p where p.k = any (%1$L::text[])))) ->> 'changed'$q$, keys)) $$;
insert into public.os_sheet (workspace_id, token, source) values ('WFL', repeat('c', 64), 'SheetFICTION');

-- ---------------------------------------------------------------------
-- 1. Не финский период: всё как раньше.
-- ---------------------------------------------------------------------
create or replace function tst.fl_put(page text, resp text, month text, data jsonb, who text default 'FL_O') returns text language sql as $$
  select tst.try(who, format('insert into public.desk_loads (workspace_id, page_id, responsible_uid, month_key, sub_page_id, data) values (''WFL'', %L, %L, %L, %L, %L)
    on conflict (workspace_id, page_id) do update set responsible_uid = excluded.responsible_uid, month_key = excluded.month_key, sub_page_id = excluded.sub_page_id, data = excluded.data',
    page, resp, month, 'month-' || month, data)) $$;
select tst.expect('присылка до finFrom принята', tst.fl_push('past', 'rest', 'new', 'up'), 'true');
select tst.fl_commit();
select tst.expect('без finFrom счётчиков по таблице нет', (select count(*)::text from public.desk_loads where workspace_id = 'WFL'), '0');
select tst.expect('без finFrom «пересчитай» ничего не делает', tst.val('FL_T1', $q$select fin_loads_touch('WFL')$q$), 'false');
select tst.expect('без finFrom браузер публикует текущий месяц', tst.fl_put('fl_t1', 'FL_T1', tst.fl_key(0), '{"total":3}', 'FL_T1'), 'ok:1');
select tst.expect('без finFrom сводки ОС нет', tst.val('FL_S1', format('select fin_os_stats(''WFL'', %L)::text', tst.fl_key(0))), '{"ready": false}');
-- Прошлый месяц — обычные счётчики, у второго стола Owner тоже.
insert into public.desk_loads (workspace_id, page_id, responsible_uid, month_key, sub_page_id, data)
select 'WFL', p, u, tst.fl_key(-1), 'month-' || tst.fl_key(-1), jsonb_build_object('total', n, 'statusCounts', '{"wip":2}'::jsonb)
from (values ('fl_t1', 'FL_T1', 9), ('fl_o_b', 'FL_O', 4)) x(p, u, n)
on conflict (workspace_id, page_id) do nothing;

-- ---------------------------------------------------------------------
-- 2. Пересчёт после присылки.
-- ---------------------------------------------------------------------
select tst.fl_from(tst.fl_key(0));
delete from public.os_sheet_rows where workspace_id = 'WFL';
update public.os_sheet set meta = null, meta_hash = null where workspace_id = 'WFL';
select public.fin_loads_refresh('WFL');
select tst.expect('листов нет — нулей «все свободны» не пишем', (select count(*)::text from public.desk_loads where workspace_id = 'WFL' and month_key = tst.fl_key(0)), '0');
select tst.fl_push('past', 'rest', 'new', 'up');
select tst.expect('до конца транзакции не считаем', coalesce(tst.fl('fl_t2', 'total'), 'пусто'), 'пусто');
select tst.fl_commit();
select tst.expect('строка счётчиков: период, служебная вкладка, чей стол, src', tst.fl_row('fl_t1'), format('%s fin-%1$s FL_T1 fin', tst.fl_key(0)));
select tst.expect('Сокол: кто занят — клиенты по всем листам, К1 один раз и по новой строке', tst.fl('fl_t1', 'openCounts'),
  '{"fin:done": 1, "fin:none": 1, "fin:prep": 1, "fin:wait": 1, "fin:work": 1}');
select tst.expect('Сокол: заказы периода — только «оформление» месяца', tst.fl('fl_t1', 'total') || ' ' || tst.fl('fl_t1', 'statusCounts'), '3 {"fin:none": 1, "fin:prep": 1, "fin:work": 1}');
select tst.expect('Сокол: суммы — цена из «Грязной кассы», две оплаты вместе', tst.fl('fl_t1', 'grandTotal') || ' ' || tst.fl('fl_t1', 'statusSums'), '55000.5 {"fin:prep": 30000, "fin:work": 25000.5}');
select tst.expect('Сокол: дни периода', tst.fl('fl_t1', 'dayCounts') || ' ' || tst.fl('fl_t1', 'daySums'), '{"01": 2} {"01": 55000.5}');
select tst.expect('Сокол: по ОС — значения вариантов, имя из подписи варианта тоже', tst.fl('fl_t1', 'osCounts') || ' ' || tst.fl('fl_t1', 'osStatusCounts'),
  '{"ov1": 1, "ov2": 1, "ov9": 1} {"ov1": {"fin:work": 1}, "ov2": {"fin:prep": 1}, "ov9": {"fin:none": 1}}');
select tst.expect('Сокол: день последнего заказа от ОС', tst.fl('fl_t1', 'osLastOrderAt')::jsonb ->> 'ov1', tst.fl_ms(0, 2));
select tst.expect('Искра: остаток — занят, общий заказ и отказ — за период', tst.fl('fl_t2', 'openCounts') || ' ' || tst.fl('fl_t2', 'total') || ' ' || tst.fl('fl_t2', 'statusCounts'),
  '{"fin:lost": 1, "fin:prep": 1, "fin:work": 1} 2 {"fin:lost": 1, "fin:prep": 1}');
select tst.expect('без заказов — нули, а не пустота; но в таблице чужое имя «в работе» — это может быть Луна', tst.fl('fl_t3', 'total') || ' ' || tst.fl('fl_t3', 'openCounts') || ' ' || tst.fl('fl_t3', 'grandTotal') || ' ' || coalesce(tst.fl('fl_t3', 'named'), 'имя есть'), '0 {} 0 false');
select tst.expect('у кого строки есть — имя известно', coalesce(tst.fl('fl_t1', 'named'), 'имя есть') || coalesce(tst.fl('fl_t2', 'named'), 'имя есть'), 'имя естьимя есть');
select tst.expect('заказ на двоих: у каждого целиком, лишняя половина названа', tst.fl('fl_t1', 'shared') || tst.fl('fl_t2', 'shared') || coalesce(tst.fl('fl_t3', 'shared'), '-'),
  '{"sum": 15000, "done": 0, "total": 0.5}{"sum": 15000, "done": 0, "total": 0.5}-');
select public.fin_loads_refresh('WFL', '{FL_T1}');
select tst.expect('…и когда считаем одного из двоих', tst.fl('fl_t1', 'shared'), '{"sum": 15000, "done": 0, "total": 0.5}');
select tst.expect('ника в таблице у человека нет — named: false', tst.fl('fl_t4', 'total') || ' ' || tst.fl('fl_t4', 'named'), '0 false');
select tst.expect('Owner со столом и ОС-технарь посчитаны', concat_ws(' ', tst.fl('fl_o', 'openCounts'), tst.fl('fl_o', 'total'), tst.fl('fl_s2', 'total')), '{"fin:work": 1} 0 0');
select tst.expect('Тимлид без «Технаря», стол ОС и архивный стол — без счётчиков', (select count(*)::text from public.desk_loads where workspace_id = 'WFL' and page_id in ('fl_tl', 'osdesk_FL_S2', 'fl_t1_x')), '0');
select tst.expect('прошлый месяц ушёл в архив',
  (select string_agg(concat_ws(' ', page_id, month_key, data ->> 'total'), ', ' order by page_id) from public.desk_load_history where workspace_id = 'WFL'),
  format('fl_o_b %s 4, fl_t1 %1$s 9', tst.fl_key(-1)));
select tst.expect('второй стол того же человека заказы не удваивает', tst.fl_row('fl_o_b') || ' ' || tst.fl('fl_o_b', 'openCounts'), format('%s fin-%1$s FL_O fin {}', tst.fl_key(0)));
select tst.expect('имён и номеров клиентов в счётчиках нет', (select (string_agg(data::text, '') ~ 'Клиент|7010000')::text from public.desk_loads where workspace_id = 'WFL'), 'false');
create temp table fl_rev as select max(rev) as rev from public.desk_loads where workspace_id = 'WFL';
select public.fin_loads_refresh('WFL');
select tst.expect('ничего не сменилось — строки не переписаны', (select max(rev)::text from public.desk_loads where workspace_id = 'WFL'), (select rev::text from fl_rev));

-- Нового месяца в таблице ещё нет.
select tst.fl_push('past');
select tst.fl_commit();
select tst.expect('листов месяца нет: занятость по старым, заказов периода 0', tst.fl('fl_t1', 'openCounts') || ' ' || tst.fl('fl_t1', 'total'), '{"fin:done": 1, "fin:work": 1} 0');
select tst.expect('листов месяца нет: сводки ОС нет', tst.val('FL_S1', format('select fin_os_stats(''WFL'', %L)::text', tst.fl_key(0))), '{"ready": false}');
select tst.fl_push('past', 'rest', 'new', 'up');
select tst.fl_commit();

-- Руководство связало имя.
select tst.expect('имя из таблицы — человеку', tst.val('FL_O', $q$select os_sheet_assign('WFL', 'tech', 'Безымянный', 'FL_T3') ->> 'ok'$q$), 'true');
select tst.fl_commit();
select tst.expect('чужих имён не осталось — ноль заказов значит «свободен»', coalesce(tst.fl('fl_t3', 'named'), 'имя есть'), 'имя есть');
select tst.expect('связали имя — его заказы посчитаны сразу', tst.fl('fl_t3', 'openCounts') || ' ' || tst.fl('fl_t3', 'total') || ' ' || tst.fl('fl_t3', 'osCounts'), '{"fin:work": 1} 1 {}');
delete from public.os_sheet_people where workspace_id = 'WFL';
select tst.fl_commit();
select tst.expect('развязали — снова нули', tst.fl('fl_t3', 'openCounts'), '{}');

-- ---------------------------------------------------------------------
-- 3. Выданы с «Заказов», имени в таблице ещё нет.
-- ---------------------------------------------------------------------
create or replace function tst.fl_order(p_id text, uid text, more jsonb, ago interval default '0', st text default 'taken') returns void language plpgsql as $$
declare v_ms bigint := (extract(epoch from now() - ago) * 1000)::bigint;
begin
  insert into public.work_orders (workspace_id, id, status, created_by, assigned_uid, data, created_at, updated_at)
  values ('WFL', p_id, 'open', 'FL_S1', null, more, v_ms, v_ms) on conflict do nothing;
  update public.work_orders set status = st, assigned_uid = uid,
    data = more || case when uid is null then '{}' else jsonb_build_object('takenVia', 'fin', 'takenAt', v_ms) end
  where workspace_id = 'WFL' and id = p_id;
  perform tst.fl_commit();
end;
$$;
create or replace function tst.fl_src(key text, contact text, day text, kind text default 'order') returns jsonb language sql as $$
  select jsonb_build_object('client', 'Клиент', 'sheetSource', jsonb_build_object('tab', 'x', 'key', key, 'contact', contact, 'day', day, 'kind', kind)) $$;
create or replace function tst.fl_busy(page text) returns text language sql as $$
  select coalesce((tst.fl(page, 'openCounts')::jsonb ->> 'fin:work'), '0') $$;
create or replace function tst.fl_iso(k int, d int) returns text language sql as $$ select tst.fl_key(k) || '-' || lpad(d::text, 2, '0') $$;

select tst.fl_order('o1', 'FL_T3', tst.fl_src('order|phone:7010000099|' || tst.fl_iso(0, 3) || '|веста', 'phone:7010000099', tst.fl_iso(0, 3)));
select tst.expect('выдан, в таблице нет — «в работе», заказы периода не тронуты', tst.fl_busy('fl_t3') || ' ' || tst.fl('fl_t3', 'total'), '1 0');
select tst.fl_order('o1', 'FL_T1', tst.fl_src('order|phone:7010000099|' || tst.fl_iso(0, 3) || '|веста', 'phone:7010000099', tst.fl_iso(0, 3)));
select tst.expect('перевыдали — посчитаны оба', tst.fl_busy('fl_t3') || ' ' || tst.fl_busy('fl_t1'), '0 2');
select tst.fl_order('o1', null, tst.fl_src('k', 'phone:7010000099', null), '0', 'open');
select tst.expect('забрали — снова свободен', tst.fl_busy('fl_t1'), '1');
select tst.fl_order('o2', 'FL_T1', tst.fl_src('order|phone:7010000004|' || tst.fl_iso(0, 1) || '|веста', 'phone:7010000004', tst.fl_iso(0, 1)));
select tst.expect('имя уже вписано — второй раз не считаем', tst.fl_busy('fl_t1'), '1');
select tst.fl_order('o2', 'FL_T1', tst.fl_src('order|phone:7010000004|другой', 'phone:7010000004', tst.fl_iso(0, 4)));
select tst.expect('дату в таблице поправили на три дня — тот же заказ', tst.fl_busy('fl_t1'), '1');
-- Имя вписали, а статус ещё «Сценарий утверждён»: выданный — занят, и клиент не посчитан дважды.
select tst.fl_order('o5', 'FL_T1', tst.fl_src('order|phone:7010000005|' || tst.fl_iso(0, 1) || '|ирис', 'phone:7010000005', tst.fl_iso(0, 1)));
select tst.expect('имя вписано, статус прежний — «в работе», а не «утверждён»', tst.fl('fl_t1', 'openCounts'), '{"fin:done": 1, "fin:none": 1, "fin:wait": 1, "fin:work": 2}');
select tst.expect('…заказы периода — как в таблице', tst.fl('fl_t1', 'statusCounts'), '{"fin:none": 1, "fin:prep": 1, "fin:work": 1}');
select tst.fl_order('o5', null, tst.fl_src('k', 'phone:7010000005', null), '0', 'open');
select tst.expect('забрали — снова как в таблице', tst.fl('fl_t1', 'openCounts'), '{"fin:done": 1, "fin:none": 1, "fin:prep": 1, "fin:wait": 1, "fin:work": 1}');
select tst.fl_order('o3', 'FL_T1', tst.fl_src('order|phone:7010000004|ещё', 'phone:7010000004', tst.fl_iso(0, 12)));
select tst.expect('тот же клиент через десять дней — другой заказ', tst.fl_busy('fl_t1'), '2');
select tst.fl_order('o3', 'FL_T1', tst.fl_src('upsell|phone:7010000005|x', 'phone:7010000005', tst.fl_iso(0, 1), 'upsell'));
select tst.expect('апсейл клиента, у которого в таблице только заказ, — ещё не вписан', tst.fl_busy('fl_t1'), '2');
select tst.fl_order('o3', 'FL_T2', tst.fl_src('order|phone:7010000004|' || tst.fl_iso(0, 1) || '|веста', 'phone:7010000004', tst.fl_iso(0, 1)));
select tst.expect('в таблице имя другого технаря — этому считаем', tst.fl_busy('fl_t2') || ' ' || tst.fl_busy('fl_t1'), '2 1');
select tst.fl_order('o3', 'FL_T2', '{"client":"Клиент","phone":"+7 (701) 000-00-03"}');
select tst.expect('без строки таблицы — узнаём по номеру', tst.fl_busy('fl_t2'), case when tst.fl_iso(-1, 7)::date >= (now() at time zone 'Asia/Almaty')::date - 31 then '1' else '2' end);
select tst.fl_order('o4', 'FL_T2', '{"client":"Клиент","phone":"8 701 000 00 98"}');
create temp table fl_busy2 as select tst.fl_busy('fl_t2') as n;
select tst.expect('без строки таблицы и номера в ней нет — занят', ((select n from fl_busy2)::int >= 2)::text, 'true');
update public.work_orders set data = data || jsonb_build_object('takenAt', (extract(epoch from now() - interval '8 days') * 1000)::bigint) where workspace_id = 'WFL' and id = 'o4';
select public.fin_loads_refresh('WFL', '{FL_T2}');
select tst.expect('восьмой день — больше не держит', tst.fl_busy('fl_t2')::int::text, ((select n from fl_busy2)::int - 1)::text);
update public.work_orders set status = 'cancelled' where workspace_id = 'WFL' and id = 'o3';
select tst.fl_commit();
select tst.expect('отменили — не считаем', tst.fl_busy('fl_t2'), '1');
-- Клиент 2 у Сокола уже «Успешно» (прошлый месяц): новый заказ этого же клиента — не он.
select tst.fl_order('o6', 'FL_T1', '{"client":"Клиент","phone":"+7 701 000 00 02"}');
select tst.expect('клиент пришёл снова, прошлая сделка закончена — занят', tst.fl_busy('fl_t1'), '2');
select tst.fl_order('o6', null, '{"client":"Клиент"}', '0', 'open');
-- Заказ без номера: в таблице номер дописали, ключ сменился.
select tst.fl_order('o7', 'FL_T1', jsonb_build_object('client', 'клиент 4', 'sheetSource', jsonb_build_object('tab', 'x', 'key', 'order|name:клиент 4|' || tst.fl_iso(0, 1) || '|веста', 'contact', '', 'day', tst.fl_iso(0, 1), 'kind', 'order')));
select tst.expect('номер дописали позже — узнаём по имени, дню и ОС', tst.fl_busy('fl_t1'), '1');
select tst.fl_order('o7', null, '{"client":"Клиент"}', '0', 'open');
-- Взят строкой в последние дни «Своей», имени в таблице ещё нет.
insert into public.desk_rows (workspace_id, page_id, tab_id, id, cells, created_at, updated_at) values ('WFL', 'fl_t3', 'month-x', 'r_dec', '{"c1":"Клиент","c2":"in_progress"}', 1, 1) on conflict do nothing;
update public.core_docs set data = data || '{"statusOptions":[{"value":"in_progress","label":"В работе"},{"value":"done","label":"Готово"}]}' where workspace_id = 'WFL' and kind = 'workspace';
select tst.fl_order('o8', 'FL_T3', '{"client":"Клиент","phone":"87010000096"}');
update public.work_orders set data = (data - 'takenVia') || '{"takenPageId":"fl_t3","takenSubPageId":"month-x","takenRowId":"r_dec"}' where workspace_id = 'WFL' and id = 'o8';
select public.fin_loads_refresh('WFL');
select tst.expect('взят строкой в «Своей» и ещё в работе — занят', tst.fl_busy('fl_t3'), '1');
update public.desk_rows set cells = '{"c1":"Клиент","c2":"done"}' where workspace_id = 'WFL' and id = 'r_dec';
select public.fin_loads_refresh('WFL');
select tst.expect('строку закончили — свободен', tst.fl_busy('fl_t3'), '0');
update public.work_orders set status = 'cancelled' where workspace_id = 'WFL' and id = 'o8';
select tst.fl_commit();

-- ---------------------------------------------------------------------
-- 4. Страж: браузер счётчики периода не пишет.
-- ---------------------------------------------------------------------
create temp table fl_was as select page_id, data, month_key from public.desk_loads where workspace_id = 'WFL';
select tst.expect('старая вкладка за тот же период — мимо', tst.fl_put('fl_t1', 'FL_T1', tst.fl_key(0), '{"total":0}', 'FL_T1'), 'ok:0');
select tst.expect('назвалась src = fin — тоже мимо', tst.fl_put('fl_t1', 'FL_T1', tst.fl_key(0), '{"total":0,"src":"fin"}', 'FL_T1'), 'ok:0');
select tst.val('FL_T1', format('select desk_load_rearchive(''WFL'', ''fl_t1'', %L, ''x'', ''{"total":999,"src":"fin"}'')::text', tst.fl_key(0)));
select tst.expect('переархив с src = fin — тоже мимо', (select (data ->> 'total' = '999')::text from public.desk_loads where workspace_id = 'WFL' and page_id = 'fl_t1')
  || (select count(*) from public.desk_load_history where workspace_id = 'WFL' and page_id = 'fl_t1' and month_key = tst.fl_key(0)), 'false0');
select tst.expect('за следующий период — мимо', tst.fl_put('fl_t1', 'FL_T1', tst.fl_key(1), '{"total":0}'), 'ok:0');
select tst.expect('стол без счётчиков — не заводит', tst.fl_put('fl_tl', 'FL_TL', tst.fl_key(0), '{"total":5}'), 'ok:0');
select tst.expect('прошлый период поверх нового — мимо, как и раньше', tst.fl_put('fl_t1', 'FL_T1', tst.fl_key(-1), '{"total":1}'), 'ok:0');
select tst.val('FL_O', format('select desk_load_rearchive(''WFL'', ''fl_t1'', %L, ''x'', ''{"total":77}'')::text', tst.fl_key(0)));
select tst.expect('«пересобрать архив» за финский период ничего не портит',
  (select count(*)::text from public.desk_load_history where workspace_id = 'WFL' and month_key = tst.fl_key(0)) || ' ' ||
  (select count(*)::text from public.desk_loads l join fl_was w using (page_id) where l.workspace_id = 'WFL' and l.data = w.data and l.month_key = w.month_key), '0 ' || (select count(*)::text from fl_was));
select tst.val('FL_O', format('select desk_load_rearchive(''WFL'', ''fl_t1'', %L, ''x'', ''{"total":10}'')::text', tst.fl_key(-1)));
select tst.expect('прошлый месяц в архиве правится, как раньше', (select data ->> 'total' from public.desk_load_history where workspace_id = 'WFL' and page_id = 'fl_t1' and month_key = tst.fl_key(-1)), '10');
-- Прошлый месяц ещё живой: старая вкладка дописывает его до первого пересчёта.
delete from public.desk_loads where workspace_id = 'WFL' and page_id = 'fl_t3';
select tst.expect('прошлый период публикуется', tst.fl_put('fl_t3', 'FL_T3', tst.fl_key(-1), '{"total":6}', 'FL_T3'), 'ok:1');

-- ---------------------------------------------------------------------
-- 5. «Пересчитай» с экрана.
-- ---------------------------------------------------------------------
delete from public.desk_loads where workspace_id = 'WFL';
update public.fin_loads_state set at = now() - interval '2 minutes' where workspace_id = 'WFL';
select tst.expect('посторонний — отказ', tst.val('FL_X', $q$select fin_loads_touch('WFL')$q$), 'error:42501');
select tst.expect('анонимный ключ — отказ', tst.val('__anon_key__', $q$select fin_loads_touch('WFL')$q$), 'error:42501');
select tst.expect('участник — посчитано', tst.val('FL_V', $q$select fin_loads_touch('WFL')$q$) || ' ' || tst.fl('fl_t1', 'total'), 'true 3');
delete from public.desk_loads where workspace_id = 'WFL';
select tst.expect('второй раз за минуту — не считаем', tst.val('FL_T1', $q$select fin_loads_touch('WFL')$q$) || ' ' || coalesce(tst.fl('fl_t1', 'total'), 'пусто'), 'false пусто');
update public.fin_loads_state set at = now() - interval '61 seconds' where workspace_id = 'WFL';
select tst.expect('через минуту — снова', tst.val('FL_T1', $q$select fin_loads_touch('WFL')$q$), 'true');

-- ---------------------------------------------------------------------
-- 6. Сводка ОС.
-- ---------------------------------------------------------------------
create or replace function tst.fl_os(who text, period text, os text, f text) returns text language sql as $$
  select tst.val(who, format('select (r ->> %L) from jsonb_array_elements(fin_os_stats(''WFL'', %L) -> ''rows'') r where r ->> ''uid'' = %L', f, period, os)) $$;
select tst.expect('Веста: заказы, готово, ждут, отказы', concat_ws(' ', tst.fl_os('FL_T1', tst.fl_key(0), 'FL_S1', 'orders'), tst.fl_os('FL_T1', tst.fl_key(0), 'FL_S1', 'done'), tst.fl_os('FL_T1', tst.fl_key(0), 'FL_S1', 'waiting'), tst.fl_os('FL_T1', tst.fl_key(0), 'FL_S1', 'lost')), '2 0 0 1');
select tst.expect('Веста: цена, оплачено, апсейлы', concat_ws(' ', tst.fl_os('FL_S1', tst.fl_key(0), 'FL_S1', 'sum'), tst.fl_os('FL_S1', tst.fl_key(0), 'FL_S1', 'paid'), tst.fl_os('FL_S1', tst.fl_key(0), 'FL_S1', 'upsells'), tst.fl_os('FL_S1', tst.fl_key(0), 'FL_S1', 'upsellSum')), '35000.5 20000 1 15000');
select tst.expect('Веста: последний заказ — не из будущего, значение варианта и ник', concat_ws(' ', tst.fl_os('FL_S1', tst.fl_key(0), 'FL_S1', 'lastDay'), tst.fl_os('FL_S1', tst.fl_key(0), 'FL_S1', 'osValue'), tst.fl_os('FL_S1', tst.fl_key(0), 'FL_S1', 'name')),
  case when tst.fl_iso(0, 20)::date <= (now() at time zone 'Asia/Almaty')::date then tst.fl_iso(0, 20) else tst.fl_iso(0, 1) end || ' ov1 Веста');
select tst.expect('в сводке все ОС и никто больше', tst.val('FL_V', format('select string_agg(r ->> ''uid'', '','') from jsonb_array_elements(fin_os_stats(''WFL'', %L) -> ''rows'') r', tst.fl_key(0))), 'FL_S1,FL_S2');
select tst.expect('посторонний сводку не читает', tst.val('FL_X', format('select fin_os_stats(''WFL'', %L)::text', tst.fl_key(0))), 'error:42501');
select tst.expect('анонимный ключ сводку не читает', tst.val('__anon_key__', format('select fin_os_stats(''WFL'', %L)::text', tst.fl_key(0))), 'error:42501');
select tst.expect('кривой период — отказ', tst.val('FL_O', $q$select fin_os_stats('WFL', '2026-13')::text$q$), 'error:22023');
select tst.expect('следующий месяц — данных нет', tst.val('FL_O', format('select fin_os_stats(''WFL'', %L)::text', tst.fl_key(1))), '{"ready": false}');
select tst.expect('месяц до finFrom — данных нет', tst.val('FL_O', format('select fin_os_stats(''WFL'', %L)::text', tst.fl_key(-1))), '{"ready": false}');
update public.core_docs set data = data || '{"hideAmounts":true}' where workspace_id = 'WFL' and kind = 'workspace';
select tst.expect('суммы скрыты: ОС — null, число заказов есть', coalesce(tst.fl_os('FL_S1', tst.fl_key(0), 'FL_S1', 'sum'), 'null') || coalesce(tst.fl_os('FL_S1', tst.fl_key(0), 'FL_S1', 'paid'), 'null') || coalesce(tst.fl_os('FL_S1', tst.fl_key(0), 'FL_S1', 'upsellSum'), 'null') || tst.fl_os('FL_S1', tst.fl_key(0), 'FL_S1', 'orders'), 'nullnullnull2');
select tst.expect('суммы скрыты: Тимлид видит', tst.fl_os('FL_TL', tst.fl_key(0), 'FL_S1', 'sum'), '35000.5');
update public.core_docs set data = data - 'hideAmounts' where workspace_id = 'WFL' and kind = 'workspace';
select tst.fl_from(tst.fl_key(-1));
select tst.expect('прошлый финский месяц — по его листу, переехавший заказ на месте с новым этапом',
  concat_ws(' ', tst.fl_os('FL_O', tst.fl_key(-1), 'FL_S1', 'orders'), tst.fl_os('FL_O', tst.fl_key(-1), 'FL_S1', 'done'), tst.fl_os('FL_O', tst.fl_key(-1), 'FL_S1', 'waiting'), tst.fl_os('FL_O', tst.fl_key(-1), 'FL_S1', 'sum')), '2 1 1 90000');

-- Остаток прошлого месяца закрыли сейчас: деньги — в этот месяц, один раз.
select tst.fl_from(tst.fl_key(0));
select tst.fl_commit();
create or replace function tst.fl_done(page text) returns text language sql as $$
  select concat_ws(' ', tst.fl(page, 'total'), coalesce(tst.fl(page, 'statusSums')::jsonb ->> 'fin:done', '0')) $$;
create temp table fl_done0 as select tst.fl_done('fl_t2') as d;
create temp table fl_rest as select v from fl_p where k = 'rest';
update fl_p set v = jsonb_set(v, '{rows,2,5}', '"Успешно"') where k = 'rest';
select tst.fl_push('rest', 'new', 'up');
select tst.fl_commit();
select tst.expect('остаток закрыли — «Готово» этого месяца', (select d from fl_done0) || ' → ' || tst.fl_done('fl_t2'), '2 0 → 3 30000');
select public.fin_loads_refresh('WFL');
select tst.expect('пересчитали ещё раз — не удвоилось', tst.fl_done('fl_t2'), '3 30000');
select tst.expect('KPI ОС закрытые остатки не меняют', coalesce(tst.fl('fl_t2', 'osStatusCounts')::jsonb -> 'ov2' ->> 'fin:done', '0'), '0');
select tst.expect('заказ на двоих для KPI ОС — один', tst.fl('fl_t2', 'osShared'), '{"ov2": {"fin:prep": 0.5}}');
update fl_p set v = (select v from fl_rest) where k = 'rest';
select tst.fl_push('past', 'rest', 'new', 'up');
select tst.fl_commit();
select tst.expect('вернули на доработку — деньги сняты', tst.fl_done('fl_t2'), (select d from fl_done0));
select tst.expect('что засчитано — клиенту не читается', (has_table_privilege('anon', 'public.fin_done', 'select') or has_table_privilege('authenticated', 'public.fin_done', 'select'))::text, 'false');
-- Апсейл: отказ и переписанный с прошлого месяца ОС не оплачиваются.
create temp table fl_up as select v from fl_p where k = 'up';
update fl_p set v = jsonb_set(v, '{rows}', (v -> 'rows') || jsonb_build_array(
  jsonb_build_array('Клиент 6', '77010000006', tst.fl_d(0, 3), tst.fl_d(0, 3), '20000', '', 'Отказ', 'Веста', 'Сокол'),
  jsonb_build_array('Клиент 9', '77010000009', tst.fl_d(-1, 25), tst.fl_d(-1, 8), '40000', '', 'Ждём оплату', 'Веста', 'Сокол'))) where k = 'up';
select tst.fl_push('past', 'rest', 'new', 'up');
select tst.fl_commit();
select tst.expect('апсейлы ОС: без отказа и без прошлого месяца', tst.fl_os('FL_O', tst.fl_key(0), 'FL_S1', 'upsells') || ' ' || tst.fl_os('FL_O', tst.fl_key(0), 'FL_S1', 'upsellSum'), '1 15000');
update fl_p set v = (select v from fl_up) where k = 'up';
select tst.fl_push('past', 'rest', 'new', 'up');
select tst.fl_commit();
select tst.fl_from(tst.fl_key(-1));

-- Закрытый месяц: его архив и сводка живут по листу, пока он в копии, и остаются после.
insert into public.desk_load_history (workspace_id, page_id, month_key, responsible_uid, sub_page_id, data, updated_by, archived_at, counts_at)
values ('WFL', 'fl_t1', tst.fl_key(-1), 'FL_T1', 'x', '{"src":"fin","total":1,"grandTotal":1,"openCounts":{"fin:work":7}}', 'x', now(), now())
on conflict (workspace_id, page_id, month_key) do update set data = excluded.data;
create or replace function tst.fl_arch(f text) returns text language sql as $$
  select data ->> f from public.desk_load_history where workspace_id = 'WFL' and page_id = 'fl_t1' and month_key = tst.fl_key(-1) $$;
select public.fin_loads_try('WFL', null);
select tst.expect('вписали после полуночи — архив закрытого месяца досчитан, «кто занят» в нём прежний',
  concat_ws(' ', tst.fl_arch('total'), tst.fl_arch('grandTotal'), tst.fl_arch('openCounts')), '2 90000 {"fin:work": 7}');
select tst.fl_push('rest', 'new', 'up');
select tst.fl_commit();
select tst.expect('листа месяца больше нет — архив не обнулился', concat_ws(' ', tst.fl_arch('total'), tst.fl_arch('grandTotal')), '2 90000');
select tst.expect('…и сводка ОС осталась', concat_ws(' ', tst.fl_os('FL_O', tst.fl_key(-1), 'FL_S1', 'orders'), tst.fl_os('FL_O', tst.fl_key(-1), 'FL_S1', 'sum')), '2 90000');
update public.core_docs set data = data || '{"hideAmounts":true}' where workspace_id = 'WFL' and kind = 'workspace';
select tst.expect('…со скрытыми суммами ОС их не видит', coalesce(tst.fl_os('FL_S1', tst.fl_key(-1), 'FL_S1', 'sum'), 'null') || tst.fl_os('FL_S1', tst.fl_key(-1), 'FL_S1', 'orders'), 'null2');
update public.core_docs set data = data - 'hideAmounts' where workspace_id = 'WFL' and kind = 'workspace';
select tst.expect('сохранённая сводка напрямую не читается', (has_table_privilege('anon', 'public.fin_os_history', 'select') or has_table_privilege('authenticated', 'public.fin_os_history', 'select'))::text, 'false');
select tst.fl_push('past', 'rest', 'new', 'up');
select tst.fl_commit();

-- ---------------------------------------------------------------------
-- 7. Половины месяца: заказ — в своей половине, без даты — во второй.
-- ---------------------------------------------------------------------
select tst.fl_from(tst.fl_key(0), jsonb_build_object('from', tst.fl_key(0), 'splitDay', 15));
select tst.expect('половины складываются в месяц: Веста', tst.fl_os('FL_O', tst.fl_key(0) || '-1', 'FL_S1', 'orders') || '+' || tst.fl_os('FL_O', tst.fl_key(0) || '-2', 'FL_S1', 'orders'), '1+1');
select tst.expect('апсейл — по своей дате', tst.fl_os('FL_O', tst.fl_key(0) || '-1', 'FL_S1', 'upsells') || tst.fl_os('FL_O', tst.fl_key(0) || '-2', 'FL_S1', 'upsells'), '10');
select public.fin_loads_refresh('WFL');
select tst.expect('Сокол: заказы текущей половины, занятость та же', tst.fl_row('fl_t1') || ' ' || tst.fl('fl_t1', 'total') || ' ' || tst.fl('fl_t1', 'dayCounts') || ' ' || tst.fl_busy('fl_t1'),
  format('%s fin-%1$s FL_T1 fin ', public.rows_period_now('WFL')) || case when right(public.rows_period_now('WFL'), 2) = '-1' then '2 {"01": 2} 1' else '1 {} 1' end);

-- ---------------------------------------------------------------------
-- 8. Сбой пересчёта не роняет ни присылку, ни выдачу.
-- ---------------------------------------------------------------------
select tst.fl_from(tst.fl_key(0));
delete from public.desk_loads where workspace_id = 'WFL';
select public.fin_loads_refresh('WFL');
create or replace function public.fin_loads_refresh(p_workspace text, p_uids text[] default null, p_closed text default null) returns int language plpgsql as $$
begin
  update public.desk_loads set data = data || '{"total":999}' where workspace_id = p_workspace;
  raise exception 'сломалось';
end;
$$;
select tst.expect('присылка при сломанном пересчёте принята', tst.fl_push('past', 'rest', 'new'), 'true');
select tst.fl_order('o9', 'FL_T3', '{"client":"Клиент","phone":"87010000097"}');
select tst.expect('листы и заказ записаны, счётчики прежние',
  (select jsonb_array_length(meta -> 'tabs')::text from public.os_sheet where workspace_id = 'WFL') || ' ' || (select status from public.work_orders where workspace_id = 'WFL' and id = 'o9') || ' ' || (select count(*)::text from public.desk_loads where workspace_id = 'WFL' and data ->> 'total' = '999'), '3 taken 0');
\ir ../migrations/20261080_fin_loads.sql
select tst.expect('повторный накат: пересчёт снова работает', (public.fin_loads_refresh('WFL') > 0)::text || ' ' || tst.fl_busy('fl_t3'), 'true 1');

-- Таблицу отключили: последние цифры остаются, а не обнуляются.
select tst.val('FL_O', $q$select os_sheet_disconnect('WFL')::text$q$);
select tst.fl_commit();
select tst.expect('отключили таблицу — счётчики не обнулились', tst.fl('fl_t1', 'total'), '3');
-- Сняли finFrom — столы снова ведёт браузер.
select tst.fl_from('');
select tst.expect('без finFrom браузер снова пишет', tst.fl_put('fl_t1', 'FL_T1', tst.fl_key(0), '{"total":2}', 'FL_T1'), 'ok:1');

select tst.expect('служебные функции наружу не выданы',
  (select coalesce(string_agg(p.proname, ','), 'нет') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname like 'fin\_%' and p.proname not in ('fin_loads_touch', 'fin_os_stats', 'fin_view_desks', 'fin_viewers_get', 'fin_viewers_set', 'fin_gross')
     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))), 'нет');
select tst.expect('когда считали — клиенту не читается', (has_table_privilege('anon', 'public.fin_loads_state', 'select') or has_table_privilege('authenticated', 'public.fin_loads_state', 'select'))::text, 'false');

select case when ok then '  OK  ' else 'FAIL  ' end || label || case when ok then '' else '  → ' || coalesce(got, 'null') end
from tst.results order by n;
select format('ПРОВЕРОК: %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where ok is not true)) from tst.results;
