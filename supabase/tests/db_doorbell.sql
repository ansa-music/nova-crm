-- =====================================================================
-- Проверки 20261059_db_doorbell.sql: «звонок из базы».
-- Запускать ПОСЛЕ desk_rows_rls.sql (хелперы tst.*, workspace W с Owner O и
-- столом P1) на ЛОКАЛЬНОЙ базе: файл заводит заглушку realtime.send и
-- отказывается работать, если функция уже есть и она не наша заглушка.
--
-- Что проверяем:
--   0. без realtime.send любая запись во все таблицы проходит (звонок — no-op);
--   1. с заглушкой: insert / update / delete каждой таблицы — РОВНО один
--      звонок на оператор, тема та, что слушает клиент (солёная / прежняя),
--      событие `ring`, private = false, в payload только from/rid(/tabs);
--   2. пачка строк одним оператором — один звонок; два оператора в одной
--      транзакции — один; оператор без строк — ни одного;
--   3. desk_rows: `tabs` — id вкладок, по звонку на стол;
--   4. сломанный realtime.send не роняет запись; откаченная запись не звонит;
--   5. anon не может звонить сам (функции закрыты), а запись anon звонит.
-- Итог — строка «ПРОВЕРОК: N, ПРОВАЛЕНО: 0».
-- =====================================================================
\set ON_ERROR_STOP 1
set client_min_messages = warning;
truncate tst.results;

do $$
begin
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null
     and obj_description(to_regprocedure('realtime.send(jsonb,text,text,boolean)'), 'pg_proc') is distinct from 'nova-test-stub' then
    raise exception 'db_doorbell.sql: realtime.send уже есть и это не тестовая заглушка — не запускать на настоящем Supabase';
  end if;
end $$;
drop function if exists realtime.send(jsonb, text, text, boolean);

-- Соль годная у WDB, негодная у WDB2 (звонок идёт в прежнюю тему).
insert into public.rows_workspaces (workspace_id, owner_id, live, ring_salt)
values ('WDB', 'DO', true, 'abcdef0123456789abcdef0123456789') on conflict (workspace_id) do update set ring_salt = excluded.ring_salt;
insert into public.rows_workspaces (workspace_id, owner_id, live, ring_salt)
values ('WDB2', 'DO2', true, 'not-a-salt') on conflict (workspace_id) do update set ring_salt = excluded.ring_salt;

-- Случаи: таблица, хвост темы, вставка (две строки — проверка «пачка = один
-- звонок»), правка, удаление. Значение-маяк 'СЕКРЕТ' лежит в данных строк:
-- его не должно быть в звонке.
create temp table dbr_case (n serial, tbl text, tail text, ins text, upd text, del text);
grant all on dbr_case to anon;
insert into dbr_case (tbl, tail, ins, upd, del) values
  ('work_orders', 'orders',
   $q$insert into public.work_orders (workspace_id, id, status, created_by, data, created_at, updated_at) values ('WDB','o1','open','u','{"c":"СЕКРЕТ"}',1,1), ('WDB','o2','open','u','{}',1,1)$q$,
   $q$update public.work_orders set data = '{"c":"СЕКРЕТ2"}' where workspace_id = 'WDB'$q$,
   $q$delete from public.work_orders where workspace_id = 'WDB'$q$),
  ('order_requests', 'orderreq',
   $q$insert into public.order_requests (workspace_id, id, tech_uid, os_uid, state, data, created_at) values ('WDB','q1','t','o','pending','{"c":"СЕКРЕТ"}',1), ('WDB','q2','t','o','pending','{}',1)$q$,
   $q$update public.order_requests set state = 'approved' where workspace_id = 'WDB'$q$,
   $q$delete from public.order_requests where workspace_id = 'WDB'$q$),
  ('os_orders', 'osorders',
   $q$insert into public.os_orders (workspace_id, page_id, os_value, responsible_uid, month_key, sub_page_id) values ('WDB','p1','СЕКРЕТ','u','2026-12','s'), ('WDB','p2','Ник','u','2026-12','s')$q$,
   $q$update public.os_orders set orders = '[{"rowId":"r1"}]' where workspace_id = 'WDB'$q$,
   $q$delete from public.os_orders where workspace_id = 'WDB'$q$),
  ('notifications', 'notif',
   $q$insert into public.notifications (workspace_id, id, target_uid, from_uid, title, created_at) values ('WDB','n1','t','f','СЕКРЕТ',1), ('WDB','n2','t','f','',1)$q$,
   $q$update public.notifications set read = true where workspace_id = 'WDB'$q$,
   $q$delete from public.notifications where workspace_id = 'WDB'$q$),
  ('chat_messages', 'chat',
   $q$insert into public.chat_messages (workspace_id, id, kind, thread, author_uid, created_at) values ('WDB','c1','ws','СЕКРЕТ','a',1), ('WDB','c2','ws','t','a',1)$q$,
   $q$update public.chat_messages set text = 'x' where workspace_id = 'WDB'$q$,
   $q$delete from public.chat_messages where workspace_id = 'WDB'$q$),
  ('desk_loads', 'deskloads',
   $q$insert into public.desk_loads (workspace_id, page_id, responsible_uid, month_key, sub_page_id, data) values ('WDB','p1','u','2026-12','s','{"c":"СЕКРЕТ"}'), ('WDB','p2','u','2026-12','s','{}')$q$,
   $q$update public.desk_loads set data = '{"total":1}' where workspace_id = 'WDB'$q$,
   $q$delete from public.desk_loads where workspace_id = 'WDB'$q$),
  ('desk_load_history', 'deskloads',
   $q$insert into public.desk_load_history (workspace_id, page_id, month_key, data) values ('WDB','p1','2026-11','{"c":"СЕКРЕТ"}'), ('WDB','p2','2026-11','{}')$q$,
   $q$update public.desk_load_history set data = '{"total":1}' where workspace_id = 'WDB'$q$,
   $q$delete from public.desk_load_history where workspace_id = 'WDB'$q$),
  ('os_dispatch_log', 'osdispatch',
   $q$insert into public.os_dispatch_log (workspace_id, id, kind, os_uid, client, created_at) values ('WDB','d1','assign','o','СЕКРЕТ',1), ('WDB','d2','assign','o','',1)$q$,
   $q$update public.os_dispatch_log set client = 'x' where workspace_id = 'WDB'$q$,
   $q$delete from public.os_dispatch_log where workspace_id = 'WDB'$q$),
  ('order_ratings', 'ratings',
   $q$insert into public.order_ratings (workspace_id, page_id, row_id, os_uid, tech_uid, score, month_key, created_at, updated_at) values ('WDB','p1','СЕКРЕТ','o','t',7,'2026-12',1,1), ('WDB','p1','r2','o','t',8,'2026-12',1,1)$q$,
   $q$update public.order_ratings set score = 9 where workspace_id = 'WDB'$q$,
   $q$delete from public.order_ratings where workspace_id = 'WDB'$q$),
  ('history_log', 'history',
   $q$insert into public.history_log (workspace_id, id, user_id, ts, created_at, page_name) values ('WDB','h1','u',1,1,'СЕКРЕТ'), ('WDB','h2','u',1,1,'')$q$,
   $q$update public.history_log set page_name = 'x' where workspace_id = 'WDB'$q$,
   $q$delete from public.history_log where workspace_id = 'WDB'$q$),
  ('schedule_docs', 'schedule',
   $q$insert into public.schedule_docs (workspace_id, kind, id, data) values ('WDB','month','m1','{"c":"СЕКРЕТ"}'), ('WDB','month','m2','{}')$q$,
   $q$update public.schedule_docs set data = '{}' where workspace_id = 'WDB'$q$,
   $q$delete from public.schedule_docs where workspace_id = 'WDB'$q$),
  ('announcement_docs', 'ann',
   $q$insert into public.announcement_docs (workspace_id, kind, id, data) values ('WDB','ann','a1','{"c":"СЕКРЕТ"}'), ('WDB','ann','a2','{}')$q$,
   $q$update public.announcement_docs set data = '{}' where workspace_id = 'WDB'$q$,
   $q$delete from public.announcement_docs where workspace_id = 'WDB'$q$),
  ('grok_docs', 'grok',
   $q$insert into public.grok_docs (workspace_id, kind, id, data) values ('WDB','account','g1','{"c":"СЕКРЕТ"}'), ('WDB','account','g2','{}')$q$,
   $q$update public.grok_docs set data = '{}' where workspace_id = 'WDB'$q$,
   $q$delete from public.grok_docs where workspace_id = 'WDB'$q$),
  ('personal_docs', 'personal',
   $q$insert into public.personal_docs (workspace_id, kind, id, page_id, zone_uid, data) values ('WDB','note','pn1','p1','u','{"c":"СЕКРЕТ"}'), ('WDB','note','pn2','p1','u','{}')$q$,
   $q$update public.personal_docs set data = '{}' where workspace_id = 'WDB'$q$,
   $q$delete from public.personal_docs where workspace_id = 'WDB'$q$),
  ('access_docs', 'access',
   $q$insert into public.access_docs (workspace_id, kind, id, data) values ('WDB','viewreq','v1','{"c":"СЕКРЕТ"}'), ('WDB','viewreq','v2','{}')$q$,
   $q$update public.access_docs set data = '{}' where workspace_id = 'WDB'$q$,
   $q$delete from public.access_docs where workspace_id = 'WDB'$q$),
  ('core_docs', 'core',
   $q$insert into public.core_docs (workspace_id, kind, id, data) values ('WDB','page','cp1','{"c":"СЕКРЕТ"}'), ('WDB','page','cp2','{}')$q$,
   $q$update public.core_docs set data = '{}' where workspace_id = 'WDB'$q$,
   $q$delete from public.core_docs where workspace_id = 'WDB'$q$),
  ('desk_rows', null,
   $q$insert into public.desk_rows (workspace_id, page_id, tab_id, id, cells, created_at, updated_at) values ('WDB','P9','','r1','{"c":"СЕКРЕТ"}',1,1), ('WDB','P9','month-2026-12','r2','{}',1,1)$q$,
   $q$update public.desk_rows set cells = '{"c":"СЕКРЕТ2"}' where workspace_id = 'WDB' and page_id = 'P9'$q$,
   $q$delete from public.desk_rows where workspace_id = 'WDB' and page_id = 'P9'$q$);

-- Выполнить sql суперпользователем и ОТКАТИТЬ: 'ok' / 'error:<код>'.
create or replace function tst.db_try(sql text) returns text language plpgsql as $$
declare res text;
begin
  begin
    execute sql;
    res := 'ok:1';
    raise exception using errcode = 'P0001', message = '__rollback__';
  exception when others then
    if sqlerrm <> '__rollback__' then res := 'error:' || sqlstate || ' ' || left(sqlerrm, 80); end if;
  end;
  return res;
end;
$$;

-- ---------------------------------------------------------------------
-- 0. Без realtime.send — все записи проходят, звонок молчит.
-- ---------------------------------------------------------------------
select tst.expect('нет realtime.send', (to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null)::text, 'true');
select tst.expect(format('без realtime.send: %s insert+update+delete проходят', c.tbl),
  tst.db_try(c.ins || '; ' || c.upd || '; ' || c.del), 'ok')
from dbr_case c order by c.n;
select tst.expect('без realtime.send: nova_db_ring_send — тихий no-op',
  tst.db_try($q$select public.nova_db_ring_send('WDB', 'nova', 'orders')$q$), 'ok');

-- ---------------------------------------------------------------------
-- 1. Заглушка realtime.send: записывает звонки.
-- ---------------------------------------------------------------------
create schema if not exists realtime;
create table if not exists realtime.test_sent (n serial, topic text, event text, payload jsonb, private boolean);
create or replace function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void
language plpgsql as $$
begin
  insert into realtime.test_sent (topic, event, payload, private) values (topic, event, payload, private);
end;
$$;
comment on function realtime.send(jsonb, text, text, boolean) is 'nova-test-stub';

-- Выполнить sql (суперпользователем, БЕЗ отката) как отдельную «транзакцию»:
-- отметка «уже звонили» сбрасывается — в psql каждый оператор и так своя
-- транзакция, а PGlite гонит файл одной. Ответ — звонки через ' ; '.
create or replace function tst.rings(sql text) returns text language plpgsql as $$
declare res text;
begin
  delete from realtime.test_sent;
  perform set_config('nova.db_ring_sent', '', true);
  begin
    execute sql;
  exception when others then
    return 'error:' || sqlstate || ' ' || left(sqlerrm, 80);
  end;
  select coalesce(string_agg(s.event || ' ' || s.topic || ' ' || (s.payload - 'rid')::text, ' ; ' order by s.n), '')
    into res from realtime.test_sent s;
  return res;
end;
$$;
-- Сколько звонков в последнем tst.rings и чисты ли они: private=false,
-- только ключи from/rid/tabs, rid вида db.<xid>.<хеш>, нет маяка данных.
create or replace function tst.rings_clean() returns text language sql as $$
  select count(*)::text || ':' || coalesce(bool_and(
      s.private = false
      and s.event = 'ring'
      and s.payload ->> 'from' = 'db'
      and s.payload ->> 'rid' ~ '^db\.[0-9]+\.[0-9a-f]{12}$'
      and not exists (select 1 from jsonb_object_keys(s.payload) k where k not in ('from', 'rid', 'tabs'))
      and s.payload::text not like '%СЕКРЕТ%'
    ), true)::text
  from realtime.test_sent s
$$;

-- Тема, которую слушает клиент (ringSalt.ts → saltedTopic).
create or replace function tst.topic_of(c_tail text) returns text language sql as $$
  select 'nova:WDB~abcdef0123456789abcdef0123456789:' || c_tail
$$;

create temp table dbr_got (n int, step text, got text, clean text);
do $$
declare c record;
begin
  for c in select * from dbr_case where tail is not null order by n loop
    insert into dbr_got values (c.n, 'ins', tst.rings(c.ins), tst.rings_clean());
    insert into dbr_got values (c.n, 'upd', tst.rings(c.upd), tst.rings_clean());
    insert into dbr_got values (c.n, 'del', tst.rings(c.del), tst.rings_clean());
  end loop;
end $$;

select tst.expect(format('%s %s → один звонок в %s', c.tbl, g.step, c.tail),
  g.got, 'ring ' || tst.topic_of(c.tail) || ' {"from": "db"}')
from dbr_got g join dbr_case c on c.n = g.n order by c.n, g.step;
select tst.expect(format('%s %s → звонок чистый (private=false, без данных)', c.tbl, g.step), g.clean, '1:true')
from dbr_got g join dbr_case c on c.n = g.n order by c.n, g.step;

-- ---------------------------------------------------------------------
-- 2. Пачки и транзакции.
-- ---------------------------------------------------------------------
select tst.expect('два оператора в одной транзакции → один звонок',
  tst.rings($q$
    insert into public.work_orders (workspace_id, id, status, created_by, data, created_at, updated_at) values ('WDB','t1','open','u','{}',1,1);
    update public.work_orders set status = 'assigned' where workspace_id = 'WDB' and id = 't1';
    delete from public.work_orders where workspace_id = 'WDB' and id = 't1'$q$),
  'ring ' || tst.topic_of('orders') || ' {"from": "db"}');
select tst.expect('оператор без строк → без звонка',
  tst.rings($q$update public.work_orders set status = 'open' where workspace_id = 'WDB' and id = 'нет-такого'$q$), '');
select tst.expect('upsert (insert … on conflict do update) → один звонок',
  tst.rings($q$
    insert into public.notifications (workspace_id, id, target_uid, from_uid, created_at) values ('WDB','u1','t','f',1);
    insert into public.notifications (workspace_id, id, target_uid, from_uid, created_at) values ('WDB','u1','t','f',2), ('WDB','u2','t','f',2)
      on conflict (workspace_id, id) do update set read = true$q$),
  'ring ' || tst.topic_of('notif') || ' {"from": "db"}');
select tst.expect('разные таблицы с одной темой (desk_loads + history) в транзакции → один звонок',
  tst.rings($q$
    insert into public.desk_loads (workspace_id, page_id, responsible_uid, month_key, sub_page_id) values ('WDB','pz','u','2026-12','s');
    insert into public.desk_load_history (workspace_id, page_id, month_key) values ('WDB','pz','2026-11')$q$),
  'ring ' || tst.topic_of('deskloads') || ' {"from": "db"}');
select tst.expect('два workspace одним оператором → по звонку каждому (у WDB2 соль негодная — прежняя тема)',
  tst.rings($q$
    insert into public.chat_messages (workspace_id, id, kind, thread, author_uid, created_at) values ('WDB','x1','ws','t','a',1), ('WDB2','x1','ws','t','a',1)$q$),
  'ring ' || tst.topic_of('chat') || ' {"from": "db"} ; ring nova:WDB2:chat {"from": "db"}');
select tst.expect('у WDB2 звонок тоже чистый', tst.rings_clean(), '2:true');

-- ---------------------------------------------------------------------
-- 3. desk_rows: тема стола и вкладки.
-- ---------------------------------------------------------------------
select tst.expect('desk_rows: insert двух вкладок одного стола → один звонок с обеими',
  tst.rings((select ins from dbr_case where tbl = 'desk_rows')),
  'ring rows-ring:WDB~abcdef0123456789abcdef0123456789:P9 {"from": "db", "tabs": ["", "month-2026-12"]}');
select tst.expect('desk_rows insert: звонок чистый', tst.rings_clean(), '1:true');
select tst.expect('desk_rows: update → один звонок',
  tst.rings((select upd from dbr_case where tbl = 'desk_rows')),
  'ring rows-ring:WDB~abcdef0123456789abcdef0123456789:P9 {"from": "db", "tabs": ["", "month-2026-12"]}');
select tst.expect('desk_rows update: звонок чистый (маяка из cells нет)', tst.rings_clean(), '1:true');
select tst.expect('desk_rows: два стола одним оператором → по звонку на стол',
  tst.rings($q$insert into public.desk_rows (workspace_id, page_id, tab_id, id, created_at, updated_at) values ('WDB','PA','','a',1,1), ('WDB','PB','t1','b',1,1)$q$),
  'ring rows-ring:WDB~abcdef0123456789abcdef0123456789:PA {"from": "db", "tabs": [""]} ; ring rows-ring:WDB~abcdef0123456789abcdef0123456789:PB {"from": "db", "tabs": ["t1"]}');
select tst.expect('desk_rows: в той же транзакции та же вкладка второй раз не звонит, новая — звонит только о себе',
  tst.rings($q$
    update public.desk_rows set height = 40 where workspace_id = 'WDB' and page_id = 'PA';
    update public.desk_rows set height = 41 where workspace_id = 'WDB' and page_id = 'PA';
    insert into public.desk_rows (workspace_id, page_id, tab_id, id, created_at, updated_at) values ('WDB','PA','t2','c',1,1)$q$),
  'ring rows-ring:WDB~abcdef0123456789abcdef0123456789:PA {"from": "db", "tabs": [""]} ; ring rows-ring:WDB~abcdef0123456789abcdef0123456789:PA {"from": "db", "tabs": ["t2"]}');
select tst.expect('desk_rows: delete → звонок',
  tst.rings((select del from dbr_case where tbl = 'desk_rows') || $q$; delete from public.desk_rows where workspace_id = 'WDB' and page_id in ('PA','PB')$q$),
  'ring rows-ring:WDB~abcdef0123456789abcdef0123456789:P9 {"from": "db", "tabs": ["", "month-2026-12"]} ; '
  || 'ring rows-ring:WDB~abcdef0123456789abcdef0123456789:PA {"from": "db", "tabs": ["", "t2"]} ; '
  || 'ring rows-ring:WDB~abcdef0123456789abcdef0123456789:PB {"from": "db", "tabs": ["t1"]}');
select tst.expect('правка, которую BEFORE-триггер отменил (return null), — без звонка',
  tst.rings($q$
    insert into public.notifications (workspace_id, id, target_uid, from_uid, created_at) values ('WDB','nn','t','f',1);
    select set_config('nova.db_ring_sent', '', true);
    delete from realtime.test_sent;
    update public.notifications set read = false where workspace_id = 'WDB' and id = 'nn'$q$), '');

-- ---------------------------------------------------------------------
-- 4. Сбой звонка не роняет запись; откаченная запись не звонит.
-- ---------------------------------------------------------------------
select tst.expect('оператор, упавший на проверке, — без звонка',
  tst.rings($q$
    do $d$ begin
      insert into public.work_orders (workspace_id, id, status, created_by, data, created_at, updated_at) values ('WDB','bad','НЕТ','u','{}',1,1);
    exception when others then null; end $d$$q$), '');

create or replace function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void
language plpgsql as $$
begin
  insert into realtime.test_sent (topic, event, payload, private) values (topic, 'BROKEN', payload, private);
  raise exception 'realtime упал';
end;
$$;
comment on function realtime.send(jsonb, text, text, boolean) is 'nova-test-stub';
select tst.expect('realtime.send падает → запись без ошибки, следов звонка нет',
  tst.rings($q$insert into public.work_orders (workspace_id, id, status, created_by, data, created_at, updated_at) values ('WDB','b1','open','u','{}',1,1)$q$), '');
select tst.expect('…и строка записана',
  (select count(*)::text from public.work_orders where workspace_id = 'WDB' and id = 'b1'), '1');
select tst.expect('realtime.send падает → desk_rows пишутся',
  tst.db_try($q$insert into public.desk_rows (workspace_id, page_id, tab_id, id, created_at, updated_at) values ('WDB','PX','','x',1,1)$q$), 'ok');

-- Звонок сменил сигнатуру (другая версия Realtime) — тоже тихо.
drop function realtime.send(jsonb, text, text, boolean);
create or replace function realtime.send(payload jsonb, event text, topic text) returns void language sql as $$ select $$;
select tst.expect('realtime.send с другой сигнатурой → запись проходит без звонка',
  tst.db_try($q$insert into public.work_orders (workspace_id, id, status, created_by, data, created_at, updated_at) values ('WDB','b2','open','u','{}',1,1)$q$), 'ok');
drop function realtime.send(jsonb, text, text);

-- Снова рабочая заглушка.
create or replace function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void
language plpgsql as $$
begin
  insert into realtime.test_sent (topic, event, payload, private) values (topic, event, payload, private);
end;
$$;
comment on function realtime.send(jsonb, text, text, boolean) is 'nova-test-stub';
grant usage on schema realtime to anon;

-- ---------------------------------------------------------------------
-- 5. Права: позвонить напрямую нельзя; запись участника (anon + токен) звонит.
-- ---------------------------------------------------------------------
select tst.expect('anon-ключ не вызывает nova_db_ring_send',
  tst.try('__anon_key__', $q$select public.nova_db_ring_send('WDB', 'nova', 'orders')$q$), 'deny:42501');
select tst.expect('участник не вызывает nova_db_ring_send',
  tst.try('O', $q$select public.nova_db_ring_send('W', 'nova', 'orders')$q$), 'deny:42501');
select tst.expect('участник не вызывает nova_db_ring_mark',
  tst.try('O', $q$select public.nova_db_ring_mark('x')$q$), 'deny:42501');
select tst.expect('участник не вызывает desk_rows_db_ring_page',
  tst.try('O', $q$select public.desk_rows_db_ring_page('W', 'P1', array[''])$q$), 'deny:42501');

delete from realtime.test_sent;
select set_config('nova.db_ring_sent', '', false);
select tst.run('O', $q$insert into desk_rows (workspace_id, page_id, tab_id, id, cells, created_at, updated_at) values ('W','P1','','dbring1','{"c":"СЕКРЕТ"}',1,1)$q$);
select tst.expect('Owner пишет строку своим токеном → звонок базы в тему стола',
  (select string_agg(s.event || ' ' || s.topic || ' ' || (s.payload - 'rid')::text, ' ; ' order by s.n) from realtime.test_sent s),
  'ring rows-ring:W~' || (select ring_salt from public.rows_workspaces where workspace_id = 'W') || ':P1 {"from": "db", "tabs": [""]}');
select tst.expect('…и звонок чистый', tst.rings_clean(), '1:true');
select set_config('nova.db_ring_sent', '', false);

-- ---------------------------------------------------------------------
-- 6. Повторный накат файла — те же триггеры, без дублей.
-- ---------------------------------------------------------------------
\ir ../migrations/20261059_db_doorbell.sql
select tst.expect('после наката у каждой таблицы ровно три триггера звонка',
  (select string_agg(distinct cnt::text, ',') from (
     select c.tbl, (select count(*) from pg_trigger t
                    where t.tgrelid = ('public.' || c.tbl)::regclass and t.tgname like '%\_db\_ring\_%') as cnt
     from dbr_case c) q), '3');
select tst.expect('триггеры звонка — AFTER, уровня оператора',
  (select bool_and((t.tgtype & 1) = 0 and (t.tgtype & 2) = 0)::text from pg_trigger t where t.tgname like '%\_db\_ring\_%'), 'true');

-- Уборка: тестовые строки и заглушка.
delete from public.desk_rows where workspace_id = 'W' and id = 'dbring1';
delete from public.rows_workspaces where workspace_id in ('WDB', 'WDB2');
drop function if exists realtime.send(jsonb, text, text, boolean);
drop table if exists realtime.test_sent;

select format('ПРОВЕРОК: %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
select n, label, got from tst.results where not ok order by n;
