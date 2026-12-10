-- =====================================================================
-- 20261061: «Запросить отклик» — технарь, у которого отклик закрыт
-- занятостью («уже есть заказ в работе»), просит руководство откликнуть его.
-- Просьба владельца: «если у технаря уже есть заказ в работе, дать кнопку
-- „Запросить отклик“; Owner/Тимлид/Тимлид+ могут принять, отклонить или
-- просто проигнорировать».
--
--   order_claim_requests — запросы. Читают: технарь — свои, руководство
--   (rows_lead_workspaces: Owner, Тимлид, Тимлид+) — все своего workspace.
--   С клиента напрямую НИЧЕГО не пишется, только функции ниже (DEFINER):
--
--   order_claim_request(ws, order_id, args {name}) — технарь (роль Технаря
--     основная или вторая, или Owner — те же, за кого можно `order_claim_for`)
--     за себя: заказ открыт, открыт «Свободным» (`claimScope` нет / 'free' —
--     только тогда занятость закрывает отклик; при «Все» откликаются сами),
--     своего отклика нет, ожидающего запроса нет (один pending на пару
--     заказ+технарь — уникальный частичный индекс). Сама занятость
--     (`currentBusyUids`: deskLoad + карта статусов Owner) считается на
--     КЛИЕНТЕ — как и запрет обычного отклика (см. CLAUDE.md «Запреты на
--     отклик»): база её не знает.
--   order_claim_request_cancel(ws, id) — сам технарь, пока pending.
--   order_claim_request_decide(ws, id, approve) — Owner / Тимлид / Тимлид+
--     (rows_is_owner / rows_is_teamlead — та же проверка, что у
--     order_claim_for). approve = ровно `order_claim_for(ws, order, {uid, on:
--     true, name})` — та же функция, те же проверки (запреты отклика там не
--     действуют — решение руководства). Заказ уже выдан / закрыт / удалён —
--     отказ NV410, запрос остаётся как был. Отклонить можно всегда.
--   Игнор — запрос просто висит. У выданного/закрытого заказа pending-запросы
--   неактуальны: клиент показывает только запросы ОТКРЫТЫХ заказов, а
--   approve такого заказа отказывает (данные заказов не трогаем триггерами).
--
-- Живость — «звонок из базы» (20261059): тема nova:{ws}:claimreq. В
-- publication supabase_realtime таблицу не добавляем — как order_requests
-- (Postgres Changes в проде не работает).
--
-- Коды отказов: 42501 — права, P0002 — нет заказа/запроса, NV410 — заказ уже
-- не открыт, NV411 — заказ открыт всем (откликнитесь сами), NV412 — отклик
-- уже есть, NV413 — запрос уже отправлен, NV414 — запрос уже рассмотрен.
--
-- Только добавления: новая таблица, функции, триггеры звонка на ней.
-- order_write / order_claim_for / random_* не тронуты, nova_schema_version
-- не поднимаем (без таблицы клиент тихо прячет кнопки). Файл идемпотентен.
-- =====================================================================

create table if not exists public.order_claim_requests (
  workspace_id text not null references public.rows_workspaces (workspace_id) on delete cascade,
  id text not null,
  order_id text not null,
  tech_uid text not null,
  tech_name text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  decided_by text,
  decided_at bigint,
  created_at bigint not null,
  rev bigint not null default 0,
  server_at timestamptz not null default now(),
  primary key (workspace_id, id)
);
create unique index if not exists order_claim_requests_one_pending
  on public.order_claim_requests (workspace_id, order_id, tech_uid) where status = 'pending';
create index if not exists order_claim_requests_pending
  on public.order_claim_requests (workspace_id, status, created_at);

drop trigger if exists order_claim_requests_20_touch on public.order_claim_requests;
create trigger order_claim_requests_20_touch before insert or update on public.order_claim_requests
  for each row execute function public.nova_touch();

alter table public.order_claim_requests enable row level security;

drop policy if exists order_claim_requests_read on public.order_claim_requests;
create policy order_claim_requests_read on public.order_claim_requests for select to anon, authenticated
  using (
    workspace_id in (select public.rows_my_workspaces())
    and (
      tech_uid = (select public.rows_uid())
      or workspace_id in (select public.rows_lead_workspaces())
    )
  );

revoke all on public.order_claim_requests from public, anon, authenticated;
grant select on public.order_claim_requests to anon, authenticated;

-- Запрос в виде, который отдают функции (как строка select для клиента).
create or replace function public.order_claim_request_json(r public.order_claim_requests)
returns jsonb
language sql
immutable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', r.id, 'orderId', r.order_id, 'techUid', r.tech_uid, 'techName', r.tech_name,
    'status', r.status, 'decidedBy', r.decided_by, 'decidedAt', r.decided_at,
    'createdAt', r.created_at, 'rev', r.rev)
$$;

revoke all on function public.order_claim_request_json(public.order_claim_requests) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Технарь просит.
-- ---------------------------------------------------------------------
create or replace function public.order_claim_request(p_workspace text, p_order text, p_args jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  o public.work_orders%rowtype;
  r public.order_claim_requests%rowtype;
begin
  if me is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'order_claim_request: не участник workspace' using errcode = '42501';
  end if;
  if p_order is null or p_order !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'order_claim_request: неверный id заказа' using errcode = '22023';
  end if;
  -- Просят те же, за кого руководство может откликнуться (order_claim_for).
  if not exists (
    select 1 from public.rows_members m
    where m.workspace_id = p_workspace and m.uid = me
      and (m.role in ('manager', 'owner') or 'manager' = any(m.extra_roles))
  ) then
    raise exception 'order_claim_request: запрашивают отклик технари' using errcode = '42501';
  end if;

  select * into o from public.work_orders x where x.workspace_id = p_workspace and x.id = p_order;
  if not found or o.deleted then
    raise exception 'order_claim_request: заказа нет' using errcode = 'P0002';
  end if;
  if o.status <> 'open' then
    raise exception 'Заказ уже выдан или закрыт' using errcode = 'NV410';
  end if;
  if coalesce(o.data ->> 'claimScope', 'free') <> 'free' then
    raise exception 'Заказ открыт всем — откликнитесь сами' using errcode = 'NV411';
  end if;
  if coalesce((o.data -> 'claims') ? me, false) then
    raise exception 'Вы уже откликнулись на этот заказ' using errcode = 'NV412';
  end if;
  if exists (
    select 1 from public.order_claim_requests q
    where q.workspace_id = p_workspace and q.order_id = p_order and q.tech_uid = me and q.status = 'pending'
  ) then
    raise exception 'Запрос уже отправлен' using errcode = 'NV413';
  end if;

  begin
    insert into public.order_claim_requests (workspace_id, id, order_id, tech_uid, tech_name, status, created_at)
    values (p_workspace, 'ocr_' || replace(gen_random_uuid()::text, '-', ''), p_order, me,
            public.nova_jtext(p_args, 'name', 200), 'pending', v_now)
    returning * into r;
  exception when unique_violation then
    -- Два нажатия разом: второй упирается в уникальный индекс.
    raise exception 'Запрос уже отправлен' using errcode = 'NV413';
  end;
  return public.order_claim_request_json(r);
end;
$$;

revoke all on function public.order_claim_request(text, text, jsonb) from public;
grant execute on function public.order_claim_request(text, text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Технарь отменяет свой ожидающий запрос. Уже отменён — без ошибки.
-- ---------------------------------------------------------------------
create or replace function public.order_claim_request_cancel(p_workspace text, p_id text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  r public.order_claim_requests%rowtype;
begin
  if me is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'order_claim_request_cancel: не участник workspace' using errcode = '42501';
  end if;
  select * into r from public.order_claim_requests q
  where q.workspace_id = p_workspace and q.id = p_id
  for update;
  if not found then
    raise exception 'order_claim_request_cancel: запроса нет' using errcode = 'P0002';
  end if;
  if r.tech_uid <> me then
    raise exception 'order_claim_request_cancel: отменить может только сам технарь' using errcode = '42501';
  end if;
  if r.status = 'cancelled' then
    return public.order_claim_request_json(r);
  end if;
  if r.status <> 'pending' then
    raise exception 'Запрос уже рассмотрен' using errcode = 'NV414';
  end if;
  update public.order_claim_requests q set status = 'cancelled', decided_by = me, decided_at = v_now
  where q.workspace_id = p_workspace and q.id = p_id
  returning * into r;
  return public.order_claim_request_json(r);
end;
$$;

revoke all on function public.order_claim_request_cancel(text, text) from public;
grant execute on function public.order_claim_request_cancel(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Руководство решает. Ответ: { request, order } (order — только при approve,
-- ответ order_claim_for: клиент кладёт его в ленту заказов сразу).
-- ---------------------------------------------------------------------
create or replace function public.order_claim_request_decide(p_workspace text, p_id text, p_approve boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  r public.order_claim_requests%rowtype;
  o public.work_orders%rowtype;
  v_order jsonb := null;
begin
  if me is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'order_claim_request_decide: не участник workspace' using errcode = '42501';
  end if;
  if not (coalesce(public.rows_is_owner(p_workspace), false) or coalesce(public.rows_is_teamlead(p_workspace), false)) then
    raise exception 'order_claim_request_decide: решают Owner и Тимлид' using errcode = '42501';
  end if;
  if p_approve is null then
    raise exception 'order_claim_request_decide: принять или отклонить?' using errcode = '22023';
  end if;
  select * into r from public.order_claim_requests q
  where q.workspace_id = p_workspace and q.id = p_id
  for update;
  if not found then
    raise exception 'order_claim_request_decide: запроса нет' using errcode = 'P0002';
  end if;
  if r.status <> 'pending' then
    raise exception 'Запрос уже рассмотрен' using errcode = 'NV414';
  end if;

  if p_approve then
    select * into o from public.work_orders x where x.workspace_id = p_workspace and x.id = r.order_id;
    if not found or o.deleted or o.status <> 'open' then
      raise exception 'Заказ уже выдан или закрыт — откликнуть нельзя' using errcode = 'NV410';
    end if;
    -- Ровно «Отклик за технаря»: те же права и проверки, повтор — без изменений.
    v_order := public.order_claim_for(p_workspace, r.order_id,
      jsonb_build_object('uid', r.tech_uid, 'on', true, 'name', r.tech_name));
  end if;

  update public.order_claim_requests q set
    status = case when p_approve then 'approved' else 'declined' end,
    decided_by = me,
    decided_at = v_now
  where q.workspace_id = p_workspace and q.id = p_id
  returning * into r;
  return jsonb_build_object('request', public.order_claim_request_json(r), 'order', v_order);
end;
$$;

revoke all on function public.order_claim_request_decide(text, text, boolean) from public;
grant execute on function public.order_claim_request_decide(text, text, boolean) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Звонок из базы (20261059): nova:{ws}:claimreq. Нет функции звонка
-- (частичная копия схемы) — триггеры не ставим.
-- ---------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.nova_db_ring_trg()') is null then
    return;
  end if;
  drop trigger if exists order_claim_requests_db_ring_ins on public.order_claim_requests;
  drop trigger if exists order_claim_requests_db_ring_upd on public.order_claim_requests;
  drop trigger if exists order_claim_requests_db_ring_del on public.order_claim_requests;
  create trigger order_claim_requests_db_ring_ins after insert on public.order_claim_requests
    referencing new table as nova_ring_new
    for each statement execute function public.nova_db_ring_trg('claimreq');
  create trigger order_claim_requests_db_ring_upd after update on public.order_claim_requests
    referencing old table as nova_ring_old new table as nova_ring_new
    for each statement execute function public.nova_db_ring_trg('claimreq');
  create trigger order_claim_requests_db_ring_del after delete on public.order_claim_requests
    referencing old table as nova_ring_old
    for each statement execute function public.nova_db_ring_trg('claimreq');
end $$;
