-- Проверки 20261067_random_blocks.sql: тайные запреты «Фортуны» Owner.
-- Запускать ПОСЛЕ desk_rows_rls.sql (хелперы tst.*). Свой workspace BW:
-- BO — Owner, BTL — Тимлид, BA — ОС «Аяулым», BB — другой ОС,
-- BR, BE — технари под запретом у BA, BK — технарь без запрета.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
truncate tst.results;
\ir ../migrations/20261010_orders.sql
\ir ../migrations/20261044_random_server.sql
\ir ../migrations/20261058_order_issue.sql
\ir ../migrations/20261062_random_rules.sql
\ir ../migrations/20261067_random_blocks.sql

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

insert into public.rows_workspaces (workspace_id, owner_id, live) values ('BW', 'BO', true), ('BW2', 'BO2', true)
  on conflict do nothing;
insert into public.rows_members (workspace_id, uid, role, extra_roles) values
  ('BW', 'BO', 'owner', '{}'), ('BW', 'BTL', 'teamlead', '{}'),
  ('BW', 'BA', 'os', '{}'), ('BW', 'BB', 'os', '{}'),
  ('BW', 'BR', 'manager', '{}'), ('BW', 'BE', 'manager', '{}'), ('BW', 'BK', 'manager', '{}'),
  ('BW2', 'BO2', 'owner', '{}')
  on conflict do nothing;

create or replace function tst.border(id text, author text) returns void language sql as $$
  insert into public.work_orders (workspace_id, id, status, created_by, assigned_uid, data, created_at, updated_at)
  values ('BW', id, 'open', author, null, jsonb_build_object('title', id, 'createdBy', author),
          (extract(epoch from now()) * 1000)::bigint, (extract(epoch from now()) * 1000)::bigint)
  on conflict do nothing;
$$;

select tst.expect('random_blocks закрыта API-ролям',
  (has_table_privilege('anon', 'public.random_blocks', 'select') or has_table_privilege('authenticated', 'public.random_blocks', 'select'))::text, 'false');
select tst.expect('RLS включён', (select relrowsecurity::text from pg_class where oid = 'public.random_blocks'::regclass), 'true');
select tst.expect('Тимлид не читает таблицу', tst.jval('BTL', $q$select count(*)::text from random_blocks$q$), 'error:42501');
select tst.expect('чистка закрыта', has_function_privilege('anon', 'public.random_blocks_clean(jsonb)', 'execute')::text, 'false');

select tst.expect('Owner ставит запрет (чистка: повторы, сам себе, мусор)',
  tst.jval('BO', $q$select random_blocks_set('BW', '{"BA":["BR","BE","BR","BA",5,"x y"],"BB":[],"bad key":["BR"]}')::text$q$),
  '{"BA": ["BR", "BE"]}');
select tst.expect('Owner читает запрет', tst.jval('BO', $q$select random_blocks_get('BW')::text$q$), '{"BA": ["BR", "BE"]}');
select tst.expect('Тимлид не читает', tst.jval('BTL', $q$select random_blocks_get('BW')::text$q$), 'error:42501');
select tst.expect('ОС-автор не читает', tst.jval('BA', $q$select random_blocks_get('BW')::text$q$), 'error:42501');
select tst.expect('технарь под запретом не читает', tst.jval('BR', $q$select random_blocks_get('BW')::text$q$), 'error:42501');
select tst.expect('Тимлид не пишет', tst.jval('BTL', $q$select random_blocks_set('BW', '{}')::text$q$), 'error:42501');
select tst.expect('ОС не пишет', tst.jval('BA', $q$select random_blocks_set('BW', '{}')::text$q$), 'error:42501');
select tst.expect('чужой Owner не читает', tst.jval('BO2', $q$select random_blocks_get('BW')::text$q$), 'error:42501');
select tst.expect('аноним не читает', tst.jval(null, $q$select random_blocks_get('BW')::text$q$), 'error:42501');
select tst.expect('не объект — отказ', tst.jval('BO', $q$select random_blocks_set('BW', '[1]')::text$q$), 'error:22023');

-- Заказы Аяулым (BA): Рашид и Ерали не выигрывают; отклик есть, бросок
-- проходит, ответ обычный.
select tst.border('ba_' || g, 'BA') from generate_series(1, 120) g;
select tst.border('bb_' || g, 'BB') from generate_series(1, 120) g;
select tst.expect('заказ BA, крутит сама BA: 25 бросков — только BK',
  (select count(*)::text from generate_series(1, 25) g
   where tst.jval('BA', format($q$select random_draw('BW', 'ba_%s', 'x', '[{"uid":"BR"},{"uid":"BE"},{"uid":"BK"}]', null, 'Аяулым') ->> 'winner'$q$, g)) = 'BK'),
  '25');
select tst.expect('заказ BA выдан BK по-настоящему',
  (select status || ':' || assigned_uid from work_orders where workspace_id = 'BW' and id = 'ba_1'), 'assigned:BK');
select tst.expect('заказ BA, крутит Owner: 80 бросков — BR/BE ни разу',
  (select count(*)::text from generate_series(26, 105) g
   where tst.jval('BO', format($q$select random_draw('BW', 'ba_%s', 'x', '[{"uid":"BR"},{"uid":"BE"},{"uid":"BK"}]', null, 'O') ->> 'winner'$q$, g)) in ('BR', 'BE')),
  '0');
select tst.expect('ответ броска — без следов запрета',
  tst.jval('BTL', $q$select (select string_agg(k, ',' order by k) from jsonb_object_keys(random_draw('BW', 'ba_106', 'x', '[{"uid":"BR"},{"uid":"BK"}]', null, 'T')) k)$q$),
  'assigned,id,order,winner');
select tst.expect('зрителям в спине пул целиком — с BR и BE',
  (select string_agg(x ->> 'uid', ',' order by o) from random_spins sp, jsonb_array_elements(sp.pool) with ordinality t(x, o)
   where sp.workspace_id = 'BW' and sp.order_id = 'ba_1'),
  'BR,BE,BK');
select tst.expect('заказ другого ОС: BR и BE выпадают (60 бросков Owner)',
  (select (count(distinct w) = 3)::text from (
     select tst.jval('BO', format($q$select random_draw('BW', 'bb_%s', 'x', '[{"uid":"BR"},{"uid":"BE"},{"uid":"BK"}]', null, 'O') ->> 'winner'$q$, g)) w
     from generate_series(1, 60) g) z),
  'true');
select tst.expect('в пуле только запрещённые: у ОС нейтральный отказ',
  tst.jerr('BA', $q$select random_draw('BW', 'ba_107', 'x', '[{"uid":"BR"},{"uid":"BE"}]', null, 'A')::text$q$),
  'P0001|random_draw: «Рандом» сейчас недоступен|unavailable');
select tst.expect('…и заказ не выдан', (select status from work_orders where workspace_id = 'BW' and id = 'ba_107'), 'open');
select tst.expect('проценты Owner без заказа запрет не трогают (он по автору заказа)',
  tst.jval('BO', $q$select (random_chances('BW', '[{"uid":"BR"},{"uid":"BK"}]', null) -> 0 ->> 'percent')$q$), '50.0');

-- Снят запрет — снова выпадают.
select tst.run('BO', $q$select random_blocks_set('BW', '{}')$q$);
select tst.expect('запрет снят: BR/BE снова выигрывают заказы BA',
  (select (count(*) > 0)::text from generate_series(108, 120) g
   where tst.jval('BO', format($q$select random_draw('BW', 'ba_%s', 'x', '[{"uid":"BR"},{"uid":"BE"},{"uid":"BK"}]', null, 'O') ->> 'winner'$q$, g)) in ('BR', 'BE')),
  'true');

-- Повторный накат: данные на месте.
select tst.run('BO', $q$select random_blocks_set('BW', '{"BA":["BR"]}')$q$);
\ir ../migrations/20261067_random_blocks.sql
select tst.expect('после повторного наката запрет на месте', tst.jval('BO', $q$select random_blocks_get('BW')::text$q$), '{"BA": ["BR"]}');

select label, got from tst.results where not ok;
select format('ПРОВЕРОК (запреты): %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
