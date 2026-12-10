-- =====================================================================
-- Проверки 20261061_order_claim_requests.sql: «Запросить отклик».
-- Запускать ПОСЛЕ desk_rows_rls.sql (хелперы tst.*). Свои workspace:
-- WC — CO Owner, CTL Тимлид, CLP Тимлид+, CTT Тимлид + Технарь, CT1..CT2
-- технари, CS1 ОС, CV Viewer; WD — чужой (DO Owner, DT1 технарь).
-- Итог — «ПРОВЕРОК: N, ПРОВАЛЕНО: 0».
-- =====================================================================
\set ON_ERROR_STOP 1
set client_min_messages = warning;
truncate tst.results;

create or replace function tst.cval(uid text, sql text) returns text language plpgsql as $$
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

insert into public.rows_workspaces (workspace_id, owner_id, live) values ('WC', 'CO', true), ('WD', 'DO', true) on conflict do nothing;
insert into public.rows_members (workspace_id, uid, role, extra_roles) values
  ('WC', 'CO', 'owner', '{}'),
  ('WC', 'CTL', 'teamlead', '{}'),
  ('WC', 'CLP', 'leadplus', '{}'),
  ('WC', 'CTT', 'teamlead', '{manager}'),
  ('WC', 'CT1', 'manager', '{}'),
  ('WC', 'CT2', 'manager', '{}'),
  ('WC', 'CS1', 'os', '{}'),
  ('WC', 'CV', 'viewer', '{}'),
  ('WD', 'DO', 'owner', '{}'),
  ('WD', 'DT1', 'manager', '{}')
on conflict do nothing;

-- Заказы: c1 открыт «Свободным», c2 открыт «Всем», c3 — будет выдан, c4 — отменим.
select tst.run('CS1', $q$select order_write('WC', 'c1', 'create', '{"client":"Аня"}'::jsonb)$q$);
select tst.run('CS1', $q$select order_write('WC', 'c2', 'create', '{"client":"Боря","claimScope":"all"}'::jsonb)$q$);
select tst.run('CS1', $q$select order_write('WC', 'c3', 'create', '{"client":"Вика"}'::jsonb)$q$);
select tst.run('CS1', $q$select order_write('WC', 'c4', 'create', '{"client":"Гоша"}'::jsonb)$q$);
select tst.run('DO', $q$select order_write('WD', 'd1', 'create', '{"client":"Чужой"}'::jsonb)$q$);

-- ---------------------------------------------------------------------
-- Запрос.
-- ---------------------------------------------------------------------
select tst.expect('прямая вставка — отказ',
  tst.try('CT1', $q$insert into order_claim_requests (workspace_id, id, order_id, tech_uid, created_at) values ('WC','z','c1','CT1',1)$q$), 'error');
select tst.expect('ОС не запрашивает отклик', tst.try('CS1', $q$select order_claim_request('WC', 'c1', '{}'::jsonb)$q$), 'deny:42501');
select tst.expect('Viewer не запрашивает', tst.try('CV', $q$select order_claim_request('WC', 'c1', '{}'::jsonb)$q$), 'deny:42501');
select tst.expect('чужой технарь не запрашивает в WC', tst.try('DT1', $q$select order_claim_request('WC', 'c1', '{}'::jsonb)$q$), 'deny:42501');
select tst.expect('заказа нет — P0002', tst.try('CT1', $q$select order_claim_request('WC', 'nope', '{}'::jsonb)$q$), 'deny:P0002');
select tst.expect('заказ «Всем» — откликайся сам (NV411)', tst.try('CT1', $q$select order_claim_request('WC', 'c2', '{}'::jsonb)$q$), 'deny:NV411');
select tst.expect('технарь запрашивает отклик',
  tst.cval('CT1', $q$select order_claim_request('WC', 'c1', '{"name":"Тимур"}'::jsonb) ->> 'status'$q$), 'pending');
select tst.expect('ник и технарь — из токена и args',
  (select tech_uid || '|' || tech_name from public.order_claim_requests where workspace_id = 'WC' and order_id = 'c1'), 'CT1|Тимур');
select tst.expect('дубль pending — NV413', tst.try('CT1', $q$select order_claim_request('WC', 'c1', '{}'::jsonb)$q$), 'deny:NV413');
select tst.expect('Тимлид + Технарь тоже может просить',
  tst.cval('CTT', $q$select order_claim_request('WC', 'c1', '{}'::jsonb) ->> 'status'$q$), 'pending');
select tst.expect('чистый Тимлид не просит', tst.try('CTL', $q$select order_claim_request('WC', 'c1', '{}'::jsonb)$q$), 'deny:42501');
select tst.run('CT2', $q$select order_claim_request('WC', 'c3', '{"name":"Два"}'::jsonb)$q$);
select tst.run('CT2', $q$select order_claim_request('WC', 'c4', '{"name":"Два"}'::jsonb)$q$);
-- Уже откликнулся → NV412.
select tst.run('CT2', $q$select order_write('WC', 'c1', 'claim', '{"on":true,"name":"Два"}'::jsonb)$q$);
select tst.expect('свой отклик уже есть — NV412', tst.try('CT2', $q$select order_claim_request('WC', 'c1', '{}'::jsonb)$q$), 'deny:NV412');

-- ---------------------------------------------------------------------
-- Чтение.
-- ---------------------------------------------------------------------
select tst.expect('технарь видит только свои', tst.cval('CT1', $q$select string_agg(distinct tech_uid, ',') from order_claim_requests$q$), 'CT1');
select tst.expect('Тимлид видит все своего workspace', tst.cval('CTL', $q$select count(*)::text from order_claim_requests where workspace_id = 'WC'$q$), '4');
select tst.expect('Тимлид+ видит все', tst.cval('CLP', $q$select count(*)::text from order_claim_requests$q$), '4');
select tst.expect('Owner видит все', tst.cval('CO', $q$select count(*)::text from order_claim_requests$q$), '4');
select tst.expect('ОС не видит', tst.try('CS1', $q$select * from order_claim_requests$q$, true), 'ok:0');
select tst.expect('Owner чужого workspace не видит', tst.try('DO', $q$select * from order_claim_requests$q$, true), 'ok:0');
select tst.expect('посторонний не видит', tst.try('X', $q$select * from order_claim_requests$q$, true), 'ok:0');
select tst.expect('прямая правка — отказ', tst.try('CO', $q$update order_claim_requests set status = 'approved'$q$), 'deny');

-- ---------------------------------------------------------------------
-- Решение.
-- ---------------------------------------------------------------------
select set_config('tst.r1', (select id from public.order_claim_requests where workspace_id = 'WC' and order_id = 'c1' and tech_uid = 'CT1'), false);
select set_config('tst.r2', (select id from public.order_claim_requests where workspace_id = 'WC' and order_id = 'c1' and tech_uid = 'CTT'), false);
select set_config('tst.r3', (select id from public.order_claim_requests where workspace_id = 'WC' and order_id = 'c3'), false);
select set_config('tst.r4', (select id from public.order_claim_requests where workspace_id = 'WC' and order_id = 'c4'), false);

select tst.expect('технарь не решает', tst.try('CT2', format($q$select order_claim_request_decide('WC', %L, true)$q$, current_setting('tst.r1'))), 'deny:42501');
select tst.expect('сам просящий не решает', tst.try('CT1', format($q$select order_claim_request_decide('WC', %L, true)$q$, current_setting('tst.r1'))), 'deny:42501');
select tst.expect('ОС не решает', tst.try('CS1', format($q$select order_claim_request_decide('WC', %L, true)$q$, current_setting('tst.r1'))), 'deny:42501');
select tst.expect('Owner чужого workspace не решает', tst.try('DO', format($q$select order_claim_request_decide('WC', %L, true)$q$, current_setting('tst.r1'))), 'deny:42501');
select tst.expect('Owner своего, но id из чужого ws — P0002', tst.try('DO', format($q$select order_claim_request_decide('WD', %L, true)$q$, current_setting('tst.r1'))), 'deny:P0002');
select tst.expect('Тимлид принимает — ответ с заказом',
  tst.cval('CTL', format($q$select (order_claim_request_decide('WC', %L, true) -> 'order' -> 'claims' ? 'CT1')::text$q$, current_setting('tst.r1'))), 'true');
select tst.expect('отклик лёг в заказ с ником',
  (select data -> 'claims' -> 'CT1' ->> 'name' from public.work_orders where workspace_id = 'WC' and id = 'c1'), 'Тимур');
select tst.expect('запрос approved, кто решил — Тимлид',
  (select status || '|' || decided_by || '|' || (decided_at > 0)::text from public.order_claim_requests where workspace_id = 'WC' and id = current_setting('tst.r1')), 'approved|CTL|true');
select tst.expect('повторное решение — NV414', tst.try('CO', format($q$select order_claim_request_decide('WC', %L, false)$q$, current_setting('tst.r1'))), 'deny:NV414');
select tst.expect('после approve можно просить по другому заказу, но не по этому (отклик есть)',
  tst.try('CT1', $q$select order_claim_request('WC', 'c1', '{}'::jsonb)$q$), 'deny:NV412');
select tst.expect('Тимлид+ отклоняет', tst.cval('CLP', format($q$select order_claim_request_decide('WC', %L, false) -> 'request' ->> 'status'$q$, current_setting('tst.r2'))), 'declined');
select tst.expect('отклонение отклик не ставит',
  (select (data -> 'claims' ? 'CTT')::text from public.work_orders where workspace_id = 'WC' and id = 'c1'), 'false');
select tst.expect('после отказа можно запросить снова',
  tst.cval('CTT', $q$select order_claim_request('WC', 'c1', '{}'::jsonb) ->> 'status'$q$), 'pending');

-- Заказ выдан / отменён — approve отказывает, запрос остаётся pending.
select tst.run('CS1', $q$select order_write('WC', 'c3', 'assign', '{"uid":"CT1","name":"Тимур"}'::jsonb)$q$);
select tst.expect('c3 выдан', (select status from public.work_orders where workspace_id = 'WC' and id = 'c3'), 'assigned');
select tst.expect('approve выданного — NV410', tst.try('CO', format($q$select order_claim_request_decide('WC', %L, true)$q$, current_setting('tst.r3'))), 'deny:NV410');
select tst.expect('запрос выданного остался pending',
  (select status from public.order_claim_requests where workspace_id = 'WC' and id = current_setting('tst.r3')), 'pending');
select tst.expect('новый запрос на выданный — NV410', tst.try('CT1', $q$select order_claim_request('WC', 'c3', '{}'::jsonb)$q$), 'deny:NV410');
select tst.run('CS1', $q$select order_write('WC', 'c4', 'cancel', '{}'::jsonb)$q$);
select tst.expect('approve отменённого — NV410', tst.try('CTT', format($q$select order_claim_request_decide('WC', %L, true)$q$, current_setting('tst.r4'))), 'deny:NV410');
select tst.expect('отклонить неактуальный можно', tst.cval('CO', format($q$select order_claim_request_decide('WC', %L, false) -> 'request' ->> 'status'$q$, current_setting('tst.r4'))), 'declined');

-- ---------------------------------------------------------------------
-- Отмена.
-- ---------------------------------------------------------------------
select tst.expect('чужой технарь не отменяет', tst.try('CT1', format($q$select order_claim_request_cancel('WC', %L)$q$, current_setting('tst.r3'))), 'deny:42501');
select tst.expect('Owner не отменяет за технаря', tst.try('CO', format($q$select order_claim_request_cancel('WC', %L)$q$, current_setting('tst.r3'))), 'deny:42501');
select tst.expect('технарь отменяет свой', tst.cval('CT2', format($q$select order_claim_request_cancel('WC', %L) ->> 'status'$q$, current_setting('tst.r3'))), 'cancelled');
select tst.expect('повторная отмена — без ошибки', tst.cval('CT2', format($q$select order_claim_request_cancel('WC', %L) ->> 'status'$q$, current_setting('tst.r3'))), 'cancelled');
select tst.expect('решить отменённый — NV414', tst.try('CO', format($q$select order_claim_request_decide('WC', %L, false)$q$, current_setting('tst.r3'))), 'deny:NV414');
select tst.expect('отменить рассмотренный — NV414', tst.try('CT1', format($q$select order_claim_request_cancel('WC', %L)$q$, current_setting('tst.r1'))), 'deny:NV414');
select tst.expect('анонимный ключ — отказ', tst.try('__anon_key__', $q$select order_claim_request('WC', 'c1', '{}'::jsonb)$q$), 'deny:42501');

-- ---------------------------------------------------------------------
-- Повторный накат: данные на месте.
-- ---------------------------------------------------------------------
select set_config('tst.before', (select md5(string_agg(id || status, ',' order by id)) from public.order_claim_requests), false);
\ir ../migrations/20261061_order_claim_requests.sql
select tst.expect('повторный накат не трогает данные',
  (select md5(string_agg(id || status, ',' order by id)) from public.order_claim_requests), current_setting('tst.before'));
select tst.expect('после наката дубль всё ещё ловится',
  tst.try('CTT', $q$select order_claim_request('WC', 'c1', '{}'::jsonb)$q$), 'deny:NV413');

-- ---------------------------------------------------------------------
select case when ok then '  OK  ' else 'FAIL  ' end || label || case when ok then '' else '  → ' || got end
from tst.results order by n;
select format('ПРОВЕРОК: %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
