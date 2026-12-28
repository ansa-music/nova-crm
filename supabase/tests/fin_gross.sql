-- Проверки 20261082_fin_gross.sql: рейтинг по грязной кассе из копии таблицы.
-- Запускать ПОСЛЕ desk_rows_rls.sql (хелперы tst.*) на базе со всеми
-- миграциями. Листы называются от текущего месяца. Имена и номера вымышленные.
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
create or replace function tst.gm(k int) returns date language sql as $$
  select (date_trunc('month', now() at time zone 'Asia/Almaty') + make_interval(months => k))::date $$;
create or replace function tst.gw(k int) returns text language sql as $$
  select (array['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'])[extract(month from tst.gm(k))::int] $$;
create or replace function tst.gd(k int, d int) returns text language sql as $$ select to_char(tst.gm(k) + d - 1, 'DD.MM.YYYY') $$;

insert into public.rows_workspaces (workspace_id, owner_id, live) values ('WGR', 'GO', true);
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WGR', 'workspace', '', 'WGR', '{"ownerId":"GO"}'),
  ('WGR', 'member', '', 'GO', '{"uid":"GO","role":"owner","status":"active","name":"Владелец","techNick":"Орёл"}'),
  ('WGR', 'member', '', 'GTL', '{"uid":"GTL","role":"teamlead","status":"active","name":"Тимлид"}'),
  ('WGR', 'member', '', 'GT1', '{"uid":"GT1","role":"manager","status":"active","name":"Т1","techNick":"Сокол"}'),
  ('WGR', 'member', '', 'GT2', '{"uid":"GT2","role":"manager","status":"active","name":"Т2","techNick":"Искра"}'),
  ('WGR', 'member', '', 'GS1', '{"uid":"GS1","role":"os","status":"active","name":"С1","osNick":"Веста"}'),
  ('WGR', 'member', '', 'GS2', '{"uid":"GS2","role":"os","status":"active","name":"С2","osNick":"Ирис"}'),
  ('WGR', 'page', '', 'gp_o', '{"name":"Владелец","responsibleUserId":"GO","createdBy":"GO","allowedUsers":["GO"]}'),
  ('WGR', 'page', '', 'gp_1', '{"name":"Сокол","responsibleUserId":"GT1","createdBy":"GT1","allowedUsers":["GT1"]}'),
  ('WGR', 'meta', '', 'imported_page', '{}'), ('WGR', 'meta', '', 'imported_member', '{}');

-- Строки: имя, телефон, дата, грязная, чистая, статус, ОС, технарь.
create temp table g_p (k text primary key, v jsonb);
grant all on g_p to anon;
create or replace function tst.g_tab(name text, rows jsonb) returns jsonb language sql as $$
  select jsonb_build_object('name', name, 'gid', 1, 'fr', 1, 'fc', 0, 'hdr', 1, 'st', '{}'::jsonb, 'key', '[0]'::jsonb,
    'cols', (select jsonb_agg('{"k":"t"}'::jsonb) from jsonb_array_elements(rows -> 0)), 'rows', rows) $$;
insert into g_p select 'past', tst.g_tab(tst.gw(-1) || ' оформление', jsonb_build_array(
  '["Имя","Номер телефона","Дата","Грязная касса","Чистая касса","Статус","Менеджер ОС","Технарь"]'::jsonb,
  jsonb_build_array('К0', '87010000100', tst.gd(-1, 5), '70000', '70000', 'Успешно', 'Веста', 'Искра')));
insert into g_p select 'rest', tst.g_tab('Остатки до ' || tst.gw(0), jsonb_build_array(
  '["Имя","Номер","Дата заказа","Грязная касса","Чистая касса","Статус","МОС","тех"]'::jsonb,
  jsonb_build_array('К9', '87010000109', tst.gd(-1, 6), '999000', '', 'В работе', 'Веста', 'Сокол')));
insert into g_p select 'new', tst.g_tab(tst.gw(0) || ' ОФОРМЛЕНИЕ', jsonb_build_array(
  '["Имя клиента","Номер клиента","Дата","Грязная касса","Чистая касса","Статус заказа","ОС","Техник"]'::jsonb,
  jsonb_build_array('К1', '87010000101', tst.gd(0, 1), '20 000', '20000', 'В работе', 'Веста', 'Сокол'),
  -- Вторая оплата того же заказа: деньги складываем, заказ один.
  jsonb_build_array('К1', '+7 701 000 01 01', tst.gd(0, 1), '5000', '', 'В работе', 'Веста', 'сокол '),
  -- На двоих: у каждого целиком, в общей сумме один раз.
  jsonb_build_array('К2', '87010000102', tst.gd(0, 1), '30000 ₸', '-', 'Успешно', 'Ирис', 'Сокол, Искра'),
  jsonb_build_array('К3', '87010000103', tst.gd(0, 1), '100000', '', 'Отказ', 'Ирис', 'Орёл'),
  jsonb_build_array('К4', '87010000104', tst.gd(0, 1), '7000', '', 'В работе', 'Веста', 'Безымянный'),
  jsonb_build_array('К5', '87010000105', tst.gd(0, 1), '4000', '', '', 'Веста', ''),
  jsonb_build_array('К6', '87010000106', tst.gd(0, 1), 'уточнить', '', '', 'Веста', 'Искра'),
  '["","","","-","-","","Веста","Искра"]'::jsonb));
insert into g_p select 'up', tst.g_tab('Апсейлы ОС ' || tst.gw(0), jsonb_build_array(
  '["Имя","Телефон","Дата апсейла","Дата оформления","Сумма апсейла","Вошедшая сумма апсейла","Статус","ОС","Технарь"]'::jsonb,
  jsonb_build_array('К1', '87010000101', tst.gd(0, 1), tst.gd(0, 1), '15000', '15000', 'Готово', 'Веста', 'Сокол'),
  jsonb_build_array('К2', '87010000102', tst.gd(0, 1), tst.gd(0, 1), '8000', '', 'Отказ', 'Ирис', 'Искра')));
insert into g_p select 'next', tst.g_tab(tst.gw(1) || ' оформление', jsonb_build_array(
  '["Имя","Номер телефона","Дата","Грязная касса","Чистая касса","Статус","Менеджер ОС","Технарь"]'::jsonb,
  jsonb_build_array('К8', '87010000108', tst.gd(1, 1), '500000', '', 'В работе', 'Ирис', 'Искра')));
grant select on g_p to anon;
create or replace function tst.g_push(variadic keys text[]) returns text language sql as $$
  select tst.val('__anon_key__', format($q$select os_sheet_push('WGR', repeat('d', 64), 'SheetFICTION', jsonb_build_object('v', 1, 'id', 'SheetFICTION', 'title', 'Данные',
    'tabs', (select jsonb_agg(p.v order by array_position(%1$L::text[], p.k)) from g_p p where p.k = any (%1$L::text[])))) ->> 'changed'$q$, keys)) $$;
create or replace function tst.g(who text, kind text) returns text language sql as $$
  select tst.val(who, format($q$select coalesce((select string_agg(concat_ws('/', r ->> 'uid', r ->> 'orders', r ->> 'sum', r ->> 'upsells', r ->> 'upsellSum'), ' ' order by i)
    from jsonb_array_elements(j -> 'rows') with ordinality x(r, i)), '—') || ' = ' || coalesce(j ->> 'total', '—') from fin_gross('WGR', %L) j$q$, kind)) $$;
create or replace function tst.gf(who text, kind text, f text) returns text language sql as $$
  select tst.val(who, format($q$select coalesce(fin_gross('WGR', %L) ->> %L, '—')$q$, kind, f)) $$;

select tst.expect('таблица не подключена — нет данных', tst.val('GT1', $q$select fin_gross('WGR', 'tech')::text$q$), '{"ready": false}');
insert into public.os_sheet (workspace_id, token, source) values ('WGR', repeat('d', 64), 'SheetFICTION');
select tst.expect('листов ещё нет — нет данных', tst.val('GT1', $q$select fin_gross('WGR', 'tech')::text$q$), '{"ready": false}');
select tst.expect('присылка принята', tst.g_push('past', 'new', 'up', 'next'), 'true');

select tst.expect('месяц — текущий, а не заведённый заранее', tst.gf('GT1', 'tech', 'month'), to_char(tst.gm(0), 'YYYY-MM'));
select tst.expect('технари: места по грязной кассе, отказ считается, апсейл отдельно',
  tst.g('GT1', 'tech'), 'GO/1/100000/0/0 GT1/2/55000/1/15000 GT2/2/30000/0/0 = 155000');
select tst.expect('ОС: общая сумма — все строки месяца', tst.g('GS1', 'os'), 'GS2/2/130000/0/0 GS1/4/36000/1/15000 = 166000');
select tst.g_push('past', 'rest', 'new', 'up');
select tst.expect('с листом «Остатки» цифры те же', tst.g('GT1', 'tech'), 'GO/1/100000/0/0 GT1/2/55000/1/15000 GT2/2/30000/0/0 = 155000');
select tst.g_push('past', 'new', 'up', 'next');
select tst.expect('клиентов в ответе нет', tst.val('GTL', $q$select (concat(fin_gross('WGR', 'tech'), fin_gross('WGR', 'os')) ~ '8?7010000|"К[0-9]')::text$q$), 'false');
select tst.expect('непривязанные имена — только руководству', tst.gf('GTL', 'tech', 'unnamed') || tst.gf('GT1', 'tech', 'unnamed'), '{"sum": 11000, "names": ["Безымянный"], "orders": 2}—');
select tst.expect('всем одно и то же', (select count(distinct tst.g(u, 'tech'))::text from unnest(array['GO', 'GTL', 'GT1', 'GT2', 'GS1']) u), '1');

-- Отпечаток.
create temp table g_s as select tst.gf('GT1', 'tech', 'stamp') as s;
create or replace function tst.g_same(who text) returns text language sql as $$
  select tst.val(who, format($q$select concat(j ->> 'same', '/', j ? 'rows') from fin_gross('WGR', 'tech', %L) j$q$, (select s from g_s))) $$;
select tst.expect('ничего не менялось — без строк', tst.g_same('GT1'), 'true/f');
select tst.expect('у руководства отпечаток свой', tst.g_same('GTL'), '/t');
update public.core_docs set data = data || '{"techNick":"Безымянный"}' where workspace_id = 'WGR' and kind = 'member' and id = 'GT2';
select tst.expect('сменили ник — пересчитано', tst.g_same('GT1') || ' ' || tst.g('GT1', 'tech'), '/t GO/1/100000/0/0 GT1/2/55000/1/15000 GT2/1/7000/0/0 = 162000');
update public.core_docs set data = data || '{"techNick":"Искра"}' where workspace_id = 'WGR' and kind = 'member' and id = 'GT2';
update g_p set v = jsonb_set(v, '{rows,1,3}', '"120000"') where k = 'new';
select tst.g_push('past', 'new', 'up', 'next');
select tst.expect('поправили сумму в таблице — место сменилось', tst.g_same('GT1') || ' ' || tst.g('GT1', 'tech'), '/t GT1/2/155000/1/15000 GO/1/100000/0/0 GT2/2/30000/0/0 = 255000');

-- Листа нового месяца ещё нет — показываем прошлый.
select tst.g_push('past', 'rest', 'up');
select tst.expect('листа этого месяца нет — последний, что есть', tst.gf('GT1', 'tech', 'month') || ' ' || tst.g('GT1', 'tech'), to_char(tst.gm(-1), 'YYYY-MM') || ' GT2/1/70000/0/0 = 70000');
select tst.g_push('past', 'new', 'up', 'next');

-- Доступ.
select tst.expect('посторонний — отказ', tst.g('GX', 'tech'), 'error:42501');
select tst.expect('вид — только два', tst.g('GT1', 'boss'), 'error:22023');
update public.core_docs set data = data || '{"ownerOnly":true}' where workspace_id = 'WGR' and kind = 'page' and id = 'gp_1';
select tst.expect('стол «только для Owner»: Owner видит, остальные нет, и сумма без него',
  tst.g('GO', 'tech') || ' | ' || tst.g('GTL', 'tech'), 'GT1/2/155000/1/15000 GO/1/100000/0/0 GT2/2/30000/0/0 = 255000 | GO/1/100000/0/0 GT2/2/30000/0/0 = 130000');
select tst.expect('и в «без имени» он не всплывает', tst.gf('GTL', 'tech', 'unnamed'), '{"sum": 11000, "names": ["Безымянный"], "orders": 2}');
update public.core_docs set data = data - 'ownerOnly' where workspace_id = 'WGR' and kind = 'page' and id = 'gp_1';
update public.core_docs set data = data || '{"hideAmounts":true}' where workspace_id = 'WGR' and kind = 'workspace';
select tst.expect('«скрыть суммы»: только руководство', tst.val('GT1', $q$select fin_gross('WGR', 'tech')::text$q$) || (tst.g('GTL', 'tech') like 'GT1/%')::text, '{"ready": false, "hidden": true}true');
update public.core_docs set data = data - 'hideAmounts' where workspace_id = 'WGR' and kind = 'workspace';
\ir ../migrations/20261082_fin_gross.sql
select tst.expect('повторный накат: ответ тот же', tst.g('GT1', 'tech'), 'GT1/2/155000/1/15000 GO/1/100000/0/0 GT2/2/30000/0/0 = 255000');
select tst.expect('подсчёт наружу не выдан', (has_function_privilege('anon', 'public.fin_gross_rows(text,text,int,text[])', 'execute') or has_function_privilege('authenticated', 'public.fin_gross_rows(text,text,int,text[])', 'execute'))::text, 'false');

select label, got from tst.results where not ok;
select format('ПРОВЕРОК (рейтинг по грязной кассе): %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
