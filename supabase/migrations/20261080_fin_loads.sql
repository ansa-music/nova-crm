-- =====================================================================
-- Nova CRM — счётчики столов из Google-таблицы («Финстол», 26.12.2026).
--
-- С месяца periods.finFrom (20261078_fin_only.sql) вкладок и строк в «Своей»
-- нет, и считать в ней нечего. Занятость, «заказов за период» и суммы
-- технарей база берёт из копии таблицы ОС (os_sheet_rows) и кладёт в ту же
-- desk_loads: месяц — текущий период, вкладка служебная `fin-<период>`,
-- data.src = 'fin'. Экраны, архив месяцев и звонок работают как раньше.
--
--  * Правила — те же, что рисует «Финстол», двойники src/utils/finDesk.ts и
--    deskOriginal.ts: столбцы по названиям, контакт, даты, склейка строк в
--    заказы, «та же сделка на листе нового месяца», этапы. Менять вместе;
--    сверка — supabase/tests/fin_loads.sql.
--  * Два разных числа. data.openCounts — КЛИЕНТЫ технаря по этапам по всем
--    листам копии (остатки и апсейлы тоже), ровно чипы его «Финстола»: по
--    ним решают, занят ли человек. total, statusCounts, суммы и дни — ЗАКАЗЫ
--    листа «оформление» этого месяца, у половин — по дате заказа.
--  * Ключи этапов — `fin:prep`, `fin:work`…; значения статусов workspace
--    подставляет клиент.
--  * Выдан с «Заказов», а имя или статус в таблицу ещё не вписали — в openCounts
--    он уже «в работе»: иначе «Фортуна» отдаст человеку второй заказ подряд.
--  * Имён и телефонов клиентов в счётчиках нет, в журнал пишем только код ошибки.
--
-- Повторный накат безопасен, существующих функций файл не меняет.
-- =====================================================================

-- ---------------------------------------------------------------------
-- А. Разбор ячеек. Наружу не выдано. Функция, которая зовёт другую, — на
--    plpgsql: вложенную sql-функцию база разбирала бы заново на каждой строке.
-- ---------------------------------------------------------------------

-- clean() из finDesk.ts: без невидимых знаков, пробелы JS — в один.
create or replace function public.fin_clean(p text) returns text
language sql immutable
set search_path = public, pg_temp
as $$
  select btrim(regexp_replace(translate(coalesce(p, ''),
    U&'\0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000'
      || U&'\200B\200C\200D\200E\200F\202A\202B\202C\202D\202E\2060\2061\2062\2063\2064\2065\2066\2067\2068\2069\FEFF\00AD',
    repeat(' ', 23)), ' {2,}', ' ', 'g'))
$$;
revoke all on function public.fin_clean(text) from public, anon, authenticated;

-- titleKey(clean()): регистр и «ё» не важны, локаль базы — тоже.
create or replace function public.fin_key(p text) returns text
language plpgsql immutable
set search_path = public, pg_temp
as $$
begin
  return replace(public.nova_lower_ru(public.fin_clean(p)), 'ё', 'е');
end;
$$;
revoke all on function public.fin_key(text) from public, anon, authenticated;

-- Текст ячейки: прочерк — «ничего нет».
create or replace function public.fin_cell(p text) returns text
language plpgsql immutable
set search_path = public, pg_temp
as $$
begin
  return regexp_replace(public.fin_clean(p), '^[-–—]+$', '');
end;
$$;
revoke all on function public.fin_cell(text) from public, anon, authenticated;

-- Этап по словам статуса — finStageOf (STAGE_RULES), порядок правил важен.
create or replace function public.fin_stage(p text) returns text
language sql immutable
set search_path = public, pg_temp
as $$
  select case
    when k.s ~ '^[-–—]*$' then 'none'
    when k.s ~ '(^|[^а-яa-z0-9])не([^а-яa-z0-9]|$)' then 'other'
    when k.s ~ 'отказ|пропал|отмен' then 'lost'
    when k.s ~ '(^|[^а-я])(жде|ожида)' and k.s ~ '[оп]плат' then 'wait'
    when k.s ~ '^(успешно|завершен(?!и)|закрыт(?!и))|^готов[оаы]?$' then 'done'
    when k.s ~ 'в работе|в процессе|передел|правк' then 'work'
    when k.s ~ 'утвержден|бриф|связал|сценари' then 'prep'
    else 'other'
  end
  from (select public.fin_key(p) as s) k
$$;
revoke all on function public.fin_stage(text) from public, anon, authenticated;

-- Деньги из ячейки (moneyCell), тенге; пусто или не число — null.
create or replace function public.fin_money(p text) returns numeric
language plpgsql immutable
set search_path = public, pg_temp
as $$
declare
  s text := translate(p, U&' \00A0\202F\20B8', '');
begin
  if s is null or s = '' then
    return null;
  end if;
  -- Почти все ячейки такие; остальное — общий разбор чисел.
  if s ~ '^[0-9]{1,15}$' then
    return s::numeric;
  end if;
  return round(public.rows_num_loose(p), 2);
end;
$$;
revoke all on function public.fin_money(text) from public, anon, authenticated;

-- Цифры первого номера — firstPhone.
create or replace function public.fin_phone(p text) returns text
language plpgsql immutable
set search_path = public, pg_temp
as $$
declare
  -- Без невидимых знаков; пробелы — обычные, а перенос строки остаётся: за ним другой номер.
  s text := translate(coalesce(p, ''),
    U&'\0009\000B\000C\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000'
      || U&'\200B\200C\200D\200E\200F\202A\202B\202C\202D\202E\2060\2061\2062\2063\2064\2065\2066\2067\2068\2069\FEFF\00AD',
    repeat(' ', 21));
  head text := substring(s from '^(?:[^0-9@A-Za-zА-Яа-яЁё[:alpha:]]*[0-9]){10}');
  d text;
begin
  if head is null then
    return regexp_replace(substring(s from '^[^@A-Za-zА-Яа-яЁё[:alpha:]]*'), '[^0-9]', '', 'g');
  end if;
  d := regexp_replace(head || substring(substr(s, length(head) + 1) from '^[0-9 .-]*'), '[^0-9]', '', 'g');
  if d ~ '^[78][79][0-9]{9}' then
    return left(d, 11);
  end if;
  return case when length(d) > 13 then coalesce(substring(s from '^[^0-9]*([0-9]{10,13})(?![0-9])'), d) else d end;
end;
$$;
revoke all on function public.fin_phone(text) from public, anon, authenticated;

-- Ключ клиента — finContactOf(…).key; null — склеивать не по чему.
create or replace function public.fin_contact(p_raw text, p_name text) returns text
language plpgsql immutable
set search_path = public, pg_temp
as $$
declare
  t text;
  d text;
  n text;
begin
  -- Обычный номер, один в ячейке, — без долгого разбора: таких строк тысячи.
  t := translate(p_raw, U&' -\00A0', '');
  if t ~ '^[+]?[0-9]{10,11}$' then
    return 'phone:' || right(t, 10);
  end if;
  t := public.fin_cell(p_raw);
  -- Дата в столбце номера — описка.
  if t = '' or t ~ '^[0-9]{1,2}[./][0-9]{1,2}[./][0-9]{4}( |$)' then
    return null;
  end if;
  d := public.fin_phone(p_raw);
  if length(d) >= 10 then
    return 'phone:' || right(d, 10);
  end if;
  t := public.nova_lower_ru(replace(t, ' ', ''));
  if position('@' in t) > 0 then
    return 'nick:' || nullif(replace(t, '@', ''), '');
  end if;
  if t ~ '[a-z]' then
    n := public.fin_key(public.fin_cell(p_name));
    return 'word:' || t || '|' || nullif(n, '');
  end if;
  d := regexp_replace(t, '[^0-9]', '', 'g');
  return case when length(d) >= 7 then 'phone:' || right(d, 10) end;
end;
$$;
revoke all on function public.fin_contact(text, text) from public, anon, authenticated;

-- Дата, если такая бывает.
create or replace function public.fin_ymd(y int, m int, d int) returns date
language sql immutable
set search_path = public, pg_temp
as $$
  select case when y between 1000 and 9999 and m between 1 and 12 and d between 1
      and (array[31, case when y % 4 = 0 and (y % 100 <> 0 or y % 400 = 0) then 29 else 28 end, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])[m]
    then make_date(y, m, d) end
$$;
revoke all on function public.fin_ymd(int, int, int) from public, anon, authenticated;

-- dayOf: «05.12.2026», «5/12/26», «05.12». `p_last` — месяц (год × 12 + 0…11),
-- позже которого дата без года быть не может.
create or replace function public.fin_day(p text, p_last int) returns date
language plpgsql immutable
set search_path = public, pg_temp
as $$
declare
  x text[] := regexp_match(p, '^([0-9]{1,2})[./-]([0-9]{1,2})(?:[./-]([0-9]{4}|[0-9]{2}))?$');
  r date;
begin
  if x is null then
    return null;
  end if;
  if x[3] is not null then
    return public.fin_ymd(x[3]::int + case when length(x[3]) = 2 then 2000 else 0 end, x[2]::int, x[1]::int);
  end if;
  for back in 0..8 loop
    r := public.fin_ymd((p_last - (x[2]::int - 1)) / 12 - back, x[2]::int, x[1]::int);
    exit when r is not null;
  end loop;
  return r;
end;
$$;
revoke all on function public.fin_day(text, int) from public, anon, authenticated;

-- Вид листа — sheetRank.
create or replace function public.fin_sheet_kind(p_tab text) returns text
language sql immutable
set search_path = public, pg_temp
as $$
  select case when n.k ~ 'оформлен' then 'new' when n.k ~ 'апсейл' then 'upsell' when n.k ~ 'остат' then 'rest' else 'other' end
  from (select public.nova_lower_ru(p_tab) as k) n
$$;
revoke all on function public.fin_sheet_kind(text) from public, anon, authenticated;

-- Месяц листа (год × 12 + 0…11) — monthOfSheet: этот, следующий или прошедший; null — в названии его нет.
create or replace function public.fin_sheet_month(p_tab text, p_now int) returns int
language sql immutable
set search_path = public, pg_temp
as $$
  select p_now + case when a.ahead < 2 then a.ahead else a.ahead - 12 end
  from (select (case
      when n.k ~ 'январ' then 0 when n.k ~ 'феврал' then 1 when n.k ~ 'март' then 2 when n.k ~ 'апрел' then 3
      when n.k ~ 'ма[йя](?![а-яё])' then 4 when n.k ~ 'июн' then 5 when n.k ~ 'июл' then 6 when n.k ~ 'август' then 7
      when n.k ~ 'сентябр' then 8 when n.k ~ 'октябр' then 9 when n.k ~ 'ноябр' then 10 when n.k ~ 'декабр' then 11
    end - p_now % 12 + 12) % 12 as ahead
    from (select public.nova_lower_ru(p_tab) as k) n) a
$$;
revoke all on function public.fin_sheet_month(text, int) from public, anon, authenticated;

-- Где что на листе (номер столбца с нуля, null — нет) — columnsOf. Скрытых,
-- личных и служебных столбцов «Финстол» не видит — здесь их тоже нет.
create or replace function public.fin_sheet_cols(p_workspace text, p_tab text, p_head int, p_kind text, p_meta jsonb)
returns table (c_name int, c_contact int, c_date int, c_order int, c_price int, c_paid int, c_extra int, c_cash int, c_status int, c_os int)
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  t text[];
  first_col int;
begin
  select array_agg(case
      when x.i > jsonb_array_length(coalesce(p_meta -> 'cols', '[]')) or coalesce(p_meta -> 'hc' @> to_jsonb((x.i - 1)::int), false)
        or public.os_sheet_private_col(x.v) or public.fin_key(x.v) ~ '^(флаг|фикс)(?![а-я])|не трогать' then null
      else public.fin_key(x.v) end order by x.i)
    into t
  from public.os_sheet_rows o, jsonb_array_elements_text(o.cells) with ordinality as x(v, i)
  where o.workspace_id = p_workspace and o.tab = p_tab and o.r = p_head;
  c_name := coalesce(array_position(t, 'имя'), array_position(t, 'имя клиента'), array_position(t, 'клиент'), array_position(t, 'фио'));
  if c_name is null then
    -- Столбец имени в остатках без названия — но только самый первый.
    select min(g.i) into first_col from generate_subscripts(t, 1) g(i) where t[g.i] is not null;
    c_name := case when t[first_col] ~ '^((column|столбец) ?[0-9]+)?$' then first_col end;
  end if;
  c_contact := coalesce(array_position(t, 'номер телефона'), array_position(t, 'номер телефона клиента'), array_position(t, 'номер клиента'),
    array_position(t, 'телефон клиента'), array_position(t, 'номер'), array_position(t, 'телефон'));
  if p_kind = 'upsell' then
    c_date := array_position(t, 'дата апсейла');
    c_order := coalesce(array_position(t, 'дата оформления'), array_position(t, 'дата заказа'));
    c_price := array_position(t, 'сумма апсейла');
    c_paid := array_position(t, 'вошедшая сумма апсейла');
  else
    c_date := coalesce(array_position(t, 'дата'), array_position(t, 'даты'), array_position(t, 'дата заказа'), array_position(t, 'дата оформления'));
    c_price := array_position(t, 'грязная касса');
    c_paid := array_position(t, 'чистая касса');
  end if;
  if p_kind = 'rest' then
    select min(g.i) into c_extra from generate_subscripts(t, 1) g(i) where t[g.i] ~ '^оплаты в ' and position('%' in t[g.i]) = 0;
  end if;
  c_cash := coalesce(array_position(t, 'чистая касса с учетом рассрочки'), array_position(t, 'чистая касса'));
  c_status := coalesce(array_position(t, 'статус'), array_position(t, 'статус заказа'));
  c_os := coalesce(array_position(t, 'менеджер ос'), array_position(t, 'мос'), array_position(t, 'ос'));
  c_name := c_name - 1; c_contact := c_contact - 1; c_date := c_date - 1; c_order := c_order - 1; c_price := c_price - 1;
  c_paid := c_paid - 1; c_extra := c_extra - 1; c_cash := c_cash - 1; c_status := c_status - 1; c_os := c_os - 1;
  return next;
end;
$$;
revoke all on function public.fin_sheet_cols(text, text, int, text, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Б. Сделки людей: строки копии, склеенные как в buildFinDesk (dealsOf,
--    isOld). `p_kind` — чей столбец читаем: 'tech' или 'os'; `p_uids` — только
--    эти люди (null — все). У сделки, чья новая строка уже стоит на листе
--    более нового месяца, `old` и этап новой строки.
-- ---------------------------------------------------------------------
drop function if exists public.fin_deals(text, text, text[]);
create or replace function public.fin_deals(p_workspace text, p_kind text, p_uids text[] default null)
returns table (uid text, client text, kind text, month int, day date, os text, issue_key text, stage text, price numeric, paid numeric, old boolean, name text, k int)
language sql stable security definer
set search_path = public, pg_temp
-- Число строк планировщик угадывает с огромным запасом и собирал бы машинный код дольше, чем идёт сам запрос.
set jit = off
as $$
  with clock as materialized (
    select extract(year from n.d)::int * 12 + extract(month from n.d)::int - 1 as m
    from (select now() at time zone public.rows_tz(p_workspace) as d) n
  ), sheet as materialized (
    select t.i, t.v ->> 'name' as tab, k.kind, public.fin_sheet_month(t.v ->> 'name', clock.m) as month, clock.m as cur, pc.head, pc.col, c.*
    from clock, public.os_sheet s
    cross join lateral jsonb_array_elements(coalesce(s.meta -> 'tabs', '[]')) with ordinality as t(v, i)
    cross join lateral public.fin_sheet_kind(t.v ->> 'name') as k(kind)
    cross join lateral public.os_sheet_person_col(p_workspace, t.v ->> 'name', p_kind) pc
    cross join lateral public.fin_sheet_cols(p_workspace, t.v ->> 'name', pc.head, k.kind, t.v) c
    where s.workspace_id = p_workspace and s.token is not null
      -- Прайс и сводка: кассы нет — это не заказы.
      and (k.kind <> 'other' or c.c_cash is not null)
  ), owner as materialized (
    select o.uid, o.key from public.os_sheet_owners(p_workspace, p_kind) o
  ), who as materialized (
    -- Разных значений в столбце — десятки, строк — тысячи: разбираем значения.
    select w.v, w.uid, w.k from (select o1.v, o1.uid, count(*) over (partition by o1.v)::int as k from (
    select distinct x.v, ow.uid
    from (select distinct o.cells ->> sh.col as v from sheet sh
          join public.os_sheet_rows o on o.workspace_id = p_workspace and o.tab = sh.tab and o.r > sh.head) x
    cross join lateral public.os_sheet_cell_keys(x.v, (select array_agg(k.key) from owner k where k.key ~ '[,;/+\n]')) c(keys)
    join owner ow on ow.key = any (c.keys)
    where ow.uid is not null) o1) w
    -- `k` — на скольких наших людей эта ячейка: считаем до отбора.
    where p_uids is null or w.uid = any (p_uids)
  ), line as materialized (
    select who.uid, who.k, sh.i, sh.kind, sh.month, coalesce(sh.month, sh.cur) as last, o.r,
      o.cells ->> sh.c_name as name, o.cells ->> sh.c_contact as phone,
      coalesce(o.cells ->> sh.c_date, '') as day, coalesce(o.cells ->> sh.c_order, '') as order_day,
      coalesce(o.cells ->> sh.c_os, '') as os, coalesce(o.cells ->> sh.c_status, '') as status,
      coalesce(o.cells ->> sh.c_price, '') as price, coalesce(o.cells ->> sh.c_paid, '') as paid,
      concat(o.cells ->> sh.c_price, o.cells ->> sh.c_paid, o.cells ->> sh.c_extra, o.cells ->> sh.c_cash) as money
    from sheet sh
    join public.os_sheet_rows o on o.workspace_id = p_workspace and o.tab = sh.tab and o.r > sh.head
    join who on who.v = o.cells ->> sh.col
  ),
  -- Даты, статусы, имена ОС и суммы повторяются — каждую разбираем один раз.
  status as materialized (
    select x.v, public.fin_stage(public.fin_cell(x.v)) as stage from (select distinct l.status as v from line l) x
  ), os as materialized (
    select x.v, public.fin_key(public.fin_cell(x.v)) as key from (select distinct l.os as v from line l) x
  ), amount as materialized (
    select x.v, public.fin_money(x.v) as n from (select l.price as v from line l union select l.paid from line l) x
  ), day as materialized (
    select x.v, x.last, t.day, coalesce(t.day::text, public.fin_key(public.fin_cell(x.v))) as key
    from (select l.day as v, l.last from line l union select l.order_day, l.last from line l) x
    cross join lateral (select public.fin_day(public.fin_cell(x.v), x.last) as day) t
  ), part as materialized (
    select l.uid, l.k, l.i, l.r, l.kind, l.month, l.name, l.phone, l.money, public.fin_contact(l.phone, l.name) as contact,
      st.stage, os.key as os, d.day, d.key as day_key, od.key as order_key, price.n as price, paid.n as paid
    from line l
    join status st on st.v = l.status
    join os on os.v = l.os
    join amount price on price.v = l.price
    join amount paid on paid.v = l.paid
    join day d on d.v = l.day and d.last = l.last
    join day od on od.v = l.order_day and od.last = l.last
  ), deal as materialized (
    select row_number() over () as id, p.uid, coalesce(p.contact, 'row:' || p.i || ':' || p.r) as client, p.kind, p.month, p.day, p.day_key,
      p.order_key, p.os, min(p.contact) as contact, min(p.name) as name,
      min(array_position(array['prep', 'work', 'wait', 'none', 'other', 'done', 'lost'], p.stage)) as rank,
      sum(p.price) as price, sum(p.paid) as paid, count(*) as lines, max(p.k) as k,
      count(*) filter (where coalesce(p.price, 0) > coalesce(p.paid, 0)) as unpaid, min(p.price) as one_price
    from part p
    -- Имя ОС в пустой заготовке — ещё не заказ.
    where p.contact is not null or p.money !~ U&'^[-\2013\2014[:space:]\00A0\2007\202F]*$' or public.fin_cell(p.name) <> '' or public.fin_cell(p.phone) <> ''
    group by p.uid, coalesce(p.contact, 'row:' || p.i || ':' || p.r), p.i, p.kind, p.month, p.day, p.day_key, p.order_key, p.os,
      case when p.kind = 'upsell' then p.price end,
      -- Апсейл без даты или суммы сравнить не с чем — строка сама по себе.
      case when p.kind = 'upsell' and (p.day_key = '' or p.price is null) then p.r end
  ), newer as materialized (
    select distinct on (a.id) a.id, b.rank
    from deal a
    join deal b on b.uid = a.uid and b.client = a.client and b.day_key = a.day_key and b.os = a.os
    where a.kind <> 'other' and a.day is not null and b.month > a.month and a.unpaid <= b.lines
      and case when a.kind = 'upsell' then b.kind = 'upsell' and b.order_key = a.order_key and b.one_price is not distinct from a.one_price
               else b.kind = 'rest' end
    order by a.id, b.month desc, b.rank
  )
  select d.uid, d.client, d.kind, d.month, d.day, d.os,
    concat_ws('|', case d.kind when 'upsell' then 'upsell' else 'order' end, coalesce(left(d.contact, 120), 'name:' || left(public.fin_key(public.fin_cell(d.name)), 120)),
      left(d.day_key, 120),
      -- Два апсейла одного дня различают их заказ и сумма (в тиынах) — finIssueSource.
      case when d.kind = 'upsell' then left(d.order_key, 10) end, case when d.kind = 'upsell' then coalesce((d.one_price * 100)::bigint::text, '') end,
      left(d.os, 120)),
    (array['prep', 'work', 'wait', 'none', 'other', 'done', 'lost'])[coalesce(n.rank, d.rank)], d.price, d.paid, n.id is not null, d.name, d.k
  from deal d left join newer n on n.id = d.id
$$;
revoke all on function public.fin_deals(text, text, text[]) from public, anon, authenticated;

-- Дни ПЕРВОЙ половины месяца; пусто — месяц не делится. Граница — по настройке периодов.
create or replace function public.fin_first_half(p_workspace text, p_period text) returns date[]
language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(g.d::date), '{}')
  from public.core_docs c,
    generate_series((left(p_period, 7) || '-01')::timestamp, (left(p_period, 7) || '-01')::timestamp + interval '1 month - 1 day', interval '1 day') g(d)
  where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace and not c.deleted
    and public.rows_period_key(c.data -> 'periods', (g.d + interval '12 hours') at time zone public.rows_tz(p_workspace), public.rows_tz(p_workspace))
      = left(p_period, 7) || '-1'
$$;
revoke all on function public.fin_first_half(text, text) from public, anon, authenticated;

-- Заказ листа этого месяца входит в период. Целый месяц — все заказы листа; у
-- половин — по дате, а без даты (или с датой чужого месяца) — во вторую: так
-- заказ не теряется и не считается дважды.
create or replace function public.fin_in_period(p_period text, p_first date[], p_day date) returns boolean
language sql immutable
set search_path = public, pg_temp
as $$
  select length(p_period) = 7 or coalesce(p_day = any (p_first), false) = (right(p_period, 2) = '-1')
$$;
revoke all on function public.fin_in_period(text, date[], date) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- В. Пересчёт.
-- ---------------------------------------------------------------------

-- Когда считали в последний раз — чтобы клиенты не гоняли пересчёт чаще раза в минуту.
create table if not exists public.fin_loads_state (
  workspace_id text primary key references public.rows_workspaces (workspace_id) on delete cascade,
  period text not null,
  at timestamptz not null
);
alter table public.fin_loads_state enable row level security;
revoke all on public.fin_loads_state from public, anon, authenticated;

-- Последняя сводка ОС за период: листы прошлого месяца из копии уходят, а
-- «Отчёты» по нему открывают как раз после этого (апсейлы — в выплаты ОС).
create table if not exists public.fin_os_history (
  workspace_id text not null references public.rows_workspaces (workspace_id) on delete cascade,
  period text not null,
  rows jsonb not null,
  at timestamptz not null default now(),
  primary key (workspace_id, period)
);
alter table public.fin_os_history enable row level security;
revoke all on public.fin_os_history from public, anon, authenticated;

-- В каком периоде заказ уже засчитан в «Готово»: остаток, закрытый позже своего
-- месяца, идёт в период, когда его закрыли, и только один раз.
create table if not exists public.fin_done (
  workspace_id text not null references public.rows_workspaces (workspace_id) on delete cascade,
  uid text not null,
  key text not null,
  period text not null,
  rest boolean not null,
  price numeric not null default 0,
  extra numeric not null default 0,
  primary key (workspace_id, uid, key)
);
alter table public.fin_done enable row level security;
revoke all on public.fin_done from public, anon, authenticated;

-- Счётчики технарей за текущий финский период. `p_uids` — только эти люди
-- (null — все). Возвращает число столов. Не финский период или читать нечего
-- (таблицы нет, на листах нет столбца технаря) — ничего не пишет: нули
-- означали бы «все свободны».
-- `p_closed` — закрытый финский период: его архив правим, пока «оформление» того
-- месяца ещё в копии. Заказы последнего вечера и «Успешно» вписывают уже после полуночи.
drop function if exists public.fin_loads_refresh(text, text[]);
create or replace function public.fin_loads_refresh(p_workspace text, p_uids text[] default null, p_closed text default null) returns int
language plpgsql volatile security definer
set search_path = public, pg_temp
set jit = off
as $$
declare
  v_period text := coalesce(p_closed, public.rows_period_now(p_workspace));
  v_first date[];
  v_month int;
  v_today date := (now() at time zone public.rows_tz(p_workspace))::date;
  v_now bigint := (extract(epoch from now()) * 1000)::bigint;
  n int;
  -- «В работе» этого workspace — тем же словом order_deliver пишет строку стола.
  v_wip text := (select nullif(public.desk_in_progress_status(c.data -> 'statusOptions'), '') from public.core_docs c
    where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace);
begin
  if not coalesce(public.fin_only_period(p_workspace, v_period), false) or not public.desk_auto_live(p_workspace) then
    return 0;
  end if;
  -- Присылка и выдача разом: вторая считает после первой и видит её итог.
  perform pg_advisory_xact_lock(hashtextextended('fin_loads:' || p_workspace, 0));
  if not exists (
    select 1 from public.os_sheet s
    cross join lateral jsonb_array_elements(coalesce(s.meta -> 'tabs', '[]')) t(v)
    cross join lateral public.os_sheet_person_col(p_workspace, t.v ->> 'name', 'tech') pc
    where s.workspace_id = p_workspace and s.token is not null
  ) then
    return 0;
  end if;
  v_first := public.fin_first_half(p_workspace, v_period);
  v_month := left(v_period, 4)::int * 12 + substr(v_period, 6, 2)::int - 1;
  -- Листа закрытого месяца уже нет — архив остаётся, каким был: иначе вместо цифр легли бы нули.
  if p_closed is not null and not exists (
    select 1 from public.os_sheet s
    cross join lateral jsonb_array_elements(coalesce(s.meta -> 'tabs', '[]')) t(v)
    cross join lateral public.os_sheet_person_col(p_workspace, t.v ->> 'name', 'tech') pc
    where s.workspace_id = p_workspace and public.fin_sheet_kind(t.v ->> 'name') = 'new'
      and public.fin_sheet_month(t.v ->> 'name', extract(year from v_today)::int * 12 + extract(month from v_today)::int - 1) = v_month
  ) then
    return 0;
  end if;

  with member as materialized (
    select c.id as uid, c.data from public.core_docs c
    where c.workspace_id = p_workspace and c.kind = 'member' and c.parent_id = '' and not c.deleted
      and coalesce(c.data ->> 'status', 'active') = 'active'
  ), desk as materialized (
    -- Стол человека — тот же, что выбирает order_deliver: первый живой.
    select c.id as page, m.uid,
      row_number() over (partition by m.uid
        order by case when jsonb_typeof(c.data -> 'order') = 'number' then (c.data ->> 'order')::numeric else 0 end, c.id) = 1 as main,
      public.member_is_tech(m.data) or m.data ->> 'role' = 'owner' or coalesce(c.data -> 'technicianDesk' = 'true'::jsonb, false) as tech
    from public.core_docs c
    join member m on m.uid = c.data ->> 'responsibleUserId'
    where c.workspace_id = p_workspace and c.kind = 'page' and c.parent_id = '' and not c.deleted
      and coalesce(c.data -> 'osDesk', 'false'::jsonb) <> 'true'::jsonb
      and coalesce(c.data -> 'inactive', 'false'::jsonb) <> 'true'::jsonb
      and coalesce(c.data -> 'isDashboard', 'false'::jsonb) <> 'true'::jsonb
      and (p_uids is null or m.uid = any (p_uids))
  ), person as materialized (
    select d.page, d.uid from desk d where d.main and d.tech
  ), deal as materialized (
    select * from public.fin_deals(p_workspace, 'tech', (select coalesce(array_agg(p.uid), '{}') from person p))
  ), known as materialized (
    select o.uid, o.key from public.os_sheet_owners(p_workspace, 'tech') o
  ), stranger as materialized (
    -- Кто-то «в работе» под именем, которое ни с кем не связано: это может быть любой, у кого своих строк нет.
    select exists (
      select 1 from public.os_sheet s
      cross join lateral jsonb_array_elements(coalesce(s.meta -> 'tabs', '[]')) t(v)
      cross join lateral public.os_sheet_person_col(p_workspace, t.v ->> 'name', 'tech') pc
      cross join lateral public.fin_sheet_cols(p_workspace, t.v ->> 'name', pc.head, public.fin_sheet_kind(t.v ->> 'name'), t.v) c
      cross join lateral (
        select distinct o.cells ->> pc.col as v, o.cells ->> c.c_status as status from public.os_sheet_rows o
        where o.workspace_id = p_workspace and o.tab = t.v ->> 'name' and o.r > pc.head) x
      cross join lateral unnest(public.os_sheet_cell_keys(x.v, (select array_agg(k.key) from known k where k.key ~ '[,;/+\n]'))) n(key)
      where s.workspace_id = p_workspace and public.fin_stage(public.fin_cell(x.status)) = 'work'
        and n.key !~ '^[-–—]*$' and not exists (select 1 from known k where k.key = n.key)) as yes
  ), named as materialized (
    select distinct k.uid from known k cross join stranger
    where k.uid is not null and (not stranger.yes or exists (select 1 from deal d where d.uid = k.uid))
  ),
  -- Выдан с «Заказов»: есть ли уже строка с именем этого технаря (client) и не
  -- стоит ли в ней прежний статус, до выдачи (held). Узнаём сделку
  -- как findFinItem / findFinItemByPhone (src/utils/finIssue.ts). Неделя — срок, за
  -- который имя вписывают; дальше заказ не держит человека занятым вечно.
  issued as materialized (
    select o.assigned_uid as uid, f.client, f.stage in ('none', 'prep', 'other') as held
    from public.work_orders o
    cross join lateral (select jsonb_typeof(o.data -> 'sheetSource') = 'object' as has) h
    cross join lateral (
      select case when h.has then o.data -> 'sheetSource' ->> 'key' end as key,
        case when h.has then nullif(o.data -> 'sheetSource' ->> 'contact', '') else public.fin_contact(o.data ->> 'phone', o.data ->> 'client') end as contact,
        case when h.has then coalesce(o.data -> 'sheetSource' ->> 'kind' = 'upsell', false) end as upsell,
        case when h.has then regexp_match(o.data -> 'sheetSource' ->> 'day', '^([0-9]{4})-([0-9]{2})-([0-9]{2})$')
          else regexp_match(to_char(to_timestamp(o.created_at / 1000.0) at time zone public.rows_tz(p_workspace), 'YYYY-MM-DD'), '^(.{4})-(..)-(..)$') end as ymd
    ) s
    cross join lateral (select public.fin_ymd(s.ymd[1]::int, s.ymd[2]::int, s.ymd[3]::int) as day) x
    left join lateral (
      select d.client, d.stage from deal d
      where d.uid = o.assigned_uid and not d.old
        and (d.issue_key = s.key
          -- Номер в таблице дописали или поправили — ключ сменился: узнаём по имени, дню, виду и ОС.
          or (h.has and d.day = x.day and (d.kind = 'upsell') = s.upsell and d.os = regexp_replace(s.key, '^.*[|]', '')
            and nullif(public.fin_key(public.fin_cell(d.name)), '') = public.fin_key(o.data ->> 'client'))
          or (d.client = s.contact and coalesce((d.kind = 'upsell') = s.upsell, true)
            and (d.day is null or x.day is null or d.day - x.day between case when h.has then -3 else -7 end and case when h.has then 3 else 31 end)
            -- Закончена раньше дня заказа — прошлая сделка того же клиента. Выставленный вручную
            -- бывает и позже своей сделки: про него так говорим только первые сутки.
            and not (d.stage in ('done', 'lost') and coalesce(d.day < x.day, false)
              and (coalesce(h.has, false) or (o.data ->> 'takenAt')::numeric > v_now - 86400000))))
      order by (d.issue_key = s.key) desc nulls last, d.stage in ('done', 'lost'), abs(d.day - x.day) nulls last, d.stage
      limit 1
    ) f on true
    where o.workspace_id = p_workspace and o.status = 'taken' and not o.deleted
      -- Взят строкой в последние дни «Своей» и ещё в работе: имени в таблице тоже может не быть.
      and (o.data ->> 'takenVia' = 'fin' or exists (
        select 1 from public.desk_rows r
        where r.workspace_id = p_workspace and r.page_id = o.data ->> 'takenPageId' and r.tab_id = coalesce(o.data ->> 'takenSubPageId', '')
          and r.id = o.data ->> 'takenRowId' and exists (select 1 from jsonb_each_text(r.cells) x where x.value = v_wip)))
      and jsonb_typeof(o.data -> 'takenAt') = 'number' and (o.data ->> 'takenAt')::numeric > v_now - 7::numeric * 86400000
  ),
  -- Кто занят: клиент — один раз, по самой неготовой его сделке (main в finDesk.ts).
  client as materialized (
    select d.uid, case when bool_or(h.client is not null) then 2
      else min(array_position(array['prep', 'work', 'wait', 'none', 'other', 'done', 'lost'], d.stage)) end as rank
    from deal d
    left join (select distinct i.uid, i.client from issued i where i.held) h on h.uid = d.uid and h.client = d.client
    where not d.old group by d.uid, d.client
  ), open_stage as materialized (
    select u.uid, u.stage, sum(u.n) as n
    from (
      select c.uid, (array['prep', 'work', 'wait', 'none', 'other', 'done', 'lost'])[c.rank] as stage, count(*) as n from client c group by 1, 2
      union all
      select i.uid, 'work', count(*) from issued i where i.client is null group by i.uid
    ) u group by u.uid, u.stage
  ),
  -- Заказы периода.
  mine as materialized (
    select d.uid, d.kind = 'rest' as rest, md5(d.issue_key) as key, 'fin:' || d.stage as stage, coalesce(d.price, 0) as price, d.os, 1 - 1.0 / d.k as extra,
      case when d.day between make_date(v_month / 12, v_month % 12 + 1, 1) and (make_date(v_month / 12, v_month % 12 + 1, 1) + interval '1 month - 1 day')::date
        then to_char(d.day, 'DD') end as dd
    from deal d
    where d.month = v_month and (d.kind = 'new' and public.fin_in_period(v_period, v_first, d.day)
      or p_closed is null and d.kind = 'rest' and d.stage = 'done'
        and not exists (select 1 from public.fin_done f where f.workspace_id = p_workspace and f.uid = d.uid and f.key = md5(d.issue_key) and f.period <> v_period)
        -- Лист его месяца ещё в копии — это заказ того месяца.
        and not exists (select 1 from deal n where n.kind = 'new' and n.month < v_month and n.uid = d.uid and n.issue_key = d.issue_key))
    union all
    -- Закрытый период: листа его остатков в копии может уже не быть — берём, что засчитали тогда.
    select f.uid, true, f.key, 'fin:done', f.price, '', f.extra, null from public.fin_done f
    where p_closed is not null and f.workspace_id = p_workspace and f.period = p_closed and f.rest and f.uid in (select p.uid from person p)
  ), by_stage as materialized (
    select m.uid, m.stage, count(*) as n, sum(m.price) as s from mine m group by 1, 2
  ), by_day as materialized (
    select m.uid, m.dd, count(*) as n, sum(m.price) as s from mine m where m.dd is not null group by 1, 2
  ),
  -- Имя ОС из таблицы → значение варианта «ОС»: по человеку, иначе по подписи варианта.
  os_owner as materialized (
    select o.uid, o.key from public.os_sheet_owners(p_workspace, 'os') o
  ), os_value as materialized (
    select distinct x.os, v.value
    from (select distinct d.os from deal d where d.os <> '') x
    cross join lateral unnest(public.os_sheet_cell_keys(x.os, (select array_agg(k.key) from os_owner k where k.key ~ '[,;/+\n]'))) c(key)
    cross join lateral (
      select coalesce(
        (select nullif(m.data ->> 'osNickValue', '') from os_owner o join member m on m.uid = o.uid where o.key = c.key limit 1),
        (select nullif(e.v ->> 'value', '') from public.core_docs w,
             jsonb_array_elements(case when jsonb_typeof(w.data -> 'responsibleOptions') = 'array' then w.data -> 'responsibleOptions' else '[]' end) e(v)
         where w.workspace_id = p_workspace and w.kind = 'workspace' and w.parent_id = '' and w.id = p_workspace
           and public.fin_key(e.v ->> 'label') = c.key
           -- Руководство сказало «ничьё» — не подставляем.
           and not exists (select 1 from public.os_sheet_people l where l.workspace_id = p_workspace and l.kind = 'os' and l.key = c.key)
         limit 1)) as value
    ) v
    where v.value is not null
  ), by_os as materialized (
    select m.uid, v.value, m.stage, count(*) as n, trim_scale(round(sum(m.extra), 4)) as x from mine m join os_value v on v.os = m.os where not m.rest group by 1, 2, 3
  ), os_last as materialized (
    -- День последнего заказа от ОС; дату из будущего (описка) считаем сегодняшней.
    select d.uid, v.value, extract(epoch from least(max(d.day), v_today)::timestamp)::bigint * 1000 as at
    from deal d join os_value v on v.os = d.os where not d.old and d.day is not null group by 1, 2
  ), load as materialized (
    select p.page, p.uid, jsonb_build_object(
        'src', 'fin',
        'total', (select count(*) from mine m where m.uid = p.uid),
        'statusCounts', (select coalesce(jsonb_object_agg(b.stage, b.n), '{}') from by_stage b where b.uid = p.uid),
        'openCounts', (select coalesce(jsonb_object_agg('fin:' || o.stage, o.n), '{}') from open_stage o where o.uid = p.uid),
        'osCounts', (select coalesce(jsonb_object_agg(t.value, t.n), '{}') from (select b.value, sum(b.n) as n from by_os b where b.uid = p.uid group by 1) t),
        'osStatusCounts', (select coalesce(jsonb_object_agg(t.value, t.c), '{}')
          from (select b.value, jsonb_object_agg(b.stage, b.n) as c from by_os b where b.uid = p.uid group by 1) t),
        -- Заказ на двоих технарей для KPI ОС — один: столько из osStatusCounts лишнее.
        'osShared', (select jsonb_object_agg(t.value, t.c) from (select b.value, jsonb_object_agg(b.stage, b.x) as c from by_os b where b.uid = p.uid and b.x > 0 group by 1) t),
        'osLastOrderAt', (select coalesce(jsonb_object_agg(l.value, l.at), '{}') from os_last l where l.uid = p.uid),
        'grandTotal', (select coalesce(trim_scale(sum(b.s)), 0) from by_stage b where b.uid = p.uid),
        -- Заказ на двоих в одной ячейке стоит у каждого целиком: столько из этих цифр лишнее в итоге команды.
        'shared', (select jsonb_build_object('total', trim_scale(round(sum(m.extra), 4)), 'sum', trim_scale(round(sum(m.extra * m.price), 2)),
          'done', trim_scale(round(coalesce(sum(m.extra * m.price) filter (where m.stage = 'fin:done'), 0), 2))) from mine m where m.uid = p.uid and m.extra > 0 having count(*) > 0),
        'statusSums', (select coalesce(jsonb_object_agg(b.stage, trim_scale(b.s)) filter (where b.s <> 0), '{}') from by_stage b where b.uid = p.uid),
        'dayCounts', (select coalesce(jsonb_object_agg(b.dd, b.n), '{}') from by_day b where b.uid = p.uid),
        'daySums', (select coalesce(jsonb_object_agg(b.dd, trim_scale(b.s)) filter (where b.s <> 0), '{}') from by_day b where b.uid = p.uid))
      -- Имени в таблице у человека нет (или ник у двоих): нули значат «не знаем».
      || case when exists (select 1 from named k where k.uid = p.uid) then '{}'::jsonb else '{"named": false}'::jsonb end as data
    from person p
    union all
    -- Другие столы тех же людей, у которых счётчики были: их старый месяц
    -- уходит в архив, а заказы не считаются дважды.
    select l.page_id, l.responsible_uid, '{"src": "fin", "total": 0, "statusCounts": {}, "openCounts": {}, "grandTotal": 0}'::jsonb
    from public.desk_loads l
    join desk d on d.page = l.page_id
    where l.workspace_id = p_workspace and not (d.main and d.tech)
      and exists (select 1 from person p where p.uid = d.uid)
  ), closed as (
    -- Кто был занят и последний день от ОС — про «сейчас», в архиве их не трогаем.
    update public.desk_load_history h
    set data = x.data || jsonb_build_object('openCounts', h.data -> 'openCounts', 'osLastOrderAt', h.data -> 'osLastOrderAt'), counts_at = now()
    from load x
    where p_closed is not null and h.workspace_id = p_workspace and h.month_key = p_closed and h.page_id = x.page and h.responsible_uid = x.uid
      and h.data ->> 'src' = 'fin' and (h.data - 'openCounts' - 'osLastOrderAt') is distinct from (x.data - 'openCounts' - 'osLastOrderAt')
  ), forget as (
    delete from public.fin_done f
    where f.workspace_id = p_workspace and f.period = v_period and f.uid in (select p.uid from person p)
      and not exists (select 1 from mine m where m.uid = f.uid and m.key = f.key and m.stage = 'fin:done')
  ), remember as (
    insert into public.fin_done as f (workspace_id, uid, key, period, rest, price, extra)
    select p_workspace, m.uid, m.key, v_period, bool_and(m.rest), sum(m.price), max(m.extra) from mine m where m.stage = 'fin:done' group by m.uid, m.key
    on conflict (workspace_id, uid, key) do update set rest = excluded.rest, price = excluded.price, extra = excluded.extra
      where f.period = excluded.period and (f.rest, f.price, f.extra) is distinct from (excluded.rest, excluded.price, excluded.extra)
  ), before as (
    -- Самый первый пересчёт: «Успешно» прошлого месяца уже засчитано по «Своей».
    insert into public.fin_done (workspace_id, uid, key, period, rest)
    select distinct p_workspace, d.uid, md5(d.issue_key), '0', true from deal d
    where d.kind in ('new', 'rest') and d.month < v_month and d.stage = 'done'
      and not exists (select 1 from public.fin_loads_state s where s.workspace_id = p_workspace)
      and not exists (select 1 from mine m where m.uid = d.uid and m.key = md5(d.issue_key) and m.stage = 'fin:done')
    on conflict (workspace_id, uid, key) do nothing
  )
  insert into public.desk_loads as t (workspace_id, page_id, responsible_uid, month_key, sub_page_id, data)
  select p_workspace, x.page, x.uid, v_period, 'fin-' || v_period, x.data from load x where p_closed is null order by x.page
  on conflict (workspace_id, page_id) do update
    set responsible_uid = excluded.responsible_uid, month_key = excluded.month_key, sub_page_id = excluded.sub_page_id, data = excluded.data;
  select count(*) into n from public.desk_loads l
  where l.workspace_id = p_workspace and l.sub_page_id = 'fin-' || v_period and (p_uids is null or l.responsible_uid = any (p_uids));
  return n;
end;
$$;
revoke all on function public.fin_loads_refresh(text, text[], text) from public, anon, authenticated;

-- Пересчёт как побочная работа: ошибка (и лимит времени запроса) не роняет ни
-- присылку таблицы, ни выдачу. В журнал — только код: в тексте бывает ячейка.
create or replace function public.fin_loads_try(p_workspace text, p_uids text[] default null) returns boolean
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  done boolean := false;
  v_closed text;
begin
  if not coalesce(public.fin_only_now(p_workspace), false) then
    return false;
  end if;
  -- Полного пересчёта этого периода ещё не было: посчитать одного — экраны решат, что цифры есть у всех.
  if not exists (select 1 from public.fin_loads_state s
      where s.workspace_id = p_workspace and s.period = public.rows_period_now(p_workspace)) then
    p_uids := null;
  end if;
  begin
    perform public.fin_loads_refresh(p_workspace, p_uids);
    done := true;
  exception when query_canceled or others then
    raise warning 'fin_loads_refresh: %', sqlstate;
  end;
  if p_uids is null then
    begin
      select max(h.month_key) into v_closed from public.desk_load_history h
      where h.workspace_id = p_workspace and h.data ->> 'src' = 'fin' and h.month_key < public.rows_period_now(p_workspace);
      if v_closed is not null then
        perform public.fin_loads_refresh(p_workspace, null, v_closed);
      end if;
      insert into public.fin_os_history as h (workspace_id, period, rows)
      select p_workspace, k.period, r.rows
      from unnest(array_remove(array[public.rows_period_now(p_workspace), v_closed], null)) k(period)
      cross join lateral (select public.fin_os_rows(p_workspace, k.period) as rows) r
      where r.rows is not null
      on conflict (workspace_id, period) do update set rows = excluded.rows, at = now() where h.rows is distinct from excluded.rows;
    exception when query_canceled or others then
      raise warning 'fin_loads_refresh, закрытый период: %', sqlstate;
    end;
    -- И после ошибки: иначе каждый зашедший повторял бы неудачный пересчёт.
    insert into public.fin_loads_state as s (workspace_id, period, at) values (p_workspace, public.rows_period_now(p_workspace), now())
    on conflict (workspace_id) do update set period = excluded.period, at = excluded.at;
  end if;
  return done;
exception when query_canceled or others then
  return false;
end;
$$;
revoke all on function public.fin_loads_try(text, text[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Г. Когда считаем. Триггеры отложенные: одна присылка или выдача — один
--    пересчёт в самом конце, когда все строки уже на месте.
-- ---------------------------------------------------------------------

create or replace function public.fin_loads_on_sheet() returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  -- Копию в этой же транзакции поправили ещё раз — посчитает последняя правка.
  if exists (select 1 from public.os_sheet s where s.workspace_id = new.workspace_id and s.ver = new.ver and s.pushed_at is not distinct from new.pushed_at) then
    perform public.fin_loads_try(new.workspace_id);
  end if;
  return null;
exception when query_canceled or others then
  return null;
end;
$$;
revoke all on function public.fin_loads_on_sheet() from public, anon, authenticated;

drop trigger if exists os_sheet_fin_loads on public.os_sheet;
create constraint trigger os_sheet_fin_loads after update on public.os_sheet
  deferrable initially deferred for each row
  when (new.ver is distinct from old.ver or new.pushed_at is distinct from old.pushed_at)
  execute function public.fin_loads_on_sheet();

-- Руководство связало имя из таблицы с человеком.
create or replace function public.fin_loads_on_people() returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform public.fin_loads_try(coalesce(new.workspace_id, old.workspace_id));
  return null;
exception when query_canceled or others then
  return null;
end;
$$;
revoke all on function public.fin_loads_on_people() from public, anon, authenticated;

drop trigger if exists os_sheet_people_fin_loads on public.os_sheet_people;
create constraint trigger os_sheet_people_fin_loads after insert or update or delete on public.os_sheet_people
  deferrable initially deferred for each row execute function public.fin_loads_on_people();

-- Выдали, перевыдали, забрали: считаем только тех, кого это касается.
create or replace function public.fin_loads_on_order() returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform public.fin_loads_try(new.workspace_id, array_remove(array[old.assigned_uid, new.assigned_uid], null));
  return null;
exception when query_canceled or others then
  return null;
end;
$$;
revoke all on function public.fin_loads_on_order() from public, anon, authenticated;

drop trigger if exists work_orders_fin_loads on public.work_orders;
create constraint trigger work_orders_fin_loads after update on public.work_orders
  deferrable initially deferred for each row
  when ((coalesce(old.data ->> 'takenVia', '') = 'fin' or coalesce(new.data ->> 'takenVia', '') = 'fin' or (old.status = 'taken' and new.status <> 'taken'))
    and (old.status, old.assigned_uid, old.deleted, old.data ->> 'takenVia')
      is distinct from (new.status, new.assigned_uid, new.deleted, new.data ->> 'takenVia'))
  execute function public.fin_loads_on_order();

-- Режим включили (или сменили деление месяца): столы, которые успел посчитать
-- браузер, иначе ждали бы первой правки таблицы.
create or replace function public.fin_loads_on_periods() returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform public.fin_loads_try(new.workspace_id);
  return null;
exception when query_canceled or others then
  return null;
end;
$$;
revoke all on function public.fin_loads_on_periods() from public, anon, authenticated;

drop trigger if exists core_docs_fin_loads on public.core_docs;
create constraint trigger core_docs_fin_loads after update on public.core_docs
  deferrable initially deferred for each row
  when (new.kind = 'workspace' and new.data -> 'periods' is distinct from old.data -> 'periods')
  execute function public.fin_loads_on_periods();

-- Клиент просит посчитать, когда счётчиков нового периода ещё нет ни у кого:
-- таблицу с начала месяца никто не правил. Не чаще раза в минуту на всех.
-- Возвращает, считали ли сейчас.
create or replace function public.fin_loads_touch(p_workspace text) returns boolean
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
begin
  if public.rows_uid() is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'not a member' using errcode = '42501';
  end if;
  if not coalesce(public.fin_only_now(p_workspace), false)
     -- Кто-то уже считает — результат придёт звонком.
     or not pg_try_advisory_xact_lock(hashtextextended('fin_loads:' || p_workspace, 0))
     or exists (select 1 from public.fin_loads_state s
                where s.workspace_id = p_workspace and s.period = public.rows_period_now(p_workspace) and s.at > now() - interval '1 minute') then
    return false;
  end if;
  return public.fin_loads_try(p_workspace);
end;
$$;
revoke all on function public.fin_loads_touch(text) from public;
grant execute on function public.fin_loads_touch(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Д. Страж: счётчики финского периода пишет только база. Старая вкладка
--    браузера ещё считает строки «Своей» и затёрла бы их нулями. Прежние
--    периоды публикуются и уходят в архив как раньше; сняли finFrom — снова
--    пишет браузер.
-- ---------------------------------------------------------------------
create or replace function public.fin_loads_guard() returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if public.fin_only_period(new.workspace_id, new.month_key) then
    return null;
  end if;
  return new;
end;
$$;
revoke all on function public.fin_loads_guard() from public, anon, authenticated;

-- Полная копия 20261041_owner_only.sql. Дальше править здесь.
create or replace function public.desk_load_rearchive(
  p_workspace text,
  p_page text,
  p_month_key text,
  p_sub_page_id text,
  p_data jsonb
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.rows_uid();
  resp text;
  live_key text;
  cur_max text := to_char(now() at time zone 'Asia/Almaty', 'YYYY-MM') || '-2';
  clean jsonb;
begin
  if me is null then
    raise exception 'no token' using errcode = '42501';
  end if;
  if p_month_key !~ '^[0-9]{4}-[0-9]{2}(-[12])?$' or p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'bad period or data' using errcode = '22023';
  end if;
  if p_workspace not in (select public.rows_writable_workspaces()) then
    raise exception 'rows storage is not writable' using errcode = '42501';
  end if;
  if not ((p_workspace in (select public.rows_edit_all_workspaces())
           or (p_workspace, p_page) in (select e.workspace_id, e.page_id from public.rows_editable_pages() e))
          and (p_workspace, p_page) not in (select h.workspace_id, h.page_id from public.rows_owner_only_hidden() h)) then
    raise exception 'not a desk editor' using errcode = '42501';
  end if;
  select r.responsible_uid into resp from public.rows_page_responsibles() r
  where r.workspace_id = p_workspace and r.page_id = p_page;
  if resp is null then
    raise exception 'desk has no responsible' using errcode = '42501';
  end if;
  if p_month_key > cur_max then
    raise exception 'future period' using errcode = '22023';
  end if;
  select l.month_key into live_key from public.desk_loads l
  where l.workspace_id = p_workspace and l.page_id = p_page;
  if live_key is not null and p_month_key > live_key then
    raise exception 'period is newer than the live counts' using errcode = '22023';
  end if;

  clean := p_data - array['pageId', 'workspaceId', 'responsibleUserId', 'monthKey', 'subPageId', 'updatedAt', 'updatedBy', 'archivedAt',
    -- 20261080: метку «посчитала база» присланным цифрам не верим — страж ниже пропустил бы их.
    'src'];

  -- Стол ещё не опубликовал новый период: живые цифры тоже правятся, их
  -- потом заархивирует триггер desk_loads_guard.
  if live_key = p_month_key then
    update public.desk_loads l
    set data = clean, sub_page_id = coalesce(p_sub_page_id, l.sub_page_id), updated_by = me
    where l.workspace_id = p_workspace and l.page_id = p_page;
  end if;

  insert into public.desk_load_history as h
    (workspace_id, page_id, month_key, responsible_uid, sub_page_id, data, updated_by, archived_at, counts_at)
  values (p_workspace, p_page, p_month_key, resp, p_sub_page_id, clean, me, now(), now())
  on conflict (workspace_id, page_id, month_key) do update set
    responsible_uid = excluded.responsible_uid,
    sub_page_id = excluded.sub_page_id,
    data = excluded.data,
    updated_by = excluded.updated_by,
    archived_at = excluded.archived_at,
    counts_at = excluded.counts_at;
end;
$$;


-- `05` — раньше desk_loads_10_guard: тот при смене месяца уже пишет архив.
drop trigger if exists desk_loads_05_fin on public.desk_loads;
create trigger desk_loads_05_fin before insert or update on public.desk_loads
  for each row when (current_user in ('anon', 'authenticated') or new.data ->> 'src' is distinct from 'fin')
  execute function public.fin_loads_guard();
drop trigger if exists desk_load_history_05_fin on public.desk_load_history;
create trigger desk_load_history_05_fin before insert or update on public.desk_load_history
  for each row when (current_user in ('anon', 'authenticated') or new.data ->> 'src' is distinct from 'fin')
  execute function public.fin_loads_guard();

-- ---------------------------------------------------------------------
-- Е. Сводка ОС за период — вместо строк их столов. Видят её все участники, как
--    и прежнюю (столы ОС читает весь workspace); суммы при «Скрыть суммы» — только
--    руководство. `ready: false` — листа «оформление» этого месяца в копии нет:
--    это «нет данных», а не нули.
--    orders, done, waiting, lost, sum, paid, lastDay — заказы листа «оформление»
--    (отказы тоже, как в прежней сводке), upsells — листа апсейлов того же месяца.
-- ---------------------------------------------------------------------
-- Сами строки сводки, с суммами; null — листа «оформление» этого месяца в копии нет. Наружу не выдано.
create or replace function public.fin_os_rows(p_workspace text, p_period text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_first date[];
  v_month int;
  v_today date := (now() at time zone public.rows_tz(p_workspace))::date;
  list jsonb;
begin
  v_month := left(p_period, 4)::int * 12 + substr(p_period, 6, 2)::int - 1;
  if not public.fin_only_period(p_workspace, p_period) or not exists (
    select 1 from public.os_sheet s
    cross join lateral jsonb_array_elements(coalesce(s.meta -> 'tabs', '[]')) t(v)
    cross join lateral public.os_sheet_person_col(p_workspace, t.v ->> 'name', 'os') pc
    where s.workspace_id = p_workspace and s.token is not null and public.fin_sheet_kind(t.v ->> 'name') = 'new'
      and public.fin_sheet_month(t.v ->> 'name', extract(year from v_today)::int * 12 + extract(month from v_today)::int - 1) = v_month
  ) then
    return null;
  end if;
  v_first := public.fin_first_half(p_workspace, p_period);

  with deal as materialized (
    select * from public.fin_deals(p_workspace, 'os') d
    where d.month = v_month and public.fin_in_period(p_period, v_first, d.day)
      -- Апсейл: отказ — не деньги; с датой прошлого месяца — переписан сюда
      -- неоплаченным и уже посчитан в своём месяце.
      and (d.kind = 'new' or d.kind = 'upsell' and d.stage <> 'lost'
        and (d.day is null or d.day >= make_date(v_month / 12, v_month % 12 + 1, 1)))
  ), total as (
    select d.uid,
      count(*) filter (where d.kind = 'new') as orders,
      count(*) filter (where d.kind = 'new' and d.stage = 'done') as done,
      count(*) filter (where d.kind = 'new' and d.stage = 'wait') as waiting,
      count(*) filter (where d.kind = 'new' and d.stage = 'lost') as lost,
      coalesce(sum(d.price) filter (where d.kind = 'new'), 0) as price,
      coalesce(sum(d.paid) filter (where d.kind = 'new'), 0) as paid,
      count(*) filter (where d.kind = 'upsell') as upsells,
      coalesce(sum(d.price) filter (where d.kind = 'upsell'), 0) as upsell_sum,
      -- Дата из будущего — описка.
      max(d.day) filter (where d.kind = 'new' and d.day <= v_today) as last_day
    from deal d group by d.uid
  ), person as (
    select c.id as uid, c.data from public.core_docs c
    where c.workspace_id = p_workspace and c.kind = 'member' and c.parent_id = '' and not c.deleted
      and coalesce(c.data ->> 'status', 'active') = 'active'
      and (public.member_is_os(c.data) or c.id in (select t.uid from total t))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'uid', p.uid, 'osValue', p.data ->> 'osNickValue', 'name', coalesce(nullif(p.data ->> 'osNick', ''), p.data ->> 'displayName'),
      'orders', coalesce(t.orders, 0), 'done', coalesce(t.done, 0), 'waiting', coalesce(t.waiting, 0), 'lost', coalesce(t.lost, 0),
      'sum', trim_scale(coalesce(t.price, 0)), 'paid', trim_scale(coalesce(t.paid, 0)),
      'upsells', coalesce(t.upsells, 0), 'upsellSum', trim_scale(coalesce(t.upsell_sum, 0)),
      'lastDay', t.last_day) order by p.uid), '[]')
    into list
  from person p left join total t on t.uid = p.uid;
  return list;
end;
$$;
revoke all on function public.fin_os_rows(text, text) from public, anon, authenticated;

create or replace function public.fin_os_stats(p_workspace text, p_period text) returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  list jsonb;
begin
  if public.rows_uid() is null or not coalesce(public.rows_is_member(p_workspace), false) then
    raise exception 'not a member' using errcode = '42501';
  end if;
  if coalesce(p_period, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])(-[12])?$' then
    raise exception 'bad period' using errcode = '22023';
  end if;
  list := public.fin_os_rows(p_workspace, p_period);
  -- Прошлый период, а его листа в копии уже нет — последняя сводка.
  if list is null and p_period < public.rows_period_now(p_workspace) and public.fin_only_period(p_workspace, p_period) then
    select h.rows into list from public.fin_os_history h where h.workspace_id = p_workspace and h.period = p_period;
  end if;
  if list is null then
    return '{"ready": false}'::jsonb;
  end if;
  if exists (select 1 from public.core_docs c
      where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace and c.data -> 'hideAmounts' = 'true'::jsonb)
    and p_workspace not in (select public.rows_lead_workspaces()) then
    select coalesce(jsonb_agg(r.v || '{"sum": null, "paid": null, "upsellSum": null}' order by r.i), '[]') into list
    from jsonb_array_elements(list) with ordinality r(v, i);
  end if;
  return jsonb_build_object('ready', true, 'rows', list);
end;
$$;
revoke all on function public.fin_os_stats(text, text) from public;
grant execute on function public.fin_os_stats(text, text) to anon, authenticated;

notify pgrst, 'reload schema';
