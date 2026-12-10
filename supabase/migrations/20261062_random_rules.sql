-- =====================================================================
-- 20261062: шансы «Рандома» — ручные веса Owner без потолка + правила по
-- параметрам для руководства; панель «Шансы» на «Заказах».
--
-- Просьба владельца 10.12.2026:
--   • Owner — точечно КАЖДОМУ технарю любой вес (0 = исключить, большие
--     значения), плюс правила; только Owner видит настоящие проценты и свои
--     ручные подкрутки;
--   • Тимлид / Тимлид+ — ТОЛЬКО правила-параметры («меньше заказов ×1,5»,
--     «меньше сумма +1 %», «ровно всем» …), без чисел и без следа подкруток
--     Owner; технари, ОС и прочие — ничего.
--
-- Модель хранения (секретность — в базе, а не только в интерфейсе):
--   random_settings (20261044) — ручные веса и пороги чека Owner. Таблица
--     закрыта API-ролям, теперь ещё и RLS без политик; читает/пишет только
--     Owner (random_settings_get/set — не менялись).
--   random_rules (новая) — правила-параметры. Закрыта API-ролям + RLS без
--     политик; читают и пишут Owner, Тимлид, Тимлид+ функциями
--     random_rules_get / random_rules_set. В ней нет ни весов, ни процентов,
--     ни имён — только включённые правила.
--   random_chances (новая) — настоящие проценты пула: ТОЛЬКО Owner.
--   random_draw / random_redraw — подписи и ответ прежние ({id, winner,
--     assigned, order}): ни весов, ни процентов не-Owner не получает.
--
-- Что меняется в существующем:
--   random_draw_core — ПОЛНАЯ копия из 20261058 (подпись та же, закрыта
--     API-ролям), веса теперь считает random_weigh: личный вес Owner 0…1000
--     (раньше потолок 3), группы чека и «меньше заказов — K» как раньше,
--     затем правила руководства. Пул может нести `busy` (заказов «в работе»);
--     старый клиент его не шлёт — правило «меньше в работе» просто молчит.
--     Правки random_draw_core — только в этом файле или новее.
--   Секретность броска (ревью 10.12.2026): не-Owner крутит только по заказу
--     (p_order_id null — отказ 22023; id, которого нет, при бирже в Supabase —
--     P0002; биржа в Firestore — бросок поровну без весов); не чаще 30 бросков
--     за 10 минут; «все ×0» и частые броски — один нейтральный отказ
--     «Рандом сейчас недоступен» (hint unavailable), настоящая причина
--     (all_zero) — только Owner.
--
-- Файл повторяемый (create … if not exists / create or replace), данных не
-- меняет и не удаляет. nova_schema_version НЕ поднимаем: клиент без этих
-- функций (PGRST202) работает по-старому.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Таблица правил + замки (RLS без политик — даже случайный grant ничего
--    не откроет; функции SECURITY DEFINER владельца таблиц RLS обходят).
-- ---------------------------------------------------------------------
create table if not exists public.random_rules (
  workspace_id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text
);
revoke all on table public.random_rules from public, anon, authenticated;
alter table public.random_rules enable row level security;

revoke all on table public.random_settings from public, anon, authenticated;
alter table public.random_settings enable row level security;
revoke all on table public.random_spins from public, anon, authenticated;
alter table public.random_spins enable row level security;

-- Статистика правил (сумма, «давно не получал», новичок) — по получателю.
create index if not exists work_orders_assigned on public.work_orders (workspace_id, assigned_uid) where not deleted;

-- ---------------------------------------------------------------------
-- 2. Правила: чистка, чтение, запись.
--    fewerOrders — множитель тем, у кого меньше всех заказов за период;
--    fewerBusy   — множитель тем, у кого меньше всех заказов «в работе»;
--    idle        — множитель тем, кто не получал заказ 3+ дня (или никогда);
--    newbie      — множитель новичкам (меньше 3 заказов за всё время);
--    lowerSum    — +N процентных пунктов тем, у кого меньше всех сумма
--                  выданных заказов за 30 дней.
--    Пусто — «ровно всем» (действуют только настройки Owner).
-- ---------------------------------------------------------------------
create or replace function public.random_rules_clean(p jsonb) returns jsonb
language plpgsql immutable
set search_path = public, pg_temp
as $$
declare
  v_out jsonb := '{}'::jsonb;
  k text;
  v numeric;
begin
  if p is null or coalesce(jsonb_typeof(p), '') <> 'object' then
    return v_out;
  end if;
  foreach k in array array['fewerOrders', 'fewerBusy', 'idle', 'newbie'] loop
    if coalesce(jsonb_typeof(p -> k), '') = 'number' then
      v := trim_scale(round(least(5::numeric, greatest(1::numeric, (p ->> k)::numeric)), 2));
      if v > 1 then v_out := v_out || jsonb_build_object(k, v); end if;
    end if;
  end loop;
  if coalesce(jsonb_typeof(p -> 'lowerSum'), '') = 'number' then
    v := trim_scale(round(least(25::numeric, greatest(0::numeric, (p ->> 'lowerSum')::numeric)), 2));
    if v > 0 then v_out := v_out || jsonb_build_object('lowerSum', v); end if;
  end if;
  return v_out;
end;
$$;
revoke all on function public.random_rules_clean(jsonb) from public, anon, authenticated;

-- Кто правит правила: Owner, Тимлид, Тимлид+ (rows_is_teamlead = оба).
create or replace function public.random_rules_allowed(p_workspace text) returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select public.rows_uid() is not null
    and (coalesce(public.rows_is_owner(p_workspace), false) or coalesce(public.rows_is_teamlead(p_workspace), false))
$$;
revoke all on function public.random_rules_allowed(text) from public, anon, authenticated;

create or replace function public.random_rules_get(p_workspace text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v jsonb;
begin
  if not public.random_rules_allowed(p_workspace) then
    raise exception 'random_rules: правила шансов — у Owner и руководства' using errcode = '42501';
  end if;
  select r.data into v from public.random_rules r where r.workspace_id = p_workspace;
  return jsonb_build_object('data', public.random_rules_clean(coalesce(v, '{}'::jsonb)));
end;
$$;
revoke all on function public.random_rules_get(text) from public;
grant execute on function public.random_rules_get(text) to anon, authenticated;

create or replace function public.random_rules_set(p_workspace text, p_data jsonb) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  v jsonb;
begin
  if not public.random_rules_allowed(p_workspace) then
    raise exception 'random_rules: правила шансов — у Owner и руководства' using errcode = '42501';
  end if;
  if p_data is null or coalesce(jsonb_typeof(p_data), '') <> 'object' or length(p_data::text) > 4096 then
    raise exception 'random_rules: ожидался объект правил' using errcode = '22023';
  end if;
  v := public.random_rules_clean(p_data);
  insert into public.random_rules (workspace_id, data, updated_at, updated_by)
  values (p_workspace, v, now(), public.rows_uid())
  on conflict (workspace_id) do update
    set data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  return jsonb_build_object('data', v);
end;
$$;
revoke all on function public.random_rules_set(text, jsonb) from public;
grant execute on function public.random_rules_set(text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Веса.
-- ---------------------------------------------------------------------
-- Личный вес Owner: число 0…1000 (без прежнего потолка 3), иначе 1.
create or replace function public.random_weight(v jsonb) returns numeric
language sql immutable
set search_path = public, pg_temp
as $$
  select case
    when v is null or coalesce(jsonb_typeof(v), '') <> 'number' then 1::numeric
    else least(1000::numeric, greatest(0::numeric, (v #>> '{}')::numeric))
  end
$$;
revoke all on function public.random_weight(jsonb) from public, anon, authenticated;

-- Пул из запроса → [{uid, name, n, busy}] в том же порядке; кривой — отказ.
create or replace function public.random_pool_norm(p_pool jsonb) returns jsonb
language plpgsql immutable
set search_path = public, pg_temp
as $$
declare
  v_pool jsonb := '[]'::jsonb;
  v_uids text[] := '{}';
  e jsonb;
  v_uid text;
begin
  if p_pool is null or coalesce(jsonb_typeof(p_pool), '') <> 'array'
     or jsonb_array_length(p_pool) < 1 or jsonb_array_length(p_pool) > 50 then
    raise exception 'random_draw: в барабане от 1 до 50 человек' using errcode = '22023';
  end if;
  for e in select * from jsonb_array_elements(p_pool) loop
    if coalesce(jsonb_typeof(e), '') <> 'object' or coalesce(jsonb_typeof(e -> 'uid'), '') <> 'string' then
      raise exception 'random_draw: неверный участник барабана' using errcode = '22023';
    end if;
    v_uid := left(e ->> 'uid', 128);
    if v_uid = '' or v_uid = any(v_uids) then
      raise exception 'random_draw: повтор в барабане' using errcode = '22023';
    end if;
    v_uids := v_uids || v_uid;
    v_pool := v_pool || jsonb_build_array(jsonb_build_object(
      'uid', v_uid,
      'name', left(coalesce(case when jsonb_typeof(e -> 'name') = 'string' then e ->> 'name' end, ''), 60),
      'n', case when coalesce(jsonb_typeof(e -> 'count'), '') = 'number'
                then greatest(0::numeric, (e ->> 'count')::numeric) else 0 end,
      'busy', case when coalesce(jsonb_typeof(e -> 'busy'), '') = 'number'
                   then greatest(0::numeric, (e ->> 'busy')::numeric) else 0 end));
  end loop;
  return v_pool;
end;
$$;
revoke all on function public.random_pool_norm(jsonb) from public, anon, authenticated;

-- Вес каждого в пуле: [{uid, name, n, busy, base, w, rules[]}].
--   base — настройки Owner: личный вес × группа чека × (1 + K × (max − n)/max);
--   w    — base и правила руководства (только у кого base > 0: ×0 Owner
--          никакое правило не оживит). Суммы и «давно не получал» база
--          считает сама по work_orders — их клиент не подделает.
create or replace function public.random_weigh(p_workspace text, p_pool jsonb, p_check numeric) returns jsonb
language plpgsql stable
set search_path = public, pg_temp
as $$
declare
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  s jsonb;
  rl jsonb;
  v_boost numeric;
  v_band int := -1;
  v_max numeric := 0;
  v_len int := jsonb_array_length(p_pool);
  v_uids text[] := '{}';
  v_base numeric[] := '{}';
  v_w numeric[] := '{}';
  v_tags jsonb[] := '{}';
  v_sum numeric[] := '{}';
  v_last bigint[] := '{}';
  v_total int[] := '{}';
  v_min numeric;
  v_hi numeric;
  v_wsum numeric;
  v_targets int;
  v_pp numeric;
  e jsonb;
  w numeric;
  i int;
  st record;
  v_out jsonb := '[]'::jsonb;
begin
  select rs.data into s from public.random_settings rs where rs.workspace_id = p_workspace;
  s := coalesce(s, '{}'::jsonb);
  select rr.data into rl from public.random_rules rr where rr.workspace_id = p_workspace;
  rl := public.random_rules_clean(coalesce(rl, '{}'::jsonb));

  v_boost := public.random_mult(s -> 'fewerOrdersBoost');
  if coalesce(jsonb_typeof(s -> 'fewerOrdersBoost'), '') <> 'number' then v_boost := 0; end if;
  if p_check is not null and p_check > 0 and coalesce(jsonb_typeof(s -> 'checkBands'), '') = 'array' then
    select count(*)::int into v_band
    from jsonb_array_elements(s -> 'checkBands') b
    where jsonb_typeof(b) = 'number' and (b #>> '{}')::numeric <= p_check;
  end if;

  for i in 1 .. v_len loop
    v_uids := v_uids || (p_pool -> (i - 1) ->> 'uid');
    v_max := greatest(v_max, (p_pool -> (i - 1) ->> 'n')::numeric);
  end loop;

  -- Настройки Owner (как в 20261044, только личный вес без потолка 3).
  for i in 1 .. v_len loop
    e := p_pool -> (i - 1);
    w := public.random_weight(s -> 'weights' -> (e ->> 'uid'));
    if v_band >= 0 and coalesce(jsonb_typeof(s -> 'bandWeights' -> (e ->> 'uid')), '') = 'array' then
      w := w * public.random_mult(s -> 'bandWeights' -> (e ->> 'uid') -> v_band);
    end if;
    if w > 0 and v_boost > 0 and v_max > 0 then
      w := w * (1 + v_boost * (v_max - least(v_max, (e ->> 'n')::numeric)) / v_max);
    end if;
    v_base := v_base || w;
    v_w := v_w || w;
    v_tags := v_tags || '[]'::jsonb;
  end loop;

  -- Статистика по выданным заказам (только если правила о ней включены).
  if rl ? 'lowerSum' or rl ? 'idle' or rl ? 'newbie' then
    for i in 1 .. v_len loop
      select
        coalesce(sum(case
          when coalesce(jsonb_typeof(o.data -> 'price'), '') = 'number'
           and coalesce(case when jsonb_typeof(o.data -> 'assignedAt') = 'number'
                             then (o.data ->> 'assignedAt')::numeric::bigint end, o.created_at) >= v_now - 30::bigint * 86400000
          then greatest(0::numeric, (o.data ->> 'price')::numeric) end), 0) as sum30,
        max(coalesce(case when jsonb_typeof(o.data -> 'assignedAt') = 'number'
                          then (o.data ->> 'assignedAt')::numeric::bigint end, o.created_at)) as last_at,
        count(o.id)::int as total
      into st
      from public.work_orders o
      where o.workspace_id = p_workspace and o.assigned_uid = v_uids[i]
        and not o.deleted and o.status in ('assigned', 'taken');
      v_sum := v_sum || coalesce(st.sum30, 0);
      v_last := v_last || st.last_at;
      v_total := v_total || coalesce(st.total, 0);
    end loop;
  end if;

  -- «Меньше заказов за период».
  if rl ? 'fewerOrders' then
    select min((p_pool -> (g - 1) ->> 'n')::numeric), max((p_pool -> (g - 1) ->> 'n')::numeric)
      into v_min, v_hi from generate_series(1, v_len) g where v_base[g] > 0;
    if v_min is not null and v_min < v_hi then
      for i in 1 .. v_len loop
        if v_base[i] > 0 and (p_pool -> (i - 1) ->> 'n')::numeric = v_min then
          v_w[i] := v_w[i] * (rl ->> 'fewerOrders')::numeric;
          v_tags[i] := v_tags[i] || '["fewerOrders"]'::jsonb;
        end if;
      end loop;
    end if;
  end if;

  -- «Меньше заказов в работе».
  if rl ? 'fewerBusy' then
    select min((p_pool -> (g - 1) ->> 'busy')::numeric), max((p_pool -> (g - 1) ->> 'busy')::numeric)
      into v_min, v_hi from generate_series(1, v_len) g where v_base[g] > 0;
    if v_min is not null and v_min < v_hi then
      for i in 1 .. v_len loop
        if v_base[i] > 0 and (p_pool -> (i - 1) ->> 'busy')::numeric = v_min then
          v_w[i] := v_w[i] * (rl ->> 'fewerBusy')::numeric;
          v_tags[i] := v_tags[i] || '["fewerBusy"]'::jsonb;
        end if;
      end loop;
    end if;
  end if;

  -- «Давно не получал заказ» (3+ дня или ни разу).
  if rl ? 'idle' then
    for i in 1 .. v_len loop
      if v_base[i] > 0 and (v_last[i] is null or v_last[i] < v_now - 3::bigint * 86400000) then
        v_w[i] := v_w[i] * (rl ->> 'idle')::numeric;
        v_tags[i] := v_tags[i] || '["idle"]'::jsonb;
      end if;
    end loop;
  end if;

  -- «Новичок» (меньше 3 выданных заказов за всё время).
  if rl ? 'newbie' then
    for i in 1 .. v_len loop
      if v_base[i] > 0 and v_total[i] < 3 then
        v_w[i] := v_w[i] * (rl ->> 'newbie')::numeric;
        v_tags[i] := v_tags[i] || '["newbie"]'::jsonb;
      end if;
    end loop;
  end if;

  -- «Меньше сумма за 30 дней»: +N процентных пунктов каждому из таких
  -- (остальные сжимаются пропорционально; сумма шансов остаётся 100 %).
  if rl ? 'lowerSum' then
    select min(v_sum[g]), max(v_sum[g]) into v_min, v_hi from generate_series(1, v_len) g where v_base[g] > 0;
    if v_min is not null and v_min < v_hi then
      select count(*)::int into v_targets from generate_series(1, v_len) g where v_base[g] > 0 and v_sum[g] = v_min;
      v_wsum := 0;
      for i in 1 .. v_len loop v_wsum := v_wsum + v_w[i]; end loop;
      v_pp := least((rl ->> 'lowerSum')::numeric / 100, 0.9 / greatest(v_targets, 1));
      if v_wsum > 0 then
        for i in 1 .. v_len loop
          v_w[i] := (v_w[i] / v_wsum) * (1 - v_pp * v_targets);
          if v_base[i] > 0 and v_sum[i] = v_min then
            v_w[i] := v_w[i] + v_pp;
            v_tags[i] := v_tags[i] || '["lowerSum"]'::jsonb;
          end if;
        end loop;
      end if;
    end if;
  end if;

  for i in 1 .. v_len loop
    e := p_pool -> (i - 1);
    v_out := v_out || jsonb_build_array(e || jsonb_build_object('base', v_base[i], 'w', v_w[i], 'rules', v_tags[i]));
  end loop;
  return v_out;
end;
$$;
revoke all on function public.random_weigh(text, jsonb, numeric) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Настоящие проценты пула — ТОЛЬКО Owner (панель «Шансы», окно выдачи).
-- ---------------------------------------------------------------------
create or replace function public.random_chances(p_workspace text, p_pool jsonb, p_check numeric)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v jsonb;
  v_total numeric := 0;
  e jsonb;
  v_out jsonb := '[]'::jsonb;
begin
  if not coalesce(public.rows_is_owner(p_workspace), false) then
    raise exception 'random_chances: шансы видит только Owner' using errcode = '42501';
  end if;
  v := public.random_weigh(p_workspace, public.random_pool_norm(p_pool), p_check);
  for e in select * from jsonb_array_elements(v) loop
    v_total := v_total + (e ->> 'w')::numeric;
  end loop;
  for e in select * from jsonb_array_elements(v) loop
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'uid', e ->> 'uid',
      'weight', round((e ->> 'w')::numeric, 4),
      'base', round((e ->> 'base')::numeric, 4),
      'percent', case when v_total > 0 then round((e ->> 'w')::numeric / v_total * 100, 1) else 0 end,
      'rules', e -> 'rules'));
  end loop;
  return v_out;
end;
$$;
revoke all on function public.random_chances(text, jsonb, numeric) from public;
grant execute on function public.random_chances(text, jsonb, numeric) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. random_draw_core — полная копия из 20261058; веса — random_weigh.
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
  v_owner boolean;
  v_equal boolean := false;
  v_total numeric := 0;
  v_pick numeric;
  v_acc numeric := 0;
  v_winner text;
  v_winner_name text;
  v_id text;
  v_pool jsonb;
  v_weighed jsonb;
  e jsonb;
  w numeric;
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
  v_owner := coalesce(public.rows_is_owner(p_workspace), false);
  v_pool := public.random_pool_norm(p_pool);

  -- 20261062. Не-Owner крутит ТОЛЬКО по настоящему заказу: бросок без
  -- заказа ничего не выдаёт и годился бы, чтобы бросать сотни раз и по
  -- статистике вычислить ×0 и соотношения весов Owner.
  if not v_owner and (p_order_id is null or p_order_id !~ '^[A-Za-z0-9_-]{1,100}$') then
    raise exception 'random_draw: крутить можно только по заказу' using errcode = '22023';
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

  -- 20261062. Заказа в work_orders нет. Биржа этой компании в Supabase
  -- (заказы в таблице есть) — такого заказа нет: отказ. Биржа в Firestore
  -- (Firestore-эпоха, строк нет) — у не-Owner бросок ПОРОВНУ, без весов и
  -- правил: заказ база не видит и не выдаёт, и бросок не должен ничего
  -- рассказывать о шансах.
  if not v_has_order and not v_owner then
    if exists (select 1 from public.work_orders o where o.workspace_id = p_workspace) then
      raise exception 'random_draw: заказа нет' using errcode = 'P0002';
    end if;
    v_equal := true;
  end if;

  -- 20261062. Не чаще 30 бросков за 10 минут на человека (не Owner) — и
  -- «Переназначить» по кругу не превратить в выборку для статистики. Отказ
  -- тот же нейтральный, что и «выпасть некому» ниже.
  if not v_owner and (select count(*) from public.random_spins sp
                      where sp.workspace_id = p_workspace and sp.by_uid = me
                        and sp.created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'random_draw: «Рандом» сейчас недоступен' using errcode = 'P0001', hint = 'unavailable';
  end if;

  -- 20261062. Веса: настройки Owner + правила руководства (или поровну).
  if v_equal then
    select coalesce(jsonb_agg(x || jsonb_build_object('w', 1, 'base', 1, 'rules', '[]'::jsonb) order by ord), '[]'::jsonb)
      into v_weighed from jsonb_array_elements(v_pool) with ordinality as t(x, ord);
  else
    v_weighed := public.random_weigh(p_workspace, v_pool, p_check);
  end if;
  for e in select * from jsonb_array_elements(v_weighed) loop
    v_total := v_total + greatest(0::numeric, (e ->> 'w')::numeric);
  end loop;

  if v_total <= 0 then
    -- Настоящая причина — только Owner. Остальным тот же отказ, что при
    -- частых бросках: по нему не понять, что кого-то исключили.
    if v_owner then
      raise exception 'random_draw: некому выпасть' using errcode = 'P0001', hint = 'all_zero';
    end if;
    raise exception 'random_draw: «Рандом» сейчас недоступен' using errcode = 'P0001', hint = 'unavailable';
  end if;

  v_pick := random() * v_total;
  for e in select x from jsonb_array_elements(v_weighed) as t(x) loop
    w := greatest(0::numeric, (e ->> 'w')::numeric);
    if w <= 0 then continue; end if;
    v_acc := v_acc + w;
    v_winner := e ->> 'uid';
    v_winner_name := e ->> 'name';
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
