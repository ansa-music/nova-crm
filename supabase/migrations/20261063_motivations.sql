-- =====================================================================
-- 20261063: «Мотивашки» — ответственный записывает технарю мотивашку
-- (5 000 / 10 000 ₸ и т. п.), видят все участники workspace.
-- Просьба владельца 12.12.2026: «функция с одним ответственным — могут
-- смотреть все — ответственный записывает какому-то технарю мотивашку —
-- ничего общего с дашбордом и таблицами не имеет». Уточнение того же дня:
-- записывать могут ответственный И Тимлиды (Тимлид, Тимлид+), плюс Owner.
--
-- Это НЕ касса и НЕ KPI: ни дашборд, ни отчёты, ни «Фортуна», ни столы эти
-- таблицы не читают.
--
--   motivation_settings — одна строка на workspace: ответственный.
--   motivations         — записи. Удаление мягкое (deleted_at): «Отменить»
--                          в тосте возвращает ту же запись.
--
-- Обе таблицы закрыты API-ролям целиком (RLS включён, политик нет, прав нет).
-- Всё — через SECURITY DEFINER функции:
--   motivations_get(ws, month 'YYYY-MM')   — любой участник: ответственный,
--       можно ли мне писать, записи месяца.
--   motivation_set_responsible(ws, uid|null) — только Owner (rows_is_owner).
--       Ответственный — любой участник workspace.
--   motivation_save(ws, args)    — «писатели»: Owner, Тимлид, Тимлид+
--       (rows_lead_workspaces) и текущий ответственный. Без args.id — новая
--       запись (не чаще 30 за 10 минут на человека), с id — правка.
--       Получатель — участник, который работает за столом (Технарь основной
--       или второй ролью, Owner по роли или создатель workspace), не сам
--       пишущий. Сумма — целые ₸ от 1 до 10 000 000, «за что» ≤ 200
--       символов, дата — не раньше 400 дней назад и не позже 31 дня вперёд.
--   motivation_set_paid(ws, id, paid) — «Выдано», писатели.
--   motivation_delete(ws, id) / motivation_restore(ws, id) — писатели.
--   Писатели правят, удаляют и отмечают «Выдано» ЛЮБЫЕ записи workspace
--   (не только свои): записей единицы, а исправлять за прежнего
--   ответственного кто-то должен. Сняли с ответственного / с роли Тимлида —
--   права пропадают сразу (проверка по текущим данным на каждом вызове).
--
-- Живость — звонок из базы (20261059): тема nova:{ws}:motiv на обеих
-- таблицах. Уведомление получателю шлёт клиент (send_notifications), как
-- остальные уведомления. nova_schema_version не поднимаем: без таблиц
-- клиент показывает «раздел ещё не включён». Файл идемпотентен.
--
-- Коды отказов: 42501 — права, 22023 — неверные данные, P0002 — записи нет,
-- NV420 — получатель не технарь/не участник, NV421 — слишком часто,
-- NV422 — себе нельзя.
-- =====================================================================

create table if not exists public.motivation_settings (
  workspace_id text primary key references public.rows_workspaces (workspace_id) on delete cascade,
  responsible_uid text,
  updated_at bigint not null default 0,
  updated_by text
);

create table if not exists public.motivations (
  workspace_id text not null references public.rows_workspaces (workspace_id) on delete cascade,
  id text not null,
  recipient_uid text not null,
  recipient_name text not null default '',
  amount numeric(12, 0) not null check (amount > 0 and amount <= 10000000),
  note text not null default '' check (char_length(note) <= 200),
  on_date date not null,
  paid boolean not null default false,
  paid_at bigint,
  created_by text not null,
  created_by_name text not null default '',
  created_at bigint not null,
  updated_at bigint not null,
  deleted_at bigint,
  primary key (workspace_id, id)
);
create index if not exists motivations_by_date on public.motivations (workspace_id, on_date desc, created_at desc);
create index if not exists motivations_by_author on public.motivations (workspace_id, created_by, created_at desc);

alter table public.motivation_settings enable row level security;
alter table public.motivations enable row level security;
-- Политик нет: прямой доступ закрыт и правами, и RLS.
revoke all on public.motivation_settings from public, anon, authenticated;
revoke all on public.motivations from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Помощники (закрыты API-ролям).
-- ---------------------------------------------------------------------
create or replace function public.motivation_now_ms() returns bigint
language sql volatile
set search_path = public, pg_temp
as $$ select (extract(epoch from clock_timestamp()) * 1000)::bigint $$;
revoke all on function public.motivation_now_ms() from public, anon, authenticated;

-- Кто сейчас может записывать: Owner, Тимлид, Тимлид+ или ответственный.
create or replace function public.motivation_can_write(p_workspace text) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select public.rows_uid() is not null
    and coalesce(public.rows_is_member(p_workspace), false)
    and (
      coalesce(public.rows_is_owner(p_workspace), false)
      or p_workspace in (select public.rows_lead_workspaces())
      or exists (
        select 1 from public.motivation_settings s
        where s.workspace_id = p_workspace and s.responsible_uid = public.rows_uid()
      )
    )
$$;
revoke all on function public.motivation_can_write(text) from public, anon, authenticated;

create or replace function public.motivation_json(r public.motivations) returns jsonb
language sql immutable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', r.id, 'recipientUid', r.recipient_uid, 'recipientName', r.recipient_name,
    'amount', r.amount, 'note', r.note, 'onDate', to_char(r.on_date, 'YYYY-MM-DD'),
    'paid', r.paid, 'paidAt', r.paid_at,
    'createdBy', r.created_by, 'createdByName', r.created_by_name,
    'createdAt', r.created_at, 'updatedAt', r.updated_at)
$$;
revoke all on function public.motivation_json(public.motivations) from public, anon, authenticated;

create or replace function public.motivation_settings_json(p_workspace text) returns jsonb
language sql stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'responsibleUid', s.responsible_uid,
    'updatedAt', coalesce(s.updated_at, 0),
    'updatedBy', s.updated_by)
  from (select p_workspace as ws) x
  left join public.motivation_settings s on s.workspace_id = x.ws
$$;
revoke all on function public.motivation_settings_json(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Чтение: любой участник.
-- ---------------------------------------------------------------------
create or replace function public.motivations_get(p_workspace text, p_month text)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_from date;
begin
  if public.rows_uid() is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'motivations_get: не участник workspace' using errcode = '42501';
  end if;
  if p_month is null or p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'motivations_get: месяц YYYY-MM' using errcode = '22023';
  end if;
  v_from := to_date(p_month || '-01', 'YYYY-MM-DD');
  return jsonb_build_object(
    'settings', public.motivation_settings_json(p_workspace),
    'canWrite', public.motivation_can_write(p_workspace),
    'items', coalesce((
      select jsonb_agg(public.motivation_json(m) order by m.on_date desc, m.created_at desc)
      from public.motivations m
      where m.workspace_id = p_workspace and m.deleted_at is null
        and m.on_date >= v_from and m.on_date < (v_from + interval '1 month')::date
    ), '[]'::jsonb));
end;
$$;
revoke all on function public.motivations_get(text, text) from public;
grant execute on function public.motivations_get(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Ответственный: только Owner.
-- ---------------------------------------------------------------------
create or replace function public.motivation_set_responsible(p_workspace text, p_uid text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_uid text := nullif(btrim(coalesce(p_uid, '')), '');
begin
  if me is null or not coalesce(public.rows_is_member(p_workspace), false)
     or not coalesce(public.rows_is_owner(p_workspace), false) then
    raise exception 'motivation_set_responsible: назначает только Owner' using errcode = '42501';
  end if;
  if v_uid is not null and not exists (
    select 1 from public.rows_members m where m.workspace_id = p_workspace and m.uid = v_uid
  ) then
    raise exception 'motivation_set_responsible: человек не участник workspace' using errcode = 'NV420';
  end if;
  insert into public.motivation_settings as s (workspace_id, responsible_uid, updated_at, updated_by)
  values (p_workspace, v_uid, public.motivation_now_ms(), me)
  on conflict (workspace_id) do update
    set responsible_uid = excluded.responsible_uid, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  return public.motivation_settings_json(p_workspace);
end;
$$;
revoke all on function public.motivation_set_responsible(text, text) from public;
grant execute on function public.motivation_set_responsible(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Запись / правка.
-- args: { id?, recipientUid, recipientName, amount, note, onDate, authorName }
-- ---------------------------------------------------------------------
create or replace function public.motivation_save(p_workspace text, p_args jsonb)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_now bigint := public.motivation_now_ms();
  v_id text;
  v_recipient text;
  v_amount numeric;
  v_note text;
  v_date date;
  v_today date := (now() at time zone 'Asia/Almaty')::date;
  r public.motivations%rowtype;
begin
  if me is null or not public.motivation_can_write(p_workspace) then
    raise exception 'motivation_save: записывают ответственный, Тимлиды и Owner' using errcode = '42501';
  end if;
  if p_args is null or jsonb_typeof(p_args) <> 'object' then
    raise exception 'motivation_save: args должен быть объектом' using errcode = '22023';
  end if;

  v_recipient := nullif(btrim(public.nova_jtext(p_args, 'recipientUid', 200)), '');
  if v_recipient is null then
    raise exception 'motivation_save: кому?' using errcode = '22023';
  end if;
  -- Себе нельзя никому, кроме Owner (его решение — его деньги).
  if v_recipient = me and not coalesce(public.rows_is_owner(p_workspace), false) then
    raise exception 'Себе мотивашку записать нельзя' using errcode = 'NV422';
  end if;
  if not exists (
    select 1 from public.rows_members m
    where m.workspace_id = p_workspace and m.uid = v_recipient
      and (
        m.role in ('manager', 'owner') or 'manager' = any(m.extra_roles)
        or exists (select 1 from public.rows_workspaces w where w.workspace_id = p_workspace and w.owner_id = v_recipient)
      )
  ) then
    raise exception 'Получатель — не технарь этого workspace' using errcode = 'NV420';
  end if;

  if jsonb_typeof(p_args -> 'amount') <> 'number' then
    raise exception 'motivation_save: сумма числом' using errcode = '22023';
  end if;
  v_amount := (p_args ->> 'amount')::numeric;
  if v_amount is null or v_amount <> trunc(v_amount) or v_amount < 1 or v_amount > 10000000 then
    raise exception 'motivation_save: сумма — целые ₸ от 1 до 10 000 000' using errcode = '22023';
  end if;

  if jsonb_typeof(p_args -> 'note') = 'string' and char_length(btrim(p_args ->> 'note')) > 200 then
    raise exception 'motivation_save: «за что» — до 200 символов' using errcode = '22023';
  end if;
  v_note := btrim(public.nova_jtext(p_args, 'note', 400));

  if jsonb_typeof(p_args -> 'onDate') = 'string' then
    if (p_args ->> 'onDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'motivation_save: дата YYYY-MM-DD' using errcode = '22023';
    end if;
    begin
      v_date := to_date(p_args ->> 'onDate', 'YYYY-MM-DD');
    exception when others then
      raise exception 'motivation_save: неверная дата' using errcode = '22023';
    end;
    if to_char(v_date, 'YYYY-MM-DD') <> p_args ->> 'onDate' then
      raise exception 'motivation_save: неверная дата' using errcode = '22023';
    end if;
  else
    v_date := v_today;
  end if;
  if v_date < v_today - 400 or v_date > v_today + 31 then
    raise exception 'motivation_save: дата слишком далеко' using errcode = '22023';
  end if;

  v_id := nullif(btrim(public.nova_jtext(p_args, 'id', 100)), '');
  if v_id is null then
    -- Лимит частоты: не больше 30 новых записей за 10 минут на человека.
    if (
      select count(*) from public.motivations m
      where m.workspace_id = p_workspace and m.created_by = me and m.created_at > v_now - 600000
    ) >= 30 then
      raise exception 'Слишком часто — подождите пару минут' using errcode = 'NV421';
    end if;
    insert into public.motivations (
      workspace_id, id, recipient_uid, recipient_name, amount, note, on_date,
      created_by, created_by_name, created_at, updated_at)
    values (
      p_workspace, 'mot_' || replace(gen_random_uuid()::text, '-', ''), v_recipient,
      public.nova_jtext(p_args, 'recipientName', 120), v_amount, v_note, v_date,
      me, public.nova_jtext(p_args, 'authorName', 120), v_now, v_now)
    returning * into r;
  else
    update public.motivations m set
      recipient_uid = v_recipient,
      recipient_name = public.nova_jtext(p_args, 'recipientName', 120),
      amount = v_amount,
      note = v_note,
      on_date = v_date,
      updated_at = v_now
    where m.workspace_id = p_workspace and m.id = v_id and m.deleted_at is null
    returning * into r;
    if not found then
      raise exception 'motivation_save: записи нет' using errcode = 'P0002';
    end if;
  end if;
  return public.motivation_json(r);
end;
$$;
revoke all on function public.motivation_save(text, jsonb) from public;
grant execute on function public.motivation_save(text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------
-- «Выдано».
-- ---------------------------------------------------------------------
create or replace function public.motivation_set_paid(p_workspace text, p_id text, p_paid boolean)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  r public.motivations%rowtype;
begin
  if public.rows_uid() is null or not public.motivation_can_write(p_workspace) then
    raise exception 'motivation_set_paid: отмечают ответственный, Тимлиды и Owner' using errcode = '42501';
  end if;
  if p_paid is null then
    raise exception 'motivation_set_paid: выдано или нет?' using errcode = '22023';
  end if;
  update public.motivations m set
    paid = p_paid,
    paid_at = case when p_paid then public.motivation_now_ms() else null end,
    updated_at = public.motivation_now_ms()
  where m.workspace_id = p_workspace and m.id = p_id and m.deleted_at is null
  returning * into r;
  if not found then
    raise exception 'motivation_set_paid: записи нет' using errcode = 'P0002';
  end if;
  return public.motivation_json(r);
end;
$$;
revoke all on function public.motivation_set_paid(text, text, boolean) from public;
grant execute on function public.motivation_set_paid(text, text, boolean) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Удаление (мягкое) и «Отменить».
-- ---------------------------------------------------------------------
create or replace function public.motivation_delete(p_workspace text, p_id text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  r public.motivations%rowtype;
begin
  if public.rows_uid() is null or not public.motivation_can_write(p_workspace) then
    raise exception 'motivation_delete: удаляют ответственный, Тимлиды и Owner' using errcode = '42501';
  end if;
  update public.motivations m set deleted_at = public.motivation_now_ms(), updated_at = public.motivation_now_ms()
  where m.workspace_id = p_workspace and m.id = p_id and m.deleted_at is null
  returning * into r;
  if not found then
    raise exception 'motivation_delete: записи нет' using errcode = 'P0002';
  end if;
  return public.motivation_json(r);
end;
$$;
revoke all on function public.motivation_delete(text, text) from public;
grant execute on function public.motivation_delete(text, text) to anon, authenticated;

create or replace function public.motivation_restore(p_workspace text, p_id text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  r public.motivations%rowtype;
begin
  if public.rows_uid() is null or not public.motivation_can_write(p_workspace) then
    raise exception 'motivation_restore: возвращают ответственный, Тимлиды и Owner' using errcode = '42501';
  end if;
  update public.motivations m set deleted_at = null, updated_at = public.motivation_now_ms()
  where m.workspace_id = p_workspace and m.id = p_id and m.deleted_at is not null
  returning * into r;
  if not found then
    raise exception 'motivation_restore: записи нет' using errcode = 'P0002';
  end if;
  return public.motivation_json(r);
end;
$$;
revoke all on function public.motivation_restore(text, text) from public;
grant execute on function public.motivation_restore(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Звонок из базы (20261059): nova:{ws}:motiv. Нет функции звонка
-- (частичная копия схемы) — триггеры не ставим.
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  if to_regprocedure('public.nova_db_ring_trg()') is null then
    return;
  end if;
  foreach t in array array['motivations', 'motivation_settings'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_db_ring_ins', t);
    execute format('drop trigger if exists %I on public.%I', t || '_db_ring_upd', t);
    execute format('drop trigger if exists %I on public.%I', t || '_db_ring_del', t);
    execute format('create trigger %I after insert on public.%I referencing new table as nova_ring_new
      for each statement execute function public.nova_db_ring_trg(%L)', t || '_db_ring_ins', t, 'motiv');
    execute format('create trigger %I after update on public.%I referencing old table as nova_ring_old new table as nova_ring_new
      for each statement execute function public.nova_db_ring_trg(%L)', t || '_db_ring_upd', t, 'motiv');
    execute format('create trigger %I after delete on public.%I referencing old table as nova_ring_old
      for each statement execute function public.nova_db_ring_trg(%L)', t || '_db_ring_del', t, 'motiv');
  end loop;
end $$;
