-- =====================================================================
-- Nova CRM — «Пульт ответственного за стажёров» (25.12.2026, продолжение
-- 20261066 / 20261072).
--
-- Просьба: «продумай удобный стол и экран и интерфейс ответственного, чтобы
-- управлять и взаимодействовать и чтобы он мог менять и редактировать задание».
--
-- Что добавляет:
--   • intern_messages — переписка ответственного со стажёром: общая лента на
--     стажёра, сообщение может быть о задании и сцене. «Прочитано» одно на
--     всех, кто ведёт отдел;
--   • intern_tasks_order — порядок очереди целиком (раньше только «первым»);
--   • intern_task_save — правка выданного задания, при которой отметки
--     «снято» остаются у своих сцен, а чужая правка не затирается молча;
--   • intern_shots.rev — номер раскладки сцен: кабинет, открытый до правки,
--     не запишет отметки старой раскладки поверх перенесённых.
--
-- Функции игры, изменённые здесь: intern_game_json (полная копия + rev) и
-- intern_shots_save (новый аргумент p_rev). Дальше правьте их здесь или
-- новее: накат 20261072 после этого файла вернул бы старые — деплой поэтому
-- накатывает вместе с изменённым файлом все следующие.
--
-- Таблица без политик и с revoke all: наружу только функции, как и весь отдел.
-- nova_schema_version не поднимаем: без этих функций пульт прячет переписку, а
-- правку сохраняет по-старому. Скрипт повторяемый.
-- =====================================================================

create table if not exists public.intern_messages (
  workspace_id text not null,
  id text not null,
  intern_id text not null,
  author text not null check (author in ('staff', 'intern')),
  author_uid text,
  body text not null check (length(body) between 1 and 2000),
  -- Не внешний ключ: задание могут удалить, а разговор о нём остаётся.
  task_id text,
  scene integer check (scene between 1 and 200),
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  primary key (workspace_id, id),
  foreign key (workspace_id, intern_id) references public.interns (workspace_id, id) on delete cascade
);
create index if not exists intern_messages_by_intern on public.intern_messages (workspace_id, intern_id, created_at, id);
create index if not exists intern_messages_unread on public.intern_messages (workspace_id, intern_id, author) where read_at is null;

alter table public.intern_messages enable row level security;
-- Ни одной политики: всё отдают и пишут функции ниже.
revoke all on public.intern_messages from public, anon, authenticated;

alter table public.intern_shots add column if not exists rev integer not null default 0;

-- ---------------------------------------------------------------------
-- Помощники (наружу не выдаются).
-- ---------------------------------------------------------------------

-- Ссылка на задание проверяется при чтении: удалённое не находится, а стажёру
-- не показываем и то, чего он не видит, — очередь и отменённое. Номер сцены без
-- задания ничего не значит. Кто именно писал — только своим.
create or replace function public.intern_message_json(m public.intern_messages, p_staff boolean) returns jsonb
language sql stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', m.id,
    'from', m.author,
    'text', m.body,
    'taskId', t.id,
    'scene', case when t.id is not null then m.scene end,
    'at', public.intern_ms(m.created_at),
    'readAt', public.intern_ms(m.read_at)
  ) || case when p_staff then jsonb_build_object('authorUid', m.author_uid) else '{}'::jsonb end
  from (select 1) one
  left join public.intern_tasks t
    on t.workspace_id = m.workspace_id and t.id = m.task_id and t.intern_id = m.intern_id
    and (p_staff or t.status not in ('queued', 'cancelled'))
$$;
revoke all on function public.intern_message_json(public.intern_messages, boolean) from public, anon, authenticated;

-- Последние 200 сообщений, старые сверху.
create or replace function public.intern_talk_json(ws text, p_intern text, p_staff boolean) returns jsonb
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(public.intern_message_json(m, p_staff) order by m.created_at, m.id), '[]'::jsonb)
  from public.intern_messages m
  where m.workspace_id = ws and m.id in (
    select x.id from public.intern_messages x
    where x.workspace_id = ws and x.intern_id = p_intern
    order by x.created_at desc, x.id desc limit 200
  )
$$;
revoke all on function public.intern_talk_json(text, text, boolean) from public, anon, authenticated;

-- Записать сообщение: общая часть обеих сторон. Право проверяет вызывающая
-- функция, она же держит замок на стажёра — по нему верны оба предела.
create or replace function public.intern_message_put(
  i public.interns, p_author text, p_text text, p_task text, p_scene integer
) returns public.intern_messages
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_text text := btrim(coalesce(p_text, ''), E' \t\r\n');
  v_task text := nullif(btrim(coalesce(p_task, '')), '');
  m public.intern_messages;
begin
  if v_text = '' then
    raise exception 'interns: text required' using errcode = '22023';
  end if;
  if length(v_text) > 2000 then
    raise exception 'interns: too long' using errcode = '22023';
  end if;
  if p_scene is not null and p_scene not between 1 and 200 then
    raise exception 'interns: bad scene' using errcode = '22023';
  end if;
  -- Чужое, задание очереди и несуществующее для стажёра неотличимы.
  if v_task is not null and not exists (
    select 1 from public.intern_tasks t
    where t.workspace_id = i.workspace_id and t.id = v_task and t.intern_id = i.id
      and (p_author = 'staff' or t.status not in ('queued', 'cancelled'))
  ) then
    raise exception 'interns: task not found' using errcode = 'P0002';
  end if;
  if p_author = 'intern' and (
    select count(*) from public.intern_messages x
    where x.workspace_id = i.workspace_id and x.intern_id = i.id and x.author = 'intern'
      and x.created_at > clock_timestamp() - interval '1 hour'
  ) >= 30 then
    raise exception 'interns: too many messages' using errcode = '22023';
  end if;
  insert into public.intern_messages (workspace_id, id, intern_id, author, author_uid, body, task_id, scene, created_at)
  values (i.workspace_id, public.intern_new_id(), i.id, p_author, public.rows_uid(), v_text, v_task,
    case when v_task is not null then p_scene end, clock_timestamp())
  returning * into m;
  delete from public.intern_messages x
  where x.workspace_id = i.workspace_id and x.intern_id = i.id and (x.created_at, x.id) <= (
    select y.created_at, y.id from public.intern_messages y
    where y.workspace_id = i.workspace_id and y.intern_id = i.id
    order by y.created_at desc, y.id desc offset 500 limit 1
  );
  return m;
end;
$$;
revoke all on function public.intern_message_put(public.interns, text, text, text, integer) from public, anon, authenticated;

-- Отметить прочитанными сообщения одной стороны. Нечего отмечать — без замка:
-- открытая переписка зовёт это снова и снова.
create or replace function public.intern_talk_mark(ws text, p_intern text, p_author text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  n integer := 0;
begin
  if exists (
    select 1 from public.intern_messages m
    where m.workspace_id = ws and m.intern_id = p_intern and m.author = p_author and m.read_at is null
  ) then
    -- Тот же замок, что у отправки: две вкладки и удаление старых не встретятся крест-накрест.
    perform 1 from public.interns x where x.workspace_id = ws and x.id = p_intern for update;
    update public.intern_messages m set read_at = clock_timestamp()
    where m.workspace_id = ws and m.intern_id = p_intern and m.author = p_author and m.read_at is null;
    get diagnostics n = row_count;
  end if;
  return jsonb_build_object('read', n);
end;
$$;
revoke all on function public.intern_talk_mark(text, text, text) from public, anon, authenticated;

-- =====================================================================
-- Переписка: сторона ответственного (и Owner).
-- =====================================================================

-- Что нового у каждого стажёра — для списка слева.
create or replace function public.intern_desk_state(p_workspace text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  -- Читать можно и в приостановленной компании — как intern_staff_state.
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  return jsonb_build_object('talks', coalesce((
    select jsonb_agg(jsonb_build_object(
      'internId', i.id,
      'unread', (
        select count(*) from public.intern_messages m
        where m.workspace_id = i.workspace_id and m.intern_id = i.id and m.author = 'intern' and m.read_at is null
      ),
      'lastAt', public.intern_ms(l.created_at),
      -- Одной строкой: в списке переносы не нужны.
      'lastText', coalesce(left(regexp_replace(l.body, '\s+', ' ', 'g'), 160), ''),
      'lastFrom', l.author
    ) order by i.created_at, i.id)
    from public.interns i
    left join lateral (
      select m.created_at, m.body, m.author from public.intern_messages m
      where m.workspace_id = i.workspace_id and m.intern_id = i.id
      order by m.created_at desc, m.id desc limit 1
    ) l on true
    where i.workspace_id = p_workspace and not i.archived
  ), '[]'::jsonb));
end;
$$;
revoke all on function public.intern_desk_state(text) from public, anon, authenticated;
grant execute on function public.intern_desk_state(text) to anon, authenticated;

-- Переписка с одним стажёром; прочитать можно и у ушедшего в архив.
create or replace function public.intern_talk(p_workspace text, p_intern text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  if not exists (select 1 from public.interns x where x.workspace_id = p_workspace and x.id = p_intern) then
    raise exception 'interns: intern not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('messages', public.intern_talk_json(p_workspace, p_intern, true));
end;
$$;
revoke all on function public.intern_talk(text, text) from public, anon, authenticated;
grant execute on function public.intern_talk(text, text) to anon, authenticated;

create or replace function public.intern_message_send(
  p_workspace text, p_intern text, p_text text, p_task text, p_scene integer
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  i public.interns;
begin
  perform public.intern_assert_staff(p_workspace);
  select * into i from public.interns x where x.workspace_id = p_workspace and x.id = p_intern for update;
  if not found then
    raise exception 'interns: intern not found' using errcode = 'P0002';
  end if;
  -- Взятый в команду — тоже в архиве.
  if i.archived then
    raise exception 'interns: intern archived' using errcode = '22023';
  end if;
  -- Кабинет до подтверждения закрыт: сообщение никто бы не увидел.
  if i.uid is null or i.approved_at is null then
    raise exception 'interns: not approved' using errcode = '22023';
  end if;
  return public.intern_message_json(public.intern_message_put(i, 'staff', p_text, p_task, p_scene), true);
end;
$$;
revoke all on function public.intern_message_send(text, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.intern_message_send(text, text, text, text, integer) to anon, authenticated;

create or replace function public.intern_talk_read(p_workspace text, p_intern text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  perform public.intern_assert_staff(p_workspace);
  if not exists (select 1 from public.interns x where x.workspace_id = p_workspace and x.id = p_intern) then
    raise exception 'interns: intern not found' using errcode = 'P0002';
  end if;
  return public.intern_talk_mark(p_workspace, p_intern, 'intern');
end;
$$;
revoke all on function public.intern_talk_read(text, text) from public, anon, authenticated;
grant execute on function public.intern_talk_read(text, text) to anon, authenticated;

-- =====================================================================
-- Переписка: сторона стажёра.
-- =====================================================================

create or replace function public.intern_talk_me() returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
begin
  if me is null then
    raise exception 'interns: sign in first' using errcode = '42501';
  end if;
  return jsonb_build_object('seats', coalesce((
    select jsonb_agg(jsonb_build_object(
      'workspaceId', i.workspace_id,
      'internId', i.id,
      'unread', (
        select count(*) from public.intern_messages m
        where m.workspace_id = i.workspace_id and m.intern_id = i.id and m.author = 'staff' and m.read_at is null
      ),
      'messages', public.intern_talk_json(i.workspace_id, i.id, false)
    ) order by i.joined_at desc nulls last, i.id)
    from public.interns i
    where i.uid = me and not i.archived and i.approved_at is not null
  ), '[]'::jsonb));
end;
$$;
revoke all on function public.intern_talk_me() from public, anon, authenticated;
grant execute on function public.intern_talk_me() to anon, authenticated;

-- Вопрос ответственному. Уведомление — только первое из непрочитанных: пять
-- сообщений подряд не должны звонить пять раз.
create or replace function public.intern_ask(p_workspace text, p_text text, p_task text, p_scene integer) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  i public.interns := public.intern_seat(p_workspace, true);
  m public.intern_messages;
  v_quiet boolean;
begin
  perform 1 from public.interns x where x.workspace_id = p_workspace and x.id = i.id for update;
  -- Пока ждали замка, стажёра могли убрать в архив или удалить — спрашиваем место ещё раз.
  i := public.intern_seat(p_workspace, true);
  v_quiet := exists (
    select 1 from public.intern_messages x
    where x.workspace_id = p_workspace and x.intern_id = i.id and x.author = 'intern' and x.read_at is null
  );
  m := public.intern_message_put(i, 'intern', p_text, p_task, p_scene);
  if not v_quiet then
    perform public.intern_notify(p_workspace, public.intern_reviewer(p_workspace), i.uid, coalesce(i.nick, i.name),
      'intern-ask-' || m.id,
      'Вопрос от стажёра',
      -- Без номера сцены: m.scene — место по порядку, а в заголовке он бывает другим.
      coalesce(i.nick, i.name) || ': ' || left(regexp_replace(m.body, '\s+', ' ', 'g'), 300),
      '/interns?i=' || i.id);
  end if;
  return public.intern_message_json(m, false);
end;
$$;
revoke all on function public.intern_ask(text, text, text, integer) from public, anon, authenticated;
grant execute on function public.intern_ask(text, text, text, integer) to anon, authenticated;

create or replace function public.intern_talk_me_read(p_workspace text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  i public.interns := public.intern_seat(p_workspace, true);
begin
  return public.intern_talk_mark(p_workspace, i.id, 'staff');
end;
$$;
revoke all on function public.intern_talk_me_read(text) from public, anon, authenticated;
grant execute on function public.intern_talk_me_read(text) to anon, authenticated;

-- =====================================================================
-- Задания.
-- =====================================================================

-- Порядок очереди: id сверху вниз, ровно те, что в ней сейчас. Список с экрана,
-- где очередь уже другая, не принимаем — переставили бы не то.
create or replace function public.intern_tasks_order(p_workspace text, p_intern text, p_ids jsonb) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_ids text[];
  v_queue text[];
  v_top timestamptz;
begin
  perform public.intern_assert_staff(p_workspace);
  if p_ids is null or jsonb_typeof(p_ids) <> 'array' then
    raise exception 'interns: bad order' using errcode = '22023';
  end if;
  -- Замок на стажёра — как у выдачи: пока переставляем, очередь не сдвинется.
  perform 1 from public.interns x where x.workspace_id = p_workspace and x.id = p_intern for update;
  if not found then
    raise exception 'interns: intern not found' using errcode = 'P0002';
  end if;
  -- Удаление и «первым» замка на стажёра не берут — от них закрываем сами строки.
  select coalesce(array_agg(q.id order by q.id), '{}'), max(q.issued_at) into v_queue, v_top
  from (
    select x.id, x.issued_at from public.intern_tasks x
    where x.workspace_id = p_workspace and x.intern_id = p_intern and x.status = 'queued'
    order by x.id for update
  ) q;
  select coalesce(array_agg(e.v #>> '{}' order by e.v #>> '{}'), '{}') into v_ids from jsonb_array_elements(p_ids) e(v);
  if v_ids is distinct from v_queue then
    raise exception 'interns: bad order' using errcode = '22023';
  end if;
  -- Порядок очереди — issued_at (как в intern_task_first). Последнему — прежнее
  -- самое позднее время, остальным на миллисекунду раньше: в будущее не уходит,
  -- и новое задание встаёт в конец. Меньше миллисекунды клиент не различит.
  v_top := least(v_top, clock_timestamp());
  update public.intern_tasks t set issued_at = v_top - (cardinality(v_ids) - w.n) * interval '1 millisecond'
  from jsonb_array_elements_text(p_ids) with ordinality w(id, n)
  where t.workspace_id = p_workspace and t.id = w.id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.intern_tasks_order(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.intern_tasks_order(text, text, jsonb) to anon, authenticated;

-- Правка выданного задания из редактора. Сами правила правки — прежняя
-- intern_task_edit; здесь — две вещи вокруг неё:
--   p_base, p_base_stage, p_base_hint — сценарий, уровень и подсказка, с которых
--     начинали: задание тем временем изменили — отказ 'task changed' (в detail —
--     само задание, как оно сейчас), спрашивает форма. null — не сверять;
--   p_map — на месте i прежний номер сцены, он же с минусом (переснять) или null
--     (новая): за своими сценами переезжают отметки «снято» и вопросы в переписке.
--     null — ни того, ни другого не трогать.
drop function if exists public.intern_task_save(text, text, text, text, text, text, jsonb);
create or replace function public.intern_task_save(
  p_workspace text, p_task text, p_stage text, p_scenario text, p_instructions text, p_base text, p_map jsonb,
  p_base_stage text default null, p_base_hint text default null
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_ws constant text := E' \t\n';
  t public.intern_tasks;
  s public.intern_shots;
  v_task jsonb;
  v_total integer;
  v_scenes integer[];
  v_moved boolean;
begin
  perform public.intern_assert_staff(p_workspace);
  if jsonb_typeof(p_map) not in ('array', 'null') then
    raise exception 'interns: bad map' using errcode = '22023';
  end if;
  select * into t from public.intern_tasks x where x.workspace_id = p_workspace and x.id = p_task for update;
  if not found then
    raise exception 'interns: task not found' using errcode = 'P0002';
  end if;
  -- Без \r: поле ввода в браузере само меняет переносы Windows на обычные, это
  -- не чужая правка. Отменённое пропускаем — о нём точнее скажет intern_task_edit.
  if t.status <> 'cancelled' and (
    btrim(replace(p_base, E'\r', ''), v_ws) <> btrim(replace(t.scenario, E'\r', ''), v_ws)
    or p_base_stage <> t.stage
    or btrim(replace(p_base_hint, E'\r', ''), v_ws) <> btrim(replace(t.instructions, E'\r', ''), v_ws)
  ) then
    raise exception 'interns: task changed' using errcode = '22023', detail = public.intern_task_json(t)::text;
  end if;
  v_task := public.intern_task_edit(p_workspace, p_task, p_stage, p_scenario, p_instructions);
  if jsonb_typeof(p_map) = 'array' then
    -- Пределы — как у intern_shots_save: сцен до 200, номер до 199.
    v_total := least(jsonb_array_length(p_map), 200);
    v_moved := exists (
      select 1 from jsonb_array_elements(p_map) with ordinality e(v, n) where e.v <> to_jsonb(e.n)
    );
    select * into s from public.intern_shots x where x.workspace_id = p_workspace and x.task_id = p_task for update;
    if found then
      if v_moved or v_total <> s.total then
        -- Прежняя сцена занимает первое своё место: копия сцены ещё не снята.
        select coalesce(array_agg(f.n order by f.n), '{}') into v_scenes
        from (
          select e.v::text as was, min(e.n)::integer as n
          from jsonb_array_elements(p_map) with ordinality e(v, n)
          group by e.v::text
        ) f
        where f.n <= 199 and case when f.was ~ '^[1-9][0-9]{0,2}$' then f.was::integer = any (s.scenes) else false end;
        -- at не трогаем: это когда отмечал стажёр.
        update public.intern_shots set scenes = v_scenes, total = v_total, rev = rev + 1
        where workspace_id = p_workspace and task_id = p_task;
      end if;
    elsif v_moved and t.status in ('active', 'submitted') then
      -- Отметок ещё нет, но кабинет может быть открыт со старым порядком: первая же
      -- отметка легла бы на чужую сцену. Время — выдачи: стажёр ничего не отмечал.
      insert into public.intern_shots (workspace_id, task_id, scenes, total, at, rev)
      values (p_workspace, p_task, '{}', v_total, t.issued_at, 1);
    end if;
    -- «Сцена 3» в переписке — место по порядку: без переезда вопрос открывал бы
    -- чужую сцену. Сцену убрали — остаётся вопрос о задании.
    if exists (
      select 1 from public.intern_messages m
      where m.workspace_id = p_workspace and m.intern_id = t.intern_id and m.task_id = p_task and m.scene is not null
    ) then
      -- Замок — как у «прочитано» и отправки.
      perform 1 from public.interns x where x.workspace_id = p_workspace and x.id = t.intern_id for update;
      update public.intern_messages m set scene = (
        select min(e.n)::integer from jsonb_array_elements(p_map) with ordinality e(v, n)
        where e.n <= 200 and e.v in (to_jsonb(m.scene), to_jsonb(-m.scene))
      )
      where m.workspace_id = p_workspace and m.intern_id = t.intern_id and m.task_id = p_task and m.scene is not null;
    end if;
  end if;
  return v_task;
end;
$$;
revoke all on function public.intern_task_save(text, text, text, text, text, text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.intern_task_save(text, text, text, text, text, text, jsonb, text, text) to anon, authenticated;

-- =====================================================================
-- Игра: номер раскладки сцен.
-- =====================================================================

-- Полная копия из 20261072 + rev у снятых сцен.
create or replace function public.intern_game_json(ws text, p_intern text) returns jsonb
language sql stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'done', coalesce((
      select jsonb_agg(jsonb_build_object(
        'lessonId', d.lesson_id, 'doneAt', public.intern_ms(d.done_at),
        'correct', d.correct, 'total', d.total, 'attempts', d.attempts
      ) order by d.done_at, d.lesson_id)
      from public.intern_lesson_done d
      where d.workspace_id = ws and d.intern_id = p_intern and d.done_at is not null
    ), '[]'::jsonb),
    'awards', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'icon', a.icon, 'title', a.title, 'note', a.note, 'xp', a.xp, 'at', public.intern_ms(a.at)
      ) order by a.at, a.id)
      from public.intern_awards a
      where a.workspace_id = ws and a.intern_id = p_intern
    ), '[]'::jsonb),
    'shots', coalesce((
      select jsonb_object_agg(s.task_id, jsonb_build_object(
        'scenes', to_jsonb(s.scenes), 'total', s.total, 'at', public.intern_ms(s.at), 'rev', s.rev))
      from public.intern_shots s
      join public.intern_tasks t on t.workspace_id = s.workspace_id and t.id = s.task_id
      where t.workspace_id = ws and t.intern_id = p_intern and t.status not in ('queued', 'cancelled')
    ), '{}'::jsonb)
  )
$$;
revoke all on function public.intern_game_json(text, text) from public, anon, authenticated;

-- Копия из 20261072 + p_rev. Прежнюю подпись убираем: с двумя вызов из четырёх
-- аргументов стал бы неоднозначным. Кабинет зовёт без p_rev, пока отметок в базе
-- не видел, — это раскладка 0.
drop function if exists public.intern_shots_save(text, text, jsonb, integer);
create or replace function public.intern_shots_save(
  p_workspace text, p_task text, p_scenes jsonb, p_total integer, p_rev integer default null
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  i public.interns := public.intern_seat(p_workspace, true);
  t public.intern_tasks;
  s public.intern_shots;
  v_scenes integer[];
begin
  if p_total is null or p_total not between 0 and 200
     or p_scenes is null or jsonb_typeof(p_scenes) <> 'array' then
    raise exception 'interns: bad shots' using errcode = '22023';
  end if;
  if jsonb_array_length(p_scenes) > 400 then
    raise exception 'interns: bad shots' using errcode = '22023';
  end if;
  -- case, а не and/or: к числу приводим только то, что уже похоже на номер.
  if exists (
    select 1 from jsonb_array_elements(p_scenes) e(v)
    where case when e.v::text ~ '^[0-9]{1,3}$' then e.v::text::integer > 199 else true end
  ) then
    raise exception 'interns: bad shots' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct e.v::text::integer order by e.v::text::integer), '{}') into v_scenes
  from jsonb_array_elements(p_scenes) e(v);
  -- for share: сдача и отмена меняют статус под своим замком — отметка не
  -- проскочит в уже сданное задание, а правка задания — между сверкой rev и записью.
  select * into t from public.intern_tasks x where x.workspace_id = p_workspace and x.id = p_task for share;
  if not found then
    raise exception 'interns: task not found' using errcode = 'P0002';
  end if;
  if t.intern_id <> i.id then
    raise exception 'interns: not your task' using errcode = '42501';
  end if;
  if t.status <> 'active' then
    raise exception 'interns: task not active' using errcode = '22023';
  end if;
  select * into s from public.intern_shots x where x.workspace_id = p_workspace and x.task_id = p_task;
  -- Раскладку сцен поменяли, а кабинет ещё со старой: номера чужие, не пишем.
  if coalesce(p_rev, 0) <> coalesce(s.rev, 0) then
    return jsonb_build_object('scenes', to_jsonb(coalesce(s.scenes, '{}')), 'total', coalesce(s.total, 0),
      'at', public.intern_ms(s.at), 'rev', coalesce(s.rev, 0), 'stale', true);
  end if;
  insert into public.intern_shots as x (workspace_id, task_id, scenes, total, at)
  values (p_workspace, p_task, v_scenes, p_total, now())
  on conflict (workspace_id, task_id) do update set scenes = excluded.scenes, total = excluded.total, at = excluded.at
  returning * into s;
  return jsonb_build_object('scenes', to_jsonb(s.scenes), 'total', s.total, 'at', public.intern_ms(s.at), 'rev', s.rev);
end;
$$;
revoke all on function public.intern_shots_save(text, text, jsonb, integer, integer) from public, anon, authenticated;
grant execute on function public.intern_shots_save(text, text, jsonb, integer, integer) to anon, authenticated;
