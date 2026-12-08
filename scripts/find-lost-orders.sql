-- =====================================================================
-- «Потерянные» заказы биржи — ТОЛЬКО ЧТЕНИЕ (PLAN.md, Этап A6).
-- Вставить в Supabase → SQL Editor и выполнить целиком; ничего не пишет.
-- Каждый блок — отдельный SELECT; workspace можно сузить в `params`
-- (null — все компании).
--
--   1. Выданы (`assigned`) больше 10 минут назад и так и не доехали в стол.
--      Обычная причина до 20261058: стол технаря заполнял ЕГО браузер, а
--      вкладка была закрыта. `строка_в_столе` = есть ли уже строка с этим
--      order_id (значит, заезд начался, но статус `taken` не записался).
--   2. Числятся «В столе» (`taken`), а строки по адресу из заказа нет — и
--      строки с этим order_id нет нигде в столе (строку могли перенести в
--      новый период: тогда она найдётся по order_id и в список не попадёт).
--   3. Один заказ — больше одной строки в столах (два заезда в разные слоты).
--   4. Строка помечена заказом, а заказ выдан ДРУГОМУ (переназначили, пока
--      первый технарь забирал) или отменён/удалён.
--
-- Заказы со стола ОС (`osSource`) в стол технаря везёт ОС строкой-заказом
-- (`os_uid`), order_id у неё может не стоять — в блоке 2 они помечены
-- отдельным столбцом, проверять их глазами.
-- =====================================================================

-- 1. Выданы и висят дольше 10 минут.
with params as (select null::text as ws),
now_ms as (select (extract(epoch from clock_timestamp()) * 1000)::bigint as ms)
select
  o.workspace_id,
  o.id as order_id,
  o.data ->> 'client' as клиент,
  o.assigned_uid,
  o.data ->> 'assignedName' as кому,
  to_timestamp(((o.data ->> 'assignedAt')::bigint) / 1000.0) as выдан,
  round(((select ms from now_ms) - (o.data ->> 'assignedAt')::bigint) / 60000.0) as минут_ждёт,
  (o.data -> 'osSource') is not null as со_стола_ос,
  exists (select 1 from public.desk_rows d where d.workspace_id = o.workspace_id and d.order_id = o.id) as строка_в_столе
from public.work_orders o
where not o.deleted
  and o.status = 'assigned'
  and ((select ws from params) is null or o.workspace_id = (select ws from params))
  and coalesce(jsonb_typeof(o.data -> 'assignedAt'), '') = 'number'
  and (o.data ->> 'assignedAt')::bigint < (select ms from now_ms) - 10 * 60 * 1000
order by o.workspace_id, (o.data ->> 'assignedAt')::bigint;

-- 2. «В столе», а строки нет.
with params as (select null::text as ws)
select
  o.workspace_id,
  o.id as order_id,
  o.data ->> 'client' as клиент,
  o.assigned_uid,
  o.data ->> 'assignedName' as кому,
  o.data ->> 'takenPageId' as стол,
  o.data ->> 'takenSubPageId' as вкладка,
  o.data ->> 'takenRowId' as строка,
  to_timestamp(((o.data ->> 'takenAt')::bigint) / 1000.0) as взят,
  (o.data -> 'osSource') is not null as со_стола_ос
from public.work_orders o
where not o.deleted
  and o.status = 'taken'
  and ((select ws from params) is null or o.workspace_id = (select ws from params))
  and not exists (
    select 1 from public.desk_rows d
    where d.workspace_id = o.workspace_id
      and d.page_id = o.data ->> 'takenPageId'
      and d.tab_id = coalesce(o.data ->> 'takenSubPageId', '')
      and d.id = o.data ->> 'takenRowId')
  and not exists (
    select 1 from public.desk_rows d
    where d.workspace_id = o.workspace_id and d.order_id = o.id)
order by o.workspace_id, o.updated_at desc;

-- 3. Один заказ — несколько строк.
with params as (select null::text as ws)
select
  d.workspace_id,
  d.order_id,
  count(*) as строк,
  string_agg(d.page_id || ' / ' || coalesce(nullif(d.tab_id, ''), 'Основная') || ' / ' || d.id, '; ' order by d.page_id, d.tab_id, d.id) as где
from public.desk_rows d
where d.order_id is not null
  and ((select ws from params) is null or d.workspace_id = (select ws from params))
group by d.workspace_id, d.order_id
having count(*) > 1
order by d.workspace_id, d.order_id;

-- 4. Строка заказа не в том столе: заказ выдан другому, отменён или удалён.
with params as (select null::text as ws)
select
  d.workspace_id,
  d.order_id,
  d.page_id as стол,
  coalesce(nullif(d.tab_id, ''), 'Основная') as вкладка,
  d.id as строка,
  a.responsible_uid as хозяин_стола,
  o.status,
  o.deleted,
  o.assigned_uid as выдан,
  o.data ->> 'assignedName' as кому
from public.desk_rows d
join public.work_orders o on o.workspace_id = d.workspace_id and o.id = d.order_id
left join public.rows_page_acl a on a.workspace_id = d.workspace_id and a.page_id = d.page_id
where d.os_uid is null
  and ((select ws from params) is null or d.workspace_id = (select ws from params))
  and (o.deleted
       or o.status in ('open', 'cancelled')
       or (a.responsible_uid is not null and o.assigned_uid is distinct from a.responsible_uid))
order by d.workspace_id, d.order_id;
