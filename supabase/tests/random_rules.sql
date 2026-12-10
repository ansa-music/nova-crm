-- Проверки 20261062_random_rules.sql: ручные веса Owner без потолка, правила
-- руководства, проценты только Owner, взвешенный бросок на сервере.
-- Запускать ПОСЛЕ desk_rows_rls.sql (хелперы tst.*). Свой workspace RW, чтобы
-- не зависеть от того, что предыдущие наборы сделали с участниками W:
-- RO — Owner, RTL — Тимлид, RLP — Тимлид+, ROS — ОС, RT1..RT3 — технари,
-- RV — Viewer; RW2 — чужой workspace (RO2 — его Owner).
\set ON_ERROR_STOP 1
set client_min_messages = warning;
truncate tst.results;
\ir ../migrations/20261010_orders.sql
\ir ../migrations/20261044_random_server.sql
\ir ../migrations/20261058_order_issue.sql
\ir ../migrations/20261062_random_rules.sql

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

create or replace function tst.jerr(uid text, sql text) returns text language plpgsql as $$
declare v text; m text; h text;
begin
  perform set_config('request.jwt.claims', tst.claims(uid), true);
  execute 'set local role anon';
  execute sql into v;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return 'ok';
exception when others then
  get stacked diagnostics m = message_text, h = pg_exception_hint;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return sqlstate || '|' || coalesce(m, '') || '|' || coalesce(h, '');
end;
$$;

insert into public.rows_workspaces (workspace_id, owner_id, live) values ('RW', 'RO', true), ('RW2', 'RO2', true), ('RW3', 'RO3', true)
  on conflict do nothing;
insert into public.rows_members (workspace_id, uid, role, extra_roles) values
  ('RW', 'RO', 'owner', '{}'),
  ('RW', 'RTL', 'teamlead', '{}'),
  ('RW', 'RLP', 'leadplus', '{}'),
  ('RW', 'ROS', 'os', '{}'),
  ('RW', 'RT1', 'manager', '{}'),
  ('RW', 'RT2', 'manager', '{}'),
  ('RW', 'RT3', 'manager', '{}'),
  ('RW', 'RV', 'viewer', '{}'),
  ('RW2', 'RO2', 'owner', '{}'),
  ('RW2', 'RX', 'manager', '{}'),
  ('RW3', 'RO3', 'owner', '{}'),
  ('RW3', 'ROS3', 'os', '{}'),
  ('RW3', 'RQ1', 'manager', '{}'),
  ('RW3', 'RQ2', 'manager', '{}')
  on conflict do nothing;

-- ---------------------------------------------------------------------
-- Таблицы закрыты.
-- ---------------------------------------------------------------------
select tst.expect('random_rules закрыта API-ролям',
  (has_table_privilege('anon', 'public.random_rules', 'select') or has_table_privilege('authenticated', 'public.random_rules', 'select'))::text, 'false');
select tst.expect('RLS включён на шансах, правилах и спинах',
  (select bool_and(relrowsecurity)::text from pg_class where oid in ('public.random_rules'::regclass, 'public.random_settings'::regclass, 'public.random_spins'::regclass)), 'true');
select tst.expect('Тимлид не читает random_settings напрямую', tst.jval('RTL', $q$select count(*)::text from random_settings$q$), 'error:42501');
select tst.expect('Тимлид не читает random_rules напрямую', tst.jval('RTL', $q$select count(*)::text from random_rules$q$), 'error:42501');
select tst.expect('внутренние функции закрыты',
  (has_function_privilege('anon', 'public.random_weigh(text, jsonb, numeric)', 'execute')
   or has_function_privilege('anon', 'public.random_draw_core(text, text, text, jsonb, numeric, text, text)', 'execute')
   or has_function_privilege('anon', 'public.random_pool_norm(jsonb)', 'execute'))::text, 'false');

-- ---------------------------------------------------------------------
-- Ручные веса Owner: без потолка, читает и пишет только Owner.
-- ---------------------------------------------------------------------
select tst.expect('Owner ставит вес 50 и 0',
  tst.jval('RO', $q$select random_settings_set('RW', '{"weights":{"RT1":0,"RT2":50}}') -> 'weights' ->> 'RT2'$q$), '50');
select tst.expect('Owner читает свои веса', tst.jval('RO', $q$select random_settings_get('RW') -> 'data' -> 'weights' ->> 'RT1'$q$), '0');
select tst.expect('Тимлид не читает веса Owner (RPC)', tst.jval('RTL', $q$select random_settings_get('RW')::text$q$), 'error:42501');
select tst.expect('Тимлид+ не читает веса Owner (RPC)', tst.jval('RLP', $q$select random_settings_get('RW')::text$q$), 'error:42501');
select tst.expect('Тимлид не пишет веса Owner', tst.jval('RTL', $q$select random_settings_set('RW', '{}')::text$q$), 'error:42501');
select tst.expect('Тимлид не видит проценты', tst.jval('RTL', $q$select random_chances('RW', '[{"uid":"RT1"},{"uid":"RT2"}]', null)::text$q$), 'error:42501');
select tst.expect('ОС не видит проценты', tst.jval('ROS', $q$select random_chances('RW', '[{"uid":"RT1"}]', null)::text$q$), 'error:42501');
select tst.expect('технарь не видит проценты', tst.jval('RT1', $q$select random_chances('RW', '[{"uid":"RT1"}]', null)::text$q$), 'error:42501');
select tst.expect('Owner видит проценты: вес 50 против 1',
  tst.jval('RO', $q$select string_agg(x ->> 'percent', ',' order by o) from jsonb_array_elements(random_chances('RW', '[{"uid":"RT1"},{"uid":"RT2"},{"uid":"RT3"}]', null)) with ordinality t(x, o)$q$),
  '0.0,98.0,2.0');
select tst.expect('Owner чужого workspace не видит проценты RW',
  tst.jval('RO2', $q$select random_chances('RW', '[{"uid":"RT1"}]', null)::text$q$), 'error:42501');
select tst.expect('Owner RW не читает шансы RW2', tst.jval('RO', $q$select random_settings_get('RW2')::text$q$), 'error:42501');

-- ---------------------------------------------------------------------
-- Правила: руководство и Owner; остальным — нет.
-- ---------------------------------------------------------------------
select tst.expect('Тимлид читает правила (пусто)', tst.jval('RTL', $q$select random_rules_get('RW') ->> 'data'$q$), '{}');
select tst.expect('Тимлид ставит правило', tst.jval('RTL', $q$select random_rules_set('RW', '{"fewerOrders":1.5,"junk":7,"idle":99}') ->> 'data'$q$),
  '{"idle": 5, "fewerOrders": 1.5}');
select tst.expect('Тимлид+ ставит правила', tst.jval('RLP', $q$select random_rules_set('RW', '{"fewerOrders":1.5,"lowerSum":1}') ->> 'data'$q$),
  '{"lowerSum": 1, "fewerOrders": 1.5}');
select tst.expect('ответ правил — без весов Owner', tst.jval('RTL', $q$select (random_rules_get('RW')::text like '%RT2%')::text$q$), 'false');
select tst.expect('Owner читает правила', tst.jval('RO', $q$select random_rules_get('RW') -> 'data' ->> 'lowerSum'$q$), '1');
select tst.expect('ОС правила не читает', tst.jval('ROS', $q$select random_rules_get('RW')::text$q$), 'error:42501');
select tst.expect('технарь правила не пишет', tst.jval('RT1', $q$select random_rules_set('RW', '{}')::text$q$), 'error:42501');
select tst.expect('Viewer правила не читает', tst.jval('RV', $q$select random_rules_get('RW')::text$q$), 'error:42501');
select tst.expect('чужой Owner правила RW не пишет', tst.jval('RO2', $q$select random_rules_set('RW', '{}')::text$q$), 'error:42501');
select tst.expect('правила — не объект: отказ', tst.jval('RTL', $q$select random_rules_set('RW', '[1]')::text$q$), 'error:22023');

-- ---------------------------------------------------------------------
-- Бросок: ответ без весов, вес 0 не выигрывает, статистика 1 : 3.
-- ---------------------------------------------------------------------
select tst.run('RTL', $q$select random_rules_set('RW', '{}')$q$);
select tst.run('RO', $q$select random_settings_set('RW', '{"weights":{"RT1":1,"RT2":3,"RT3":0}}')$q$);
select tst.run('ROS', $q$select order_write('RW', 'rr_k1', 'create', '{"client":"К1"}'::jsonb)$q$);
select tst.run('ROS', $q$select order_write('RW', 'rr_k2', 'create', '{"client":"К2"}'::jsonb)$q$);
select tst.run('ROS', $q$select order_write('RW', 'rr_k3', 'create', '{"client":"К3"}'::jsonb)$q$);
select tst.expect('ответ броска Тимлиду — id, победитель и заказ',
  tst.jval('RTL', $q$select string_agg(k, ',' order by k) from jsonb_object_keys(random_draw('RW', 'rr_k1', 'Клиент', '[{"uid":"RT1","count":0},{"uid":"RT2","count":0}]', null, 'TL')) k$q$),
  'assigned,id,order,winner');
select tst.expect('ответ броска ОС — без весов и процентов',
  tst.jval('ROS', $q$select (random_draw('RW', 'rr_k2', 'Клиент', '[{"uid":"RT1"},{"uid":"RT2"},{"uid":"RT3"}]', null, 'ОС')::text ~ '(weight|percent|"base"|rules)')::text$q$),
  'false');

-- Бросок без заказа: не-Owner — отказ; заказа нет (биржа в Supabase) — отказ.
select tst.expect('Тимлид без заказа не крутит', tst.jval('RTL', $q$select random_draw('RW', null, 'x', '[{"uid":"RT1"},{"uid":"RT2"}]', null, 'TL')::text$q$), 'error:22023');
select tst.expect('ОС без заказа не крутит', tst.jval('ROS', $q$select random_draw('RW', null, 'x', '[{"uid":"RT1"},{"uid":"RT2"}]', null, 'ОС')::text$q$), 'error:22023');
select tst.expect('несуществующий заказ — отказ', tst.jval('RTL', $q$select random_draw('RW', 'nope_404', 'x', '[{"uid":"RT1"},{"uid":"RT2"}]', null, 'TL')::text$q$), 'error:P0002');
select tst.expect('Owner без заказа крутит (проверка шансов)', (tst.jval('RO', $q$select random_draw('RW', null, 'x', '[{"uid":"RT1"},{"uid":"RT2"}]', null, 'O') ->> 'winner'$q$) in ('RT1', 'RT2'))::text, 'true');

create temp table rr_spins as
select tst.jval('RO', $q$select random_draw('RW', null, 'Стат', '[{"uid":"RT1","count":0},{"uid":"RT2","count":0},{"uid":"RT3","count":0}]', null, 'ОС') ->> 'winner'$q$) as w
from generate_series(1, 2000);
select tst.expect('вес 0 не выиграл ни разу за 2000 бросков', (select count(*)::text from rr_spins where w = 'RT3'), '0');
select tst.expect('ошибок в бросках нет', (select count(*)::text from rr_spins where w like 'error:%' or w is null), '0');
select tst.expect('веса 1 и 3 → ≈25 / 75 % (±5)',
  (select (abs(count(*) filter (where w = 'RT2')::numeric / count(*) - 0.75) <= 0.05)::text from rr_spins), 'true');

select tst.run('RO', $q$select random_settings_set('RW', '{"weights":{"RT1":0,"RT2":0}}')$q$);
select tst.expect('у всех 0 — Owner видит настоящую причину',
  tst.jerr('RO', $q$select random_draw('RW', null, 'x', '[{"uid":"RT1"},{"uid":"RT2"}]', null, 'O')::text$q$),
  'P0001|random_draw: некому выпасть|all_zero');
select tst.expect('у всех 0 — ОС получает нейтральный отказ без следа исключения',
  tst.jerr('ROS', $q$select random_draw('RW', 'rr_k3', 'x', '[{"uid":"RT1"},{"uid":"RT2"}]', null, 'ОС')::text$q$),
  'P0001|random_draw: «Рандом» сейчас недоступен|unavailable');
select tst.expect('после нейтрального отказа заказ не выдан', (select status from work_orders where workspace_id = 'RW' and id = 'rr_k3'), 'open');

-- Правило руководства не оживляет ×0 Owner.
select tst.run('RTL', $q$select random_rules_set('RW', '{"fewerOrders":5,"newbie":5,"idle":5,"lowerSum":25}')$q$);
select tst.run('RO', $q$select random_settings_set('RW', '{"weights":{"RT3":0}}')$q$);
select tst.expect('правила не оживляют ×0 Owner (300 бросков)',
  (select count(*)::text from generate_series(1, 300) g
   where tst.jval('RO', $q$select random_draw('RW', null, 'x', '[{"uid":"RT1","count":5},{"uid":"RT2","count":5},{"uid":"RT3","count":0}]', null, 'O') ->> 'winner'$q$) = 'RT3'),
  '0');

-- «Меньше заказов ×1,5» действует: у Owner видно в процентах.
select tst.run('RTL', $q$select random_rules_set('RW', '{"fewerOrders":1.5}')$q$);
select tst.run('RO', $q$select random_settings_set('RW', '{}')$q$);
select tst.expect('«меньше заказов ×1,5»: 60 / 40',
  tst.jval('RO', $q$select string_agg(x ->> 'percent', ',' order by o) from jsonb_array_elements(random_chances('RW', '[{"uid":"RT1","count":1},{"uid":"RT2","count":4}]', null)) with ordinality t(x, o)$q$),
  '60.0,40.0');
select tst.expect('Owner видит, какое правило сработало',
  tst.jval('RO', $q$select random_chances('RW', '[{"uid":"RT1","count":1},{"uid":"RT2","count":4}]', null) -> 0 ->> 'rules'$q$), '["fewerOrders"]');
-- «Меньше в работе» и старый клиент без busy: правило молчит.
select tst.run('RTL', $q$select random_rules_set('RW', '{"fewerBusy":2}')$q$);
select tst.expect('«меньше в работе ×2»: 67 / 33',
  tst.jval('RO', $q$select string_agg(x ->> 'percent', ',' order by o) from jsonb_array_elements(random_chances('RW', '[{"uid":"RT1","busy":0},{"uid":"RT2","busy":1}]', null)) with ordinality t(x, o)$q$),
  '66.7,33.3');
select tst.expect('старый клиент без busy — поровну',
  tst.jval('RO', $q$select string_agg(x ->> 'percent', ',' order by o) from jsonb_array_elements(random_chances('RW', '[{"uid":"RT1"},{"uid":"RT2"}]', null)) with ordinality t(x, o)$q$),
  '50.0,50.0');

-- «Меньше сумма +10 п.п.»: сумму база считает сама по выданным заказам.
insert into public.work_orders (workspace_id, id, status, created_by, assigned_uid, data, created_at, updated_at)
values ('RW', 'rr_sum1', 'taken', 'ROS', 'RT2',
        jsonb_build_object('price', 500000, 'assignedAt', (extract(epoch from now()) * 1000)::bigint),
        (extract(epoch from now()) * 1000)::bigint, (extract(epoch from now()) * 1000)::bigint)
on conflict do nothing;
select tst.run('RTL', $q$select random_rules_set('RW', '{"lowerSum":10}')$q$);
select tst.expect('«меньше сумма +10 п.п.»: 55 / 45',
  tst.jval('RO', $q$select string_agg(x ->> 'percent', ',' order by o) from jsonb_array_elements(random_chances('RW', '[{"uid":"RT1"},{"uid":"RT2"}]', null)) with ordinality t(x, o)$q$),
  '55.0,45.0');
-- «Давно не получал»: RT2 получил заказ сегодня, RT3 (×0 во время бросков выше) — никогда.
select tst.run('RTL', $q$select random_rules_set('RW', '{"idle":3}')$q$);
select tst.expect('«давно не получал ×3»: 75 / 25',
  tst.jval('RO', $q$select string_agg(x ->> 'percent', ',' order by o) from jsonb_array_elements(random_chances('RW', '[{"uid":"RT3"},{"uid":"RT2"}]', null)) with ordinality t(x, o)$q$),
  '75.0,25.0');
select tst.run('RTL', $q$select random_rules_set('RW', '{}')$q$);
select tst.expect('«ровно всем» (без правил) — 50 / 50',
  tst.jval('RO', $q$select string_agg(x ->> 'percent', ',' order by o) from jsonb_array_elements(random_chances('RW', '[{"uid":"RT1","count":0},{"uid":"RT2","count":9}]', null)) with ordinality t(x, o)$q$),
  '50.0,50.0');

-- Owner и Тимлид-технарь в пуле не отбрасываются (база роли не проверяет).
select tst.expect('Owner и Тимлид в пуле процентов — оба на месте',
  tst.jval('RO', $q$select string_agg((x ->> 'uid') || '=' || (x ->> 'percent'), ',' order by o) from jsonb_array_elements(random_chances('RW', '[{"uid":"RO"},{"uid":"RLP"}]', null)) with ordinality t(x, o)$q$),
  'RO=50.0,RLP=50.0');
select tst.expect('Owner может выпасть в броске',
  ((select count(*) from generate_series(1, 40) g
    where tst.jval('RO', $q$select random_draw('RW', null, 'x', '[{"uid":"RO"},{"uid":"RLP"}]', null, 'O') ->> 'winner'$q$) = 'RO') > 0)::text, 'true');

-- Спин зрителям — без весов.
select tst.expect('спин для зрителей без весов',
  tst.jval('RT1', $q$select (random_spin_latest('RW')::text ~ '(weight|percent|base|"w")')::text$q$), 'false');

-- Чужой workspace: бросок и правила.
select tst.expect('посторонний не крутит в RW', tst.jval('RX', $q$select random_draw('RW', null, 'x', '[{"uid":"RT1"}]', null, 'x')::text$q$), 'error:42501');
select tst.expect('посторонний не читает правила RW', tst.jval('RX', $q$select random_rules_get('RW')::text$q$), 'error:42501');

-- Бросок по заказу из work_orders по-прежнему выдаёт его (20261058).
select tst.run('ROS', $q$select order_write('RW', 'rr_o1', 'create', '{"client":"Вика"}'::jsonb)$q$);
select tst.run('RO', $q$select random_settings_set('RW', '{"weights":{"RT1":0}}')$q$);
select tst.expect('бросок по заказу выдаёт победителю (не ×0)',
  tst.jval('ROS', $q$select random_draw('RW', 'rr_o1', 'Вика', '[{"uid":"RT1"},{"uid":"RT2"}]', null, 'ОС') -> 'order' ->> 'assignedUid'$q$), 'RT2');

-- Биржа в Firestore (в work_orders RW3 нет ни одного заказа): не-Owner
-- крутит ПОРОВНУ без весов Owner, Owner — с весами; не чаще 30 за 10 минут.
select tst.run('RO3', $q$select random_settings_set('RW3', '{"weights":{"RQ1":0}}')$q$);
create temp table rr_fs as
select tst.jval('ROS3', $q$select random_draw('RW3', 'fs_order1', 'x', '[{"uid":"RQ1"},{"uid":"RQ2"}]', null, 'ОС') ->> 'winner'$q$) as w
from generate_series(1, 25);
select tst.expect('Firestore-биржа: у ОС бросок поровну — веса Owner не видны по статистике',
  ((select count(*) from rr_fs where w = 'RQ1') between 3 and 22 and (select count(*) from rr_fs where w like 'error%') = 0)::text, 'true');
select tst.expect('Firestore-биржа: у Owner ×0 не выпадает',
  (select count(*)::text from generate_series(1, 50) g
   where tst.jval('RO3', $q$select random_draw('RW3', 'fs_order1', 'x', '[{"uid":"RQ1"},{"uid":"RQ2"}]', null, 'O') ->> 'winner'$q$) = 'RQ1'), '0');
select tst.expect('не чаще 30 бросков за 10 минут: 5 из 10 сверх — нейтральный отказ',
  (select count(*)::text from generate_series(1, 10) g
   where tst.jerr('ROS3', $q$select random_draw('RW3', 'fs_order1', 'x', '[{"uid":"RQ1"},{"uid":"RQ2"}]', null, 'ОС')::text$q$) = 'P0001|random_draw: «Рандом» сейчас недоступен|unavailable'),
  '5');
select tst.expect('Owner лимитом не ограничен',
  (tst.jval('RO3', $q$select random_draw('RW3', 'fs_order1', 'x', '[{"uid":"RQ1"},{"uid":"RQ2"}]', null, 'O') ->> 'winner'$q$) = 'RQ2')::text, 'true');

-- Повторный накат: данные на месте.
\ir ../migrations/20261062_random_rules.sql
select tst.expect('после повторного наката веса Owner на месте', tst.jval('RO', $q$select random_settings_get('RW') -> 'data' -> 'weights' ->> 'RT1'$q$), '0');

select label, got from tst.results where not ok;
select format('ПРОВЕРОК (шансы): %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
