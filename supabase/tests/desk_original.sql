-- Проверки «Оригинал» на столе (20261070_desk_original.sql). Запускать ПОСЛЕ
-- desk_rows_rls.sql (хелперы tst.*). Свой workspace WDO, имена вымышленные.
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

insert into public.rows_workspaces (workspace_id, owner_id, live) values ('WDO', 'DO', true), ('WDO2', 'DX', true) on conflict do nothing;
insert into public.rows_members (workspace_id, uid, role, extra_roles) values
  ('WDO', 'DO', 'owner', '{}'), ('WDO', 'DTL', 'teamlead', '{}'), ('WDO', 'DTM', 'teamlead', '{manager}'), ('WDO', 'DLP', 'leadplus', '{}'),
  ('WDO', 'T1', 'manager', '{}'), ('WDO', 'T2', 'manager', '{}'), ('WDO', 'T3', 'manager', '{}'), ('WDO', 'T4', 'manager', '{}'),
  ('WDO', 'S1', 'os', '{}'), ('WDO', 'S2', 'os', '{}'), ('WDO2', 'DX', 'owner', '{}')
on conflict do nothing;
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WDO', 'workspace', '', 'WDO', '{"techNickOptions":[{"value":"v1","label":"Сокол"},{"value":"v2","label":"Искра"},{"value":"v3","label":"Лунa"}],"responsibleOptions":[{"value":"o1","label":"Веста"}]}'),
  ('WDO', 'member', '', 'DO', '{"role":"owner"}'),
  ('WDO', 'member', '', 'T1', '{"role":"manager","techNick":"Сокол","techNickValue":"v1"}'),
  ('WDO', 'member', '', 'T2', '{"role":"manager","techNick":"Искра","techNickValue":"v2","nickname":"Сокол"}'),
  -- T3 сам назвался чужим именем: закреплённый ник у него другой.
  ('WDO', 'member', '', 'T3', '{"role":"manager","techNick":"Лунa","techNickValue":"v3","nickname":"Сокол","name":"Искра"}'),
  ('WDO', 'member', '', 'T4', '{"role":"manager","nickname":"Искра","name":"Искра"}'),
  ('WDO', 'member', '', 'S1', '{"role":"os","osNick":"Веста","osNickValue":"o1"}'),
  -- Тёзка технаря среди ОС: столбцы разные, заказы не смешиваются.
  ('WDO', 'member', '', 'S2', '{"role":"os","osNick":"Сокол","osNickValue":"o2"}')
on conflict (workspace_id, kind, parent_id, id) do update set data = excluded.data;
insert into public.rows_page_acl (workspace_id, page_id, responsible_uid, created_by, os_desk, allowed_uids) values
  ('WDO', 'p1', 'T1', 'T1', false, '{T2}'), ('WDO', 'p2', 'T2', 'T2', false, '{}'), ('WDO', 'p3', 'T3', 'T3', false, '{}'),
  ('WDO', 'p4', 'T4', 'T4', false, '{}'), ('WDO', 'osdesk_S1', 'S1', 'S1', true, '{}'), ('WDO', 'osdesk_S2', 'S2', 'S2', true, '{}'),
  ('WDO', 'p9', null, 'DO', false, '{}')
on conflict do nothing;

create temp table dor_p (k text primary key, v jsonb);
grant all on dor_p to anon;
-- «Оформление»: закреплены ТРИ строки (hdr 3) — две из них заказы; столбец 2 скрыт;
-- строка 4 спрятана фильтром. «Апсейлы» — свои названия столбцов, шапка не первой строкой.
insert into dor_p values ('a', $j${"v":1,"id":"SheetORIGINAL1","title":"Данные","sheets":["Декабрь оформление","Апсейлы ОС Декабрь","Справка"],"tabs":[
 {"name":"Декабрь оформление","gid":5,"fr":3,"fc":0,"hdr":3,"w":[120,90,130,100,80],"hc":[2],"hr":[4],"m":[[3,0,2,1]],"key":[0,1],
  "cols":[{"k":"t"},{"k":"d"},{"k":"t"},{"k":"l","o":["Веста","Сокол"]},{"k":"l","o":["Сокол","Искра"]}],"st":{"h":{"b":"#274e13"}},
  "rows":[["Имя","Дата","Секрет","Менеджер ОС "," тех"],
          ["Клиент А","01.12.2026","s1","Веста","Сокол"],
          ["Клиент Б","01.12.2026","s2","Веста","Искра"],
          ["Клиент В","02.12.2026","s3","Сокол","сокол "],
          ["Клиент Г","02.12.2026","s4","Сокол","Сокол"],
          ["Клиент Д","03.12.2026","s5","","Сокол И"],
          ["Клиент Е","03.12.2026","s6","Веста",""],
          ["Клиент Ж","04.12.2026","s7","Веста","Искра, Сокол"]],
  "s":[["h","h","h","h","h"],["","","","",""],["","","","",""],["","","","",""],["","","","",""],["","","","",""],["","","","",""],["","","","",""]],
  "fx":[null,null,null,null,null,null,null,null]},
 {"name":"Апсейлы ОС Декабрь","gid":6,"fr":0,"fc":0,"hdr":1,"w":[100,100,100],"cols":[{"k":"t"},{"k":"t"},{"k":"t"}],"key":[0],"st":{},
  "rows":[["Сводка","итого 999",""],["имя","МОС","технарь"],["Апсейл 1","Веста","Искра"],["Апсейл 2","Сокол","Сокол"]],
  "s":[["","",""],["","",""],["","",""],["","",""]],"fx":[null,null,null,null]},
 {"name":"Справка","gid":7,"fr":0,"fc":0,"hdr":1,"w":[100],"cols":[{"k":"t"}],"key":[0],"st":{},"rows":[["Заметка"],["Сокол"]],"s":[[""],[""]],"fx":[null,null]}]}$j$);

create or replace function tst.dor(uid text, page text, tail text default '') returns text language sql as $$
  select tst.val(uid, format('select (os_sheet_mine(''WDO'', %L)%s)::text', page, tail))
$$;
-- Имена клиентов листа, как их видит человек.
create or replace function tst.dor_rows(uid text, page text, tab int) returns text language sql as $$
  select tst.val(uid, format('select coalesce(string_agg(r -> 1 ->> 0, '','' order by (r ->> 0)::int), '''') from jsonb_array_elements(os_sheet_mine(''WDO'', %L) -> ''tabs'' -> %s -> ''rows'') r', page, tab))
$$;

-- ---------------------------------------------------------------------
-- До подключения.
select tst.expect('не подключено — connected false', tst.dor('T1', 'p1', '->>''connected'''), 'false');
select tst.expect('не подключено — листов нет', tst.dor('T1', 'p1', '?''tabs'''), 'false');
insert into public.os_sheet (workspace_id, token, source) values ('WDO', repeat('a', 64), 'SheetORIGINAL1');
select tst.expect('передача', tst.val('__anon_key__', $q$select os_sheet_push('WDO', repeat('a', 64), 'SheetORIGINAL1', (select v from dor_p where k = 'a')) ->> 'changed'$q$), 'true');

-- Кто открывает.
select tst.expect('посторонний — отказ', tst.dor('X', 'p1'), 'error:42501');
select tst.expect('анонимный ключ — отказ', tst.dor('__anon_key__', 'p1'), 'error:42501');
select tst.expect('Owner другой компании — отказ', tst.dor('DX', 'p1'), 'error:42501');
select tst.expect('чужой стол технаря — закрыто', tst.dor('T3', 'p1'), '{"allowed": false}');
select tst.expect('чужой стол с выданным просмотром — закрыто', tst.dor('T2', 'p1'), '{"allowed": false}');
select tst.expect('стол ОС технарю — закрыто', tst.dor('T1', 'osdesk_S1'), '{"allowed": false}');
select tst.expect('стол ОС другому ОС — закрыто', tst.dor('S2', 'osdesk_S1'), '{"allowed": false}');
select tst.expect('стол технаря ОС — закрыто', tst.dor('S1', 'p1'), '{"allowed": false}');
select tst.expect('нет такого стола — закрыто', tst.dor('DO', 'нет'), '{"allowed": false}');
select tst.expect('Owner — открыто', tst.dor('DO', 'p1', '->>''allowed'''), 'true');
select tst.expect('Тимлид+ — открыто', tst.dor('DLP', 'p1', '->>''allowed'''), 'true');
select tst.expect('Тимлид + Технарь — открыто', tst.dor('DTM', 'p1', '->>''allowed'''), 'true');
select tst.expect('Тимлид без Технаря (столы закрыты) — закрыто', tst.dor('DTL', 'p1'), '{"allowed": false}');

-- Только свои.
select tst.expect('технарь: свои, пробел, регистр, общий заказ, спрятанный фильтром', tst.dor_rows('T1', 'p1', 0), 'Клиент А,Клиент В,Клиент Г,Клиент Ж');
select tst.expect('второй технарь: свои', tst.dor_rows('T2', 'p2', 0), 'Клиент Б,Клиент Ж');
select tst.expect('апсейлы: столбец «технарь»', tst.dor_rows('T2', 'p2', 1), 'Апсейл 1');
select tst.expect('стол ОС: столбец «Менеджер ОС»', tst.dor_rows('S1', 'osdesk_S1', 0), 'Клиент А,Клиент Б,Клиент Е,Клиент Ж');
select tst.expect('стол ОС: столбец «МОС»', tst.dor_rows('S1', 'osdesk_S1', 1), 'Апсейл 1');
select tst.expect('тёзка-ОС видит заказы ОС, а не технаря', tst.dor_rows('S2', 'osdesk_S2', 0), 'Клиент В,Клиент Г');
select tst.expect('Owner на столе технаря — заказы этого технаря', tst.dor_rows('DO', 'p2', 0), 'Клиент Б,Клиент Ж');
select tst.expect('назвался чужим именем — чужого не видит', tst.dor_rows('T3', 'p3', 0) || tst.dor_rows('T3', 'p3', 1), '');
select tst.expect('ника нет, имя чужое — пусто', tst.dor_rows('T4', 'p4', 0), '');
select tst.expect('стол без ответственного — пусто', tst.dor_rows('DO', 'p9', 0), '');
select tst.expect('в ответе технаря нет чужих клиентов, сводки и скрытого столбца',
  (tst.dor('T1', 'p1') ~ 'Клиент [БДЕ]|Апсейл 1|999|"s[0-9]"|Секрет|Заметка')::text, 'false');
select tst.expect('закреплённые заказы не уехали шапкой', tst.dor('T2', 'p2', '->''tabs''->0->''head''->0'), '["Имя", "Дата", "Менеджер ОС ", " тех"]');
select tst.expect('шапка не первой строкой', tst.dor('T2', 'p2', '->''tabs''->1->''head''->0'), '["имя", "МОС", "технарь"]');
select tst.expect('лист без столбца человека — без строк', tst.dor('T1', 'p1', '->''tabs''->2'), '{"name": "Справка", "noColumn": true}');
select tst.expect('ширины — без скрытого столбца', tst.dor('T1', 'p1', '->''tabs''->0->''w'''), '[120, 90, 100, 80]');
select tst.expect('виды столбцов — без списков имён', tst.dor('T1', 'p1', '->''tabs''->0->''k'''), '["t", "d", "l", "l"]');
select tst.expect('адрес таблицы — только руководству', tst.dor('T1', 'p1', '->''source''') || '/' || tst.dor('DO', 'p1', '->>''source'''), 'null/SheetORIGINAL1');
update public.os_sheet set pulled_at = now() where workspace_id = 'WDO';
select tst.expect('стол знает и опрос скрипта, а не только передачу листов (20261071)',
  tst.val('T1', $q$select ((os_sheet_mine('WDO', 'p1', null, false)->>'pulledAt') is not null)::text$q$), 'true');
select tst.expect('кнопка: без строк', tst.val('T1', $q$select ((os_sheet_mine('WDO', 'p1', null, false)) ?| array['tabs', 'stamp'])::text$q$), 'false');

-- Отпечаток.
select tst.expect('тот же отпечаток — same без строк',
  tst.val('T1', $q$select (r ->> 'same') || (r ? 'tabs')::text from os_sheet_mine('WDO', 'p1', os_sheet_mine('WDO', 'p1') ->> 'stamp') r$q$), 'truefalse');
select tst.expect('чужой отпечаток — строки заново',
  tst.val('T1', $q$select (r ? 'same')::text || (r ? 'tabs')::text from os_sheet_mine('WDO', 'p1', os_sheet_mine('WDO', 'p1') ->> 'stamp' || 'x') r$q$), 'falsetrue');

-- Кто есть кто.
create or replace function tst.dor_as(uid text, kind text, name text, who text) returns text language sql as $$
  select tst.val(uid, format('select os_sheet_assign(''WDO'', %L, %L, %L)::text', kind, name, who))
$$;
select tst.expect('имена читает только руководство', tst.val('T1', $q$select os_sheet_names('WDO', 'tech')::text$q$), 'error:42501');
select tst.expect('ОС имена не читает', tst.val('S1', $q$select os_sheet_names('WDO', 'os')::text$q$), 'error:42501');
select tst.expect('Owner другой компании имена не читает', tst.val('DX', $q$select os_sheet_names('WDO', 'os')::text$q$), 'error:42501');
select tst.expect('анонимный ключ имена не читает', tst.val('__anon_key__', $q$select os_sheet_names('WDO', 'os')::text$q$), 'error:42501');
select tst.expect('имена технарей с числом заказов',
  tst.val('DO', $q$select string_agg(concat_ws(':', x ->> 'name', x ->> 'n', coalesce(x ->> 'uid', '-'), x ->> 'set'), ' ' order by x ->> 'name') from jsonb_array_elements(os_sheet_names('WDO', 'tech') -> 'names') x$q$),
  'Искра:3:T2:false Сокол:5:T1:false Сокол И:1:-:false');
select tst.expect('технарь сам себе имя не возьмёт', tst.dor_as('T3', 'tech', 'Сокол', 'T3'), 'error:42501');
select tst.expect('ОС имя не раздаёт', tst.dor_as('S1', 'os', 'Сокол', 'S1'), 'error:42501');
select tst.expect('Owner другой компании имя не раздаёт', tst.dor_as('DX', 'tech', 'Сокол', 'T3'), 'error:42501');
select tst.expect('анонимный ключ имя не раздаёт', tst.dor_as('__anon_key__', 'tech', 'Сокол', 'T3'), 'error:42501');
select tst.expect('пустое имя', tst.dor_as('DO', 'tech', ' ', 'T3'), 'error:22023');
select tst.expect('два имени сразу', tst.dor_as('DO', 'tech', 'Искра, Сокол', 'T3'), 'error:22023');
select tst.expect('кривой вид', tst.dor_as('DO', 'x', 'Искра', 'T3'), 'error:22023');
select tst.expect('не участнику', tst.dor_as('DO', 'tech', 'Искра', 'DX'), 'error:22023');
select tst.expect('Owner: «Сокол И» — это T3', tst.dor_as('DO', 'tech', 'сокол  и', 'T3'), '{"ok": true}');
select tst.expect('T3 видит свои', tst.dor_rows('T3', 'p3', 0), 'Клиент Д');
select tst.expect('T1 не задет', tst.dor_rows('T1', 'p1', 0), 'Клиент А,Клиент В,Клиент Г,Клиент Ж');
select tst.expect('второе имя тому же человеку — видит оба', tst.dor_as('DTL', 'tech', 'Искра', 'T3') || tst.dor_rows('T3', 'p3', 0), '{"ok": true}Клиент Б,Клиент Д,Клиент Ж');
select tst.expect('у хозяина ника имя забрали', tst.dor_rows('T2', 'p2', 0), '');
select tst.expect('Тимлид+ отдал «Сокол» T4 — сильнее ника', tst.dor_as('DLP', 'tech', 'Сокол', 'T4') || tst.dor_rows('T4', 'p4', 1), '{"ok": true}Апсейл 2');
select tst.expect('T1 больше не видит: имя у одного', tst.dor_rows('T1', 'p1', 0), '');
select tst.expect('тёзка-ОС не задет', tst.dor_rows('S2', 'osdesk_S2', 0), 'Клиент В,Клиент Г');
select tst.expect('имя ничьё — не видит никто', tst.dor_as('DO', 'tech', 'Сокол', '') || tst.dor_rows('T1', 'p1', 0) || tst.dor_rows('T4', 'p4', 0), '{"ok": true}');
select tst.expect('решение видно в списке',
  tst.val('DO', $q$select string_agg(concat_ws(':', x ->> 'name', coalesce(x ->> 'uid', '-'), x ->> 'set'), ' ' order by x ->> 'name') from jsonb_array_elements(os_sheet_names('WDO', 'tech') -> 'names') x$q$),
  'Искра:T3:true Сокол:-:true Сокол И:T3:true');
select tst.expect('сняли — снова по нику', tst.dor_as('DO', 'tech', 'Сокол', null) || tst.dor_rows('T1', 'p1', 1), '{"ok": true}Апсейл 2');
delete from public.os_sheet_people where workspace_id = 'WDO';

-- Один ник у двоих — ничей.
update public.core_docs set data = data || '{"techNick":"Искра","techNickValue":""}' where workspace_id = 'WDO' and kind = 'member' and id = 'T4';
select tst.expect('ник у двоих — никому', tst.dor_rows('T2', 'p2', 0) || tst.dor_rows('T4', 'p4', 0), '');
update public.core_docs set data = data - 'techNick' where workspace_id = 'WDO' and kind = 'member' and id = 'T4';

-- people: ник человека годится только в своей роли.
insert into public.people (workspace_id, id, nick, nick_lower, roles, uid) values ('WDO', 'hp', 'Веста', 'веста', '{os}', 'T4') on conflict do nothing;
select tst.expect('ник ОС не открывает столбец технаря', tst.dor_rows('T4', 'p4', 0), '');
update public.people set nick = 'Сокол И', nick_lower = 'сокол и', roles = '{tech}' where workspace_id = 'WDO' and id = 'hp';
select tst.expect('ник технаря из people', tst.dor_rows('T4', 'p4', 0), 'Клиент Д');
update public.people set archived = true where workspace_id = 'WDO' and id = 'hp';
select tst.expect('в архиве — нет', tst.dor_rows('T4', 'p4', 0), '');

-- Стол «только для Owner».
insert into public.rows_owner_only (workspace_id, page_id) values ('WDO', 'p1');
select tst.expect('стол «только для Owner» — ответственному закрыт', tst.dor('T1', 'p1'), '{"allowed": false}');
select tst.expect('стол «только для Owner» — Тимлиду+ закрыт', tst.dor('DLP', 'p1'), '{"allowed": false}');
select tst.expect('стол «только для Owner» — Owner открыт', tst.dor_rows('DO', 'p1', 1), 'Апсейл 2');
delete from public.rows_owner_only where workspace_id = 'WDO';

-- «Скрыть суммы».
update public.core_docs set data = data || '{"hideAmounts":true}' where workspace_id = 'WDO' and kind = 'workspace';
select tst.expect('суммы скрыты — технарю без строк', (tst.dor('T1', 'p1')::jsonb ->> 'amountsHidden') || (tst.dor('T1', 'p1')::jsonb ? 'tabs')::text, 'truefalse');
select tst.expect('суммы скрыты — руководству открыто', tst.dor_rows('DO', 'p1', 1), 'Апсейл 2');
update public.core_docs set data = data - 'hideAmounts' where workspace_id = 'WDO' and kind = 'workspace';

-- Переназначили заказ — у прежнего он пропал.
update dor_p set v = jsonb_set(v, '{tabs,0,rows,1,4}', '"Искра"') where k = 'a';
select tst.expect('передача правки', tst.val('__anon_key__', $q$select os_sheet_push('WDO', repeat('a', 64), 'SheetORIGINAL1', (select v from dor_p where k = 'a')) ->> 'changed'$q$), 'true');
select tst.expect('заказ ушёл к другому', tst.dor_rows('T1', 'p1', 0) || '|' || tst.dor_rows('T2', 'p2', 0), 'Клиент В,Клиент Г,Клиент Ж|Клиент А,Клиент Б,Клиент Ж');

-- «Комментарий» и «Почта» на столы не уходят — и руководству; длительность остаётся.
update dor_p set v = jsonb_set(v, '{tabs,2}', $j${"name":"Остатки","gid":7,"fr":0,"fc":0,"hdr":1,"w":[10,20,30,40,50,60],"cols":[{"k":"t"},{"k":"t"},{"k":"t"},{"k":"l"},{"k":"t"},{"k":"t"}],"key":[0],"st":{},
  "rows":[["Столбец 1","Почта (обязательно для lavatop)"," Комментарий","Технарь","Длительность коментарий ","E-mail"],["Остаток 1","m1@example.com","тайна","Сокол","2 мин","m2@example.com"]],
  "s":[["","","","","",""],["","","","","",""]],"fx":[null,null]}$j$) where k = 'a';
select tst.expect('передача с почтой', tst.val('__anon_key__', $q$select os_sheet_push('WDO', repeat('a', 64), 'SheetORIGINAL1', (select v from dor_p where k = 'a')) ->> 'changed'$q$), 'true');
select tst.expect('шапка без почты и комментария', tst.dor('T1', 'p1', '->''tabs''->2->''head''->0'), '["Столбец 1", "Технарь", "Длительность коментарий "]');
select tst.expect('строка, ширины — без них', tst.dor('T1', 'p1', '->''tabs''->2->''rows''->0->1') || tst.dor('T1', 'p1', '->''tabs''->2->''w'''), '["Остаток 1", "Сокол", "2 мин"][10, 40, 50]');
select tst.expect('почты нет и у Owner', (tst.dor('DO', 'p1') ~ 'example.com|тайна')::text, 'false');
select tst.expect('какие столбцы прячем',
  (select string_agg(public.os_sheet_private_col(x)::text, ',' order by i) from unnest(array['Почта','почта обязательно','Комментарии','Коментарий','Эл. почта','Email','Номер телефона','Метод оплаты','Карточка Клиента', null]) with ordinality u(x, i)),
  'true,true,true,true,true,true,false,false,false,false');

-- Шапка: сводка с «ОС» над ней, две строки названий, лист без неё.
create or replace function tst.dor_sheet(rows jsonb, styles jsonb default null) returns text language plpgsql as $$
declare w int := jsonb_array_length(rows -> 0); k text := (random() * 1e9)::bigint::text;
begin
  update dor_p set v = jsonb_set(jsonb_set(v, '{sheets,2}', '"Проба"'), '{tabs,2}', jsonb_build_object('name', 'Проба', 'gid', 8, 'fr', 0, 'fc', 0, 'hdr', 1, 'key', '[0]'::jsonb, 'st', '{}'::jsonb,
    'w', (select jsonb_agg(50) from generate_series(1, w)), 'cols', (select jsonb_agg('{"k":"t"}'::jsonb) from generate_series(1, w)), 'rows', rows,
    's', coalesce(styles, (select jsonb_agg((select jsonb_agg(''::text) from generate_series(1, w))) from jsonb_array_elements(rows))),
    'fx', (select jsonb_agg(null::text) from jsonb_array_elements(rows)))) where dor_p.k = 'a';
  return tst.val('__anon_key__', $q$select os_sheet_push('WDO', repeat('a', 64), 'SheetORIGINAL1', (select v from dor_p where k = 'a')) ->> 'ok'$q$);
end;
$$;
select tst.expect('сводка со словом «ОС» над шапкой', tst.dor_sheet('[["Декабрь","ОС","12","",""],["имя","МОС","технарь","Почта","Комментарий"],["П1","Веста","Сокол","m@example.com","тайна"]]'), 'true');
select tst.expect('…шапка — настоящая, почты и комментария нет', tst.dor('S1', 'osdesk_S1', '->''tabs''->2->''head''->0') || tst.dor('S1', 'osdesk_S1', '->''tabs''->2->''rows''->0->1'),
  '["имя", "МОС", "технарь"]["П1", "Веста", "Сокол"]');
select tst.expect('две строки названий', tst.dor_sheet('[["Клиент","","ОС","","Тех"],["Имя","Почта","Менеджер ОС","Комментарий","тех"],["П2","m@example.com","Веста","тайна","Сокол"]]'), 'true');
select tst.expect('…почты и комментария нет', (tst.dor('S1', 'osdesk_S1') ~ 'example.com|тайна')::text || tst.dor_rows('S1', 'osdesk_S1', 2), 'falseП2');
select tst.expect('названия второй строкой под шапкой', tst.dor_sheet('[["Клиент","","ОС","Технарь",""],["Имя","Почта","","","Комментарий"],["П3","m@example.com","Веста","Сокол","тайна"]]'), 'true');
select tst.expect('…почты и комментария нет', (tst.dor('S1', 'osdesk_S1') ~ 'example.com|тайна')::text || tst.dor_rows('S1', 'osdesk_S1', 2), 'falseП3');
select tst.expect('«Почта Банк» в заказе столбец оплаты не прячет', tst.dor_sheet('[["имя","Метод оплаты","МОС","технарь"],["П4","Почта Банк","Веста","Сокол"]]') || tst.dor('S1', 'osdesk_S1', '->''tabs''->2->''rows''->0->1'),
  'true["П4", "Почта Банк", "Веста", "Сокол"]');
select tst.expect('лист, где «ОС» — роль, а не шапка', tst.dor_sheet('[["Имя","Роль","Почта","Сумма"],["Чужой 1","ОС","m@example.com","50000"],["Чужой 2","Технарь","n@example.com","70000"]]')
  || tst.dor('S1', 'osdesk_S1', '->''tabs''->2') || tst.dor('T1', 'p1', '->''tabs''->2'), 'true' || repeat('{"name": "Проба", "noColumn": true}', 2));
select tst.expect('остатки: столбец «ОС», вид ячеек едет со своим столбцом',
  tst.dor_sheet('[["Столбец 1","Почта","ОС","Технарь"],["П5","m@example.com","Веста","Сокол"]]', '[["h","h","h","h"],["a","b","c","d"]]') || tst.dor_rows('S1', 'osdesk_S1', 2) || tst.dor('S1', 'osdesk_S1', '->''tabs''->2->''rows''->0->2'),
  'trueП5["a", "c", "d"]');

-- Отпечаток меняется вместе с тем, что видит человек.
create or replace function tst.dor_same(uid text, page text, stamp text) returns text language sql as $$
  select tst.val(uid, format('select (r ? ''same'')::text from os_sheet_mine(''WDO'', %L, %L) r', page, stamp))
$$;
create temp table dor_s (n int, v text);
insert into dor_s values (1, tst.dor('T1', 'p1', '->>''stamp'''));
select tst.expect('ничего не менялось — то же', tst.dor_same('T1', 'p1', (select v from dor_s where n = 1)), 'true');
select tst.expect('новая передача — строки заново', tst.dor_sheet('[["имя","МОС","технарь"],["П6","Веста","Али+"],["П7","Веста","Али"]]') || tst.dor_same('T1', 'p1', (select v from dor_s where n = 1)), 'truefalse');
insert into dor_s values (2, tst.dor('T3', 'p3', '->>''stamp'''));
select tst.expect('связали имя — строки заново', tst.dor_as('DO', 'tech', 'Али', 'T3') || tst.dor_same('T3', 'p3', (select v from dor_s where n = 2)), '{"ok": true}false');

-- Ник со знаком внутри: «Али+» и «Али» — разные люди.
insert into dor_s values (3, tst.dor('T3', 'p3', '->>''stamp'''));
select tst.expect('пока ника «Али+» нет — ячейка делится', tst.dor_rows('T3', 'p3', 2), 'П6,П7');
select tst.expect('чужого ника нет — имя со знаком не взять', tst.dor_as('DO', 'tech', 'Али+', 'T3'), 'error:22023');
update public.core_docs set data = data || '{"techNick":"Али+","techNickValue":""}' where workspace_id = 'WDO' and kind = 'member' and id = 'T4';
select tst.expect('ник «Али+» — каждому своё, отпечаток другой', tst.dor_rows('T3', 'p3', 2) || '|' || tst.dor_rows('T4', 'p4', 2) || tst.dor_same('T3', 'p3', (select v from dor_s where n = 3)), 'П7|П6false');
select tst.expect('в списке имён — целиком', tst.val('DO', $q$select string_agg(concat_ws(':', x ->> 'name', x ->> 'uid'), ' ' order by x ->> 'name') from jsonb_array_elements(os_sheet_names('WDO', 'tech') -> 'names') x where x ->> 'name' like 'Али%'$q$), 'Али:T3 Али+:T4');
select tst.expect('«Али+» можно связать', tst.dor_as('DO', 'tech', 'Али+', 'T2') || tst.dor_rows('T2', 'p2', 2) || tst.dor_rows('T4', 'p4', 2), '{"ok": true}П6');
delete from public.os_sheet_people where workspace_id = 'WDO';
update public.core_docs set data = data - 'techNick' where workspace_id = 'WDO' and kind = 'member' and id = 'T4';

-- Ник переименовали — строки таблицы со старым именем остаются за человеком (20261078).
update public.core_docs set data = jsonb_set(data, '{responsibleOptions,0,label}', '"Веста Н"') where workspace_id = 'WDO' and kind = 'workspace';
select tst.expect('старое имя ника — всё ещё его', tst.dor_rows('S1', 'osdesk_S1', 0) || tst.dor('S1', 'osdesk_S1', '->''names'''), 'Клиент А,Клиент Б,Клиент Е,Клиент Ж["Веста", "Веста Н"]');
update public.core_docs set data = jsonb_set(data, '{responsibleOptions,0,label}', '"Веста"') where workspace_id = 'WDO' and kind = 'workspace';

-- Выключатель Owner.
create or replace function tst.dor_on(uid text, v text) returns text language sql as $$
  select tst.val(uid, format('select os_sheet_desks_set(''WDO'', %s) ->> ''on''', v))
$$;
select tst.expect('по умолчанию включено', tst.dor('DO', 'p1', '->>''off'''), 'false');
select tst.expect('выключает только Owner', tst.dor_on('DLP', 'false') || tst.dor_on('T1', 'false') || tst.dor_on('DX', 'false') || tst.dor_on('__anon_key__', 'false'),
  'error:42501error:42501error:42501error:42501');
select tst.expect('пусто — отказ', tst.dor_on('DO', 'null'), 'error:22023');
select tst.expect('Owner выключил', tst.dor_on('DO', 'false'), 'false');
select tst.expect('выключено: технарю, ОС и Тимлид+ — ничего', tst.dor('T1', 'p1') || tst.dor('S1', 'osdesk_S1') || tst.dor('DLP', 'p1'),
  repeat('{"off": true, "allowed": true}', 3));
select tst.expect('выключено: и кнопке, и со старым отпечатком', tst.val('T1', $q$select os_sheet_mine('WDO', 'p1', 'x', false)::text || os_sheet_mine('WDO', 'p1', 'x')::text$q$),
  repeat('{"off": true, "allowed": true}', 2));
select tst.expect('выключено: чужой стол по-прежнему закрыт', tst.dor('T3', 'p1'), '{"allowed": false}');
select tst.expect('выключено: имён и связей у Тимлида и Тимлид+ нет, у Owner есть',
  tst.val('DLP', $q$select os_sheet_names('WDO', 'tech')::text$q$) || tst.val('DTL', $q$select os_sheet_names('WDO', 'os')::text$q$) || tst.dor_as('DLP', 'tech', 'Искра', 'T3')
  || tst.val('DO', $q$select (jsonb_array_length(os_sheet_names('WDO', 'tech') -> 'names') > 0)::text$q$), repeat('error:42501', 3) || 'true');
select tst.expect('выключено: Owner видит и знает', tst.dor('DO', 'p2', '->>''off''') || tst.dor_rows('DO', 'p2', 1), 'trueАпсейл 1');
select tst.expect('передача выключатель не сбрасывает', tst.val('__anon_key__', $q$select os_sheet_push('WDO', repeat('a', 64), 'SheetORIGINAL1', (select v from dor_p where k = 'a')) ->> 'ok'$q$) || tst.dor('T1', 'p1', '->>''off'''), 'truetrue');
select tst.expect('Owner включил — всё вернулось', tst.dor_on('DO', 'true') || tst.dor_rows('T1', 'p1', 1), 'trueАпсейл 2');

-- Ничего не пишется, внутренности закрыты.
select tst.expect('очередь правок пуста', (select count(*)::text from public.os_sheet_edits where workspace_id = 'WDO'), '0');
select tst.expect('таблица связей закрыта', tst.val('DO', 'select count(*)::text from os_sheet_people'), 'error:42501');
select tst.expect('чьё имя — наружу закрыто', tst.val('DO', $q$select count(*)::text from os_sheet_owners('WDO', 'tech')$q$), 'error:42501');
select tst.expect('столбец — наружу закрыто', tst.val('DO', $q$select count(*)::text from os_sheet_person_col('WDO', 'Декабрь оформление', 'tech')$q$), 'error:42501');
select tst.expect('стол — наружу закрыто', tst.val('DO', $q$select count(*)::text from os_sheet_desk('WDO', 'p1')$q$), 'error:42501');
update public.rows_workspaces set live = false where workspace_id = 'WDO';
select tst.expect('закрытое хранилище — Тимлид+ имя не раздаёт', tst.dor_as('DLP', 'tech', 'Искра', 'T3'), 'error:42501');
update public.rows_workspaces set live = true where workspace_id = 'WDO';
delete from public.os_sheet_people where workspace_id = 'WDO';

-- ---------------------------------------------------------------------
select case when ok then '  OK  ' else 'FAIL  ' end || label || case when ok then '' else '  → ' || coalesce(got, 'null') end
from tst.results order by n;
select format('ПРОВЕРОК: %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not coalesce(ok, false))) from tst.results;
