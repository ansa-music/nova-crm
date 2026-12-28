-- =====================================================================
-- Nova CRM — рейтинг по грязной кассе из Google-таблицы (28.12.2026).
-- Описание — в CLAUDE.md («Рейтинг по грязной кассе»).
--
--  * Считаем лист «оформление» новейшего месяца из тех, что есть в копии;
--    лист следующего месяца, заведённый заранее, ждёт своего числа. Разбор
--    строк — fin_deals (20261080): тот же, что рисует «Финстол».
--  * Заказ на двоих стоит у каждого целиком, в общей сумме — один раз.
--  * Апсейлы того же месяца — отдельным числом, на место не влияют.
--  * «Скрыть суммы» закрывает рейтинг всем, кроме руководства. Стол «только
--    для Owner» виден в рейтинге только Owner. Имена, которые ни с кем не
--    связаны, видит только руководство.
--  * `p_stamp` — отпечаток прошлого ответа: ничего не менялось — `same`.
--
-- Повторный накат безопасен, существующих функций файл не меняет.
-- =====================================================================

-- Сам подсчёт. Наружу не выдано. `p_hide` — чьих цифр не показываем вовсе.
create or replace function public.fin_gross_rows(p_workspace text, p_kind text, p_month int, p_hide text[]) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
set jit = off
as $$
declare
  v_first date := make_date(p_month / 12, p_month % 12 + 1, 1);
  v_now int := (select extract(year from n.d)::int * 12 + extract(month from n.d)::int - 1 from (select now() at time zone public.rows_tz(p_workspace) as d) n);
  v_rows jsonb;
  v_sum jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('uid', t.uid, 'orders', t.orders, 'sum', trim_scale(t.gross), 'upsells', t.upsells, 'upsellSum', trim_scale(t.upsell_sum))
      order by t.gross desc, t.orders desc, t.uid), '[]') into v_rows
  from (
    select d.uid, count(*) filter (where d.kind = 'new') as orders, coalesce(sum(d.price) filter (where d.kind = 'new'), 0) as gross,
      count(*) filter (where d.kind = 'upsell') as upsells, coalesce(sum(d.price) filter (where d.kind = 'upsell'), 0) as upsell_sum
    from public.fin_deals(p_workspace, p_kind) d
    where d.month = p_month and d.uid <> all (p_hide) and (d.kind = 'new'
      -- Как в сводке ОС (fin_os_rows): отказ — не деньги, а с датой прошлого месяца — уже посчитан в своём.
      or d.kind = 'upsell' and d.stage <> 'lost' and (d.day is null or d.day >= v_first))
    group by d.uid
  ) t;

  with owner as materialized (
    select o.uid, o.key from public.os_sheet_owners(p_workspace, p_kind) o
  ), sheet as materialized (
    -- Листы — отдельным шагом: иначе база разбирала бы шапку на каждой строке.
    select t.v ->> 'name' as tab, pc.head, pc.col, c.c_price
    from public.os_sheet s
    cross join lateral jsonb_array_elements(coalesce(s.meta -> 'tabs', '[]')) t(v)
    cross join lateral public.os_sheet_person_col(p_workspace, t.v ->> 'name', p_kind) pc
    cross join lateral public.fin_sheet_cols(p_workspace, t.v ->> 'name', pc.head, 'new', t.v) c
    where s.workspace_id = p_workspace and public.fin_sheet_kind(t.v ->> 'name') = 'new' and public.fin_sheet_month(t.v ->> 'name', v_now) = p_month
  ), line as materialized (
    -- Имён и сумм разных — десятки, строк — тысячи: разбираем значения, а не строки.
    select coalesce(o.cells ->> sh.col, '') as v, coalesce(o.cells ->> sh.c_price, '') as price, count(*) as n
    from sheet sh
    join public.os_sheet_rows o on o.workspace_id = p_workspace and o.tab = sh.tab and o.r > sh.head
    group by 1, 2
  ), cell as materialized (
    select l.v, sum(l.n * m.price) as price, sum(l.n) as n
    from line l cross join lateral (select public.fin_money(l.price) as price) m
    where m.price <> 0 group by l.v
  ), keyed as materialized (
    select c.*, public.os_sheet_cell_keys(c.v, (select array_agg(k.key) from owner k where k.key ~ '[,;/+\n]')) as keys from cell c
  ), named as materialized (
    select c.v, c.price, c.n, coalesce(bool_or(w.uid is not null), false) as known, coalesce(bool_or(w.uid is not null and w.uid <> all (p_hide)), false) as shown
    from keyed c
    left join owner w on w.key = any (c.keys)
    group by c.v, c.price, c.n
  )
  select jsonb_build_object('total', trim_scale(coalesce(sum(n.price) filter (where n.shown), 0)),
      'unnamed', jsonb_build_object('orders', coalesce(sum(n.n) filter (where not n.known), 0), 'sum', trim_scale(coalesce(sum(n.price) filter (where not n.known), 0)),
        'names', coalesce(jsonb_agg(distinct left(public.fin_clean(n.v), 60)) filter (where not n.known and public.fin_cell(n.v) <> ''), '[]')))
    into v_sum
  from named n;
  return v_sum || jsonb_build_object('rows', v_rows);
end;
$$;
revoke all on function public.fin_gross_rows(text, text, int, text[]) from public, anon, authenticated;

create or replace function public.fin_gross(p_workspace text, p_kind text, p_stamp text default null) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_lead boolean;
  v_now int;
  v_month int;
  v_hide text[];
  v_stamp text;
  v_ver bigint;
  v_pushed bigint;
  base jsonb;
  list jsonb;
begin
  if public.rows_uid() is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'not a member' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('tech', 'os') then
    raise exception 'bad kind' using errcode = '22023';
  end if;
  v_lead := p_workspace in (select public.rows_lead_workspaces());
  if not v_lead and exists (select 1 from public.core_docs c
      where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace and c.data -> 'hideAmounts' = 'true'::jsonb) then
    return '{"ready": false, "hidden": true}'::jsonb;
  end if;

  select extract(year from n.d)::int * 12 + extract(month from n.d)::int - 1 into v_now
  from (select now() at time zone public.rows_tz(p_workspace) as d) n;
  select max(m.month), min(s.ver), (min(extract(epoch from s.pushed_at)) * 1000)::bigint into v_month, v_ver, v_pushed
  from public.os_sheet s
  cross join lateral jsonb_array_elements(coalesce(s.meta -> 'tabs', '[]')) t(v)
  cross join lateral (select public.fin_sheet_month(t.v ->> 'name', v_now) as month) m
  cross join lateral public.os_sheet_person_col(p_workspace, t.v ->> 'name', p_kind) pc
  where s.workspace_id = p_workspace and s.token is not null and public.fin_sheet_kind(t.v ->> 'name') = 'new' and m.month <= v_now;
  if v_month is null then
    return '{"ready": false}'::jsonb;
  end if;

  -- Стол «только для Owner»: остальные человека в рейтинге технарей не видят.
  select coalesce(array_agg(distinct a.responsible_uid) filter (where a.responsible_uid is not null), '{}') into v_hide
  from public.rows_owner_only_hidden() h
  join public.rows_page_acl a on a.workspace_id = h.workspace_id and a.page_id = h.page_id
  where h.workspace_id = p_workspace and p_kind = 'tech';

  v_stamp := md5(concat_ws('|', p_kind, v_ver, v_month, v_lead, array_to_string(v_hide, ','),
    (select string_agg(concat(o.key, '=', o.uid), ',' order by o.key, o.uid) from public.os_sheet_owners(p_workspace, p_kind) o)));
  base := jsonb_build_object('ready', true, 'stamp', v_stamp, 'pushedAt', v_pushed, 'month', to_char(make_date(v_month / 12, v_month % 12 + 1, 1), 'YYYY-MM'));
  if p_stamp = v_stamp then
    return base || '{"same": true}'::jsonb;
  end if;
  list := public.fin_gross_rows(p_workspace, p_kind, v_month, v_hide);
  return base || case when v_lead then list else list - 'unnamed' end;
end;
$$;
revoke all on function public.fin_gross(text, text, text) from public;
grant execute on function public.fin_gross(text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
