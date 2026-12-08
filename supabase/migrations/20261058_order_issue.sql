-- =====================================================================
-- 20261058: выдача заказа — атомарно в базе (PLAN.md, Этап A).
--
-- Причины пропажи заказов, которые закрывает файл:
--   1. `random_draw` выбирал победителя, не глядя на заказ, а
--      `order_write('assign')` выдавал из ЛЮБОГО статуса: двое выдающих
--      выдавали один заказ дважды, вторая выдача перезаписывала первую —
--      даже когда заказ уже лежал в столе (`taken`).
--   2. Пустой слот в столе технаря выбирал браузер: два устройства технаря
--      (или технарь + сессия Owner для стола «только для Owner») брали ОДИН
--      пустой слот и затирали друг друга.
--
-- Что делает файл:
--   А. order_issue_refuse(r) — общий отказ «Заказ уже выдан: <имя>»
--      (errcode NV410, hint already_issued / cancelled / picking).
--   Б. order_write — ПОЛНАЯ копия из 20261044 (самой новой версии) с одной
--      правкой в ветке `assign`:
--        • из `open` — как раньше;
--        • тому же человеку, которому заказ уже выдан (assigned/taken), —
--          повтор: заказ как есть, без записи (так безвредна выдача с
--          клиента после того, как `random_draw` уже выдал сам);
--        • переназначить ВЫДАННЫЙ (`assigned`) другому — только явно:
--          args.fromUid = нынешний получатель («Переназначить» на экране) и
--          технарь ещё не начал забирать его в стол (нет строки с order_id);
--        • всё остальное — отказ NV410 с именем получателя.
--      Правки order_write — только в этом файле или новее.
--   В. random_draw — та же подпись (6 аргументов, клиенты не меняются), но
--      если заказ лежит в `work_orders`: строка заказа берётся `for update`,
--      бросок только у ОТКРЫТОГО заказа, права — как у `assign`, и выдача
--      победителю пишется В ТОЙ ЖЕ транзакции. Ответ — как раньше
--      ({id, winner}) плюс `order` (заказ с rev). Заказа в таблице нет
--      (Firestore-эпоха или бросок без заказа) — прежнее поведение.
--      random_redraw(..., p_from_uid) — бросок для «Переназначить» (заказ
--      `assigned` именно на p_from_uid). Обе — обёртки над random_draw_core,
--      которая закрыта API-ролям. Новая функция под новым именем, а не 7-й
--      аргумент random_draw: перегрузка с умолчанием сделала бы вызов из 6
--      именованных аргументов неоднозначным (PGRST203), если 20261044
--      накатят повторно.
--   Г. order_take_slot(ws, page, tab, order) — место в столе для заказа под
--      advisory-замком (ws, page, tab) и замком строки заказа:
--        • строка этого заказа уже есть (order_id или id `row_<order>`) — она;
--        • иначе первый ПУСТОЙ слот вкладки (как isBlankRow в клиенте, только
--          строже) — помечается order_id сразу, в той же транзакции;
--        • иначе новая пустая строка `row_<order>` с order_id в конце вкладки.
--      Ячейки по-прежнему раскладывает клиент (buildQuickOrderRow,
--      mergeColumnPicks, студия — в TS) — но уже в СВОЮ строку: второй заезд
--      (другое устройство, сессия Owner) получает ту же строку, а не второй
--      пустой слот и не чужой. Заказ, который уже не выдан (отозвали,
--      переназначили), слота не получает: NV411.
--
-- nova_schema_version НЕ поднимаем: клиент без этих функций (PGRST202)
-- работает по-старому, а `fromUid` старая база просто не читает.
-- Файл идемпотентен (create or replace), данных не меняет.
-- =====================================================================

-- ---------------------------------------------------------------------
-- А. Отказ «заказ уже выдан».
-- ---------------------------------------------------------------------
create or replace function public.order_issue_refuse(r public.work_orders) returns void
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_name text := coalesce(nullif(btrim(r.data ->> 'assignedName'), ''), r.assigned_uid, '—');
  v_detail text := jsonb_build_object(
    'status', r.status, 'assignedUid', r.assigned_uid, 'assignedName', r.data ->> 'assignedName')::text;
begin
  if r.status = 'cancelled' then
    raise exception 'Заказ отменён — выдать его нельзя'
      using errcode = 'NV410', hint = 'cancelled', detail = v_detail;
  end if;
  raise exception 'Заказ уже выдан: %', v_name
    using errcode = 'NV410', hint = 'already_issued', detail = v_detail;
end;
$$;
revoke all on function public.order_issue_refuse(public.work_orders) from public, anon, authenticated;

-- Строка пустая по содержимому: ни ячейки с непробельным значением, ни
-- визитки, ни вложений, и строка ничья (не строка-заказ ОС, не чья-то
-- копия). order_id НЕ смотрит — это решают вызывающие.
create or replace function public.order_row_empty(p_row public.desk_rows) returns boolean
language sql immutable
set search_path = public, pg_temp
as $$
  select p_row.os_uid is null
    and p_row.src_row_id is null
    and p_row.mirror_row_id is null
    and (p_row.attachments is null or coalesce(jsonb_typeof(p_row.attachments), '') <> 'array'
         or jsonb_array_length(p_row.attachments) = 0)
    and not exists (
      select 1 from jsonb_each(case when jsonb_typeof(p_row.extras) = 'object' then p_row.extras else '{}'::jsonb end) x
      where jsonb_typeof(x.value) <> 'null'
        and not (jsonb_typeof(x.value) = 'string' and (x.value #>> '{}') !~ '[^[:space:]]'))
    and not exists (
      select 1 from jsonb_each(case when jsonb_typeof(p_row.cells) = 'object' then p_row.cells else '{}'::jsonb end) c
      where jsonb_typeof(c.value) <> 'null'
        and not (jsonb_typeof(c.value) = 'string' and (c.value #>> '{}') !~ '[^[:space:]]'))
$$;
revoke all on function public.order_row_empty(public.desk_rows) from public, anon, authenticated;

-- Сколько живёт «бронь» пустого слота (order_take_slot пометил, клиент ещё
-- не вписал ячейки). Старше — заезд оборвался, слот можно освободить.
create or replace function public.order_slot_hold_ms() returns bigint
language sql immutable as $$ select 120000::bigint $$;
revoke all on function public.order_slot_hold_ms() from public, anon, authenticated;

-- Технарь уже забирает заказ: в СТОЛЕ ТЕХНАРЯ есть строка этого заказа —
-- заполненная или свежая бронь. Строку-источник на столе ОС (sendOsRowToExchange
-- ставит ей order_id) и строки-копии ОС (os_uid) не считаем: иначе заказ со
-- стола ОС нельзя было бы переназначить никогда.
create or replace function public.order_desk_row_exists(p_workspace text, p_order text) returns boolean
language sql stable
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.desk_rows d
    where d.workspace_id = p_workspace and d.order_id = p_order
      and d.os_uid is null
      and not exists (select 1 from public.rows_page_acl a
                      where a.workspace_id = d.workspace_id and a.page_id = d.page_id and a.os_desk)
      and (not public.order_row_empty(d)
           or d.updated_at > (extract(epoch from clock_timestamp()) * 1000)::bigint - public.order_slot_hold_ms()))
$$;
revoke all on function public.order_desk_row_exists(text, text) from public, anon, authenticated;

-- Снять бронь заказа с ПУСТЫХ слотов в столах технарей (заказ отозван,
-- отменён, удалён или переназначен). p_stale_only — только просроченные
-- брони (переназначение: свежая бронь значит «технарь вписывает прямо сейчас»).
create or replace function public.order_release_slots(p_workspace text, p_order text, p_stale_only boolean)
returns void
language sql volatile
set search_path = public, pg_temp
as $$
  update public.desk_rows d
  set order_id = null, updated_at = (extract(epoch from clock_timestamp()) * 1000)::bigint
  where d.workspace_id = p_workspace and d.order_id = p_order
    and public.order_row_empty(d)
    and not exists (select 1 from public.rows_page_acl a
                    where a.workspace_id = d.workspace_id and a.page_id = d.page_id and a.os_desk)
    and (not p_stale_only
         or d.updated_at <= (extract(epoch from clock_timestamp()) * 1000)::bigint - public.order_slot_hold_ms())
$$;
revoke all on function public.order_release_slots(text, text, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Б. order_write — полная копия 20261044 + правка ветки assign (20261058).
-- ---------------------------------------------------------------------
create or replace function public.order_write(p_workspace text, p_id text, p_op text, p_args jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_full boolean;
  v_issue boolean;
  r public.work_orders%rowtype;
  d jsonb;
  v_scope text;
  v_src jsonb;
  v_name text;
  v_rev bigint;
  v_uid text;
begin
  if me is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'order_write: не участник workspace' using errcode = '42501';
  end if;
  if p_id is null or p_id !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'order_write: неверный id заказа' using errcode = '22023';
  end if;
  if p_args is null or coalesce(jsonb_typeof(p_args), '') <> 'object' then
    p_args := '{}'::jsonb;
  end if;
  v_full := coalesce(public.rows_is_owner(p_workspace), false) or coalesce(public.rows_is_teamlead(p_workspace), false);
  v_issue := v_full or coalesce(public.rows_has_role(p_workspace, 'os'), false);

  -- --- Новый заказ ---------------------------------------------------
  if p_op = 'create' then
    if not v_issue then
      raise exception 'order_write: заказы выдают Owner, Тимлид и ОС' using errcode = '42501';
    end if;
    select * into r from public.work_orders o where o.workspace_id = p_workspace and o.id = p_id;
    if found then
      -- Повтор той же записи (сбой ответа) — тот же заказ; чужой id — отказ.
      if r.created_by <> me then
        raise exception 'order_write: такой заказ уже есть' using errcode = '42501';
      end if;
      return r.data || jsonb_build_object('rev', r.rev, 'deleted', r.deleted);
    end if;
    v_scope := coalesce(p_args ->> 'claimScope', 'free');
    if v_scope not in ('free', 'all') then
      raise exception 'order_write: claimScope — только free или all' using errcode = '22023';
    end if;
    v_src := null;
    if jsonb_typeof(p_args -> 'osSource') = 'object'
       and jsonb_typeof(p_args -> 'osSource' -> 'pageId') = 'string'
       and jsonb_typeof(p_args -> 'osSource' -> 'rowId') = 'string' then
      v_src := jsonb_build_object(
        'pageId', left(p_args -> 'osSource' ->> 'pageId', 200),
        'tabId', case when jsonb_typeof(p_args -> 'osSource' -> 'tabId') = 'string'
                      then to_jsonb(left(p_args -> 'osSource' ->> 'tabId', 200)) else 'null'::jsonb end,
        'rowId', left(p_args -> 'osSource' ->> 'rowId', 200));
    end if;
    d := jsonb_build_object(
      'id', p_id,
      'workspaceId', p_workspace,
      'client', public.nova_jtext(p_args, 'client', 300),
      'phone', public.nova_jtext(p_args, 'phone', 64),
      'link', public.nova_jtext(p_args, 'link', 2000),
      'deadline', public.nova_jnum(p_args, 'deadline'),
      'urgency', case when p_args ->> 'urgency' in ('fire', 'urgent', 'normal') then p_args ->> 'urgency' else 'normal' end,
      'price', public.nova_jnum(p_args, 'price'),
      'persons', public.nova_jnum(p_args, 'persons'),
      'minutes', public.nova_jnum(p_args, 'minutes'),
      'note', public.nova_jtext(p_args, 'note', 2000),
      'osValue', public.nova_jtext(p_args, 'osValue', 200),
      'osLabel', public.nova_jtext(p_args, 'osLabel', 200),
      'createdBy', me,
      'createdByName', public.nova_jtext(p_args, 'createdByName', 200),
      'status', 'open',
      'claims', '{}'::jsonb,
      'assignedUid', null, 'assignedName', null, 'assignedAt', null, 'assignedBy', null,
      'takenAt', null, 'takenPageId', null, 'takenSubPageId', null, 'takenRowId', null,
      'cancelledAt', null,
      'claimScope', v_scope,
      'createdAt', v_now,
      'updatedAt', v_now);
    if v_src is not null then
      d := d || jsonb_build_object('osSource', v_src);
    end if;
    insert into public.work_orders (workspace_id, id, status, created_by, assigned_uid, data, created_at, updated_at)
    values (p_workspace, p_id, 'open', me, null, d, v_now, v_now)
    returning rev into v_rev;
    return d || jsonb_build_object('rev', v_rev, 'deleted', false);
  end if;

  -- --- Операции над существующим заказом -----------------------------
  select * into r from public.work_orders o
  where o.workspace_id = p_workspace and o.id = p_id
  for update;
  if not found or r.deleted then
    raise exception 'order_write: заказа нет' using errcode = 'P0002';
  end if;
  d := r.data;

  if p_op = 'claim' then
    if not (coalesce(public.rows_has_role(p_workspace, 'manager'), false)
            or coalesce(public.rows_has_role(p_workspace, 'owner'), false)) then
      raise exception 'order_write: откликаются технари и Owner' using errcode = '42501';
    end if;
    if r.status <> 'open' then
      raise exception 'order_write: отклик — только у открытого заказа' using errcode = '42501';
    end if;
    if coalesce((p_args ->> 'on')::boolean, true) then
      v_name := public.nova_jtext(p_args, 'name', 200);
      d := jsonb_set(d, '{claims}', coalesce(d -> 'claims', '{}'::jsonb)
        || jsonb_build_object(me, jsonb_build_object('uid', me, 'name', v_name, 'at', v_now)));
    else
      d := jsonb_set(d, '{claims}', coalesce(d -> 'claims', '{}'::jsonb) - me);
    end if;

  elsif p_op = 'scope' then
    v_scope := p_args ->> 'scope';
    if v_scope is null or v_scope not in ('free', 'all') then
      raise exception 'order_write: claimScope — только free или all' using errcode = '22023';
    end if;
    if not (v_full or (v_issue and (r.created_by = me or r.status = 'open'))) then
      raise exception 'order_write: «Свободные / Все» у чужого — только у открытого заказа' using errcode = '42501';
    end if;
    d := d || jsonb_build_object('claimScope', v_scope);

  elsif p_op in ('assign', 'unassign', 'cancel', 'delete') then
    if not (v_full or (v_issue and r.created_by = me)) then
      raise exception 'order_write: заказом распоряжаются его ОС, Тимлид и Owner' using errcode = '42501';
    end if;
    if p_op = 'assign' then
      if coalesce(jsonb_typeof(p_args -> 'uid'), '') <> 'string' or (p_args ->> 'uid') = '' then
        raise exception 'order_write: кому выдать?' using errcode = '22023';
      end if;
      -- 20261058. Выдача — только из «Открыт». Строка заказа уже под замком
      -- (for update выше), так что двое выдающих сюда заходят по очереди, и
      -- второй видит уже выданный заказ.
      v_uid := left(p_args ->> 'uid', 200);
      if r.status in ('assigned', 'taken') and r.assigned_uid = v_uid then
        -- Повтор той же выдачи (random_draw уже выдал, сбой ответа, вторая
        -- вкладка) — заказ как есть, без записи и без новой отметки времени.
        return r.data || jsonb_build_object('rev', r.rev, 'deleted', r.deleted);
      end if;
      if r.status = 'open' then
        null;
      elsif r.status = 'assigned'
            and coalesce(jsonb_typeof(p_args -> 'fromUid'), '') = 'string'
            and (p_args ->> 'fromUid') = r.assigned_uid then
        -- «Переназначить»: выдающий видел заказ выданным ИМЕННО этому
        -- человеку. Технарь уже начал забирать его в стол — поздно.
        -- Брошенную бронь (заезд оборвался) сначала освобождаем.
        perform public.order_release_slots(p_workspace, p_id, true);
        if public.order_desk_row_exists(p_workspace, p_id) then
          raise exception 'Заказ уже забирают в стол: %', coalesce(nullif(btrim(r.data ->> 'assignedName'), ''), r.assigned_uid)
            using errcode = 'NV410', hint = 'picking';
        end if;
      else
        perform public.order_issue_refuse(r);
      end if;
      d := d || jsonb_build_object(
        'status', 'assigned',
        'assignedUid', v_uid,
        'assignedName', public.nova_jtext(p_args, 'name', 200),
        'assignedAt', v_now,
        'assignedBy', me);
    elsif p_op = 'unassign' then
      perform public.order_release_slots(p_workspace, p_id, false);
      d := d || jsonb_build_object('status', 'open', 'assignedUid', null, 'assignedName', null,
        'assignedAt', null, 'assignedBy', null);
    elsif p_op = 'cancel' then
      perform public.order_release_slots(p_workspace, p_id, false);
      if coalesce((p_args ->> 'cancelled')::boolean, true) then
        d := d || jsonb_build_object('status', 'cancelled', 'cancelledAt', v_now);
      else
        d := d || jsonb_build_object('status', 'open', 'cancelledAt', null);
      end if;
      d := d || jsonb_build_object('assignedUid', null, 'assignedName', null, 'assignedAt', null, 'assignedBy', null);
    else
      perform public.order_release_slots(p_workspace, p_id, false);
      update public.work_orders o set deleted = true, updated_at = v_now,
        data = d || jsonb_build_object('updatedAt', v_now)
      where o.workspace_id = p_workspace and o.id = p_id
      returning * into r;
      return r.data || jsonb_build_object('rev', r.rev, 'deleted', true);
    end if;

  elsif p_op = 'take' then
    if not ((r.assigned_uid = me and r.status = 'assigned')
            or (v_full or (v_issue and r.created_by = me))) then
      raise exception 'order_write: забрать в стол может тот, кому заказ выдан' using errcode = '42501';
    end if;
    if coalesce(jsonb_typeof(p_args -> 'pageId'), '') <> 'string' or coalesce(jsonb_typeof(p_args -> 'rowId'), '') <> 'string' then
      raise exception 'order_write: куда забрали?' using errcode = '22023';
    end if;
    d := d || jsonb_build_object(
      'status', 'taken',
      'takenAt', v_now,
      'takenPageId', left(p_args ->> 'pageId', 200),
      'takenSubPageId', case when jsonb_typeof(p_args -> 'subPageId') = 'string'
                             then to_jsonb(left(p_args ->> 'subPageId', 200)) else 'null'::jsonb end,
      'takenRowId', left(p_args ->> 'rowId', 200));

  elsif p_op = 'retab' then
    if not ((r.assigned_uid = me and r.status = 'taken')
            or (v_full or (v_issue and r.created_by = me))) then
      raise exception 'order_write: адрес строки меняет тот, у кого заказ в столе' using errcode = '42501';
    end if;
    if coalesce(jsonb_typeof(p_args -> 'rowId'), '') <> 'string' then
      raise exception 'order_write: какая строка?' using errcode = '22023';
    end if;
    d := d || jsonb_build_object(
      'takenSubPageId', case when jsonb_typeof(p_args -> 'subPageId') = 'string'
                             then to_jsonb(left(p_args ->> 'subPageId', 200)) else 'null'::jsonb end,
      'takenRowId', left(p_args ->> 'rowId', 200));

  else
    raise exception 'order_write: неизвестная операция %', p_op using errcode = '22023';
  end if;

  d := d || jsonb_build_object('updatedAt', v_now);
  update public.work_orders o set
    data = d,
    status = d ->> 'status',
    assigned_uid = d ->> 'assignedUid',
    updated_at = v_now
  where o.workspace_id = p_workspace and o.id = p_id
  returning * into r;
  return r.data || jsonb_build_object('rev', r.rev, 'deleted', r.deleted);
end;
$$;

revoke all on function public.order_write(text, text, text, jsonb) from public;
grant execute on function public.order_write(text, text, text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------
-- В. Бросок «Рандома» вместе с выдачей.
-- ---------------------------------------------------------------------
create or replace function public.random_draw_core(
  p_workspace text,
  p_order_id text,
  p_title text,
  p_pool jsonb,
  p_check numeric,
  p_by_name text,
  -- null — обычный бросок (только у открытого); uid — «Переназначить»:
  -- заказ должен быть выдан именно ему и ещё не забираться в стол.
  p_from_uid text
) returns jsonb
language plpgsql volatile
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_full boolean;
  v_issue boolean;
  s jsonb;
  v_boost numeric;
  v_band int := -1;
  v_max numeric := 0;
  v_total numeric := 0;
  v_pick numeric;
  v_acc numeric := 0;
  v_winner text;
  v_winner_name text;
  v_id text;
  v_pool jsonb := '[]'::jsonb;
  v_uids text[] := '{}';
  v_weights numeric[] := '{}';
  e jsonb;
  v_uid text;
  v_n numeric;
  w numeric;
  i int;
  r public.work_orders%rowtype;
  v_has_order boolean := false;
  d jsonb;
begin
  if me is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'random_draw: не участник workspace' using errcode = '42501';
  end if;
  v_full := coalesce(public.rows_is_owner(p_workspace), false) or coalesce(public.rows_is_teamlead(p_workspace), false);
  v_issue := v_full or coalesce(public.rows_has_role(p_workspace, 'os'), false);
  if not v_issue then
    raise exception 'random_draw: крутят Owner, Тимлид и ОС' using errcode = '42501';
  end if;
  if p_pool is null or coalesce(jsonb_typeof(p_pool), '') <> 'array'
     or jsonb_array_length(p_pool) < 1 or jsonb_array_length(p_pool) > 50 then
    raise exception 'random_draw: в барабане от 1 до 50 человек' using errcode = '22023';
  end if;

  -- 20261058. Заказ из work_orders — под замок до конца транзакции: второй
  -- бросок (или order_write) того же заказа ждёт здесь и видит итог первого.
  if p_order_id is not null and p_order_id ~ '^[A-Za-z0-9_-]{1,100}$' then
    select * into r from public.work_orders o
    where o.workspace_id = p_workspace and o.id = p_order_id
    for update;
    v_has_order := found;
  end if;
  if v_has_order then
    if r.deleted then
      raise exception 'random_draw: заказа нет' using errcode = 'P0002';
    end if;
    if not (v_full or (v_issue and r.created_by = me)) then
      raise exception 'random_draw: заказом распоряжаются его ОС, Тимлид и Owner' using errcode = '42501';
    end if;
    if p_from_uid is null then
      if r.status <> 'open' then
        perform public.order_issue_refuse(r);
      end if;
    else
      if not (r.status = 'assigned' and r.assigned_uid = p_from_uid) then
        perform public.order_issue_refuse(r);
      end if;
      perform public.order_release_slots(p_workspace, p_order_id, true);
      if public.order_desk_row_exists(p_workspace, p_order_id) then
        raise exception 'Заказ уже забирают в стол: %', coalesce(nullif(btrim(r.data ->> 'assignedName'), ''), r.assigned_uid)
          using errcode = 'NV410', hint = 'picking';
      end if;
    end if;
  end if;

  select rs.data into s from public.random_settings rs where rs.workspace_id = p_workspace;
  s := coalesce(s, '{}'::jsonb);
  v_boost := public.random_mult(s -> 'fewerOrdersBoost');
  if coalesce(jsonb_typeof(s -> 'fewerOrdersBoost'), '') <> 'number' then v_boost := 0; end if;
  if p_check is not null and p_check > 0 and coalesce(jsonb_typeof(s -> 'checkBands'), '') = 'array' then
    select count(*)::int into v_band
    from jsonb_array_elements(s -> 'checkBands') b
    where jsonb_typeof(b) = 'number' and (b #>> '{}')::numeric <= p_check;
  end if;

  for e in select * from jsonb_array_elements(p_pool) loop
    if coalesce(jsonb_typeof(e), '') <> 'object' or coalesce(jsonb_typeof(e -> 'uid'), '') <> 'string' then
      raise exception 'random_draw: неверный участник барабана' using errcode = '22023';
    end if;
    v_uid := left(e ->> 'uid', 128);
    if v_uid = '' or v_uid = any(v_uids) then
      raise exception 'random_draw: повтор в барабане' using errcode = '22023';
    end if;
    v_n := case when coalesce(jsonb_typeof(e -> 'count'), '') = 'number'
                then greatest(0::numeric, (e ->> 'count')::numeric) else 0 end;
    v_max := greatest(v_max, v_n);
    v_uids := v_uids || v_uid;
    v_pool := v_pool || jsonb_build_array(jsonb_build_object(
      'uid', v_uid,
      'name', left(coalesce(case when jsonb_typeof(e -> 'name') = 'string' then e ->> 'name' end, ''), 60),
      'n', v_n));
  end loop;

  for i in 1 .. jsonb_array_length(v_pool) loop
    e := v_pool -> (i - 1);
    v_uid := e ->> 'uid';
    w := public.random_mult(s -> 'weights' -> v_uid);
    if v_band >= 0 and coalesce(jsonb_typeof(s -> 'bandWeights' -> v_uid), '') = 'array' then
      w := w * public.random_mult(s -> 'bandWeights' -> v_uid -> v_band);
    end if;
    if w > 0 and v_boost > 0 and v_max > 0 then
      w := w * (1 + v_boost * (v_max - least(v_max, (e ->> 'n')::numeric)) / v_max);
    end if;
    v_weights := v_weights || w;
    v_total := v_total + w;
  end loop;

  if v_total <= 0 then
    raise exception 'random_draw: некому выпасть' using errcode = 'P0001', hint = 'all_zero';
  end if;

  v_pick := random() * v_total;
  for i in 1 .. array_length(v_uids, 1) loop
    if v_weights[i] <= 0 then continue; end if;
    v_acc := v_acc + v_weights[i];
    v_winner := v_uids[i];
    v_winner_name := v_pool -> (i - 1) ->> 'name';
    exit when v_pick < v_acc;
  end loop;

  v_id := replace(gen_random_uuid()::text, '-', '');
  insert into public.random_spins (workspace_id, id, order_id, title, pool, winner_uid, by_uid, by_name)
  values (
    p_workspace, v_id, left(p_order_id, 100), left(coalesce(p_title, ''), 200),
    (select coalesce(jsonb_agg(jsonb_build_object('uid', t.x ->> 'uid', 'name', t.x ->> 'name') order by t.ord), '[]'::jsonb)
       from jsonb_array_elements(v_pool) with ordinality as t(x, ord)),
    v_winner, me, left(coalesce(p_by_name, ''), 60));
  delete from public.random_spins where workspace_id = p_workspace and created_at < now() - interval '1 day';

  if not v_has_order then
    return jsonb_build_object('id', v_id, 'winner', v_winner);
  end if;

  -- 20261058. Выдача победителю — в той же транзакции, что и бросок.
  d := r.data || jsonb_build_object(
    'status', 'assigned',
    'assignedUid', v_winner,
    'assignedName', coalesce(nullif(v_winner_name, ''), v_winner),
    'assignedAt', v_now,
    'assignedBy', me,
    'updatedAt', v_now);
  update public.work_orders o set
    data = d,
    status = 'assigned',
    assigned_uid = v_winner,
    updated_at = v_now
  where o.workspace_id = p_workspace and o.id = p_order_id
  returning * into r;
  return jsonb_build_object(
    'id', v_id, 'winner', v_winner, 'assigned', true,
    'order', r.data || jsonb_build_object('rev', r.rev, 'deleted', r.deleted));
end;
$$;
revoke all on function public.random_draw_core(text, text, text, jsonb, numeric, text, text) from public, anon, authenticated;

create or replace function public.random_draw(
  p_workspace text,
  p_order_id text,
  p_title text,
  p_pool jsonb,
  p_check numeric,
  p_by_name text
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  return public.random_draw_core(p_workspace, p_order_id, p_title, p_pool, p_check, p_by_name, null);
end;
$$;
revoke all on function public.random_draw(text, text, text, jsonb, numeric, text) from public;
grant execute on function public.random_draw(text, text, text, jsonb, numeric, text) to anon, authenticated;

create or replace function public.random_redraw(
  p_workspace text,
  p_order_id text,
  p_from_uid text,
  p_title text,
  p_pool jsonb,
  p_check numeric,
  p_by_name text
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  if p_order_id is null or p_from_uid is null or p_from_uid = '' then
    raise exception 'random_redraw: какой заказ и у кого?' using errcode = '22023';
  end if;
  return public.random_draw_core(p_workspace, p_order_id, p_title, p_pool, p_check, p_by_name, p_from_uid);
end;
$$;
revoke all on function public.random_redraw(text, text, text, text, jsonb, numeric, text) from public;
grant execute on function public.random_redraw(text, text, text, text, jsonb, numeric, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Г. Место в столе для заказа — без гонки за пустой слот.
-- ---------------------------------------------------------------------
-- Пустая строка — как isBlankRow (utils/blankRow.ts), только строже: ни
-- ячейки с непробельным значением, ни визитки, ни вложений, и строка ничья
-- (не строка-заказ ОС, не чья-то копия, без order_id). Строже — безопасно:
-- в худшем случае заказ ляжет новой строкой в конец, а не в слот.
create or replace function public.order_slot_blank(p_row public.desk_rows) returns boolean
language sql stable
set search_path = public, pg_temp
as $$
  select public.order_row_empty(p_row)
    and (p_row.order_id is null
         -- Брошенная бронь чужого заказа: слот пустой, бронь просрочена, а
         -- заказ уже не ждёт стола (отозван, отменён, удалён, не из таблицы).
         or (p_row.updated_at <= (extract(epoch from clock_timestamp()) * 1000)::bigint - public.order_slot_hold_ms()
             and not exists (select 1 from public.work_orders w
                             where w.workspace_id = p_row.workspace_id and w.id = p_row.order_id
                               and not w.deleted and w.status in ('assigned', 'taken'))))
$$;
revoke all on function public.order_slot_blank(public.desk_rows) from public, anon, authenticated;

create or replace function public.order_take_slot(
  p_workspace text,
  p_page text,
  p_tab text,
  p_order_id text
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_tab text := coalesce(p_tab, '');
  v_full boolean;
  v_issue boolean;
  v_new_id text;
  o public.work_orders%rowtype;
  x public.desk_rows%rowtype;
  v_state text;
  v_sort double precision;
begin
  if me is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'order_take_slot: не участник workspace' using errcode = '42501';
  end if;
  if p_order_id is null or p_order_id !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'order_take_slot: неверный id заказа' using errcode = '22023';
  end if;
  if p_page is null or p_page = '' or length(p_page) > 200 or length(v_tab) > 200 then
    raise exception 'order_take_slot: неверный адрес стола' using errcode = '22023';
  end if;
  -- Писать в стол может тот же, кто правит его строки (ответственный,
  -- editableUsers, Owner; закрытый «только для Owner» — только Owner).
  if not coalesce(public.rows_can_edit_page(p_workspace, p_page), false) then
    raise exception 'order_take_slot: нет прав на этот стол' using errcode = '42501';
  end if;

  -- Заказ из work_orders: он ещё должен ждать стола. Замок строки заказа
  -- ставит «Переназначить» / отзыв в очередь за этим заездом.
  select * into o from public.work_orders w
  where w.workspace_id = p_workspace and w.id = p_order_id
  for update;
  if found then
    v_full := coalesce(public.rows_is_owner(p_workspace), false) or coalesce(public.rows_is_teamlead(p_workspace), false);
    v_issue := v_full or coalesce(public.rows_has_role(p_workspace, 'os'), false);
    if o.deleted or o.status not in ('assigned', 'taken') then
      raise exception 'order_take_slot: заказ уже не ждёт стола' using errcode = 'NV411', hint = 'not_assigned';
    end if;
    if not (o.assigned_uid = me or v_full or (v_issue and o.created_by = me)) then
      raise exception 'order_take_slot: забрать в стол может тот, кому заказ выдан' using errcode = '42501';
    end if;
  end if;

  -- Одна раздача слотов на вкладку за раз.
  perform pg_advisory_xact_lock(hashtextextended('order_take_slot:' || p_workspace || '/' || p_page || '/' || v_tab, 0));

  v_new_id := 'row_' || regexp_replace(p_order_id, '[^A-Za-z0-9_-]', '', 'g');

  -- 1) Строка этого заказа уже есть (повтор, второе устройство, сессия Owner).
  --    Сначала эта вкладка, потом любая вкладка стола (строку могли
  --    перенести в новый период).
  select * into x from public.desk_rows d
  where d.workspace_id = p_workspace and d.page_id = p_page
    and (d.order_id = p_order_id or (d.tab_id = v_tab and d.id = v_new_id))
  order by (d.tab_id = v_tab) desc, (d.order_id = p_order_id) desc nulls last, d.id
  limit 1
  for update;
  if found then
    v_state := 'mine';
    if x.order_id is null then
      update public.desk_rows d set order_id = p_order_id, updated_at = v_now
      where d.workspace_id = x.workspace_id and d.page_id = x.page_id and d.tab_id = x.tab_id and d.id = x.id
      returning * into x;
    end if;
  else
    -- 2) Первый пустой слот вкладки — сразу помечаем заказом.
    select * into x from public.desk_rows d
    where d.workspace_id = p_workspace and d.page_id = p_page and d.tab_id = v_tab
      and public.order_slot_blank(d)
    order by d.sort_order, d.id
    limit 1
    for update;
    if found then
      v_state := 'slot';
      update public.desk_rows d set order_id = p_order_id, updated_at = v_now
      where d.workspace_id = x.workspace_id and d.page_id = x.page_id and d.tab_id = x.tab_id and d.id = x.id
      returning * into x;
    else
      -- 3) Новая строка в конец вкладки (порядок — как у клиента: max + 1).
      v_state := 'new';
      select coalesce(max(d.sort_order), 0) + 1 into v_sort from public.desk_rows d
      where d.workspace_id = p_workspace and d.page_id = p_page and d.tab_id = v_tab;
      insert into public.desk_rows (workspace_id, page_id, tab_id, id, cells, sort_order, created_at, updated_at, order_id, highlight)
      values (p_workspace, p_page, v_tab, v_new_id, '{}'::jsonb, v_sort, v_now, v_now, p_order_id, true)
      returning * into x;
    end if;
  end if;

  return jsonb_build_object(
    'rowId', x.id,
    'tabId', x.tab_id,
    'state', v_state,
    'cells', coalesce(x.cells, '{}'::jsonb),
    'extras', x.extras,
    'attachments', x.attachments,
    'filledAt', x.filled_at);
end;
$$;
revoke all on function public.order_take_slot(text, text, text, text) from public;
grant execute on function public.order_take_slot(text, text, text, text) to anon, authenticated;
