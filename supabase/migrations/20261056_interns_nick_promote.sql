-- =====================================================================
-- Nova CRM — «Стажёры»: ник при подтверждении входа и «Взять в команду»
-- (14.11.2026, продолжение 20261055_interns.sql).
--
-- Просьба: «чтобы стажёру сразу ответственный или Owner давал ник при
-- подтверждении захода, а после, если всё нормально, ответственный мог сделать
-- стажёра официальным сотрудником — открыть стол и дать доступ к заказам».
--
--   • Вход по коду теперь только ПРИВЯЗЫВАЕТ аккаунт: стажёр ждёт, пока
--     ответственный или Owner подтвердит вход и даст ник (intern_approve).
--     Без подтверждения задание не выдать и не сдать.
--   • «Взять в команду» (intern_promote) — ответственный или Owner: стажёр
--     становится участником компании с ролью «Технарь» и своим ником — та же
--     запись участника, что делает core_approve_join (копию прав rows_members
--     ведёт триггер). Роль — ТОЛЬКО Технарь, только этот стажёр, предел мест и
--     «ник уже у другого» проверяются как при одобрении заявки. Стол технарь
--     заводит сам («Новый стол», один свой стол), заказы ему открыты ролью.
--     Работает, когда участники компании уже в Supabase (meta/imported_member).
--
-- Скрипт повторяемый. Правки функций стажёров — здесь или новее.
-- =====================================================================

alter table public.interns add column if not exists nick text;
alter table public.interns add column if not exists approved_at timestamptz;
alter table public.interns add column if not exists approved_by text;
alter table public.interns add column if not exists promoted_at timestamptz;
alter table public.interns add column if not exists promoted_by text;

create or replace function public.intern_json(i public.interns) returns jsonb
language sql stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', i.id,
    'name', i.name,
    'nick', i.nick,
    'code', i.code,
    'uid', i.uid,
    'accountEmail', i.account_email,
    'accountName', i.account_name,
    'archived', i.archived,
    'createdAt', public.intern_ms(i.created_at),
    'joinedAt', public.intern_ms(i.joined_at),
    'approvedAt', public.intern_ms(i.approved_at),
    'promotedAt', public.intern_ms(i.promoted_at),
    'lastSeenAt', public.intern_ms(i.last_seen_at),
    'tasks', public.intern_tasks_json(i.workspace_id, i.id)
  )
$$;
revoke all on function public.intern_json(public.interns) from public, anon, authenticated;

-- Меню: «ждут вас» = сданные работы + вошедшие, но не подтверждённые.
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
    ) + (
      select count(*) from public.interns i
      where i.workspace_id = p_workspace and not i.archived and i.uid is not null and i.approved_at is null
    )
  );
end;
$$;
revoke all on function public.intern_nav(text) from public, anon, authenticated;
grant execute on function public.intern_nav(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Подтвердить вход и дать ник (повторно — сменить ник).
-- ---------------------------------------------------------------------
create or replace function public.intern_approve(p_workspace text, p_id text, p_nick text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_nick text := btrim(coalesce(p_nick, ''));
  r public.interns;
begin
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(p_workspace) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
  if v_nick = '' then
    raise exception 'interns: nick required' using errcode = '22023';
  end if;
  -- Как у ников участников (core_nick_resolve режет до 32).
  if length(v_nick) > 32 then
    raise exception 'interns: nick too long' using errcode = '22023';
  end if;
  select * into r from public.interns i where i.workspace_id = p_workspace and i.id = p_id for update;
  if not found then
    raise exception 'interns: intern not found' using errcode = 'P0002';
  end if;
  if r.archived then
    raise exception 'interns: intern archived' using errcode = '22023';
  end if;
  if r.uid is null then
    raise exception 'interns: not joined' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.interns i
    where i.workspace_id = p_workspace and i.id <> p_id and not i.archived and lower(btrim(coalesce(i.nick, ''))) = lower(v_nick)
  ) then
    raise exception 'interns: nick taken by intern' using errcode = '23505';
  end if;
  update public.interns set
    nick = v_nick,
    approved_at = coalesce(approved_at, now()),
    approved_by = coalesce(approved_by, me)
  where workspace_id = p_workspace and id = p_id
  returning * into r;
  return public.intern_json(r);
end;
$$;
revoke all on function public.intern_approve(text, text, text) from public, anon, authenticated;
grant execute on function public.intern_approve(text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Правка стажёра: «новый код» теперь требует подтверждения заново.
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
  if r.promoted_at is not null and p_action in ('restore', 'reset') then
    raise exception 'interns: already promoted' using errcode = '22023';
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
    update public.intern_tasks set status = 'cancelled'
    where workspace_id = p_workspace and intern_id = p_id and status in ('active', 'submitted');
  elsif p_action = 'restore' then
    update public.interns set archived = false where workspace_id = p_workspace and id = p_id returning * into r;
  elsif p_action = 'reset' then
    update public.interns set
      code = public.intern_new_code(), uid = null, account_email = null, account_name = null, joined_at = null,
      approved_at = null, approved_by = null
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
-- Выдать задание — только подтверждённому стажёру.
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
  if i.uid is null or i.approved_at is null then
    raise exception 'interns: not approved' using errcode = '22023';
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
-- Вход по коду: уведомление просит подтвердить и дать ник.
-- ---------------------------------------------------------------------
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
      'Стажёр вошёл — подтвердите и дайте ник',
      r.name || coalesce(' (' || r.account_email || ')', '') || ' вошёл по приглашению. Подтвердите вход и дайте ник — после этого можно выдавать задания.',
      '/interns?i=' || r.id);
  end if;
  return jsonb_build_object('ok', true, 'workspaceId', r.workspace_id, 'internId', r.id);
end;
$$;
revoke all on function public.intern_join(text) from public, anon, authenticated;
grant execute on function public.intern_join(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Кабинет: подтверждён ли вход, ник, взят ли в команду.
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
        'tasks', case when i.approved_at is null then '[]'::jsonb else (
          select coalesce(jsonb_agg(public.intern_task_json(t) - array['issuedBy', 'gradedBy'] order by t.issued_at, t.id), '[]'::jsonb)
          from public.intern_tasks t
          where t.workspace_id = i.workspace_id and t.intern_id = i.id and t.status <> 'cancelled'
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

-- «Я закончил» — только подтверждённый стажёр (после «нового кода» новый
-- аккаунт не сдаёт чужое задание до подтверждения).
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
  if i.approved_at is null then
    raise exception 'interns: not approved' using errcode = '42501';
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
  perform public.intern_notify(p_workspace, public.intern_reviewer(p_workspace), me, coalesce(i.nick, i.name),
    'intern-done-' || t.id || '-' || t.returns,
    'Стажёр закончил задание',
    coalesce(i.nick, i.name) || ' — «' || public.intern_stage_label(t.stage) || '» готово. Проверьте и поставьте оценку.',
    '/interns?i=' || i.id);
  return public.intern_task_json(t) - array['issuedBy', 'gradedBy'];
end;
$$;
revoke all on function public.intern_submit(text, text, text, text) from public, anon, authenticated;
grant execute on function public.intern_submit(text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- «Взять в команду»: стажёр → участник компании, роль Технарь, его ник.
-- ---------------------------------------------------------------------
create or replace function public.intern_promote(p_workspace text, p_id text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  i public.interns;
  v_ws public.core_docs%rowtype;
  meta record;
  r jsonb;
  v_opt jsonb;
  taken record;
  v_member jsonb;
  v_email text;
  v_owner text;
  now_ms bigint := (extract(epoch from now()) * 1000)::bigint;
begin
  if not public.intern_is_staff(p_workspace) then
    raise exception 'interns: not staff' using errcode = '42501';
  end if;
  if not public.intern_tenant_active(p_workspace)
     or p_workspace not in (select public.rows_writable_workspaces()) then
    raise exception 'interns: suspended' using errcode = '42501';
  end if;
  select * into i from public.interns x where x.workspace_id = p_workspace and x.id = p_id for update;
  if not found then
    raise exception 'interns: intern not found' using errcode = 'P0002';
  end if;
  if i.promoted_at is not null then
    raise exception 'interns: already promoted' using errcode = '22023';
  end if;
  if i.archived then
    raise exception 'interns: intern archived' using errcode = '22023';
  end if;
  if i.uid is null or i.approved_at is null or coalesce(btrim(i.nick), '') = '' then
    raise exception 'interns: not approved' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.core_docs c
    where c.workspace_id = p_workspace and c.kind = 'meta' and c.parent_id = '' and c.id = 'imported_member' and not c.deleted
  ) then
    raise exception 'interns: members not in supabase' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.core_docs c
    where c.workspace_id = p_workspace and c.kind = 'member' and c.parent_id = '' and c.id = i.uid and not c.deleted
  ) then
    raise exception 'interns: already member' using errcode = '23505';
  end if;
  if not public.core_seat_free(p_workspace) then
    raise exception 'interns: no seats' using errcode = '42501';
  end if;

  -- Ник технаря: тот же, что дали стажёру. Есть в списке и свободен — берём,
  -- нет — заводим (как core_approve_join); закреплён за другим — отказ.
  select * into meta from public.core_nick_meta('tech');
  select * into v_ws from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace for update;
  r := public.core_nick_resolve(
    case when found and not v_ws.deleted then v_ws.data -> meta.list_key else '[]'::jsonb end,
    jsonb_build_object('newNick', i.nick), null, null);
  v_opt := r -> 'option';
  select c.data into taken from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'member' and c.parent_id = '' and not c.deleted
    and c.id <> i.uid and c.data ->> meta.value_key = v_opt ->> 'value' limit 1;
  if found then
    raise exception 'interns: nick taken: %', public.core_member_label(taken.data) using errcode = '23505';
  end if;
  if (r ->> 'changed')::boolean then
    insert into public.core_docs (workspace_id, kind, parent_id, id, data)
    values (p_workspace, 'workspace', '', p_workspace, jsonb_build_object(meta.list_key, r -> 'options'))
    on conflict (workspace_id, kind, parent_id, id) do update
      set data = public.core_docs.data || jsonb_build_object(meta.list_key, r -> 'options'), deleted = false;
  end if;

  v_email := lower(coalesce(i.account_email, ''));
  v_member := jsonb_build_object(
    'uid', i.uid, 'email', v_email, 'name', coalesce(nullif(i.account_name, ''), i.name), 'photoURL', null,
    'role', 'manager', 'status', 'active', 'invitedAt', now_ms, 'invitedBy', me, 'joinedAt', now_ms,
    meta.label_key, v_opt ->> 'label', meta.value_key, v_opt ->> 'value');
  insert into public.core_docs (workspace_id, kind, parent_id, id, data)
  values (p_workspace, 'member', '', i.uid, v_member)
  on conflict (workspace_id, kind, parent_id, id) do update set data = excluded.data, deleted = false;
  if v_email <> '' then
    update public.core_docs c set deleted = true
    where c.workspace_id = p_workspace and c.kind = 'invite' and c.parent_id = '' and c.id = v_email and not c.deleted;
  end if;

  -- Стажировка закончена: открытое задание закрывается, запись — в архив с пометкой.
  update public.intern_tasks set status = 'cancelled'
  where workspace_id = p_workspace and intern_id = i.id and status in ('active', 'submitted');
  update public.interns set promoted_at = now(), promoted_by = me, archived = true
  where workspace_id = p_workspace and id = i.id;

  -- Владельцу — знать, что в команде новый человек (если взял не он сам).
  select w.owner_id into v_owner from public.rows_workspaces w where w.workspace_id = p_workspace;
  if v_owner is not null and v_owner <> me then
    perform public.intern_notify(p_workspace, v_owner, me, '',
      'intern-promoted-' || i.id,
      'Стажёр взят в команду',
      coalesce(i.nick, i.name) || ' теперь в команде: роль «Технарь», ник «' || (v_opt ->> 'label') || '». Свой стол он заведёт сам («Новый стол»).',
      '/users');
  end if;
  return jsonb_build_object('uid', i.uid, 'nickLabel', v_opt ->> 'label');
end;
$$;
revoke all on function public.intern_promote(text, text) from public, anon, authenticated;
grant execute on function public.intern_promote(text, text) to anon, authenticated;
