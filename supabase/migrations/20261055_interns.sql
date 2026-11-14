-- =====================================================================
-- Nova CRM — «Стажёры» (14.11.2026).
--
-- Просьба: «в воркспейсе StoryLove — функция для стажёров: один ответственный
-- за стажёров и отдельный вход для стажёров; ответственный даёт задания по
-- очереди — База, Премка, Ультима, Эконом; стажёр отмечает, что закончил, и
-- ответственный получает уведомление; оценка по 10-балльной шкале; сценарий и
-- инструкция к заданию и общие инструкции для всех стажёров пишет сам
-- ответственный; отдел не должен мешать рабочему сайту; минимум кнопок».
--
-- Как отдел отделён от рабочего сайта:
--   • стажёр НЕ участник workspace: его нет ни в members (Firestore), ни в
--     rows_members — правила столов, заказов, Telegram, людей и денег его
--     просто не знают; мест компании он не занимает;
--   • стажёр входит своим аккаунтом Firebase на /intern и привязывается к
--     записи по коду приглашения (intern_join); всё, что он видит и пишет, —
--     функции intern_me / intern_submit, и только про СВОЮ запись;
--   • таблицы ниже без политик и с revoke all: наружу только функции
--     (SECURITY DEFINER), как у «Промтов»;
--   • ответственного назначает Owner (intern_config.mentor_uid, не роль — роль
--     у человека не меняется). Ведут отдел ответственный и Owner.
--
-- Уведомления ответственному (стажёр вошёл, стажёр закончил задание) пишутся
-- прямо в public.notifications (kind = 'intern'): стажёр не участник, и
-- send_notifications его не пустил бы. Нет ответственного — уходит создателю.
--
-- nova_schema_version НЕ поднимаем: без этих функций страницы отвечают
-- «раздел ещё не включён в базе», остальной сайт от них не зависит.
-- Скрипт повторяемый. Правки функций — только в этом файле или новее.
-- =====================================================================

create table if not exists public.intern_config (
  workspace_id text primary key references public.rows_workspaces (workspace_id) on delete cascade,
  mentor_uid text,
  general text not null default '',
  general_updated_at timestamptz,
  -- Инструкция этапа: { base, premium, ultima, econom } — стажёр видит её
  -- вместе с заданием этого этапа (памятка, промпты).
  stage_notes jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text
);

-- Библиотека заданий ответственного: готовые сценарии по этапам. При выдаче
-- текст КОПИРУЕТСЯ в задание — правка шаблона выданное не меняет.
create table if not exists public.intern_templates (
  workspace_id text not null references public.rows_workspaces (workspace_id) on delete cascade,
  id text not null,
  stage text not null check (stage in ('base', 'premium', 'ultima', 'econom')),
  title text not null,
  scenario text not null default '',
  instructions text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text,
  deleted boolean not null default false,
  primary key (workspace_id, id)
);
create index if not exists intern_templates_by_stage on public.intern_templates (workspace_id, stage) where not deleted;

create table if not exists public.interns (
  workspace_id text not null references public.rows_workspaces (workspace_id) on delete cascade,
  id text not null,
  name text not null,
  code text not null,
  uid text,
  account_email text,
  account_name text,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  created_by text,
  joined_at timestamptz,
  last_seen_at timestamptz,
  primary key (workspace_id, id)
);
-- Код приглашения один на всю базу: стажёр вводит его, не зная workspace.
create unique index if not exists interns_code_key on public.interns (code);
-- Один аккаунт — одна запись стажёра в компании.
create unique index if not exists interns_uid_key on public.interns (workspace_id, uid) where uid is not null;
create index if not exists interns_by_uid on public.interns (uid) where uid is not null;

create table if not exists public.intern_tasks (
  workspace_id text not null,
  id text not null,
  intern_id text not null,
  stage text not null check (stage in ('base', 'premium', 'ultima', 'econom')),
  scenario text not null default '',
  instructions text not null default '',
  status text not null default 'active' check (status in ('active', 'submitted', 'graded', 'cancelled')),
  issued_at timestamptz not null default now(),
  issued_by text,
  submitted_at timestamptz,
  submit_link text,
  submit_note text,
  returned_at timestamptz,
  return_note text,
  returns integer not null default 0,
  graded_at timestamptz,
  graded_by text,
  score smallint check (score between 1 and 10),
  review text,
  primary key (workspace_id, id),
  foreign key (workspace_id, intern_id) references public.interns (workspace_id, id) on delete cascade
);
-- У стажёра одно открытое задание: «по очереди».
create unique index if not exists intern_tasks_one_open on public.intern_tasks (workspace_id, intern_id)
  where status in ('active', 'submitted');
create index if not exists intern_tasks_by_intern on public.intern_tasks (workspace_id, intern_id, issued_at);

-- Неверные коды: не больше 20 в час на аккаунт (подбор кода).
create table if not exists public.intern_join_fails (
  uid text not null,
  at timestamptz not null default now()
);
create index if not exists intern_join_fails_idx on public.intern_join_fails (uid, at);

alter table public.intern_config enable row level security;
alter table public.interns enable row level security;
alter table public.intern_tasks enable row level security;
alter table public.intern_join_fails enable row level security;
alter table public.intern_templates enable row level security;
revoke all on public.intern_templates from public, anon, authenticated;
-- Ни одной политики: всё отдают и пишут функции ниже.
revoke all on public.intern_config from public, anon, authenticated;
revoke all on public.interns from public, anon, authenticated;
revoke all on public.intern_tasks from public, anon, authenticated;
revoke all on public.intern_join_fails from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Помощники (наружу не выдаются).
-- ---------------------------------------------------------------------

create or replace function public.intern_tenant_active(ws text) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.rows_workspaces w
    where w.workspace_id = ws and public.nova_tenant_active(w.status, w.trial_until)
  )
$$;
revoke all on function public.intern_tenant_active(text) from public, anon, authenticated;

-- Ответственный за стажёров: назначен Owner и всё ещё участник.
create or replace function public.intern_is_mentor(ws text) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select public.rows_uid() is not null
    and coalesce(public.rows_is_member(ws), false)
    and exists (
      select 1 from public.intern_config c
      where c.workspace_id = ws and c.mentor_uid = public.rows_uid()
    )
$$;
revoke all on function public.intern_is_mentor(text) from public, anon, authenticated;

-- Ведёт отдел: Owner или ответственный.
create or replace function public.intern_is_staff(ws text) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select public.rows_uid() is not null
    and (coalesce(public.rows_is_owner(ws), false) or public.intern_is_mentor(ws))
$$;
revoke all on function public.intern_is_staff(text) from public, anon, authenticated;

-- Кому уведомление от стажёра: ответственный (если он ещё участник), иначе создатель.
create or replace function public.intern_reviewer(ws text) returns text
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select c.mentor_uid from public.intern_config c
      join public.rows_members m on m.workspace_id = c.workspace_id and m.uid = c.mentor_uid
      where c.workspace_id = ws),
    (select w.owner_id from public.rows_workspaces w where w.workspace_id = ws)
  )
$$;
revoke all on function public.intern_reviewer(text) from public, anon, authenticated;

create or replace function public.intern_stage_label(p_stage text) returns text
language sql immutable
set search_path = public, pg_temp
as $$
  select case p_stage
    when 'base' then 'База'
    when 'premium' then 'Премка'
    when 'ultima' then 'Ультима'
    when 'econom' then 'Эконом'
    else p_stage
  end
$$;
revoke all on function public.intern_stage_label(text) from public, anon, authenticated;

create or replace function public.intern_ms(t timestamptz) returns bigint
language sql immutable
set search_path = public, pg_temp
as $$
  select case when t is null then null else floor(extract(epoch from t) * 1000)::bigint end
$$;
revoke all on function public.intern_ms(timestamptz) from public, anon, authenticated;

create or replace function public.intern_new_id() returns text
language sql volatile
set search_path = public, pg_temp
as $$
  select replace(gen_random_uuid()::text, '-', '')
$$;
revoke all on function public.intern_new_id() from public, anon, authenticated;

-- Код приглашения: 8 знаков без похожих (0/O, 1/I/L).
create or replace function public.intern_new_code() returns text
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text;
  v_pos int[] := array[0, 1, 2, 3, 4, 5, 10, 11];
  i int;
begin
  loop
    -- gen_random_uuid() — криптостойкий источник; байты 6 и 8 несут версию и
    -- вариант, их не берём.
    v_bytes := uuid_send(gen_random_uuid());
    v_code := '';
    for i in 1 .. 8 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, v_pos[i]) % length(v_alphabet)) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.interns x where x.code = v_code);
  end loop;
  return v_code;
end;
$$;
revoke all on function public.intern_new_code() from public, anon, authenticated;

create or replace function public.intern_notify(
  p_workspace text, p_target text, p_from text, p_from_name text,
  p_id text, p_title text, p_body text, p_href text
) returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  if p_target is null or p_target = '' then
    return;
  end if;
  insert into public.notifications as n (
    workspace_id, id, target_uid, from_uid, from_name, title, body, priority, href, kind, read, created_at)
  values (
    p_workspace, left(p_id, 180) || '_' || p_target, p_target, coalesce(p_from, ''),
    left(coalesce(p_from_name, ''), 200), left(coalesce(p_title, ''), 300), left(coalesce(p_body, ''), 4000),
    'normal', left(p_href, 1000), 'intern', false,
    (extract(epoch from clock_timestamp()) * 1000)::bigint)
  on conflict (workspace_id, id) do nothing;
end;
$$;
revoke all on function public.intern_notify(text, text, text, text, text, text, text, text) from public, anon, authenticated;

create or replace function public.intern_task_json(t public.intern_tasks) returns jsonb
language sql immutable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', t.id,
    'internId', t.intern_id,
    'stage', t.stage,
    'scenario', t.scenario,
    'instructions', t.instructions,
    'status', t.status,
    'issuedAt', public.intern_ms(t.issued_at),
    'issuedBy', t.issued_by,
    'submittedAt', public.intern_ms(t.submitted_at),
    'submitLink', t.submit_link,
    'submitNote', t.submit_note,
    'returnedAt', public.intern_ms(t.returned_at),
    'returnNote', t.return_note,
    'returns', t.returns,
    'gradedAt', public.intern_ms(t.graded_at),
    'gradedBy', t.graded_by,
    'score', t.score,
    'review', t.review
  )
$$;
revoke all on function public.intern_task_json(public.intern_tasks) from public, anon, authenticated;

create or replace function public.intern_tasks_json(ws text, p_intern text) returns jsonb
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(public.intern_task_json(t) order by t.issued_at, t.id), '[]'::jsonb)
  from public.intern_tasks t
  where t.workspace_id = ws and t.intern_id = p_intern
$$;
revoke all on function public.intern_tasks_json(text, text) from public, anon, authenticated;

create or replace function public.intern_json(i public.interns) returns jsonb
language sql stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', i.id,
    'name', i.name,
    'code', i.code,
    'uid', i.uid,
    'accountEmail', i.account_email,
    'accountName', i.account_name,
    'archived', i.archived,
    'createdAt', public.intern_ms(i.created_at),
    'joinedAt', public.intern_ms(i.joined_at),
    'lastSeenAt', public.intern_ms(i.last_seen_at),
    'tasks', public.intern_tasks_json(i.workspace_id, i.id)
  )
$$;
revoke all on function public.intern_json(public.interns) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Для меню: веду ли я отдел и сколько работ ждут проверки. Посторонним —
-- только { canManage: false }.
-- ---------------------------------------------------------------------
create or replace function public.intern_nav(p_workspace text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_owner boolean := coalesce(public.rows_is_owner(p_workspace), false);
  v_mentor boolean := public.intern_is_mentor(p_workspace);
begin
  if public.rows_uid() is null or not (v_owner or v_mentor) then
    return jsonb_build_object('canManage', false);
  end if;
  return jsonb_build_object(
    'canManage', true,
    'isOwner', v_owner,
    'isMentor', v_mentor,
    'hasMentor', exists (select 1 from public.intern_config c where c.workspace_id = p_workspace and c.mentor_uid is not null),
    'waiting', (
      select count(*) from public.intern_tasks t
      join public.interns i on i.workspace_id = t.workspace_id and i.id = t.intern_id
      where t.workspace_id = p_workspace and t.status = 'submitted' and not i.archived
    )
  );
end;
$$;
revoke all on function public.intern_nav(text) from public, anon, authenticated;
grant execute on function public.intern_nav(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Всё для страницы «Стажёры» одним вызовом (Owner и ответственный).
-- ---------------------------------------------------------------------
create or replace function public.intern_staff_state(p_workspace text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  c public.intern_config;
begin
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  select * into c from public.intern_config where workspace_id = p_workspace;
  return jsonb_build_object(
    'isOwner', coalesce(public.rows_is_owner(p_workspace), false),
    'isMentor', public.intern_is_mentor(p_workspace),
    'mentorUid', c.mentor_uid,
    'general', coalesce(c.general, ''),
    'generalUpdatedAt', public.intern_ms(c.general_updated_at),
    'stageNotes', coalesce(c.stage_notes, '{}'::jsonb),
    'templates', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'stage', t.stage, 'title', t.title, 'scenario', t.scenario,
        'instructions', t.instructions, 'updatedAt', public.intern_ms(t.updated_at)
      ) order by t.created_at, t.id)
      from public.intern_templates t where t.workspace_id = p_workspace and not t.deleted
    ), '[]'::jsonb),
    'interns', coalesce((
      select jsonb_agg(public.intern_json(i) order by i.created_at, i.id)
      from public.interns i where i.workspace_id = p_workspace
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.intern_staff_state(text) from public, anon, authenticated;
grant execute on function public.intern_staff_state(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Ответственный — назначает ТОЛЬКО Owner; p_uid = null снимает.
-- ---------------------------------------------------------------------
create or replace function public.intern_set_mentor(p_workspace text, p_uid text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_uid text := nullif(trim(coalesce(p_uid, '')), '');
  v_prev text;
begin
  if me is null or not coalesce(public.rows_is_owner(p_workspace), false) then
    raise exception 'interns: only owner' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(p_workspace) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
  if v_uid is not null and not exists (
    select 1 from public.rows_members m where m.workspace_id = p_workspace and m.uid = v_uid
  ) then
    raise exception 'interns: mentor not a member' using errcode = '22023';
  end if;
  select c.mentor_uid into v_prev from public.intern_config c where c.workspace_id = p_workspace;
  insert into public.intern_config as c (workspace_id, mentor_uid, updated_at, updated_by)
  values (p_workspace, v_uid, now(), me)
  on conflict (workspace_id) do update set mentor_uid = excluded.mentor_uid, updated_at = now(), updated_by = me;
  if v_uid is not null and v_uid is distinct from v_prev and v_uid <> me then
    perform public.intern_notify(p_workspace, v_uid, me, '',
      'intern-mentor-' || public.intern_new_id(),
      'Вы — ответственный за стажёров',
      'Owner поручил вам стажёров: задания, проверка и оценки — в разделе «Стажёры».',
      '/interns');
  end if;
  return jsonb_build_object('mentorUid', v_uid);
end;
$$;
revoke all on function public.intern_set_mentor(text, text) from public, anon, authenticated;
grant execute on function public.intern_set_mentor(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Общие инструкции для всех стажёров.
-- ---------------------------------------------------------------------
create or replace function public.intern_set_general(p_workspace text, p_text text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_text text := coalesce(p_text, '');
begin
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(p_workspace) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
  if length(v_text) > 50000 then
    raise exception 'interns: too long' using errcode = '22023';
  end if;
  insert into public.intern_config as c (workspace_id, general, general_updated_at, updated_at, updated_by)
  values (p_workspace, v_text, now(), now(), me)
  on conflict (workspace_id) do update set general = excluded.general, general_updated_at = now(), updated_at = now(), updated_by = me;
  return jsonb_build_object('general', v_text, 'generalUpdatedAt', public.intern_ms(now()));
end;
$$;
revoke all on function public.intern_set_general(text, text) from public, anon, authenticated;
grant execute on function public.intern_set_general(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Новый стажёр: имя → запись с кодом приглашения.
-- ---------------------------------------------------------------------
create or replace function public.intern_add(p_workspace text, p_name text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_name text := trim(coalesce(p_name, ''));
  r public.interns;
begin
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(p_workspace) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
  if v_name = '' then
    raise exception 'interns: name required' using errcode = '22023';
  end if;
  if length(v_name) > 80 then
    raise exception 'interns: too long' using errcode = '22023';
  end if;
  if (select count(*) from public.interns i where i.workspace_id = p_workspace and not i.archived) >= 300 then
    raise exception 'interns: too many interns' using errcode = '22023';
  end if;
  insert into public.interns (workspace_id, id, name, code, created_by)
  values (p_workspace, public.intern_new_id(), v_name, public.intern_new_code(), me)
  returning * into r;
  return public.intern_json(r);
end;
$$;
revoke all on function public.intern_add(text, text) from public, anon, authenticated;
grant execute on function public.intern_add(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Правка стажёра: rename (p_value — имя), archive, restore, reset (новый код,
-- аккаунт отвязывается — войти заново по новому коду).
-- ---------------------------------------------------------------------
create or replace function public.intern_manage(p_workspace text, p_id text, p_action text, p_value text default null) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_name text := trim(coalesce(p_value, ''));
  r public.interns;
begin
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(p_workspace) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
  select * into r from public.interns i where i.workspace_id = p_workspace and i.id = p_id for update;
  if not found then
    raise exception 'interns: intern not found' using errcode = 'P0002';
  end if;
  if p_action = 'rename' then
    if v_name = '' then
      raise exception 'interns: name required' using errcode = '22023';
    end if;
    if length(v_name) > 80 then
      raise exception 'interns: too long' using errcode = '22023';
    end if;
    update public.interns set name = v_name where workspace_id = p_workspace and id = p_id returning * into r;
  elsif p_action = 'archive' then
    update public.interns set archived = true where workspace_id = p_workspace and id = p_id returning * into r;
    -- Открытое задание у ушедшего стажёра не должно висеть «на проверке».
    update public.intern_tasks set status = 'cancelled'
    where workspace_id = p_workspace and intern_id = p_id and status in ('active', 'submitted');
  elsif p_action = 'restore' then
    update public.interns set archived = false where workspace_id = p_workspace and id = p_id returning * into r;
  elsif p_action = 'reset' then
    update public.interns set code = public.intern_new_code(), uid = null, account_email = null, account_name = null, joined_at = null
    where workspace_id = p_workspace and id = p_id returning * into r;
  else
    raise exception 'interns: bad action' using errcode = '22023';
  end if;
  return public.intern_json(r);
end;
$$;
revoke all on function public.intern_manage(text, text, text, text) from public, anon, authenticated;
grant execute on function public.intern_manage(text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Выдать задание: этап, сценарий, инструкция. Одно открытое на стажёра.
-- ---------------------------------------------------------------------
create or replace function public.intern_give(p_workspace text, p_intern text, p_stage text, p_scenario text, p_instructions text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  i public.interns;
  t public.intern_tasks;
  v_scenario text := trim(coalesce(p_scenario, ''));
  v_instructions text := trim(coalesce(p_instructions, ''));
begin
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(p_workspace) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
  if p_stage is null or p_stage not in ('base', 'premium', 'ultima', 'econom') then
    raise exception 'interns: bad stage' using errcode = '22023';
  end if;
  if v_scenario = '' then
    raise exception 'interns: scenario required' using errcode = '22023';
  end if;
  -- Сценарий бывает длинным (премиальный — до 40 тыс. знаков).
  if length(v_scenario) > 100000 or length(v_instructions) > 50000 then
    raise exception 'interns: too long' using errcode = '22023';
  end if;
  select * into i from public.interns x where x.workspace_id = p_workspace and x.id = p_intern for update;
  if not found then
    raise exception 'interns: intern not found' using errcode = 'P0002';
  end if;
  if i.archived then
    raise exception 'interns: intern archived' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.intern_tasks x
    where x.workspace_id = p_workspace and x.intern_id = p_intern and x.status in ('active', 'submitted')
  ) then
    raise exception 'interns: task already open' using errcode = '22023';
  end if;
  if (select count(*) from public.intern_tasks x where x.workspace_id = p_workspace and x.intern_id = p_intern) >= 300 then
    raise exception 'interns: too many tasks' using errcode = '22023';
  end if;
  insert into public.intern_tasks (workspace_id, id, intern_id, stage, scenario, instructions, issued_by)
  values (p_workspace, public.intern_new_id(), p_intern, p_stage, v_scenario, v_instructions, me)
  returning * into t;
  return public.intern_task_json(t);
end;
$$;
revoke all on function public.intern_give(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.intern_give(text, text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Проверка: оценить 1–10 (задание закрывается) или вернуть на доработку.
-- ---------------------------------------------------------------------
create or replace function public.intern_grade(p_workspace text, p_task text, p_score integer, p_review text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  t public.intern_tasks;
  v_review text := trim(coalesce(p_review, ''));
begin
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(p_workspace) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
  if p_score is null or p_score < 1 or p_score > 10 then
    raise exception 'interns: bad score' using errcode = '22023';
  end if;
  if length(v_review) > 4000 then
    raise exception 'interns: too long' using errcode = '22023';
  end if;
  select * into t from public.intern_tasks x where x.workspace_id = p_workspace and x.id = p_task for update;
  if not found then
    raise exception 'interns: task not found' using errcode = 'P0002';
  end if;
  if t.status <> 'submitted' then
    raise exception 'interns: task not submitted' using errcode = '22023';
  end if;
  update public.intern_tasks set
    status = 'graded', score = p_score, review = nullif(v_review, ''), graded_at = now(), graded_by = me
  where workspace_id = p_workspace and id = p_task
  returning * into t;
  return public.intern_task_json(t);
end;
$$;
revoke all on function public.intern_grade(text, text, integer, text) from public, anon, authenticated;
grant execute on function public.intern_grade(text, text, integer, text) to anon, authenticated;

create or replace function public.intern_return(p_workspace text, p_task text, p_note text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  t public.intern_tasks;
  v_note text := trim(coalesce(p_note, ''));
begin
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(p_workspace) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
  if v_note = '' then
    raise exception 'interns: note required' using errcode = '22023';
  end if;
  if length(v_note) > 4000 then
    raise exception 'interns: too long' using errcode = '22023';
  end if;
  select * into t from public.intern_tasks x where x.workspace_id = p_workspace and x.id = p_task for update;
  if not found then
    raise exception 'interns: task not found' using errcode = 'P0002';
  end if;
  if t.status <> 'submitted' then
    raise exception 'interns: task not submitted' using errcode = '22023';
  end if;
  update public.intern_tasks set
    status = 'active', return_note = v_note, returned_at = now(), returns = returns + 1
  where workspace_id = p_workspace and id = p_task
  returning * into t;
  return public.intern_task_json(t);
end;
$$;
revoke all on function public.intern_return(text, text, text) from public, anon, authenticated;
grant execute on function public.intern_return(text, text, text) to anon, authenticated;

-- Отменить открытое задание (выдано по ошибке). В истории остаётся «отменено».
create or replace function public.intern_cancel(p_workspace text, p_task text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  t public.intern_tasks;
begin
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(p_workspace) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
  select * into t from public.intern_tasks x where x.workspace_id = p_workspace and x.id = p_task for update;
  if not found then
    raise exception 'interns: task not found' using errcode = 'P0002';
  end if;
  if t.status not in ('active', 'submitted') then
    raise exception 'interns: task closed' using errcode = '22023';
  end if;
  update public.intern_tasks set status = 'cancelled'
  where workspace_id = p_workspace and id = p_task
  returning * into t;
  return public.intern_task_json(t);
end;
$$;
revoke all on function public.intern_cancel(text, text) from public, anon, authenticated;
grant execute on function public.intern_cancel(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Инструкция этапа (памятка, промпты) — видят стажёры на заданиях этапа.
-- ---------------------------------------------------------------------
create or replace function public.intern_set_stage_note(p_workspace text, p_stage text, p_text text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_text text := coalesce(p_text, '');
  v_notes jsonb;
begin
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(p_workspace) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
  if p_stage is null or p_stage not in ('base', 'premium', 'ultima', 'econom') then
    raise exception 'interns: bad stage' using errcode = '22023';
  end if;
  if length(v_text) > 100000 then
    raise exception 'interns: too long' using errcode = '22023';
  end if;
  insert into public.intern_config as c (workspace_id, stage_notes, updated_at, updated_by)
  values (p_workspace, jsonb_build_object(p_stage, v_text), now(), me)
  on conflict (workspace_id) do update
    set stage_notes = coalesce(c.stage_notes, '{}'::jsonb) || jsonb_build_object(p_stage, v_text),
        updated_at = now(), updated_by = me
  returning c.stage_notes into v_notes;
  return v_notes;
end;
$$;
revoke all on function public.intern_set_stage_note(text, text, text) from public, anon, authenticated;
grant execute on function public.intern_set_stage_note(text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Библиотека заданий: сохранить (p_id = null — новое) и удалить (мягко).
-- ---------------------------------------------------------------------
create or replace function public.intern_template_save(
  p_workspace text, p_id text, p_stage text, p_title text, p_scenario text, p_instructions text
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_title text := trim(coalesce(p_title, ''));
  v_scenario text := trim(coalesce(p_scenario, ''));
  v_instructions text := trim(coalesce(p_instructions, ''));
  t public.intern_templates;
begin
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(p_workspace) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
  if p_stage is null or p_stage not in ('base', 'premium', 'ultima', 'econom') then
    raise exception 'interns: bad stage' using errcode = '22023';
  end if;
  if v_title = '' then
    raise exception 'interns: title required' using errcode = '22023';
  end if;
  if v_scenario = '' then
    raise exception 'interns: scenario required' using errcode = '22023';
  end if;
  if length(v_title) > 200 or length(v_scenario) > 100000 or length(v_instructions) > 50000 then
    raise exception 'interns: too long' using errcode = '22023';
  end if;
  if p_id is null or p_id = '' then
    if (select count(*) from public.intern_templates x where x.workspace_id = p_workspace and not x.deleted) >= 300 then
      raise exception 'interns: too many templates' using errcode = '22023';
    end if;
    insert into public.intern_templates (workspace_id, id, stage, title, scenario, instructions, updated_by)
    values (p_workspace, public.intern_new_id(), p_stage, v_title, v_scenario, v_instructions, me)
    returning * into t;
  else
    update public.intern_templates set
      stage = p_stage, title = v_title, scenario = v_scenario, instructions = v_instructions,
      updated_at = now(), updated_by = me
    where workspace_id = p_workspace and id = p_id and not deleted
    returning * into t;
    if not found then
      raise exception 'interns: template not found' using errcode = 'P0002';
    end if;
  end if;
  return jsonb_build_object('id', t.id, 'stage', t.stage, 'title', t.title, 'scenario', t.scenario,
    'instructions', t.instructions, 'updatedAt', public.intern_ms(t.updated_at));
end;
$$;
revoke all on function public.intern_template_save(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.intern_template_save(text, text, text, text, text, text) to anon, authenticated;

create or replace function public.intern_template_delete(p_workspace text, p_id text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(p_workspace) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
  update public.intern_templates set deleted = true, scenario = '', instructions = '', updated_at = now(), updated_by = public.rows_uid()
  where workspace_id = p_workspace and id = p_id and not deleted;
  if not found then
    raise exception 'interns: template not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('id', p_id);
end;
$$;
revoke all on function public.intern_template_delete(text, text) from public, anon, authenticated;
grant execute on function public.intern_template_delete(text, text) to anon, authenticated;

-- =====================================================================
-- Сторона стажёра.
-- =====================================================================

-- Вход по коду приглашения. Ошибки кода — ответом { ok: false, reason }, а не
-- исключением: иначе откатилась бы и запись о неверной попытке.
create or replace function public.intern_join(p_code text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  r public.interns;
begin
  if me is null then
    raise exception 'interns: sign in first' using errcode = '42501';
  end if;
  delete from public.intern_join_fails f where f.uid = me and f.at < now() - interval '1 day';
  if (select count(*) from public.intern_join_fails f where f.uid = me and f.at > now() - interval '1 hour') >= 20 then
    return jsonb_build_object('ok', false, 'reason', 'too many');
  end if;
  select * into r from public.interns i where i.code = v_code for update;
  if not found or length(v_code) <> 8 then
    insert into public.intern_join_fails (uid) values (me);
    return jsonb_build_object('ok', false, 'reason', 'bad code');
  end if;
  if r.archived then
    return jsonb_build_object('ok', false, 'reason', 'archived');
  end if;
  if not public.intern_tenant_active(r.workspace_id) then
    return jsonb_build_object('ok', false, 'reason', 'suspended');
  end if;
  if r.uid is not null and r.uid <> me then
    return jsonb_build_object('ok', false, 'reason', 'code used');
  end if;
  if r.uid is null then
    if exists (select 1 from public.interns i where i.workspace_id = r.workspace_id and i.uid = me) then
      return jsonb_build_object('ok', false, 'reason', 'already intern');
    end if;
    update public.interns set
      uid = me,
      account_email = left(nullif(auth.jwt() ->> 'email', ''), 200),
      account_name = left(nullif(auth.jwt() ->> 'name', ''), 200),
      joined_at = now(),
      last_seen_at = now()
    where workspace_id = r.workspace_id and id = r.id
    returning * into r;
    perform public.intern_notify(r.workspace_id, public.intern_reviewer(r.workspace_id), me, r.name,
      'intern-join-' || r.id || '-' || public.intern_new_id(),
      'Стажёр вошёл в кабинет',
      r.name || ' вошёл по приглашению и ждёт первое задание.',
      '/interns?i=' || r.id);
  end if;
  return jsonb_build_object('ok', true, 'workspaceId', r.workspace_id, 'internId', r.id);
end;
$$;
revoke all on function public.intern_join(text) from public, anon, authenticated;
grant execute on function public.intern_join(text) to anon, authenticated;

-- Мой кабинет: записи стажёра этого аккаунта (обычно одна) с заданиями и
-- общими инструкциями. Отмечает «был в сети» не чаще раза в 2 минуты.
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
        'archived', true
      ) else jsonb_build_object(
        'workspaceId', i.workspace_id,
        'workspaceName', coalesce(w.name, ''),
        'internId', i.id,
        'name', i.name,
        'archived', false,
        'joinedAt', public.intern_ms(i.joined_at),
        'general', coalesce(c.general, ''),
        'generalUpdatedAt', public.intern_ms(c.general_updated_at),
        'stageNotes', coalesce(c.stage_notes, '{}'::jsonb),
        'tasks', (
          select coalesce(jsonb_agg(public.intern_task_json(t) - array['issuedBy', 'gradedBy'] order by t.issued_at, t.id), '[]'::jsonb)
          from public.intern_tasks t
          where t.workspace_id = i.workspace_id and t.intern_id = i.id and t.status <> 'cancelled'
        )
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

-- «Я закончил»: задание уходит на проверку, ответственному — уведомление.
create or replace function public.intern_submit(p_workspace text, p_task text, p_link text, p_note text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  t public.intern_tasks;
  i public.interns;
  v_link text := nullif(trim(coalesce(p_link, '')), '');
  v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if me is null then
    raise exception 'interns: sign in first' using errcode = '42501';
  end if;
  select * into t from public.intern_tasks x where x.workspace_id = p_workspace and x.id = p_task for update;
  if not found then
    raise exception 'interns: task not found' using errcode = 'P0002';
  end if;
  select * into i from public.interns x where x.workspace_id = p_workspace and x.id = t.intern_id;
  if i.uid is distinct from me then
    raise exception 'interns: not your task' using errcode = '42501';
  end if;
  if i.archived then
    raise exception 'interns: intern archived' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(p_workspace) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
  if t.status <> 'active' then
    raise exception 'interns: task not active' using errcode = '22023';
  end if;
  if v_link is not null and (length(v_link) > 1000 or v_link !~* '^https?://[^\s]+$') then
    raise exception 'interns: bad link' using errcode = '22023';
  end if;
  if length(coalesce(v_note, '')) > 4000 then
    raise exception 'interns: too long' using errcode = '22023';
  end if;
  update public.intern_tasks set
    status = 'submitted', submitted_at = now(), submit_link = v_link, submit_note = v_note
  where workspace_id = p_workspace and id = p_task
  returning * into t;
  update public.interns set last_seen_at = now() where workspace_id = p_workspace and id = i.id;
  perform public.intern_notify(p_workspace, public.intern_reviewer(p_workspace), me, i.name,
    -- Номер круга (после каждой доработки — новое уведомление); повтор того же
    -- вызова дубля не даёт.
    'intern-done-' || t.id || '-' || t.returns,
    'Стажёр закончил задание',
    i.name || ' — «' || public.intern_stage_label(t.stage) || '» готово. Проверьте и поставьте оценку.',
    '/interns?i=' || i.id);
  return public.intern_task_json(t) - array['issuedBy', 'gradedBy'];
end;
$$;
revoke all on function public.intern_submit(text, text, text, text) from public, anon, authenticated;
grant execute on function public.intern_submit(text, text, text, text) to anon, authenticated;
