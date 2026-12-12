-- =====================================================================
-- Проверки 20261064_os_queue.sql: «Очередь ОС».
-- Запускать ПОСЛЕ desk_rows_rls.sql (хелперы tst.*). Свои workspace:
-- WQ — QO Owner (создатель), QG выданный Owner, QTL Тимлид, QLP Тимлид+,
-- QR ОС (станет ответственным), QS1..QS3 ОС, QTO Тимлид + ОС, QT технарь,
-- QV Viewer; WX — чужой (XO Owner, XS ОС).
-- Итог — «ПРОВЕРОК: N, ПРОВАЛЕНО: 0».
-- =====================================================================
\set ON_ERROR_STOP 1
set client_min_messages = warning;
truncate tst.results;

-- Значение от лица uid (без отката). Ошибка — 'error:<код>'.
create or replace function tst.qv(uid text, sql text) returns text language plpgsql as $$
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

-- Версия очереди глазами Owner.
create or replace function tst.qrev() returns text language sql as $$
  select rev::text from public.os_queue_settings where workspace_id = 'WQ'
$$;
create or replace function tst.qnext(shift text) returns text language sql as $$
  select coalesce(public.os_queue_next('WQ', shift), '-')
$$;
create or replace function tst.qorder(p_shift text) returns text language sql as $$
  select coalesce(string_agg(uid || case when paused then '(p)' else '' end, ',' order by pos), '')
  from public.os_queue_members where workspace_id = 'WQ' and shift = p_shift
$$;

insert into public.rows_workspaces (workspace_id, owner_id, live) values ('WQ', 'QO', true), ('WX', 'XO', true) on conflict do nothing;
insert into public.rows_members (workspace_id, uid, role, extra_roles) values
  ('WQ', 'QO', 'owner', '{}'),
  ('WQ', 'QG', 'owner', '{}'),
  ('WQ', 'QTL', 'teamlead', '{}'),
  ('WQ', 'QLP', 'leadplus', '{}'),
  ('WQ', 'QR', 'os', '{}'),
  ('WQ', 'QS1', 'os', '{}'),
  ('WQ', 'QS2', 'os', '{}'),
  ('WQ', 'QS3', 'os', '{}'),
  ('WQ', 'QTO', 'teamlead', '{os}'),
  ('WQ', 'QT', 'manager', '{}'),
  ('WQ', 'QV', 'viewer', '{}'),
  ('WX', 'XO', 'owner', '{}'),
  ('WX', 'XS', 'os', '{}')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Таблицы закрыты.
-- ---------------------------------------------------------------------
select tst.expect('прямое чтение очереди — отказ', tst.try('QO', $q$select * from os_queue_members$q$, true), 'deny');
select tst.expect('прямое чтение журнала — отказ', tst.try('QO', $q$select * from os_queue_issues$q$, true), 'deny');
select tst.expect('прямое чтение настроек — отказ', tst.try('QTL', $q$select * from os_queue_settings$q$, true), 'deny');
select tst.expect('прямая вставка в очередь — отказ',
  tst.try('QO', $q$insert into os_queue_members (workspace_id, uid, shift) values ('WQ','QS1','day')$q$), 'deny');
select tst.expect('прямая вставка ответственного — отказ',
  tst.try('QS1', $q$insert into os_queue_responsibles (workspace_id, uid) values ('WQ','QS1')$q$), 'deny');
select tst.expect('внутренний помощник закрыт', tst.try('QO', $q$select os_queue_can_manage('WQ')$q$), 'deny:42501');
select tst.expect('снимок без проверки закрыт', tst.try('QT', $q$select os_queue_state('WQ')$q$), 'deny:42501');

-- ---------------------------------------------------------------------
-- Кто видит.
-- ---------------------------------------------------------------------
select tst.expect('Owner видит', tst.try('QO', $q$select os_queue_get('WQ')$q$), 'ok:1');
select tst.expect('выданный Owner видит', tst.try('QG', $q$select os_queue_get('WQ')$q$), 'ok:1');
select tst.expect('Тимлид видит', tst.try('QTL', $q$select os_queue_get('WQ')$q$), 'ok:1');
select tst.expect('Тимлид+ видит', tst.try('QLP', $q$select os_queue_get('WQ')$q$), 'ok:1');
select tst.expect('ОС видит', tst.try('QS1', $q$select os_queue_get('WQ')$q$), 'ok:1');
select tst.expect('Тимлид + ОС видит', tst.try('QTO', $q$select os_queue_get('WQ')$q$), 'ok:1');
select tst.expect('технарь НЕ видит', tst.try('QT', $q$select os_queue_get('WQ')$q$), 'deny:42501');
select tst.expect('Viewer НЕ видит', tst.try('QV', $q$select os_queue_get('WQ')$q$), 'deny:42501');
select tst.expect('чужой Owner НЕ видит', tst.try('XO', $q$select os_queue_get('WQ')$q$), 'deny:42501');
select tst.expect('чужой ОС НЕ видит', tst.try('XS', $q$select os_queue_get('WQ')$q$), 'deny:42501');
select tst.expect('анонимный ключ НЕ видит', tst.try('__anon_key__', $q$select os_queue_get('WQ')$q$), 'deny:42501');
select tst.expect('поддельный токен НЕ видит', tst.try('__forged__:QO', $q$select os_queue_get('WQ')$q$), 'deny:42501');
select tst.expect('пустая очередь: следующий день — null', tst.qv('QO', $q$select coalesce(os_queue_get('WQ') -> 'next' ->> 'day', 'null')$q$), 'null');
select tst.expect('canManage у ОС — нет', tst.qv('QS1', $q$select os_queue_get('WQ') ->> 'canManage'$q$), 'false');
select tst.expect('canManage у Тимлида', tst.qv('QTL', $q$select os_queue_get('WQ') ->> 'canManage'$q$), 'true');
select tst.expect('canManage у Тимлид+', tst.qv('QLP', $q$select os_queue_get('WQ') ->> 'canManage'$q$), 'true');
select tst.expect('canAssign (ответственных) у ОС — нет', tst.qv('QS1', $q$select os_queue_get('WQ') ->> 'canAssign'$q$), 'false');
select tst.expect('isOs у ОС', tst.qv('QS1', $q$select os_queue_get('WQ') ->> 'isOs'$q$), 'true');

-- ---------------------------------------------------------------------
-- Ответственные.
-- ---------------------------------------------------------------------
select tst.expect('ОС не назначает ответственного', tst.try('QS1', $q$select os_queue_set_responsible('WQ','QS1',true)$q$), 'deny:42501');
select tst.expect('технарь не назначает', tst.try('QT', $q$select os_queue_set_responsible('WQ','QR',true)$q$), 'deny:42501');
select tst.expect('чужой Owner не назначает', tst.try('XO', $q$select os_queue_set_responsible('WQ','QR',true)$q$), 'deny:42501');
select tst.expect('ответственный — только ОС (технарь)', tst.try('QTL', $q$select os_queue_set_responsible('WQ','QT',true)$q$), 'deny:NV420');
select tst.expect('ответственный — только ОС (чужой)', tst.try('QTL', $q$select os_queue_set_responsible('WQ','XS',true)$q$), 'deny:NV420');
select tst.expect('Тимлид назначает ответственного',
  tst.qv('QTL', $q$select os_queue_set_responsible('WQ','QR',true) -> 'responsibles' ->> 0$q$), 'QR');
select tst.expect('Owner назначает второго', tst.qv('QO', $q$select jsonb_array_length(os_queue_set_responsible('WQ','QS3',true) -> 'responsibles')::text$q$), '2');
select tst.expect('Тимлид+ снимает', tst.qv('QLP', $q$select jsonb_array_length(os_queue_set_responsible('WQ','QS3',false) -> 'responsibles')::text$q$), '1');
select tst.expect('ответственный сам ответственных не назначает', tst.try('QR', $q$select os_queue_set_responsible('WQ','QS1',true)$q$), 'deny:42501');
select tst.expect('canManage у ответственного', tst.qv('QR', $q$select os_queue_get('WQ') ->> 'canManage'$q$), 'true');

-- ---------------------------------------------------------------------
-- Состав.
-- ---------------------------------------------------------------------
select tst.expect('ОС не ставит в очередь', tst.try('QS1', $q$select os_queue_add('WQ','QS1','day')$q$), 'deny:42501');
select tst.expect('технарь не ставит', tst.try('QT', $q$select os_queue_add('WQ','QS1','day')$q$), 'deny:42501');
select tst.expect('в очередь только ОС (технарь)', tst.try('QR', $q$select os_queue_add('WQ','QT','day')$q$), 'deny:NV420');
select tst.expect('в очередь только ОС (чужой)', tst.try('QR', $q$select os_queue_add('WQ','XS','day')$q$), 'deny:NV420');
select tst.expect('кривая смена', tst.try('QR', $q$select os_queue_add('WQ','QS1','evening')$q$), 'deny:22023');
select tst.run('QR', $q$select os_queue_add('WQ','QS1','day')$q$);
select tst.run('QTL', $q$select os_queue_add('WQ','QS2','day')$q$);
select tst.run('QTL', $q$select os_queue_add('WQ','QS3','day')$q$);
select tst.run('QTL', $q$select os_queue_add('WQ','QTO','night')$q$);
select tst.expect('состав дня по порядку', tst.qorder('day'), 'QS1,QS2,QS3');
select tst.expect('повторное добавление место не меняет',
  tst.qv('QTL', $q$select (os_queue_add('WQ','QS1','day') -> 'next' ->> 'day')$q$), 'QS1');
select tst.expect('ночь', tst.qorder('night'), 'QTO');
select tst.expect('следующий днём — первый', tst.qnext('day'), 'QS1');

-- ---------------------------------------------------------------------
-- Выдача и round-robin.
-- ---------------------------------------------------------------------
select set_config('tst.rev', tst.qrev(), false);
select tst.expect('ОС не выдаёт',
  tst.try('QS2', format($q$select os_queue_issue('WQ','day','QS1',%s,'{"summary":{"client":"Тест"}}'::jsonb)$q$, current_setting('tst.rev'))), 'deny:42501');
select tst.expect('технарь не выдаёт',
  tst.try('QT', format($q$select os_queue_issue('WQ','day','QS1',%s,'{"summary":{"client":"Тест"}}'::jsonb)$q$, current_setting('tst.rev'))), 'deny:42501');
select tst.expect('без имени клиента — 22023',
  tst.try('QR', format($q$select os_queue_issue('WQ','day','QS1',%s,'{"summary":{"client":"  "}}'::jsonb)$q$, current_setting('tst.rev'))), 'deny:22023');
select tst.expect('без версии — 22023',
  tst.try('QR', $q$select os_queue_issue('WQ','day','QS1',null,'{"summary":{"client":"Тест"}}'::jsonb)$q$), 'deny:22023');
select tst.expect('получатель не из этой смены — NV420',
  tst.try('QR', format($q$select os_queue_issue('WQ','day','QTO',%s,'{"summary":{"client":"Тест"}}'::jsonb)$q$, current_setting('tst.rev'))), 'deny:NV420');
select tst.expect('получатель технарь — NV420',
  tst.try('QR', format($q$select os_queue_issue('WQ','day','QT',%s,'{"summary":{"client":"Тест"}}'::jsonb)$q$, current_setting('tst.rev'))), 'deny:NV420');
select tst.expect('слишком длинный заказ — 22023',
  tst.try('QR', format($q$select os_queue_issue('WQ','day','QS1',%s,jsonb_build_object('summary',jsonb_build_object('client','Тест'),'payload',jsonb_build_object('note',repeat('я',20001))))$q$, current_setting('tst.rev'))), 'deny:22023');
select tst.expect('ответственный выдаёт следующему',
  tst.qv('QR', format($q$select os_queue_issue('WQ','day','QS1',%s,'{"recipientName":"Алия","issuerName":"Рустам","summary":{"client":"Тестовый Клиент","minutes":2,"total":156500},"payload":{"client":"Тестовый Клиент","phone":"+7 900 000 00 00"}}'::jsonb) -> 'issue' ->> 'status'$q$, current_setting('tst.rev'))), 'pending');
select set_config('tst.i1', (select id from public.os_queue_issues where workspace_id = 'WQ' order by issued_at desc limit 1), false);
select tst.expect('выдача: автор из токена, сводка без лишнего',
  (select issued_by || '|' || issued_by_name || '|' || recipient_name || '|' || (summary ->> 'client') || '|' || (summary ->> 'total') || '|' || coalesce(summary ->> 'phone', '-')
   from public.os_queue_issues where id = current_setting('tst.i1')), 'QR|Рустам|Алия|Тестовый Клиент|156500|-');
select tst.expect('получивший ушёл в конец', tst.qorder('day'), 'QS2,QS3,QS1');
select tst.expect('следующий — второй', tst.qnext('day'), 'QS2');
select tst.expect('версия выросла', (tst.qrev()::bigint > current_setting('tst.rev')::bigint)::text, 'true');

-- Гонка: двое выдают по одной и той же версии — второй получает NV409.
select set_config('tst.rev', tst.qrev(), false);
select tst.expect('первый из двух выдающих успевает',
  tst.qv('QTL', format($q$select os_queue_issue('WQ','day','QS2',%s,'{"summary":{"client":"Гонка А"}}'::jsonb) -> 'issue' ->> 'recipientUid'$q$, current_setting('tst.rev'))), 'QS2');
select tst.expect('второй — «очередь изменилась»',
  tst.try('QR', format($q$select os_queue_issue('WQ','day','QS2',%s,'{"summary":{"client":"Гонка Б"}}'::jsonb)$q$, current_setting('tst.rev'))), 'deny:NV409');
select tst.expect('второй выдал ничего — в журнале одна «Гонка»',
  (select count(*)::text from public.os_queue_issues where workspace_id = 'WQ' and summary ->> 'client' like 'Гонка%'), '1');
select tst.expect('после гонки порядок', tst.qorder('day'), 'QS3,QS1,QS2');

-- Выдача не следующему (выбрал вручную) — тоже в конец.
select set_config('tst.rev', tst.qrev(), false);
select tst.expect('выдача любому ОС смены',
  tst.qv('QO', format($q$select os_queue_issue('WQ','day','QS1',%s,'{"summary":{"client":"Ручной"}}'::jsonb) -> 'issue' ->> 'recipientUid'$q$, current_setting('tst.rev'))), 'QS1');
select tst.expect('ручная выдача — получатель в конец', tst.qorder('day'), 'QS3,QS2,QS1');

-- ---------------------------------------------------------------------
-- Пауза и пропуск.
-- ---------------------------------------------------------------------
select tst.expect('ОС ставит паузу себе', tst.try('QS3', $q$select os_queue_set_paused('WQ','QS3',true)$q$), 'ok:1');
select tst.run('QS3', $q$select os_queue_set_paused('WQ','QS3',true)$q$);
select tst.expect('ОС не ставит паузу другому', tst.try('QS3', $q$select os_queue_set_paused('WQ','QS2',true)$q$), 'deny:42501');
select tst.expect('технарь паузу не ставит', tst.try('QT', $q$select os_queue_set_paused('WQ','QS2',true)$q$), 'deny:42501');
select tst.expect('паузу себе — только если в очереди', tst.try('QR', $q$select os_queue_set_paused('WQ','QR',true)$q$), 'deny:NV420');
select tst.expect('на паузе пропускается', tst.qnext('day'), 'QS2');
select tst.expect('выдача на паузе — вручную можно',
  tst.try('QTL', format($q$select os_queue_issue('WQ','day','QS3',%s,'{"summary":{"client":"Пауза"}}'::jsonb)$q$, tst.qrev())), 'ok:1');
select set_config('tst.rev', tst.qrev(), false);
select tst.expect('пропуск по старой версии — NV409',
  tst.try('QTL', format($q$select os_queue_skip('WQ','day',%s)$q$, current_setting('tst.rev')::bigint - 1)), 'deny:NV409');
select tst.expect('ОС не пропускает', tst.try('QS2', $q$select os_queue_skip('WQ','day',null)$q$), 'deny:42501');
select tst.expect('пропуск: следующий уходит в конец',
  tst.qv('QTL', format($q$select os_queue_skip('WQ','day',%s) -> 'next' ->> 'day'$q$, current_setting('tst.rev'))), 'QS1');
select tst.expect('после пропуска', tst.qorder('day'), 'QS3(p),QS1,QS2');
select tst.run('QS3', $q$select os_queue_set_paused('WQ','QS3',false)$q$);
select tst.expect('«на месте» — снова следующий', tst.qnext('day'), 'QS3');
select tst.expect('ответственный ставит паузу другому', tst.try('QR', $q$select os_queue_set_paused('WQ','QS1',true)$q$), 'ok:1');

-- ---------------------------------------------------------------------
-- Порядок.
-- ---------------------------------------------------------------------
select tst.run('QTL', $q$select os_queue_move('WQ','QS2','first')$q$);
select tst.expect('«поставить следующим»', tst.qorder('day'), 'QS2,QS3,QS1');
select tst.run('QTL', $q$select os_queue_move('WQ','QS1','up')$q$);
select tst.expect('кнопка ↑', tst.qorder('day'), 'QS2,QS1,QS3');
select tst.run('QTL', $q$select os_queue_move('WQ','QS2','down')$q$);
select tst.expect('кнопка ↓', tst.qorder('day'), 'QS1,QS2,QS3');
select tst.run('QTL', $q$select os_queue_move('WQ','QS1','last')$q$);
select tst.expect('в конец', tst.qorder('day'), 'QS2,QS3,QS1');
select tst.expect('неизвестное действие', tst.try('QTL', $q$select os_queue_move('WQ','QS1','sideways')$q$), 'deny:22023');
select tst.expect('ОС не двигает', tst.try('QS1', $q$select os_queue_move('WQ','QS1','first')$q$), 'deny:42501');
select tst.run('QR', $q$select os_queue_reorder('WQ','day', array['QS3','QS1','QS2'])$q$);
select tst.expect('перетаскивание (порядок целиком)', tst.qorder('day'), 'QS3,QS1,QS2');
select tst.run('QR', $q$select os_queue_reorder('WQ','day', array['QS2','XS'])$q$);
select tst.expect('неполный порядок: остальные после, чужие игнор', tst.qorder('day'), 'QS2,QS3,QS1');
select tst.expect('пустой порядок — 22023', tst.try('QR', $q$select os_queue_reorder('WQ','day', array[]::text[])$q$), 'deny:22023');

-- ---------------------------------------------------------------------
-- Смены.
-- ---------------------------------------------------------------------
select tst.run('QTL', $q$select os_queue_add('WQ','QS3','night')$q$);
select tst.expect('перенос в ночь: из дня ушёл', tst.qorder('day'), 'QS2,QS1');
select tst.expect('перенос в ночь: в конце ночи', tst.qorder('night'), 'QTO,QS3');
select tst.expect('следующий ночью', tst.qnext('night'), 'QTO');
select tst.expect('выдача ночью (Тимлид + ОС получает)',
  tst.qv('QR', format($q$select os_queue_issue('WQ','night','QTO',%s,'{"summary":{"client":"Ночной"}}'::jsonb) -> 'issue' ->> 'shift'$q$, tst.qrev())), 'night');
select tst.expect('ночная очередь сдвинулась, дневная нет', tst.qorder('night') || ' / ' || tst.qorder('day'), 'QS3,QTO / QS2,QS1');
select tst.expect('границы смен меняет ответственный',
  tst.qv('QR', $q$select os_queue_set_bounds('WQ', 600, 1320) -> 'settings' ->> 'dayStart'$q$), '600');
select tst.expect('границы равны — 22023', tst.try('QTL', $q$select os_queue_set_bounds('WQ', 600, 600)$q$), 'deny:22023');
select tst.expect('границы вне суток — 22023', tst.try('QTL', $q$select os_queue_set_bounds('WQ', 600, 1440)$q$), 'deny:22023');
select tst.expect('ОС границы не меняет', tst.try('QS1', $q$select os_queue_set_bounds('WQ', 540, 1260)$q$), 'deny:42501');

-- Состав смены: запомнить → очистить → вернуть.
select tst.run('QTL', $q$select os_queue_save_template('WQ','day')$q$);
select tst.run('QTL', $q$select os_queue_clear('WQ','day')$q$);
select tst.expect('смена очищена', tst.qorder('day'), '');
select tst.run('QTL', $q$select os_queue_apply_template('WQ','day')$q$);
select tst.expect('состав вернулся в том же порядке', tst.qorder('day'), 'QS2,QS1');
select tst.expect('нет сохранённого состава — P0002', tst.try('QTL', $q$select os_queue_apply_template('WQ','night')$q$), 'deny:P0002');
select tst.expect('ОС состав не сохраняет', tst.try('QS1', $q$select os_queue_save_template('WQ','day')$q$), 'deny:42501');

-- ---------------------------------------------------------------------
-- Видимость журнала.
-- ---------------------------------------------------------------------
select tst.expect('получатель видит разобранный заказ',
  tst.qv('QS1', format($q$select e -> 'payload' ->> 'phone' from jsonb_array_elements(os_queue_get('WQ') -> 'issues') e where e ->> 'id' = %L$q$, current_setting('tst.i1'))), '+7 900 000 00 00');
select tst.expect('другой ОС видит только сводку',
  tst.qv('QS2', format($q$select coalesce(e -> 'payload' ->> 'phone', 'нет') || '|' || (e -> 'summary' ->> 'client') from jsonb_array_elements(os_queue_get('WQ') -> 'issues') e where e ->> 'id' = %L$q$, current_setting('tst.i1'))), 'нет|Тестовый Клиент');
select tst.expect('выдающий видит заказ',
  tst.qv('QTL', format($q$select e -> 'payload' ->> 'phone' from jsonb_array_elements(os_queue_get('WQ') -> 'issues') e where e ->> 'id' = %L$q$, current_setting('tst.i1'))), '+7 900 000 00 00');

-- ---------------------------------------------------------------------
-- Доставка на стол.
-- ---------------------------------------------------------------------
select tst.expect('получателю есть что довезти',
  tst.qv('QS1', $q$select (select count(*) from jsonb_array_elements(os_queue_pending('WQ')) e where e ->> 'recipientUid' = 'QS1')::text$q$), '2');
select tst.expect('другому ОС довозить нечего', tst.qv('QS2', $q$select jsonb_array_length(os_queue_pending('WQ'))::text$q$), '1');
select tst.expect('свежие чужие Owner не довозит', tst.qv('QO', $q$select jsonb_array_length(os_queue_pending('WQ'))::text$q$), '0');
select tst.expect('технарь pending не видит', tst.try('QT', $q$select os_queue_pending('WQ')$q$), 'deny:42501');
select tst.expect('чужой ОС не захватывает', tst.try('QS2', format($q$select os_queue_claim('WQ',%L)$q$, current_setting('tst.i1'))), 'deny:42501');
select tst.expect('Тимлид не захватывает', tst.try('QTL', format($q$select os_queue_claim('WQ',%L)$q$, current_setting('tst.i1'))), 'deny:42501');
select set_config('tst.tok1', tst.qv('QS1', format($q$select os_queue_claim('WQ',%L) ->> 'claimToken'$q$, current_setting('tst.i1'))), false);
select tst.expect('получатель захватывает и получает токен', (length(current_setting('tst.tok1')) = 36)::text, 'true');
select tst.expect('токен не утекает в журнал',
  tst.qv('QS1', format($q$select coalesce(e ->> 'claimToken', 'нет') from jsonb_array_elements(os_queue_get('WQ') -> 'issues') e where e ->> 'id' = %L$q$, current_setting('tst.i1'))), 'нет');
select tst.expect('та же учётка второй вкладкой при живом захвате — null',
  tst.qv('QS1', format($q$select coalesce(os_queue_claim('WQ',%L)::text, 'null')$q$, current_setting('tst.i1'))), 'null');
select tst.expect('Owner при свежем захвате получает null',
  tst.qv('QO', format($q$select coalesce(os_queue_claim('WQ',%L)::text, 'null')$q$, current_setting('tst.i1'))), 'null');
select tst.expect('захваченная выдача не в pending даже у держателя',
  tst.qv('QS1', format($q$select (select count(*) from jsonb_array_elements(os_queue_pending('WQ')) e where e ->> 'id' = %L)::text$q$, current_setting('tst.i1'))), '0');
select tst.expect('продление чужим токеном — false',
  tst.qv('QS1', format($q$select os_queue_renew('WQ',%L,'00000000-0000-0000-0000-000000000000')::text$q$, current_setting('tst.i1'))), 'false');
select tst.expect('продление своим токеном — true',
  tst.qv('QS1', format($q$select os_queue_renew('WQ',%L,%L)::text$q$, current_setting('tst.i1'), current_setting('tst.tok1'))), 'true');
select tst.expect('Owner с чужим токеном доставку не отмечает',
  tst.try('QO', format($q$select os_queue_delivered('WQ',%L,%L,'osdesk_QS1','','r9')$q$, current_setting('tst.i1'), current_setting('tst.tok1'))), 'deny:42501');
select tst.expect('держатель без верного токена доставку не отмечает',
  tst.try('QS1', format($q$select os_queue_delivered('WQ',%L,'x','osdesk_QS1','','r9')$q$, current_setting('tst.i1'))), 'deny:42501');
select tst.expect('отмена, пока заказ ложится, — NV423 (не последняя тоже)',
  tst.try('QR', format($q$select os_queue_cancel('WQ',%L)$q$, current_setting('tst.i1'))), 'deny:NV423');
select tst.expect('доставка без адреса — 22023',
  tst.try('QS1', format($q$select os_queue_delivered('WQ',%L,%L,'','','')$q$, current_setting('tst.i1'), current_setting('tst.tok1'))), 'deny:22023');
select tst.expect('держатель отмечает доставку',
  tst.qv('QS1', format($q$select os_queue_delivered('WQ',%L,%L,'osdesk_QS1','m_2026_12','r9') ->> 'status'$q$, current_setting('tst.i1'), current_setting('tst.tok1'))), 'delivered');
select tst.expect('повтор отметки тем же токеном — без ошибки',
  tst.qv('QS1', format($q$select os_queue_delivered('WQ',%L,%L,'osdesk_QS1','m_2026_12','r9') ->> 'status'$q$, current_setting('tst.i1'), current_setting('tst.tok1'))), 'delivered');
select tst.expect('адрес строки в журнале',
  tst.qv('QS1', format($q$select e -> 'desk' ->> 'row' from jsonb_array_elements(os_queue_get('WQ') -> 'issues') e where e ->> 'id' = %L$q$, current_setting('tst.i1'))), 'r9');
select tst.expect('доставленное больше не захватывается',
  tst.qv('QS1', format($q$select coalesce(os_queue_claim('WQ',%L)::text, 'null')$q$, current_setting('tst.i1'))), 'null');
-- Страховка Owner: выдача висит дольше 20 с.
update public.os_queue_issues set issued_at = issued_at - 30000 where workspace_id = 'WQ' and summary ->> 'client' = 'Ручной';
select tst.expect('зависшую выдачу видит Owner', tst.qv('QO', $q$select (select count(*) from jsonb_array_elements(os_queue_pending('WQ')) e where e -> 'summary' ->> 'client' = 'Ручной')::text$q$), '1');
select tst.expect('Тимлид чужие не довозит', tst.qv('QTL', $q$select jsonb_array_length(os_queue_pending('WQ'))::text$q$), '0');
select set_config('tst.i2', (select id from public.os_queue_issues where workspace_id = 'WQ' and summary ->> 'client' = 'Ручной'), false);
select set_config('tst.tokA', tst.qv('QO', format($q$select os_queue_claim('WQ',%L) ->> 'claimToken'$q$, current_setting('tst.i2'))), false);
select tst.expect('Owner захватывает зависшую', (length(current_setting('tst.tokA')) = 36)::text, 'true');
-- Захват протух (сессия уснула посреди записи) — та же учётка берёт заново.
update public.os_queue_issues set claim_at = claim_at - 130000 where id = current_setting('tst.i2');
select set_config('tst.tokB', tst.qv('QO', format($q$select os_queue_claim('WQ',%L) ->> 'claimToken'$q$, current_setting('tst.i2'))), false);
select tst.expect('протухший захват — новый токен той же учётке',
  (length(current_setting('tst.tokB')) = 36 and current_setting('tst.tokB') <> current_setting('tst.tokA'))::text, 'true');
select tst.expect('два токена одного uid: старый доставку не отмечает',
  tst.try('QO', format($q$select os_queue_delivered('WQ',%L,%L,'osdesk_QS1','','r1')$q$, current_setting('tst.i2'), current_setting('tst.tokA'))), 'deny:42501');
select tst.expect('два токена одного uid: старый не продлевает',
  tst.qv('QO', format($q$select os_queue_renew('WQ',%L,%L)::text$q$, current_setting('tst.i2'), current_setting('tst.tokA'))), 'false');
select tst.run('QO', format($q$select os_queue_release('WQ',%L,%L,'старая сессия')$q$, current_setting('tst.i2'), current_setting('tst.tokA')));
select tst.expect('два токена одного uid: старый не отпускает чужой захват',
  (select claim_token = current_setting('tst.tokB') and last_error is null from public.os_queue_issues where id = current_setting('tst.i2'))::text, 'true');
select tst.run('QO', format($q$select os_queue_release('WQ',%L,%L,'нет вкладки')$q$, current_setting('tst.i2'), current_setting('tst.tokB')));
select tst.expect('сбой отпускает захват и пишет причину',
  (select coalesce(claim_uid, '-') || '|' || coalesce(claim_token, '-') || '|' || last_error || '|' || attempts from public.os_queue_issues where id = current_setting('tst.i2')), '-|-|нет вкладки|2');
select tst.expect('пауза после второй неудачи — 30 с',
  (select (next_try_at - public.os_queue_now_ms()) between 25000 and 30000 from public.os_queue_issues where id = current_setting('tst.i2'))::text, 'true');
select tst.expect('в паузе выдачи нет в pending',
  tst.qv('QO', format($q$select (select count(*) from jsonb_array_elements(os_queue_pending('WQ')) e where e ->> 'id' = %L)::text$q$, current_setting('tst.i2'))), '0');
select tst.expect('в паузе claim не отдаёт',
  tst.qv('QO', format($q$select coalesce(os_queue_claim('WQ',%L)::text, 'null')$q$, current_setting('tst.i2'))), 'null');
update public.os_queue_issues set attempts = 9 where id = current_setting('tst.i2');
select tst.run('QO', format($q$select os_queue_release('WQ',%L,%L,'x')$q$, current_setting('tst.i2'), current_setting('tst.tokB')));
select tst.expect('release без захвата ничего не меняет',
  (select last_error from public.os_queue_issues where id = current_setting('tst.i2')), 'нет вкладки');
update public.os_queue_issues set next_try_at = public.os_queue_now_ms() - 1 where id = current_setting('tst.i2');
select set_config('tst.tokC', tst.qv('QO', format($q$select os_queue_claim('WQ',%L) ->> 'claimToken'$q$, current_setting('tst.i2'))), false);
select tst.expect('пауза кончилась — снова захватывается', (length(current_setting('tst.tokC')) = 36)::text, 'true');
select tst.run('QO', format($q$select os_queue_release('WQ',%L,%L,'ещё раз')$q$, current_setting('tst.i2'), current_setting('tst.tokC')));
select tst.expect('пауза не больше 10 минут',
  (select (next_try_at - public.os_queue_now_ms()) between 595000 and 600000 from public.os_queue_issues where id = current_setting('tst.i2'))::text, 'true');

-- ---------------------------------------------------------------------
-- Отмена последней выдачи.
-- ---------------------------------------------------------------------
select set_config('tst.before', tst.qorder('day'), false);
select tst.expect('выдача для отмены',
  tst.qv('QTL', format($q$select os_queue_issue('WQ','day','QS2',%s,'{"summary":{"client":"Отменим"}}'::jsonb) -> 'issue' ->> 'status'$q$, tst.qrev())), 'pending');
select set_config('tst.i3', (select id from public.os_queue_issues where workspace_id = 'WQ' and summary ->> 'client' = 'Отменим'), false);
select tst.expect('ОС не отменяет', tst.try('QS1', format($q$select os_queue_cancel('WQ',%L)$q$, current_setting('tst.i3'))), 'deny:42501');
select set_config('tst.tok3', tst.qv('QS2', format($q$select os_queue_claim('WQ',%L) ->> 'claimToken'$q$, current_setting('tst.i3'))), false);
select tst.expect('пока ложится — отменить нельзя', tst.try('QR', format($q$select os_queue_cancel('WQ',%L)$q$, current_setting('tst.i3'))), 'deny:NV423');
-- Захват протух посреди записи — отменить уже можно.
update public.os_queue_issues set claim_at = claim_at - 130000 where id = current_setting('tst.i3');
select tst.expect('отменить не последнюю — NV423', tst.try('QTL', format($q$select os_queue_cancel('WQ',%L)$q$, current_setting('tst.i2'))), 'deny:NV423');
select tst.expect('ответственный отменяет последнюю',
  tst.qv('QR', format($q$select os_queue_cancel('WQ',%L) -> 'issue' ->> 'status'$q$, current_setting('tst.i3'))), 'cancelled');
select tst.expect('порядок вернулся ровно прежним', tst.qorder('day'), current_setting('tst.before'));
select tst.expect('отмена не трогает захват',
  (select claim_uid || '|' || (claim_token = current_setting('tst.tok3'))::text from public.os_queue_issues where id = current_setting('tst.i3')), 'QS2|true');
select tst.expect('отменили, пока ложилась: доставка своим токеном оставляет «отменена»',
  tst.qv('QS2', format($q$select (os_queue_delivered('WQ',%L,%L,'osdesk_QS2','m_2026_12','r7') -> 'desk' ->> 'row')$q$, current_setting('tst.i3'), current_setting('tst.tok3')))
  || '|' || (select status from public.os_queue_issues where id = current_setting('tst.i3')), 'r7|cancelled');
select tst.expect('повторная отмена — NV423', tst.try('QR', format($q$select os_queue_cancel('WQ',%L)$q$, current_setting('tst.i3'))), 'deny:NV423');
select tst.expect('отменённую не довозят',
  tst.qv('QS2', format($q$select (select count(*) from jsonb_array_elements(os_queue_pending('WQ')) e where e ->> 'id' = %L)::text$q$, current_setting('tst.i3'))), '0');
-- Очередь меняли после выдачи — получатель становится следующим.
select tst.qv('QTL', format($q$select os_queue_issue('WQ','day','QS2',%s,'{"summary":{"client":"Отменим-2"}}'::jsonb) ->> 'issue'$q$, tst.qrev()));
select set_config('tst.i4', (select id from public.os_queue_issues where workspace_id = 'WQ' and summary ->> 'client' = 'Отменим-2'), false);
select tst.run('QTL', $q$select os_queue_set_paused('WQ','QS1',false)$q$);
select tst.run('QTL', $q$select os_queue_cancel('WQ', current_setting('tst.i4'))$q$);
select tst.expect('очередь меняли — получатель стал следующим', tst.qnext('day'), 'QS2');
-- Позже 3 минут — нельзя.
select tst.qv('QTL', format($q$select os_queue_issue('WQ','day','QS2',%s,'{"summary":{"client":"Старая"}}'::jsonb) ->> 'issue'$q$, tst.qrev()));
update public.os_queue_issues set issued_at = issued_at - 200000 where workspace_id = 'WQ' and summary ->> 'client' = 'Старая';
select tst.expect('позже 3 минут — NV423',
  tst.try('QTL', format($q$select os_queue_cancel('WQ',%L)$q$, (select id from public.os_queue_issues where workspace_id = 'WQ' and summary ->> 'client' = 'Старая'))), 'deny:NV423');

-- ---------------------------------------------------------------------
-- Лимит частоты.
-- ---------------------------------------------------------------------
insert into public.os_queue_issues (workspace_id, id, shift, recipient_uid, issued_by, issued_at, status)
select 'WQ', 'fake_' || g, 'day', 'QS1', 'QLP', public.os_queue_now_ms() - 1000, 'cancelled' from generate_series(1, 40) g;
select tst.expect('41-я выдача за 10 минут — NV421',
  tst.try('QLP', format($q$select os_queue_issue('WQ','day','QS1',%s,'{"summary":{"client":"Много"}}'::jsonb)$q$, tst.qrev())), 'deny:NV421');
select tst.expect('лимит — на человека: другой выдаёт',
  tst.try('QTL', format($q$select os_queue_issue('WQ','day','QS1',%s,'{"summary":{"client":"Много"}}'::jsonb)$q$, tst.qrev())), 'ok:1');

-- ---------------------------------------------------------------------
-- Права по текущим данным.
-- ---------------------------------------------------------------------
select tst.run('QTL', $q$select os_queue_remove('WQ','QS2')$q$);
select tst.expect('убрали из очереди', tst.qorder('day'), 'QS1');
update public.rows_members set role = 'manager' where workspace_id = 'WQ' and uid = 'QR';
select tst.expect('ответственный без роли ОС — не правит', tst.try('QR', $q$select os_queue_add('WQ','QS2','day')$q$), 'deny:42501');
select tst.expect('и не видит', tst.try('QR', $q$select os_queue_get('WQ')$q$), 'deny:42501');
update public.rows_members set role = 'os' where workspace_id = 'WQ' and uid = 'QR';
select tst.run('QTL', $q$select os_queue_set_responsible('WQ','QR',false)$q$);
select tst.expect('снятый ответственный — не правит', tst.try('QR', $q$select os_queue_add('WQ','QS2','day')$q$), 'deny:42501');
update public.rows_members set role = 'manager' where workspace_id = 'WQ' and uid = 'QS3';
select tst.expect('снятая роль ОС — не «следующий» и eligible=false',
  tst.qv('QO', $q$select coalesce(os_queue_get('WQ') -> 'next' ->> 'night', 'null') || '|' || (select e ->> 'eligible' from jsonb_array_elements(os_queue_get('WQ') -> 'members') e where e ->> 'uid' = 'QS3')$q$), 'QTO|false');
select tst.expect('выдать бывшему ОС нельзя',
  tst.try('QTL', format($q$select os_queue_issue('WQ','night','QS3',%s,'{"summary":{"client":"Бывший"}}'::jsonb)$q$, tst.qrev())), 'deny:NV420');
select tst.expect('чужой workspace — Owner WX не правит WQ', tst.try('XO', $q$select os_queue_add('WQ','XS','day')$q$), 'deny:42501');

-- ---------------------------------------------------------------------
-- Звонок по выдачам: служебные поля захвата не звонят.
-- ---------------------------------------------------------------------
do $$
begin
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null
     and obj_description(to_regprocedure('realtime.send(jsonb,text,text,boolean)'), 'pg_proc') is distinct from 'nova-test-stub' then
    raise exception 'os_queue.sql: realtime.send уже есть и это не тестовая заглушка — не запускать на настоящем Supabase';
  end if;
end $$;
create schema if not exists realtime;
create table if not exists realtime.osq_test_sent (n serial, topic text);
create or replace function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void
language plpgsql as $$
begin
  insert into realtime.osq_test_sent (topic) values (topic);
end;
$$;
comment on function realtime.send(jsonb, text, text, boolean) is 'nova-test-stub';
create or replace function tst.osq_rings(sql text) returns text language plpgsql as $$
declare res text;
begin
  delete from realtime.osq_test_sent;
  perform set_config('nova.db_ring_sent', '', true);
  execute sql;
  select count(*)::text into res from realtime.osq_test_sent where topic like 'nova:WQ%:osq';
  return res;
end;
$$;
select tst.expect('звонок: только захват/попытки/ошибка — тишина',
  tst.osq_rings(format($q$update public.os_queue_issues set claim_uid = 'QO', claim_at = 1, claim_token = 't', attempts = attempts + 1, last_error = 'e', next_try_at = 5 where id = %L$q$, current_setting('tst.i2'))), '0');
select tst.expect('звонок: смена статуса — звонит',
  tst.osq_rings(format($q$update public.os_queue_issues set status = 'delivered', desk_page = 'p', desk_row = 'r' where id = %L$q$, current_setting('tst.i2'))), '1');
select tst.expect('звонок: новая выдача — звонит',
  tst.osq_rings($q$insert into public.os_queue_issues (workspace_id, id, shift, recipient_uid, issued_by, issued_at, status) values ('WQ', 'ring_x', 'day', 'QS1', 'QO', 1, 'cancelled')$q$), '1');
select tst.expect('звонок: очередь — звонит',
  tst.osq_rings($q$update public.os_queue_members set updated_at = updated_at + 1 where workspace_id = 'WQ'$q$), '1');
delete from public.os_queue_issues where id = 'ring_x';
drop function realtime.send(jsonb, text, text, boolean);
drop table realtime.osq_test_sent;

-- ---------------------------------------------------------------------
-- Повторный накат файла не ломает данные.
-- ---------------------------------------------------------------------
select set_config('tst.cnt', (select count(*)::text from public.os_queue_issues where workspace_id = 'WQ'), false);
\ir ../migrations/20261064_os_queue.sql
select tst.expect('повторный накат: журнал на месте',
  (select count(*)::text from public.os_queue_issues where workspace_id = 'WQ'), current_setting('tst.cnt'));
select tst.expect('повторный накат: очередь на месте', tst.qorder('day'), 'QS1');
