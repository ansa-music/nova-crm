-- =====================================================================
-- Nova CRM — «Игра стажёра» (25.12.2026, продолжение 20261055 / 20261056 /
-- 20261057 / 20261066).
--
-- Просьба: «продумай раздел стажёры … чтобы было интересно по этапам
-- проходить, типа как видео игра, и весь доступ и задание даёт ответственный …
-- сделай крутую платформу обучающую».
--
-- Что хранит база (и ничего сверх):
--   • intern_lessons — уроки ответственного: этап («Старт» или уровень), текст,
--     видео, тест;
--   • intern_lesson_done — попытки стажёра: лучшая, сколько было и когда урок
--     пройден впервые;
--   • intern_shots — какие сцены задания стажёр отметил снятыми;
--   • intern_awards — награды ответственного;
--   • interns.hero — выбранный герой («вид:цвет»).
-- Опыт, звания и достижения НЕ хранятся: клиент выводит их из этих строк и
-- оценок (src/utils/internGame.ts), накрутить их записью нельзя.
--
-- Верные ответы и пояснения теста стажёру не уходят, пока он не ответил:
-- intern_game_me собирает вопрос заново из двух полей (текст и варианты), а
-- проверяет ответы intern_lesson_done — здесь, а не в браузере.
--
-- Уроки уровня открывает ответственный тем же, чем и уровень, — выдав задание
-- этого этапа. «Старт» открыт сразу после подтверждения входа.
--
-- Таблицы без политик и с revoke all: наружу только функции, как и весь отдел.
-- Из прежних функций пересоздана одна — intern_me (полная копия из 20261066):
-- промпты уровня уходят стажёру, только когда уровень открыт, а взятый в
-- команду видит свои последние оценки. Правки intern_me
-- и функций игры — здесь или новее. nova_schema_version не поднимаем: без этого
-- файла кабинет работает как раньше, без уроков и наград. Скрипт повторяемый.
-- =====================================================================

-- Оба замка разом и без ожидания: ниже нужны interns, потом intern_tasks, а
-- оценка и отмена задания берут их наоборот — накат посреди работы упал бы по
-- взаимной блокировке. За 20 с не вышло — дальше обычная очередь.
do $$
begin
  for n in 1..1000 loop
    begin
      lock table public.intern_tasks, public.interns in access exclusive mode nowait;
      return;
    exception when lock_not_available then
      perform pg_sleep(0.02);
    end;
  end loop;
end;
$$;

alter table public.interns add column if not exists hero text;

create table if not exists public.intern_lessons (
  workspace_id text not null references public.rows_workspaces (workspace_id) on delete cascade,
  id text not null,
  stage text not null check (stage in ('start', 'econom', 'base', 'premium', 'ultima')),
  title text not null,
  body text not null default '',
  video_url text,
  -- [{ q, options: [..], answer: номер с нуля, why? }] — всегда прошедшее intern_quiz_clean.
  quiz jsonb not null default '[]'::jsonb,
  sort integer not null default 0,
  published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (workspace_id, id)
);
create index if not exists intern_lessons_by_stage on public.intern_lessons (workspace_id, stage, sort);

create table if not exists public.intern_lesson_done (
  workspace_id text not null,
  intern_id text not null,
  lesson_id text not null,
  correct integer not null default 0,
  total integer not null default 0,
  attempts integer not null default 0,
  -- Когда урок зачтён ВПЕРВЫЕ; null — попытки были, но тест ещё не сдан.
  done_at timestamptz,
  last_at timestamptz not null default now(),
  primary key (workspace_id, intern_id, lesson_id),
  foreign key (workspace_id, intern_id) references public.interns (workspace_id, id) on delete cascade,
  foreign key (workspace_id, lesson_id) references public.intern_lessons (workspace_id, id) on delete cascade
);
create index if not exists intern_lesson_done_by_lesson on public.intern_lesson_done (workspace_id, lesson_id);

create table if not exists public.intern_shots (
  workspace_id text not null,
  task_id text not null,
  scenes integer[] not null default '{}',
  total integer not null default 0,
  at timestamptz not null default now(),
  primary key (workspace_id, task_id),
  foreign key (workspace_id, task_id) references public.intern_tasks (workspace_id, id) on delete cascade
);

create table if not exists public.intern_awards (
  workspace_id text not null,
  id text not null,
  intern_id text not null,
  icon text not null,
  title text not null,
  note text not null default '',
  xp integer not null default 0 check (xp between 0 and 200),
  at timestamptz not null default now(),
  given_by text,
  primary key (workspace_id, id),
  foreign key (workspace_id, intern_id) references public.interns (workspace_id, id) on delete cascade
);
create index if not exists intern_awards_by_intern on public.intern_awards (workspace_id, intern_id, at);

alter table public.intern_lessons enable row level security;
alter table public.intern_lesson_done enable row level security;
alter table public.intern_shots enable row level security;
alter table public.intern_awards enable row level security;
-- Ни одной политики: всё отдают и пишут функции ниже.
revoke all on public.intern_lessons from public, anon, authenticated;
revoke all on public.intern_lesson_done from public, anon, authenticated;
revoke all on public.intern_shots from public, anon, authenticated;
revoke all on public.intern_awards from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Помощники (наружу не выдаются).
-- ---------------------------------------------------------------------

-- Место текущего пользователя для ЗАПИСИ. Прочитать кабинет можно и в
-- приостановленной компании (как в intern_me), писать — нет.
create or replace function public.intern_seat(ws text, p_approved boolean) returns public.interns
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  i public.interns;
begin
  if me is null then
    raise exception 'interns: sign in first' using errcode = '42501';
  end if;
  select * into i from public.interns x where x.workspace_id = ws and x.uid = me;
  if not found then
    raise exception 'interns: not intern' using errcode = '42501';
  end if;
  if i.archived then
    raise exception 'interns: intern archived' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(ws) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
  if p_approved and i.approved_at is null then
    raise exception 'interns: not approved' using errcode = '42501';
  end if;
  return i;
end;
$$;
revoke all on function public.intern_seat(text, boolean) from public, anon, authenticated;

-- Открыт ли стажёру этап: «Старт» — всегда, уровень — когда есть выданное
-- задание (очередь и отменённые не считаются). То же правило — openLessons на клиенте.
create or replace function public.intern_stage_open(ws text, p_intern text, p_stage text) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select p_stage = 'start' or exists (
    select 1 from public.intern_tasks t
    where t.workspace_id = ws and t.intern_id = p_intern and t.stage = p_stage
      and t.status in ('active', 'submitted', 'graded')
  )
$$;
revoke all on function public.intern_stage_open(text, text, text) from public, anon, authenticated;

-- Урок целиком, с верными ответами, — только ответственному.
create or replace function public.intern_lesson_json(l public.intern_lessons) returns jsonb
language sql immutable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', l.id,
    'stage', l.stage,
    'title', l.title,
    'body', l.body,
    'videoUrl', l.video_url,
    'quiz', l.quiz,
    'sort', l.sort,
    'published', l.published,
    'updatedAt', public.intern_ms(l.updated_at)
  )
$$;
revoke all on function public.intern_lesson_json(public.intern_lessons) from public, anon, authenticated;

-- Тест для стажёра собирается из разрешённых полей, а не вычитанием лишних:
-- новое поле вопроса не утечёт само.
create or replace function public.intern_quiz_public(p_quiz jsonb) returns jsonb
language sql immutable
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('q', x.v -> 'q', 'options', x.v -> 'options') order by x.n), '[]'::jsonb)
  from jsonb_array_elements(p_quiz) with ordinality x(v, n)
$$;
revoke all on function public.intern_quiz_public(jsonb) from public, anon, authenticated;

-- Пройденные уроки, награды и снятые сцены одного стажёра. Начатый, но не
-- сданный тест не отдаём: клиент считает опыт за каждую строку done.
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
        'scenes', to_jsonb(s.scenes), 'total', s.total, 'at', public.intern_ms(s.at)))
      from public.intern_shots s
      join public.intern_tasks t on t.workspace_id = s.workspace_id and t.id = s.task_id
      where t.workspace_id = ws and t.intern_id = p_intern and t.status not in ('queued', 'cancelled')
    ), '{}'::jsonb)
  )
$$;
revoke all on function public.intern_game_json(text, text) from public, anon, authenticated;

-- Проверить тест и оставить в нём только известные поля. Ветки — отдельными
-- if: Postgres не обещает, что `or` не заглянет в приведение типа справа.
create or replace function public.intern_quiz_clean(p_quiz jsonb) returns jsonb
language plpgsql immutable
set search_path = public, pg_temp
as $$
declare
  v_ws constant text := E' \t\r\n';
  v_out jsonb := '[]'::jsonb;
  v_options jsonb;
  v_text text;
  v_why text;
  v_answer numeric;
  x jsonb;
  o jsonb;
begin
  if p_quiz is null or jsonb_typeof(p_quiz) = 'null' then
    return v_out;
  end if;
  if jsonb_typeof(p_quiz) <> 'array' then
    raise exception 'interns: bad quiz' using errcode = '22023';
  end if;
  if jsonb_array_length(p_quiz) > 20 then
    raise exception 'interns: bad quiz' using errcode = '22023';
  end if;
  for x in select e.v from jsonb_array_elements(p_quiz) with ordinality e(v, n) order by e.n loop
    if jsonb_typeof(x) <> 'object' then
      raise exception 'interns: bad quiz' using errcode = '22023';
    end if;
    if jsonb_typeof(x -> 'q') is distinct from 'string'
       or jsonb_typeof(x -> 'options') is distinct from 'array'
       or jsonb_typeof(x -> 'answer') is distinct from 'number' then
      raise exception 'interns: bad quiz' using errcode = '22023';
    end if;
    v_text := btrim(x ->> 'q', v_ws);
    if v_text = '' then
      raise exception 'interns: bad quiz' using errcode = '22023';
    end if;
    if length(v_text) > 500 then
      raise exception 'interns: too long' using errcode = '22023';
    end if;
    -- До цикла: он копирует список на каждом шаге, и тысячи вариантов надолго
    -- заняли бы базу раньше отказа.
    if jsonb_array_length(x -> 'options') not between 2 and 6 then
      raise exception 'interns: bad quiz' using errcode = '22023';
    end if;
    v_options := '[]'::jsonb;
    for o in select e.v from jsonb_array_elements(x -> 'options') with ordinality e(v, n) order by e.n loop
      if jsonb_typeof(o) <> 'string' then
        raise exception 'interns: bad quiz' using errcode = '22023';
      end if;
      if btrim(o #>> '{}', v_ws) = '' then
        raise exception 'interns: bad quiz' using errcode = '22023';
      end if;
      if length(btrim(o #>> '{}', v_ws)) > 300 then
        raise exception 'interns: too long' using errcode = '22023';
      end if;
      v_options := v_options || to_jsonb(btrim(o #>> '{}', v_ws));
    end loop;
    v_answer := (x ->> 'answer')::numeric;
    if v_answer <> trunc(v_answer) or v_answer < 0 or v_answer >= jsonb_array_length(v_options) then
      raise exception 'interns: bad quiz' using errcode = '22023';
    end if;
    v_why := case when jsonb_typeof(x -> 'why') = 'string' then btrim(x ->> 'why', v_ws) else '' end;
    if length(v_why) > 1000 then
      raise exception 'interns: too long' using errcode = '22023';
    end if;
    v_out := v_out || jsonb_build_array(
      jsonb_build_object('q', v_text, 'options', v_options, 'answer', v_answer::integer)
      || case when v_why = '' then '{}'::jsonb else jsonb_build_object('why', v_why) end);
  end loop;
  return v_out;
end;
$$;
revoke all on function public.intern_quiz_clean(jsonb) from public, anon, authenticated;

-- Записать урок: общая часть «сохранить» и «добавить пачкой». Право проверяет
-- вызывающая функция. p_id = null — новый урок, в конец своего этапа.
create or replace function public.intern_lesson_put(
  ws text, p_id text, p_stage text, p_title text, p_body text, p_video text, p_quiz jsonb, p_published boolean
) returns public.intern_lessons
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_ws constant text := E' \t\r\n';
  v_title text := btrim(coalesce(p_title, ''), v_ws);
  v_body text := btrim(coalesce(p_body, ''), v_ws);
  v_video text := nullif(btrim(coalesce(p_video, ''), v_ws), '');
  v_quiz jsonb;
  v_next integer;
  l public.intern_lessons;
begin
  if p_stage is null or p_stage not in ('start', 'econom', 'base', 'premium', 'ultima') then
    raise exception 'interns: bad stage' using errcode = '22023';
  end if;
  if v_title = '' then
    raise exception 'interns: title required' using errcode = '22023';
  end if;
  if length(v_title) > 120 or length(v_body) > 20000 then
    raise exception 'interns: too long' using errcode = '22023';
  end if;
  if v_video is not null and (length(v_video) > 500 or v_video !~* '^https?://[^\s]+$') then
    raise exception 'interns: bad video' using errcode = '22023';
  end if;
  v_quiz := public.intern_quiz_clean(p_quiz);
  -- Замок на уроки компании: предел в 200, порядок и «такой урок уже есть»
  -- считаются верно и когда готовый набор добавляют из двух вкладок разом.
  perform pg_advisory_xact_lock(hashtextextended('intern_lessons:' || ws, 0));
  select coalesce(max(x.sort), 0) + 1 into v_next from public.intern_lessons x where x.workspace_id = ws and x.stage = p_stage;
  if p_id is null or p_id = '' then
    if (select count(*) from public.intern_lessons x where x.workspace_id = ws) >= 200 then
      raise exception 'interns: too many lessons' using errcode = '22023';
    end if;
    insert into public.intern_lessons (workspace_id, id, stage, title, body, video_url, quiz, sort, published, updated_by)
    values (ws, public.intern_new_id(), p_stage, v_title, v_body, v_video, v_quiz, v_next, coalesce(p_published, true), me)
    returning * into l;
  else
    update public.intern_lessons x set
      -- Перенесли на другой этап — в конец его списка.
      sort = case when x.stage = p_stage then x.sort else v_next end,
      stage = p_stage, title = v_title, body = v_body, video_url = v_video, quiz = v_quiz,
      published = coalesce(p_published, true), updated_at = now(), updated_by = me
    where x.workspace_id = ws and x.id = p_id
    returning * into l;
    if not found then
      raise exception 'interns: lesson not found' using errcode = 'P0002';
    end if;
  end if;
  return l;
end;
$$;
revoke all on function public.intern_lesson_put(text, text, text, text, text, text, jsonb, boolean) from public, anon, authenticated;

-- =====================================================================
-- Сторона стажёра.
-- =====================================================================

-- Кабинет стажёра — копия из 20261066, другого два: памятки и промпты уровня
-- (stageNotes) уходят, только когда уровень открыт — раньше все четыре получал
-- любой вошедший по коду, ещё до подтверждения; взятому в команду отдаём его
-- оценки, без сценариев.
create or replace function public.intern_me() returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
begin
  if me is null then
    raise exception 'interns: sign in first' using errcode = '42501';
  end if;
  update public.interns set last_seen_at = now()
  where uid = me and not archived and (last_seen_at is null or last_seen_at < now() - interval '2 minutes');
  return jsonb_build_object('interns', coalesce((
    select jsonb_agg(
      case when i.archived then jsonb_build_object(
        'workspaceId', i.workspace_id,
        'workspaceName', coalesce(w.name, ''),
        'internId', i.id,
        'name', i.name,
        'nick', i.nick,
        'archived', true,
        'promoted', i.promoted_at is not null,
        -- Последнюю оценку часто ставят прямо перед приёмом: увидеть её больше негде.
        'tasks', case when i.promoted_at is null then '[]'::jsonb else (
          select coalesce(jsonb_agg(public.intern_task_json(t) - array['issuedBy', 'gradedBy'] || '{"scenario": "", "instructions": null}'::jsonb order by t.issued_at, t.id), '[]'::jsonb)
          from public.intern_tasks t
          where t.workspace_id = i.workspace_id and t.intern_id = i.id and t.status = 'graded'
        ) end
      ) else jsonb_build_object(
        'workspaceId', i.workspace_id,
        'workspaceName', coalesce(w.name, ''),
        'internId', i.id,
        'name', i.name,
        'nick', i.nick,
        'archived', false,
        'approved', i.approved_at is not null,
        'promoted', false,
        'joinedAt', public.intern_ms(i.joined_at),
        'general', coalesce(c.general, ''),
        'generalUpdatedAt', public.intern_ms(c.general_updated_at),
        'stageNotes', case when i.approved_at is null then '{}'::jsonb else coalesce((
          select jsonb_object_agg(n.key, n.value)
          from jsonb_each(coalesce(c.stage_notes, '{}'::jsonb)) n
          where public.intern_stage_open(i.workspace_id, i.id, n.key)
        ), '{}'::jsonb) end,
        'queued', case when i.approved_at is null then 0 else (
          select count(*) from public.intern_tasks q
          where q.workspace_id = i.workspace_id and q.intern_id = i.id and q.status = 'queued'
        ) end,
        'tasks', case when i.approved_at is null then '[]'::jsonb else (
          select coalesce(jsonb_agg(public.intern_task_json(t) - array['issuedBy', 'gradedBy'] order by t.issued_at, t.id), '[]'::jsonb)
          from public.intern_tasks t
          where t.workspace_id = i.workspace_id and t.intern_id = i.id and t.status not in ('cancelled', 'queued')
        ) end
      ) end
      order by i.archived, i.joined_at desc nulls last)
    from public.interns i
    join public.rows_workspaces w on w.workspace_id = i.workspace_id
    left join public.intern_config c on c.workspace_id = i.workspace_id
    where i.uid = me
  ), '[]'::jsonb));
end;
$$;
revoke all on function public.intern_me() from public, anon, authenticated;
grant execute on function public.intern_me() to anon, authenticated;

-- Мои места: герой, прогресс и открытые уроки. До подтверждения входа — только
-- герой (его выбирают, пока ждут); из архива без приёма — ничего, кабинет
-- закрыт. Взятому в команду — весь прогресс: по нему премьера считает звание.
create or replace function public.intern_game_me() returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_empty constant jsonb := '{"done": [], "awards": [], "shots": {}}';
begin
  if me is null then
    raise exception 'interns: sign in first' using errcode = '42501';
  end if;
  return jsonb_build_object('seats', coalesce((
    select jsonb_agg(
      jsonb_build_object('workspaceId', i.workspace_id, 'internId', i.id, 'hero', i.hero)
      || case
        when i.approved_at is null then v_empty
        else public.intern_game_json(i.workspace_id, i.id)
      end
      || jsonb_build_object('lessons', case when i.archived or i.approved_at is null then '[]'::jsonb else coalesce((
        select jsonb_agg(
          public.intern_lesson_json(l) || jsonb_build_object('quiz', public.intern_quiz_public(l.quiz))
          order by array_position(array['start', 'econom', 'base', 'premium', 'ultima'], l.stage), l.sort, l.title, l.id)
        from public.intern_lessons l
        where l.workspace_id = i.workspace_id and l.published
          and public.intern_stage_open(i.workspace_id, i.id, l.stage)
      ), '[]'::jsonb) end)
      order by i.archived, i.joined_at desc nulls last)
    from public.interns i
    where i.uid = me and (not i.archived or i.promoted_at is not null)
  ), '[]'::jsonb));
end;
$$;
revoke all on function public.intern_game_me() from public, anon, authenticated;
grant execute on function public.intern_game_me() to anon, authenticated;

-- Урок пройден. Тест проверяет база: зачёт — от 70 % верных. Верные ответы и
-- пояснения уходят в ответе на попытку, удачную или нет.
create or replace function public.intern_lesson_done(p_workspace text, p_lesson text, p_answers jsonb) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  i public.interns := public.intern_seat(p_workspace, true);
  l public.intern_lessons;
  v_total integer;
  v_correct integer := 0;
  v_passed boolean;
  v_right jsonb := '[]'::jsonb;
  v_why jsonb := '[]'::jsonb;
  v_answer numeric;
  x jsonb;
  n integer := 0;
begin
  -- Стажёра могли удалить между проверкой и записью — тогда обычный отказ, а
  -- не ошибка внешнего ключа. В intern_shots_save такого замка нет нарочно:
  -- там он встретился бы с проверкой работы (задание → стажёр) крест-накрест.
  perform 1 from public.interns y where y.workspace_id = p_workspace and y.id = i.id for key share;
  if not found then
    raise exception 'interns: not intern' using errcode = '42501';
  end if;
  -- for share: пока считаем, урок не поправят и не удалят.
  select * into l from public.intern_lessons y
  where y.workspace_id = p_workspace and y.id = p_lesson and y.published for share;
  if not found then
    raise exception 'interns: lesson not found' using errcode = 'P0002';
  end if;
  if not public.intern_stage_open(p_workspace, i.id, l.stage) then
    raise exception 'interns: lesson closed' using errcode = '22023';
  end if;
  v_total := jsonb_array_length(l.quiz);
  if v_total > 0 then
    if p_answers is null or jsonb_typeof(p_answers) <> 'array' then
      raise exception 'interns: bad answers' using errcode = '22023';
    end if;
    if jsonb_array_length(p_answers) <> v_total then
      raise exception 'interns: bad answers' using errcode = '22023';
    end if;
    for x in select e.v from jsonb_array_elements(l.quiz) with ordinality e(v, k) order by e.k loop
      if jsonb_typeof(p_answers -> n) <> 'number' then
        raise exception 'interns: bad answers' using errcode = '22023';
      end if;
      v_answer := (p_answers ->> n)::numeric;
      if v_answer <> trunc(v_answer) or v_answer < 0 or v_answer >= jsonb_array_length(x -> 'options') then
        raise exception 'interns: bad answers' using errcode = '22023';
      end if;
      if v_answer = (x ->> 'answer')::numeric then
        v_correct := v_correct + 1;
      end if;
      v_right := v_right || jsonb_build_array(x -> 'answer');
      v_why := v_why || jsonb_build_array(coalesce(x ->> 'why', ''));
      n := n + 1;
    end loop;
  end if;
  v_passed := v_correct >= ceil(v_total * 0.7);
  -- Одной командой: две вкладки не потеряют попытку и не заведут вторую строку.
  -- Лучшая попытка меняется только на лучшую; уже зачтённый урок неудачный
  -- повтор не портит, а первая дата не двигается.
  insert into public.intern_lesson_done as d (workspace_id, intern_id, lesson_id, correct, total, attempts, done_at, last_at)
  values (p_workspace, i.id, l.id, v_correct, v_total, 1, case when v_passed then now() end, now())
  on conflict (workspace_id, intern_id, lesson_id) do update set
    (correct, total) = (
      select case when b.better then excluded.correct else d.correct end,
             case when b.better then excluded.total else d.total end
      from (select case
        when d.done_at is null and excluded.done_at is not null then true
        when d.done_at is not null and excluded.done_at is null then false
        else excluded.correct > d.correct or (excluded.correct = d.correct and excluded.total < d.total)
      end as better) b
    ),
    attempts = d.attempts + 1,
    done_at = coalesce(d.done_at, excluded.done_at),
    last_at = now();
  return jsonb_build_object('passed', v_passed, 'correct', v_correct, 'total', v_total, 'right', v_right, 'why', v_why);
end;
$$;
revoke all on function public.intern_lesson_done(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.intern_lesson_done(text, text, jsonb) to anon, authenticated;

-- Герой: выбрать можно и до подтверждения входа. Списки — HERO_KINDS и
-- HERO_COLORS в src/utils/internGame.ts.
create or replace function public.intern_hero_set(p_workspace text, p_hero text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  i public.interns := public.intern_seat(p_workspace, false);
begin
  if p_hero is null or p_hero !~ '^(robot|clapper|lamp|mic):(red|blue|yellow|mint|violet|orange)$' then
    raise exception 'interns: bad hero' using errcode = '22023';
  end if;
  update public.interns set hero = p_hero where workspace_id = p_workspace and id = i.id;
  return jsonb_build_object('hero', p_hero);
end;
$$;
revoke all on function public.intern_hero_set(text, text) from public, anon, authenticated;
grant execute on function public.intern_hero_set(text, text) to anon, authenticated;

-- Снятые сцены своего задания, пока оно в работе. Приходит полный список:
-- отметку можно и снять, поэтому новый список заменяет прежний.
create or replace function public.intern_shots_save(p_workspace text, p_task text, p_scenes jsonb, p_total integer) returns jsonb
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
  -- проскочит в уже сданное задание.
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
  insert into public.intern_shots as x (workspace_id, task_id, scenes, total, at)
  values (p_workspace, p_task, v_scenes, p_total, now())
  on conflict (workspace_id, task_id) do update set scenes = excluded.scenes, total = excluded.total, at = excluded.at
  returning * into s;
  return jsonb_build_object('scenes', to_jsonb(s.scenes), 'total', s.total, 'at', public.intern_ms(s.at));
end;
$$;
revoke all on function public.intern_shots_save(text, text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.intern_shots_save(text, text, jsonb, integer) to anon, authenticated;

-- =====================================================================
-- Сторона ответственного (и Owner).
-- =====================================================================

create or replace function public.intern_game_staff(p_workspace text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  -- Читать можно и в приостановленной компании — как intern_staff_state.
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'lessons', coalesce((
      select jsonb_agg(public.intern_lesson_json(l)
        order by array_position(array['start', 'econom', 'base', 'premium', 'ultima'], l.stage), l.sort, l.title, l.id)
      from public.intern_lessons l where l.workspace_id = p_workspace
    ), '[]'::jsonb),
    'interns', coalesce((
      select jsonb_agg(
        jsonb_build_object('internId', i.id, 'hero', i.hero) || public.intern_game_json(i.workspace_id, i.id)
        order by i.created_at, i.id)
      from public.interns i where i.workspace_id = p_workspace
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.intern_game_staff(text) from public, anon, authenticated;
grant execute on function public.intern_game_staff(text) to anon, authenticated;

create or replace function public.intern_lesson_save(
  p_workspace text, p_id text, p_stage text, p_title text, p_body text, p_video text, p_quiz jsonb, p_published boolean
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  perform public.intern_assert_staff(p_workspace);
  return public.intern_lesson_json(
    public.intern_lesson_put(p_workspace, p_id, p_stage, p_title, p_body, p_video, p_quiz, p_published));
end;
$$;
revoke all on function public.intern_lesson_save(text, text, text, text, text, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.intern_lesson_save(text, text, text, text, text, text, jsonb, boolean) to anon, authenticated;

-- Готовый набор уроков. Урок с тем же этапом и названием (без учёта регистра)
-- пропускается — нажать дважды не страшно. Ошибка в одном — не добавлен ни один.
create or replace function public.intern_lessons_add(p_workspace text, p_items jsonb) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  x jsonb;
  v_added integer := 0;
begin
  perform public.intern_assert_staff(p_workspace);
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'interns: bad items' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 40 then
    raise exception 'interns: bad items' using errcode = '22023';
  end if;
  -- Тот же замок, что в intern_lesson_put: проверка «уже есть» и вставка — вместе.
  perform pg_advisory_xact_lock(hashtextextended('intern_lessons:' || p_workspace, 0));
  for x in select e.v from jsonb_array_elements(p_items) with ordinality e(v, n) order by e.n loop
    if jsonb_typeof(x) <> 'object' then
      raise exception 'interns: bad items' using errcode = '22023';
    end if;
    continue when exists (
      select 1 from public.intern_lessons l
      where l.workspace_id = p_workspace and l.stage = x ->> 'stage'
        and lower(l.title) = lower(btrim(coalesce(x ->> 'title', ''), E' \t\r\n'))
    );
    perform public.intern_lesson_put(p_workspace, null, x ->> 'stage', x ->> 'title', x ->> 'body', x ->> 'videoUrl',
      x -> 'quiz', (x -> 'published') is distinct from 'false'::jsonb);
    v_added := v_added + 1;
  end loop;
  return jsonb_build_object('added', v_added);
end;
$$;
revoke all on function public.intern_lessons_add(text, jsonb) from public, anon, authenticated;
grant execute on function public.intern_lessons_add(text, jsonb) to anon, authenticated;

-- Удалить урок вместе с его прохождениями (FK on delete cascade).
create or replace function public.intern_lesson_delete(p_workspace text, p_id text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  perform public.intern_assert_staff(p_workspace);
  delete from public.intern_lessons where workspace_id = p_workspace and id = p_id;
  if not found then
    raise exception 'interns: lesson not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('id', p_id);
end;
$$;
revoke all on function public.intern_lesson_delete(text, text) from public, anon, authenticated;
grant execute on function public.intern_lesson_delete(text, text) to anon, authenticated;

-- Порядок уроков этапа: id сверху вниз. Чужие id не мешают; уроки этапа,
-- которых в списке нет (их только что добавили из другой вкладки), — следом.
create or replace function public.intern_lessons_order(p_workspace text, p_stage text, p_ids text[]) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  perform public.intern_assert_staff(p_workspace);
  if p_stage is null or p_stage not in ('start', 'econom', 'base', 'premium', 'ultima') then
    raise exception 'interns: bad stage' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_ids), 0) > 400 then
    raise exception 'interns: bad items' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('intern_lessons:' || p_workspace, 0));
  -- updated_at не трогаем: сам урок не менялся.
  update public.intern_lessons l set sort = r.pos
  from (
    select x.id, row_number() over (order by w.n nulls last, x.sort, x.title, x.id)::integer as pos
    from public.intern_lessons x
    left join (
      select u.id, min(u.n) as n from unnest(p_ids) with ordinality u(id, n) group by u.id
    ) w on w.id = x.id
    where x.workspace_id = p_workspace and x.stage = p_stage
  ) r
  where l.workspace_id = p_workspace and l.id = r.id and l.sort <> r.pos;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.intern_lessons_order(text, text, text[]) from public, anon, authenticated;
grant execute on function public.intern_lessons_order(text, text, text[]) to anon, authenticated;

-- Награда от ответственного. Значки — AWARD_ICONS в src/utils/internGame.ts.
create or replace function public.intern_award_give(
  p_workspace text, p_intern text, p_icon text, p_title text, p_note text, p_xp integer
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  i public.interns;
  a public.intern_awards;
  v_title text := btrim(coalesce(p_title, ''), E' \t\r\n');
  v_note text := btrim(coalesce(p_note, ''), E' \t\r\n');
begin
  perform public.intern_assert_staff(p_workspace);
  if p_icon is null or p_icon not in ('star', 'trophy', 'rocket', 'flame', 'heart', 'bolt', 'crown', 'diamond') then
    raise exception 'interns: bad icon' using errcode = '22023';
  end if;
  if v_title = '' then
    raise exception 'interns: title required' using errcode = '22023';
  end if;
  if length(v_title) > 60 or length(v_note) > 300 then
    raise exception 'interns: too long' using errcode = '22023';
  end if;
  if p_xp is null or p_xp not between 0 and 200 then
    raise exception 'interns: bad xp' using errcode = '22023';
  end if;
  -- Замок на стажёра: предел наград считается верно и из двух вкладок.
  select * into i from public.interns x where x.workspace_id = p_workspace and x.id = p_intern for update;
  if not found then
    raise exception 'interns: intern not found' using errcode = 'P0002';
  end if;
  if i.archived then
    raise exception 'interns: intern archived' using errcode = '22023';
  end if;
  if i.uid is null or i.approved_at is null then
    raise exception 'interns: not approved' using errcode = '22023';
  end if;
  if (select count(*) from public.intern_awards x where x.workspace_id = p_workspace and x.intern_id = p_intern) >= 100 then
    raise exception 'interns: too many awards' using errcode = '22023';
  end if;
  insert into public.intern_awards (workspace_id, id, intern_id, icon, title, note, xp, at, given_by)
  values (p_workspace, public.intern_new_id(), p_intern, p_icon, v_title, v_note, p_xp, clock_timestamp(), me)
  returning * into a;
  return jsonb_build_object('id', a.id, 'icon', a.icon, 'title', a.title, 'note', a.note, 'xp', a.xp, 'at', public.intern_ms(a.at));
end;
$$;
revoke all on function public.intern_award_give(text, text, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.intern_award_give(text, text, text, text, text, integer) to anon, authenticated;

create or replace function public.intern_award_delete(p_workspace text, p_id text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  perform public.intern_assert_staff(p_workspace);
  delete from public.intern_awards where workspace_id = p_workspace and id = p_id;
  if not found then
    raise exception 'interns: award not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('id', p_id);
end;
$$;
revoke all on function public.intern_award_delete(text, text) from public, anon, authenticated;
grant execute on function public.intern_award_delete(text, text) to anon, authenticated;
