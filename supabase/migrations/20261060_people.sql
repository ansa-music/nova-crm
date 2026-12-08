-- =====================================================================
-- Nova CRM — «один человек — один ник» (PLAN.md, этап E, серверная часть).
--
-- Таблица people: человек workspace с ОДНИМ ником на всё (уникален без учёта
-- регистра), набором рабочих ролей (os / tech / intern / other), архивом и
-- псевдонимами (aliases — прежние значения ников других видов того же
-- человека: второй ключ для старых ячеек «Ответственный», заказов, оценок).
-- id человека = прежнее value ника (osNickValue / techNickValue /
-- otherNickValue), поэтому значения в данных не меняются. Человек существует
-- до регистрации (uid = null) и привязывается к аккаунту приглашением
-- (people_invites) или одобрением заявки.
--
-- СОВМЕСТИМОСТЬ: прежние списки ников workspace (responsibleOptions /
-- techNickOptions / otherNickOptions) и копии подписи на участнике (osNick /
-- techNick / otherNick + *Value) ведутся теми же транзакциями: привязка
-- дописывает человеку его ники совместимости, переименование меняет
-- подписи во всех трёх списках и на участнике, архив ставит «inactive».
--
-- Права: писать таблицы напрямую нельзя никому — только функции ниже
-- (SECURITY DEFINER). Ведут людей Owner и Тимлид / Тимлид+; человека,
-- привязанного к аккаунту, — по core_can_manage_member (Тимлид не трогает
-- себя, Owner и Тимлид+; выданный Owner не трогает создателя).
--
-- Перенос существующих данных — ТОЛЬКО явным вызовом people_migrate (сначала
-- people_migration_report — сухой прогон). Сам файл ничего не переносит.
--
-- Звонок из базы (20261059): people → тема nova:{ws}[~соль]:people.
--
-- Файл повторяемый, существующих функций не меняет, nova_schema_version НЕ
-- поднимает: отсутствие функций клиент узнаёт по PGRST202.
-- Коды отказов: 42501 — права, 22023 — неверный ввод / состояние,
-- NV420 — ник занят (hint — id занявшего), P0002 — не найдено.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Таблицы.
-- ---------------------------------------------------------------------
create table if not exists public.people (
  workspace_id text not null references public.rows_workspaces (workspace_id) on delete cascade,
  id text not null check (char_length(id) between 1 and 300),
  nick text not null,
  nick_lower text not null,
  roles text[] not null default '{}' check (roles <@ array['os', 'tech', 'intern', 'other']::text[]),
  uid text,
  archived boolean not null default false,
  aliases text[] not null default '{}',
  created_at bigint not null default 0,
  updated_at bigint not null default 0,
  created_by text,
  primary key (workspace_id, id),
  -- Новый ник функции принимают 2–20 знаков; перенос может принести прежний
  -- (до 32 знаков, как в старых списках) — таблица его держит.
  constraint people_nick_shape check (
    char_length(nick) between 1 and 32 and nick = btrim(nick) and nick !~ '[[:cntrl:]]' and nick_lower = lower(nick))
);
create unique index if not exists people_nick_key on public.people (workspace_id, nick_lower);
create unique index if not exists people_uid_key on public.people (workspace_id, uid) where uid is not null;

alter table public.people enable row level security;
revoke all on public.people from public, anon, authenticated;
grant select on public.people to anon, authenticated;
drop policy if exists people_read on public.people;
create policy people_read on public.people for select to anon, authenticated
  using (coalesce(public.rows_is_member(workspace_id), false));

create table if not exists public.people_invites (
  workspace_id text not null references public.rows_workspaces (workspace_id) on delete cascade,
  token text primary key check (char_length(token) >= 32),
  person_id text not null,
  expires_at bigint not null,
  created_by text,
  created_at bigint not null default 0,
  used_at bigint
);
create index if not exists people_invites_by_person on public.people_invites (workspace_id, person_id);

alter table public.people_invites enable row level security;
-- Токен — пропуск в команду: читать таблицу не может никто, даже
-- руководство. Ссылку отдают только функции (person_invite /
-- person_invite_link) и только тому, кто вправе вести этого человека.
revoke all on public.people_invites from public, anon, authenticated;
drop policy if exists people_invites_read on public.people_invites;

-- ---------------------------------------------------------------------
-- 2. Помощники (наружу закрыты).
-- ---------------------------------------------------------------------
create or replace function public.people_ms() returns bigint
language sql stable
set search_path = public, pg_temp
as $$
  select (extract(epoch from now()) * 1000)::bigint
$$;
revoke all on function public.people_ms() from public, anon, authenticated;

-- Ник «как хранится»: края срезаны, пробелы внутри схлопнуты.
create or replace function public.people_norm(p text) returns text
language sql immutable
set search_path = public, pg_temp
as $$
  select regexp_replace(btrim(coalesce(p, '')), ' {2,}', ' ', 'g')
$$;
revoke all on function public.people_norm(text) from public, anon, authenticated;

-- Что не так с ником: null — годен; empty / too_short / too_long / bad_chars.
create or replace function public.people_nick_problem(p text) returns text
language sql immutable
set search_path = public, pg_temp
as $$
  select case
    when btrim(coalesce(p, '')) ~ '[[:cntrl:]]' then 'bad_chars'
    when public.people_norm(p) = '' then 'empty'
    when char_length(public.people_norm(p)) < 2 then 'too_short'
    when char_length(public.people_norm(p)) > 20 then 'too_long'
  end
$$;
revoke all on function public.people_nick_problem(text) from public, anon, authenticated;

create or replace function public.people_nick_error(p_problem text) returns text
language sql immutable
set search_path = public, pg_temp
as $$
  select case p_problem
    when 'empty' then 'Введите ник'
    when 'too_short' then 'Ник — от 2 знаков'
    when 'too_long' then 'Ник — до 20 знаков'
    when 'bad_chars' then 'В нике есть служебные символы'
    else 'Неверный ник'
  end
$$;
revoke all on function public.people_nick_error(text) from public, anon, authenticated;

-- Роли человека: только известные, без повторов, в постоянном порядке.
create or replace function public.people_roles_norm(p text[]) returns text[]
language sql immutable
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(r order by array_position(array['os', 'tech', 'intern', 'other'], r)), '{}')
  from (select distinct unnest(coalesce(p, '{}'::text[])) r) q
  where r in ('os', 'tech', 'intern', 'other')
$$;
revoke all on function public.people_roles_norm(text[]) from public, anon, authenticated;

create or replace function public.people_assert_roles(p text[]) returns text[]
language plpgsql immutable
set search_path = public, pg_temp
as $$
begin
  if p is null or cardinality(p) = 0 then
    raise exception 'Выберите роль' using errcode = '22023';
  end if;
  if not (p <@ array['os', 'tech', 'intern', 'other']::text[]) then
    raise exception 'Роль человека — ОС, Технарь, Стажёр или Другое' using errcode = '22023';
  end if;
  return public.people_roles_norm(p);
end;
$$;
revoke all on function public.people_assert_roles(text[]) from public, anon, authenticated;

-- Свободный вариант «Ник 2», «Ник 3»… (не длиннее 20 знаков).
create or replace function public.people_suggest_nick(p_ws text, p_nick text, p_except text default null) returns text
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  base text := public.people_norm(p_nick);
  cand text;
  i integer;
begin
  if base = '' then
    return null;
  end if;
  for i in 2..999 loop
    cand := btrim(left(base, 20 - char_length(' ' || i))) || ' ' || i;
    if not exists (select 1 from public.people p
                   where p.workspace_id = p_ws and p.nick_lower = lower(cand)
                     and p.id is distinct from p_except) then
      return cand;
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function public.people_suggest_nick(text, text, text) from public, anon, authenticated;

create or replace function public.people_json(p public.people) returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'workspaceId', p.workspace_id, 'id', p.id, 'nick', p.nick, 'roles', to_jsonb(p.roles),
    'uid', p.uid, 'archived', p.archived, 'aliases', to_jsonb(p.aliases),
    'createdAt', p.created_at, 'updatedAt', p.updated_at, 'createdBy', p.created_by)
$$;
revoke all on function public.people_json(public.people) from public, anon, authenticated;

-- Руководство workspace (Owner, Тимлид, Тимлид+) в живом хранилище.
create or replace function public.people_assert_lead(p_ws text) returns void
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if public.rows_uid() is null
     or not (coalesce(public.rows_is_owner(p_ws), false) or coalesce(public.rows_is_teamlead(p_ws), false))
     or p_ws not in (select public.rows_writable_workspaces()) then
    raise exception 'Людей и ники ведут Owner и Тимлид' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.people_assert_lead(text) from public, anon, authenticated;

-- Привязанного к аккаунту человека меняет тот, кто вправе вести его запись
-- участника (core_can_manage_member: Тимлид — не себя, не Owner, не
-- Тимлид+; выданный Owner — не создателя).
create or replace function public.people_assert_target(p_ws text, p_uid text) returns void
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_role text;
begin
  if p_uid is null then
    return;
  end if;
  select c.data ->> 'role' into v_role from public.core_docs c
  where c.workspace_id = p_ws and c.kind = 'member' and c.parent_id = '' and c.id = p_uid and not c.deleted;
  if p_uid = public.core_owner_uid(p_ws) then
    v_role := 'owner';
  end if;
  if not public.core_can_manage_member(p_ws, p_uid, v_role) then
    raise exception 'Этого человека вам менять нельзя' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.people_assert_target(text, text) from public, anon, authenticated;

-- Человека меняет тот, кто вправе вести И его аккаунт, И каждого участника,
-- который держит его id или псевдоним как ник (osNickValue / techNickValue /
-- otherNickValue): иначе через «человека без аккаунта» Тимлид переименовал
-- бы или убрал в архив ник Owner.
create or replace function public.people_assert_person(p_ws text, p_id text, p_uid text, p_aliases text[]) returns void
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_keys text[] := array[p_id] || coalesce(p_aliases, '{}'::text[]);
  h record;
begin
  perform public.people_assert_target(p_ws, p_uid);
  for h in
    select c.id from public.core_docs c
    where c.workspace_id = p_ws and c.kind = 'member' and c.parent_id = '' and not c.deleted
      and ((c.data ->> 'osNickValue') = any (v_keys) or (c.data ->> 'techNickValue') = any (v_keys)
           or (c.data ->> 'otherNickValue') = any (v_keys))
  loop
    perform public.people_assert_target(p_ws, h.id);
  end loop;
end;
$$;
revoke all on function public.people_assert_person(text, text, text, text[]) from public, anon, authenticated;

-- Аккаунт человека «живой» — за ним есть неудалённый документ участника.
-- Убранного из команды (документа нет или он удалён) можно привязать заново:
-- приглашением или одобрением заявки — то есть только решением руководства.
create or replace function public.people_uid_live(p_ws text, p_uid text) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select p_uid is not null and exists (
    select 1 from public.core_docs c
    where c.workspace_id = p_ws and c.kind = 'member' and c.parent_id = '' and c.id = p_uid and not c.deleted)
$$;
revoke all on function public.people_uid_live(text, text) from public, anon, authenticated;

-- Роли человека → роль и вторая роль участника («Вторая роль»: в extraRoles
-- только manager / os). Роль руководства (owner, teamlead, leadplus, admin)
-- не трогается — меняется только набор рабочих ролей. null — рабочей роли
-- участника из этих ролей не получить (только «Стажёр»).
create or replace function public.people_member_roles(p_roles text[], p_cur text) returns jsonb
language plpgsql immutable
set search_path = public, pg_temp
as $$
declare
  v_work text[] := '{}';
  v_role text;
begin
  if 'tech' = any (p_roles) then v_work := v_work || 'manager'::text; end if;
  if 'os' = any (p_roles) then v_work := v_work || 'os'::text; end if;
  if p_cur in ('owner', 'teamlead', 'leadplus', 'admin') then
    return jsonb_build_object('role', p_cur, 'extraRoles', to_jsonb(v_work));
  end if;
  if cardinality(v_work) = 0 then
    if 'other' = any (p_roles) then
      return jsonb_build_object('role', 'viewer', 'extraRoles', '[]'::jsonb);
    end if;
    return null;
  end if;
  -- Основная роль прежняя, если она ещё среди рабочих; иначе Технарь, потом ОС.
  if p_cur in ('manager', 'os') and p_cur = any (v_work) then
    v_role := p_cur;
  else
    v_role := v_work[1];
  end if;
  return jsonb_build_object('role', v_role, 'extraRoles', to_jsonb(array_remove(v_work, v_role)));
end;
$$;
revoke all on function public.people_member_roles(text[], text) from public, anon, authenticated;

-- Роли участника → роли человека (для переноса).
create or replace function public.people_roles_of_member(d jsonb) returns text[]
language sql immutable
set search_path = public, pg_temp
as $$
  select public.people_roles_norm(array[
      case d ->> 'role' when 'manager' then 'tech' when 'os' then 'os' else 'other' end]
    || coalesce((select array_agg(case e when 'manager' then 'tech' else 'os' end)
                 from jsonb_array_elements_text(case when jsonb_typeof(d -> 'extraRoles') = 'array' then d -> 'extraRoles' else '[]'::jsonb end) e
                 where e in ('manager', 'os')), '{}'))
$$;
revoke all on function public.people_roles_of_member(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Документ участника по человеку: роль / вторая роль по ролям человека и
-- ники совместимости (ОС → osNick*, Технарь → techNick*, ни того ни другого
-- → otherNick*; значение — id человека или его псевдоним, уже стоящий в
-- списке; подпись — ник человека). Варианта в списке нет — дописывается.
-- p_base — документ нового участника (null — участник уже должен быть).
-- Замки: участник → настройки (как core_nick_link). Возвращает документ.
-- ---------------------------------------------------------------------
create or replace function public.people_sync_member(p_ws text, p_id text, p_uid text, p_base jsonb) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  per public.people%rowtype;
  mem public.core_docs%rowtype;
  v_found boolean;
  ws public.core_docs%rowtype;
  v_ws_found boolean;
  d jsonb;
  v_map jsonb;
  v_keys text[];
  v_kind text;
  v_need text[];
  meta record;
  v_opts jsonb;
  v_val text;
  v_lists jsonb := '{}'::jsonb;
  v_changed boolean := false;
begin
  select * into per from public.people p where p.workspace_id = p_ws and p.id = p_id;
  if not found then
    raise exception 'Человек не найден' using errcode = 'P0002';
  end if;
  v_keys := array[per.id] || per.aliases;
  select * into mem from public.core_docs c
  where c.workspace_id = p_ws and c.kind = 'member' and c.parent_id = '' and c.id = p_uid for update;
  v_found := found and not mem.deleted;
  if v_found then
    d := mem.data;
  elsif p_base is not null then
    d := p_base;
  else
    raise exception 'Участник не найден' using errcode = 'P0002';
  end if;
  -- Ник человека (id или псевдоним) держит ДРУГОЙ живой участник — в любом
  -- виде: такого человека этому аккаунту не выдать.
  if exists (select 1 from public.core_docs c
             where c.workspace_id = p_ws and c.kind = 'member' and c.parent_id = '' and not c.deleted and c.id <> p_uid
               and ((c.data ->> 'osNickValue') = any (v_keys) or (c.data ->> 'techNickValue') = any (v_keys)
                    or (c.data ->> 'otherNickValue') = any (v_keys))) then
    raise exception 'Ник «%» закреплён за другим участником', per.nick using errcode = '22023';
  end if;
  v_map := public.people_member_roles(per.roles, case when v_found then d ->> 'role' end);
  if v_map is null then
    raise exception 'Стажёр входит через раздел «Стажёры»: дайте человеку роль ОС, Технарь или Другое' using errcode = '22023';
  end if;
  d := d || jsonb_build_object('role', v_map ->> 'role', 'extraRoles', v_map -> 'extraRoles');

  v_need := '{}';
  if 'os' = any (per.roles) then v_need := v_need || 'os'::text; end if;
  if 'tech' = any (per.roles) then v_need := v_need || 'tech'::text; end if;
  if cardinality(v_need) = 0 then v_need := array['other']; end if;

  select * into ws from public.core_docs c
  where c.workspace_id = p_ws and c.kind = 'workspace' and c.parent_id = '' and c.id = p_ws for update;
  v_ws_found := found and not ws.deleted;

  for v_kind in select unnest(array['os', 'tech', 'other']) loop
    select * into meta from public.core_nick_meta(v_kind);
    v_opts := case when v_ws_found and jsonb_typeof(ws.data -> meta.list_key) = 'array' then ws.data -> meta.list_key else '[]'::jsonb end;
    v_val := null;
    if coalesce(d ->> meta.value_key, '') <> '' and (d ->> meta.value_key) = any (v_keys) then
      v_val := d ->> meta.value_key;
    elsif v_kind = any (v_need) then
      -- Свой вариант уже в списке (id или псевдоним) — его и закрепить.
      select x ->> 'value' into v_val from jsonb_array_elements(v_opts) x
      where (x ->> 'value') = any (v_keys)
      order by (x ->> 'value') = per.id desc
      limit 1;
      if v_val is null then
        v_val := per.id;
        v_opts := v_opts || jsonb_build_array(jsonb_build_object(
          'value', per.id, 'label', per.nick, 'color', public.core_nick_color(jsonb_array_length(v_opts))));
        v_lists := v_lists || jsonb_build_object(meta.list_key, v_opts);
        v_changed := true;
      end if;
      -- Ник не может держать другой живой участник.
      if exists (select 1 from public.core_docs c
                 where c.workspace_id = p_ws and c.kind = 'member' and c.parent_id = '' and not c.deleted
                   and c.id <> p_uid and (c.data ->> meta.value_key) = v_val) then
        raise exception 'Ник «%» уже закреплён за другим участником', per.nick using errcode = '22023';
      end if;
    end if;
    if v_val is not null and (v_kind = any (v_need) or v_kind = any (per.roles)) then
      d := d || jsonb_build_object(meta.label_key, per.nick, meta.value_key, v_val);
    elsif not (v_kind = any (v_need) or v_kind = any (per.roles)) then
      -- Роль этого вида снята — ник вида уходит с участника (ключ ОС-заказов
      -- в rows_members тоже). В списке вариант остаётся: на нём старые данные.
      d := d - meta.label_key - meta.value_key;
    end if;
  end loop;

  if v_changed then
    insert into public.core_docs (workspace_id, kind, parent_id, id, data)
    values (p_ws, 'workspace', '', p_ws, v_lists)
    on conflict (workspace_id, kind, parent_id, id) do update
      set data = public.core_docs.data || v_lists, deleted = false;
  end if;
  if v_found or mem.workspace_id is not null then
    update public.core_docs c set data = d, deleted = false
    where c.workspace_id = p_ws and c.kind = 'member' and c.parent_id = '' and c.id = p_uid;
  else
    insert into public.core_docs (workspace_id, kind, parent_id, id, data)
    values (p_ws, 'member', '', p_uid, d);
  end if;
  return d;
end;
$$;
revoke all on function public.people_sync_member(text, text, text, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Привязать аккаунт p_uid к человеку p_id (общая часть person_bind и
-- person_approve_join). Человек уже заперт вызывающим. p_base — документ
-- участника, если его ещё нет.
-- ---------------------------------------------------------------------
create or replace function public.people_bind_core(p_ws text, p_id text, p_uid text, p_base jsonb, p_actor text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  per public.people%rowtype;
  other_id text;
  d jsonb;
  v_email text;
  now_ms bigint := public.people_ms();
begin
  select * into per from public.people p where p.workspace_id = p_ws and p.id = p_id;
  if not found then
    raise exception 'Человек не найден' using errcode = 'P0002';
  end if;
  if public.people_uid_live(p_ws, per.uid) and per.uid <> p_uid then
    raise exception 'Этот человек уже вошёл своим аккаунтом' using errcode = '22023';
  end if;
  if per.archived then
    raise exception 'Человек в архиве — сначала верните его' using errcode = '22023';
  end if;
  select p.id into other_id from public.people p where p.workspace_id = p_ws and p.uid = p_uid and p.id <> p_id;
  if other_id is not null then
    if public.people_uid_live(p_ws, p_uid) then
      raise exception 'Этот аккаунт уже числится за другим человеком' using errcode = '22023', hint = other_id;
    end if;
    -- Аккаунт убрали из команды, а человек остался за ним: возвращаясь
    -- (новым или другим человеком), аккаунт прежнего человека отпускает.
    update public.people p set uid = null, updated_at = now_ms where p.workspace_id = p_ws and p.id = other_id;
  end if;
  if not exists (select 1 from public.core_docs c where c.workspace_id = p_ws and c.kind = 'member' and c.parent_id = '' and c.id = p_uid and not c.deleted)
     and not public.core_seat_free(p_ws) then
    raise exception 'Достигнут предел мест — попросите Nova увеличить предел' using errcode = '42501';
  end if;
  d := public.people_sync_member(p_ws, p_id, p_uid, p_base);
  update public.people p set uid = p_uid, updated_at = now_ms
  where p.workspace_id = p_ws and p.id = p_id
  returning * into per;
  -- Приглашение по почте на того же человека теряет смысл — он уже внутри.
  v_email := lower(coalesce(d ->> 'email', ''));
  if v_email <> '' then
    update public.core_docs c set deleted = true
    where c.workspace_id = p_ws and c.kind = 'invite' and c.parent_id = '' and c.id = v_email and not c.deleted;
  end if;
  -- Висящая заявка на вход снимается («одобрена» — как у core_approve_join).
  update public.core_docs c
     set data = c.data || jsonb_build_object('status', 'approved', 'approvedRole', d ->> 'role', 'approvedNick', per.nick,
                                             'personId', per.id, 'resolvedAt', now_ms, 'resolvedBy', p_actor)
   where c.workspace_id = p_ws and c.kind = 'join' and c.parent_id = '' and c.id = p_uid
     and not c.deleted and coalesce(c.data ->> 'status', '') = 'pending';
  return public.people_json(per)
    || jsonb_build_object('memberRole', d ->> 'role', 'memberExtraRoles', coalesce(d -> 'extraRoles', '[]'::jsonb));
end;
$$;
revoke all on function public.people_bind_core(text, text, text, jsonb, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Функции для клиента.
-- ---------------------------------------------------------------------

-- Проверка ника: {ok, free, reason, takenById, suggestion}. Участникам.
create or replace function public.person_nick_check(p_workspace text, p_nick text, p_except_id text default null) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_problem text := public.people_nick_problem(p_nick);
  v_nick text := public.people_norm(p_nick);
  v_taken text;
begin
  if public.rows_uid() is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'Нет доступа к workspace' using errcode = '42501';
  end if;
  if v_problem is not null then
    return jsonb_build_object('ok', false, 'free', false, 'reason', v_problem, 'takenById', null, 'suggestion', null);
  end if;
  select p.id into v_taken from public.people p
  where p.workspace_id = p_workspace and p.nick_lower = lower(v_nick) and p.id is distinct from p_except_id;
  if v_taken is not null then
    return jsonb_build_object('ok', true, 'free', false, 'reason', 'taken', 'takenById', v_taken,
                              'suggestion', public.people_suggest_nick(p_workspace, v_nick, p_except_id));
  end if;
  return jsonb_build_object('ok', true, 'free', true, 'reason', null, 'takenById', null, 'suggestion', null);
end;
$$;

-- Ник занят → NV420, hint — id занявшего.
create or replace function public.people_assert_free(p_ws text, p_nick text, p_except text) returns void
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_taken text;
begin
  select p.id into v_taken from public.people p
  where p.workspace_id = p_ws and p.nick_lower = lower(p_nick) and p.id is distinct from p_except;
  if v_taken is not null then
    raise exception 'Ник «%» уже занят', p_nick using errcode = 'NV420', hint = v_taken;
  end if;
end;
$$;
revoke all on function public.people_assert_free(text, text, text) from public, anon, authenticated;

create or replace function public.people_new_id(p_ws text) returns text
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v text;
begin
  loop
    v := 'p_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);
    exit when not exists (select 1 from public.people p where p.workspace_id = p_ws and (p.id = v or v = any (p.aliases)));
  end loop;
  return v;
end;
$$;
revoke all on function public.people_new_id(text) from public, anon, authenticated;

-- Внутреннее создание (права уже проверены).
create or replace function public.people_insert(p_ws text, p_nick text, p_roles text[], p_actor text) returns public.people
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_problem text := public.people_nick_problem(p_nick);
  v_nick text := public.people_norm(p_nick);
  v_roles text[] := public.people_assert_roles(p_roles);
  now_ms bigint := public.people_ms();
  per public.people%rowtype;
begin
  if v_problem is not null then
    raise exception '%', public.people_nick_error(v_problem) using errcode = '22023';
  end if;
  perform public.people_assert_free(p_ws, v_nick, null);
  begin
    insert into public.people (workspace_id, id, nick, nick_lower, roles, uid, archived, aliases, created_at, updated_at, created_by)
    values (p_ws, public.people_new_id(p_ws), v_nick, lower(v_nick), v_roles, null, false, '{}', now_ms, now_ms, p_actor)
    returning * into per;
  exception when unique_violation then
    -- Гонка: ник заняли между проверкой и записью.
    perform public.people_assert_free(p_ws, v_nick, null);
    raise;
  end;
  return per;
end;
$$;
revoke all on function public.people_insert(text, text, text[], text) from public, anon, authenticated;

create or replace function public.person_create(p_workspace text, p_nick text, p_roles text[]) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  perform public.people_assert_lead(p_workspace);
  return public.people_json(public.people_insert(p_workspace, p_nick, p_roles, public.rows_uid()));
end;
$$;

create or replace function public.person_rename(p_workspace text, p_id text, p_nick text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  per public.people%rowtype;
  v_problem text := public.people_nick_problem(p_nick);
  v_nick text := public.people_norm(p_nick);
  v_keys text[];
  ws public.core_docs%rowtype;
  v_lists jsonb := '{}'::jsonb;
  v_kind text;
  meta record;
  v_out jsonb;
  e jsonb;
  v_hit boolean;
begin
  perform public.people_assert_lead(p_workspace);
  select * into per from public.people p where p.workspace_id = p_workspace and p.id = p_id for update;
  if not found then
    raise exception 'Человек не найден' using errcode = 'P0002';
  end if;
  perform public.people_assert_person(p_workspace, per.id, per.uid, per.aliases);
  if v_problem is not null then
    raise exception '%', public.people_nick_error(v_problem) using errcode = '22023';
  end if;
  perform public.people_assert_free(p_workspace, v_nick, per.id);
  v_keys := array[per.id] || per.aliases;
  -- Замки: участники-держатели → настройки (порядок core_nick_link).
  perform 1 from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'member' and c.parent_id = '' and not c.deleted
    and ((c.data ->> 'osNickValue') = any (v_keys) or (c.data ->> 'techNickValue') = any (v_keys) or (c.data ->> 'otherNickValue') = any (v_keys))
  for update;
  select * into ws from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace for update;

  update public.people p set nick = v_nick, nick_lower = lower(v_nick), updated_at = public.people_ms()
  where p.workspace_id = p_workspace and p.id = per.id
  returning * into per;

  -- Подпись варианта во всех трёх списках; значение прежнее.
  if found and ws.workspace_id is not null and not ws.deleted then
    for v_kind in select unnest(array['os', 'tech', 'other']) loop
      select * into meta from public.core_nick_meta(v_kind);
      if jsonb_typeof(ws.data -> meta.list_key) <> 'array' then
        continue;
      end if;
      v_out := '[]'::jsonb;
      v_hit := false;
      for e in select x from jsonb_array_elements(ws.data -> meta.list_key) x loop
        if (e ->> 'value') = any (v_keys) and (e ->> 'label') is distinct from v_nick then
          v_out := v_out || jsonb_build_array(e || jsonb_build_object('label', v_nick));
          v_hit := true;
        else
          v_out := v_out || jsonb_build_array(e);
        end if;
      end loop;
      if v_hit then
        v_lists := v_lists || jsonb_build_object(meta.list_key, v_out);
      end if;
    end loop;
    if v_lists <> '{}'::jsonb then
      update public.core_docs c set data = c.data || v_lists
      where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace;
    end if;
  end if;
  -- Копия подписи на участнике (как core_nick_rename).
  for v_kind in select unnest(array['os', 'tech', 'other']) loop
    select * into meta from public.core_nick_meta(v_kind);
    update public.core_docs c set data = c.data || jsonb_build_object(meta.label_key, v_nick)
    where c.workspace_id = p_workspace and c.kind = 'member' and c.parent_id = '' and not c.deleted
      and (c.data ->> meta.value_key) = any (v_keys)
      and (c.data ->> meta.label_key) is distinct from v_nick;
  end loop;
  return public.people_json(per);
end;
$$;

create or replace function public.person_set_roles(p_workspace text, p_id text, p_roles text[]) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  per public.people%rowtype;
  v_roles text[];
  d jsonb := null;
begin
  perform public.people_assert_lead(p_workspace);
  v_roles := public.people_assert_roles(p_roles);
  select * into per from public.people p where p.workspace_id = p_workspace and p.id = p_id for update;
  if not found then
    raise exception 'Человек не найден' using errcode = 'P0002';
  end if;
  -- Тимлид себе роли не меняет; Owner — только Owner (core_can_manage_member).
  perform public.people_assert_person(p_workspace, per.id, per.uid, per.aliases);
  update public.people p set roles = v_roles, updated_at = public.people_ms()
  where p.workspace_id = p_workspace and p.id = per.id
  returning * into per;
  if per.uid is not null
     and exists (select 1 from public.core_docs c where c.workspace_id = p_workspace and c.kind = 'member' and c.parent_id = '' and c.id = per.uid and not c.deleted) then
    d := public.people_sync_member(p_workspace, per.id, per.uid, null);
  end if;
  return public.people_json(per)
    || case when d is null then '{}'::jsonb
            else jsonb_build_object('memberRole', d ->> 'role', 'memberExtraRoles', coalesce(d -> 'extraRoles', '[]'::jsonb)) end;
end;
$$;

create or replace function public.person_archive(p_workspace text, p_id text, p_archived boolean) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  per public.people%rowtype;
  v_keys text[];
  ws public.core_docs%rowtype;
  v_lists jsonb := '{}'::jsonb;
  v_kind text;
  meta record;
  v_out jsonb;
  e jsonb;
  v_hit boolean;
  v_arch boolean := coalesce(p_archived, false);
begin
  perform public.people_assert_lead(p_workspace);
  select * into per from public.people p where p.workspace_id = p_workspace and p.id = p_id for update;
  if not found then
    raise exception 'Человек не найден' using errcode = 'P0002';
  end if;
  perform public.people_assert_person(p_workspace, per.id, per.uid, per.aliases);
  v_keys := array[per.id] || per.aliases;
  select * into ws from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace for update;
  update public.people p set archived = v_arch, updated_at = public.people_ms()
  where p.workspace_id = p_workspace and p.id = per.id
  returning * into per;
  -- Совместимость: ник в архиве — «неактуальный» в списках (пропадает из выбора).
  if found and ws.workspace_id is not null and not ws.deleted then
    for v_kind in select unnest(array['os', 'tech', 'other']) loop
      select * into meta from public.core_nick_meta(v_kind);
      if jsonb_typeof(ws.data -> meta.list_key) <> 'array' then
        continue;
      end if;
      v_out := '[]'::jsonb;
      v_hit := false;
      for e in select x from jsonb_array_elements(ws.data -> meta.list_key) x loop
        if (e ->> 'value') = any (v_keys) and coalesce((e ->> 'inactive')::boolean, false) <> v_arch then
          v_out := v_out || jsonb_build_array(case when v_arch then e || '{"inactive": true}'::jsonb else e - 'inactive' end);
          v_hit := true;
        else
          v_out := v_out || jsonb_build_array(e);
        end if;
      end loop;
      if v_hit then
        v_lists := v_lists || jsonb_build_object(meta.list_key, v_out);
      end if;
    end loop;
    if v_lists <> '{}'::jsonb then
      update public.core_docs c set data = c.data || v_lists
      where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace;
    end if;
  end if;
  return public.people_json(per);
end;
$$;

-- Приглашение: новый токен гасит прежние неиспользованные. Срок — 14 дней.
create or replace function public.person_invite(p_workspace text, p_id text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  per public.people%rowtype;
  now_ms bigint := public.people_ms();
  v_token text;
  v_exp bigint := public.people_ms() + 14::bigint * 24 * 3600 * 1000;
begin
  perform public.people_assert_lead(p_workspace);
  select * into per from public.people p where p.workspace_id = p_workspace and p.id = p_id for update;
  if not found then
    raise exception 'Человек не найден' using errcode = 'P0002';
  end if;
  perform public.people_assert_person(p_workspace, per.id, per.uid, per.aliases);
  if public.people_uid_live(p_workspace, per.uid) then
    raise exception 'Этот человек уже вошёл своим аккаунтом' using errcode = '22023';
  end if;
  if per.archived then
    raise exception 'Человек в архиве — сначала верните его' using errcode = '22023';
  end if;
  if public.people_member_roles(per.roles, null) is null then
    raise exception 'Стажёр входит через раздел «Стажёры»: дайте человеку роль ОС, Технарь или Другое' using errcode = '22023';
  end if;
  update public.people_invites i set expires_at = least(i.expires_at, now_ms - 1)
  where i.workspace_id = p_workspace and i.person_id = per.id and i.used_at is null and i.expires_at >= now_ms;
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.people_invites (workspace_id, token, person_id, expires_at, created_by, created_at, used_at)
  values (p_workspace, v_token, per.id, v_exp, public.rows_uid(), now_ms, null);
  return jsonb_build_object('token', v_token, 'expiresAt', v_exp);
end;
$$;

-- Действующая ссылка человека (последний неиспользованный и не истёкший
-- токен) — тому, кто вправе вести этого человека. Нет — null.
create or replace function public.person_invite_link(p_workspace text, p_id text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  per public.people%rowtype;
  inv public.people_invites%rowtype;
begin
  perform public.people_assert_lead(p_workspace);
  select * into per from public.people p where p.workspace_id = p_workspace and p.id = p_id;
  if not found then
    raise exception 'Человек не найден' using errcode = 'P0002';
  end if;
  perform public.people_assert_person(p_workspace, per.id, per.uid, per.aliases);
  select * into inv from public.people_invites i
  where i.workspace_id = p_workspace and i.person_id = per.id and i.used_at is null and i.expires_at >= public.people_ms()
  order by i.created_at desc limit 1;
  if not found or public.people_uid_live(p_workspace, per.uid) or per.archived then
    return null;
  end if;
  return jsonb_build_object('token', inv.token, 'expiresAt', inv.expires_at);
end;
$$;

-- Что за приглашение — любому вошедшему, членство не нужно.
create or replace function public.person_invite_peek(p_token text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  inv public.people_invites%rowtype;
  per public.people%rowtype;
begin
  if me is null then
    raise exception 'Войдите, чтобы открыть приглашение' using errcode = '42501';
  end if;
  select * into inv from public.people_invites i where i.token = coalesce(p_token, '');
  if not found then
    raise exception 'Приглашение не найдено' using errcode = 'P0002';
  end if;
  select * into per from public.people p where p.workspace_id = inv.workspace_id and p.id = inv.person_id;
  if not found then
    raise exception 'Приглашение не найдено' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'workspaceId', inv.workspace_id, 'personId', per.id, 'nick', per.nick, 'roles', to_jsonb(per.roles),
    'expired', inv.expires_at < public.people_ms() or per.archived,
    'used', inv.used_at is not null or public.people_uid_live(inv.workspace_id, per.uid),
    'alreadyMember', exists (select 1 from public.core_docs c
                             where c.workspace_id = inv.workspace_id and c.kind = 'member' and c.parent_id = '' and c.id = me and not c.deleted));
end;
$$;

-- Вошедший становится этим человеком — одной транзакцией.
create or replace function public.person_bind(p_token text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  inv public.people_invites%rowtype;
  per public.people%rowtype;
  v_email text := public.rows_email();
  now_ms bigint := public.people_ms();
  v_base jsonb;
  r jsonb;
begin
  if me is null then
    raise exception 'Войдите, чтобы принять приглашение' using errcode = '42501';
  end if;
  select * into inv from public.people_invites i where i.token = coalesce(p_token, '') for update;
  if not found then
    raise exception 'Приглашение не найдено' using errcode = 'P0002';
  end if;
  if inv.workspace_id not in (select public.rows_writable_workspaces()) then
    raise exception 'Workspace сейчас закрыт для записи' using errcode = '42501';
  end if;
  if inv.created_by = me then
    raise exception 'Своё приглашение принять нельзя' using errcode = '22023';
  end if;
  -- Участник по ссылке не «превращается» в человека: так Тимлид выдал бы
  -- себе роль Технаря. Привязку участника делает Owner.
  if exists (select 1 from public.core_docs c
             where c.workspace_id = inv.workspace_id and c.kind = 'member' and c.parent_id = '' and c.id = me and not c.deleted) then
    raise exception 'Вы уже в команде — привязку делает Owner' using errcode = '22023';
  end if;
  if inv.used_at is not null then
    raise exception 'Приглашение уже использовано' using errcode = '22023';
  end if;
  if inv.expires_at < now_ms then
    raise exception 'Срок приглашения истёк — попросите новое' using errcode = '22023';
  end if;
  select * into per from public.people p where p.workspace_id = inv.workspace_id and p.id = inv.person_id for update;
  if not found then
    raise exception 'Человек не найден' using errcode = 'P0002';
  end if;
  v_base := jsonb_build_object(
    'uid', me, 'email', coalesce(v_email, ''),
    'name', coalesce(nullif(left(auth.jwt() ->> 'name', 200), ''), split_part(coalesce(v_email, ''), '@', 1), ''),
    'photoURL', nullif(left(auth.jwt() ->> 'picture', 1000), ''),
    'status', 'active', 'invitedAt', inv.created_at, 'invitedBy', inv.created_by, 'joinedAt', now_ms);
  r := public.people_bind_core(inv.workspace_id, per.id, me, v_base, inv.created_by);
  update public.people_invites i set used_at = now_ms where i.token = inv.token;
  return r;
end;
$$;

-- Одобрить заявку: «новый человек» или «уже есть в команде» — одной транзакцией.
create or replace function public.person_approve_join(
  p_workspace text, p_join_uid text, p_mode text, p_person_id text default null, p_nick text default null, p_roles text[] default null
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  req public.core_docs%rowtype;
  per public.people%rowtype;
  now_ms bigint := public.people_ms();
  v_base jsonb;
begin
  if me is null or p_workspace not in (select public.rows_lead_workspaces())
     or p_workspace not in (select public.rows_writable_workspaces()) then
    raise exception 'Заявки рассматривают Owner и Тимлид' using errcode = '42501';
  end if;
  if coalesce(p_mode, '') not in ('new', 'existing') then
    raise exception 'Режим одобрения — new или existing' using errcode = '22023';
  end if;
  if p_join_uid = me then
    raise exception 'Свою заявку одобрить нельзя' using errcode = '22023';
  end if;
  select * into req from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'join' and c.parent_id = '' and c.id = p_join_uid for update;
  if not found or req.deleted or coalesce(req.data ->> 'status', '') <> 'pending' then
    raise exception 'Эту заявку уже рассмотрели — обновите страницу' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.core_docs c where c.workspace_id = p_workspace and c.kind = 'member' and c.parent_id = '' and c.id = p_join_uid and not c.deleted) then
    raise exception 'Этот аккаунт уже состоит в workspace' using errcode = '22023';
  end if;
  if p_mode = 'new' then
    per := public.people_insert(p_workspace, p_nick, p_roles, me);
  else
    select * into per from public.people p where p.workspace_id = p_workspace and p.id = coalesce(p_person_id, '') for update;
    if not found then
      raise exception 'Человек не найден' using errcode = 'P0002';
    end if;
    -- Привязать к человеку — то же право, что менять его: и его аккаунт, и
    -- участники, держащие его ник (например, Owner), должны быть «вашими».
    perform public.people_assert_person(p_workspace, per.id, per.uid, per.aliases);
    if public.people_uid_live(p_workspace, per.uid) then
      raise exception 'Этот человек уже вошёл своим аккаунтом' using errcode = '22023';
    end if;
    -- Роли можно поправить тут же.
    if p_roles is not null and cardinality(p_roles) > 0 then
      update public.people p set roles = public.people_assert_roles(p_roles), updated_at = now_ms
      where p.workspace_id = p_workspace and p.id = per.id
      returning * into per;
    end if;
  end if;
  v_base := jsonb_build_object(
    'uid', p_join_uid, 'email', lower(coalesce(req.data ->> 'email', '')), 'name', coalesce(req.data ->> 'name', ''),
    'photoURL', req.data -> 'photoURL', 'status', 'active',
    'invitedAt', coalesce((req.data ->> 'requestedAt')::bigint, now_ms), 'invitedBy', me, 'joinedAt', now_ms);
  return public.people_bind_core(p_workspace, per.id, p_join_uid, v_base, me);
end;
$$;

-- До 3 похожих людей без аккаунта по нику из заявки.
create or replace function public.person_suggest_for_join(p_workspace text, p_join_uid text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_req text;
  q text;
  v_out jsonb;
begin
  if public.rows_uid() is null or p_workspace not in (select public.rows_lead_workspaces()) then
    raise exception 'Заявки рассматривают Owner и Тимлид' using errcode = '42501';
  end if;
  select c.data ->> 'requestedNick' into v_req from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'join' and c.parent_id = '' and c.id = p_join_uid and not c.deleted;
  if not found then
    raise exception 'Заявка не найдена' using errcode = 'P0002';
  end if;
  q := lower(regexp_replace(coalesce(v_req, ''), '\s', '', 'g'));
  if q = '' then
    return '[]'::jsonb;
  end if;
  select coalesce(jsonb_agg(public.people_json(s.p) || jsonb_build_object('score', s.score) order by s.score desc, s.nick), '[]'::jsonb)
    into v_out
  from (
    select p, p.nick, sc.score from public.people p
    cross join lateral (select lower(regexp_replace(p.nick, '\s', '', 'g')) n) k
    cross join lateral (select
      case
        when k.n = q then 100
        when char_length(q) >= 2 and char_length(k.n) >= 2 and (k.n like q || '%' or q like k.n || '%') then 80
        when char_length(q) >= 3 and char_length(k.n) >= 3 and (position(q in k.n) > 0 or position(k.n in q) > 0) then 60
        else (select case when count(*) >= 3 then (40 * count(*) / greatest(char_length(q), char_length(k.n)))::int else 0 end
              from generate_series(1, least(char_length(q), char_length(k.n))) i
              where i <= (select coalesce(min(j) - 1, least(char_length(q), char_length(k.n)))
                          from generate_series(1, least(char_length(q), char_length(k.n))) j
                          where substr(q, j, 1) <> substr(k.n, j, 1)))
      end as score) sc
    where p.workspace_id = p_workspace and p.uid is null and not p.archived and sc.score > 0
    order by sc.score desc, p.nick
    limit 3
  ) s;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Перенос существующих ников и участников.
--
-- Кто: Owner (своим токеном) или SQL Editor (служебная роль, без токена).
-- ---------------------------------------------------------------------
create or replace function public.people_console_or_owner(p_ws text) returns boolean
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_role text := coalesce(nullif(current_setting('role', true), ''), 'none');
begin
  if public.rows_uid() is not null then
    return coalesce(public.rows_is_owner(p_ws), false);
  end if;
  -- Вызов из SQL Editor: не через API (PostgREST ходит под authenticator и
  -- переключается в anon / authenticated / service_role).
  return session_user not in ('authenticator', 'anon', 'authenticated', 'service_role')
     and v_role not in ('anon', 'authenticated', 'service_role', 'authenticator');
end;
$$;
revoke all on function public.people_console_or_owner(text) from public, anon, authenticated;

-- План переноса (ничего не пишет).
create or replace function public.people_plan(p_ws text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  ws_data jsonb;
  v_known jsonb := '{}'::jsonb;    -- value/id → id существующего человека
  v_uids jsonb := '{}'::jsonb;     -- uid → id существующего человека
  v_taken jsonb := '{}'::jsonb;    -- nick_lower → id
  v_opt jsonb := '{}'::jsonb;      -- value → {label, inactive, kinds, order}
  v_claimed jsonb := '{}'::jsonb;  -- value → uid (кто взял при переносе)
  v_plan jsonb := '[]'::jsonb;     -- [{id, label, roles, uid, archived, aliases, source}]
  v_people jsonb := '[]'::jsonb;
  v_conf jsonb := '[]'::jsonb;
  v_ren jsonb := '[]'::jsonb;
  v_alias jsonb := '[]'::jsonb;
  v_orph jsonb := '[]'::jsonb;
  v_nonick jsonb := '[]'::jsonb;
  ex record;
  m record;
  v_kind text;
  meta record;
  e jsonb;
  n integer := 0;
  v_val text;
  v_order text[];
  v_held jsonb;
  v_main jsonb;
  v_aliases text[];
  v_label text;
  v_nick text;
  v_try text;
  i integer;
  p jsonb;
  v_existing integer := 0;
  v_role_kind text;
begin
  select c.data into ws_data from public.core_docs c
  where c.workspace_id = p_ws and c.kind = 'workspace' and c.parent_id = '' and c.id = p_ws and not c.deleted;
  ws_data := coalesce(ws_data, '{}'::jsonb);

  -- Уже заведённые люди: их id, псевдонимы, аккаунты и ники заняты.
  for ex in select * from public.people pp where pp.workspace_id = p_ws loop
    v_existing := v_existing + 1;
    v_known := v_known || jsonb_build_object(ex.id, ex.id);
    for i in 1..coalesce(cardinality(ex.aliases), 0) loop
      v_known := v_known || jsonb_build_object(ex.aliases[i], ex.id);
    end loop;
    if ex.uid is not null then
      v_uids := v_uids || jsonb_build_object(ex.uid, ex.id);
    end if;
    v_taken := v_taken || jsonb_build_object(ex.nick_lower, ex.id);
  end loop;

  -- Варианты трёх списков.
  for v_kind in select unnest(array['os', 'tech', 'other']) loop
    select * into meta from public.core_nick_meta(v_kind);
    if jsonb_typeof(ws_data -> meta.list_key) <> 'array' then
      continue;
    end if;
    for e in select x from jsonb_array_elements(ws_data -> meta.list_key) x loop
      v_val := e ->> 'value';
      if coalesce(v_val, '') = '' then
        continue;
      end if;
      n := n + 1;
      if v_opt ? v_val then
        v_opt := jsonb_set(v_opt, array[v_val], (v_opt -> v_val) || jsonb_build_object(
          'kinds', (v_opt -> v_val -> 'kinds') || to_jsonb(v_kind),
          'inactive', ((v_opt -> v_val ->> 'inactive')::boolean and coalesce((e ->> 'inactive')::boolean, false)),
          'label', coalesce(nullif(v_opt -> v_val ->> 'label', ''), e ->> 'label', '')));
      else
        v_opt := v_opt || jsonb_build_object(v_val, jsonb_build_object(
          'label', coalesce(e ->> 'label', ''), 'inactive', coalesce((e ->> 'inactive')::boolean, false),
          'kinds', jsonb_build_array(v_kind), 'order', n));
      end if;
    end loop;
  end loop;

  -- Участники с никами: один человек на участника, главный ник — по
  -- основной роли, остальные значения — псевдонимы.
  for m in
    select c.id as uid, c.data from public.core_docs c
    where c.workspace_id = p_ws and c.kind = 'member' and c.parent_id = '' and not c.deleted
      and coalesce(c.data ->> 'role', '') in ('owner', 'teamlead', 'leadplus', 'admin', 'manager', 'os', 'viewer')
    order by (c.id = public.core_owner_uid(p_ws)) desc, (c.data ->> 'role' = 'owner') desc,
             coalesce((c.data ->> 'joinedAt')::bigint, 0), c.id
  loop
    if v_uids ? m.uid then
      continue; -- уже человек
    end if;
    v_role_kind := case m.data ->> 'role' when 'manager' then 'tech' when 'os' then 'os' else 'other' end;
    v_order := array[v_role_kind];
    if jsonb_typeof(m.data -> 'extraRoles') = 'array' then
      if m.data -> 'extraRoles' ? 'manager' then v_order := v_order || 'tech'::text; end if;
      if m.data -> 'extraRoles' ? 'os' then v_order := v_order || 'os'::text; end if;
    end if;
    v_order := v_order || array['os', 'tech', 'other'];
    v_held := '[]'::jsonb;
    for v_kind in select k from unnest(v_order) with ordinality u(k, o) group by k order by min(o) loop
      select * into meta from public.core_nick_meta(v_kind);
      v_val := nullif(m.data ->> meta.value_key, '');
      if v_val is null then
        continue;
      end if;
      if v_known ? v_val then
        v_conf := v_conf || jsonb_build_array(jsonb_build_object('kind', 'value_taken', 'value', v_val, 'nickKind', v_kind,
          'uid', m.uid, 'personId', v_known ->> v_val, 'note', 'значение уже у другого человека — не перенесено'));
        continue;
      end if;
      if v_claimed ? v_val then
        if (v_claimed ->> v_val) <> m.uid then
          v_conf := v_conf || jsonb_build_array(jsonb_build_object('kind', 'shared_value', 'value', v_val, 'nickKind', v_kind,
            'uid', m.uid, 'otherUid', v_claimed ->> v_val, 'note', 'ник закреплён за двумя участниками — оставлен первому'));
        end if;
        continue;
      end if;
      v_claimed := v_claimed || jsonb_build_object(v_val, m.uid);
      v_held := v_held || jsonb_build_array(jsonb_build_object('kind', v_kind, 'value', v_val,
        'label', coalesce(nullif(v_opt -> v_val ->> 'label', ''), m.data ->> meta.label_key, '')));
      if not (v_opt ? v_val) then
        v_conf := v_conf || jsonb_build_array(jsonb_build_object('kind', 'not_in_list', 'value', v_val, 'nickKind', v_kind,
          'uid', m.uid, 'note', 'значение есть у участника, но нет в списке ников'));
      end if;
    end loop;
    if jsonb_array_length(v_held) = 0 then
      v_nonick := v_nonick || jsonb_build_array(jsonb_build_object('uid', m.uid, 'data', m.data));
      continue;
    end if;
    v_main := v_held -> 0;
    select coalesce(array_agg(x ->> 'value' order by o), '{}') into v_aliases
    from jsonb_array_elements(v_held) with ordinality t(x, o) where o > 1;
    for e in select x from jsonb_array_elements(v_held) with ordinality t(x, o) where o > 1 loop
      v_alias := v_alias || jsonb_build_array(jsonb_build_object('personId', v_main ->> 'value', 'value', e ->> 'value',
        'nickKind', e ->> 'kind', 'label', e ->> 'label'));
    end loop;
    v_plan := v_plan || jsonb_build_array(jsonb_build_object(
      'id', v_main ->> 'value', 'label', v_main ->> 'label', 'roles', to_jsonb(public.people_roles_of_member(m.data)),
      'uid', m.uid, 'archived', false, 'aliases', to_jsonb(v_aliases), 'source', 'member'));
  end loop;

  -- Ники без держателя: человек «ждёт входа», неактуальный — в архиве.
  for v_val, e in
    select k, v from jsonb_each(v_opt) t(k, v)
    order by coalesce((v ->> 'inactive')::boolean, false), (v ->> 'order')::int
  loop
    if v_claimed ? v_val or v_known ? v_val then
      continue;
    end if;
    v_plan := v_plan || jsonb_build_array(jsonb_build_object(
      'id', v_val, 'label', e ->> 'label',
      'roles', to_jsonb(public.people_roles_norm(array(select case k when 'tech' then 'tech' when 'os' then 'os' else 'other' end
                                                    from jsonb_array_elements_text(e -> 'kinds') k))),
      'uid', null, 'archived', coalesce((e ->> 'inactive')::boolean, false), 'aliases', '[]'::jsonb, 'source', 'orphan'));
  end loop;

  -- Участники без ника: ник по роли (Owner, Тимлид, Технарь…), id = 'p_' || uid.
  for e in select x from jsonb_array_elements(v_nonick) x loop
    if v_known ? ('p_' || (e ->> 'uid')) then
      continue;
    end if;
    -- Ник по роли, не имя и не почта: таблицу people читают все участники.
    v_label := case e -> 'data' ->> 'role'
      when 'owner' then 'Owner' when 'teamlead' then 'Тимлид' when 'leadplus' then 'Тимлид+'
      when 'admin' then 'Admin' when 'manager' then 'Технарь' when 'os' then 'ОС' else 'Участник' end;
    v_conf := v_conf || jsonb_build_array(jsonb_build_object('kind', 'needs_rename', 'uid', e ->> 'uid', 'personId', 'p_' || (e ->> 'uid'),
      'note', 'у участника не было ника — дан ник по роли, переименуйте'));
    v_plan := v_plan || jsonb_build_array(jsonb_build_object(
      'id', 'p_' || (e ->> 'uid'), 'label', v_label, 'roles', to_jsonb(public.people_roles_of_member(e -> 'data')),
      'uid', e ->> 'uid', 'archived', false, 'aliases', '[]'::jsonb, 'source', 'member_no_nick'));
  end loop;

  -- Ники: уникальность без учёта регистра; второму — « 2», « 3»…
  for p in select x from jsonb_array_elements(v_plan) x loop
    v_nick := public.people_norm(regexp_replace(coalesce(p ->> 'label', ''), '[[:cntrl:]]', '', 'g'));
    if v_nick = '' then
      v_nick := left(p ->> 'id', 32);
      v_conf := v_conf || jsonb_build_array(jsonb_build_object('kind', 'empty_label', 'personId', p ->> 'id', 'note', 'подписи не было — ник = значение'));
    end if;
    if char_length(v_nick) > 32 then
      v_nick := btrim(left(v_nick, 32));
    end if;
    v_try := v_nick;
    i := 1;
    while v_taken ? lower(v_try) loop
      i := i + 1;
      v_try := btrim(left(v_nick, 32 - char_length(' ' || i))) || ' ' || i;
    end loop;
    if v_try <> v_nick then
      v_ren := v_ren || jsonb_build_array(jsonb_build_object('personId', p ->> 'id', 'uid', p -> 'uid', 'from', v_nick, 'to', v_try,
        'takenById', v_taken ->> lower(v_nick)));
    end if;
    v_taken := v_taken || jsonb_build_object(lower(v_try), p ->> 'id');
    if char_length(v_try) < 2 or char_length(v_try) > 20 then
      v_conf := v_conf || jsonb_build_array(jsonb_build_object('kind', 'nick_length', 'personId', p ->> 'id', 'nick', v_try,
        'note', 'ник вне 2–20 знаков — перенесён как есть, поправьте переименованием'));
    end if;
    v_people := v_people || jsonb_build_array((p - 'label') || jsonb_build_object('nick', v_try));
    if p ->> 'source' = 'orphan' then
      v_orph := v_orph || jsonb_build_array(jsonb_build_object('id', p ->> 'id', 'nick', v_try, 'roles', p -> 'roles', 'archived', p -> 'archived'));
    end if;
  end loop;

  return jsonb_build_object('workspaceId', p_ws, 'people', v_people, 'conflicts', v_conf, 'renamed', v_ren,
                            'aliases', v_alias, 'orphans', v_orph, 'existing', v_existing);
end;
$$;
revoke all on function public.people_plan(text) from public, anon, authenticated;

create or replace function public.people_migration_report(p_workspace text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if not public.people_console_or_owner(p_workspace) then
    raise exception 'Отчёт переноса — только Owner' using errcode = '42501';
  end if;
  if not exists (select 1 from public.rows_workspaces w where w.workspace_id = p_workspace) then
    raise exception 'Workspace не найден' using errcode = 'P0002';
  end if;
  return public.people_plan(p_workspace) || jsonb_build_object('dryRun', true);
end;
$$;

create or replace function public.people_migrate(p_workspace text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_plan jsonb;
  p jsonb;
  now_ms bigint := public.people_ms();
  n integer := 0;
  k integer;
begin
  if not public.people_console_or_owner(p_workspace) then
    raise exception 'Перенос людей — только Owner' using errcode = '42501';
  end if;
  if not exists (select 1 from public.rows_workspaces w where w.workspace_id = p_workspace) then
    raise exception 'Workspace не найден' using errcode = 'P0002';
  end if;
  -- Два переноса одного workspace разом не идут.
  perform pg_advisory_xact_lock(hashtext('people_migrate:' || p_workspace));
  v_plan := public.people_plan(p_workspace);
  for p in select x from jsonb_array_elements(v_plan -> 'people') x loop
    insert into public.people (workspace_id, id, nick, nick_lower, roles, uid, archived, aliases, created_at, updated_at, created_by)
    values (p_workspace, p ->> 'id', p ->> 'nick', lower(p ->> 'nick'),
            array(select jsonb_array_elements_text(p -> 'roles')), nullif(p ->> 'uid', ''),
            coalesce((p ->> 'archived')::boolean, false), array(select jsonb_array_elements_text(p -> 'aliases')),
            now_ms, now_ms, coalesce(public.rows_uid(), 'migration'))
    on conflict do nothing;
    get diagnostics k = row_count;
    n := n + k;
  end loop;
  return v_plan || jsonb_build_object('dryRun', false, 'inserted', n);
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Права на функции.
-- ---------------------------------------------------------------------
revoke all on function public.person_nick_check(text, text, text) from public;
revoke all on function public.person_create(text, text, text[]) from public;
revoke all on function public.person_rename(text, text, text) from public;
revoke all on function public.person_set_roles(text, text, text[]) from public;
revoke all on function public.person_archive(text, text, boolean) from public;
revoke all on function public.person_invite(text, text) from public;
revoke all on function public.person_invite_peek(text) from public;
revoke all on function public.person_invite_link(text, text) from public;
revoke all on function public.person_bind(text) from public;
revoke all on function public.person_approve_join(text, text, text, text, text, text[]) from public;
revoke all on function public.person_suggest_for_join(text, text) from public;
revoke all on function public.people_migration_report(text) from public;
revoke all on function public.people_migrate(text) from public;
grant execute on function public.person_nick_check(text, text, text) to anon, authenticated;
grant execute on function public.person_create(text, text, text[]) to anon, authenticated;
grant execute on function public.person_rename(text, text, text) to anon, authenticated;
grant execute on function public.person_set_roles(text, text, text[]) to anon, authenticated;
grant execute on function public.person_archive(text, text, boolean) to anon, authenticated;
grant execute on function public.person_invite(text, text) to anon, authenticated;
grant execute on function public.person_invite_peek(text) to anon, authenticated;
grant execute on function public.person_invite_link(text, text) to anon, authenticated;
grant execute on function public.person_bind(text) to anon, authenticated;
grant execute on function public.person_approve_join(text, text, text, text, text, text[]) to anon, authenticated;
grant execute on function public.person_suggest_for_join(text, text) to anon, authenticated;
grant execute on function public.people_migration_report(text) to anon, authenticated;
grant execute on function public.people_migrate(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 6. Звонок из базы (тот же механизм, что в 20261059): people →
--    nova:{ws}[~соль]:people. Нет функции звонка (база без 20261059) —
--    пропускаем.
-- ---------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.nova_db_ring_trg()') is null then
    return;
  end if;
  execute 'drop trigger if exists people_db_ring_ins on public.people';
  execute 'drop trigger if exists people_db_ring_upd on public.people';
  execute 'drop trigger if exists people_db_ring_del on public.people';
  execute $t$create trigger people_db_ring_ins after insert on public.people
    referencing new table as nova_ring_new for each statement execute function public.nova_db_ring_trg('people')$t$;
  execute $t$create trigger people_db_ring_upd after update on public.people
    referencing old table as nova_ring_old new table as nova_ring_new for each statement execute function public.nova_db_ring_trg('people')$t$;
  execute $t$create trigger people_db_ring_del after delete on public.people
    referencing old table as nova_ring_old for each statement execute function public.nova_db_ring_trg('people')$t$;
end $$;
