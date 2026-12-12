-- =====================================================================
-- Nova CRM — стажёр, взятый в команду, появляется в «Команде».
--
-- Ошибка: intern_promote (20261056) заводит участника (core_docs member +
-- ник в techNickOptions), но не человека в таблице people (20261060). После
-- переноса ников «Команда» строится по people — и взятый стажёр «пропадал».
--
-- Исправление без переписывания intern_promote: триггер на interns — когда
-- у стажёра появляется promoted_at, человек в people заводится (или
-- привязывается) в той же транзакции. Только в workspace, где люди уже
-- перенесены (в people есть строки): до переноса «Команда» работает по-старому,
-- а people_migrate сам подберёт участника.
--   * человек с этим uid уже есть — добавить роль tech, снять архив;
--   * есть человек с тем же ником без аккаунта — привязать к uid (это он);
--   * ник у человека с другим аккаунтом — отказ «ник занят» (promote откатится);
--   * иначе — новый человек: id = значение тех-ника (как у перенесённых),
--     ник = подпись ника, роль tech.
-- Плюс разовая досборка: уже взятые стажёры без человека.
-- Файл повторяемый; существующих функций не меняет.
-- =====================================================================

create or replace function public.intern_people_ensure(p_ws text, p_uid text, p_actor text) returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  meta record;
  v_data jsonb;
  v_nick text;
  v_value text;
  v_id text;
  per public.people%rowtype;
  now_ms bigint := public.people_ms();
begin
  if p_uid is null or p_uid = '' then return; end if;
  -- Люди не перенесены — «Команда» старая, ничего не делаем.
  if not exists (select 1 from public.people p where p.workspace_id = p_ws) then return; end if;

  select c.data into v_data from public.core_docs c
  where c.workspace_id = p_ws and c.kind = 'member' and c.parent_id = '' and c.id = p_uid and not c.deleted;
  if v_data is null then return; end if;

  select * into meta from public.core_nick_meta('tech');
  v_nick := public.people_norm(coalesce(nullif(v_data ->> meta.label_key, ''), nullif(v_data ->> 'name', ''), ''));
  v_value := nullif(v_data ->> meta.value_key, '');

  -- 1. Уже есть человек с этим аккаунтом.
  select * into per from public.people p where p.workspace_id = p_ws and p.uid = p_uid;
  if found then
    update public.people p
    set roles = public.people_roles_norm(array_append(p.roles, 'tech')), archived = false, updated_at = now_ms
    where p.workspace_id = p_ws and p.id = per.id
      and (not ('tech' = any (p.roles)) or p.archived);
    return;
  end if;

  if v_nick = '' then return; end if;

  -- 2. Человек с тем же ником.
  select * into per from public.people p where p.workspace_id = p_ws and p.nick_lower = lower(v_nick);
  if found then
    if per.uid is not null then
      raise exception 'interns: nick taken: %', per.nick using errcode = '23505';
    end if;
    update public.people p
    set uid = p_uid, roles = public.people_roles_norm(array_append(p.roles, 'tech')), archived = false, updated_at = now_ms
    where p.workspace_id = p_ws and p.id = per.id;
    return;
  end if;

  -- 3. Новый человек.
  v_id := v_value;
  if v_id is null or exists (
    select 1 from public.people p where p.workspace_id = p_ws and (p.id = v_id or v_id = any (p.aliases))
  ) then
    v_id := public.people_new_id(p_ws);
  end if;
  insert into public.people (workspace_id, id, nick, nick_lower, roles, uid, archived, aliases, created_at, updated_at, created_by)
  values (p_ws, v_id, v_nick, lower(v_nick), array['tech'], p_uid, false, '{}', now_ms, now_ms, coalesce(p_actor, 'intern_promote'));
end;
$$;
revoke all on function public.intern_people_ensure(text, text, text) from public, anon, authenticated;

create or replace function public.interns_promoted_people() returns trigger
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  if new.promoted_at is not null and (tg_op = 'INSERT' or old.promoted_at is null) then
    perform public.intern_people_ensure(new.workspace_id, new.uid, coalesce(new.promoted_by, public.rows_uid()));
  end if;
  return new;
end;
$$;
revoke all on function public.interns_promoted_people() from public, anon, authenticated;

drop trigger if exists interns_30_promoted_people on public.interns;
create trigger interns_30_promoted_people after insert or update of promoted_at on public.interns
  for each row execute function public.interns_promoted_people();

-- Досборка: уже взятые стажёры, которых нет в people. Конфликт ника у
-- одного не должен ронять остальных (и весь деплой).
do $$
declare
  r record;
begin
  for r in
    select i.workspace_id, i.uid, i.promoted_by from public.interns i
    where i.promoted_at is not null and i.uid is not null
      and not exists (select 1 from public.people p where p.workspace_id = i.workspace_id and p.uid = i.uid)
  loop
    begin
      perform public.intern_people_ensure(r.workspace_id, r.uid, coalesce(r.promoted_by, 'intern_promote'));
    exception when others then
      raise notice 'intern_people_ensure %/%: %', r.workspace_id, r.uid, sqlerrm;
    end;
  end loop;
end;
$$;
