-- Проверки 20261069_random_blocks_os.sql: запрет действует на заказы ОС, даже
-- если их завёл другой человек. После desk_rows_rls.sql и random_blocks.sql
-- (хелперы tst.jval/jerr, workspace BW). BA — ОС «Аяулым», BR/BE под запретом.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
truncate tst.results;
\ir ../migrations/20261069_random_blocks_os.sql
update public.rows_members set os_nick_value = 'nick_ba' where workspace_id = 'BW' and uid = 'BA';
update public.rows_members set os_nick_value = 'nick_bb' where workspace_id = 'BW' and uid = 'BB';
insert into public.people (workspace_id, id, nick, nick_lower, roles, uid, aliases)
  values ('BW', 'p_ba', 'Аяулым', 'аяулым', '{os}', 'BA', '{old_ba}') on conflict do nothing;
select tst.run('BO', $q$select random_blocks_set('BW', '{"BA":["BR","BE"]}')$q$);

create or replace function tst.bx(id text, author text, extra jsonb) returns void language sql as $$
  insert into public.work_orders (workspace_id, id, status, created_by, assigned_uid, data, created_at, updated_at)
  values ('BW', id, 'open', author, null, jsonb_build_object('title', id, 'createdBy', author) || extra, 1, 1);
$$;
select tst.bx('n_' || g, 'BTL', '{"osValue":"nick_ba"}') from generate_series(1, 60) g;
select tst.bx('o_' || g, 'BO', '{"osValue":"nick_ba"}') from generate_series(1, 60) g;
select tst.bx('a_' || g, 'BTL', '{"osValue":" old_ba "}') from generate_series(1, 40) g;
select tst.bx('s_' || g, 'BO', '{"osValue":"","osSource":{"pageId":"osdesk_BA","tabId":null,"rowId":"r"}}') from generate_series(1, 40) g;
select tst.bx('b_' || g, 'BTL', '{"osValue":"nick_bb"}') from generate_series(1, 60) g;
select tst.bx('e_' || g, 'BTL', '{"osValue":""}') from generate_series(1, 60) g;

create or replace function tst.bdraw(who text, pre text, n int) returns text[] language sql as $$
  select array_agg(tst.jval(who, format($q$select random_draw('BW', '%s_%s', 'x', '[{"uid":"BR"},{"uid":"BE"},{"uid":"BK"}]', null, 'x') ->> 'winner'$q$, pre, g))) from generate_series(1, n) g;
$$;
-- Не-Owner — не чаще 30 бросков за 10 минут, поэтому Тимлид крутит 5.
select tst.expect('завёл Тимлид, ОС — Аяулым, крутит Тимлид: только BK', (select array_agg(distinct w)::text from unnest(tst.bdraw('BTL', 'n', 5)) w), '{BK}');
select tst.expect('завёл Owner, ОС — Аяулым: только BK', (select array_agg(distinct w)::text from unnest(tst.bdraw('BO', 'o', 60)) w), '{BK}');
select tst.expect('прежний ник Аяулым (псевдоним): только BK', (select array_agg(distinct w)::text from unnest(tst.bdraw('BO', 'a', 40)) w), '{BK}');
select tst.expect('заказ со стола ОС Аяулым: только BK', (select array_agg(distinct w)::text from unnest(tst.bdraw('BO', 's', 40)) w), '{BK}');
select tst.expect('ОС другой: выпадают все', (select array_agg(distinct w order by w)::text from unnest(tst.bdraw('BO', 'b', 60)) w), '{BE,BK,BR}');
select tst.expect('ОС не указан: выпадают все', (select array_agg(distinct w order by w)::text from unnest(tst.bdraw('BO', 'e', 60)) w), '{BE,BK,BR}');
-- «Переназначить» — тот же запрет.
select tst.bx('r_' || g, 'BTL', '{"osValue":"nick_ba"}') from generate_series(1, 40) g;
update public.work_orders set status = 'assigned', assigned_uid = 'BB', data = data || '{"status":"assigned","assignedUid":"BB"}' where workspace_id = 'BW' and id like 'r\_%';
select tst.expect('переназначение: только BK',
  (select array_agg(distinct tst.jval('BO', format($q$select random_redraw('BW', 'r_%s', 'BB', 'x', '[{"uid":"BR"},{"uid":"BE"},{"uid":"BK"}]', null, 'x') ->> 'winner'$q$, g)))::text from generate_series(1, 40) g), '{BK}');
select tst.bx('z_1', 'BTL', '{"osValue":"nick_ba"}');
select tst.expect('только запрещённые: у Тимлида нейтральный отказ',
  tst.jerr('BTL', $q$select random_draw('BW', 'z_1', 'x', '[{"uid":"BR"}]', null, 'x')::text$q$), 'P0001|random_draw: «Рандом» сейчас недоступен|unavailable');

select label, got from tst.results where not ok;
select format('ПРОВЕРОК (запреты по ОС): %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
