-- Проверки 20261077_random_picks.sql. После desk_rows_rls.sql, random_blocks.sql
-- и random_blocks_os.sql (хелперы tst.*, workspace BW).
\set ON_ERROR_STOP 1
set client_min_messages = warning;
truncate tst.results;
\ir ../migrations/20261077_random_picks.sql
create or replace function tst.px(p text, n int) returns void language sql as $$
  insert into public.work_orders (workspace_id, id, status, created_by, assigned_uid, data, created_at, updated_at)
  select 'BW', p || '_' || g, 'open', 'BB', null, jsonb_build_object('title', p, 'createdBy', 'BB'), 1, 1 from generate_series(1, n) g;
$$;
create or replace function tst.pdraw(who text, id text, pool text default '[{"uid":"BR"},{"uid":"BE"},{"uid":"BK"},{"uid":"BO"}]') returns text language sql as $$
  select tst.jval(who, format($q$select random_draw('BW', '%s', 'x', '%s', null, 'x') ->> 'winner'$q$, id, pool));
$$;
select tst.run('BO', $q$select random_blocks_set('BW', '{}')$q$);
select tst.px('kp', 60), tst.px('kq', 40), tst.px('kw', 12);

select tst.expect('таблицы закрыты', (select bool_or(has_table_privilege(r, t, 'select'))::text from unnest(array['anon','authenticated']) r, unnest(array['public.random_picks','public.random_pick_list']) t), 'false');
select tst.expect('RLS включён', (select bool_and(relrowsecurity)::text from pg_class where oid in ('public.random_picks'::regclass, 'public.random_pick_list'::regclass)), 'true');
select tst.expect('не Owner — отказ (читать, ставить, список)', (select string_agg(distinct tst.jval(u, c), ',') from unnest(array['BTL','BA','BR','BO2',null]) u,
  unnest(array[$q$select random_picks_get('BW')::text$q$, $q$select random_picks_set('BW', 'kp_1', 'BR')::text$q$, $q$select random_pick_list_set('BW', '{BR}')::text$q$]) c), 'error:42501');
select tst.expect('отказ ничего не рассказывает', tst.jerr('BTL', $q$select random_picks_get('BW')::text$q$), '42501|нет доступа|');
select tst.expect('список: без повторов и мусора, порядок цел', tst.jval('BO', $q$select (random_pick_list_set('BW', array['BO','BK','BR','BK','x y']) -> 'list')::text$q$), '["BO", "BK", "BR"]');

-- Ставим 60 заказов по кругу BR / BE / Owner, крутит Owner.
select tst.run('BO', format($q$select random_picks_set('BW', 'kp_%s', '%s')$q$, g, (array['BR','BE','BO'])[1 + g % 3])) from generate_series(1, 60) g;
select tst.expect('60 бросков: выпал именно выбранный, и Owner тоже', (select count(*)::text from generate_series(1, 60) g where tst.pdraw('BO', 'kp_' || g) = (array['BR','BE','BO'])[1 + g % 3]), '60');
select tst.expect('заказ выдан по-настоящему', (select status || ':' || assigned_uid from work_orders where workspace_id = 'BW' and id = 'kp_1'), 'assigned:BE');
select tst.expect('после броска выбор стёрт', (select count(*)::text from random_picks where order_id like 'kp\_%'), '0');
select tst.expect('спин зрителям — пул целиком, без отметок', (select sp.pool::text from random_spins sp where sp.order_id = 'kp_1' limit 1),
  (select sp.pool::text from random_spins sp where sp.order_id = 'kp_2' limit 1));

-- Крутит другой (Тимлид, ОС заказа): выпадает тот же, ответ как всегда.
select tst.run('BO', format($q$select random_picks_set('BW', 'kw_%s', 'BE')$q$, g)) from generate_series(1, 8) g;
select tst.expect('крутит Тимлид', (select string_agg(tst.pdraw('BTL', 'kw_' || g), ',') from generate_series(1, 3) g), 'BE,BE,BE');
select tst.expect('крутит ОС заказа', (select string_agg(tst.pdraw('BB', 'kw_' || g), ',') from generate_series(4, 6) g), 'BE,BE,BE');
select tst.expect('ответ броска — без следов', tst.jval('BTL', $q$select (select string_agg(k, ',' order by k) from jsonb_object_keys(random_draw('BW', 'kw_7', 'x', '[{"uid":"BR"},{"uid":"BE"}]', null, 'T')) k)$q$), 'assigned,id,order,winner');
select tst.expect('в самом заказе следов нет', (select (data::text ~ 'pick')::text from work_orders where workspace_id = 'BW' and id = 'kw_7'), 'false');
select tst.expect('выбранного нет в колесе — выпал другой', (tst.pdraw('BO', 'kw_8', '[{"uid":"BR"},{"uid":"BK"}]') in ('BR','BK'))::text, 'true');

-- Без выбора — случайно, как раньше.
select tst.expect('без выбора выпадают все', (select count(distinct tst.pdraw('BO', 'kq_' || g))::text from generate_series(1, 40) g), '4');

-- Запрет и ×0 выбор Owner перекрывает; снятие; отмена; переназначение.
select tst.px('kz', 9);
select tst.run('BO', $q$select random_blocks_set('BW', '{"BB":["BR"]}')$q$);
select tst.run('BO', $q$select random_picks_set('BW', 'kz_1', 'BR')$q$);
select tst.expect('выбор сильнее запрета', tst.pdraw('BO', 'kz_1'), 'BR');
select tst.run('BO', $q$select random_picks_set('BW', 'kz_2', 'BR')$q$);
select tst.run('BO', $q$select random_picks_set('BW', 'kz_2', null)$q$);
select tst.expect('снят — запрет снова действует', (tst.pdraw('BO', 'kz_2') <> 'BR')::text, 'true');
select tst.run('BO', $q$select random_picks_set('BW', 'kz_3', 'BE')$q$);
update work_orders set status = 'cancelled', data = data || '{"status":"cancelled"}' where workspace_id = 'BW' and id = 'kz_3';
select tst.expect('заказ отменили — выбор стёрт', (select count(*)::text from random_picks where order_id = 'kz_3'), '0');
select tst.run('BO', $q$select random_picks_set('BW', 'kz_4', 'BE')$q$);
update work_orders set data = data || '{"note":"x"}' where workspace_id = 'BW' and id = 'kz_4';
select tst.expect('правка заказа выбор не трогает', (select uid from random_picks where order_id = 'kz_4'), 'BE');
select tst.expect('выданному заказу не поставить', tst.jval('BO', $q$select random_picks_set('BW', 'kz_1', 'BE')::text$q$), 'error:P0002');
select tst.expect('чужому человеку не поставить', tst.jval('BO', $q$select random_picks_set('BW', 'kz_5', 'nobody')::text$q$), 'error:22023');
\ir ../migrations/20261077_random_picks.sql
select tst.expect('повторный накат: выбор и список на месте', tst.jval('BO', $q$select random_picks_get('BW')::text$q$), '{"list": ["BO", "BK", "BR"], "picks": {"kz_4": "BE"}}');

select label, got from tst.results where not ok;
select format('ПРОВЕРОК (выбор Owner): %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
