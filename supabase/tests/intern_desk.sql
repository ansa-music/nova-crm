-- Проверки «Пульта ответственного» (20261073_intern_desk.sql). Запускать ПОСЛЕ
-- desk_rows_rls.sql (хелперы tst.*). Свои workspace WD и WD2, от прежних
-- наборов стажёров не зависит. Все люди и тексты выдуманы.
truncate tst.results;
-- Прежние наборы в конце накатывают старые файлы — вернуть свежие функции.
\ir ../migrations/20261066_interns_queue.sql
\ir ../migrations/20261072_intern_game.sql
\ir ../migrations/20261073_intern_desk.sql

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
-- То же, но с текстом ошибки: клиент узнаёт причину по нему.
create or replace function tst.msg(uid text, sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', tst.claims(uid), true);
  execute 'set local role anon';
  execute sql into v;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return 'ok:1';
exception when others then
  execute 'reset role';
  return sqlstate || ' ' || sqlerrm;
end;
$$;
create or replace function tst.di(p_name text) returns text language sql as $$
  select id from public.interns where workspace_id in ('WD', 'WD2') and name = p_name
$$;
create or replace function tst.dt(p_name text, p_scenario text) returns text language sql as $$
  select id from public.intern_tasks where workspace_id in ('WD', 'WD2') and intern_id = tst.di(p_name) and scenario = p_scenario
$$;
create or replace function tst.send(uid text, p_name text, p_text text, p_task text default null, p_scene integer default null) returns text language sql as $$
  select tst.msg(uid, format('select intern_message_send(%L, %L, %L, %L, %L)::text', 'WD', tst.di(p_name), p_text, p_task, p_scene))
$$;
create or replace function tst.ask(uid text, p_text text, p_task text default null, p_scene integer default null) returns text language sql as $$
  select tst.msg(uid, format('select intern_ask(%L, %L, %L, %L)::text', 'WD', p_text, p_task, p_scene))
$$;
-- Кабинет стажёра: первое место.
create or replace function tst.talk(uid text, p_path text) returns text language sql as $$
  select tst.val(uid, format($q$select intern_talk_me()->'seats'->0#>>%L$q$, p_path))
$$;
-- Строка списка у ответственного: непрочитанные|от кого|текст.
create or replace function tst.row(p_name text) returns text language sql as $$
  select tst.val('DM', format($q$select (t->>'unread') || '|' || coalesce(t->>'lastFrom', '-') || '|' || (t->>'lastText')
    from jsonb_array_elements(intern_desk_state('WD')->'talks') t where t->>'internId' = %L$q$, tst.di(p_name)))
$$;
create or replace function tst.bells(p_target text) returns text language sql as $$
  select count(*)::text from public.notifications where workspace_id = 'WD' and target_uid = p_target and title = 'Вопрос от стажёра'
$$;
create or replace function tst.queue(p_name text) returns text language sql as $$
  select coalesce(string_agg(scenario, ',' order by issued_at, id), '-') from public.intern_tasks
  where workspace_id = 'WD' and intern_id = tst.di(p_name) and status = 'queued'
$$;
create or replace function tst.shots(p_task text) returns text language sql as $$
  select coalesce((select s.scenes::text || '/' || s.total || ' r' || s.rev from public.intern_shots s where s.workspace_id = 'WD' and s.task_id = p_task), '-')
$$;
create or replace function tst.save_task(uid text, p_task text, p_scenario text, p_base text, p_map text, p_stage text default 'econom') returns text language sql as $$
  select tst.msg(uid, format('select intern_task_save(%L, %L, %L, %L, %L, %L, %L::jsonb)::text', 'WD', p_task, p_stage, p_scenario, 'памятка', p_base, p_map))
$$;

insert into public.rows_workspaces (workspace_id, owner_id) values ('WD', 'DO'), ('WD2', 'DO2') on conflict do nothing;
insert into public.rows_members (workspace_id, uid, role, extra_roles) values
  ('WD', 'DO', 'owner', '{}'), ('WD', 'DM', 'manager', '{}'), ('WD', 'DT', 'manager', '{}'), ('WD', 'DL', 'teamlead', '{}'),
  ('WD2', 'DO2', 'owner', '{}')
on conflict do nothing;
select tst.run('DO', $q$select intern_set_mentor('WD', 'DM')$q$);
select tst.run('DM', format('select intern_add(%L, %L)', 'WD', n)) from unnest(array['Айка', 'Бек', 'Вита', 'Гоша']) with ordinality u(n, k) order by k;
select tst.run('DO2', $q$select intern_add('WD2', 'Чужая')$q$);
select tst.run(u, format('select intern_join(%L)', (select code from public.interns where id = tst.di(n))))
  from (values ('DX1', 'Айка'), ('DX2', 'Бек'), ('DX3', 'Гоша'), ('DY1', 'Чужая')) v(u, n);
select tst.run('DM', format($q$select intern_approve('WD', %L, 'Комета')$q$, tst.di('Айка')));
select tst.run('DM', format($q$select intern_approve('WD', %L, 'Орбита')$q$, tst.di('Бек')));
select tst.run('DO2', format($q$select intern_approve('WD2', %L, 'Чужая')$q$, tst.di('Чужая')));
select tst.run('DM', format($q$select intern_add_task('WD', %L, 'econom', 'Лиса', '')$q$, tst.di('Айка')));
select tst.run('DM', format($q$select intern_add_task('WD', %L, 'base', 'Кот', '')$q$, tst.di('Айка')));
select tst.run('DM', format($q$select intern_add_task('WD', %L, 'econom', 'Маяк', '')$q$, tst.di('Бек')));

-- ---------------------------------------------------------------------
-- Доступ.
-- ---------------------------------------------------------------------
drop table if exists desk_calls, desk_fns, desk_order, desk_lisa, desk_ghost;
create temp table desk_calls (n int, label text, sql text, staff boolean);
insert into desk_calls values
  (1, 'список переписок', $q$select intern_desk_state('WD')::text$q$, true),
  (2, 'переписка', format($q$select intern_talk('WD', %L)::text$q$, tst.di('Айка')), true),
  (3, 'написать стажёру', format($q$select intern_message_send('WD', %L, 'x', null, null)::text$q$, tst.di('Айка')), true),
  (4, 'прочитано', format($q$select intern_talk_read('WD', %L)::text$q$, tst.di('Айка')), true),
  (5, 'порядок очереди', format($q$select intern_tasks_order('WD', %L, '[]')::text$q$, tst.di('Айка')), true),
  (6, 'правка задания', format($q$select intern_task_save('WD', %L, 'econom', 'x', '', null, null)::text$q$, tst.dt('Айка', 'Лиса')), true),
  (7, 'моя переписка', 'select intern_talk_me()::text', false),
  (8, 'вопрос', $q$select intern_ask('WD', 'x', null, null)::text$q$, false),
  (9, 'мной прочитано', $q$select intern_talk_me_read('WD')::text$q$, false);
grant select on desk_calls to public;
select tst.expect('аноним: ' || label, tst.msg('__anon_key__', sql), case when staff then '42501 interns: not staff' else '42501 interns: sign in first' end) from desk_calls order by n;
select tst.expect('чужой проект Firebase: ' || label, tst.msg('__forged__:' || case when staff then 'DM' else 'DX1' end, sql),
  case when staff then '42501 interns: not staff' else '42501 interns: sign in first' end) from desk_calls order by n;
select tst.expect('технарь без назначения: ' || label, tst.msg('DT', sql), '42501 interns: not staff') from desk_calls where staff order by n;
select tst.expect('Тимлид без назначения: ' || label, tst.msg('DL', sql), '42501 interns: not staff') from desk_calls where staff order by n;
select tst.expect('Owner другой компании: ' || label, tst.msg('DO2', sql), '42501 interns: not staff') from desk_calls where staff order by n;
select tst.expect('стажёр: ' || label, tst.msg('DX1', sql), '42501 interns: not staff') from desk_calls where staff order by n;
select tst.expect('ответственный — не стажёр: ' || label, tst.msg('DM', sql), '42501 interns: not intern') from desk_calls where n in (8, 9) order by n;
select tst.expect('стажёр другой компании: ' || label, tst.msg('DY1', sql), '42501 interns: not intern') from desk_calls where n in (8, 9) order by n;
select tst.expect('посторонний: своих переписок нет', tst.val('ZZ9', 'select intern_talk_me()::text'), '{"seats": []}');
select tst.expect('отказы ничего не записали', (select count(*)::text from public.intern_messages where workspace_id = 'WD') || ' ' || tst.queue('Айка'), '0 Кот');

select tst.expect('таблица сообщений напрямую — отказ', tst.try(u, 'select * from public.intern_messages', true), 'error') from unnest(array['DO', 'DM', 'DX1', '__anon_key__']) u;
select tst.expect('запись сообщения напрямую — отказ',
  tst.try('DX1', format($q$insert into public.intern_messages (workspace_id, id, intern_id, author, body) values ('WD', 'x', %L, 'staff', 'x')$q$, tst.di('Айка'))), 'error');
select tst.expect('у таблицы включён RLS, политик нет',
  (select c.relrowsecurity::text || (select count(*) from pg_policy p where p.polrelid = c.oid) from pg_class c where c.oid = 'public.intern_messages'::regclass), 'true0');
create temp table desk_fns as select p.oid, p.proname, p.proconfig, p.proname in ('intern_message_json', 'intern_talk_json', 'intern_message_put', 'intern_talk_mark', 'intern_game_json') as own
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('intern_message_json', 'intern_talk_json', 'intern_message_put', 'intern_talk_mark',
    'intern_game_json', 'intern_desk_state', 'intern_talk', 'intern_message_send', 'intern_talk_read', 'intern_talk_me', 'intern_ask', 'intern_talk_me_read',
    'intern_tasks_order', 'intern_task_save', 'intern_shots_save');
select tst.expect('служебные функции закрыты API',
  (select count(*) || ':' || count(*) filter (where has_function_privilege('anon', oid, 'execute') or has_function_privilege('authenticated', oid, 'execute')) from desk_fns where own), '5:0');
select tst.expect('функции клиента открыты API, у каждой одна подпись',
  (select count(*) || ':' || count(distinct proname) || ':' || count(*) filter (where has_function_privilege('anon', oid, 'execute') and has_function_privilege('authenticated', oid, 'execute')) from desk_fns where not own), '10:10:10');
select tst.expect('у всех функций закреплён search_path', (select count(*)::text from desk_fns where not coalesce(proconfig::text like '%search_path=public, pg_temp%', false)), '0');

-- ---------------------------------------------------------------------
-- Ответственный пишет стажёру.
-- ---------------------------------------------------------------------
select tst.expect('до первого сообщения список пуст, но стажёры в нём есть',
  tst.val('DM', $q$select count(*) || ':' || bool_and(t->'lastAt' = 'null' and t->'lastFrom' = 'null' and t->>'lastText' = '' and t->>'unread' = '0') from jsonb_array_elements(intern_desk_state('WD')->'talks') t$q$), '4:true');
select tst.expect('сообщение в форме клиента',
  tst.val('DM', format($q$select (r->>'from') || '|' || (r->>'authorUid') || '|' || (r->>'text') || '|' || (r->>'taskId' = %L) || '|' || (r->>'scene') || '|' || (r->'readAt')::text
      || '|' || (abs((r->>'at')::numeric - extract(epoch from now()) * 1000) < 60000)
    from intern_message_send('WD', %L, E'  Привет!\n', %L, 5) r$q$, tst.dt('Айка', 'Лиса'), tst.di('Айка'), tst.dt('Айка', 'Лиса'))),
  'staff|DM|Привет!|true|5|null|true');
select tst.expect('Owner тоже пишет', tst.send('DO', 'Айка', 'И от меня'), 'ok');
select tst.expect('пустое — отказ', tst.send('DM', 'Айка', E' \n\t '), '22023 interns: text required');
select tst.expect('null — отказ', tst.send('DM', 'Айка', null), '22023 interns: text required');
select tst.expect('2001 знак — отказ', tst.send('DM', 'Айка', repeat('я', 2001)), '22023 interns: too long');
select tst.expect('2000 знаков — можно', tst.send('DM', 'Бек', repeat('я', 2000)), 'ok');
select tst.expect('сцена 0 — отказ', tst.send('DM', 'Айка', 'x', tst.dt('Айка', 'Лиса'), 0), '22023 interns: bad scene');
select tst.expect('сцена 201 — отказ', tst.send('DM', 'Айка', 'x', tst.dt('Айка', 'Лиса'), 201), '22023 interns: bad scene');
select tst.expect('задание другого стажёра — отказ', tst.send('DM', 'Айка', 'x', tst.dt('Бек', 'Маяк'), 1), 'P0002 interns: task not found');
select tst.expect('нет такого задания — отказ', tst.send('DM', 'Айка', 'x', 'нет'), 'P0002 interns: task not found');
select tst.expect('не вошедшему — отказ', tst.send('DM', 'Вита', 'x'), '22023 interns: not approved');
select tst.expect('не подтверждённому — отказ', tst.send('DM', 'Гоша', 'x'), '22023 interns: not approved');
select tst.expect('стажёру чужой компании — отказ', tst.send('DM', 'Чужая', 'x'), 'P0002 interns: intern not found');
select tst.expect('сцена без задания отброшена', tst.val('DM', format($q$select (intern_message_send('WD', %L, 'Без задания', null, 7)->'scene')::text$q$, tst.di('Бек'))), 'null');
select tst.expect('о задании из очереди ответственный писать может', tst.send('DM', 'Айка', 'Дальше — кот', tst.dt('Айка', 'Кот'), 2), 'ok');
select tst.expect('отказы ничего не записали: у Айки три', (select count(*)::text from public.intern_messages where intern_id = tst.di('Айка')), '3');
select tst.expect('переписка чужого стажёра — отказ', tst.msg('DM', format($q$select intern_talk('WD', %L)::text$q$, tst.di('Чужая'))), 'P0002 interns: intern not found');
select tst.expect('прочитать чужую — отказ', tst.msg('DM', format($q$select intern_talk_read('WD', %L)::text$q$, tst.di('Чужая'))), 'P0002 interns: intern not found');

-- ---------------------------------------------------------------------
-- Что видит стажёр.
-- ---------------------------------------------------------------------
select tst.expect('стажёр: место и непрочитанные', tst.talk('DX1', '{workspaceId}') || ' ' || (tst.talk('DX1', '{internId}') = tst.di('Айка')) || ' ' || tst.talk('DX1', '{unread}'), 'WD true 3');
select tst.expect('стажёр: старые сверху', tst.talk('DX1', '{messages,0,text}') || ',' || tst.talk('DX1', '{messages,1,text}') || ',' || tst.talk('DX1', '{messages,2,text}'), 'Привет!,И от меня,Дальше — кот');
select tst.expect('стажёр: ссылка на сцену', (tst.talk('DX1', '{messages,0,taskId}') = tst.dt('Айка', 'Лиса')) || ' ' || tst.talk('DX1', '{messages,0,scene}'), 'true 5');
select tst.expect('УТЕЧКА: задание из очереди в переписке не названо', coalesce(tst.talk('DX1', '{messages,2,taskId}'), '-') || coalesce(tst.talk('DX1', '{messages,2,scene}'), '-'), '--');
select tst.expect('ответственный его видит',
  tst.val('DM', format($q$select (intern_talk('WD', %L)->'messages'->2->>'taskId' = %L)::text$q$, tst.di('Айка'), tst.dt('Айка', 'Кот'))), 'true');
select tst.expect('УТЕЧКА: кто из сотрудников писал, стажёру не видно',
  tst.val('DX1', $q$select (intern_talk_me()::text ~ 'authorUid|"DM"|"DO"')::text$q$) || ' ' ||
  tst.val('DX1', $q$select string_agg(k, ',' order by k) from jsonb_object_keys(intern_talk_me()->'seats'->0->'messages'->0) k$q$), 'false at,from,id,readAt,scene,taskId,text');
select tst.expect('стажёр другой компании чужого не видит', tst.talk('DY1', '{unread}') || tst.talk('DY1', '{messages}'), '0[]');
select tst.expect('до подтверждения переписки нет', tst.val('DX3', 'select intern_talk_me()::text'), '{"seats": []}');
select tst.expect('до подтверждения не спросить', tst.ask('DX3', 'x'), '42501 interns: not approved');
select tst.expect('прочитал — непрочитанных нет', tst.val('DX1', $q$select intern_talk_me_read('WD')->>'read'$q$) || ' ' || tst.talk('DX1', '{unread}'), '3 0');
select tst.expect('ответственный видит, что прочитано',
  tst.val('DM', format($q$select bool_and(m->'readAt' <> 'null')::text from jsonb_array_elements(intern_talk('WD', %L)->'messages') m$q$, tst.di('Айка'))), 'true');
select tst.expect('второй раз отмечать нечего', tst.val('DX1', $q$select intern_talk_me_read('WD')->>'read'$q$), '0');
select tst.expect('чужая переписка не тронута', tst.talk('DX2', '{unread}'), '2');

-- ---------------------------------------------------------------------
-- Вопрос стажёра и уведомление.
-- ---------------------------------------------------------------------
select tst.expect('стажёр спрашивает про сцену',
  tst.val('DX1', format($q$select (r->>'from') || '|' || (r->>'text') || '|' || (r->>'scene') || '|' || (r ? 'authorUid') from intern_ask('WD', E'Какой\n  свет?', %L, 5) r$q$, tst.dt('Айка', 'Лиса'))),
  E'intern|Какой\n  свет?|5|false');
select tst.expect('в списке: одно новое, текст одной строкой', tst.row('Айка'), '1|intern|Какой свет?');
select tst.expect('уведомление ответственному',
  (select title || '|' || body || '|' || href || '|' || kind || '|' || from_uid from public.notifications where workspace_id = 'WD' and target_uid = 'DM' and title = 'Вопрос от стажёра'),
  'Вопрос от стажёра|Комета: Какой свет?|/interns?i=' || tst.di('Айка') || '|intern|DX1');
select tst.expect('пишет дальше', tst.ask('DX1', 'И ещё') || tst.ask('DX1', 'И ещё раз'), 'ok:1ok:1');
select tst.expect('непрочитанных три, уведомление по-прежнему одно', split_part(tst.row('Айка'), '|', 1) || ' ' || tst.bells('DM'), '3 1');
select tst.expect('чужое задание — отказ', tst.ask('DX1', 'x', tst.dt('Бек', 'Маяк'), 1), 'P0002 interns: task not found');
select tst.expect('задание из очереди — тот же отказ', tst.ask('DX1', 'x', tst.dt('Айка', 'Кот'), 1), 'P0002 interns: task not found');
select tst.expect('пустой вопрос — отказ', tst.ask('DX1', '  '), '22023 interns: text required');
select tst.expect('длинный вопрос — отказ', tst.ask('DX1', repeat('я', 2001)), '22023 interns: too long');
select tst.expect('сцена 201 в вопросе — отказ', tst.ask('DX1', 'x', tst.dt('Айка', 'Лиса'), 201), '22023 interns: bad scene');
select tst.expect('ответ сам по себе вопросы не гасит', tst.send('DM', 'Айка', 'Мягкий, сбоку') || ' ' || tst.row('Айка'), 'ok:1 3|staff|Мягкий, сбоку');
select tst.expect('ответственный прочитал', tst.val('DM', format($q$select intern_talk_read('WD', %L)->>'read'$q$, tst.di('Айка'))) || ' ' || tst.row('Айка'), '3 0|staff|Мягкий, сбоку');
select tst.expect('своё сообщение ответственный себе не «прочёл»', tst.talk('DX1', '{unread}'), '1');
select tst.expect('после прочтения новый вопрос снова звонит', tst.ask('DX1', 'Спасибо') || ' ' || tst.bells('DM'), 'ok:1 2');
select tst.expect('у другого стажёра свой звонок', tst.ask('DX2', 'А мне?') || ' ' || tst.bells('DM') || ' ' || tst.bells('DO'), 'ok:1 3 0');
select tst.run('DO', $q$select intern_set_mentor('WD', null)$q$);
select tst.run('DO', format($q$select intern_talk_read('WD', %L)$q$, tst.di('Бек')));
select tst.expect('ответственного нет — звонит создателю', tst.ask('DX2', 'Кто-нибудь?') || ' ' || tst.bells('DM') || ' ' || tst.bells('DO'), 'ok:1 3 1');
select tst.run('DO', $q$select intern_set_mentor('WD', 'DM')$q$);
select tst.run('DX2', $q$select intern_ask('WD', repeat('ю ', 900), null, null)$q$);
select tst.expect('длинный текст в списке — до 160 знаков', (length(split_part(tst.row('Бек'), '|', 3)) <= 160)::text || ' ' || (length(split_part(tst.row('Бек'), '|', 3)) > 150)::text, 'true true');

-- ---------------------------------------------------------------------
-- Пределы: 30 в час от стажёра, 500 на стажёра, 200 в ответе.
-- ---------------------------------------------------------------------
insert into public.intern_messages (workspace_id, id, intern_id, author, body, created_at)
  select 'WD', 'h' || g, tst.di('Бек'), 'intern', 'ч' || g, clock_timestamp() - interval '59 minutes' from generate_series(1, 26) g;
select tst.expect('тридцатое за час — можно', tst.ask('DX2', 'Тридцатое'), 'ok');
select tst.expect('тридцать первое — отказ', tst.ask('DX2', 'Лишнее'), '22023 interns: too many messages');
select tst.expect('у другого стажёра предел свой', tst.ask('DX1', 'А я могу'), 'ok');
select tst.expect('ответственного предел не касается', tst.send('DM', 'Бек', 'Не спешите'), 'ok');
update public.intern_messages set created_at = clock_timestamp() - interval '61 minutes' where id like 'h%' and intern_id = tst.di('Бек');
select tst.expect('час прошёл — снова можно', tst.ask('DX2', 'Уже можно'), 'ok');

delete from public.intern_messages where intern_id = tst.di('Бек');
insert into public.intern_messages (workspace_id, id, intern_id, author, body, created_at)
  select 'WD', 'm' || g, tst.di('Бек'), 'staff', 'с' || g, clock_timestamp() - (600 - g) * interval '1 minute' from generate_series(1, 500) g;
select tst.expect('пятьсот первое — можно', tst.send('DM', 'Бек', 'Последнее'), 'ok');
select tst.expect('и вытесняет самое старое',
  (select count(*) || ' ' || count(*) filter (where id = 'm1') || ' ' || count(*) filter (where id = 'm2') || ' ' || count(*) filter (where body = 'Последнее') from public.intern_messages where intern_id = tst.di('Бек')), '500 0 1 1');
select tst.expect('у соседа ничего не вытеснено', (select count(*)::text from public.intern_messages where intern_id = tst.di('Айка')), '9');
select tst.expect('отдаём последние 200, старые сверху',
  tst.val('DM', format($q$select jsonb_array_length(m) || ' ' || (m->0->>'text') || ' ' || (m->199->>'text') from (select intern_talk('WD', %L)->'messages' m) x$q$, tst.di('Бек'))), '200 с302 Последнее');
select tst.expect('у стажёра те же 200, а непрочитанные — все', (select jsonb_array_length(tst.talk('DX2', '{messages}')::jsonb))::text || ' ' || tst.talk('DX2', '{unread}'), '200 500');

-- ---------------------------------------------------------------------
-- Порядок очереди.
-- ---------------------------------------------------------------------
select tst.run('DM', format($q$select intern_add_task('WD', %L, 'base', %L, '')$q$, tst.di('Айка'), s)) from unnest(array['Рыба', 'Сова', 'Ёж']) with ordinality u(s, k) order by k;
create or replace function tst.reorder(uid text, p_name text, variadic p_scenarios text[]) returns text language sql as $$
  select tst.msg(uid, format('select intern_tasks_order(%L, %L, %L::jsonb)::text', 'WD', tst.di(p_name),
    (select coalesce(jsonb_agg(coalesce(tst.dt(p_name, s), s) order by k), '[]') from unnest(p_scenarios) with ordinality u(s, k))))
$$;
create temp table desk_order as select clock_timestamp() as at, max(issued_at) as top from public.intern_tasks where intern_id = tst.di('Айка') and status = 'queued';
select tst.expect('очередь по добавлению', tst.queue('Айка'), 'Кот,Рыба,Сова,Ёж');
select tst.expect('новый порядок принят', tst.reorder('DM', 'Айка', 'Ёж', 'Кот', 'Сова', 'Рыба') || ' ' || tst.queue('Айка'), 'ok:1 Ёж,Кот,Сова,Рыба');
select tst.expect('время в будущее не ушло, у последнего прежнее',
  (select bool_and(t.issued_at <= b.top)::text || ' ' || (max(t.issued_at) = max(b.top)) || ' ' || count(distinct public.intern_ms(t.issued_at)) from public.intern_tasks t, desk_order b where t.intern_id = tst.di('Айка') and t.status = 'queued'), 'true true 4');
select tst.expect('выданное задание не тронуто', (select (issued_at < (select top from desk_order))::text || status from public.intern_tasks where id = tst.dt('Айка', 'Лиса')), 'trueactive');
select tst.expect('пропущено одно — отказ', tst.reorder('DM', 'Айка', 'Ёж', 'Кот', 'Сова'), '22023 interns: bad order');
select tst.expect('повтор вместо одного — отказ', tst.reorder('DM', 'Айка', 'Ёж', 'Кот', 'Сова', 'Сова'), '22023 interns: bad order');
select tst.expect('лишний повтор — отказ', tst.reorder('DM', 'Айка', 'Ёж', 'Кот', 'Сова', 'Рыба', 'Рыба'), '22023 interns: bad order');
select tst.expect('выданное в списке — отказ', tst.reorder('DM', 'Айка', 'Ёж', 'Кот', 'Сова', 'Рыба', 'Лиса'), '22023 interns: bad order');
select tst.expect('чужое в списке — отказ', tst.reorder('DM', 'Айка', 'Ёж', 'Кот', 'Сова', 'нет'), '22023 interns: bad order');
select tst.expect('не список — отказ', tst.msg('DM', format($q$select intern_tasks_order('WD', %L, %L::jsonb)::text$q$, tst.di('Айка'), v)), '22023 interns: bad order') from unnest(array['{}', '"x"', 'null', null]) v;
select tst.expect('стажёра нет — отказ', tst.msg('DM', $q$select intern_tasks_order('WD', 'нет', '[]')::text$q$), 'P0002 interns: intern not found');
select tst.expect('пустая очередь, пустой список — можно', tst.reorder('DM', 'Бек', variadic '{}'), 'ok');
select tst.expect('отказы порядок не меняли', tst.queue('Айка'), 'Ёж,Кот,Сова,Рыба');
select tst.run('DM', format($q$select intern_add_task('WD', %L, 'base', 'Новый', '')$q$, tst.di('Айка')));
select tst.expect('добавленное позже — в конец', tst.queue('Айка'), 'Ёж,Кот,Сова,Рыба,Новый');
select tst.run('DM', format($q$select intern_task_first('WD', %L)$q$, tst.dt('Айка', 'Сова')));
select tst.expect('«первым» по-прежнему работает', tst.queue('Айка'), 'Сова,Ёж,Кот,Рыба,Новый');
select tst.expect('и снова весь порядок', tst.reorder('DO', 'Айка', 'Рыба', 'Сова', 'Ёж', 'Кот', 'Новый') || ' ' || tst.queue('Айка'), 'ok:1 Рыба,Сова,Ёж,Кот,Новый');

-- ---------------------------------------------------------------------
-- Правка задания: чужая правка и перенос отметок.
-- ---------------------------------------------------------------------
create or replace function tst.lisa() returns text language sql as $$ select tst.dt('Айка', x) from unnest(array['Лиса', 'Лиса 2', E'Лиса\n3', 'Лиса 4']) x where tst.dt('Айка', x) is not null $$;
select tst.expect('отметок нет, сцены на местах — строки не заводим', tst.save_task('DM', tst.lisa(), 'Лиса', 'Лиса', '[1,2]') || ' ' || tst.shots(tst.lisa()), 'ok:1 -');
select tst.expect('отметок нет, порядок другой — раскладка запомнена', tst.save_task('DM', tst.lisa(), 'Лиса 2', 'Лиса', '[1,null]') || ' ' || tst.shots(tst.lisa()), 'ok:1 {}/2 r1');
select tst.expect('кабинет, открытый до перестановки, не пишет',
  tst.val('DX1', format($q$select (r->>'stale') || ' ' || (r->>'rev') || ' ' || (r->'scenes')::text from intern_shots_save('WD', %L, '[1]', 1) r$q$, tst.lisa())) || ' ' || tst.shots(tst.lisa()), 'true 1 [] {}/2 r1');
select tst.expect('ответ — задание целиком',
  tst.val('DM', format($q$select (r->>'scenario') || '|' || (r->>'stage') || '|' || (r->>'instructions') || '|' || (r->>'status') || '|' || (r->>'internId' = %L) from intern_task_save('WD', %L, 'premium', E' Лиса 2 ', 'п', 'Лиса 2', '[1]') r$q$, tst.di('Айка'), tst.lisa())), 'Лиса 2|premium|п|active|true');
select tst.expect('начинали с другого текста — отказ', tst.save_task('DM', tst.lisa(), 'Моё', 'Лиса', '[1]'), '22023 interns: task changed');
select tst.expect('и ничего не изменилось', (select scenario || '|' || stage from public.intern_tasks where id = tst.lisa()), 'Лиса 2|premium');
select tst.expect('пробелы и переносы по краям — не чужая правка', tst.save_task('DM', tst.lisa(), E'Лиса\r\n3', E'\n Лиса 2 \r\n', '[1]'), 'ok');
update public.intern_tasks set scenario = E'Лиса\n3' where id = (select id from public.intern_tasks where scenario = E'Лиса\r\n3');
select tst.expect('переносы Windows — не чужая правка', tst.save_task('DM', tst.lisa(), E'Лиса\n3', E'Лиса\r\n3', '[1]'), 'ok');
-- Уровень и подсказка — такая же чужая правка, как и сценарий.
create or replace function tst.save_base(p_stage text, p_hint text) returns text language sql as $$
  select tst.msg('DM', format('select intern_task_save(%L, %L, %L, %L, %L, %L, null, %L, %L)::text', 'WD', tst.lisa(), 'econom', E'Лиса\n3', 'памятка', E'Лиса\n3', p_stage, p_hint))
$$;
select tst.expect('уровень уже другой — отказ', tst.save_base('base', 'памятка'), '22023 interns: task changed');
select tst.expect('подсказка уже другая — отказ', tst.save_base('econom', 'моя'), '22023 interns: task changed');
select tst.expect('всё, как было, — проходит', tst.save_base('econom', E' памятка\r\n'), 'ok');
do $$
declare v_detail text;
begin
  perform set_config('request.jwt.claims', tst.claims('DM'), true);
  perform public.intern_task_save('WD', tst.lisa(), 'econom', 'x', '', 'не то', null);
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  perform tst.expect('с отказом приходит само задание', (v_detail::jsonb->>'id' = tst.lisa()) || '|' || (v_detail::jsonb->>'scenario') || '|' || (v_detail::jsonb->>'instructions'), E'true|Лиса\n3|памятка');
end;
$$;
select tst.expect('без сверки — поверх', tst.save_task('DO', tst.lisa(), 'Лиса 4', null, '[1]'), 'ok');
select tst.expect('пустой сценарий — отказ', tst.save_task('DM', tst.lisa(), '  ', null, '[1]'), '22023 interns: scenario required');
select tst.expect('пустая основа — не «без сверки»', tst.save_task('DM', tst.lisa(), 'x', '', '[1]'), '22023 interns: task changed');
select tst.expect('неизвестный этап — отказ', tst.save_task('DM', tst.lisa(), 'x', null, '[1]', 'start'), '22023 interns: bad stage');
select tst.expect('длинный сценарий — отказ', tst.save_task('DM', tst.lisa(), repeat('я', 100001), null, '[1]'), '22023 interns: too long');
select tst.expect('карта не списком — отказ', tst.save_task('DM', tst.lisa(), 'x', null, '{"1":2}'), '22023 interns: bad map');
select tst.expect('нет такого задания', tst.save_task('DM', 'нет', 'x', null, '[1]'), 'P0002 interns: task not found');
select tst.expect('задание чужой компании — не найдено',
  tst.msg('DO2', format($q$select intern_task_save('WD2', %L, 'base', 'x', '', null, '[1]')::text$q$, tst.lisa())), 'P0002 interns: task not found');

-- Отметки: 1, 3 и 5 из 6, раскладка r0.
create or replace function tst.map(p_map text) returns text language sql as $$
  select split_part(tst.save_task('DM', tst.lisa(), 'Лиса 4', null, p_map), ' ', 1)
$$;
create or replace function tst.reset_shots(p_scenes integer[], p_total integer) returns void language sql as $$
  update public.intern_shots set scenes = p_scenes, total = p_total, rev = 0, at = timestamptz '2026-12-20 10:00+00' where task_id = tst.lisa()
$$;
select tst.reset_shots('{}', 6);
select tst.run('DX1', format($q$select intern_shots_save('WD', %L, '[1,3,5]', 6)$q$, tst.lisa()));
select tst.expect('отметки записаны, раскладка 0', tst.shots(tst.lisa()), '{1,3,5}/6 r0');
select tst.reset_shots('{1,3,5}', 6);
select tst.expect('сцены на своих местах — ничего не тронуто', tst.map('[1,2,3,4,5,6]') || ' ' || tst.shots(tst.lisa()), 'ok:1 {1,3,5}/6 r0');
select tst.expect('без карты — ничего не тронуто', tst.map(null) || ' ' || tst.map('null') || ' ' || tst.shots(tst.lisa()), 'ok:1 ok:1 {1,3,5}/6 r0');
select tst.expect('сцену вставили в начало', tst.map('[null,1,2,3,4,5,6]') || ' ' || tst.shots(tst.lisa()), 'ok:1 {2,4,6}/7 r1');
select tst.expect('время отметок прежнее', (select (at = timestamptz '2026-12-20 10:00+00')::text from public.intern_shots where task_id = tst.lisa()), 'true');
select tst.expect('сцену со «снято» удалили', tst.map('[1,2,3,5,6,7]') || ' ' || tst.shots(tst.lisa()), 'ok:1 {2,5}/6 r2');
select tst.expect('переставили наоборот', tst.map('[6,5,4,3,2,1]') || ' ' || tst.shots(tst.lisa()), 'ok:1 {2,5}/6 r3');
select tst.expect('две поменяли местами', tst.map('[2,1,3,4,5,6]') || ' ' || tst.shots(tst.lisa()), 'ok:1 {1,5}/6 r4');
select tst.expect('сцену добавили в конец', tst.map('[1,2,3,4,5,6,null]') || ' ' || tst.shots(tst.lisa()), 'ok:1 {1,5}/7 r5');
select tst.expect('последнюю удалили — длина другая', tst.map('[1,2,3,4,5,6]') || ' ' || tst.shots(tst.lisa()), 'ok:1 {1,5}/6 r6');
select tst.expect('копия сцены не считается снятой', tst.map('[1,1,2,3,4,5,6]') || ' ' || tst.shots(tst.lisa()), 'ok:1 {1,6}/7 r7');
select tst.expect('мусор в карте отброшен, место занято', tst.map('["1",-1,0,1.5,{"a":1},99999999999,[6],true,6]') || ' ' || tst.shots(tst.lisa()), 'ok:1 {9}/9 r8');
select tst.expect('сцен не осталось', tst.map('[]') || ' ' || tst.shots(tst.lisa()), 'ok:1 {}/0 r9');
-- Вопросы в переписке едут за своими сценами: 1, 3, 3 и общий.
create or replace function tst.asked() returns text language sql as $$
  select string_agg(coalesce(scene::text, '-'), ',' order by body) from public.intern_messages where workspace_id = 'WD' and task_id = tst.lisa() and body like 'про %'
$$;
insert into public.intern_messages (workspace_id, id, intern_id, author, body, task_id, scene)
select 'WD', 'q' || n, tst.di('Айка'), 'intern', 'про ' || n, tst.lisa(), s from (values (1, 1), (2, 3), (3, 3), (4, null)) v(n, s);
insert into public.intern_messages (workspace_id, id, intern_id, author, body, task_id, scene)
values ('WD', 'q9', tst.di('Айка'), 'intern', 'не про неё', tst.dt('Айка', 'Кот'), 3);
select tst.reset_shots('{1,3,5}', 6);
select tst.expect('сцены на местах — вопросы тоже', tst.map('[1,2,3,4,5,6]') || ' ' || tst.asked(), 'ok:1 1,3,3,-');
select tst.expect('без карты — вопросы не тронуты', tst.map(null) || ' ' || tst.asked(), 'ok:1 1,3,3,-');
select tst.expect('сцену вставили в начало — вопросы сдвинулись', tst.map('[null,1,2,3,4,5,6]') || ' ' || tst.asked(), 'ok:1 2,4,4,-');
select tst.expect('переснять: отметки нет, вопрос остался', tst.map('[1,-2,3,4,5,6,7]') || ' ' || tst.shots(tst.lisa()) || ' ' || tst.asked(), 'ok:1 {4,6}/7 r2 2,4,4,-');
select tst.expect('переснять и переставить', tst.map('[-4,2,1,3,5,6,7]') || ' ' || tst.shots(tst.lisa()) || ' ' || tst.asked(), 'ok:1 {6}/7 r3 2,1,1,-');
select tst.expect('копия сцены вопрос не забирает', tst.map('[1,1,2,3,4,5,6,7]') || ' ' || tst.asked(), 'ok:1 3,1,1,-');
select tst.expect('сцену удалили — остаётся вопрос о задании', tst.map('[2,3,4,5,6,7,8]') || ' ' || tst.asked(), 'ok:1 2,-,-,-');
select tst.expect('последнюю удалили — и её вопрос тоже', tst.map('[1]') || ' ' || tst.asked(), 'ok:1 -,-,-,-');
select tst.expect('вопрос про другое задание не тронут', (select scene::text from public.intern_messages where id = 'q9'), '3');
delete from public.intern_messages where workspace_id = 'WD' and id like 'q%';

select tst.reset_shots('{1,199}', 200);
select tst.expect('длинная карта: не больше 200 сцен и номера до 199',
  split_part(tst.save_task('DM', tst.lisa(), 'Лиса 4', null, (select jsonb_agg(case when g = 1 then null when g = 200 then 199 when g = 250 then 1 else 0 end order by g)::text from generate_series(1, 250) g)), ' ', 1) || ' ' || tst.shots(tst.lisa()), 'ok:1 {}/200 r1');
select tst.reset_shots('{1,2}', 6);
select tst.expect('чужая правка — и отметки на месте', tst.save_task('DM', tst.lisa(), 'x', 'не то', '[2,1]') || ' ' || tst.shots(tst.lisa()), '22023 interns: task changed {1,2}/6 r0');

-- ---------------------------------------------------------------------
-- Отметки стажёра и номер раскладки.
-- ---------------------------------------------------------------------
create or replace function tst.mark(p_args text) returns text language sql as $$
  select tst.val('DX1', format($q$select (r->'scenes')::text || '/' || (r->>'total') || ' r' || (r->>'rev') || ' ' || coalesce(r->>'stale', '-') || ' ' || (r->>'at' is not null) from intern_shots_save('WD', %L, %s) r$q$, tst.lisa(), p_args))
$$;
select tst.map('[2,1,3,4,5,6]');
select tst.expect('кабинет со старой раскладкой не пишет, а получает новую', tst.mark($a$'[1,2,6]', 6, 0$a$) || ' | ' || tst.shots(tst.lisa()), '[1, 2]/6 r1 true true | {1,2}/6 r1');
select tst.expect('с нынешней — пишет, номер прежний', tst.mark($a$'[1,2,6]', 6, 1$a$) || ' | ' || tst.shots(tst.lisa()), '[1, 2, 6]/6 r1 - true | {1,2,6}/6 r1');
select tst.expect('раскладка из будущего — тоже не пишет', tst.mark($a$'[]', 6, 9$a$), '[1, 2, 6]/6 r1 true true');
select tst.expect('без номера — это раскладка 0', tst.mark($a$'[4]', 6$a$), '[1, 2, 6]/6 r1 true true');
select tst.expect('четыре именованных аргумента — как зовёт сайт',
  tst.val('DX1', format($q$select (intern_shots_save(p_workspace => 'WD', p_task => %L, p_scenes => '[5]', p_total => 6)->'stale')::text$q$, tst.lisa())), 'true');
select tst.expect('пять именованных',
  tst.val('DX1', format($q$select (intern_shots_save(p_workspace => 'WD', p_task => %L, p_scenes => '[6]', p_total => 6, p_rev => 1)->'scenes')::text$q$, tst.lisa())), '[6]');
select tst.expect('неверный список по-прежнему отказ', tst.msg('DX1', format($q$select intern_shots_save('WD', %L, '[200]', 200, 1)::text$q$, tst.lisa())), '22023 interns: bad shots');
select tst.expect('чужое задание по-прежнему отказ', tst.msg('DX2', format($q$select intern_shots_save('WD', %L, '[1]', 6, 0)::text$q$, tst.lisa())), '42501 interns: not your task');
select tst.expect('отметок ещё нет: 0 — пишем, другое — нет',
  tst.val('DX2', format($q$select (a->>'rev') || (a->>'stale') || (a->'at')::text || (a->'scenes')::text from intern_shots_save('WD', %L, '[1]', 4, 3) a$q$, tst.dt('Бек', 'Маяк'))) || ' ' || tst.shots(tst.dt('Бек', 'Маяк')) || ' ' ||
  tst.val('DX2', format($q$select (a->>'rev') || (a->'scenes')::text from intern_shots_save('WD', %L, '[1]', 4, 0) a$q$, tst.dt('Бек', 'Маяк'))), '0truenull[] - 0[1]');
delete from public.intern_shots where task_id = tst.dt('Бек', 'Маяк');
select tst.run('DM', format($q$select intern_task_save('WD', %L, 'econom', 'Маяк', '', 'Маяк', '[2,1]')$q$, tst.dt('Бек', 'Маяк')));
select tst.expect('отметок не было, сцены переставили: время — выдачи, а не «только что»',
  tst.shots(tst.dt('Бек', 'Маяк')) || ' ' || (select (s.at = t.issued_at)::text from public.intern_shots s join public.intern_tasks t on t.id = s.task_id where s.task_id = tst.dt('Бек', 'Маяк')), '{}/2 r1 true');
select tst.expect('раскладка видна стажёру', tst.val('DX1', format($q$select intern_game_me()->'seats'->0->'shots'->%L->>'rev'$q$, tst.lisa())), '1');
select tst.expect('и ответственному',
  tst.val('DM', format($q$select i->'shots'->%L->>'rev' from jsonb_array_elements(intern_game_staff('WD')->'interns') i where i->>'internId' = %L$q$, tst.lisa(), tst.di('Айка'))), '1');
select tst.expect('остальное в прогрессе на месте',
  tst.val('DX1', $q$select string_agg(k, ',' order by k) from jsonb_object_keys(intern_game_me()->'seats'->0) k$q$), 'awards,done,hero,internId,lessons,shots,workspaceId');

-- ---------------------------------------------------------------------
-- Очередь после перестановки, закрытые задания, удаление.
-- ---------------------------------------------------------------------
create temp table desk_lisa as select tst.lisa() as id;
select tst.run('DX1', format($q$select intern_submit('WD', %L, null, null)$q$, (select id from desk_lisa)));
select tst.expect('сданное тоже правится, отметки переезжают', tst.map('[6,1,2,3,4,5]') || ' ' || tst.shots((select id from desk_lisa)), 'ok:1 {1}/6 r2');
select tst.run('DM', format($q$select intern_grade('WD', %L, 9, '')$q$, (select id from desk_lisa)));
select tst.expect('оценили — выдано первое по новому порядку',
  (select scenario || '|' || (issued_at > now() - interval '1 minute') from public.intern_tasks where intern_id = tst.di('Айка') and status = 'active') || '|' || tst.queue('Айка'), 'Рыба|true|Сова,Ёж,Кот,Новый');
select tst.run('DM', format($q$select intern_cancel('WD', %L)$q$, tst.dt('Айка', 'Рыба')));
select tst.expect('отменённое не правится', tst.save_task('DM', tst.dt('Айка', 'Рыба'), 'x', 'не то', '[1]'), '22023 interns: task closed');
select tst.expect('об отменённом стажёр не спросит', tst.ask('DX1', 'x', tst.dt('Айка', 'Рыба'), 1), 'P0002 interns: task not found');
select tst.expect('об оценённом — можно', tst.ask('DX1', 'Почему девять?', (select id from desk_lisa), 2), 'ok');
select tst.run('DM', format($q$select intern_task_delete('WD', %L)$q$, (select id from desk_lisa)));
select tst.expect('задание удалили — сообщение осталось, ссылки нет',
  tst.val('DM', format($q$select (m->>'text') || (m->'taskId')::text || (m->'scene')::text from (select intern_talk('WD', %L)->'messages'->-1 as m) x$q$, tst.di('Айка'))) || ' ' || coalesce(tst.talk('DX1', '{messages,-1,taskId}'), '-'), 'Почему девять?nullnull -');

-- ---------------------------------------------------------------------
-- Приостановленная компания: читать можно, писать нельзя.
-- ---------------------------------------------------------------------
update desk_calls set sql = replace(sql, (select id from desk_lisa), tst.dt('Айка', 'Ёж'));
update public.rows_workspaces set status = 'suspended' where workspace_id = 'WD';
select tst.expect('приостановлена: ' || label, tst.msg(case when staff then 'DM' else 'DX1' end, sql), case when n in (1, 2, 7) then 'ok' else '42501 interns: suspended' end) from desk_calls order by n;
update public.rows_workspaces set status = 'active' where workspace_id = 'WD';

-- ---------------------------------------------------------------------
-- Архив, приём в команду, удаление.
-- ---------------------------------------------------------------------
select tst.run('DM', format($q$select intern_manage('WD', %L, 'archive')$q$, tst.di('Бек')));
select tst.expect('архив: в списке нет', coalesce(tst.row('Бек'), '-'), '-');
select tst.expect('архив: написать нельзя', tst.send('DM', 'Бек', 'x'), '22023 interns: intern archived');
select tst.expect('архив: прежнюю переписку прочитать можно', tst.msg('DM', format($q$select intern_talk('WD', %L)::text$q$, tst.di('Бек'))), 'ok');
select tst.expect('архив: стажёр переписки не видит', tst.val('DX2', 'select intern_talk_me()::text'), '{"seats": []}');
select tst.expect('архив: не спросить', tst.ask('DX2', 'x'), '42501 interns: intern archived');
select tst.expect('архив: не отметить прочитанным', tst.msg('DX2', $q$select intern_talk_me_read('WD')::text$q$), '42501 interns: intern archived');
update public.rows_workspaces set live = true where workspace_id = 'WD';
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WD', 'meta', '', 'imported_page', '{}'), ('WD', 'meta', '', 'imported_member', '{}'), ('WD', 'workspace', '', 'WD', '{"techNickOptions":[]}')
on conflict do nothing;
select tst.expect('взяли в команду', tst.msg('DM', format($q$select intern_promote('WD', %L)::text$q$, tst.di('Айка'))), 'ok');
select tst.expect('взятому написать нельзя', tst.send('DM', 'Айка', 'x'), '22023 interns: intern archived');
select tst.expect('у взятого переписки в кабинете нет', tst.val('DX1', 'select intern_talk_me()::text'), '{"seats": []}');
select tst.expect('новый технарь чужих переписок не видит', tst.msg('DX1', $q$select intern_desk_state('WD')::text$q$), '42501 interns: not staff');
create temp table desk_ghost as select tst.di('Айка') as id;
select tst.run('DM', format($q$select intern_delete('WD', %L)$q$, (select id from desk_ghost)));
select tst.expect('удалили стажёра — переписка ушла', (select count(*)::text from public.intern_messages where intern_id = (select id from desk_ghost)), '0');

-- ---------------------------------------------------------------------
-- Повторный накат — вместе с игрой, как на деплое.
-- ---------------------------------------------------------------------
select tst.run('DO2', format($q$select intern_message_send('WD2', %L, 'Держится', null, null)$q$, tst.di('Чужая')));
select tst.run('DO2', format($q$select intern_add_task('WD2', %L, 'base', 'Мост', '')$q$, tst.di('Чужая')));
select tst.run('DY1', format($q$select intern_shots_save('WD2', %L, '[1]', 3)$q$, tst.dt('Чужая', 'Мост')));
select tst.run('DO2', format($q$select intern_task_save('WD2', %L, 'base', 'Мост', '', null, '[2,1,3]')$q$, tst.dt('Чужая', 'Мост')));
\ir ../migrations/20261072_intern_game.sql
\ir ../migrations/20261073_intern_desk.sql
\ir ../migrations/20261073_intern_desk.sql
select tst.expect('после двойного наката данные целы', tst.talk('DY1', '{messages,0,text}') || ' ' ||
  tst.val('DY1', format($q$select (s->'scenes')::text || (s->>'rev') from (select intern_game_me()->'seats'->0->'shots'->%L as s) x$q$, tst.dt('Чужая', 'Мост'))), 'Держится [2]1');
select tst.expect('после наката подпись intern_shots_save одна', (select string_agg(pg_get_function_identity_arguments(oid), ' ; ') from pg_proc where proname = 'intern_shots_save'),
  'p_workspace text, p_task text, p_scenes jsonb, p_total integer, p_rev integer');
select tst.expect('и у intern_task_save одна', (select count(*)::text from pg_proc where proname = 'intern_task_save'), '1');
select tst.expect('после наката служебное закрыто', tst.val('DO2', format('select %s::text', f)), 'error:42501')
  from unnest(array[$q$intern_talk_json('WD2', 'x', true)$q$, $q$intern_talk_mark('WD2', 'x', 'staff')$q$, $q$intern_game_json('WD2', 'x')$q$]) f;
delete from public.rows_workspaces where workspace_id = 'WD2';
select tst.expect('компания удалена — переписка ушла с ней', (select count(*)::text from public.intern_messages where workspace_id = 'WD2'), '0');

-- ---------------------------------------------------------------------
select case when ok then '  OK  ' else 'FAIL  ' end || label || case when ok then '' else '  → ' || coalesce(got, 'null') end
from tst.results order by n;
select format('ПРОВЕРОК: %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
