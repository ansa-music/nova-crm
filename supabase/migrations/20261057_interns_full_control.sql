-- =====================================================================
-- Nova CRM — «Стажёры»: полный контроль ответственного (14.11.2026,
-- продолжение 20261055 / 20261056).
--
-- Просьба: «дай ответственному полный контроль и полное изменение раздела
-- стажёры». Раньше ответственного назначал только Owner, а выданное задание,
-- поставленную оценку и историю нельзя было поменять. Теперь ответственный
-- (как и Owner):
--   • передаёт роль ответственного другому участнику (intern_set_mentor);
--     создателю — уведомление, если передал не он сам;
--   • правит выданное задание: этап, сценарий, инструкцию (intern_task_edit);
--   • меняет поставленную оценку и комментарий (intern_regrade);
--   • возвращает оценённое задание в работу с комментарием (intern_reopen);
--   • удаляет запись из истории (intern_task_delete) и стажёра совсем
--     (intern_delete — вместе с его заданиями; участника компании, если
--     стажёра уже взяли в команду, это не трогает).
--
-- Скрипт повторяемый. Правки функций стажёров — здесь или новее.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Ответственный: назначает Owner ИЛИ сам ответственный передаёт роль.
-- ---------------------------------------------------------------------
create or replace function public.intern_set_mentor(p_workspace text, p_uid text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_uid text := nullif(trim(coalesce(p_uid, '')), '');
  v_prev text;
  v_owner boolean := coalesce(public.rows_is_owner(p_workspace), false);
  v_creator text;
begin
  if me is null or not (v_owner or public.intern_is_mentor(p_workspace)) then
    raise exception 'interns: not staff' using errcode = '42501';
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
      'Вам поручили стажёров: задания, проверка и оценки — в разделе «Стажёры».',
      '/interns');
  end if;
  -- Роль передал не Owner — создателю знать, кто теперь ведёт стажёров.
  if not v_owner and v_uid is distinct from v_prev then
    select w.owner_id into v_creator from public.rows_workspaces w where w.workspace_id = p_workspace;
    if v_creator is not null and v_creator <> me then
      perform public.intern_notify(p_workspace, v_creator, me, '',
        'intern-mentor-moved-' || public.intern_new_id(),
        'Ответственный за стажёров сменился',
        case when v_uid is null then 'Ответственный снял себя с роли — стажёров пока ведёте вы.'
             else 'Роль ответственного за стажёров передана другому участнику.' end,
        '/interns');
    end if;
  end if;
  return jsonb_build_object('mentorUid', v_uid);
end;
$$;
revoke all on function public.intern_set_mentor(text, text) from public, anon, authenticated;
grant execute on function public.intern_set_mentor(text, text) to anon, authenticated;

-- Общая проверка «веду отдел и компания действует» для правок ниже.
create or replace function public.intern_assert_staff(ws text) returns void
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if not public.intern_is_staff(ws) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(ws) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.intern_assert_staff(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Правка выданного задания (кроме отменённого): этап, сценарий, инструкция.
-- ---------------------------------------------------------------------
create or replace function public.intern_task_edit(p_workspace text, p_task text, p_stage text, p_scenario text, p_instructions text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  t public.intern_tasks;
  v_scenario text := trim(coalesce(p_scenario, ''));
  v_instructions text := trim(coalesce(p_instructions, ''));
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
  select * into t from public.intern_tasks x where x.workspace_id = p_workspace and x.id = p_task for update;
  if not found then
    raise exception 'interns: task not found' using errcode = 'P0002';
  end if;
  if t.status = 'cancelled' then
    raise exception 'interns: task closed' using errcode = '22023';
  end if;
  update public.intern_tasks set stage = p_stage, scenario = v_scenario, instructions = v_instructions
  where workspace_id = p_workspace and id = p_task
  returning * into t;
  return public.intern_task_json(t);
end;
$$;
revoke all on function public.intern_task_edit(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.intern_task_edit(text, text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Изменить поставленную оценку и комментарий.
-- ---------------------------------------------------------------------
create or replace function public.intern_regrade(p_workspace text, p_task text, p_score integer, p_review text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  t public.intern_tasks;
  v_review text := trim(coalesce(p_review, ''));
begin
  perform public.intern_assert_staff(p_workspace);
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
  if t.status <> 'graded' then
    raise exception 'interns: task not graded' using errcode = '22023';
  end if;
  update public.intern_tasks set score = p_score, review = nullif(v_review, ''), graded_by = me
  where workspace_id = p_workspace and id = p_task
  returning * into t;
  return public.intern_task_json(t);
end;
$$;
revoke all on function public.intern_regrade(text, text, integer, text) from public, anon, authenticated;
grant execute on function public.intern_regrade(text, text, integer, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Вернуть оценённое задание в работу (оценка снимается, комментарий —
-- стажёру над заданием). Только если у стажёра нет другого открытого.
-- ---------------------------------------------------------------------
create or replace function public.intern_reopen(p_workspace text, p_task text, p_note text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  t public.intern_tasks;
  i public.interns;
  v_note text := trim(coalesce(p_note, ''));
begin
  perform public.intern_assert_staff(p_workspace);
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
  if t.status <> 'graded' then
    raise exception 'interns: task not graded' using errcode = '22023';
  end if;
  select * into i from public.interns x where x.workspace_id = p_workspace and x.id = t.intern_id for update;
  if i.archived then
    raise exception 'interns: intern archived' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.intern_tasks x
    where x.workspace_id = p_workspace and x.intern_id = t.intern_id and x.status in ('active', 'submitted')
  ) then
    raise exception 'interns: task already open' using errcode = '22023';
  end if;
  update public.intern_tasks set
    status = 'active', score = null, review = null, graded_at = null, graded_by = null,
    return_note = v_note, returned_at = now(), returns = returns + 1
  where workspace_id = p_workspace and id = p_task
  returning * into t;
  return public.intern_task_json(t);
end;
$$;
revoke all on function public.intern_reopen(text, text, text) from public, anon, authenticated;
grant execute on function public.intern_reopen(text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Удалить запись из истории (любое задание стажёра).
-- ---------------------------------------------------------------------
create or replace function public.intern_task_delete(p_workspace text, p_task text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  perform public.intern_assert_staff(p_workspace);
  delete from public.intern_tasks where workspace_id = p_workspace and id = p_task;
  if not found then
    raise exception 'interns: task not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('id', p_task);
end;
$$;
revoke all on function public.intern_task_delete(text, text) from public, anon, authenticated;
grant execute on function public.intern_task_delete(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Удалить стажёра совсем — вместе с заданиями (FK on delete cascade).
-- Участника компании (если стажёра уже взяли в команду) не трогает.
-- ---------------------------------------------------------------------
create or replace function public.intern_delete(p_workspace text, p_id text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  perform public.intern_assert_staff(p_workspace);
  delete from public.interns where workspace_id = p_workspace and id = p_id;
  if not found then
    raise exception 'interns: intern not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('id', p_id);
end;
$$;
revoke all on function public.intern_delete(text, text) from public, anon, authenticated;
grant execute on function public.intern_delete(text, text) to anon, authenticated;
