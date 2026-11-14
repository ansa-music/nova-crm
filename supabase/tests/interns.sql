-- Проверки «Стажёров» (20261055_interns.sql). Запускать ПОСЛЕ desk_rows_rls.sql
-- (хелперы tst.*). Свой workspace WIN; стажёры IX1/IX2 — НЕ участники.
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
  return 'error:' || sqlstate;
end;
$$;

-- Токен с почтой и именем — как у входа Google.
create or replace function tst.val_mail(uid text, sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object(
    'iss', 'https://securetoken.google.com/nurba-6e70d', 'aud', 'nurba-6e70d',
    'sub', uid, 'role', 'anon', 'email', lower(uid) || '@mail.test', 'name', 'Гугл ' || uid)::text, true);
  execute 'set local role anon';
  execute sql into v;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
exception when others then
  execute 'reset role';
  return 'error:' || sqlstate;
end;
$$;

create or replace function tst.code(p_name text) returns text language sql as $$
  select code from public.interns where workspace_id = 'WIN' and name = p_name
$$;
create or replace function tst.intern(p_name text) returns text language sql as $$
  select id from public.interns where workspace_id = 'WIN' and name = p_name
$$;
create or replace function tst.open_task(p_name text) returns text language sql as $$
  select t.id from public.intern_tasks t join public.interns i on i.workspace_id = t.workspace_id and i.id = t.intern_id
  where t.workspace_id = 'WIN' and i.name = p_name and t.status in ('active', 'submitted')
$$;
create or replace function tst.notes(p_target text, p_like text) returns text language sql as $$
  select count(*)::text from public.notifications where workspace_id = 'WIN' and target_uid = p_target and kind = 'intern' and title like p_like
$$;

insert into public.rows_workspaces (workspace_id, owner_id) values ('WIN', 'IO') on conflict do nothing;
insert into public.rows_workspaces (workspace_id, owner_id) values ('WIN2', 'IO2') on conflict do nothing;
insert into public.rows_members (workspace_id, uid, role, extra_roles) values
  ('WIN', 'IO', 'owner', '{}'),
  ('WIN', 'ITL', 'teamlead', '{}'),
  ('WIN', 'IM', 'manager', '{}'),
  ('WIN', 'IT', 'manager', '{}'),
  ('WIN', 'IS', 'os', '{}'),
  ('WIN2', 'IO2', 'owner', '{}')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Кто ведёт отдел.
-- ---------------------------------------------------------------------
select tst.expect('Owner видит страницу стажёров', tst.try('IO', $q$select intern_staff_state('WIN')$q$), 'ok');
select tst.expect('технарь без назначения — отказ', tst.try('IT', $q$select intern_staff_state('WIN')$q$), 'error');
select tst.expect('Тимлид без назначения — отказ', tst.try('ITL', $q$select intern_staff_state('WIN')$q$), 'error');
select tst.expect('посторонний — отказ', tst.try('IZ', $q$select intern_staff_state('WIN')$q$), 'error');
select tst.expect('анонимный ключ — отказ', tst.try('__anon_key__', $q$select intern_staff_state('WIN')$q$), 'error');
select tst.expect('Owner другой компании — отказ', tst.try('IO2', $q$select intern_staff_state('WIN')$q$), 'error');
select tst.expect('меню: технарю пункта нет', tst.val('IT', $q$select intern_nav('WIN')->>'canManage'$q$), 'false');
select tst.expect('меню: Owner ведёт отдел', tst.val('IO', $q$select intern_nav('WIN')->>'canManage'$q$), 'true');
select tst.expect('меню: ответственного ещё нет', tst.val('IO', $q$select intern_nav('WIN')->>'hasMentor'$q$), 'false');

select tst.expect('ответственного назначает не технарь', tst.try('IT', $q$select intern_set_mentor('WIN', 'IT')$q$), 'error');
select tst.expect('ответственного назначает не Тимлид', tst.try('ITL', $q$select intern_set_mentor('WIN', 'IM')$q$), 'error');
select tst.expect('ответственный — только участник', tst.try('IO', $q$select intern_set_mentor('WIN', 'IX1')$q$), 'error');
select tst.run('IO', $q$select intern_set_mentor('WIN', 'IM')$q$);
select tst.expect('ответственному уведомление о назначении', tst.notes('IM', 'Вы — ответственный%'), '1');
select tst.expect('ответственный видит страницу', tst.try('IM', $q$select intern_staff_state('WIN')$q$), 'ok');
select tst.expect('ответственный: isMentor', tst.val('IM', $q$select intern_staff_state('WIN')->>'isMentor'$q$), 'true');
select tst.expect('меню: ответственный ведёт отдел', tst.val('IM', $q$select intern_nav('WIN')->>'isMentor'$q$), 'true');
select tst.expect('другой технарь по-прежнему — отказ', tst.try('IT', $q$select intern_staff_state('WIN')$q$), 'error');
select tst.expect('ответственный может передать роль (20261057)', tst.try('IM', $q$select intern_set_mentor('WIN', 'IT')$q$), 'ok');
select tst.expect('посторонний участник роль не передаёт', tst.try('IS', $q$select intern_set_mentor('WIN', 'IS')$q$), 'error');

-- Прямой доступ к таблицам закрыт всем.
select tst.expect('таблица стажёров напрямую — отказ', tst.try('IM', $q$select * from public.interns$q$, true), 'error');
select tst.expect('таблица заданий напрямую — отказ', tst.try('IO', $q$select * from public.intern_tasks$q$, true), 'error');
select tst.expect('настройки напрямую — отказ', tst.try('IO', $q$select * from public.intern_config$q$, true), 'error');
select tst.expect('запись напрямую — отказ',
  tst.try('IM', $q$insert into public.interns (workspace_id, id, name, code) values ('WIN', 'x', 'x', 'XXXXXXXX')$q$), 'error');
select tst.expect('помощник intern_notify наружу закрыт',
  tst.try('IM', $q$select intern_notify('WIN', 'IO', 'IM', '', 'x', 't', 'b', '/')$q$), 'error');

-- ---------------------------------------------------------------------
-- Стажёры и приглашения.
-- ---------------------------------------------------------------------
select tst.expect('технарь не заводит стажёра', tst.try('IT', $q$select intern_add('WIN', 'Чужой')$q$), 'error');
select tst.expect('без имени — отказ', tst.try('IM', $q$select intern_add('WIN', '   ')$q$), 'error');
select tst.run('IM', $q$select intern_add('WIN', 'Аня')$q$);
select tst.run('IO', $q$select intern_add('WIN', 'Боря')$q$);
select tst.expect('код из 8 знаков без похожих', (select tst.code('Аня') ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$')::text, 'true');
select tst.expect('коды разные', (tst.code('Аня') <> tst.code('Боря'))::text, 'true');
select tst.expect('ответственный видит обоих',
  tst.val('IM', $q$select jsonb_array_length(intern_staff_state('WIN')->'interns')::text$q$), '2');

select tst.expect('вход без аккаунта — отказ', tst.try('__anon_key__', format($q$select intern_join(%L)$q$, tst.code('Аня'))), 'error');
select tst.expect('чужой проект Firebase — отказ',
  tst.try('__forged__:IX1', format($q$select intern_join(%L)$q$, tst.code('Аня'))), 'error');
select tst.expect('неверный код — ok:false', tst.val('IX1', $q$select intern_join('ZZZZZZZZ')->>'reason'$q$), 'bad code');
select tst.expect('стажёр без привязки — пустой кабинет', tst.val('IX1', $q$select jsonb_array_length(intern_me()->'interns')::text$q$), '0');
select tst.expect('вход по коду (с пробелами и строчными)',
  tst.val_mail('IX1', format($q$select intern_join(%L)->>'ok'$q$, lower(substr(tst.code('Аня'), 1, 4) || ' - ' || substr(tst.code('Аня'), 5)))), 'true');
select tst.expect('аккаунт привязан, почта записана',
  (select uid || ':' || account_email from public.interns where id = tst.intern('Аня')), 'IX1:ix1@mail.test');
select tst.expect('ответственному уведомление «вошёл»', tst.notes('IM', 'Стажёр вошёл%'), '1');
select tst.expect('повторный вход тем же аккаунтом — ok',
  tst.val('IX1', format($q$select intern_join(%L)->>'ok'$q$, tst.code('Аня'))), 'true');
select tst.expect('повтор не шлёт второе уведомление', tst.notes('IM', 'Стажёр вошёл%'), '1');
select tst.expect('чужой код уже занят',
  tst.val('IX2', format($q$select intern_join(%L)->>'reason'$q$, tst.code('Аня'))), 'code used');
select tst.expect('второй код тем же аккаунтом в той же компании — отказ',
  tst.val('IX1', format($q$select intern_join(%L)->>'reason'$q$, tst.code('Боря'))), 'already intern');
select tst.run('IX2', format($q$select intern_join(%L)$q$, tst.code('Боря')));

-- Подтверждение входа и ник (20261056).
select tst.expect('без подтверждения задание не выдать',
  tst.try('IM', format($q$select intern_give('WIN', %L, 'base', 'С', '')$q$, tst.intern('Аня'))), 'error');
select tst.expect('стажёр без подтверждения заданий не видит',
  tst.val('IX1', $q$select (intern_me()->'interns'->0->>'approved') || ':' || jsonb_array_length(intern_me()->'interns'->0->'tasks')$q$), 'false:0');
select tst.expect('меню: ждут подтверждения 2', tst.val('IM', $q$select intern_nav('WIN')->>'waiting'$q$), '2');
select tst.expect('технарь не подтверждает', tst.try('IT', format($q$select intern_approve('WIN', %L, 'Аня')$q$, tst.intern('Аня'))), 'error');
select tst.expect('стажёр не подтверждает себя', tst.try('IX1', format($q$select intern_approve('WIN', %L, 'Аня')$q$, tst.intern('Аня'))), 'error');
select tst.expect('пустой ник — отказ', tst.try('IM', format($q$select intern_approve('WIN', %L, '  ')$q$, tst.intern('Аня'))), 'error');
select tst.expect('ник длиннее 32 — отказ', tst.try('IM', format($q$select intern_approve('WIN', %L, %L)$q$, tst.intern('Аня'), repeat('я', 33))), 'error');
select tst.run('IM', format($q$select intern_approve('WIN', %L, 'Аня-стажёр')$q$, tst.intern('Аня')));
select tst.expect('ник стажёра не повторяется (без учёта регистра)',
  tst.try('IO', format($q$select intern_approve('WIN', %L, 'аня-СТАЖЁР')$q$, tst.intern('Боря'))), 'error');
select tst.run('IO', format($q$select intern_approve('WIN', %L, 'Боря-стажёр')$q$, tst.intern('Боря')));
select tst.expect('стажёр видит подтверждение и ник',
  tst.val('IX1', $q$select (intern_me()->'interns'->0->>'approved') || ':' || (intern_me()->'interns'->0->>'nick')$q$), 'true:Аня-стажёр');
select tst.expect('меню: подтверждённые не ждут', tst.val('IM', $q$select intern_nav('WIN')->>'waiting'$q$), '0');
select tst.expect('стажёр не стал участником компании',
  (select count(*)::text from public.rows_members where uid in ('IX1', 'IX2')), '0');
select tst.expect('стажёр не видит страницу стажёров', tst.try('IX1', $q$select intern_staff_state('WIN')$q$), 'error');
select tst.expect('меню: у стажёра пункта нет', tst.val('IX1', $q$select intern_nav('WIN')->>'canManage'$q$), 'false');
select tst.expect('стажёр не читает строки столов', tst.try('IX1', $q$select * from public.desk_rows where workspace_id = 'WIN'$q$, true), 'deny');
select tst.expect('стажёр не шлёт уведомления участникам',
  tst.try('IX1', $q$select * from send_notifications('WIN', array['IO'], '{"id":"x1","title":"t"}'::jsonb)$q$, true), 'error');
select tst.expect('кабинет: одна запись, своё имя',
  tst.val('IX1', $q$select (intern_me()->'interns'->0->>'name') || ':' || (intern_me()->'interns'->0->>'archived')$q$), 'Аня:false');

-- ---------------------------------------------------------------------
-- Общие инструкции.
-- ---------------------------------------------------------------------
select tst.expect('технарь не пишет общие инструкции', tst.try('IT', $q$select intern_set_general('WIN', 'x')$q$), 'error');
select tst.expect('стажёр не пишет общие инструкции', tst.try('IX1', $q$select intern_set_general('WIN', 'x')$q$), 'error');
select tst.run('IM', $q$select intern_set_general('WIN', 'Приходить к 10:00. Работы сдавать ссылкой на диск.')$q$);
select tst.expect('стажёр видит общие инструкции',
  tst.val('IX2', $q$select intern_me()->'interns'->0->>'general'$q$), 'Приходить к 10:00. Работы сдавать ссылкой на диск.');

-- ---------------------------------------------------------------------
-- Задание → «я закончил» → проверка.
-- ---------------------------------------------------------------------
select tst.expect('технарь не выдаёт задание',
  tst.try('IT', format($q$select intern_give('WIN', %L, 'base', 'Сценарий', '')$q$, tst.intern('Аня'))), 'error');
select tst.expect('стажёр не выдаёт себе задание',
  tst.try('IX1', format($q$select intern_give('WIN', %L, 'base', 'Сценарий', '')$q$, tst.intern('Аня'))), 'error');
select tst.expect('неизвестный этап — отказ',
  tst.try('IM', format($q$select intern_give('WIN', %L, 'vip', 'Сценарий', '')$q$, tst.intern('Аня'))), 'error');
select tst.expect('без сценария — отказ',
  tst.try('IM', format($q$select intern_give('WIN', %L, 'base', '  ', 'инструкция')$q$, tst.intern('Аня'))), 'error');
select tst.run('IM', format($q$select intern_give('WIN', %L, 'base', 'Сценарий: свадьба, 2 персонажа', 'Сначала раскадровка')$q$, tst.intern('Аня')));
select tst.expect('второе открытое задание — отказ',
  tst.try('IM', format($q$select intern_give('WIN', %L, 'premium', 'Ещё', '')$q$, tst.intern('Аня'))), 'error');
select tst.expect('стажёр видит своё задание',
  tst.val('IX1', $q$select intern_me()->'interns'->0->'tasks'->0->>'scenario'$q$), 'Сценарий: свадьба, 2 персонажа');
select tst.expect('стажёру не видно, кто выдал',
  tst.val('IX1', $q$select (intern_me()->'interns'->0->'tasks'->0) ? 'issuedBy'$q$), 'false');
select tst.expect('другой стажёр чужого задания не видит',
  tst.val('IX2', $q$select jsonb_array_length(intern_me()->'interns'->0->'tasks')::text$q$), '0');
select tst.expect('другой стажёр не сдаёт чужое',
  tst.try('IX2', format($q$select intern_submit('WIN', %L, null, null)$q$, tst.open_task('Аня'))), 'error');
select tst.expect('участник-не-стажёр не сдаёт',
  tst.try('IT', format($q$select intern_submit('WIN', %L, null, null)$q$, tst.open_task('Аня'))), 'error');
select tst.expect('ссылка не http — отказ',
  tst.try('IX1', format($q$select intern_submit('WIN', %L, 'javascript:alert(1)', null)$q$, tst.open_task('Аня'))), 'error');
select tst.expect('оценить несданное — отказ',
  tst.try('IM', format($q$select intern_grade('WIN', %L, 7, '')$q$, tst.open_task('Аня'))), 'error');
select tst.run('IX1', format($q$select intern_submit('WIN', %L, 'https://drive.google.com/x', 'готово')$q$, tst.open_task('Аня')));
select tst.expect('задание на проверке',
  (select status from public.intern_tasks where id = tst.open_task('Аня')), 'submitted');
select tst.expect('ответственному уведомление «закончил»', tst.notes('IM', 'Стажёр закончил%'), '1');
select tst.expect('уведомление ведёт к стажёру',
  (select href from public.notifications where workspace_id = 'WIN' and target_uid = 'IM' and title like 'Стажёр закончил%'), '/interns?i=' || tst.intern('Аня'));
select tst.expect('в тексте — этап', (select body like '%«База»%' from public.notifications where workspace_id = 'WIN' and target_uid = 'IM' and title like 'Стажёр закончил%')::text, 'true');
select tst.expect('Owner (не ответственный) уведомление не получил', tst.notes('IO', 'Стажёр закончил%'), '0');
select tst.expect('ответственный читает уведомление сам',
  tst.try('IM', $q$select * from public.notifications where workspace_id = 'WIN' and kind = 'intern'$q$, true), 'ok');
select tst.expect('сдать второй раз — отказ',
  tst.try('IX1', format($q$select intern_submit('WIN', %L, null, null)$q$, tst.open_task('Аня'))), 'error');
select tst.expect('меню: ждёт проверки 1', tst.val('IM', $q$select intern_nav('WIN')->>'waiting'$q$), '1');

select tst.expect('технарь не оценивает', tst.try('IT', format($q$select intern_grade('WIN', %L, 9, '')$q$, tst.open_task('Аня'))), 'error');
select tst.expect('стажёр не оценивает себя', tst.try('IX1', format($q$select intern_grade('WIN', %L, 10, '')$q$, tst.open_task('Аня'))), 'error');
select tst.expect('оценка 11 — отказ', tst.try('IM', format($q$select intern_grade('WIN', %L, 11, '')$q$, tst.open_task('Аня'))), 'error');
select tst.expect('оценка 0 — отказ', tst.try('IM', format($q$select intern_grade('WIN', %L, 0, '')$q$, tst.open_task('Аня'))), 'error');
select tst.expect('вернуть без комментария — отказ', tst.try('IM', format($q$select intern_return('WIN', %L, ' ')$q$, tst.open_task('Аня'))), 'error');
select tst.run('IM', format($q$select intern_return('WIN', %L, 'Переделай финал')$q$, tst.open_task('Аня')));
select tst.expect('вернули — снова в работе, 1 доработка',
  (select status || ':' || returns from public.intern_tasks where id = tst.open_task('Аня')), 'active:1');
select tst.expect('стажёр видит комментарий доработки',
  tst.val('IX1', $q$select intern_me()->'interns'->0->'tasks'->0->>'returnNote'$q$), 'Переделай финал');
select tst.run('IX1', format($q$select intern_submit('WIN', %L, null, 'исправила')$q$, tst.open_task('Аня')));
select tst.expect('после доработки — второе уведомление', tst.notes('IM', 'Стажёр закончил%'), '2');
select tst.run('IM', format($q$select intern_grade('WIN', %L, 8, 'Хорошо')$q$, tst.open_task('Аня')));
select tst.expect('оценено 8',
  (select status || ':' || score from public.intern_tasks where workspace_id = 'WIN' and intern_id = tst.intern('Аня') and stage = 'base'), 'graded:8');
select tst.expect('стажёр видит оценку',
  tst.val('IX1', $q$select intern_me()->'interns'->0->'tasks'->0->>'score'$q$), '8');
select tst.expect('меню: ждёт проверки 0', tst.val('IM', $q$select intern_nav('WIN')->>'waiting'$q$), '0');
select tst.expect('оценить ещё раз — отказ',
  tst.try('IM', format($q$select intern_grade('WIN', (select id from public.intern_tasks where intern_id = %L and stage = 'base'), 3, '')$q$, tst.intern('Аня'))), 'error');

-- Следующий этап и отмена.
select tst.run('IM', format($q$select intern_give('WIN', %L, 'premium', 'Премка: юбилей', '')$q$, tst.intern('Аня')));
select tst.expect('технарь не отменяет', tst.try('IT', format($q$select intern_cancel('WIN', %L)$q$, tst.open_task('Аня'))), 'error');
select tst.run('IM', format($q$select intern_cancel('WIN', %L)$q$, tst.open_task('Аня')));
select tst.expect('отменённое стажёр не видит',
  tst.val('IX1', $q$select jsonb_array_length(intern_me()->'interns'->0->'tasks')::text$q$), '1');
select tst.expect('после отмены можно выдать снова',
  tst.val('IM', format($q$select intern_give('WIN', %L, 'premium', 'Премка: юбилей', '')->>'status'$q$, tst.intern('Аня'))), 'active');

-- ---------------------------------------------------------------------
-- Смена ответственного, архив, новый код.
-- ---------------------------------------------------------------------
select tst.run('IO', $q$select intern_set_mentor('WIN', 'IT')$q$);
select tst.expect('бывший ответственный теряет доступ', tst.try('IM', $q$select intern_staff_state('WIN')$q$), 'error');
select tst.expect('новый ответственный видит', tst.try('IT', $q$select intern_staff_state('WIN')$q$), 'ok');
select tst.run('IT', format($q$select intern_give('WIN', %L, 'base', 'База для Бори', '')$q$, tst.intern('Боря')));
select tst.run('IX2', format($q$select intern_submit('WIN', %L, null, null)$q$, tst.open_task('Боря')));
select tst.expect('уведомление новому ответственному', tst.notes('IT', 'Стажёр закончил%'), '1');
-- Ответственный ушёл из компании — доступ и уведомления уходят создателю.
delete from public.rows_members where workspace_id = 'WIN' and uid = 'IT';
select tst.expect('ответственный не участник — доступа нет', tst.try('IT', $q$select intern_staff_state('WIN')$q$), 'error');
select tst.run('IO', format($q$select intern_return('WIN', %L, 'ещё раз')$q$, tst.open_task('Боря')));
select tst.run('IX2', format($q$select intern_submit('WIN', %L, null, null)$q$, tst.open_task('Боря')));
select tst.expect('без ответственного уведомление — создателю', tst.notes('IO', 'Стажёр закончил%'), '1');
insert into public.rows_members (workspace_id, uid, role) values ('WIN', 'IT', 'manager') on conflict do nothing;

select tst.run('IO', format($q$select intern_manage('WIN', %L, 'archive')$q$, tst.intern('Боря')));
select tst.expect('архив закрывает открытое задание',
  (select count(*)::text from public.intern_tasks t where t.intern_id = tst.intern('Боря') and t.status in ('active', 'submitted')), '0');
select tst.expect('стажёр в архиве — кабинет закрыт',
  tst.val('IX2', $q$select (intern_me()->'interns'->0->>'archived') || ':' || coalesce(intern_me()->'interns'->0->>'general', '-')$q$), 'true:-');
select tst.expect('архив не выдаёт задание',
  tst.try('IO', format($q$select intern_give('WIN', %L, 'base', 'x', '')$q$, tst.intern('Боря'))), 'error');
select tst.expect('в архиве код не принимается',
  tst.val('IX3', format($q$select intern_join(%L)->>'reason'$q$, tst.code('Боря'))), 'archived');

select tst.run('IO', format($q$select intern_manage('WIN', %L, 'rename', 'Анна')$q$, tst.intern('Аня')));
select tst.expect('переименование', tst.val('IX1', $q$select intern_me()->'interns'->0->>'name'$q$), 'Анна');
create temp table old_code as select tst.code('Анна') as c;
select tst.run('IO', format($q$select intern_manage('WIN', %L, 'reset')$q$, tst.intern('Анна')));
select tst.expect('новый код — аккаунт отвязан', (select coalesce(uid, '-') from public.interns where id = tst.intern('Анна')), '-');
select tst.expect('старый код больше не действует',
  tst.val('IX1', format($q$select intern_join(%L)->>'reason'$q$, (select c from old_code))), 'bad code');
select tst.expect('новый код пускает', tst.val('IX1', format($q$select intern_join(%L)->>'ok'$q$, tst.code('Анна'))), 'true');
select tst.expect('после нового кода — снова ждёт подтверждения',
  tst.val('IX1', $q$select intern_me()->'interns'->0->>'approved'$q$), 'false');
select tst.run('IO', format($q$select intern_approve('WIN', %L, 'Анна-стажёр')$q$, tst.intern('Анна')));
select tst.expect('история заданий сохранилась',
  tst.val('IX1', $q$select jsonb_array_length(intern_me()->'interns'->0->'tasks')::text$q$), '2');
select tst.expect('неизвестное действие — отказ', tst.try('IO', format($q$select intern_manage('WIN', %L, 'drop')$q$, tst.intern('Анна'))), 'error');

-- ---------------------------------------------------------------------
-- «Взять в команду» (20261056).
-- ---------------------------------------------------------------------
-- Как у core_approve_join: участников пишет только живое хранилище компании.
update public.rows_workspaces set live = true where workspace_id in ('WIN', 'WIN2');
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WIN', 'meta', '', 'imported_member', '{}'::jsonb),
  ('WIN', 'workspace', '', 'WIN', '{"techNickOptions":[{"value":"opt_gena","label":"Гена","color":"0 0% 50%"}]}'::jsonb),
  ('WIN', 'member', '', 'IT', '{"uid":"IT","role":"manager","status":"active","techNick":"Гена","techNickValue":"opt_gena"}'::jsonb)
on conflict do nothing;
select tst.run('IO', $q$select intern_add('WIN', 'Вера')$q$);
select tst.run('IX4', format($q$select intern_join(%L)$q$, tst.code('Вера')));
select tst.expect('без подтверждения в команду не взять', tst.try('IT', format($q$select intern_promote('WIN', %L)$q$, tst.intern('Вера'))), 'error');
select tst.run('IT', format($q$select intern_approve('WIN', %L, 'Вера')$q$, tst.intern('Вера')));
select tst.expect('бывший ответственный не берёт в команду', tst.try('IM', format($q$select intern_promote('WIN', %L)$q$, tst.intern('Вера'))), 'error');
select tst.expect('стажёр не берёт себя в команду', tst.try('IX4', format($q$select intern_promote('WIN', %L)$q$, tst.intern('Вера'))), 'error');
select tst.expect('Тимлид без назначения не берёт', tst.try('ITL', format($q$select intern_promote('WIN', %L)$q$, tst.intern('Вера'))), 'error');
select tst.expect('ответственный берёт в команду',
  tst.val_mail('IT', format($q$select intern_promote('WIN', %L)->>'nickLabel'$q$, tst.intern('Вера'))), 'Вера');
select tst.expect('участник: роль Технарь и его ник',
  (select (data->>'role') || ':' || (data->>'techNick') from public.core_docs where workspace_id = 'WIN' and kind = 'member' and id = 'IX4' and not deleted),
  'manager:Вера');
select tst.expect('копия прав rows_members — Технарь', (select role from public.rows_members where workspace_id = 'WIN' and uid = 'IX4'), 'manager');
select tst.expect('ник добавлен в список ников технарей',
  (select count(*)::text from public.core_docs w, jsonb_array_elements(w.data->'techNickOptions') o
   where w.workspace_id = 'WIN' and w.kind = 'workspace' and w.id = 'WIN' and o->>'label' = 'Вера'), '1');
select tst.expect('старый ник в списке не потерян',
  (select count(*)::text from public.core_docs w, jsonb_array_elements(w.data->'techNickOptions') o
   where w.workspace_id = 'WIN' and w.kind = 'workspace' and w.id = 'WIN' and o->>'label' = 'Гена'), '1');
select tst.expect('кабинет: взят в команду', tst.val('IX4', $q$select intern_me()->'interns'->0->>'promoted'$q$), 'true');
select tst.expect('Owner получил уведомление «взят в команду»', tst.notes('IO', 'Стажёр взят%'), '1');
select tst.expect('второй раз — отказ', tst.try('IT', format($q$select intern_promote('WIN', %L)$q$, tst.intern('Вера'))), 'error');
select tst.expect('взятого в команду не вернуть из архива', tst.try('IO', format($q$select intern_manage('WIN', %L, 'restore')$q$, tst.intern('Вера'))), 'error');
select tst.expect('новый участник — участник по правам', tst.val('IX4', $q$select public.rows_is_member('WIN')::text$q$), 'true');
-- Ник уже закреплён за участником.
select tst.run('IO', $q$select intern_add('WIN', 'Гена-стажёр')$q$);
select tst.run('IX5', format($q$select intern_join(%L)$q$, tst.code('Гена-стажёр')));
select tst.run('IO', format($q$select intern_approve('WIN', %L, 'гена')$q$, tst.intern('Гена-стажёр')));
select tst.expect('ник занят участником — в команду не взять',
  tst.try('IO', format($q$select intern_promote('WIN', %L)$q$, tst.intern('Гена-стажёр'))), 'error');
select tst.expect('после отказа участник не создан',
  (select count(*)::text from public.core_docs where workspace_id = 'WIN' and kind = 'member' and id = 'IX5'), '0');
-- Участники компании ещё в Firestore — честный отказ.
select tst.run('IO2', $q$select intern_add('WIN2', 'Дима')$q$);
select tst.run('IX6', format($q$select intern_join(%L)$q$, (select code from public.interns where workspace_id = 'WIN2' and name = 'Дима')));
select tst.run('IO2', format($q$select intern_approve('WIN2', %L, 'Дима')$q$, (select id from public.interns where workspace_id = 'WIN2' and name = 'Дима')));
select tst.expect('участники не в Supabase — отказ',
  tst.try('IO2', format($q$select intern_promote('WIN2', %L)$q$, (select id from public.interns where workspace_id = 'WIN2' and name = 'Дима'))), 'error');

-- ---------------------------------------------------------------------
-- Инструкции этапов и библиотека заданий.
-- ---------------------------------------------------------------------
select tst.expect('технарь не пишет инструкцию этапа', tst.try('ITL', $q$select intern_set_stage_note('WIN', 'base', 'x')$q$), 'error');
select tst.expect('неизвестный этап инструкции — отказ', tst.try('IO', $q$select intern_set_stage_note('WIN', 'vip', 'x')$q$), 'error');
select tst.run('IO', $q$select intern_set_stage_note('WIN', 'base', 'Памятка базы')$q$);
select tst.run('IO', $q$select intern_set_stage_note('WIN', 'premium', 'Промпт премки')$q$);
select tst.expect('вторая инструкция не стирает первую',
  tst.val('IO', $q$select (intern_staff_state('WIN')->'stageNotes'->>'base') || '|' || (intern_staff_state('WIN')->'stageNotes'->>'premium')$q$), 'Памятка базы|Промпт премки');
select tst.expect('стажёр видит инструкции этапов',
  tst.val('IX1', $q$select intern_me()->'interns'->0->'stageNotes'->>'base'$q$), 'Памятка базы');
select tst.expect('общие инструкции не тронуты',
  tst.val('IX1', $q$select left(intern_me()->'interns'->0->>'general', 10)$q$), 'Приходить ');

select tst.expect('технарь не пишет шаблон', tst.try('ITL', $q$select intern_template_save('WIN', null, 'base', 'Т', 'С', '')$q$), 'error');
select tst.expect('стажёр не пишет шаблон', tst.try('IX1', $q$select intern_template_save('WIN', null, 'base', 'Т', 'С', '')$q$), 'error');
select tst.expect('шаблон без названия — отказ', tst.try('IO', $q$select intern_template_save('WIN', null, 'base', ' ', 'С', '')$q$), 'error');
select tst.expect('шаблон без сценария — отказ', tst.try('IO', $q$select intern_template_save('WIN', null, 'base', 'Т', ' ', '')$q$), 'error');
select tst.run('IO', $q$select intern_template_save('WIN', null, 'base', 'Задание 1', 'Сценарий один', 'Инструкция один')$q$);
select tst.run('IO', format($q$select intern_template_save('WIN', null, 'premium', 'Премка 1', %L, '')$q$, repeat('длинный сценарий ', 2500)));
select tst.expect('длинный сценарий (40 тыс.) принят',
  tst.val('IO', $q$select count(*)::text from jsonb_array_elements(intern_staff_state('WIN')->'templates') t where t->>'title' = 'Премка 1'$q$), '1');
select tst.run('IO', format($q$select intern_template_save('WIN', %L, 'econom', 'Задание 1 (эконом)', 'Сценарий один', '')$q$, (select id from public.intern_templates where title = 'Задание 1')));
select tst.expect('правка шаблона: этап и название',
  (select stage || ':' || title from public.intern_templates where workspace_id = 'WIN' and title like 'Задание 1%'), 'econom:Задание 1 (эконом)');
select tst.expect('стажёр шаблонов не видит',
  tst.val('IX1', $q$select (intern_me()->'interns'->0) ? 'templates'$q$), 'false');
select tst.expect('чужой шаблон по id не правится',
  tst.try('IO2', format($q$select intern_template_save('WIN', %L, 'base', 'x', 'y', '')$q$, (select id from public.intern_templates where title like 'Задание 1%'))), 'error');
select tst.run('IO', format($q$select intern_template_delete('WIN', %L)$q$, (select id from public.intern_templates where title like 'Задание 1%')));
select tst.expect('удалённый шаблон пропал из списка',
  tst.val('IO', $q$select jsonb_array_length(intern_staff_state('WIN')->'templates')::text$q$), '1');
select tst.expect('удалить ещё раз — отказ',
  tst.try('IO', format($q$select intern_template_delete('WIN', %L)$q$, (select id from public.intern_templates where title like 'Задание 1%'))), 'error');
select tst.expect('таблица шаблонов напрямую — отказ', tst.try('IO', $q$select * from public.intern_templates$q$, true), 'error');
select tst.run('IO', format($q$select intern_cancel('WIN', %L)$q$, tst.open_task('Анна')));
select tst.expect('задание с длинным сценарием (48 тыс.) выдаётся',
  tst.val('IO', format($q$select intern_give('WIN', %L, 'premium', %L, '')->>'status'$q$, tst.intern('Анна'), repeat('сцена ', 8000))), 'active');
select tst.expect('сценарий больше 100 тыс. — отказ',
  tst.try('IO', format($q$select intern_template_save('WIN', null, 'base', 'Огромный', %L, '')$q$, repeat('x', 100001))), 'error');

-- ---------------------------------------------------------------------
-- Полный контроль ответственного (20261057).
-- ---------------------------------------------------------------------
select tst.expect('посторонний не правит задание',
  tst.try('IS', format($q$select intern_task_edit('WIN', %L, 'ultima', 'x', '')$q$, tst.open_task('Анна'))), 'error');
select tst.expect('стажёр не правит своё задание',
  tst.try('IX1', format($q$select intern_task_edit('WIN', %L, 'ultima', 'x', '')$q$, tst.open_task('Анна'))), 'error');
select tst.expect('правка без сценария — отказ',
  tst.try('IT', format($q$select intern_task_edit('WIN', %L, 'ultima', ' ', '')$q$, tst.open_task('Анна'))), 'error');
select tst.run('IT', format($q$select intern_task_edit('WIN', %L, 'ultima', 'Новый сценарий', 'Новая инструкция')$q$, tst.open_task('Анна')));
select tst.expect('стажёр видит исправленное задание',
  tst.val('IX1', $q$select (select (t->>'stage') || ':' || (t->>'scenario') || ':' || (t->>'instructions') from jsonb_array_elements(intern_me()->'interns'->0->'tasks') t where t->>'status' = 'active')$q$),
  'ultima:Новый сценарий:Новая инструкция');
select tst.expect('изменить оценку открытого задания — отказ',
  tst.try('IT', format($q$select intern_regrade('WIN', %L, 5, '')$q$, tst.open_task('Анна'))), 'error');
select tst.expect('посторонний не меняет оценку',
  tst.try('IS', format($q$select intern_regrade('WIN', %L, 5, '')$q$, (select id from public.intern_tasks where intern_id = tst.intern('Анна') and stage = 'base' and status = 'graded'))), 'error');
select tst.expect('оценка 0 при пересмотре — отказ',
  tst.try('IT', format($q$select intern_regrade('WIN', %L, 0, '')$q$, (select id from public.intern_tasks where intern_id = tst.intern('Анна') and stage = 'base' and status = 'graded'))), 'error');
select tst.run('IT', format($q$select intern_regrade('WIN', %L, 6, 'Пересмотрел')$q$, (select id from public.intern_tasks where intern_id = tst.intern('Анна') and stage = 'base' and status = 'graded')));
select tst.expect('оценка изменена',
  (select score || ':' || review from public.intern_tasks where intern_id = tst.intern('Анна') and stage = 'base' and status = 'graded'), '6:Пересмотрел');
select tst.expect('вернуть в работу при открытом задании — отказ',
  tst.try('IT', format($q$select intern_reopen('WIN', %L, 'ещё раз')$q$, (select id from public.intern_tasks where intern_id = tst.intern('Анна') and stage = 'base' and status = 'graded'))), 'error');
select tst.run('IT', format($q$select intern_cancel('WIN', %L)$q$, tst.open_task('Анна')));
select tst.expect('вернуть в работу без комментария — отказ',
  tst.try('IT', format($q$select intern_reopen('WIN', %L, ' ')$q$, (select id from public.intern_tasks where intern_id = tst.intern('Анна') and stage = 'base' and status = 'graded'))), 'error');
select tst.run('IT', format($q$select intern_reopen('WIN', %L, 'Переделай финал заново')$q$, (select id from public.intern_tasks where intern_id = tst.intern('Анна') and stage = 'base' and status = 'graded')));
select tst.expect('задание снова в работе, оценка снята',
  (select status || ':' || coalesce(score::text, '-') || ':' || return_note from public.intern_tasks where intern_id = tst.intern('Анна') and stage = 'base' and status = 'active'), 'active:-:Переделай финал заново');
select tst.expect('посторонний не удаляет из истории',
  tst.try('IS', format($q$select intern_task_delete('WIN', %L)$q$, (select id from public.intern_tasks where intern_id = tst.intern('Анна') and status = 'cancelled' limit 1))), 'error');
select tst.run('IT', format($q$select intern_task_delete('WIN', %L)$q$, (select id from public.intern_tasks where intern_id = tst.intern('Анна') and status = 'cancelled' and stage = 'ultima')));
select tst.expect('запись удалена из истории',
  (select count(*)::text from public.intern_tasks where intern_id = tst.intern('Анна') and stage = 'ultima'), '0');
select tst.expect('удалить ещё раз — отказ',
  tst.try('IT', $q$select intern_task_delete('WIN', 'нет-такого')$q$), 'error');
select tst.expect('посторонний не удаляет стажёра', tst.try('IS', format($q$select intern_delete('WIN', %L)$q$, tst.intern('Гена-стажёр'))), 'error');
select tst.expect('стажёр не удаляет себя', tst.try('IX5', format($q$select intern_delete('WIN', %L)$q$, tst.intern('Гена-стажёр'))), 'error');
select tst.run('IT', format($q$select intern_delete('WIN', %L)$q$, tst.intern('Гена-стажёр')));
select tst.expect('стажёр удалён совсем', (select count(*)::text from public.interns where workspace_id = 'WIN' and name = 'Гена-стажёр'), '0');
select tst.expect('кабинет удалённого пуст', tst.val('IX5', $q$select jsonb_array_length(intern_me()->'interns')::text$q$), '0');
-- Ответственный передаёт роль.
select tst.run('IT', $q$select intern_set_mentor('WIN', 'IM')$q$);
select tst.expect('новый ответственный ведёт отдел', tst.val('IM', $q$select intern_nav('WIN')->>'isMentor'$q$), 'true');
select tst.expect('передавший потерял доступ', tst.try('IT', $q$select intern_staff_state('WIN')$q$), 'error');
select tst.expect('создателю уведомление о смене', tst.notes('IO', 'Ответственный за стажёров сменился%'), '1');
select tst.expect('передать не участнику — отказ', tst.try('IM', $q$select intern_set_mentor('WIN', 'IX1')$q$), 'error');

-- ---------------------------------------------------------------------
-- Подбор кода, приостановленная компания, повторный накат.
-- ---------------------------------------------------------------------
do $$ begin for i in 1..20 loop perform tst.val('IX9', $q$select intern_join('AAAAAAAA')$q$); end loop; end $$;
select tst.expect('после 20 неверных кодов — пауза', tst.val('IX9', $q$select intern_join('BBBBBBBB')->>'reason'$q$), 'too many');
select tst.expect('пауза держит и верный код',
  tst.val('IX9', format($q$select intern_join(%L)->>'reason'$q$, tst.code('Анна'))), 'too many');

update public.rows_workspaces set status = 'suspended' where workspace_id = 'WIN';
select tst.expect('приостановлена: задание не отменить',
  tst.try('IO', format($q$select intern_cancel('WIN', %L)$q$, tst.open_task('Анна'))), 'error');
select tst.expect('приостановлена: стажёр не сдаёт',
  tst.try('IX1', format($q$select intern_submit('WIN', %L, null, null)$q$, tst.open_task('Анна'))), 'error');
select tst.expect('приостановлена: кабинет читается', tst.try('IX1', $q$select intern_me()$q$), 'ok');
update public.rows_workspaces set status = 'active' where workspace_id = 'WIN';

\ir ../migrations/20261055_interns.sql
\ir ../migrations/20261056_interns_nick_promote.sql
\ir ../migrations/20261057_interns_full_control.sql
select tst.expect('после повторного наката данные на месте',
  tst.val('IO', $q$select jsonb_array_length(intern_staff_state('WIN')->'interns')::text$q$), '3');
select tst.expect('после повторного наката ник и подтверждение на месте',
  (select nick || ':' || (approved_at is not null)::text from public.interns where workspace_id = 'WIN' and name = 'Анна'), 'Анна-стажёр:true');

-- ---------------------------------------------------------------------
select case when ok then '  OK  ' else 'FAIL  ' end || label || case when ok then '' else '  → ' || got end
from tst.results order by n;
select format('ПРОВЕРОК: %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
