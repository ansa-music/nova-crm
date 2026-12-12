-- =====================================================================
-- Проверки 20261063_motivations.sql: «Мотивашки».
-- Запускать ПОСЛЕ desk_rows_rls.sql (хелперы tst.*). Свои workspace:
-- WM — MO Owner (создатель), MR ответственный (Технарь), MTL Тимлид,
-- MLP Тимлид+, MTT Тимлид + Технарь, MT1..MT2 технари, MS ОС, MV Viewer,
-- MG выданный Owner; WN — чужой (NO Owner, NT технарь).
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

insert into public.rows_workspaces (workspace_id, owner_id, live) values ('WM', 'MO', true), ('WN', 'NO', true) on conflict do nothing;
insert into public.rows_members (workspace_id, uid, role, extra_roles) values
  ('WM', 'MO', 'owner', '{}'),
  ('WM', 'MG', 'owner', '{}'),
  ('WM', 'MR', 'manager', '{}'),
  ('WM', 'MTL', 'teamlead', '{}'),
  ('WM', 'MLP', 'leadplus', '{}'),
  ('WM', 'MTT', 'teamlead', '{manager}'),
  ('WM', 'MT1', 'manager', '{}'),
  ('WM', 'MT2', 'manager', '{}'),
  ('WM', 'MS', 'os', '{}'),
  ('WM', 'MV', 'viewer', '{}'),
  ('WN', 'NO', 'owner', '{}'),
  ('WN', 'NT', 'manager', '{}')
on conflict do nothing;

select set_config('tst.month', to_char((now() at time zone 'Asia/Almaty')::date, 'YYYY-MM'), false);

-- ---------------------------------------------------------------------
-- Таблицы закрыты.
-- ---------------------------------------------------------------------
select tst.expect('прямое чтение motivations — отказ', tst.try('MO', $q$select * from motivations$q$, true), 'deny');
select tst.expect('прямое чтение settings — отказ', tst.try('MO', $q$select * from motivation_settings$q$, true), 'deny');
select tst.expect('прямая вставка — отказ',
  tst.try('MO', $q$insert into motivations (workspace_id, id, recipient_uid, amount, on_date, created_by, created_at, updated_at) values ('WM','x','MT1',5000,current_date,'MO',1,1)$q$), 'deny');
select tst.expect('прямая вставка ответственного — отказ',
  tst.try('MR', $q$insert into motivation_settings (workspace_id, responsible_uid) values ('WM','MR')$q$), 'deny');
select tst.expect('внутренний помощник закрыт', tst.try('MO', $q$select motivation_can_write('WM')$q$), 'deny:42501');

-- ---------------------------------------------------------------------
-- Ответственный.
-- ---------------------------------------------------------------------
select tst.expect('без ответственного технарь не пишет',
  tst.try('MR', $q$select motivation_save('WM', '{"recipientUid":"MT1","amount":5000}'::jsonb)$q$), 'deny:42501');
select tst.expect('технарь не назначает ответственного', tst.try('MT1', $q$select motivation_set_responsible('WM', 'MT1')$q$), 'deny:42501');
select tst.expect('Тимлид не назначает ответственного', tst.try('MTL', $q$select motivation_set_responsible('WM', 'MTL')$q$), 'deny:42501');
select tst.expect('Тимлид+ не назначает ответственного', tst.try('MLP', $q$select motivation_set_responsible('WM', 'MLP')$q$), 'deny:42501');
select tst.expect('чужой Owner не назначает', tst.try('NO', $q$select motivation_set_responsible('WM', 'NO')$q$), 'deny:42501');
select tst.expect('анонимный ключ не назначает', tst.try('__anon_key__', $q$select motivation_set_responsible('WM', 'MR')$q$), 'deny:42501');
select tst.expect('ответственный — только участник', tst.try('MO', $q$select motivation_set_responsible('WM', 'NT')$q$), 'deny:NV420');
select tst.expect('Owner назначает ответственного',
  tst.cval('MO', $q$select motivation_set_responsible('WM', 'MR') ->> 'responsibleUid'$q$), 'MR');
select tst.expect('ответственный виден любому участнику',
  tst.cval('MS', format($q$select motivations_get('WM', %L) -> 'settings' ->> 'responsibleUid'$q$, current_setting('tst.month'))), 'MR');
select tst.expect('canWrite у ответственного', tst.cval('MR', format($q$select motivations_get('WM', %L) ->> 'canWrite'$q$, current_setting('tst.month'))), 'true');
select tst.expect('canWrite у Тимлида', tst.cval('MTL', format($q$select motivations_get('WM', %L) ->> 'canWrite'$q$, current_setting('tst.month'))), 'true');
select tst.expect('canWrite у технаря — нет', tst.cval('MT1', format($q$select motivations_get('WM', %L) ->> 'canWrite'$q$, current_setting('tst.month'))), 'false');
select tst.expect('canWrite у ОС — нет', tst.cval('MS', format($q$select motivations_get('WM', %L) ->> 'canWrite'$q$, current_setting('tst.month'))), 'false');

-- ---------------------------------------------------------------------
-- Запись.
-- ---------------------------------------------------------------------
select tst.expect('ответственный записывает технарю',
  tst.cval('MR', $q$select motivation_save('WM', '{"recipientUid":"MT1","recipientName":"Ади","amount":10000,"note":"за скорость","authorName":"Рустам"}'::jsonb) ->> 'amount'$q$), '10000');
select tst.expect('запись легла с автором из токена и датой сегодня',
  (select created_by || '|' || created_by_name || '|' || recipient_name || '|' || (on_date = (now() at time zone 'Asia/Almaty')::date)::text
   from public.motivations where workspace_id = 'WM' and recipient_uid = 'MT1'), 'MR|Рустам|Ади|true');
select set_config('tst.m1', (select id from public.motivations where workspace_id = 'WM' and recipient_uid = 'MT1'), false);
select tst.expect('Тимлид записывает', tst.try('MTL', $q$select motivation_save('WM', '{"recipientUid":"MT2","amount":5000}'::jsonb)$q$), 'ok:1');
select tst.expect('Тимлид+ записывает', tst.try('MLP', $q$select motivation_save('WM', '{"recipientUid":"MT2","amount":5000}'::jsonb)$q$), 'ok:1');
select tst.expect('Owner записывает (страховка)', tst.try('MO', $q$select motivation_save('WM', '{"recipientUid":"MT2","amount":5000}'::jsonb)$q$), 'ok:1');
select tst.expect('выданный Owner записывает', tst.try('MG', $q$select motivation_save('WM', '{"recipientUid":"MT2","amount":5000}'::jsonb)$q$), 'ok:1');
select tst.expect('технарь не записывает', tst.try('MT1', $q$select motivation_save('WM', '{"recipientUid":"MT2","amount":5000}'::jsonb)$q$), 'deny:42501');
select tst.expect('ОС не записывает', tst.try('MS', $q$select motivation_save('WM', '{"recipientUid":"MT2","amount":5000}'::jsonb)$q$), 'deny:42501');
select tst.expect('Viewer не записывает', tst.try('MV', $q$select motivation_save('WM', '{"recipientUid":"MT2","amount":5000}'::jsonb)$q$), 'deny:42501');
select tst.expect('Тимлид + Технарь записывает', tst.try('MTT', $q$select motivation_save('WM', '{"recipientUid":"MT2","amount":5000}'::jsonb)$q$), 'ok:1');
select tst.expect('чужой Owner не пишет в WM', tst.try('NO', $q$select motivation_save('WM', '{"recipientUid":"MT1","amount":5000}'::jsonb)$q$), 'deny:42501');
select tst.expect('анонимный ключ не пишет', tst.try('__anon_key__', $q$select motivation_save('WM', '{"recipientUid":"MT1","amount":5000}'::jsonb)$q$), 'deny:42501');
select tst.expect('поддельный токен не пишет', tst.try('__forged__:MR', $q$select motivation_save('WM', '{"recipientUid":"MT1","amount":5000}'::jsonb)$q$), 'deny:42501');

-- Получатель.
select tst.expect('получатель Тимлид + Технарь — можно', tst.try('MR', $q$select motivation_save('WM', '{"recipientUid":"MTT","amount":5000}'::jsonb)$q$), 'ok:1');
select tst.expect('получатель Owner — можно', tst.try('MR', $q$select motivation_save('WM', '{"recipientUid":"MO","amount":5000}'::jsonb)$q$), 'ok:1');
select tst.expect('получатель ОС — нельзя', tst.try('MR', $q$select motivation_save('WM', '{"recipientUid":"MS","amount":5000}'::jsonb)$q$), 'deny:NV420');
select tst.expect('получатель чистый Тимлид — нельзя', tst.try('MR', $q$select motivation_save('WM', '{"recipientUid":"MTL","amount":5000}'::jsonb)$q$), 'deny:NV420');
select tst.expect('получатель из чужого workspace — нельзя', tst.try('MR', $q$select motivation_save('WM', '{"recipientUid":"NT","amount":5000}'::jsonb)$q$), 'deny:NV420');
select tst.expect('получатель не указан — 22023', tst.try('MR', $q$select motivation_save('WM', '{"amount":5000}'::jsonb)$q$), 'deny:22023');
select tst.expect('себе нельзя', tst.try('MTT', $q$select motivation_save('WM', '{"recipientUid":"MTT","amount":5000}'::jsonb)$q$), 'deny:NV422');
select tst.expect('Owner себе — можно', tst.try('MO', $q$select motivation_save('WM', '{"recipientUid":"MO","amount":5000}'::jsonb)$q$), 'ok:1');

-- Суммы, текст, дата.
select tst.expect('сумма 1 — можно', tst.try('MR', $q$select motivation_save('WM', '{"recipientUid":"MT2","amount":1}'::jsonb)$q$), 'ok:1');
select tst.expect('сумма 10 000 000 — можно', tst.try('MR', $q$select motivation_save('WM', '{"recipientUid":"MT2","amount":10000000}'::jsonb)$q$), 'ok:1');
select tst.expect('сумма 0 — нельзя', tst.try('MR', $q$select motivation_save('WM', '{"recipientUid":"MT2","amount":0}'::jsonb)$q$), 'deny:22023');
select tst.expect('сумма −5000 — нельзя', tst.try('MR', $q$select motivation_save('WM', '{"recipientUid":"MT2","amount":-5000}'::jsonb)$q$), 'deny:22023');
select tst.expect('сумма 10 000 001 — нельзя', tst.try('MR', $q$select motivation_save('WM', '{"recipientUid":"MT2","amount":10000001}'::jsonb)$q$), 'deny:22023');
select tst.expect('дробная сумма — нельзя', tst.try('MR', $q$select motivation_save('WM', '{"recipientUid":"MT2","amount":5000.5}'::jsonb)$q$), 'deny:22023');
select tst.expect('сумма строкой — нельзя', tst.try('MR', $q$select motivation_save('WM', '{"recipientUid":"MT2","amount":"5000"}'::jsonb)$q$), 'deny:22023');
select tst.expect('«за что» 200 символов — можно',
  tst.try('MR', format($q$select motivation_save('WM', jsonb_build_object('recipientUid','MT2','amount',5000,'note',%L))$q$, repeat('я', 200))), 'ok:1');
select tst.expect('«за что» 201 символ — нельзя',
  tst.try('MR', format($q$select motivation_save('WM', jsonb_build_object('recipientUid','MT2','amount',5000,'note',%L))$q$, repeat('я', 201))), 'deny:22023');
select tst.expect('кривая дата — нельзя', tst.try('MR', $q$select motivation_save('WM', '{"recipientUid":"MT2","amount":5000,"onDate":"2026-02-30"}'::jsonb)$q$), 'deny:22023');
select tst.expect('дата через 2 года — нельзя',
  tst.try('MR', format($q$select motivation_save('WM', jsonb_build_object('recipientUid','MT2','amount',5000,'onDate',%L))$q$, to_char(current_date + 730, 'YYYY-MM-DD'))), 'deny:22023');
select tst.expect('вчерашняя дата — можно',
  tst.cval('MR', format($q$select motivation_save('WM', jsonb_build_object('recipientUid','MT2','amount',5000,'onDate',%L)) ->> 'onDate'$q$,
    to_char((now() at time zone 'Asia/Almaty')::date - 1, 'YYYY-MM-DD'))),
  to_char((now() at time zone 'Asia/Almaty')::date - 1, 'YYYY-MM-DD'));

-- ---------------------------------------------------------------------
-- Чтение: любой участник, только свой workspace, без удалённых.
-- ---------------------------------------------------------------------
select tst.expect('технарь видит ленту месяца',
  tst.cval('MT1', format($q$select (jsonb_array_length(motivations_get('WM', %L) -> 'items') > 0)::text$q$, current_setting('tst.month'))), 'true');
select tst.expect('ОС видит ленту', tst.try('MS', format($q$select motivations_get('WM', %L)$q$, current_setting('tst.month'))), 'ok:1');
select tst.expect('Viewer видит ленту', tst.try('MV', format($q$select motivations_get('WM', %L)$q$, current_setting('tst.month'))), 'ok:1');
select tst.expect('чужой не читает', tst.try('NT', format($q$select motivations_get('WM', %L)$q$, current_setting('tst.month'))), 'deny:42501');
select tst.expect('посторонний не читает', tst.try('X', format($q$select motivations_get('WM', %L)$q$, current_setting('tst.month'))), 'deny:42501');
select tst.expect('анонимный не читает', tst.try('__anon_key__', format($q$select motivations_get('WM', %L)$q$, current_setting('tst.month'))), 'deny:42501');
select tst.expect('кривой месяц — 22023', tst.try('MT1', $q$select motivations_get('WM', '2026-13')$q$), 'deny:22023');
select tst.expect('чужой workspace пуст',
  tst.cval('NO', format($q$select jsonb_array_length(motivations_get('WN', %L) -> 'items')::text$q$, current_setting('tst.month'))), '0');

-- ---------------------------------------------------------------------
-- Правка, «Выдано», удаление.
-- ---------------------------------------------------------------------
select tst.expect('технарь не правит',
  tst.try('MT1', format($q$select motivation_save('WM', jsonb_build_object('id',%L,'recipientUid','MT1','amount',99999))$q$, current_setting('tst.m1'))), 'deny:42501');
select tst.expect('ответственный правит сумму',
  tst.cval('MR', format($q$select motivation_save('WM', jsonb_build_object('id',%L,'recipientUid','MT1','recipientName','Ади','amount',15000,'note','за скорость')) ->> 'amount'$q$, current_setting('tst.m1'))), '15000');
select tst.expect('Тимлид правит чужую запись',
  tst.cval('MTL', format($q$select motivation_save('WM', jsonb_build_object('id',%L,'recipientUid','MT1','amount',20000,'note','правка')) ->> 'note'$q$, current_setting('tst.m1'))), 'правка');
select tst.expect('правка не меняет автора',
  (select created_by from public.motivations where workspace_id = 'WM' and id = current_setting('tst.m1')), 'MR');
select tst.expect('правка несуществующей — P0002', tst.try('MR', $q$select motivation_save('WM', '{"id":"nope","recipientUid":"MT1","amount":5000}'::jsonb)$q$), 'deny:P0002');
select tst.expect('технарь не отмечает «Выдано»',
  tst.try('MT1', format($q$select motivation_set_paid('WM', %L, true)$q$, current_setting('tst.m1'))), 'deny:42501');
select tst.expect('ответственный отмечает «Выдано»',
  tst.cval('MR', format($q$select motivation_set_paid('WM', %L, true) ->> 'paid'$q$, current_setting('tst.m1'))), 'true');
select tst.expect('«Выдано» снимается', tst.cval('MO', format($q$select motivation_set_paid('WM', %L, false) ->> 'paid'$q$, current_setting('tst.m1'))), 'false');
select tst.expect('ОС не удаляет', tst.try('MS', format($q$select motivation_delete('WM', %L)$q$, current_setting('tst.m1'))), 'deny:42501');
select tst.expect('чужой Owner не удаляет', tst.try('NO', format($q$select motivation_delete('WN', %L)$q$, current_setting('tst.m1'))), 'deny:P0002');
select tst.expect('ответственный удаляет', tst.try('MR', format($q$select motivation_delete('WM', %L)$q$, current_setting('tst.m1'))), 'ok:1');
select tst.run('MR', format($q$select motivation_delete('WM', %L)$q$, current_setting('tst.m1')));
select tst.expect('удалённой нет в ленте',
  tst.cval('MT1', format($q$select (motivations_get('WM', %L) -> 'items' @> jsonb_build_array(jsonb_build_object('id', %L)))::text$q$, current_setting('tst.month'), current_setting('tst.m1'))), 'false');
select tst.expect('повторное удаление — P0002', tst.try('MR', format($q$select motivation_delete('WM', %L)$q$, current_setting('tst.m1'))), 'deny:P0002');
select tst.expect('удалённую не править', tst.try('MR', format($q$select motivation_set_paid('WM', %L, true)$q$, current_setting('tst.m1'))), 'deny:P0002');
select tst.expect('технарь не возвращает', tst.try('MT1', format($q$select motivation_restore('WM', %L)$q$, current_setting('tst.m1'))), 'deny:42501');
select tst.expect('«Отменить» возвращает ту же запись',
  tst.cval('MR', format($q$select motivation_restore('WM', %L) ->> 'id'$q$, current_setting('tst.m1'))), current_setting('tst.m1'));
select tst.expect('вернувшаяся снова в ленте',
  tst.cval('MT1', format($q$select (motivations_get('WM', %L) -> 'items' @> jsonb_build_array(jsonb_build_object('id', %L)))::text$q$, current_setting('tst.month'), current_setting('tst.m1'))), 'true');

-- ---------------------------------------------------------------------
-- Смена ответственного и снятие роли лишают прав.
-- ---------------------------------------------------------------------
select tst.run('MO', $q$select motivation_set_responsible('WM', 'MT2')$q$);
select tst.expect('прежний ответственный больше не пишет', tst.try('MR', $q$select motivation_save('WM', '{"recipientUid":"MT1","amount":5000}'::jsonb)$q$), 'deny:42501');
select tst.expect('прежний ответственный не удаляет', tst.try('MR', format($q$select motivation_delete('WM', %L)$q$, current_setting('tst.m1'))), 'deny:42501');
select tst.expect('новый ответственный пишет', tst.try('MT2', $q$select motivation_save('WM', '{"recipientUid":"MT1","amount":5000}'::jsonb)$q$), 'ok:1');
select tst.expect('Owner снимает ответственного',
  tst.cval('MO', $q$select coalesce(motivation_set_responsible('WM', null) ->> 'responsibleUid', 'нет')$q$), 'нет');
select tst.expect('без ответственного MT2 не пишет', tst.try('MT2', $q$select motivation_save('WM', '{"recipientUid":"MT1","amount":5000}'::jsonb)$q$), 'deny:42501');
update public.rows_members set role = 'manager' where workspace_id = 'WM' and uid = 'MTL';
select tst.expect('снятый с Тимлида больше не пишет', tst.try('MTL', $q$select motivation_save('WM', '{"recipientUid":"MT1","amount":5000}'::jsonb)$q$), 'deny:42501');
select tst.expect('Тимлид+ по-прежнему пишет', tst.try('MLP', $q$select motivation_save('WM', '{"recipientUid":"MT1","amount":5000}'::jsonb)$q$), 'ok:1');

-- ---------------------------------------------------------------------
-- Лимит частоты: 30 новых за 10 минут на человека.
-- ---------------------------------------------------------------------
select tst.run('MLP', $q$select motivation_save('WM', '{"recipientUid":"MT1","amount":5000}'::jsonb) from generate_series(1, 30)$q$);
select tst.expect('Тимлид+ набрал 30 записей',
  (select count(*)::text from public.motivations where workspace_id = 'WM' and created_by = 'MLP'), '30');
select tst.expect('31-я за 10 минут — NV421', tst.try('MLP', $q$select motivation_save('WM', '{"recipientUid":"MT1","amount":5000}'::jsonb)$q$), 'deny:NV421');
select tst.expect('правка под лимитом проходит',
  tst.try('MLP', format($q$select motivation_save('WM', jsonb_build_object('id',%L,'recipientUid','MT1','amount',7000))$q$, current_setting('tst.m1'))), 'ok:1');
select tst.expect('лимит у другого не мешает', tst.try('MO', $q$select motivation_save('WM', '{"recipientUid":"MT1","amount":5000}'::jsonb)$q$), 'ok:1');

-- ---------------------------------------------------------------------
-- Повторный накат: данные на месте.
-- ---------------------------------------------------------------------
select set_config('tst.before', (select md5(string_agg(id || amount::text || coalesce(deleted_at::text, '-'), ',' order by id)) from public.motivations), false);
\ir ../migrations/20261063_motivations.sql
select tst.expect('повторный накат не трогает данные',
  (select md5(string_agg(id || amount::text || coalesce(deleted_at::text, '-'), ',' order by id)) from public.motivations), current_setting('tst.before'));
select tst.expect('после наката таблицы закрыты', tst.try('MO', $q$select * from motivations$q$, true), 'deny');

-- ---------------------------------------------------------------------
select case when ok then '  OK  ' else 'FAIL  ' end || label || case when ok then '' else '  → ' || got end
from tst.results order by n;
select format('ПРОВЕРОК: %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
