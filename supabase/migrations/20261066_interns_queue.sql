-- =====================================================================
-- Nova CRM — «Стажёры»: очередь заданий (13.12.2026, продолжение
-- 20261055 / 20261056 / 20261057).
--
-- Просьба: «ответственный должен делать всё что угодно — добавлять и удалять
-- задания». Раньше второе задание добавить было нельзя, пока не проверено
-- первое («у стажёра уже есть открытое задание»), а не вошедшему стажёру —
-- никакое. Теперь:
--   • intern_add_task — добавить задание в любой момент. Открытого нет и вход
--     подтверждён — выдаётся сразу, иначе встаёт в очередь (status 'queued');
--   • очередь двигается сама: задание оценено, отменено или удалено, вход
--     подтверждён, стажёр возвращён из архива — первое из очереди выдаётся;
--   • intern_task_first — поставить задание очереди первым;
--   • стажёр задания очереди не видит (intern_me), только сколько их впереди.
-- Правка и удаление заданий очереди — прежние intern_task_edit и
-- intern_task_delete: они смотрят только на «отменено».
--
-- Скрипт повторяемый. Правки функций стажёров — здесь или новее.
-- =====================================================================

alter table public.intern_tasks drop constraint if exists intern_tasks_status_check;
alter table public.intern_tasks add constraint intern_tasks_status_check
  check (status in ('queued', 'active', 'submitted', 'graded', 'cancelled'));

-- ---------------------------------------------------------------------
-- Выдать первое задание очереди, если у стажёра нет открытого.
-- ---------------------------------------------------------------------
create or replace function public.intern_queue_advance(ws text, p_intern text) returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  i public.interns;
  v_id text;
begin
  -- Замок на стажёра: две правки разом не выдадут два задания.
  select * into i from public.interns x where x.workspace_id = ws and x.id = p_intern for update;
  if not found or i.archived or i.uid is null or i.approved_at is null then
    return;
  end if;
  if exists (
    select 1 from public.intern_tasks x
    where x.workspace_id = ws and x.intern_id = p_intern and x.status in ('active', 'submitted')
  ) then
    return;
  end if;
  select x.id into v_id from public.intern_tasks x
  where x.workspace_id = ws and x.intern_id = p_intern and x.status = 'queued'
  order by x.issued_at, x.id limit 1;
  if v_id is null then
    return;
  end if;
  update public.intern_tasks set status = 'active', issued_at = now()
  where workspace_id = ws and id = v_id;
end;
$$;
revoke all on function public.intern_queue_advance(text, text) from public, anon, authenticated;

create or replace function public.intern_tasks_queue_tg() returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if old.status in ('active', 'submitted') then
      perform public.intern_queue_advance(old.workspace_id, old.intern_id);
    end if;
  elsif new.status in ('graded', 'cancelled') and old.status in ('active', 'submitted') then
    perform public.intern_queue_advance(new.workspace_id, new.intern_id);
  end if;
  return null;
end;
$$;
revoke all on function public.intern_tasks_queue_tg() from public, anon, authenticated;
drop trigger if exists intern_tasks_queue on public.intern_tasks;
create trigger intern_tasks_queue after update of status or delete on public.intern_tasks
  for each row execute function public.intern_tasks_queue_tg();

-- Подтвердили вход или вернули из архива — выдать то, что ждало в очереди.
create or replace function public.interns_queue_tg() returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if (new.approved_at is not null and old.approved_at is null) or (old.archived and not new.archived) then
    perform public.intern_queue_advance(new.workspace_id, new.id);
  end if;
  return null;
end;
$$;
revoke all on function public.interns_queue_tg() from public, anon, authenticated;
drop trigger if exists interns_queue on public.interns;
create trigger interns_queue after update of approved_at, archived on public.interns
  for each row execute function public.interns_queue_tg();

-- ---------------------------------------------------------------------
-- Добавить задание в любой момент: сразу или в очередь.
-- ---------------------------------------------------------------------
create or replace function public.intern_add_task(
  p_workspace text, p_intern text, p_stage text, p_scenario text, p_instructions text
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  i public.interns;
  t public.intern_tasks;
  v_scenario text := trim(coalesce(p_scenario, ''));
  v_instructions text := trim(coalesce(p_instructions, ''));
  v_now boolean;
begin
  perform public.intern_assert_staff(p_workspace);
  if p_stage is null or p_stage not in ('base', 'premium', 'ultima', 'econom') then
    raise exception 'interns: bad stage' using errcode = '22023';
  end if;
  if v_scenario = '' then
    raise exception 'interns: scenario required' using errcode = '22023';
  end if;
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
  if (select count(*) from public.intern_tasks x where x.workspace_id = p_workspace and x.intern_id = p_intern) >= 300 then
    raise exception 'interns: too many tasks' using errcode = '22023';
  end if;
  v_now := i.uid is not null and i.approved_at is not null and not exists (
    select 1 from public.intern_tasks x
    where x.workspace_id = p_workspace and x.intern_id = p_intern and x.status in ('queued', 'active', 'submitted')
  );
  insert into public.intern_tasks (workspace_id, id, intern_id, stage, scenario, instructions, issued_by, status, issued_at)
  values (p_workspace, public.intern_new_id(), p_intern, p_stage, v_scenario, v_instructions, me,
    case when v_now then 'active' else 'queued' end, clock_timestamp())
  returning * into t;
  return public.intern_task_json(t);
end;
$$;
revoke all on function public.intern_add_task(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.intern_add_task(text, text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Поставить задание очереди первым.
-- ---------------------------------------------------------------------
create or replace function public.intern_task_first(p_workspace text, p_task text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  t public.intern_tasks;
begin
  perform public.intern_assert_staff(p_workspace);
  select * into t from public.intern_tasks x where x.workspace_id = p_workspace and x.id = p_task for update;
  if not found then
    raise exception 'interns: task not found' using errcode = 'P0002';
  end if;
  if t.status <> 'queued' then
    raise exception 'interns: task not queued' using errcode = '22023';
  end if;
  update public.intern_tasks set issued_at = (
    select min(x.issued_at) - interval '1 second' from public.intern_tasks x
    where x.workspace_id = p_workspace and x.intern_id = t.intern_id and x.status = 'queued'
  )
  where workspace_id = p_workspace and id = p_task
  returning * into t;
  return public.intern_task_json(t);
end;
$$;
revoke all on function public.intern_task_first(text, text) from public, anon, authenticated;
grant execute on function public.intern_task_first(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Кабинет стажёра: полная копия из 20261056, но задания очереди не отдаются —
-- только их число (queued).
-- ---------------------------------------------------------------------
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
        'promoted', i.promoted_at is not null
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
        'stageNotes', coalesce(c.stage_notes, '{}'::jsonb),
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
