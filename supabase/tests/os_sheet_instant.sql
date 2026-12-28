-- Проверки 20261083_os_sheet_instant.sql: правка строки сразу, полная передача
-- её не затирает. Запускать ПОСЛЕ desk_rows_rls.sql (хелперы tst.*) на базе со
-- всеми миграциями. Имена и номера вымышленные.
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
insert into public.rows_workspaces (workspace_id, owner_id, live) values ('WIN', 'IO', true), ('WIN2', 'IO2', true);
insert into public.rows_members (workspace_id, uid, role, extra_roles) values ('WIN', 'IO', 'owner', '{}'), ('WIN', 'IS', 'os', '{}');
insert into public.os_sheet (workspace_id, token, source) values ('WIN', repeat('e', 64), 'SheetINSTANT'), ('WIN2', repeat('f', 64), 'SheetOTHER12');

create temp table i_v (k text primary key, v jsonb);
grant all on i_v to anon;
insert into i_v values ('rows', '[["Имя","Дата","Номер","Комментарий","Статус"],["К1","01.12.2026","701","","В работе"],["К2","02.12.2026","702","","В работе"],["К3","03.12.2026","703","","В работе"]]');
create or replace function tst.i_push(more jsonb default '{}', tok text default repeat('e', 64)) returns text language sql as $$
  select tst.val('__anon_key__', format($q$select os_sheet_push('WIN', %L, 'SheetINSTANT', %L::jsonb || jsonb_build_object('v', 3, 'id', 'SheetINSTANT', 'title', 'Данные', 'sheets', '["Декабрь оформление"]'::jsonb,
    'tabs', jsonb_build_array(jsonb_build_object('name', 'Декабрь оформление', 'gid', 1, 'hdr', 1, 'cols', '[{"k":"t"},{"k":"t"},{"k":"t"},{"k":"t"},{"k":"t"}]'::jsonb,
      'st', '{}'::jsonb, 's', '[[],["a"],["a"],["a"]]'::jsonb, 'fx', '[null,[4],null,null]'::jsonb, 'rows', (select v from i_v where k = 'rows'))))) - 'ok' - 'pick' - 'acked' - 'pending'$q$, tok, more)) $$;
create or replace function tst.i_patch(rows text, near text default '[]', tab text default 'Декабрь оформление', tok text default repeat('e', 64), src text default 'SheetINSTANT', ws text default 'WIN') returns text language sql as $$
  select tst.val('__anon_key__', format($q$select os_sheet_patch(%L, %L, %L, %L, %L::jsonb, %L::jsonb, 'sheet.1.2') - 'ok'$q$, ws, tok, src, tab, rows, near)) $$;
create or replace function tst.i_row(n int) returns text language sql as $$
  select concat_ws(' ', o.cells ->> 0, o.cells ->> 3, o.cells ->> 4, o.styles, o.fx, 'v' || o.ver) from public.os_sheet_rows o where o.workspace_id = 'WIN' and o.r = n $$;

select tst.expect('листов ещё нет — передать целиком', tst.i_patch('[{"r":1,"c":["К1","01.12.2026","701","","Готово"]}]'), '{"full": true}');
select tst.expect('присылка', tst.i_push(), '{"ver": 1, "changed": true, "skipped": 0}');
select tst.expect('правка строки', tst.i_patch('[{"r":1,"c":["К1","01.12.2026","701","","Готово"]}]', '[{"r":0,"c":["Имя","Дата","Номер","Комментарий"]},{"r":2,"c":["К2","02.12.2026","702",""]}]'), '{"n": 4, "ver": 2, "changed": true}');
select tst.expect('значение новое, цвет и формулы строки прежние', tst.i_row(1), 'К1  Готово ["a"] [4] v2');
select tst.expect('соседняя строка не тронута', tst.i_row(2), 'К2  В работе ["a"] null v1');
select tst.expect('читатель получает только её', tst.val('IS', $q$select string_agg(x ->> 1, ',') from jsonb_array_elements(os_sheet_get('WIN', 1) -> 'rows') x$q$), '1');
select tst.expect('то же самое ещё раз — ничего не изменилось', tst.i_patch('[{"r":1,"c":["К1","01.12.2026","701","","Готово"]}]'), '{"n": 4, "ver": 2, "changed": false}');
select tst.expect('соседи не те — строки сдвинулись, целиком', tst.i_patch('[{"r":2,"c":["К2","02.12.2026","702","","Чужая"]}]', '[{"r":3,"c":["К2","02.12.2026","702",""]}]'), '{"full": true}');
select tst.expect('и ничего не записано', tst.i_row(2), 'К2  В работе ["a"] null v1');
select tst.expect('ниже последней строки, а там уже кто-то есть — целиком', tst.i_patch('[{"r":3,"c":["К3","03.12.2026","703","","Готово"]}]', '[{"r":4,"c":["К4","","",""]}]'), '{"full": true}');
select tst.expect('новая строка с пропуском без пустых — целиком', tst.i_patch('[{"r":5,"c":["К5","","","",""]}]'), '{"full": true}');
select tst.expect('новая строка вместе с пустой', tst.i_patch('[{"r":4,"c":["","","","",""]},{"r":5,"c":["К5","05.12.2026","705","","Новый"]}]', '[{"r":3,"c":["К3","03.12.2026","703",""]}]'), '{"n": 6, "ver": 3, "changed": true}');
select tst.expect('строк в описании листа стало больше', (select concat(meta #>> '{tabs,0,n}', ' ', meta_ver, ' ', meta_hash = md5(meta::text)) from public.os_sheet where workspace_id = 'WIN'), '6 3 t');
select tst.expect('шапка — целиком', tst.i_patch('[{"r":0,"c":["Имя клиента","Дата","Номер","Комментарий","Статус"]}]'), '{"full": true}');
select tst.expect('другое число столбцов — целиком', tst.i_patch('[{"r":1,"c":["К1","01.12.2026","701","","Готово","ещё"]}]'), '{"full": true}');
select tst.expect('лист не из Nova — целиком', tst.i_patch('[{"r":1,"c":["К1","01.12.2026","701","","Готово"]}]', '[]', 'Другой лист'), '{"full": true}');

-- Полная передача, прочитанная до этих правок (знала версию 1): в ней К1 ещё «В работе», К5 нет вовсе.
select tst.expect('старые листы правку не затёрли', tst.i_push('{"base": 1}'), '{"ver": 3, "changed": false, "skipped": 3}');
select tst.expect('К1 — новое значение', tst.i_row(1), 'К1  Готово ["a"] [4] v2');
select tst.expect('новый заказ на месте', tst.i_row(5) || (select meta #>> '{tabs,0,n}' from public.os_sheet where workspace_id = 'WIN'), 'К5  Новый [] null v36');
update i_v set v = jsonb_set(v, '{1,4}', '"Готово"') || '[["","","","",""],["К5","05.12.2026","705","","Новый"]]' where k = 'rows';
select tst.expect('листы дочитали: оставлять нечего', (tst.i_push('{"base": 3}'))::jsonb ->> 'skipped', '0');
select tst.expect('цвет новой строки догнала полная передача', tst.i_row(5), 'К5  Новый [] null v3');
select tst.i_patch('[{"r":2,"c":["К2","02.12.2026","702","","Отказ"]}]');
select tst.expect('прежний скрипт версии не знает — пишет как раньше', (tst.i_push())::jsonb ->> 'skipped', '0');
select tst.expect('и его листы главные', split_part(tst.i_row(2), ' v', 1), 'К2  В работе ["a"] null');
select tst.i_patch('[{"r":2,"c":["К2","02.12.2026","702","","Отказ"]}]');
update i_v set v = jsonb_set(v, '{2,4}', '"Отказ"') where k = 'rows';
select tst.expect('значение то же, что в правке, — это не спор', (tst.i_push('{"base": 1}'))::jsonb ->> 'skipped', '0');

-- Доступ и кривые данные.
select tst.expect('чужой ключ', tst.i_patch('[{"r":1,"c":["","","","",""]}]', '[]', 'Декабрь оформление', repeat('0', 64)), 'error:42501');
select tst.expect('ключ другой компании', tst.i_patch('[{"r":1,"c":["","","","",""]}]', '[]', 'Декабрь оформление', repeat('f', 64)), 'error:42501');
select tst.expect('другая Google-таблица', tst.i_patch('[{"r":1,"c":["","","","",""]}]', '[]', 'Декабрь оформление', repeat('e', 64), 'SheetCOPYCOPY'), 'error:42501');
select tst.expect('пусто', tst.i_patch('[]'), 'error:22023');
select tst.expect('не список', tst.i_patch('{"r":1}'), 'error:22023');
select tst.expect('ячейка — не текст', tst.i_patch('[{"r":1,"c":["К1",5,"","",""]}]'), 'error:22023');
select tst.expect('строка с минусом', tst.i_patch('[{"r":-1,"c":["","","","",""]}]'), 'error:22023');
select tst.expect('кривая версия — как без неё', (tst.i_push('{"base": "x", "rid": "''; drop"}'))::jsonb ->> 'skipped', '0');
update public.rows_workspaces set live = false where workspace_id = 'WIN';
select tst.expect('компания только на чтение', tst.i_patch('[{"r":1,"c":["","","","",""]}]'), 'error:42501');
update public.rows_workspaces set live = true where workspace_id = 'WIN';

-- Звонок открытым экранам: один, с номером скрипта; старый скрипт звонит сам.
create schema if not exists realtime;
create table if not exists realtime.i_rings (topic text, payload jsonb);
create or replace function realtime.send(payload jsonb, event text, topic text, private boolean) returns void language sql security definer as $$ insert into realtime.i_rings values (topic, payload) $$;
create or replace function tst.i_rings() returns text language plpgsql as $$
declare v text;
begin
  select string_agg(regexp_replace(topic, '~[0-9a-f]+', '~соль') || ' ' || (payload ->> 'from') || ' ' || (payload ->> 'rid'), ', ') into v from realtime.i_rings;
  delete from realtime.i_rings;
  return coalesce(v, '—');
end;
$$;
select tst.i_patch('[{"r":1,"c":["К1","01.12.2026","701","звонок","Готово"]}]');
select tst.expect('правка строки звонит', tst.i_rings(), 'nova:WIN~соль:ossheet sheet sheet.1.2');
select tst.i_patch('[{"r":1,"c":["К1","01.12.2026","701","звонок","Готово"]}]');
select tst.expect('ничего не изменилось — тишина', tst.i_rings(), '—');
select tst.i_push('{"rid": "sheet.7.7"}');
select tst.expect('полная передача звонит тем же номером, что и скрипт', tst.i_rings(), 'nova:WIN~соль:ossheet sheet sheet.7.7');
select tst.i_patch('[{"r":1,"c":["К1","01.12.2026","701","ещё","Готово"]}]');
select tst.i_rings();
select tst.i_push();
select tst.expect('без номера (старый скрипт) база молчит', tst.i_rings(), '—');
drop function realtime.send(jsonb, text, text, boolean);
drop table realtime.i_rings;

select label, got from tst.results where not ok;
select format('ПРОВЕРОК (правка таблицы сразу): %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
