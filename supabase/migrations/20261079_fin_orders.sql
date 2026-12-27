-- =====================================================================
-- Nova CRM — заказы «Фортуны», когда столы ведутся по Google-таблице
-- (26.12.2026).
--
-- С месяца periods.finFrom (20261078) строк в столах Nova новые заказы не
-- получают: ОС выбирает сделку в таблице и выставляет её на «Заказы», а
-- выданный заказ технарь видит над «Финстолом». До этого месяца всё, кроме
-- новых полей заказа, — ровно как раньше.
--
--   А. order_write — полная копия 20261058 и правки:
--        • create принимает sheetSource — какая это сделка таблицы. Вторая
--          выдача той же сделки (заказ не удалён и не отменён) — отказ NV415,
--          hint sheet. Двое разом — по очереди, под advisory-замком сделки.
--          Возврат отменённого заказа в открытые проверяется так же;
--        • take в такой месяц отмечает выданный заказ взятым без строки, что
--          бы ни прислала старая вкладка; уже взятый без строки (takenVia =
--          fin) take и retab не меняют — отвечают заказом как есть;
--        • takenVia снимают assign, unassign и cancel.
--   Б. order_take_slot — полная копия 20261058 и правка: в такой месяц места в
--      столе не даёт (NV411 — вкладка молча отступает).
--   В. order_deliver — полная копия 20261065 и правка: в такой месяц ЛЮБОЙ
--      выданный заказ, в том числе со стола ОС, — «взят» без строки. Ответ
--      already + fin: already понимают и вкладки, открытые до обновления.
--   Г. order_reissue — полная копия 20261046 и правка: взятый без строки
--      перевыдаётся всегда (строки у технаря нет, убирать нечего).
--
-- Остальное проверено и не тронуто (supabase/tests/fin_orders.sql): order_edit,
-- order_claim_for, order_claim_request*, rows_drop_order_row, random_draw*,
-- big_queue_took. nova_schema_version не поднимаем. Файл повторяемый.
-- =====================================================================

-- ---------------------------------------------------------------------
-- А. order_write.
-- ---------------------------------------------------------------------
create index if not exists work_orders_sheet on public.work_orders (workspace_id, (data -> 'sheetSource' ->> 'key'))
  where (data -> 'sheetSource' ->> 'key') is not null;

-- Сделка таблицы уже на «Заказах» или выдана — отказ. Замок держится до конца
-- транзакции: второй выдающий ждёт здесь и видит заказ первого.
create or replace function public.order_sheet_guard(p_workspace text, p_id text, p_key text) returns void
language plpgsql volatile
set search_path = public, pg_temp
as $$
declare
  x public.work_orders%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended('order_sheet:' || p_workspace || '/' || p_key, 0));
  select * into x from public.work_orders o
  where o.workspace_id = p_workspace and o.data -> 'sheetSource' ->> 'key' = p_key
    and o.id <> p_id and not o.deleted and o.status <> 'cancelled'
  order by o.created_at desc
  limit 1;
  if not found then
    return;
  end if;
  if x.status = 'taken' then
    raise exception 'Этот заказ уже выдан: %', coalesce(nullif(btrim(x.data ->> 'assignedName'), ''), '—')
      using errcode = 'NV415', hint = 'sheet';
  end if;
  raise exception 'Этот заказ уже на «Заказах»: %', coalesce(nullif(btrim(x.data ->> 'client'), ''), '—')
    using errcode = 'NV415', hint = 'sheet';
end;
$$;
revoke all on function public.order_sheet_guard(text, text, text) from public, anon, authenticated;

-- Строка заказа, которая легла на стол технаря ДО смены месяца, а отметка «взят»
-- пришла после: её адрес нужен «Перевыдать» и «Удалить». Копию от ОС (os_uid)
-- ведёт стол ОС — такой заказ взят строкой, а не «без строки».
create or replace function public.order_laid_at(p_workspace text, o public.work_orders) returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  select coalesce((
    select jsonb_build_object('takenPageId', r.page_id, 'takenSubPageId', nullif(r.tab_id, ''), 'takenRowId', r.id)
      || case when r.os_uid is null then '{"takenVia": "fin"}'::jsonb else '{}'::jsonb end
    from public.rows_page_acl a
    join public.desk_rows r on r.workspace_id = a.workspace_id and r.page_id = a.page_id
    where a.workspace_id = p_workspace and a.responsible_uid = o.assigned_uid and not a.os_desk
      and (r.order_id = o.id or (r.os_uid is not null and r.src_page_id = o.data -> 'osSource' ->> 'pageId' and r.src_row_id = o.data -> 'osSource' ->> 'rowId'))
      and not public.order_row_empty(r)
    order by r.updated_at desc, r.id
    limit 1),
    '{"takenVia": "fin", "takenPageId": null, "takenSubPageId": null, "takenRowId": null}'::jsonb)
$$;
revoke all on function public.order_laid_at(text, public.work_orders) from public, anon, authenticated;

-- Полная копия 20261058_order_issue.sql + правки «20261079». Дальше править здесь.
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
  v_sheet jsonb;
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
    -- 20261079. Какая это сделка Google-таблицы. Проверка — ДО поиска по id:
    -- повтор того же create ждёт первого под замком и получает его же заказ.
    v_sheet := p_args -> 'sheetSource';
    if btrim(public.nova_jtext(v_sheet, 'key', 400)) <> '' then
      v_sheet := jsonb_build_object(
        'tab', public.nova_jtext(v_sheet, 'tab', 100),
        'row', public.nova_jnum(v_sheet, 'row'),
        'key', public.nova_jtext(v_sheet, 'key', 400),
        'contact', public.nova_jtext(v_sheet, 'contact', 120),
        'day', case when v_sheet ->> 'day' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then v_sheet ->> 'day' end,
        'kind', case when v_sheet ->> 'kind' = 'upsell' then 'upsell' else 'order' end);
      perform public.order_sheet_guard(p_workspace, p_id, v_sheet ->> 'key');
    else
      v_sheet := null;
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
    if v_sheet is not null then
      d := d || jsonb_build_object('sheetSource', v_sheet);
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
      d := (d - 'takenVia') || jsonb_build_object(
        'status', 'assigned',
        'assignedUid', v_uid,
        'assignedName', public.nova_jtext(p_args, 'name', 200),
        'assignedAt', v_now,
        'assignedBy', me);
    elsif p_op = 'unassign' then
      perform public.order_release_slots(p_workspace, p_id, false);
      d := (d - 'takenVia') || jsonb_build_object('status', 'open', 'assignedUid', null, 'assignedName', null,
        'assignedAt', null, 'assignedBy', null);
    elsif p_op = 'cancel' then
      perform public.order_release_slots(p_workspace, p_id, false);
      if coalesce((p_args ->> 'cancelled')::boolean, true) then
        d := d || jsonb_build_object('status', 'cancelled', 'cancelledAt', v_now);
      else
        d := d || jsonb_build_object('status', 'open', 'cancelledAt', null);
      end if;
      d := (d - 'takenVia') || jsonb_build_object('assignedUid', null, 'assignedName', null, 'assignedAt', null, 'assignedBy', null);
    else
      perform public.order_release_slots(p_workspace, p_id, false);
      update public.work_orders o set deleted = true, updated_at = v_now,
        data = d || jsonb_build_object('updatedAt', v_now)
      where o.workspace_id = p_workspace and o.id = p_id
      returning * into r;
      return r.data || jsonb_build_object('rev', r.rev, 'deleted', true);
    end if;

  elsif p_op in ('take', 'retab') and r.status = 'taken' and d ->> 'takenVia' = 'fin'
        and (r.assigned_uid = me or v_full or (v_issue and r.created_by = me)) then
    -- 20261079. Взят без строки в столе: адрес от старой вкладки не нужен.
    return r.data || jsonb_build_object('rev', r.rev, 'deleted', r.deleted);

  elsif p_op = 'take' then
    if not ((r.assigned_uid = me and r.status = 'assigned')
            or (v_full or (v_issue and r.created_by = me))) then
      raise exception 'order_write: забрать в стол может тот, кому заказ выдан' using errcode = '42501';
    end if;
    if coalesce(jsonb_typeof(p_args -> 'pageId'), '') <> 'string' or coalesce(jsonb_typeof(p_args -> 'rowId'), '') <> 'string' then
      raise exception 'order_write: куда забрали?' using errcode = '22023';
    end if;
    if r.status = 'assigned' and public.fin_only_now(p_workspace) then
      -- 20261079. То же, что order_deliver: строки стола технарь уже не видит.
      d := d || jsonb_build_object('status', 'taken', 'takenAt', v_now) || public.order_laid_at(p_workspace, r);
    else
      d := d || jsonb_build_object(
        'status', 'taken',
        'takenAt', v_now,
        'takenPageId', left(p_args ->> 'pageId', 200),
        'takenSubPageId', case when jsonb_typeof(p_args -> 'subPageId') = 'string'
                               then to_jsonb(left(p_args ->> 'subPageId', 200)) else 'null'::jsonb end,
        'takenRowId', left(p_args ->> 'rowId', 200));
    end if;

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

  -- 20261079. Отменённый заказ возвращается: пока его не было, ту же сделку
  -- таблицы могли выставить заново.
  if r.status = 'cancelled' and d ->> 'status' <> 'cancelled' and coalesce(d -> 'sheetSource' ->> 'key', '') <> '' then
    perform public.order_sheet_guard(p_workspace, p_id, d -> 'sheetSource' ->> 'key');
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
-- Б. order_take_slot — полная копия 20261058_order_issue.sql + правка.
-- ---------------------------------------------------------------------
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
  -- 20261079. Столы ведутся по Google-таблице: строк для заказов больше нет.
  if public.fin_only_now(p_workspace) then
    raise exception 'order_take_slot: заказ не ждёт стола' using errcode = 'NV411', hint = 'not_assigned';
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

-- ---------------------------------------------------------------------
-- В. order_deliver — полная копия 20261065_auto_desks.sql + правка.
-- Ответ: {state, order?, pageId?, tabId?, rowId?, deskName?}
--   delivered — положили сейчас; already — уже в столе;
--   already + fin — взят без строки: столы ведутся по Google-таблице. pageId,
--               tabId и rowId пусты, deskId и deskName — стол технаря (null —
--               стола нет);
--   os        — заказ со стола ОС, его везёт сессия ОС;
--   picking   — технарь сам забирает его прямо сейчас;
--   client    — эту компанию раскладывает браузер (NOVA Studio) или
--               хранилище не в Supabase;
--   no_desk   — стол завести не удалось;
--   not_assigned — заказ уже не «Выдан» (отозван, отменён, перевыдан).
-- Кто может: сам назначенный, Owner, Тимлид, ОС — автор заказа.
-- ---------------------------------------------------------------------
create or replace function public.order_deliver(p_workspace text, p_id text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_full boolean;
  o public.work_orders%rowtype;
  x public.desk_rows%rowtype;
  d jsonb;
  st jsonb;
  desk record;
  made jsonb;
  tabinfo jsonb;
  v_tab text;
  keys jsonb;
  v_cells jsonb := '{}'::jsonb;
  v_extras jsonb;
  v_status text;
  v_note text;
  v_link text;
  v_new_id text;
  v_sort double precision;
  v_tech boolean;
  v_fin boolean;
begin
  if me is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'order_deliver: не участник workspace' using errcode = '42501';
  end if;
  if p_id is null or p_id !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'order_deliver: неверный id заказа' using errcode = '22023';
  end if;
  select * into o from public.work_orders w
  where w.workspace_id = p_workspace and w.id = p_id
  for update;
  if not found or o.deleted then
    raise exception 'order_deliver: заказа нет' using errcode = 'P0002';
  end if;
  v_full := coalesce(public.rows_is_owner(p_workspace), false) or coalesce(public.rows_is_teamlead(p_workspace), false);
  if not (v_full or coalesce(o.assigned_uid = me, false)
          or (coalesce(public.rows_has_role(p_workspace, 'os'), false) and o.created_by = me)) then
    raise exception 'order_deliver: заказом распоряжаются его ОС, Тимлид и Owner' using errcode = '42501';
  end if;
  d := o.data;
  v_fin := o.status = 'taken' and coalesce(d ->> 'takenVia', '') = 'fin';
  if o.status = 'taken' and not v_fin then
    return jsonb_build_object('state', 'already', 'pageId', d ->> 'takenPageId', 'tabId', d ->> 'takenSubPageId', 'rowId', d ->> 'takenRowId',
      'order', d || jsonb_build_object('rev', o.rev, 'deleted', o.deleted));
  end if;
  if not v_fin and (o.status <> 'assigned' or coalesce(o.assigned_uid, '') = '') then
    return jsonb_build_object('state', 'not_assigned');
  end if;

  -- 20261079. Столы ведутся по Google-таблице: строку не пишем, заказ «взят»
  -- сразу — и со стола ОС прошлого месяца тоже. Повтор — тот же ответ.
  if v_fin or public.fin_only_now(p_workspace) then
    if not v_fin then
      d := d || jsonb_build_object('status', 'taken', 'takenAt', v_now, 'updatedAt', v_now) || public.order_laid_at(p_workspace, o);
      update public.work_orders w set data = d, status = 'taken', updated_at = v_now
      where w.workspace_id = p_workspace and w.id = p_id
      returning * into o;
      if d ->> 'takenVia' is distinct from 'fin' then
        return jsonb_build_object('state', 'already', 'pageId', d ->> 'takenPageId', 'tabId', d ->> 'takenSubPageId', 'rowId', d ->> 'takenRowId',
          'order', o.data || jsonb_build_object('rev', o.rev, 'deleted', o.deleted));
      end if;
    end if;
    -- Стол нужен только ссылке в уведомлении — тот же, что ниже.
    select c.id, c.data ->> 'name' as name into desk from public.core_docs c
    where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and not c.deleted
      and c.data ->> 'responsibleUserId' = o.assigned_uid
      and coalesce(c.data -> 'osDesk', 'false'::jsonb) <> 'true'::jsonb
      and coalesce(c.data -> 'inactive', 'false'::jsonb) <> 'true'::jsonb
      and coalesce(c.data -> 'isDashboard', 'false'::jsonb) <> 'true'::jsonb
    order by case when jsonb_typeof(c.data -> 'order') = 'number' then (c.data ->> 'order')::numeric else 0 end, c.id
    limit 1;
    if not found and not v_fin then
      begin
        made := public.tech_desk_ensure(p_workspace, o.assigned_uid);
      exception when others then
        raise warning 'order_deliver: tech_desk_ensure %/%: %', p_workspace, o.assigned_uid, sqlerrm;
      end;
    end if;
    return jsonb_build_object('state', 'already', 'fin', true, 'pageId', null, 'tabId', null, 'rowId', null,
      'deskId', coalesce(desk.id, made ->> 'pageId'), 'deskName', coalesce(desk.name, made ->> 'name'),
      'order', o.data || jsonb_build_object('rev', o.rev, 'deleted', o.deleted));
  end if;

  if jsonb_typeof(d -> 'osSource') = 'object' then
    return jsonb_build_object('state', 'os');
  end if;
  if not public.desk_auto_live(p_workspace) then
    return jsonb_build_object('state', 'client');
  end if;
  select c.data into st from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace and not c.deleted;
  -- В студии «Тип работы» и «Тема» едут первой строкой пожеланий — их
  -- раскладывает браузер (studioOrderDeskCells).
  if st is null or st -> 'site' ->> 'profile' = 'studio' then
    return jsonb_build_object('state', 'client');
  end if;

  -- Стол назначенного — тот же, что выбирает его автозаезд: первый живой.
  select c.id, c.data into desk from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and not c.deleted
    and c.data ->> 'responsibleUserId' = o.assigned_uid
    and coalesce(c.data -> 'osDesk', 'false'::jsonb) <> 'true'::jsonb
    and coalesce(c.data -> 'inactive', 'false'::jsonb) <> 'true'::jsonb
    and coalesce(c.data -> 'isDashboard', 'false'::jsonb) <> 'true'::jsonb
  order by case when jsonb_typeof(c.data -> 'order') = 'number' then (c.data ->> 'order')::numeric else 0 end, c.id
  limit 1;
  if not found then
    made := public.tech_desk_ensure(p_workspace, o.assigned_uid);
    if made is null then
      return jsonb_build_object('state', 'no_desk');
    end if;
    select c.id, c.data into desk from public.core_docs c
    where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and c.id = made ->> 'pageId' and not c.deleted;
  end if;

  -- Месячный стол (isMonthlyDesk) — во вкладку периода, иначе в «Основную».
  select coalesce(public.member_is_tech(c.data) or c.data ->> 'role' = 'owner', false) into v_tech
  from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'member' and c.parent_id = '' and c.id = o.assigned_uid and not c.deleted;
  if coalesce(v_tech, false) or coalesce(desk.data -> 'technicianDesk', 'false'::jsonb) = 'true'::jsonb then
    tabinfo := public.desk_period_tab(p_workspace, desk.id);
  else
    tabinfo := jsonb_build_object('tab', '', 'columns', desk.data -> 'columns');
  end if;
  if tabinfo is null then
    return jsonb_build_object('state', 'client');
  end if;
  v_tab := tabinfo ->> 'tab';
  keys := public.desk_order_keys(tabinfo -> 'columns');
  if keys ->> 'client' is null then
    return jsonb_build_object('state', 'client');
  end if;

  -- Ячейки — buildQuickOrderRow: пустое не пишем.
  if coalesce(btrim(d ->> 'client'), '') <> '' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'client', btrim(d ->> 'client'));
  end if;
  if keys ? 'phone' and coalesce(btrim(d ->> 'phone'), '') <> '' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'phone', btrim(d ->> 'phone'));
  end if;
  if keys ? 'os' and coalesce(btrim(d ->> 'osValue'), '') <> '' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'os', btrim(d ->> 'osValue'));
  end if;
  if keys ? 'price' and jsonb_typeof(d -> 'price') = 'number' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'price', d -> 'price');
  end if;
  v_link := coalesce(btrim(d ->> 'link'), '');
  if keys ? 'link' and v_link <> '' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'link', v_link);
  end if;
  if keys ? 'deadline' and jsonb_typeof(d -> 'deadline') = 'number' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'deadline', d -> 'deadline');
  end if;
  if keys ? 'persons' and jsonb_typeof(d -> 'persons') = 'number' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'persons', d -> 'persons');
  end if;
  if keys ? 'minutes' and jsonb_typeof(d -> 'minutes') = 'number' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'minutes', d -> 'minutes');
  end if;
  v_status := public.desk_in_progress_status(st -> 'statusOptions');
  if keys ? 'status' and coalesce(v_status, '') <> '' then
    v_cells := v_cells || jsonb_build_object(keys ->> 'status', v_status);
  end if;

  -- Визитка — normalizeRowExtras.
  v_note := coalesce(btrim(d ->> 'note'), '');
  v_extras := jsonb_strip_nulls(jsonb_build_object(
    'persons', case when jsonb_typeof(d -> 'persons') = 'number' then d -> 'persons' end,
    'minutes', case when jsonb_typeof(d -> 'minutes') = 'number' then d -> 'minutes' end,
    'note', nullif(v_note, ''),
    'link', nullif(v_link, ''),
    'deadline', case when jsonb_typeof(d -> 'deadline') = 'number' then d -> 'deadline' end));
  if v_extras = '{}'::jsonb then
    v_extras := null;
  end if;

  -- Место — те же правила и тот же замок, что у order_take_slot (20261058).
  perform pg_advisory_xact_lock(hashtextextended('order_take_slot:' || p_workspace || '/' || desk.id || '/' || v_tab, 0));
  v_new_id := 'row_' || regexp_replace(p_id, '[^A-Za-z0-9_-]', '', 'g');
  select * into x from public.desk_rows r
  where r.workspace_id = p_workspace and r.page_id = desk.id
    and (r.order_id = p_id or (r.tab_id = v_tab and r.id = v_new_id))
  order by (r.tab_id = v_tab) desc, (r.order_id = p_id) desc nulls last, r.id
  limit 1
  for update;
  if found and public.order_row_empty(x) and me is distinct from o.assigned_uid
     and x.updated_at > v_now - 20000 then
    -- Вкладка технаря уже заняла слот и вот-вот впишет ячейки — не мешаем.
    return jsonb_build_object('state', 'picking', 'pageId', desk.id);
  end if;
  if not found then
    select * into x from public.desk_rows r
    where r.workspace_id = p_workspace and r.page_id = desk.id and r.tab_id = v_tab
      and public.order_slot_blank(r)
    order by r.sort_order, r.id
    limit 1
    for update;
  end if;

  if x.id is null then
    select coalesce(max(r.sort_order), 0) + 1 into v_sort from public.desk_rows r
    where r.workspace_id = p_workspace and r.page_id = desk.id and r.tab_id = v_tab;
    insert into public.desk_rows (workspace_id, page_id, tab_id, id, cells, extras, sort_order, created_at, updated_at, order_id, highlight)
    values (p_workspace, desk.id, v_tab, v_new_id, v_cells, v_extras, v_sort, v_now, v_now, p_id, true)
    returning * into x;
    perform public.desk_load_bump(p_workspace, desk.id, v_tab, v_cells ->> (keys ->> 'status'), d ->> 'osValue', case when jsonb_typeof(d -> 'price') = 'number' then (d ->> 'price')::numeric end);
  elsif public.order_row_empty(x) then
    update public.desk_rows r
    set cells = coalesce(r.cells, '{}'::jsonb) || v_cells, extras = v_extras, order_id = p_id,
        highlight = true, filled_at = v_now, updated_at = v_now
    where r.workspace_id = x.workspace_id and r.page_id = x.page_id and r.tab_id = x.tab_id and r.id = x.id
    returning * into x;
    perform public.desk_load_bump(p_workspace, desk.id, v_tab, v_cells ->> (keys ->> 'status'), d ->> 'osValue', case when jsonb_typeof(d -> 'price') = 'number' then (d ->> 'price')::numeric end);
  else
    -- Строка уже заполнена (заезд оборвался перед «в столе») — только метка.
    update public.desk_rows r set order_id = p_id, updated_at = v_now
    where r.workspace_id = x.workspace_id and r.page_id = x.page_id and r.tab_id = x.tab_id and r.id = x.id
      and r.order_id is distinct from p_id;
  end if;

  d := d || jsonb_build_object(
    'status', 'taken', 'takenAt', v_now,
    'takenPageId', desk.id,
    'takenSubPageId', case when x.tab_id = '' then 'null'::jsonb else to_jsonb(x.tab_id) end,
    'takenRowId', x.id,
    'updatedAt', v_now);
  update public.work_orders w set data = d, status = 'taken', updated_at = v_now
  where w.workspace_id = p_workspace and w.id = p_id
  returning * into o;
  return jsonb_build_object('state', 'delivered', 'pageId', desk.id, 'tabId', nullif(x.tab_id, ''), 'rowId', x.id,
    'deskName', desk.data ->> 'name', 'deskCreated', coalesce(made ->> 'state' = 'created', false),
    'order', o.data || jsonb_build_object('rev', o.rev, 'deleted', o.deleted));
end;
$$;
revoke all on function public.order_deliver(text, text) from public;
grant execute on function public.order_deliver(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Г. order_reissue — полная копия 20261046_order_edit_reissue.sql + правки.
-- ---------------------------------------------------------------------
create or replace function public.order_reissue(p_workspace text, p_id text)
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
  v_page text;
begin
  if me is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'order_reissue: не участник workspace' using errcode = '42501';
  end if;
  if p_id is null or p_id !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'order_reissue: неверный id заказа' using errcode = '22023';
  end if;
  v_full := coalesce(public.rows_is_owner(p_workspace), false) or coalesce(public.rows_is_teamlead(p_workspace), false);
  v_issue := v_full or coalesce(public.rows_has_role(p_workspace, 'os'), false);

  select * into r from public.work_orders o
  where o.workspace_id = p_workspace and o.id = p_id
  for update;
  if not found or r.deleted then
    raise exception 'order_reissue: заказа нет' using errcode = 'P0002';
  end if;
  if not (v_full or (v_issue and r.created_by = me)) then
    raise exception 'order_reissue: заказом распоряжаются его ОС, Тимлид и Owner' using errcode = '42501';
  end if;
  if r.status <> 'taken' then
    raise exception 'order_reissue: перевыдаётся только заказ, который уже в столе' using errcode = '42501';
  end if;
  d := r.data;
  -- Заказ со стола ОС: его строка-источник лежит на столе ОС, перевыдают там.
  -- 20261079. Взятый без строки — исключение: ОС его технарю строкой не отдавал.
  if jsonb_typeof(d -> 'osSource') = 'object' and coalesce(d ->> 'takenVia', '') <> 'fin' then
    raise exception 'order_reissue: заказ со стола ОС перевыдаёт ОС на своём столе' using errcode = 'NV409';
  end if;

  v_page := nullif(d ->> 'takenPageId', '');
  if v_page is not null then
    if p_workspace not in (select public.rows_writable_workspaces()) then
      raise exception 'order_reissue: хранилище строк недоступно для записи' using errcode = '42501';
    end if;
    -- Строку ищем по id заказа на ЛЮБОЙ вкладке стола: её могли перенести в
    -- новый период раньше, чем заказ узнал новый адрес. Подхваченную ОС
    -- (os_uid) не трогаем вовсе — сначала проверка, потом удаление.
    if exists (
      select 1 from public.desk_rows x
      where x.workspace_id = p_workspace and x.page_id = v_page and x.order_id = p_id and x.os_uid is not null
    ) then
      raise exception 'order_reissue: заказ уже ведёт ОС — перевыдайте его со стола ОС' using errcode = 'NV409';
    end if;
    delete from public.desk_rows x
    where x.workspace_id = p_workspace and x.page_id = v_page and x.order_id = p_id;
  end if;

  d := (d - 'takenVia') || jsonb_build_object(
    'status', 'open',
    'claims', '{}'::jsonb,
    'assignedUid', null, 'assignedName', null, 'assignedAt', null, 'assignedBy', null,
    'takenAt', null, 'takenPageId', null, 'takenSubPageId', null, 'takenRowId', null,
    'updatedAt', v_now);
  update public.work_orders o set
    data = d,
    status = 'open',
    assigned_uid = null,
    updated_at = v_now
  where o.workspace_id = p_workspace and o.id = p_id
  returning * into r;
  return r.data || jsonb_build_object('rev', r.rev, 'deleted', r.deleted);
end;
$$;
revoke all on function public.order_reissue(text, text) from public;
grant execute on function public.order_reissue(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Д. Тайные запреты «Рандома». Полная копия 20261069. Дальше править здесь.
-- ---------------------------------------------------------------------
create or replace function public.random_block_uids(p_workspace text, p_created_by text, p_order jsonb) returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with os as (
    select nullif(btrim(coalesce(p_order ->> 'osValue', '')), '') as nick,
           p_order -> 'osSource' ->> 'pageId' as page
  ), who as (
    select p_created_by as uid
    union
    select m.uid from public.rows_members m, os
    where m.workspace_id = p_workspace and os.nick is not null and btrim(coalesce(m.os_nick_value, '')) = os.nick
    union
    select p.uid from public.people p, os
    where p.workspace_id = p_workspace and p.uid is not null and (p.id = os.nick or os.nick = any (p.aliases))
    union
    select substr(os.page, 8) from os where starts_with(os.page, 'osdesk_')
    union
    -- 20261079: заказ выставили из таблицы за ОС без закреплённого варианта ника
    -- (osNickValue): чья сделка — знает имя в конце ключа.
    select o.uid from public.os_sheet_owners(p_workspace, 'os') o
    where o.key = any (public.os_sheet_cell_keys(regexp_replace(p_order -> 'sheetSource' ->> 'key', '^.*\|', ''),
      array(select k.key from public.os_sheet_owners(p_workspace, 'os') k)))
  )
  select coalesce(jsonb_agg(distinct x.v), '[]'::jsonb)
  from public.random_blocks b
  join who on who.uid is not null
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(b.data -> who.uid) = 'array' then b.data -> who.uid else '[]'::jsonb end) as x(v)
  where b.workspace_id = p_workspace;
$$;
revoke all on function public.random_block_uids(text, text, jsonb) from public, anon, authenticated;

