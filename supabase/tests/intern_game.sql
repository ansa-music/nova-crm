-- Проверки «Игры стажёра» (20261072_intern_game.sql). Запускать ПОСЛЕ
-- desk_rows_rls.sql (хелперы tst.*). Свои workspace WG и WG2, от прежних
-- наборов стажёров не зависит. Все люди, уроки и ссылки выдуманы.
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
create or replace function tst.gi(p_name text) returns text language sql as $$
  select id from public.interns where workspace_id in ('WG', 'WG2') and name = p_name
$$;
create or replace function tst.gl(p_title text) returns text language sql as $$
  select id from public.intern_lessons where workspace_id in ('WG', 'WG2') and title = p_title
$$;
create or replace function tst.gt(p_name text, p_scenario text) returns text language sql as $$
  select id from public.intern_tasks where workspace_id in ('WG', 'WG2') and intern_id = tst.gi(p_name) and scenario = p_scenario
$$;
-- Сохранить урок от лица ответственного: короткая запись для проверок полей.
create or replace function tst.save(uid text, p_stage text, p_title text, p_body text, p_video text, p_quiz text, p_id text default null) returns text language sql as $$
  select tst.msg(uid, format($q$select intern_lesson_save('WG', %L, %L, %L, %L, %L, %L::jsonb, true)::text$q$, p_id, p_stage, p_title, p_body, p_video, p_quiz))
$$;
create or replace function tst.answer(uid text, p_title text, p_answers text) returns text language sql as $$
  select tst.val(uid, format($q$select (r->>'passed') || ':' || (r->>'correct') || '/' || (r->>'total') from intern_lesson_done('WG', %L, %L::jsonb) r$q$, tst.gl(p_title), p_answers))
$$;
create or replace function tst.done(p_name text, p_title text) returns text language sql as $$
  select coalesce((select d.correct || '/' || d.total || ' x' || d.attempts || case when d.done_at is null then ' нет' else ' да' end
    from public.intern_lesson_done d where d.intern_id = tst.gi(p_name) and d.lesson_id = tst.gl(p_title)), '-')
$$;
-- Первое (и единственное) место стажёра.
create or replace function tst.seat(uid text, p_path text) returns text language sql as $$
  select tst.val(uid, format($q$select intern_game_me()->'seats'->0#>>%L$q$, p_path))
$$;
-- Промпты уровней, которые база отдала стажёру.
create or replace function tst.notes(uid text) returns text language sql as $$
  select tst.val(uid, $q$select coalesce(string_agg(k || '=' || v, ',' order by k), '-') from jsonb_each_text(intern_me()->'interns'->0->'stageNotes') n(k, v)$q$)
$$;
create or replace function tst.titles(uid text) returns text language sql as $$
  select tst.val(uid, $q$select coalesce(string_agg(l.v->>'title', ',' order by l.n), '-') from jsonb_array_elements(intern_game_me()->'seats'->0->'lessons') with ordinality l(v, n)$q$)
$$;

insert into public.rows_workspaces (workspace_id, owner_id) values ('WG', 'GO'), ('WG2', 'GO2') on conflict do nothing;
insert into public.rows_members (workspace_id, uid, role, extra_roles) values
  ('WG', 'GO', 'owner', '{}'), ('WG', 'GM', 'manager', '{}'), ('WG', 'GT', 'manager', '{}'), ('WG', 'GL', 'teamlead', '{}'),
  ('WG2', 'GO2', 'owner', '{}')
on conflict do nothing;
select tst.run('GO', $q$select intern_set_mentor('WG', 'GM')$q$);
select tst.run('GM', $q$select intern_add('WG', 'Айка')$q$);
select tst.run('GM', $q$select intern_add('WG', 'Бек')$q$);
select tst.run('GM', $q$select intern_add('WG', 'Вита')$q$);
select tst.run('GO2', $q$select intern_add('WG2', 'Чужая')$q$);
select tst.run('GX1', format($q$select intern_join(%L)$q$, (select code from public.interns where id = tst.gi('Айка'))));
select tst.run('GX2', format($q$select intern_join(%L)$q$, (select code from public.interns where id = tst.gi('Бек'))));
select tst.run('GY1', format($q$select intern_join(%L)$q$, (select code from public.interns where id = tst.gi('Чужая'))));
select tst.run('GO2', format($q$select intern_approve('WG2', %L, 'Чужая')$q$, tst.gi('Чужая')));

-- ---------------------------------------------------------------------
-- Доступ: кто вообще что-то видит.
-- ---------------------------------------------------------------------
select tst.expect('аноним: свои места — отказ', tst.msg('__anon_key__', 'select intern_game_me()::text'), '42501 interns: sign in first');
select tst.expect('чужой проект Firebase — отказ', tst.msg('__forged__:GX1', 'select intern_game_me()::text'), '42501 interns: sign in first');
select tst.expect('аноним: сторона ответственного — отказ', tst.msg('__anon_key__', $q$select intern_game_staff('WG')::text$q$), '42501 interns: not staff');
select tst.expect('аноним: пройти урок — отказ', tst.msg('__anon_key__', $q$select intern_lesson_done('WG', 'x', '[]')::text$q$), '42501 interns: sign in first');
select tst.expect('аноним: герой — отказ', tst.msg('__anon_key__', $q$select intern_hero_set('WG', 'robot:red')::text$q$), '42501 interns: sign in first');
select tst.expect('аноним: сцены — отказ', tst.msg('__anon_key__', $q$select intern_shots_save('WG', 'x', '[]', 0)::text$q$), '42501 interns: sign in first');
select tst.expect('аноним: награда — отказ', tst.msg('__anon_key__', $q$select intern_award_give('WG', 'x', 'star', 'x', '', 5)::text$q$), '42501 interns: not staff');
select tst.expect('Owner видит', tst.msg('GO', $q$select intern_game_staff('WG')::text$q$), 'ok');
select tst.expect('ответственный видит', tst.msg('GM', $q$select intern_game_staff('WG')::text$q$), 'ok');
select tst.expect('технарь без назначения — отказ', tst.msg('GT', $q$select intern_game_staff('WG')::text$q$), '42501 interns: not staff');
select tst.expect('Тимлид без назначения — отказ', tst.msg('GL', $q$select intern_game_staff('WG')::text$q$), '42501 interns: not staff');
select tst.expect('Owner другой компании — отказ', tst.msg('GO2', $q$select intern_game_staff('WG')::text$q$), '42501 interns: not staff');
select tst.expect('стажёр сторону ответственного не видит', tst.msg('GX1', $q$select intern_game_staff('WG')::text$q$), '42501 interns: not staff');
select tst.expect('посторонний аккаунт — мест нет', tst.val('ZZ9', $q$select intern_game_me()::text$q$), '{"seats": []}');

select tst.expect('таблица уроков напрямую — отказ', tst.try('GO', 'select * from public.intern_lessons', true), 'error');
select tst.expect('таблица прохождений напрямую — отказ', tst.try('GX1', 'select * from public.intern_lesson_done', true), 'error');
select tst.expect('таблица сцен напрямую — отказ', tst.try('GX1', 'select * from public.intern_shots', true), 'error');
select tst.expect('таблица наград напрямую — отказ', tst.try('GX1', 'select * from public.intern_awards', true), 'error');
select tst.expect('запись награды напрямую — отказ',
  tst.try('GX1', $q$insert into public.intern_awards (workspace_id, id, intern_id, icon, title, xp) values ('WG', 'x', 'x', 'star', 'x', 200)$q$), 'error');
select tst.expect('у всех таблиц включён RLS',
  (select count(*)::text from pg_class where relnamespace = 'public'::regnamespace and relrowsecurity
    and relname in ('intern_lessons', 'intern_lesson_done', 'intern_shots', 'intern_awards')), '4');
select tst.expect('служебные функции закрыты API',
  (select coalesce(string_agg(p.proname, ','), '-') from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('intern_seat', 'intern_stage_open', 'intern_lesson_json', 'intern_quiz_public', 'intern_game_json', 'intern_quiz_clean', 'intern_lesson_put')
     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))), '-');
select tst.expect('функции клиента открыты API',
  (select count(*)::text from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('intern_game_me', 'intern_lesson_done', 'intern_hero_set', 'intern_shots_save', 'intern_game_staff', 'intern_lesson_save',
       'intern_lessons_add', 'intern_lesson_delete', 'intern_lessons_order', 'intern_award_give', 'intern_award_delete')
     and has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')), '11');
select tst.expect('у всех функций игры закреплён search_path',
  (select count(*)::text from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('intern_seat', 'intern_stage_open', 'intern_lesson_json', 'intern_quiz_public', 'intern_game_json', 'intern_quiz_clean', 'intern_lesson_put',
       'intern_game_me', 'intern_lesson_done', 'intern_hero_set', 'intern_shots_save', 'intern_game_staff', 'intern_lesson_save',
       'intern_lessons_add', 'intern_lesson_delete', 'intern_lessons_order', 'intern_award_give', 'intern_award_delete')
     and not coalesce(p.proconfig::text like '%search_path%', false)), '0');

-- ---------------------------------------------------------------------
-- Уроки: сохранение и границы.
-- ---------------------------------------------------------------------
select tst.expect('технарь урок не пишет', tst.save('GT', 'start', 'Нельзя', '', null, '[]'), '42501 interns: not staff');
select tst.expect('стажёр урок не пишет', tst.save('GX1', 'start', 'Нельзя', '', null, '[]'), '42501 interns: not staff');
select tst.expect('Owner другой компании урок не пишет', tst.save('GO2', 'start', 'Нельзя', '', null, '[]'), '42501 interns: not staff');
select tst.expect('ответственный пишет урок «Старта»', tst.save('GM', 'start', 'Знакомство', 'Привет', null, '[]'), 'ok');
select tst.expect('Owner пишет урок уровня с тестом', tst.save('GO', 'econom', 'Промпт', 'Кто, где, свет', 'https://example.com/v', $j$[
  {"q": " С чего начать? ", "options": ["С героя", " С камеры ", "С музыки"], "answer": 0, "why": "Сначала — кто в кадре.", "secret": "лишнее"},
  {"q": "Сколько действий?", "options": ["Пять", "Одно"], "answer": 1},
  {"q": "Зачем свет?", "options": ["Настроение", "Длина"], "answer": 0, "why": ""}]$j$), 'ok');
select tst.expect('ответ — урок в форме клиента',
  tst.val('GM', $q$select string_agg(k, ',' order by k) from jsonb_object_keys(intern_game_staff('WG')->'lessons'->0) k$q$),
  'body,id,published,quiz,sort,stage,title,updatedAt,videoUrl');
select tst.expect('лишнее поле вопроса отброшено, пробелы срезаны',
  (select quiz->0->>'q' || '|' || (quiz->0->'options'->>1) || '|' || (quiz->0 ? 'secret')::text from public.intern_lessons where id = tst.gl('Промпт')), 'С чего начать?|С камеры|false');
select tst.expect('ответственный видит верные ответы',
  tst.val('GM', format($q$select l->'quiz'->1->>'answer' from jsonb_array_elements(intern_game_staff('WG')->'lessons') l where l->>'id' = %L$q$, tst.gl('Промпт'))), '1');

select tst.expect('без названия — отказ', tst.save('GM', 'start', '  ', '', null, '[]'), '22023 interns: title required');
select tst.expect('название 121 знак — отказ', tst.save('GM', 'start', repeat('я', 121), '', null, '[]'), '22023 interns: too long');
select tst.expect('текст длиннее 20 000 — отказ', tst.save('GM', 'start', 'Длинный', repeat('я', 20001), null, '[]'), '22023 interns: too long');
select tst.expect('неизвестный этап — отказ', tst.save('GM', 'final', 'Этап', '', null, '[]'), '22023 interns: bad stage');
select tst.expect('пустой этап — отказ', tst.save('GM', null, 'Этап', '', null, '[]'), '22023 interns: bad stage');
select tst.expect('видео javascript: — отказ', tst.save('GM', 'start', 'Видео', '', 'javascript:alert(1)', '[]'), '22023 interns: bad video');
select tst.expect('видео с пробелом внутри — отказ', tst.save('GM', 'start', 'Видео', '', 'https://example.com/a b', '[]'), '22023 interns: bad video');
select tst.expect('видео длиннее 500 — отказ', tst.save('GM', 'start', 'Видео', '', 'https://example.com/' || repeat('a', 500), '[]'), '22023 interns: bad video');
select tst.expect('тест не списком — отказ', tst.save('GM', 'start', 'Тест', '', null, '{"q":"x"}'), '22023 interns: bad quiz');
select tst.expect('вопрос не объектом — отказ', tst.save('GM', 'start', 'Тест', '', null, '["x"]'), '22023 interns: bad quiz');
select tst.expect('один вариант ответа — отказ', tst.save('GM', 'start', 'Тест', '', null, '[{"q":"x","options":["a"],"answer":0}]'), '22023 interns: bad quiz');
select tst.expect('семь вариантов — отказ', tst.save('GM', 'start', 'Тест', '', null, '[{"q":"x","options":["a","b","c","d","e","f","g"],"answer":0}]'), '22023 interns: bad quiz');
select tst.expect('тысячи вариантов — отказ сразу, до их разбора',
  tst.save('GM', 'start', 'Тест', '', null, jsonb_build_array(jsonb_build_object('q', 'x', 'options', (select jsonb_agg(repeat('я', 301)) from generate_series(1, 5000)), 'answer', 0))::text), '22023 interns: bad quiz');
select tst.expect('пустой вариант — отказ', tst.save('GM', 'start', 'Тест', '', null, '[{"q":"x","options":["a"," "],"answer":0}]'), '22023 interns: bad quiz');
select tst.expect('верный ответ не отмечен — отказ', tst.save('GM', 'start', 'Тест', '', null, '[{"q":"x","options":["a","b"]}]'), '22023 interns: bad quiz');
select tst.expect('верный ответ вне вариантов — отказ', tst.save('GM', 'start', 'Тест', '', null, '[{"q":"x","options":["a","b"],"answer":2}]'), '22023 interns: bad quiz');
select tst.expect('верный ответ −1 — отказ', tst.save('GM', 'start', 'Тест', '', null, '[{"q":"x","options":["a","b"],"answer":-1}]'), '22023 interns: bad quiz');
select tst.expect('верный ответ дробный — отказ', tst.save('GM', 'start', 'Тест', '', null, '[{"q":"x","options":["a","b"],"answer":0.5}]'), '22023 interns: bad quiz');
select tst.expect('верный ответ строкой — отказ', tst.save('GM', 'start', 'Тест', '', null, '[{"q":"x","options":["a","b"],"answer":"0"}]'), '22023 interns: bad quiz');
select tst.expect('огромное число ответом — отказ, а не сбой', tst.save('GM', 'start', 'Тест', '', null, '[{"q":"x","options":["a","b"],"answer":99999999999999}]'), '22023 interns: bad quiz');
select tst.expect('21 вопрос — отказ',
  tst.save('GM', 'start', 'Тест', '', null, (select jsonb_agg('{"q":"x","options":["a","b"],"answer":0}'::jsonb)::text from generate_series(1, 21))), '22023 interns: bad quiz');
select tst.expect('длинный вопрос — отказ',
  tst.save('GM', 'start', 'Тест', '', null, jsonb_build_array(jsonb_build_object('q', repeat('я', 501), 'options', '["a","b"]'::jsonb, 'answer', 0))::text), '22023 interns: too long');
select tst.expect('отказы ничего не записали', (select count(*)::text from public.intern_lessons where workspace_id = 'WG'), '2');
select tst.expect('правка несуществующего — «lesson not found»', tst.save('GM', 'start', 'x', '', null, '[]', 'нет-такого'), 'P0002 interns: lesson not found');

select tst.run('GM', $q$select intern_lesson_save('WG', null, 'base', 'Планы', '', '', null, true)$q$);
select tst.expect('пустое видео и тест null — урок без них',
  (select coalesce(video_url, '-') || '|' || quiz::text from public.intern_lessons where id = tst.gl('Планы')), '-|[]');
select tst.run('GM', $q$select intern_lesson_save('WG', null, 'econom', 'Черновик', '', null, '[]', false)$q$);
select tst.run('GO2', $q$select intern_lesson_save('WG2', null, 'start', 'Чужой урок', '', null, '[]', true)$q$);
select tst.expect('чужой урок по id не правится',
  tst.msg('GM', format($q$select intern_lesson_save('WG', %L, 'start', 'Захват', '', null, '[]', true)::text$q$, tst.gl('Чужой урок'))), 'P0002 interns: lesson not found');
select tst.expect('чужой урок по id не удаляется',
  tst.msg('GM', format($q$select intern_lesson_delete('WG', %L)::text$q$, tst.gl('Чужой урок'))), 'P0002 interns: lesson not found');

-- ---------------------------------------------------------------------
-- Стажёр до подтверждения входа.
-- ---------------------------------------------------------------------
select tst.expect('до подтверждения место есть', tst.seat('GX1', '{workspaceId}'), 'WG');
select tst.expect('до подтверждения уроков нет', tst.titles('GX1'), '-');
select tst.expect('до подтверждения урок не пройти',
  tst.msg('GX1', format($q$select intern_lesson_done('WG', %L, '[]')::text$q$, tst.gl('Знакомство'))), '42501 interns: not approved');
select tst.expect('героя можно выбрать сразу', tst.val('GX1', $q$select intern_hero_set('WG', 'robot:red')->>'hero'$q$), 'robot:red');
select tst.expect('герой виден стажёру', tst.seat('GX1', '{hero}'), 'robot:red');
select tst.expect('герой сменён', tst.val('GX1', $q$select intern_hero_set('WG', 'lamp:mint')->>'hero'$q$), 'lamp:mint');
select tst.expect('неизвестный герой — отказ', tst.msg('GX1', $q$select intern_hero_set('WG', 'dragon:red')::text$q$), '22023 interns: bad hero');
select tst.expect('неизвестный цвет — отказ', tst.msg('GX1', $q$select intern_hero_set('WG', 'robot:black')::text$q$), '22023 interns: bad hero');
select tst.expect('хвост после героя — отказ', tst.msg('GX1', $q$select intern_hero_set('WG', E'robot:red\n<b>')::text$q$), '22023 interns: bad hero');
select tst.expect('пустой герой — отказ', tst.msg('GX1', $q$select intern_hero_set('WG', null)::text$q$), '22023 interns: bad hero');
select tst.expect('герой в чужой компании — отказ', tst.msg('GX1', $q$select intern_hero_set('WG2', 'robot:red')::text$q$), '42501 interns: not intern');
select tst.expect('ответственный — не стажёр, героя нет', tst.msg('GM', $q$select intern_hero_set('WG', 'robot:red')::text$q$), '42501 interns: not intern');
select tst.expect('чужой герой не тронут', (select coalesce(hero, '-') from public.interns where id = tst.gi('Бек')), '-');

select tst.run('GM', $q$select intern_set_stage_note('WG', 'econom', 'Промпты эконома')$q$);
select tst.run('GM', $q$select intern_set_stage_note('WG', 'base', 'Промпты базы')$q$);
select tst.run('GM', $q$select intern_set_stage_note('WG', 'ultima', 'Промпты ультимы')$q$);
select tst.expect('до подтверждения промптов уровней нет', tst.notes('GX1'), '-');
select tst.run('GM', format($q$select intern_approve('WG', %L, 'Комета')$q$, tst.gi('Айка')));
select tst.expect('подтверждён, заданий нет — промптов нет', tst.notes('GX1'), '-');
select tst.run('GM', format($q$select intern_approve('WG', %L, 'Орбита')$q$, tst.gi('Бек')));

-- ---------------------------------------------------------------------
-- Что видит стажёр: только открытое и без верных ответов.
-- ---------------------------------------------------------------------
select tst.expect('после подтверждения открыт только «Старт»', tst.titles('GX1'), 'Знакомство');
select tst.expect('закрытый этап — «lesson closed»',
  tst.msg('GX1', format($q$select intern_lesson_done('WG', %L, '[0,1,0]')::text$q$, tst.gl('Промпт'))), '22023 interns: lesson closed');
select tst.run('GM', format($q$select intern_add_task('WG', %L, 'econom', 'Лиса', '')$q$, tst.gi('Айка')));
select tst.run('GM', format($q$select intern_add_task('WG', %L, 'base', 'Кот', '')$q$, tst.gi('Айка')));
select tst.expect('открыт Эконом — только его промпты, очередь Базу не открывает', tst.notes('GX1'), 'econom=Промпты эконома');
select tst.expect('ответственному — промпты всех уровней',
  tst.val('GM', $q$select string_agg(k, ',' order by k) from jsonb_object_keys(intern_staff_state('WG')->'stageNotes') k$q$), 'base,econom,ultima');
select tst.expect('выдали «Эконом» — урок открылся; скрытый и очередь — нет', tst.titles('GX1'), 'Знакомство,Промпт');
select tst.expect('у другого стажёра уровень закрыт', tst.titles('GX2'), 'Знакомство');
select tst.expect('этап из очереди закрыт',
  tst.msg('GX1', format($q$select intern_lesson_done('WG', %L, '[]')::text$q$, tst.gl('Планы'))), '22023 interns: lesson closed');
select tst.expect('скрытый урок по id — «lesson not found»',
  tst.msg('GX1', format($q$select intern_lesson_done('WG', %L, '[]')::text$q$, tst.gl('Черновик'))), 'P0002 interns: lesson not found');
select tst.expect('урок чужой компании по id — «lesson not found»',
  tst.msg('GX1', format($q$select intern_lesson_done('WG', %L, '[]')::text$q$, tst.gl('Чужой урок'))), 'P0002 interns: lesson not found');
select tst.expect('через чужую компанию — отказ',
  tst.msg('GX1', format($q$select intern_lesson_done('WG2', %L, '[]')::text$q$, tst.gl('Чужой урок'))), '42501 interns: not intern');
select tst.expect('стажёр другой компании видит только своё', tst.titles('GY1'), 'Чужой урок');
select tst.expect('стажёр другой компании не проходит чужой урок',
  tst.msg('GY1', format($q$select intern_lesson_done('WG', %L, '[]')::text$q$, tst.gl('Знакомство'))), '42501 interns: not intern');
select tst.expect('УТЕЧКА: в вопросе только текст и варианты',
  tst.val('GX1', $q$select string_agg(distinct k, ',' order by k) from jsonb_array_elements(intern_game_me()->'seats'->0->'lessons') l, jsonb_array_elements(l->'quiz') x, jsonb_object_keys(x) k$q$), 'options,q');
select tst.expect('УТЕЧКА: слов answer/why/пояснений нет во всём ответе',
  tst.val('GX1', $q$select (intern_game_me()::text ~ '"answer"|"why"|кто в кадре')::text$q$), 'false');
select tst.expect('варианты и порядок вопросов те же',
  tst.val('GX1', $q$select l->'quiz'->0->>'q' || '|' || jsonb_array_length(l->'quiz') || '|' || (l->'quiz'->1->'options'->>1) from jsonb_array_elements(intern_game_me()->'seats'->0->'lessons') l where l->>'title' = 'Промпт'$q$), 'С чего начать?|3|Одно');

-- ---------------------------------------------------------------------
-- Прохождение: проверка на сервере, 70 %, лучшая попытка.
-- ---------------------------------------------------------------------
select tst.expect('урок без теста — сразу пройден',
  tst.val('GX1', format($q$select intern_lesson_done('WG', %L, '[]')::text$q$, tst.gl('Знакомство'))), '{"why": [], "right": [], "total": 0, "passed": true, "correct": 0}');
select tst.expect('ответов меньше, чем вопросов — отказ',
  tst.msg('GX1', format($q$select intern_lesson_done('WG', %L, '[0,1]')::text$q$, tst.gl('Промпт'))), '22023 interns: bad answers');
select tst.expect('ответов больше — отказ',
  tst.msg('GX1', format($q$select intern_lesson_done('WG', %L, '[0,1,0,0]')::text$q$, tst.gl('Промпт'))), '22023 interns: bad answers');
select tst.expect('пропущенный ответ — отказ',
  tst.msg('GX1', format($q$select intern_lesson_done('WG', %L, '[0,null,0]')::text$q$, tst.gl('Промпт'))), '22023 interns: bad answers');
select tst.expect('ответ −1 — отказ',
  tst.msg('GX1', format($q$select intern_lesson_done('WG', %L, '[0,-1,0]')::text$q$, tst.gl('Промпт'))), '22023 interns: bad answers');
select tst.expect('номер вне вариантов — отказ',
  tst.msg('GX1', format($q$select intern_lesson_done('WG', %L, '[0,2,0]')::text$q$, tst.gl('Промпт'))), '22023 interns: bad answers');
select tst.expect('ответы не списком — отказ',
  tst.msg('GX1', format($q$select intern_lesson_done('WG', %L, '{"0":0}')::text$q$, tst.gl('Промпт'))), '22023 interns: bad answers');
select tst.expect('ответы null — отказ',
  tst.msg('GX1', format($q$select intern_lesson_done('WG', %L, null)::text$q$, tst.gl('Промпт'))), '22023 interns: bad answers');
select tst.expect('отказы попытку не засчитали', tst.done('Айка', 'Промпт'), '-');

select tst.expect('2 из 3 — не зачёт (нужно 3)', tst.answer('GX1', 'Промпт', '[0,1,1]'), 'false:2/3');
select tst.expect('попытка записана, урок не зачтён', tst.done('Айка', 'Промпт'), '2/3 x1 нет');
select tst.expect('незачтённый урок стажёру в done не приходит', coalesce(tst.seat('GX1', '{done,1,lessonId}'), 'нет'), 'нет');
select tst.expect('незачтённый урок и у ответственного не пройден',
  tst.val('GM', format($q$select jsonb_array_length(i->'done')::text from jsonb_array_elements(intern_game_staff('WG')->'interns') i where i->>'internId' = %L$q$, tst.gi('Айка'))), '1');
select tst.expect('после попытки приходят верные ответы и пояснения',
  tst.val('GX1', format($q$select (r->'right')::text || (r->'why')::text from intern_lesson_done('WG', %L, '[1,0,1]') r$q$, tst.gl('Промпт'))),
  '[0, 1, 0]["Сначала — кто в кадре.", "", ""]');
select tst.expect('худшая попытка лучшую не портит', tst.done('Айка', 'Промпт'), '2/3 x2 нет');
select tst.expect('3 из 3 — зачёт', tst.answer('GX1', 'Промпт', '[0,1,0]'), 'true:3/3');
select tst.expect('зачтён с третьей попытки', tst.done('Айка', 'Промпт'), '3/3 x3 да');
update public.intern_lesson_done set done_at = timestamptz '2026-12-01 10:00+00' where intern_id = tst.gi('Айка') and lesson_id = tst.gl('Промпт');
select tst.expect('повтор с ошибками — не зачёт', tst.answer('GX1', 'Промпт', '[1,0,1]'), 'false:0/3');
select tst.expect('но урок остаётся пройденным', tst.done('Айка', 'Промпт'), '3/3 x4 да');
select tst.expect('повтор верный', tst.answer('GX1', 'Промпт', '[0,1,0]'), 'true:3/3');
select tst.expect('первая дата не двигается',
  tst.val('GX1', format($q$select (d->>'doneAt') || ' x' || (d->>'attempts') from jsonb_array_elements(intern_game_me()->'seats'->0->'done') d where d->>'lessonId' = %L$q$, tst.gl('Промпт'))), '1796119200000 x5');

-- Порог 70 % на десяти вопросах: 7 — зачёт, 6 — нет.
select tst.run('GM', format($q$select intern_lesson_save('WG', null, 'start', 'Десять', '', null, %L::jsonb, true)$q$,
  (select jsonb_agg('{"q":"x","options":["a","b"],"answer":0}'::jsonb)::text from generate_series(1, 10))));
select tst.expect('6 из 10 — не зачёт', tst.answer('GX1', 'Десять', '[0,0,0,0,0,0,1,1,1,1]'), 'false:6/10');
select tst.expect('7 из 10 — зачёт', tst.answer('GX1', 'Десять', '[0,0,0,0,0,0,0,1,1,1]'), 'true:7/10');
select tst.expect('9 из 10 — лучше', tst.answer('GX1', 'Десять', '[0,0,0,0,0,0,0,0,0,1]'), 'true:9/10');
select tst.expect('8 из 10 лучшую не меняет', tst.answer('GX1', 'Десять', '[0,0,0,0,0,0,0,0,1,1]') || ' ' || tst.done('Айка', 'Десять'), 'true:8/10 9/10 x4 да');
-- Тест вырос: неудачный повтор с БОЛЬШИМ числом верных зачтённое не портит.
select tst.run('GM', format($q$select intern_lesson_save('WG', %L, 'start', 'Десять', '', null, %L::jsonb, true)$q$, tst.gl('Десять'),
  (select jsonb_agg('{"q":"x","options":["a","b"],"answer":0}'::jsonb)::text from generate_series(1, 20))));
select tst.expect('после роста теста 12 из 20 — не зачёт, прежний результат цел',
  tst.answer('GX1', 'Десять', '[0,0,0,0,0,0,0,0,0,0,0,0,1,1,1,1,1,1,1,1]') || ' ' || tst.done('Айка', 'Десять'), 'false:12/20 9/10 x5 да');
select tst.expect('чужие прохождения не видны', tst.seat('GX2', '{done}'), '[]');

-- ---------------------------------------------------------------------
-- Снятые сцены.
-- ---------------------------------------------------------------------
select tst.expect('сцены: повторы убраны, по порядку',
  tst.val('GX1', format($q$select (r->'scenes')::text || '/' || (r->>'total') from intern_shots_save('WG', %L, '[3,1,3,2,1]', 8) r$q$, tst.gt('Айка', 'Лиса'))), '[1, 2, 3]/8');
select tst.expect('сцены приходят по id задания', tst.seat('GX1', '{shots,' || tst.gt('Айка', 'Лиса') || ',scenes}'), '[1, 2, 3]');
select tst.expect('отметку можно снять — список заменяется',
  tst.val('GX1', format($q$select (intern_shots_save('WG', %L, '[1,2]', 8)->'scenes')::text$q$, tst.gt('Айка', 'Лиса'))), '[1, 2]');
select tst.expect('строка на задание одна', (select count(*)::text from public.intern_shots where task_id = tst.gt('Айка', 'Лиса')), '1');
select tst.expect('пустой список и ноль сцен — можно',
  tst.val('GX1', format($q$select (intern_shots_save('WG', %L, '[]', 0)->'scenes')::text$q$, tst.gt('Айка', 'Лиса'))), '[]');
select tst.expect('крайние номера 0 и 199 — можно',
  tst.val('GX1', format($q$select (intern_shots_save('WG', %L, '[199,0]', 200)->'scenes')::text$q$, tst.gt('Айка', 'Лиса'))), '[0, 199]');
select tst.expect('номер 200 — отказ', tst.msg('GX1', format($q$select intern_shots_save('WG', %L, '[200]', 200)::text$q$, tst.gt('Айка', 'Лиса'))), '22023 interns: bad shots');
select tst.expect('номер −1 — отказ', tst.msg('GX1', format($q$select intern_shots_save('WG', %L, '[-1]', 8)::text$q$, tst.gt('Айка', 'Лиса'))), '22023 interns: bad shots');
select tst.expect('номер строкой — отказ', tst.msg('GX1', format($q$select intern_shots_save('WG', %L, '["1"]', 8)::text$q$, tst.gt('Айка', 'Лиса'))), '22023 interns: bad shots');
select tst.expect('всего 201 — отказ', tst.msg('GX1', format($q$select intern_shots_save('WG', %L, '[1]', 201)::text$q$, tst.gt('Айка', 'Лиса'))), '22023 interns: bad shots');
select tst.expect('всего null — отказ', tst.msg('GX1', format($q$select intern_shots_save('WG', %L, '[1]', null)::text$q$, tst.gt('Айка', 'Лиса'))), '22023 interns: bad shots');
select tst.expect('огромный список — отказ',
  tst.msg('GX1', format($q$select intern_shots_save('WG', %L, (select jsonb_agg(1) from generate_series(1, 401)), 8)::text$q$, tst.gt('Айка', 'Лиса'))), '22023 interns: bad shots');
select tst.expect('не списком — отказ', tst.msg('GX1', format($q$select intern_shots_save('WG', %L, '{"a":1}', 8)::text$q$, tst.gt('Айка', 'Лиса'))), '22023 interns: bad shots');
select tst.expect('чужое задание — отказ', tst.msg('GX2', format($q$select intern_shots_save('WG', %L, '[1]', 8)::text$q$, tst.gt('Айка', 'Лиса'))), '42501 interns: not your task');
select tst.expect('задание из очереди — отказ', tst.msg('GX1', format($q$select intern_shots_save('WG', %L, '[1]', 8)::text$q$, tst.gt('Айка', 'Кот'))), '22023 interns: task not active');
select tst.expect('нет такого задания', tst.msg('GX1', $q$select intern_shots_save('WG', 'нет', '[1]', 8)::text$q$), 'P0002 interns: task not found');
select tst.run('GX1', format($q$select intern_shots_save('WG', %L, '[1,2,3]', 8)$q$, tst.gt('Айка', 'Лиса')));
select tst.run('GX1', format($q$select intern_submit('WG', %L, null, null)$q$, tst.gt('Айка', 'Лиса')));
select tst.expect('сдано — сцены больше не меняются', tst.msg('GX1', format($q$select intern_shots_save('WG', %L, '[1]', 8)::text$q$, tst.gt('Айка', 'Лиса'))), '22023 interns: task not active');
select tst.expect('сдано — уроки уровня всё ещё открыты', tst.titles('GX1'), 'Знакомство,Десять,Промпт');
select tst.run('GM', format($q$select intern_grade('WG', %L, 9, '')$q$, tst.gt('Айка', 'Лиса')));
select tst.expect('оценили — открылся следующий этап', tst.titles('GX1'), 'Знакомство,Десять,Промпт,Планы');
select tst.expect('ответственный видит сцены стажёра',
  tst.val('GM', format($q$select (i->'shots'->%L->'scenes')::text || ':' || (i->>'hero') from jsonb_array_elements(intern_game_staff('WG')->'interns') i where i->>'internId' = %L$q$, tst.gt('Айка', 'Лиса'), tst.gi('Айка'))), '[1, 2, 3]:lamp:mint');

-- ---------------------------------------------------------------------
-- Награды.
-- ---------------------------------------------------------------------
create or replace function tst.award(uid text, p_name text, p_icon text, p_title text, p_note text, p_xp text) returns text language sql as $$
  select tst.msg(uid, format($q$select intern_award_give('WG', %L, %L, %L, %L, %s)::text$q$, tst.gi(p_name), p_icon, p_title, p_note, p_xp))
$$;
select tst.expect('ответственный награждает', tst.award('GM', 'Айка', 'rocket', ' Вау-кадр ', 'Как в кино', '50'), 'ok');
select tst.expect('стажёр видит награду', tst.seat('GX1', '{awards,0,title}') || ':' || tst.seat('GX1', '{awards,0,icon}') || ':' || tst.seat('GX1', '{awards,0,xp}'), 'Вау-кадр:rocket:50');
select tst.expect('кто наградил, стажёру не видно',
  tst.val('GX1', $q$select string_agg(k, ',' order by k) from jsonb_object_keys(intern_game_me()->'seats'->0->'awards'->0) k$q$), 'at,icon,id,note,title,xp');
select tst.expect('другому стажёру чужая награда не видна', tst.seat('GX2', '{awards}'), '[]');
select tst.expect('стажёр себя не награждает', tst.award('GX1', 'Айка', 'star', 'x', '', '200'), '42501 interns: not staff');
select tst.expect('технарь не награждает', tst.award('GT', 'Айка', 'star', 'x', '', '5'), '42501 interns: not staff');
select tst.expect('опыт 201 — отказ', tst.award('GM', 'Айка', 'star', 'x', '', '201'), '22023 interns: bad xp');
select tst.expect('опыт −1 — отказ', tst.award('GM', 'Айка', 'star', 'x', '', '-1'), '22023 interns: bad xp');
select tst.expect('опыт null — отказ', tst.award('GM', 'Айка', 'star', 'x', '', 'null'), '22023 interns: bad xp');
select tst.expect('без названия — отказ', tst.award('GM', 'Айка', 'star', ' ', '', '5'), '22023 interns: title required');
select tst.expect('название 61 знак — отказ', tst.award('GM', 'Айка', 'star', repeat('я', 61), '', '5'), '22023 interns: too long');
select tst.expect('записка 301 знак — отказ', tst.award('GM', 'Айка', 'star', 'x', repeat('я', 301), '5'), '22023 interns: too long');
select tst.expect('неизвестный значок — отказ', tst.award('GM', 'Айка', 'bomb', 'x', '', '5'), '22023 interns: bad icon');
select tst.expect('не вошедшему награду не дать', tst.award('GM', 'Вита', 'star', 'x', '', '5'), '22023 interns: not approved');
select tst.expect('стажёру чужой компании — «intern not found»', tst.award('GM', 'Чужая', 'star', 'x', '', '5'), 'P0002 interns: intern not found');
insert into public.intern_awards (workspace_id, id, intern_id, icon, title, xp) select 'WG', 'lim' || g, tst.gi('Бек'), 'star', 'x', 1 from generate_series(1, 99) g;
select tst.expect('сотая награда — можно', tst.award('GM', 'Бек', 'star', 'x', '', '0'), 'ok');
select tst.expect('сто первая — «too many awards»', tst.award('GM', 'Бек', 'star', 'x', '', '0'), '22023 interns: too many awards');
select tst.expect('Owner другой компании награду не снимет',
  tst.msg('GO2', $q$select intern_award_delete('WG2', 'lim1')::text$q$), 'P0002 interns: award not found');
select tst.expect('стажёр награду не снимет', tst.msg('GX2', $q$select intern_award_delete('WG', 'lim1')::text$q$), '42501 interns: not staff');
select tst.expect('ответственный снимает награду', tst.msg('GM', $q$select intern_award_delete('WG', 'lim1')::text$q$), 'ok');
select tst.expect('снять ещё раз — отказ', tst.msg('GM', $q$select intern_award_delete('WG', 'lim1')::text$q$), 'P0002 interns: award not found');

-- ---------------------------------------------------------------------
-- Пачка уроков, порядок, перенос, удаление.
-- ---------------------------------------------------------------------
select tst.expect('пачка: два новых, повторы пропущены',
  tst.val('GM', $q$select intern_lessons_add('WG', '[
    {"stage":"start","title":" знакомство ","body":"дубль","videoUrl":null,"quiz":[],"published":true},
    {"stage":"premium","title":"Камера","body":"Наезд","videoUrl":"https://example.com/c","quiz":[{"q":"x","options":["a","b"],"answer":1}],"published":false},
    {"stage":"premium","title":"камера","body":"дубль внутри пачки","quiz":[]},
    {"stage":"ultima","title":"Знакомство","body":"другой этап","quiz":[]}]')->>'added'$q$), '2');
select tst.expect('прежний урок пачкой не переписан', (select body from public.intern_lessons where workspace_id = 'WG' and stage = 'start' and title = 'Знакомство'), 'Привет');
select tst.expect('скрытый остался скрытым, без пометки — открыт',
  (select string_agg(stage || ':' || published, ',' order by stage) from public.intern_lessons where workspace_id = 'WG' and stage in ('premium', 'ultima')), 'premium:false,ultima:true');
select tst.expect('та же пачка второй раз — ноль',
  tst.val('GM', $q$select intern_lessons_add('WG', '[{"stage":"premium","title":"Камера"},{"stage":"ultima","title":"Знакомство"}]')->>'added'$q$), '0');
select tst.expect('ошибка в одном — не добавлен ни один',
  tst.msg('GM', $q$select intern_lessons_add('WG', '[{"stage":"base","title":"Целый"},{"stage":"base","title":"Битый","quiz":[{"q":"x","options":["a"],"answer":0}]}]')::text$q$)
  || ' ' || (select count(*)::text from public.intern_lessons where title = 'Целый'), '22023 interns: bad quiz 0');
select tst.expect('пачка из 41 — отказ',
  tst.msg('GM', $q$select intern_lessons_add('WG', (select jsonb_agg(jsonb_build_object('stage', 'base', 'title', 'П' || g)) from generate_series(1, 41) g))::text$q$), '22023 interns: bad items');
select tst.expect('пачка не списком — отказ', tst.msg('GM', $q$select intern_lessons_add('WG', '{}')::text$q$), '22023 interns: bad items');
select tst.expect('стажёр пачку не добавит', tst.msg('GX1', $q$select intern_lessons_add('WG', '[]')::text$q$), '42501 interns: not staff');

select tst.run('GM', $q$select intern_lessons_add('WG', '[{"stage":"econom","title":"А"},{"stage":"econom","title":"Б"},{"stage":"econom","title":"В"}]')$q$);
create or replace function tst.order_of(p_stage text) returns text language sql as $$
  select string_agg(title, ',' order by sort) from public.intern_lessons where workspace_id = 'WG' and stage = p_stage
$$;
select tst.expect('новые встают в конец этапа', tst.order_of('econom'), 'Промпт,Черновик,А,Б,В');
create temp table was as select id, updated_at from public.intern_lessons where workspace_id = 'WG';
select tst.run('GM', format($q$select intern_lessons_order('WG', 'econom', array[%L, %L, %L, 'нет', %L, %L])$q$, tst.gl('В'), tst.gl('Промпт'), tst.gl('В'), tst.gl('Планы'), tst.gl('А')));
select tst.expect('порядок принят; забытые — следом; чужой этап не тронут', tst.order_of('econom') || '|' || tst.order_of('base'), 'В,Промпт,А,Черновик,Б|Планы');
select tst.expect('перестановка не «правка урока»',
  (select count(*)::text from public.intern_lessons l join was using (id) where l.updated_at <> was.updated_at), '0');
select tst.expect('порядок виден стажёру', tst.titles('GX1'), 'Знакомство,Десять,В,Промпт,А,Б,Планы');
select tst.expect('порядок с пустым списком — без сбоя', tst.msg('GM', $q$select intern_lessons_order('WG', 'econom', '{}')::text$q$), 'ok');
select tst.expect('стажёр порядок не меняет', tst.msg('GX1', $q$select intern_lessons_order('WG', 'econom', '{}')::text$q$), '42501 interns: not staff');
select tst.expect('порядок неизвестного этапа — отказ', tst.msg('GM', $q$select intern_lessons_order('WG', 'final', '{}')::text$q$), '22023 interns: bad stage');
select tst.run('GM', format($q$select intern_lesson_save('WG', %L, 'base', 'В', '', null, '[]', true)$q$, tst.gl('В')));
select tst.expect('перенос на другой этап — в его конец', tst.order_of('econom') || '|' || tst.order_of('base'), 'Промпт,А,Черновик,Б|Планы,В');
select tst.run('GM', format($q$select intern_lesson_save('WG', %L, 'econom', 'Промпт', 'Новый текст', null, '[]', false)$q$, tst.gl('Промпт')));
select tst.expect('правка места не меняет, прохождение живёт', tst.order_of('econom') || '|' || tst.done('Айка', 'Промпт'), 'Промпт,А,Черновик,Б|3/3 x5 да');
select tst.expect('скрыли урок — опыт за него остался',
  tst.val('GX1', format($q$select count(*)::text from jsonb_array_elements(intern_game_me()->'seats'->0->'done') d where d->>'lessonId' = %L$q$, tst.gl('Промпт'))), '1');
create temp table gone as select tst.gl('Промпт') as id;
select tst.run('GM', format($q$select intern_lesson_delete('WG', %L)$q$, (select id from gone)));
select tst.expect('удалили урок — прохождений нет', (select count(*)::text from public.intern_lesson_done where lesson_id = (select id from gone)), '0');
select tst.expect('удалить ещё раз — «lesson not found»', tst.msg('GM', format($q$select intern_lesson_delete('WG', %L)::text$q$, (select id from gone))), 'P0002 interns: lesson not found');
select tst.expect('стажёр урок не удаляет', tst.msg('GX1', format($q$select intern_lesson_delete('WG', %L)::text$q$, tst.gl('А'))), '42501 interns: not staff');
insert into public.intern_lessons (workspace_id, id, stage, title) select 'WG', 'lim' || g, 'ultima', 'Л' || g
  from generate_series(1, 200 - (select count(*)::int from public.intern_lessons where workspace_id = 'WG')) g;
select tst.expect('двести первый урок — «too many lessons»', tst.save('GM', 'start', 'Лишний', '', null, '[]'), '22023 interns: too many lessons');
select tst.expect('пачкой предел не обойти', tst.msg('GM', $q$select intern_lessons_add('WG', '[{"stage":"start","title":"Лишний"}]')::text$q$), '22023 interns: too many lessons');
select tst.expect('править при полном списке можно', tst.save('GM', 'econom', 'А', 'новый', null, '[]', tst.gl('А')), 'ok');
select tst.expect('в другой компании предел свой',
  tst.msg('GO2', $q$select intern_lesson_save('WG2', null, 'start', 'Ещё', '', null, '[]', true)::text$q$), 'ok');
delete from public.intern_lessons where id like 'lim%';

-- ---------------------------------------------------------------------
-- Приостановленная компания: читать можно, писать нельзя (как в кабинете).
-- ---------------------------------------------------------------------
update public.rows_workspaces set status = 'suspended' where workspace_id = 'WG';
select tst.expect('приостановлена: стажёр читает', tst.msg('GX1', 'select intern_game_me()::text'), 'ok');
select tst.expect('приостановлена: ответственный читает', tst.msg('GM', $q$select intern_game_staff('WG')::text$q$), 'ok');
select tst.expect('приостановлена: урок не пройти',
  tst.msg('GX1', format($q$select intern_lesson_done('WG', %L, '[]')::text$q$, tst.gl('Знакомство'))), '42501 interns: suspended');
select tst.expect('приостановлена: герой не меняется', tst.msg('GX1', $q$select intern_hero_set('WG', 'mic:blue')::text$q$), '42501 interns: suspended');
select tst.expect('приостановлена: сцены не пишутся', tst.msg('GX1', format($q$select intern_shots_save('WG', %L, '[1]', 8)::text$q$, tst.gt('Айка', 'Кот'))), '42501 interns: suspended');
select tst.expect('приостановлена: урок не сохранить', tst.save('GM', 'start', 'x', '', null, '[]'), '42501 interns: suspended');
select tst.expect('приостановлена: награды нет', tst.award('GM', 'Айка', 'star', 'x', '', '5'), '42501 interns: suspended');
update public.rows_workspaces set status = 'active' where workspace_id = 'WG';

-- ---------------------------------------------------------------------
-- Архив, новый код, приём в команду, удаление.
-- ---------------------------------------------------------------------
select tst.run('GM', format($q$select intern_manage('WG', %L, 'archive')$q$, tst.gi('Бек')));
select tst.expect('архив — места нет', tst.val('GX2', 'select intern_game_me()::text'), '{"seats": []}');
select tst.expect('архив: урок не пройти',
  tst.msg('GX2', format($q$select intern_lesson_done('WG', %L, '[]')::text$q$, tst.gl('Знакомство'))), '42501 interns: intern archived');
select tst.expect('архив: герой не меняется', tst.msg('GX2', $q$select intern_hero_set('WG', 'mic:blue')::text$q$), '42501 interns: intern archived');
select tst.expect('архив: наградить нельзя', tst.award('GM', 'Бек', 'star', 'x', '', '5'), '22023 interns: intern archived');
select tst.expect('ответственный прогресс архивного видит',
  tst.val('GM', format($q$select jsonb_array_length(i->'awards')::text from jsonb_array_elements(intern_game_staff('WG')->'interns') i where i->>'internId' = %L$q$, tst.gi('Бек'))), '99');

select tst.run('GX1', format($q$select intern_shots_save('WG', %L, '[4]', 12)$q$, tst.gt('Айка', 'Кот')));
select tst.expect('отметка сделана', (select count(*)::text from public.intern_shots where task_id = tst.gt('Айка', 'Кот')), '1');
create temp table task as select tst.gt('Айка', 'Кот') as id;
select tst.run('GM', format($q$select intern_task_delete('WG', %L)$q$, (select id from task)));
select tst.expect('удалили задание — сцены ушли с ним', (select count(*)::text from public.intern_shots where task_id = (select id from task)), '0');
select tst.expect('этап без заданий снова закрыт', tst.titles('GX1'), 'Знакомство,Десять,А,Б');

-- Новый код: прогресс остаётся, но до подтверждения не виден (как задания).
select tst.run('GM', format($q$select intern_manage('WG', %L, 'reset')$q$, tst.gi('Айка')));
select tst.expect('код сменили — прежний аккаунт отвязан', tst.val('GX1', 'select intern_game_me()::text'), '{"seats": []}');
select tst.run('GX1', format($q$select intern_join(%L)$q$, (select code from public.interns where id = tst.gi('Айка'))));
select tst.expect('до нового подтверждения прогресса не видно', tst.seat('GX1', '{done}') || tst.seat('GX1', '{awards}') || tst.titles('GX1'), '[][]-');
select tst.run('GM', format($q$select intern_approve('WG', %L, 'Комета')$q$, tst.gi('Айка')));
select tst.expect('подтвердили — прогресс на месте', tst.seat('GX1', '{awards,0,title}'), 'Вау-кадр');

update public.rows_workspaces set live = true where workspace_id = 'WG';
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WG', 'meta', '', 'imported_page', '{}'), ('WG', 'meta', '', 'imported_member', '{}'), ('WG', 'workspace', '', 'WG', '{"techNickOptions":[]}')
on conflict do nothing;
create temp table before_promote as select tst.seat('GX1', '{done}') as done, tst.seat('GX1', '{shots}') as shots;
select tst.expect('взяли в команду', tst.msg('GM', format($q$select intern_promote('WG', %L)::text$q$, tst.gi('Айка'))), 'ok');
select tst.expect('премьера: герой и награды есть', tst.seat('GX1', '{hero}') || ':' || tst.seat('GX1', '{awards,0,title}'), 'lamp:mint:Вау-кадр');
select tst.expect('премьера: уроков нет, прогресс прежний',
  tst.titles('GX1') || (select (tst.seat('GX1', '{done}') = done and done <> '[]' and tst.seat('GX1', '{shots}') = shots and shots <> '{}')::text from before_promote), '-true');
-- Оценили и сразу взяли: последнюю оценку стажёр увидит уже только здесь.
select tst.expect('премьера: оценки на месте', tst.val('GX1', $q$select string_agg(concat_ws(':', t ->> 'stage', t ->> 'status', t ->> 'score', t ->> 'returns', (t ->> 'gradedAt')::numeric > 0), ',') from jsonb_array_elements(intern_me()->'interns'->0->'tasks') t$q$), 'econom:graded:9:0:t');
select tst.expect('премьера: сценариев и чужих имён в оценках нет',
  tst.val('GX1', $q$select string_agg(concat_ws(':', t ->> 'scenario', t ->> 'instructions', t ? 'gradedBy', t ? 'issuedBy'), ',') from jsonb_array_elements(intern_me()->'interns'->0->'tasks') t$q$), ':f:f');
select tst.expect('премьера: промптов уровней нет', tst.notes('GX1'), '-');
select tst.expect('премьера: урок уже не пройти',
  tst.msg('GX1', format($q$select intern_lesson_done('WG', %L, '[]')::text$q$, tst.gl('Знакомство'))), '42501 interns: intern archived');
select tst.expect('новый технарь отдел не ведёт', tst.msg('GX1', $q$select intern_game_staff('WG')::text$q$), '42501 interns: not staff');

create temp table ghost as select tst.gi('Айка') as id;
select tst.run('GM', format($q$select intern_delete('WG', %L)$q$, (select id from ghost)));
select tst.expect('удалили стажёра — всё его ушло',
  (select (select count(*) from public.intern_lesson_done where intern_id = g.id) || ':' || (select count(*) from public.intern_awards where intern_id = g.id)
     || ':' || (select count(*) from public.intern_shots s where not exists (select 1 from public.intern_tasks t where t.workspace_id = s.workspace_id and t.id = s.task_id)) from ghost g), '0:0:0');

-- ---------------------------------------------------------------------
-- Повторный накат — вместе с прежними файлами стажёров, как на деплое.
-- ---------------------------------------------------------------------
select tst.run('GO2', format($q$select intern_award_give('WG2', %L, 'crown', 'Держится', '', 10)$q$, tst.gi('Чужая')));
select tst.run('GY1', format($q$select intern_lesson_done('WG2', %L, '[]')$q$, tst.gl('Чужой урок')));
select tst.run('GY1', $q$select intern_hero_set('WG2', 'clapper:violet')$q$);
\ir ../migrations/20261055_interns.sql
\ir ../migrations/20261056_interns_nick_promote.sql
\ir ../migrations/20261057_interns_full_control.sql
\ir ../migrations/20261063_intern_promote_people.sql
\ir ../migrations/20261065_auto_desks.sql
\ir ../migrations/20261066_interns_queue.sql
\ir ../migrations/20261072_intern_game.sql
\ir ../migrations/20261072_intern_game.sql
select tst.expect('после двойного наката данные целы',
  tst.seat('GY1', '{hero}') || ':' || tst.seat('GY1', '{awards,0,title}') || ':' || jsonb_array_length(tst.seat('GY1', '{done}')::jsonb), 'clapper:violet:Держится:1');
select tst.expect('после наката служебное по-прежнему закрыто',
  tst.val('GO2', $q$select intern_game_json('WG2', 'x')::text$q$), 'error:42501');
select tst.expect('кабинет: очередь на месте, промпты под замком',
  (select (prosrc like '%queued%' and prosrc like '%intern_stage_open%')::text from pg_proc where proname = 'intern_me'), 'true');
delete from public.rows_workspaces where workspace_id = 'WG2';
select tst.expect('компания удалена — уроки ушли с ней', (select count(*)::text from public.intern_lessons where workspace_id = 'WG2'), '0');

-- ---------------------------------------------------------------------
select case when ok then '  OK  ' else 'FAIL  ' end || label || case when ok then '' else '  → ' || coalesce(got, 'null') end
from tst.results order by n;
select format('ПРОВЕРОК: %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
