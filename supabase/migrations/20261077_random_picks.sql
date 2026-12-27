-- 20261077 — дополнение к random_draw_core. Только добавления, идемпотентно.
-- Описание — в CLAUDE.md («random_picks»). Текст миграций уходит в сборку сайта,
-- поэтому подробностей здесь нет.
-- random_draw_core — ПОЛНАЯ копия из 20261069; правки — только здесь или новее.

create table if not exists public.random_picks (
  workspace_id text not null,
  order_id text not null,
  uid text not null,
  set_by text,
  set_at timestamptz not null default now(),
  primary key (workspace_id, order_id)
);
alter table public.random_picks enable row level security;
revoke all on public.random_picks from public, anon, authenticated;

create table if not exists public.random_pick_list (
  workspace_id text primary key,
  uids text[] not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.random_pick_list enable row level security;
revoke all on public.random_pick_list from public, anon, authenticated;

create or replace function public.random_picks_get(p_workspace text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if not coalesce(public.rows_is_owner(p_workspace), false) then
    raise exception 'нет доступа' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'list', coalesce((select to_jsonb(l.uids) from public.random_pick_list l where l.workspace_id = p_workspace), '[]'::jsonb),
    'picks', coalesce((select jsonb_object_agg(p.order_id, p.uid) from public.random_picks p where p.workspace_id = p_workspace), '{}'::jsonb));
end;
$$;
revoke all on function public.random_picks_get(text) from public;
grant execute on function public.random_picks_get(text) to anon, authenticated;

-- p_uid null — убрать запись. Только открытый заказ и только участник.
create or replace function public.random_picks_set(p_workspace text, p_order_id text, p_uid text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  if not coalesce(public.rows_is_owner(p_workspace), false) then
    raise exception 'нет доступа' using errcode = '42501';
  end if;
  if p_uid is null then
    delete from public.random_picks where workspace_id = p_workspace and order_id = p_order_id;
    return public.random_picks_get(p_workspace);
  end if;
  -- Замок строки заказа — как в random_draw_core.
  perform 1 from public.work_orders o
    where o.workspace_id = p_workspace and o.id = p_order_id and o.status = 'open' and not o.deleted
    for update;
  if not found then
    raise exception 'Заказ уже не открыт' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.rows_members m where m.workspace_id = p_workspace and m.uid = p_uid)
     and not exists (select 1 from public.rows_workspaces w where w.workspace_id = p_workspace and w.owner_id = p_uid) then
    raise exception 'Человека нет в команде' using errcode = '22023';
  end if;
  insert into public.random_picks (workspace_id, order_id, uid, set_by) values (p_workspace, p_order_id, p_uid, public.rows_uid())
  on conflict (workspace_id, order_id) do update set uid = excluded.uid, set_by = excluded.set_by, set_at = now();
  return public.random_picks_get(p_workspace);
end;
$$;
revoke all on function public.random_picks_set(text, text, text) from public;
grant execute on function public.random_picks_set(text, text, text) to anon, authenticated;

create or replace function public.random_pick_list_set(p_workspace text, p_uids text[]) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare v text[];
begin
  if not coalesce(public.rows_is_owner(p_workspace), false) then
    raise exception 'нет доступа' using errcode = '42501';
  end if;
  select coalesce(array_agg(u order by first), '{}') into v from (
    select u, min(ord) as first from unnest(coalesce(p_uids, '{}')) with ordinality as t(u, ord)
    where u ~ '^[A-Za-z0-9_-]{1,128}$' group by u order by 2 limit 50) s;
  insert into public.random_pick_list (workspace_id, uids) values (p_workspace, v)
  on conflict (workspace_id) do update set uids = excluded.uids, updated_at = now();
  return public.random_picks_get(p_workspace);
end;
$$;
revoke all on function public.random_pick_list_set(text, text[]) from public;
grant execute on function public.random_pick_list_set(text, text[]) to anon, authenticated;

-- Запись живёт, пока заказ открыт.
create or replace function public.random_picks_clean() returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  delete from public.random_picks where workspace_id = new.workspace_id and order_id = new.id;
  return null;
end;
$$;
revoke all on function public.random_picks_clean() from public, anon, authenticated;
drop trigger if exists work_orders_80_pick_clean on public.work_orders;
create trigger work_orders_80_pick_clean after update on public.work_orders
  for each row when (old.status = 'open' and not old.deleted and (new.status <> 'open' or new.deleted))
  execute function public.random_picks_clean();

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
  v_block jsonb;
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
  -- 20261067. Тайные запреты Owner: заказы этого автора эти люди не
  -- выигрывают (вес 0). Отклик у них есть, колесо их показывает, ответ
  -- броска тот же — снаружи запрет не виден.
  -- 20261069. «Чей заказ» — и кто завёл, и ОС заказа (random_block_uids).
  if v_has_order then
    v_block := public.random_block_uids(p_workspace, r.created_by, r.data);
    if jsonb_array_length(v_block) > 0 then
      select coalesce(jsonb_agg(case when v_block ? (t.x ->> 'uid') then t.x || jsonb_build_object('w', 0) else t.x end order by t.ord), '[]'::jsonb)
        into v_weighed from jsonb_array_elements(v_weighed) with ordinality as t(x, ord);
    end if;
  end if;

  for e in select * from jsonb_array_elements(v_weighed) loop
    v_total := v_total + greatest(0::numeric, (e ->> 'w')::numeric);
  end loop;

  -- 20261077. random_picks: только обычный бросок и только uid из пула.
  if v_has_order and p_from_uid is null then
    select p.uid, t.x ->> 'name' into v_winner, v_winner_name
    from public.random_picks p
    join lateral jsonb_array_elements(v_pool) as t(x) on t.x ->> 'uid' = p.uid
    where p.workspace_id = p_workspace and p.order_id = p_order_id
    limit 1;
  end if;

  if v_winner is null and v_total <= 0 then
    -- Настоящая причина — только Owner. Остальным тот же отказ, что при
    -- частых бросках: по нему не понять, что кого-то исключили.
    if v_owner then
      raise exception 'random_draw: некому выпасть' using errcode = 'P0001', hint = 'all_zero';
    end if;
    raise exception 'random_draw: «Рандом» сейчас недоступен' using errcode = 'P0001', hint = 'unavailable';
  end if;

  if v_winner is null then
    v_pick := random() * v_total;
    for e in select x from jsonb_array_elements(v_weighed) as t(x) loop
      w := greatest(0::numeric, (e ->> 'w')::numeric);
      if w <= 0 then continue; end if;
      v_acc := v_acc + w;
      v_winner := e ->> 'uid';
      v_winner_name := e ->> 'name';
      exit when v_pick < v_acc;
    end loop;
  end if;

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
