-- =====================================================================
-- 20261064: «Очередь ОС» — заказы ОС получают по очереди.
-- Просьба владельца 12.12.2026: «функция типа очередь ОС — видно только
-- осникам и тимлидам — ставится очередь и получают заказы себе на стол по
-- очереди, даёт тимлид или 1 из ответственных — ночные смены и обычные —
-- быстро менять и ставить — заказы авто ставились в шаблон при выдаче».
--
-- Видят раздел ТОЛЬКО: ОС (основной или второй ролью), Тимлид, Тимлид+,
-- Owner. Ответственные (их назначают Owner и Тимлиды) — только из ОС, так
-- что круг видящих не расширяется.
--
--   os_queue_settings     — одна строка на workspace: границы смен (минуты
--                            от полуночи по Алматы) и rev — номер версии
--                            очереди (растёт на каждой правке состава/порядка
--                            и на каждой выдаче). Строка — она же замок
--                            выдачи (select … for update).
--   os_queue_responsibles — кто кроме руководства выдаёт и правит очередь.
--   os_queue_members      — состав: человек стоит не больше чем в одной
--                            смене ('day' / 'night'), pos — порядок, paused —
--                            «отошёл» (пропускается).
--   os_queue_templates    — запомненный состав смены («Сохранить состав» /
--                            «Вернуть состав»).
--   os_queue_issues       — журнал выдач: кто, кому, когда, смена, краткие
--                            поля (summary) и разобранный заказ (payload) для
--                            записи строки на стол ОС; статус доставки
--                            pending → delivered, или cancelled.
--
-- Порядок (round-robin): «следующий» — первый по pos НЕ на паузе и с ролью
-- ОС. Выданный уходит в конец смены. «Пропустить» — следующий уходит в
-- конец без заказа. «Поставить следующим» — в начало.
--
-- Запись строки заказа на стол ОС делает КЛИЕНТ тем же сервисом, что и
-- остальной код (addOsDeskOrderRow): база не знает ключей столбцов стола и
-- хранилища строк (Firestore ИЛИ Supabase). Доставку ведёт сессия самого
-- получателя (в свой стол права есть всегда), страховка — сессия Owner через
-- 20 с. Двойную запись исключает захват os_queue_claim: одна сессия за раз
-- (даже две вкладки одного uid — у каждой свой claim_token от базы), захват
-- живёт 2 минуты и продлевается os_queue_renew перед записью строки; повтор
-- после сбоя находит уже записанную строку по служебной ячейке с id выдачи.
-- После неудачи (os_queue_release) выдача ждёт next_try_at: 15 с, 30 с, …,
-- до 10 минут — ни звонок, ни опрос её раньше не отдадут. Звонок из базы на
-- os_queue_issues НЕ звенит, если менялись только служебные поля захвата.
--
-- Все таблицы закрыты API-ролям целиком (RLS без политик + revoke), всё —
-- SECURITY DEFINER функциями. Живость — звонок из базы nova:{ws}:osq.
-- nova_schema_version не поднимаем: без таблиц клиент показывает «раздел
-- ещё не включён». Файл идемпотентен.
--
-- Коды отказов: 42501 — права, 22023 — неверные данные, P0002 — записи нет,
-- NV420 — человек не ОС / не в очереди, NV421 — слишком часто,
-- NV409 — очередь изменилась (версия), NV423 — нельзя отменить.
-- =====================================================================

create table if not exists public.os_queue_settings (
  workspace_id text primary key references public.rows_workspaces (workspace_id) on delete cascade,
  day_start integer not null default 540 check (day_start >= 0 and day_start < 1440),
  night_start integer not null default 1260 check (night_start >= 0 and night_start < 1440),
  rev bigint not null default 0,
  updated_at bigint not null default 0,
  updated_by text
);

create table if not exists public.os_queue_responsibles (
  workspace_id text not null references public.rows_workspaces (workspace_id) on delete cascade,
  uid text not null,
  added_by text,
  added_at bigint not null default 0,
  primary key (workspace_id, uid)
);

create table if not exists public.os_queue_members (
  workspace_id text not null references public.rows_workspaces (workspace_id) on delete cascade,
  uid text not null,
  shift text not null check (shift in ('day', 'night')),
  pos integer not null default 0,
  paused boolean not null default false,
  updated_at bigint not null default 0,
  primary key (workspace_id, uid)
);
create index if not exists os_queue_members_by_shift on public.os_queue_members (workspace_id, shift, pos);

create table if not exists public.os_queue_templates (
  workspace_id text not null references public.rows_workspaces (workspace_id) on delete cascade,
  shift text not null check (shift in ('day', 'night')),
  uids text[] not null default '{}',
  saved_at bigint not null default 0,
  saved_by text,
  primary key (workspace_id, shift)
);

create table if not exists public.os_queue_issues (
  workspace_id text not null references public.rows_workspaces (workspace_id) on delete cascade,
  id text not null,
  shift text not null check (shift in ('day', 'night')),
  recipient_uid text not null,
  recipient_name text not null default '',
  issued_by text not null,
  issued_by_name text not null default '',
  issued_at bigint not null,
  summary jsonb not null default '{}'::jsonb,
  payload jsonb not null default '{}'::jsonb,
  -- Порядок смены ДО выдачи (для «Отменить») и версия очереди ПОСЛЕ неё.
  prev_order jsonb not null default '[]'::jsonb,
  rev_after bigint not null default 0,
  status text not null default 'pending' check (status in ('pending', 'delivered', 'cancelled')),
  claim_uid text,
  claim_at bigint,
  claim_token text,
  next_try_at bigint,
  attempts integer not null default 0,
  last_error text,
  delivered_at bigint,
  delivered_by text,
  desk_page text,
  desk_tab text,
  desk_row text,
  cancelled_at bigint,
  cancelled_by text,
  primary key (workspace_id, id)
);
alter table public.os_queue_issues add column if not exists claim_token text;
alter table public.os_queue_issues add column if not exists next_try_at bigint;
create index if not exists os_queue_issues_by_time on public.os_queue_issues (workspace_id, issued_at desc);
create index if not exists os_queue_issues_pending on public.os_queue_issues (workspace_id, recipient_uid) where status = 'pending';
create index if not exists os_queue_issues_by_issuer on public.os_queue_issues (workspace_id, issued_by, issued_at desc);

alter table public.os_queue_settings enable row level security;
alter table public.os_queue_responsibles enable row level security;
alter table public.os_queue_members enable row level security;
alter table public.os_queue_templates enable row level security;
alter table public.os_queue_issues enable row level security;
-- Политик нет: прямой доступ закрыт и правами, и RLS.
revoke all on public.os_queue_settings from public, anon, authenticated;
revoke all on public.os_queue_responsibles from public, anon, authenticated;
revoke all on public.os_queue_members from public, anon, authenticated;
revoke all on public.os_queue_templates from public, anon, authenticated;
revoke all on public.os_queue_issues from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Помощники (закрыты API-ролям).
-- ---------------------------------------------------------------------
create or replace function public.os_queue_now_ms() returns bigint
language sql volatile
set search_path = public, pg_temp
as $$ select (extract(epoch from clock_timestamp()) * 1000)::bigint $$;
revoke all on function public.os_queue_now_ms() from public, anon, authenticated;

-- Человек — ОС этого workspace (основной или второй ролью).
-- Срок захвата выдачи: столько сессия держит её, не продлевая.
create or replace function public.os_queue_lease_ms() returns bigint
language sql immutable
set search_path = public, pg_temp
as $$ select 120000::bigint $$;
revoke all on function public.os_queue_lease_ms() from public, anon, authenticated;

create or replace function public.os_queue_is_os(p_workspace text, p_uid text) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.rows_members m
    where m.workspace_id = p_workspace and m.uid = p_uid
      and (m.role = 'os' or 'os' = any (m.extra_roles))
  )
$$;
revoke all on function public.os_queue_is_os(text, text) from public, anon, authenticated;

-- Руководство: Owner (создатель или роль owner), Тимлид, Тимлид+.
create or replace function public.os_queue_is_lead(p_workspace text) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select public.rows_uid() is not null
    and coalesce(public.rows_is_member(p_workspace), false)
    and (
      coalesce(public.rows_is_owner(p_workspace), false)
      or p_workspace in (select public.rows_lead_workspaces())
    )
$$;
revoke all on function public.os_queue_is_lead(text) from public, anon, authenticated;

-- Видит раздел: руководство или ОС.
create or replace function public.os_queue_can_view(p_workspace text) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select public.rows_uid() is not null
    and coalesce(public.rows_is_member(p_workspace), false)
    and (
      public.os_queue_is_lead(p_workspace)
      or public.os_queue_is_os(p_workspace, public.rows_uid())
    )
$$;
revoke all on function public.os_queue_can_view(text) from public, anon, authenticated;

-- Выдаёт и правит очередь: руководство или ответственный, у которого
-- осталась роль ОС (сняли роль — права пропали сразу).
create or replace function public.os_queue_can_manage(p_workspace text) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select public.rows_uid() is not null
    and coalesce(public.rows_is_member(p_workspace), false)
    and (
      public.os_queue_is_lead(p_workspace)
      or (
        public.os_queue_is_os(p_workspace, public.rows_uid())
        and exists (
          select 1 from public.os_queue_responsibles r
          where r.workspace_id = p_workspace and r.uid = public.rows_uid()
        )
      )
    )
$$;
revoke all on function public.os_queue_can_manage(text) from public, anon, authenticated;

-- Строка настроек (заводится при первой правке) и рост версии.
create or replace function public.os_queue_touch(p_workspace text) returns bigint
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_rev bigint;
begin
  insert into public.os_queue_settings as s (workspace_id, rev, updated_at, updated_by)
  values (p_workspace, 1, public.os_queue_now_ms(), public.rows_uid())
  on conflict (workspace_id) do update
    set rev = s.rev + 1, updated_at = excluded.updated_at, updated_by = excluded.updated_by
  returning rev into v_rev;
  return v_rev;
end;
$$;
revoke all on function public.os_queue_touch(text) from public, anon, authenticated;

-- Перенумеровать смену 1..n по текущему порядку.
create or replace function public.os_queue_renumber(p_workspace text, p_shift text) returns void
language sql volatile security definer
set search_path = public, pg_temp
as $$
  update public.os_queue_members m set pos = x.rn
  from (
    select uid, row_number() over (order by pos, updated_at, uid) as rn
    from public.os_queue_members
    where workspace_id = p_workspace and shift = p_shift
  ) x
  where m.workspace_id = p_workspace and m.uid = x.uid and m.pos is distinct from x.rn
$$;
revoke all on function public.os_queue_renumber(text, text) from public, anon, authenticated;

-- «Следующий» смены: первый по порядку, не на паузе, с ролью ОС.
create or replace function public.os_queue_next(p_workspace text, p_shift text) returns text
language sql stable security definer
set search_path = public, pg_temp
as $$
  select m.uid from public.os_queue_members m
  where m.workspace_id = p_workspace and m.shift = p_shift and not m.paused
    and public.os_queue_is_os(p_workspace, m.uid)
  order by m.pos, m.uid
  limit 1
$$;
revoke all on function public.os_queue_next(text, text) from public, anon, authenticated;

create or replace function public.os_queue_check_shift(p_shift text) returns void
language plpgsql immutable
set search_path = public, pg_temp
as $$
begin
  if p_shift is null or p_shift not in ('day', 'night') then
    raise exception 'Смена — day или night' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.os_queue_check_shift(text) from public, anon, authenticated;

create or replace function public.os_queue_issue_json(r public.os_queue_issues, p_full boolean) returns jsonb
language sql immutable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', r.id, 'shift', r.shift,
    'recipientUid', r.recipient_uid, 'recipientName', r.recipient_name,
    'issuedBy', r.issued_by, 'issuedByName', r.issued_by_name, 'issuedAt', r.issued_at,
    'summary', r.summary,
    'status', r.status,
    'deliveredAt', r.delivered_at,
    'desk', case when r.desk_row is null then null
                 else jsonb_build_object('page', r.desk_page, 'tab', coalesce(r.desk_tab, ''), 'row', r.desk_row) end,
    'cancelledAt', r.cancelled_at, 'cancelledBy', r.cancelled_by,
    'attempts', r.attempts, 'lastError', r.last_error, 'nextTryAt', r.next_try_at,
    'cancelUntil', r.issued_at + 180000)
  || case when p_full then jsonb_build_object('payload', r.payload) else '{}'::jsonb end
$$;
revoke all on function public.os_queue_issue_json(public.os_queue_issues, boolean) from public, anon, authenticated;

-- Снимок очереди целиком — его возвращают чтение и все правки.
create or replace function public.os_queue_state(p_workspace text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_manage boolean := public.os_queue_can_manage(p_workspace);
  v_lead boolean := public.os_queue_is_lead(p_workspace);
  v_now bigint := public.os_queue_now_ms();
begin
  return jsonb_build_object(
    'settings', coalesce((
      select jsonb_build_object('dayStart', s.day_start, 'nightStart', s.night_start, 'rev', s.rev, 'updatedAt', s.updated_at)
      from public.os_queue_settings s where s.workspace_id = p_workspace
    ), jsonb_build_object('dayStart', 540, 'nightStart', 1260, 'rev', 0, 'updatedAt', 0)),
    'canManage', v_manage,
    'canAssign', v_lead,
    'isOs', public.os_queue_is_os(p_workspace, me),
    'now', v_now,
    'responsibles', coalesce((
      select jsonb_agg(r.uid order by r.added_at, r.uid)
      from public.os_queue_responsibles r where r.workspace_id = p_workspace
    ), '[]'::jsonb),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
          'uid', m.uid, 'shift', m.shift, 'pos', m.pos, 'paused', m.paused,
          'eligible', public.os_queue_is_os(p_workspace, m.uid))
        order by m.shift, m.pos, m.uid)
      from public.os_queue_members m where m.workspace_id = p_workspace
    ), '[]'::jsonb),
    'next', jsonb_build_object(
      'day', public.os_queue_next(p_workspace, 'day'),
      'night', public.os_queue_next(p_workspace, 'night')),
    'templates', jsonb_build_object(
      'day', coalesce((select to_jsonb(t.uids) from public.os_queue_templates t where t.workspace_id = p_workspace and t.shift = 'day'), '[]'::jsonb),
      'night', coalesce((select to_jsonb(t.uids) from public.os_queue_templates t where t.workspace_id = p_workspace and t.shift = 'night'), '[]'::jsonb)),
    -- Журнал за 36 часов: хватает на «сегодня» и на ночную смену через полночь.
    -- Разобранный заказ (payload) — только тем, кто выдаёт, и получателю.
    'issues', coalesce((
      select jsonb_agg(public.os_queue_issue_json(i, v_manage or i.recipient_uid = me) order by i.issued_at desc)
      from public.os_queue_issues i
      where i.workspace_id = p_workspace and i.issued_at > v_now - 36 * 3600000
        and i.id in (
          select x.id from public.os_queue_issues x
          where x.workspace_id = p_workspace and x.issued_at > v_now - 36 * 3600000
          order by x.issued_at desc
          limit 300)
    ), '[]'::jsonb));
end;
$$;
revoke all on function public.os_queue_state(text) from public, anon, authenticated;

create or replace function public.os_queue_require_view(p_workspace text) returns void
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if public.rows_uid() is null or not public.os_queue_can_view(p_workspace) then
    raise exception 'Очередь ОС видят только ОС, Тимлиды и Owner' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.os_queue_require_view(text) from public, anon, authenticated;

create or replace function public.os_queue_require_manage(p_workspace text) returns void
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if public.rows_uid() is null or not public.os_queue_can_manage(p_workspace) then
    raise exception 'Очередь правят Тимлиды, Owner и ответственные' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.os_queue_require_manage(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Чтение.
-- ---------------------------------------------------------------------
create or replace function public.os_queue_get(p_workspace text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  perform public.os_queue_require_view(p_workspace);
  return public.os_queue_state(p_workspace);
end;
$$;
revoke all on function public.os_queue_get(text) from public;
grant execute on function public.os_queue_get(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Границы смен: руководство и ответственные.
-- ---------------------------------------------------------------------
create or replace function public.os_queue_set_bounds(p_workspace text, p_day_start integer, p_night_start integer)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  perform public.os_queue_require_manage(p_workspace);
  if p_day_start is null or p_night_start is null
     or p_day_start < 0 or p_day_start >= 1440 or p_night_start < 0 or p_night_start >= 1440
     or p_day_start = p_night_start then
    raise exception 'Границы смен — минуты 0…1439, разные' using errcode = '22023';
  end if;
  perform public.os_queue_touch(p_workspace);
  update public.os_queue_settings set day_start = p_day_start, night_start = p_night_start
  where workspace_id = p_workspace;
  return public.os_queue_state(p_workspace);
end;
$$;
revoke all on function public.os_queue_set_bounds(text, integer, integer) from public;
grant execute on function public.os_queue_set_bounds(text, integer, integer) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Ответственные: назначают Owner и Тимлиды; ответственный — только ОС.
-- ---------------------------------------------------------------------
create or replace function public.os_queue_set_responsible(p_workspace text, p_uid text, p_on boolean)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid text := nullif(btrim(coalesce(p_uid, '')), '');
begin
  if public.rows_uid() is null or not public.os_queue_is_lead(p_workspace) then
    raise exception 'Ответственных назначают Owner и Тимлиды' using errcode = '42501';
  end if;
  if v_uid is null or p_on is null then
    raise exception 'Кого и что сделать?' using errcode = '22023';
  end if;
  if p_on then
    if not public.os_queue_is_os(p_workspace, v_uid) then
      raise exception 'Ответственный — только ОС этого workspace' using errcode = 'NV420';
    end if;
    insert into public.os_queue_responsibles (workspace_id, uid, added_by, added_at)
    values (p_workspace, v_uid, public.rows_uid(), public.os_queue_now_ms())
    on conflict (workspace_id, uid) do nothing;
  else
    delete from public.os_queue_responsibles where workspace_id = p_workspace and uid = v_uid;
  end if;
  perform public.os_queue_touch(p_workspace);
  return public.os_queue_state(p_workspace);
end;
$$;
revoke all on function public.os_queue_set_responsible(text, text, boolean) from public;
grant execute on function public.os_queue_set_responsible(text, text, boolean) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Состав: добавить в смену (или перенести из другой — в конец), убрать.
-- ---------------------------------------------------------------------
create or replace function public.os_queue_add(p_workspace text, p_uid text, p_shift text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uid text := nullif(btrim(coalesce(p_uid, '')), '');
  v_now bigint := public.os_queue_now_ms();
  v_pos integer;
begin
  perform public.os_queue_require_manage(p_workspace);
  perform public.os_queue_check_shift(p_shift);
  if v_uid is null or not public.os_queue_is_os(p_workspace, v_uid) then
    raise exception 'В очередь ставятся только ОС этого workspace' using errcode = 'NV420';
  end if;
  select coalesce(max(pos), 0) + 1 into v_pos
  from public.os_queue_members where workspace_id = p_workspace and shift = p_shift and uid <> v_uid;
  insert into public.os_queue_members as m (workspace_id, uid, shift, pos, paused, updated_at)
  values (p_workspace, v_uid, p_shift, v_pos, false, v_now)
  on conflict (workspace_id, uid) do update
    set shift = excluded.shift,
        -- Уже в этой смене — место не меняем.
        pos = case when m.shift = excluded.shift then m.pos else excluded.pos end,
        paused = case when m.shift = excluded.shift then m.paused else false end,
        updated_at = excluded.updated_at;
  perform public.os_queue_renumber(p_workspace, 'day');
  perform public.os_queue_renumber(p_workspace, 'night');
  perform public.os_queue_touch(p_workspace);
  return public.os_queue_state(p_workspace);
end;
$$;
revoke all on function public.os_queue_add(text, text, text) from public;
grant execute on function public.os_queue_add(text, text, text) to anon, authenticated;

create or replace function public.os_queue_remove(p_workspace text, p_uid text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_shift text;
begin
  perform public.os_queue_require_manage(p_workspace);
  delete from public.os_queue_members where workspace_id = p_workspace and uid = p_uid
  returning shift into v_shift;
  if v_shift is not null then
    perform public.os_queue_renumber(p_workspace, v_shift);
  end if;
  perform public.os_queue_touch(p_workspace);
  return public.os_queue_state(p_workspace);
end;
$$;
revoke all on function public.os_queue_remove(text, text) from public;
grant execute on function public.os_queue_remove(text, text) to anon, authenticated;

-- Очистить смену целиком (конец смены).
create or replace function public.os_queue_clear(p_workspace text, p_shift text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  perform public.os_queue_require_manage(p_workspace);
  perform public.os_queue_check_shift(p_shift);
  delete from public.os_queue_members where workspace_id = p_workspace and shift = p_shift;
  perform public.os_queue_touch(p_workspace);
  return public.os_queue_state(p_workspace);
end;
$$;
revoke all on function public.os_queue_clear(text, text) from public;
grant execute on function public.os_queue_clear(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Порядок: целиком (перетаскивание) и по одному (кнопки).
-- p_uids — новый порядок смены; кого в списке нет — остаются после, в
-- прежнем порядке; чужих/лишних uid не бывает (игнорируются).
-- ---------------------------------------------------------------------
create or replace function public.os_queue_reorder(p_workspace text, p_shift text, p_uids text[])
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_now bigint := public.os_queue_now_ms();
begin
  perform public.os_queue_require_manage(p_workspace);
  perform public.os_queue_check_shift(p_shift);
  if p_uids is null or array_length(p_uids, 1) is null or array_length(p_uids, 1) > 200 then
    raise exception 'Порядок — список до 200 человек' using errcode = '22023';
  end if;
  update public.os_queue_members m set
    pos = coalesce(array_position(p_uids, m.uid), 100000 + m.pos),
    updated_at = v_now
  where m.workspace_id = p_workspace and m.shift = p_shift;
  perform public.os_queue_renumber(p_workspace, p_shift);
  perform public.os_queue_touch(p_workspace);
  return public.os_queue_state(p_workspace);
end;
$$;
revoke all on function public.os_queue_reorder(text, text, text[]) from public;
grant execute on function public.os_queue_reorder(text, text, text[]) to anon, authenticated;

-- p_op: up | down | first («поставить следующим») | last.
create or replace function public.os_queue_move(p_workspace text, p_uid text, p_op text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_shift text;
  v_pos integer;
  v_other text;
  v_other_pos integer;
begin
  perform public.os_queue_require_manage(p_workspace);
  select shift, pos into v_shift, v_pos from public.os_queue_members
  where workspace_id = p_workspace and uid = p_uid
  for update;
  if v_shift is null then
    raise exception 'Человека нет в очереди' using errcode = 'NV420';
  end if;
  if p_op = 'first' then
    update public.os_queue_members set pos = (
      select coalesce(min(pos), 1) - 1 from public.os_queue_members where workspace_id = p_workspace and shift = v_shift)
    where workspace_id = p_workspace and uid = p_uid;
  elsif p_op = 'last' then
    update public.os_queue_members set pos = (
      select coalesce(max(pos), 0) + 1 from public.os_queue_members where workspace_id = p_workspace and shift = v_shift)
    where workspace_id = p_workspace and uid = p_uid;
  elsif p_op in ('up', 'down') then
    if p_op = 'up' then
      select uid, pos into v_other, v_other_pos from public.os_queue_members
      where workspace_id = p_workspace and shift = v_shift and pos < v_pos
      order by pos desc limit 1;
    else
      select uid, pos into v_other, v_other_pos from public.os_queue_members
      where workspace_id = p_workspace and shift = v_shift and pos > v_pos
      order by pos asc limit 1;
    end if;
    if v_other is not null then
      update public.os_queue_members set pos = v_other_pos where workspace_id = p_workspace and uid = p_uid;
      update public.os_queue_members set pos = v_pos where workspace_id = p_workspace and uid = v_other;
    end if;
  else
    raise exception 'Действие — up, down, first или last' using errcode = '22023';
  end if;
  perform public.os_queue_renumber(p_workspace, v_shift);
  perform public.os_queue_touch(p_workspace);
  return public.os_queue_state(p_workspace);
end;
$$;
revoke all on function public.os_queue_move(text, text, text) from public;
grant execute on function public.os_queue_move(text, text, text) to anon, authenticated;

-- «Пропустить»: следующий уходит в конец без заказа. p_rev — версия, на
-- которую смотрел человек (null — без проверки): пропускать «вчерашнего»
-- следующего нельзя.
create or replace function public.os_queue_skip(p_workspace text, p_shift text, p_rev bigint)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_rev bigint;
  v_next text;
begin
  perform public.os_queue_require_manage(p_workspace);
  perform public.os_queue_check_shift(p_shift);
  insert into public.os_queue_settings (workspace_id) values (p_workspace) on conflict do nothing;
  select rev into v_rev from public.os_queue_settings where workspace_id = p_workspace for update;
  if p_rev is not null and p_rev <> v_rev then
    raise exception 'Очередь изменилась — посмотрите, кто теперь следующий' using errcode = 'NV409';
  end if;
  v_next := public.os_queue_next(p_workspace, p_shift);
  if v_next is null then
    raise exception 'В смене некого пропускать' using errcode = 'NV420';
  end if;
  update public.os_queue_members set pos = (
    select max(pos) + 1 from public.os_queue_members where workspace_id = p_workspace and shift = p_shift)
  where workspace_id = p_workspace and uid = v_next;
  perform public.os_queue_renumber(p_workspace, p_shift);
  perform public.os_queue_touch(p_workspace);
  return public.os_queue_state(p_workspace);
end;
$$;
revoke all on function public.os_queue_skip(text, text, bigint) from public;
grant execute on function public.os_queue_skip(text, text, bigint) to anon, authenticated;

-- Пауза («отошёл») / «на месте»: тот, кто правит очередь, — любому; ОС —
-- только себе и только если стоит в очереди.
create or replace function public.os_queue_set_paused(p_workspace text, p_uid text, p_paused boolean)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
begin
  perform public.os_queue_require_view(p_workspace);
  if p_paused is null then
    raise exception 'Пауза или нет?' using errcode = '22023';
  end if;
  if not (public.os_queue_can_manage(p_workspace) or (p_uid = me and public.os_queue_is_os(p_workspace, me))) then
    raise exception 'Паузу ставят себе сами или Тимлиды и ответственные' using errcode = '42501';
  end if;
  update public.os_queue_members set paused = p_paused, updated_at = public.os_queue_now_ms()
  where workspace_id = p_workspace and uid = p_uid;
  if not found then
    raise exception 'Человека нет в очереди' using errcode = 'NV420';
  end if;
  perform public.os_queue_touch(p_workspace);
  return public.os_queue_state(p_workspace);
end;
$$;
revoke all on function public.os_queue_set_paused(text, text, boolean) from public;
grant execute on function public.os_queue_set_paused(text, text, boolean) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Запомненный состав смены.
-- ---------------------------------------------------------------------
create or replace function public.os_queue_save_template(p_workspace text, p_shift text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  perform public.os_queue_require_manage(p_workspace);
  perform public.os_queue_check_shift(p_shift);
  insert into public.os_queue_templates as t (workspace_id, shift, uids, saved_at, saved_by)
  values (
    p_workspace, p_shift,
    coalesce((select array_agg(m.uid order by m.pos, m.uid) from public.os_queue_members m
              where m.workspace_id = p_workspace and m.shift = p_shift), '{}'),
    public.os_queue_now_ms(), public.rows_uid())
  on conflict (workspace_id, shift) do update
    set uids = excluded.uids, saved_at = excluded.saved_at, saved_by = excluded.saved_by;
  perform public.os_queue_touch(p_workspace);
  return public.os_queue_state(p_workspace);
end;
$$;
revoke all on function public.os_queue_save_template(text, text) from public;
grant execute on function public.os_queue_save_template(text, text) to anon, authenticated;

-- Вернуть запомненный состав: смена = ровно он (кто ОС до сих пор), в его
-- порядке; люди из другой смены переезжают сюда.
create or replace function public.os_queue_apply_template(p_workspace text, p_shift text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_uids text[];
  v_now bigint := public.os_queue_now_ms();
begin
  perform public.os_queue_require_manage(p_workspace);
  perform public.os_queue_check_shift(p_shift);
  select uids into v_uids from public.os_queue_templates where workspace_id = p_workspace and shift = p_shift;
  if v_uids is null or array_length(v_uids, 1) is null then
    raise exception 'Состав этой смены ещё не сохраняли' using errcode = 'P0002';
  end if;
  delete from public.os_queue_members where workspace_id = p_workspace and shift = p_shift;
  insert into public.os_queue_members as m (workspace_id, uid, shift, pos, paused, updated_at)
  select p_workspace, u.uid, p_shift, u.ord::integer, false, v_now
  from unnest(v_uids) with ordinality as u(uid, ord)
  where public.os_queue_is_os(p_workspace, u.uid)
  on conflict (workspace_id, uid) do update
    set shift = excluded.shift, pos = excluded.pos, paused = false, updated_at = excluded.updated_at;
  perform public.os_queue_renumber(p_workspace, 'day');
  perform public.os_queue_renumber(p_workspace, 'night');
  perform public.os_queue_touch(p_workspace);
  return public.os_queue_state(p_workspace);
end;
$$;
revoke all on function public.os_queue_apply_template(text, text) from public;
grant execute on function public.os_queue_apply_template(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Выдача. Атомарно: проверка версии (замок — строка настроек), сдвиг
-- получателя в конец смены, запись в журнал. Строку на стол ОС пишет
-- клиент (см. шапку файла) — выдача остаётся «pending» до доставки.
-- args: { recipientName, issuerName, summary: {client, minutes, total},
--         payload: {...разобранный заказ...} }
-- p_rev — версия, на которую смотрел выдающий (обязательна).
-- ---------------------------------------------------------------------
create or replace function public.os_queue_issue(p_workspace text, p_shift text, p_recipient text, p_rev bigint, p_args jsonb)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_now bigint := public.os_queue_now_ms();
  v_rev bigint;
  v_prev jsonb;
  v_client text;
  v_summary jsonb;
  v_payload jsonb;
  r public.os_queue_issues%rowtype;
begin
  perform public.os_queue_require_manage(p_workspace);
  perform public.os_queue_check_shift(p_shift);
  if p_args is null or jsonb_typeof(p_args) <> 'object' then
    raise exception 'args должен быть объектом' using errcode = '22023';
  end if;
  if p_rev is null then
    raise exception 'Нужна версия очереди' using errcode = '22023';
  end if;
  -- Замок выдачи: две выдачи разом идут по очереди, вторая видит новую версию.
  insert into public.os_queue_settings (workspace_id) values (p_workspace) on conflict do nothing;
  select rev into v_rev from public.os_queue_settings where workspace_id = p_workspace for update;
  if p_rev <> v_rev then
    raise exception 'Очередь изменилась — посмотрите, кто теперь следующий' using errcode = 'NV409';
  end if;
  if not exists (
    select 1 from public.os_queue_members m
    where m.workspace_id = p_workspace and m.uid = p_recipient and m.shift = p_shift
  ) or not public.os_queue_is_os(p_workspace, p_recipient) then
    raise exception 'Получатель — не ОС этой смены' using errcode = 'NV420';
  end if;

  v_summary := case when jsonb_typeof(p_args -> 'summary') = 'object' then p_args -> 'summary' else '{}'::jsonb end;
  v_client := btrim(public.nova_jtext(v_summary, 'client', 120));
  if v_client = '' then
    raise exception 'Нет имени клиента' using errcode = '22023';
  end if;
  v_payload := case when jsonb_typeof(p_args -> 'payload') = 'object' then p_args -> 'payload' else '{}'::jsonb end;
  if length(v_payload::text) > 20000 then
    raise exception 'Заказ слишком длинный' using errcode = '22023';
  end if;
  v_summary := jsonb_build_object(
    'client', v_client,
    'minutes', public.nova_jnum(v_summary, 'minutes'),
    'total', public.nova_jnum(v_summary, 'total'));

  -- Лимит частоты: не больше 40 выдач за 10 минут на выдающего.
  if (
    select count(*) from public.os_queue_issues i
    where i.workspace_id = p_workspace and i.issued_by = me and i.issued_at > v_now - 600000
  ) >= 40 then
    raise exception 'Слишком часто — подождите пару минут' using errcode = 'NV421';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('uid', m.uid, 'pos', m.pos, 'paused', m.paused) order by m.pos), '[]'::jsonb)
  into v_prev
  from public.os_queue_members m where m.workspace_id = p_workspace and m.shift = p_shift;

  update public.os_queue_members set
    pos = (select max(pos) + 1 from public.os_queue_members where workspace_id = p_workspace and shift = p_shift),
    updated_at = v_now
  where workspace_id = p_workspace and uid = p_recipient;
  perform public.os_queue_renumber(p_workspace, p_shift);
  v_rev := public.os_queue_touch(p_workspace);

  insert into public.os_queue_issues (
    workspace_id, id, shift, recipient_uid, recipient_name, issued_by, issued_by_name, issued_at,
    summary, payload, prev_order, rev_after)
  values (
    p_workspace, 'osq_' || replace(gen_random_uuid()::text, '-', ''), p_shift, p_recipient,
    public.nova_jtext(p_args, 'recipientName', 120), me, public.nova_jtext(p_args, 'issuerName', 120), v_now,
    v_summary, v_payload, v_prev, v_rev)
  returning * into r;

  return jsonb_build_object('issue', public.os_queue_issue_json(r, true), 'state', public.os_queue_state(p_workspace));
end;
$$;
revoke all on function public.os_queue_issue(text, text, text, bigint, jsonb) from public;
grant execute on function public.os_queue_issue(text, text, text, bigint, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Отмена последней выдачи смены в течение 3 минут. Очередь: если после
-- выдачи её не меняли — порядок возвращается ровно прежним; меняли —
-- получатель ставится следующим. Строку со стола база не трогает (её пишет
-- клиент, и её могли уже начать вести) — клиент подсказывает удалить.
-- Пока выдача ложится на стол (захват свежий), отменять нельзя — NV423.
-- ---------------------------------------------------------------------
create or replace function public.os_queue_cancel(p_workspace text, p_id text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_now bigint := public.os_queue_now_ms();
  v_rev bigint;
  r public.os_queue_issues%rowtype;
begin
  perform public.os_queue_require_manage(p_workspace);
  insert into public.os_queue_settings (workspace_id) values (p_workspace) on conflict do nothing;
  select rev into v_rev from public.os_queue_settings where workspace_id = p_workspace for update;
  select * into r from public.os_queue_issues where workspace_id = p_workspace and id = p_id for update;
  if not found then
    raise exception 'Выдачи нет' using errcode = 'P0002';
  end if;
  if r.status = 'cancelled' then
    raise exception 'Выдачу уже отменили' using errcode = 'NV423';
  end if;
  if r.issued_at < v_now - 180000 then
    raise exception 'Отменить можно в течение 3 минут' using errcode = 'NV423';
  end if;
  if exists (
    select 1 from public.os_queue_issues i
    where i.workspace_id = p_workspace and i.shift = r.shift and i.status <> 'cancelled'
      and (i.issued_at > r.issued_at or (i.issued_at = r.issued_at and i.id > r.id))
  ) then
    raise exception 'Отменить можно только последнюю выдачу смены' using errcode = 'NV423';
  end if;
  if r.status = 'pending' and r.claim_at is not null and r.claim_at > v_now - public.os_queue_lease_ms() then
    raise exception 'Заказ прямо сейчас ложится на стол — повторите через пару секунд' using errcode = 'NV423';
  end if;

  if v_rev = r.rev_after then
    -- Очередь не трогали: ровно прежний порядок и паузы.
    update public.os_queue_members m set pos = (p.e ->> 'pos')::integer, paused = (p.e ->> 'paused')::boolean, updated_at = v_now
    from jsonb_array_elements(r.prev_order) as p(e)
    where m.workspace_id = p_workspace and m.shift = r.shift and m.uid = p.e ->> 'uid';
  else
    update public.os_queue_members set pos = (
      select coalesce(min(pos), 1) - 1 from public.os_queue_members where workspace_id = p_workspace and shift = r.shift)
    where workspace_id = p_workspace and uid = r.recipient_uid and shift = r.shift;
  end if;
  perform public.os_queue_renumber(p_workspace, r.shift);
  perform public.os_queue_touch(p_workspace);

  -- Захват не трогаем: сессия, чей захват протух посреди записи, всё равно
  -- сообщит адрес своим токеном (delivered), и клиент подскажет удалить строку.
  update public.os_queue_issues set status = 'cancelled', cancelled_at = v_now, cancelled_by = me
  where workspace_id = p_workspace and id = p_id
  returning * into r;
  return jsonb_build_object('issue', public.os_queue_issue_json(r, true), 'state', public.os_queue_state(p_workspace));
end;
$$;
revoke all on function public.os_queue_cancel(text, text) from public;
grant execute on function public.os_queue_cancel(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Доставка на стол ОС (клиент).
-- os_queue_pending — что этой сессии довезти: свои выдачи (получатель) и,
-- у Owner, чужие, висящие дольше 20 с (страховка, как у биржи).
-- os_queue_claim — захват с токеном (одна сессия за раз, даже у одного uid;
-- живёт os_queue_lease_ms, продлевается os_queue_renew). Не отдаёт выдачу
-- раньше next_try_at.
-- os_queue_delivered — адрес строки; os_queue_release — сбой, отпустить с
-- паузой 15 с × 2^(попытка-1), не больше 10 минут. Оба — по токену.
-- ---------------------------------------------------------------------
create or replace function public.os_queue_pending(p_workspace text)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_now bigint := public.os_queue_now_ms();
  v_owner boolean;
begin
  perform public.os_queue_require_view(p_workspace);
  v_owner := coalesce(public.rows_is_owner(p_workspace), false);
  return coalesce((
    select jsonb_agg(public.os_queue_issue_json(i, true) order by i.issued_at)
    from public.os_queue_issues i
    where i.workspace_id = p_workspace and i.status = 'pending'
      and i.issued_at > v_now - 7 * 86400000
      and (i.recipient_uid = me or (v_owner and i.issued_at < v_now - 20000))
      and (i.claim_at is null or i.claim_at < v_now - public.os_queue_lease_ms())
      and coalesce(i.next_try_at, 0) <= v_now
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.os_queue_pending(text) from public;
grant execute on function public.os_queue_pending(text) to anon, authenticated;

create or replace function public.os_queue_claim(p_workspace text, p_id text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_now bigint := public.os_queue_now_ms();
  v_token text;
  r public.os_queue_issues%rowtype;
begin
  perform public.os_queue_require_view(p_workspace);
  select * into r from public.os_queue_issues where workspace_id = p_workspace and id = p_id for update;
  if not found then
    raise exception 'Выдачи нет' using errcode = 'P0002';
  end if;
  if r.recipient_uid <> me and not coalesce(public.rows_is_owner(p_workspace), false) then
    raise exception 'Довозит получатель или Owner' using errcode = '42501';
  end if;
  -- Живой захват не отдаём НИКОМУ, в том числе тому же uid: вторая вкладка
  -- или второе устройство того же человека иначе записали бы строку дважды.
  if r.status <> 'pending'
     or (r.claim_at is not null and r.claim_at > v_now - public.os_queue_lease_ms())
     or coalesce(r.next_try_at, 0) > v_now then
    return null;
  end if;
  v_token := gen_random_uuid()::text;
  update public.os_queue_issues set claim_uid = me, claim_at = v_now, claim_token = v_token, attempts = attempts + 1
  where workspace_id = p_workspace and id = p_id
  returning * into r;
  return public.os_queue_issue_json(r, true) || jsonb_build_object('claimToken', v_token);
end;
$$;
revoke all on function public.os_queue_claim(text, text) from public;
grant execute on function public.os_queue_claim(text, text) to anon, authenticated;

-- Продлить захват перед записью строки (запись бывает долгой: создать
-- вкладку месяца, прочитать строки). false — захват уже не наш.
create or replace function public.os_queue_renew(p_workspace text, p_id text, p_token text)
returns boolean
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  n integer;
begin
  perform public.os_queue_require_view(p_workspace);
  update public.os_queue_issues set claim_at = public.os_queue_now_ms()
  where workspace_id = p_workspace and id = p_id and status = 'pending'
    and claim_token = p_token and claim_uid = public.rows_uid() and claim_at is not null;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;
revoke all on function public.os_queue_renew(text, text, text) from public;
grant execute on function public.os_queue_renew(text, text, text) to anon, authenticated;

drop function if exists public.os_queue_delivered(text, text, text, text, text);
create or replace function public.os_queue_delivered(p_workspace text, p_id text, p_token text, p_page text, p_tab text, p_row text)
returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  r public.os_queue_issues%rowtype;
begin
  perform public.os_queue_require_view(p_workspace);
  if nullif(btrim(coalesce(p_page, '')), '') is null or nullif(btrim(coalesce(p_row, '')), '') is null then
    raise exception 'Нужен адрес строки' using errcode = '22023';
  end if;
  select * into r from public.os_queue_issues where workspace_id = p_workspace and id = p_id for update;
  if not found then
    raise exception 'Выдачи нет' using errcode = 'P0002';
  end if;
  -- Токен проверяется независимо от статуса: отменили, пока строка ложилась
  -- (захват протух), — адрес запоминаем, статус оставляем «отменена», клиент
  -- подскажет удалить строку. Чужой или старый токен — отказ.
  if p_token is null or r.claim_token is distinct from p_token or r.claim_uid is distinct from me then
    raise exception 'Выдачу сейчас довозит другая сессия' using errcode = '42501';
  end if;
  update public.os_queue_issues set
    status = case when status = 'cancelled' then status else 'delivered' end,
    delivered_at = coalesce(delivered_at, public.os_queue_now_ms()), delivered_by = me,
    desk_page = left(p_page, 200), desk_tab = left(coalesce(p_tab, ''), 200), desk_row = left(p_row, 200),
    claim_at = null, next_try_at = null, last_error = null
  where workspace_id = p_workspace and id = p_id
  returning * into r;
  return public.os_queue_issue_json(r, true);
end;
$$;
revoke all on function public.os_queue_delivered(text, text, text, text, text, text) from public;
grant execute on function public.os_queue_delivered(text, text, text, text, text, text) to anon, authenticated;

drop function if exists public.os_queue_release(text, text, text);
create or replace function public.os_queue_release(p_workspace text, p_id text, p_token text, p_error text)
returns void
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v_now bigint := public.os_queue_now_ms();
begin
  perform public.os_queue_require_view(p_workspace);
  update public.os_queue_issues set claim_uid = null, claim_at = null, claim_token = null,
    last_error = left(coalesce(p_error, ''), 300),
    next_try_at = v_now + least(600000, 15000 * power(2, least(greatest(attempts, 1) - 1, 10))::bigint)
  where workspace_id = p_workspace and id = p_id and status = 'pending'
    and claim_token = p_token and claim_uid = public.rows_uid();
end;
$$;
revoke all on function public.os_queue_release(text, text, text, text) from public;
grant execute on function public.os_queue_release(text, text, text, text) to anon, authenticated;

-- Звонок по выдачам: как nova_db_ring_trg, но UPDATE звенит, только если
-- изменилось что-то кроме служебных полей захвата (claim_*, attempts,
-- last_error, next_try_at) — иначе каждая попытка доставки будила бы все
-- сессии, и неудачная доставка крутилась бы по кругу.
create or replace function public.os_queue_issues_ring_trg() returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  ws text;
  n integer := 0;
  skip text[] := array['claim_uid', 'claim_at', 'claim_token', 'attempts', 'last_error', 'next_try_at'];
begin
  begin
    for ws in
      select distinct nw.workspace_id
      from nova_ring_new nw
      left join nova_ring_old od on od.workspace_id = nw.workspace_id and od.id = nw.id
      where od.id is null or (to_jsonb(nw) - skip) is distinct from (to_jsonb(od) - skip)
    loop
      n := n + 1;
      exit when n > 50;
      if public.nova_db_ring_mark('t|' || ws || '|osq') then
        perform public.nova_db_ring_send(ws, 'nova', 'osq');
      end if;
    end loop;
  exception when others then
    null; -- звонок никогда не роняет запись
  end;
  return null;
end;
$$;
revoke all on function public.os_queue_issues_ring_trg() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Звонок из базы (20261059): nova:{ws}:osq. Нет функции звонка (частичная
-- копия схемы) — триггеры не ставим.
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  if to_regprocedure('public.nova_db_ring_trg()') is null then
    return;
  end if;
  foreach t in array array['os_queue_settings', 'os_queue_responsibles', 'os_queue_members', 'os_queue_templates', 'os_queue_issues'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_db_ring_ins', t);
    execute format('drop trigger if exists %I on public.%I', t || '_db_ring_upd', t);
    execute format('drop trigger if exists %I on public.%I', t || '_db_ring_del', t);
    execute format('create trigger %I after insert on public.%I referencing new table as nova_ring_new
      for each statement execute function public.nova_db_ring_trg(%L)', t || '_db_ring_ins', t, 'osq');
    if t = 'os_queue_issues' then
      execute format('create trigger %I after update on public.%I referencing old table as nova_ring_old new table as nova_ring_new
        for each statement execute function public.os_queue_issues_ring_trg()', t || '_db_ring_upd', t);
    else
      execute format('create trigger %I after update on public.%I referencing old table as nova_ring_old new table as nova_ring_new
        for each statement execute function public.nova_db_ring_trg(%L)', t || '_db_ring_upd', t, 'osq');
    end if;
    execute format('create trigger %I after delete on public.%I referencing old table as nova_ring_old
      for each statement execute function public.nova_db_ring_trg(%L)', t || '_db_ring_del', t, 'osq');
  end loop;
end $$;
