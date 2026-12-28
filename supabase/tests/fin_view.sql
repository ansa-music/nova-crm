-- Проверки 20261081_fin_view.sql. После desk_rows_rls.sql и fin_only.sql (хелперы tst.*, workspace WFO).
\set ON_ERROR_STOP 1
set client_min_messages = warning;
truncate tst.results;
select tst.fin('WFO', '');
-- fin_only.sql в конце переименовывает ники и заводит новых людей — таблицу и имена ставим заново.
delete from public.os_sheet where workspace_id = 'WFO';
insert into public.os_sheet (workspace_id, token, source) values ('WFO', repeat('f', 64), 'SheetFINVIEW01');
select tst.expect('передача листа', tst.val('__anon_key__', $q$select os_sheet_push('WFO', repeat('f', 64), 'SheetFINVIEW01', '{"v":1,"id":"SheetFINVIEW01","title":"Данные","sheets":["Январь"],"tabs":[
 {"name":"Январь","gid":5,"fr":1,"fc":0,"hdr":1,"w":[120,90,100,100,80],"hc":[],"hr":[],"m":[],"key":[0],"cols":[{"k":"t"},{"k":"t"},{"k":"l"},{"k":"l"},{"k":"t"}],"st":{},
  "rows":[["Имя","Номер","Менеджер ОС","Технарь","Комментарий"],["Клиент А","1","Веста","Сокол","личное"],["Клиент Б","2","Мира","Искра","личное"],["Клиент В","3","Веста","Искра","личное"]],
  "s":[["","","","",""],["","","","",""],["","","","",""],["","","","",""]],"fx":[null,null,null,null]}]}'::jsonb) ->> 'changed'$q$), 'true');
select tst.run('FO', $q$select os_sheet_assign('WFO', 'tech', 'Сокол', 'FT1')$q$), tst.run('FO', $q$select os_sheet_assign('WFO', 'tech', 'Искра', 'FT2')$q$),
  tst.run('FO', $q$select os_sheet_assign('WFO', 'os', 'Веста', 'FS1')$q$), tst.run('FO', $q$select os_sheet_assign('WFO', 'os', 'Мира', 'FS2')$q$);
create temp table fv_was as select tst.seeall('fp1') as tech, tst.seeall('osdesk_FS1') as os;
\ir ../migrations/20261081_fin_view.sql
select tst.expect('никого не отметили — всё как было', tst.seeall('fp1') || tst.seeall('osdesk_FS1'), (select tech || os from fv_was));

-- 1. Кого отметили — знает только Owner.
select tst.expect('таблица закрыта', (select bool_or(has_table_privilege(r, 'public.fin_viewers', p))::text from unnest(array['anon', 'authenticated']) r, unnest(array['select', 'insert', 'update', 'delete']) p), 'false');
select tst.expect('RLS включён', (select relrowsecurity::text from pg_class where oid = 'public.fin_viewers'::regclass), 'true');
select tst.expect('служебные функции закрыты', (select bool_or(has_function_privilege(r, f, 'execute'))::text from unnest(array['anon', 'authenticated']) r,
  unnest(array['public.fin_viewer(text)', 'public.fin_view_pages(text)', 'public.fin_viewers_clean()', 'public.os_sheet_desk(text, text)']) f), 'false');
select tst.expect('список: не Owner — отказ', (select string_agg(distinct tst.val(u, c), ',') from unnest(array['FTL', 'FTM', 'FT1', 'FT2', 'FS1', 'FV', 'FX', '__anon_key__']) u,
  unnest(array[$q$select fin_viewers_get('WFO')::text$q$, $q$select fin_viewers_set('WFO', 'FT2', true)::text$q$, $q$select fin_viewers_set('WFO', 'FT2', false)::text$q$]) c), 'error:42501');
select tst.expect('чужой компании не отметить', tst.val('FO', $q$select fin_viewers_set('WDO', 'T1', true)::text$q$), 'error:42501');
select tst.expect('постороннего не отметить', tst.val('FO', $q$select fin_viewers_set('WFO', 'nobody', true)::text$q$), 'error:22023');
select tst.expect('Owner отметил', tst.val('FO', $q$select fin_viewers_set('WFO', 'FT2', true)::text$q$), '["FT2"]');
select tst.expect('второй раз — без повтора', tst.val('FO', $q$select fin_viewers_set('WFO', 'FT2', true)::text$q$), '["FT2"]');

-- 2. Отмеченный видит чужие «Финстолы», остальным ничего не изменилось.
select tst.expect('стол технаря: прибавился только отмеченный', tst.seeall('fp1'), replace((select tech from fv_was), 'FT2=нет', 'FT2=А'));
select tst.expect('стол ОС: прибавился только отмеченный', tst.seeall('osdesk_FS1'), replace((select os from fv_was), 'FT2=нет', 'FT2=А,В'));
create or replace function tst.fvd(uid text) returns text language sql as $$
  select tst.val(uid, $q$select (j ->> 'on') || coalesce(':' || (select string_agg(d ->> 'uid' || '/' || (d ->> 'kind') || '/' || (d ->> 'page'), ' ' order by d ->> 'uid') from jsonb_array_elements(j -> 'desks') d where d ->> 'uid' in ('FT1', 'FT2', 'FS1', 'FS2')), '') from fin_view_desks('WFO') j$q$)
$$;
select tst.expect('список столов: чужие и свой', tst.fvd('FT2'), 'true:FS1/os/osdesk_FS1 FS2/os/osdesk_FS2 FT1/tech/fp1 FT2/tech/fp2');
select tst.expect('всем остальным ответ один', (select string_agg(distinct tst.val(u, $q$select fin_view_desks('WFO')::text$q$), '|') from unnest(array['FTL', 'FTM', 'FT1', 'FS1', 'FS2', 'FV']) u), '{"on": false}');
select tst.expect('посторонний — отказ', tst.fvd('FX'), 'error:42501');
select tst.expect('Owner — все столы', (tst.fvd('FO') like 'true:%fp1%')::text, 'true');
-- Owner сам работает технарём: его стол есть и у него, и у отмеченного.
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WFO', 'page', '', 'fpO', '{"id":"fpO","name":"Стол Owner","responsibleUserId":"FO","createdBy":"FO","allowedUsers":["FO"]}');
create or replace function tst.fvh(uid text, person text) returns text language sql as $$
  select tst.val(uid, format('select (fin_view_desks(''WFO'') -> ''desks'' @> jsonb_build_array(jsonb_build_object(''uid'', %L)))::text', person))
$$;
select tst.expect('стол Owner: видит себя, видит и отмеченный', tst.fvh('FO', 'FO') || tst.fvh('FT2', 'FO'), 'truetrue');
select tst.expect('стол Owner открывается обоим', (tst.see('FO', 'fpO') <> 'нет')::text || (tst.see('FT2', 'fpO') <> 'нет')::text, 'truetrue');
update public.core_docs set data = data || '{"ownerOnly":true}' where workspace_id = 'WFO' and kind = 'page' and id = 'fpO';
select tst.expect('стол Owner закрыт «только для Owner»: у него есть, у отмеченного нет', tst.fvh('FO', 'FO') || tst.fvh('FT2', 'FO') || tst.see('FT2', 'fpO'), 'truefalseнет');
delete from public.core_docs where workspace_id = 'WFO' and kind = 'page' and id = 'fpO';
delete from public.rows_page_acl where workspace_id = 'WFO' and page_id = 'fpO';
select tst.expect('ни ссылки на таблицу, ни комментариев, ни прав руководства',
  tst.val('FT2', $q$select coalesce(j ->> 'source', '-') || coalesce(j -> 'tabs' -> 0 ->> 'gid', '-') || (j ->> 'lead') || (j::text ~ 'личное|Комментарий')::text from os_sheet_mine('WFO', 'osdesk_FS1') j$q$), '--falsefalse');
-- Сам стол Nova и строки «Своей» ему не открылись.
select tst.expect('страница стола по-прежнему закрыта', tst.val('FT2', $q$select rows_can_access_page('WFO', 'fp1')::text$q$), 'false');
select tst.expect('строк «Своей» не видит', tst.val('FT2', $q$select count(*)::text from desk_rows where workspace_id = 'WFO' and page_id = 'fp1'$q$), '0');
-- В январе — то же.
select tst.fin('WFO', tst.m(0));
select tst.expect('столы только по таблице: видит и стол ОС', tst.see('FT2', 'osdesk_FS1') || tst.see('FT2', 'fp1'), 'Клиент А,Клиент ВКлиент А');
select tst.fin('WFO', '');

-- 3. Чего нельзя и отмеченному.
update public.core_docs set data = data || '{"ownerOnly":true}' where workspace_id = 'WFO' and kind = 'page' and id = 'fp1';
select tst.expect('«только для Owner» закрыт', tst.see('FT2', 'fp1') || tst.fvd('FT2'), 'нетtrue:FS1/os/osdesk_FS1 FS2/os/osdesk_FS2 FT2/tech/fp2');
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WFO', 'page', '', 'fp1c', '{"id":"fp1c","name":"Второй","responsibleUserId":"FT1","createdBy":"FO","allowedUsers":["FT1"]}');
select tst.expect('и через второй стол того же человека', tst.see('FT2', 'fp1c'), 'нет');
update public.core_docs set data = data - 'ownerOnly' where workspace_id = 'WFO' and kind = 'page' and id = 'fp1';
select tst.expect('два живых стола — в списке один раз', tst.fvd('FT2'), 'true:FS1/os/osdesk_FS1 FS2/os/osdesk_FS2 FT1/tech/fp1 FT2/tech/fp2');
update public.core_docs set data = data || '{"inactive":true}' where workspace_id = 'WFO' and kind = 'page' and id = 'fp1c';
select tst.expect('«Неактуальный» не открывается', tst.see('FT2', 'fp1c'), 'нет');
delete from public.core_docs where workspace_id = 'WFO' and kind = 'page' and id = 'fp1c';
delete from public.rows_page_acl where workspace_id = 'WFO' and page_id = 'fp1c';
update public.core_docs set data = data || '{"hideAmounts":true}' where workspace_id = 'WFO' and kind = 'workspace';
select tst.expect('«скрыть суммы» действует', tst.val('FT2', $q$select (j ->> 'amountsHidden') || (j ? 'tabs')::text from os_sheet_mine('WFO', 'fp1') j$q$), 'truefalse');
update public.core_docs set data = data - 'hideAmounts' where workspace_id = 'WFO' and kind = 'workspace';
update public.os_sheet set desks_on = false where workspace_id = 'WFO';
select tst.expect('Owner выключил «Финстол» у всех', tst.val('FT2', $q$select (j ->> 'off') || (j ? 'tabs')::text from os_sheet_mine('WFO', 'fp1') j$q$), 'truefalse');
update public.os_sheet set desks_on = true where workspace_id = 'WFO';

-- 4. Сняли, убрали из команды.
select tst.expect('Owner снял', tst.val('FO', $q$select fin_viewers_set('WFO', 'FT2', false)::text$q$), '[]');
select tst.expect('снято — как до', tst.seeall('fp1') || tst.seeall('osdesk_FS1') || tst.fvd('FT2'), (select tech || os from fv_was) || 'false');
select tst.run('FO', $q$select fin_viewers_set('WFO', 'FT2', true)$q$);
\ir ../migrations/20261081_fin_view.sql
select tst.expect('повторный накат: отмеченный на месте', tst.val('FO', $q$select fin_viewers_get('WFO')::text$q$), '["FT2"]');
update public.core_docs set data = data || '{"nickname":"Новый"}' where workspace_id = 'WFO' and kind = 'member' and id = 'FT2';
select tst.expect('правка профиля право не снимает', tst.see('FT2', 'fp1'), 'Клиент А');
create temp table fv_m as select data from public.core_docs where workspace_id = 'WFO' and kind = 'member' and id = 'FT2';
delete from public.rows_members where workspace_id = 'WFO' and uid = 'FT2';
select tst.expect('убрали из команды — право ушло', (select count(*)::text from fin_viewers where workspace_id = 'WFO'), '0');
insert into public.rows_members (workspace_id, uid, role, extra_roles) values ('WFO', 'FT2', 'manager', '{}');
select tst.expect('вернули — само не ожило', tst.see('FT2', 'fp1') || tst.fvd('FT2'), 'нетfalse');

select label, got from tst.results where not ok;
select format('ПРОВЕРОК (просмотр «Финстолов»): %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
