-- =====================================================================
-- 20261059: «звонок из базы» (PLAN.md, этап B1).
--
-- Живость у нас держит клиентский «звонок»: вкладка, записавшая данные,
-- шлёт в открытый broadcast-канал Realtime пустое событие `ring`, а все, у
-- кого экран открыт, дочитывают дельту своим токеном под RLS
-- (src/services/rows/rowsDoorbell.ts, src/services/sb/topicDoorbell.ts).
-- Postgres Changes в проде не поднимается: ID-токен Firebase без claim `role`.
--
-- Дыра: звонит ТОЛЬКО писатель. Вкладку закрыли сразу после записи, моргнула
-- сеть, запись сделал триггер базы (пересылка стол ОС ↔ технарь) или вкладка
-- на старом коде — никто не позвонит, и остальные ждут опроса 15–60 с.
--
-- Теперь звонит и САМА БАЗА: AFTER-триггеры уровня ОПЕРАТОРА (не строки —
-- пачка из сотни строк даёт один звонок) зовут `realtime.send(payload,
-- 'ring', тема, private => false)` в ТЕ ЖЕ темы и тем же видом, что клиент:
--
--   desk_rows          → rows-ring:{ws}[~соль]:{page_id}   { from, rid, tabs }
--   work_orders        → nova:{ws}[~соль]:orders           { from, rid }
--   order_requests     → nova:{ws}[~соль]:orderreq
--   os_orders          → nova:{ws}[~соль]:osorders
--   notifications      → nova:{ws}[~соль]:notif
--   chat_messages      → nova:{ws}[~соль]:chat
--   desk_loads,
--   desk_load_history  → nova:{ws}[~соль]:deskloads
--   os_dispatch_log    → nova:{ws}[~соль]:osdispatch
--   order_ratings      → nova:{ws}[~соль]:ratings
--   history_log        → nova:{ws}[~соль]:history
--   schedule_docs      → nova:{ws}[~соль]:schedule
--   announcement_docs  → nova:{ws}[~соль]:ann
--   grok_docs          → nova:{ws}[~соль]:grok
--   personal_docs      → nova:{ws}[~соль]:personal
--   access_docs        → nova:{ws}[~соль]:access
--   core_docs          → nova:{ws}[~соль]:core
--
-- В звонке НЕТ данных строк: `from = 'db'` (клиент глушит только свои звонки
-- по `from === instanceId`, поэтому звонок базы для него чужой), `rid` —
-- непрозрачный id звонка (по нему слушатель не берёт один звонок дважды), у
-- столов — `tabs`: id вкладок, ровно то, что шлёт и клиент. Заметок (`notes`)
-- база не шлёт — их смысл знает только клиент (osclaim и т.п. не покрыты).
--
-- Соль (20261023_tenants.sql, rows_workspaces.ring_salt): как ringTargets()
-- в src/services/sb/ringSalt.ts ПОСЛЕ конца перехода — соль годная
-- (^[0-9a-f]{16,64}$) → только солёная тема, иначе прежняя.
--
-- Один звонок на тему за ТРАНЗАКЦИЮ: отметка в GUC `nova.db_ring_sent`
-- (transaction-local). realtime.send пишет в realtime.messages, и Realtime
-- рассылает это только после COMMIT — откаченная запись не звонит, а
-- повторные операторы той же транзакции ничего нового не добавили бы.
--
-- Звонок НИКОГДА не роняет запись: нет функции realtime.send (локальный PG,
-- тесты) — тихий выход; любая ошибка внутри — поглощается.
--
-- nova_schema_version НЕ поднимаем: клиенту эта функция не нужна, он и так
-- звонит сам (переходный период). Файл идемпотентен.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Отметка «в этой транзакции уже звонили». Без SET-клаузы и без
--    SECURITY DEFINER: только set_config/current_setting из pg_catalog.
--    true — ключ новый (и теперь отмечен), false — уже звонили.
-- ---------------------------------------------------------------------
create or replace function public.nova_db_ring_mark(p_key text) returns boolean
language plpgsql
volatile
as $$
declare
  k text := md5(coalesce(p_key, ''));
  seen text := coalesce(current_setting('nova.db_ring_sent', true), '');
begin
  if position(k in seen) > 0 then
    return false;
  end if;
  -- Предохранитель: гигантская транзакция — отметки больше не копим, просто
  -- звоним (лишний звонок стоит слушателю одного крошечного запроса).
  if length(seen) < 16000 then
    perform set_config('nova.db_ring_sent', seen || k || ',', true);
  end if;
  return true;
end;
$$;

revoke all on function public.nova_db_ring_mark(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Сам звонок. SECURITY DEFINER: соль читается мимо RLS, право на
--    realtime.send нужно владельцу, а не anon. Клиенту функция ЗАКРЫТА
--    (иначе любой с анонимным ключом звонил бы через RPC в любую тему).
-- ---------------------------------------------------------------------
create or replace function public.nova_db_ring_send(p_ws text, p_prefix text, p_tail text, p_extra jsonb default null)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  salt text;
  topic text;
  payload jsonb;
begin
  if p_ws is null or p_ws = '' or position(':' in p_ws) > 0 or coalesce(p_tail, '') = '' then
    return;
  end if;
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null then
    return;
  end if;
  select w.ring_salt into salt from public.rows_workspaces w where w.workspace_id = p_ws;
  topic := case
    when salt ~ '^[0-9a-f]{16,64}$' then p_prefix || ':' || p_ws || '~' || salt || ':' || p_tail
    else p_prefix || ':' || p_ws || ':' || p_tail
  end;
  payload := jsonb_build_object(
    'from', 'db',
    'rid', 'db.' || txid_current()::text || '.' || left(md5(topic || coalesce(p_extra::text, '') || clock_timestamp()::text), 12)
  ) || coalesce(p_extra, '{}'::jsonb);
  -- EXECUTE, а не прямой вызов: без схемы realtime функция всё равно
  -- компилируется и работает (выше — тихий выход).
  execute 'select realtime.send($1, $2, $3, false)' using payload, 'ring', topic;
exception when others then
  -- Звонок не дошёл — у слушателей сработает опрос. Запись не трогаем.
  return;
end;
$$;

revoke all on function public.nova_db_ring_send(text, text, text, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Триггер «тема nova:{ws}:{TG_ARGV[0]}» — для всех таблиц-лент.
--    Таблицы переходов nova_ring_new / nova_ring_old: только РЕАЛЬНО
--    затронутые строки (BEFORE-триггер вернул NULL — строки там нет, и
--    звонка нет). Из строк берётся только workspace_id.
-- ---------------------------------------------------------------------
create or replace function public.nova_db_ring_trg() returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  tail text := TG_ARGV[0];
  ws text;
  n integer := 0;
begin
  begin
    if TG_OP = 'INSERT' then
      for ws in select distinct workspace_id from nova_ring_new loop
        n := n + 1;
        exit when n > 50;
        if public.nova_db_ring_mark('t|' || ws || '|' || tail) then
          perform public.nova_db_ring_send(ws, 'nova', tail);
        end if;
      end loop;
    elsif TG_OP = 'UPDATE' then
      for ws in select workspace_id from nova_ring_new union select workspace_id from nova_ring_old loop
        n := n + 1;
        exit when n > 50;
        if public.nova_db_ring_mark('t|' || ws || '|' || tail) then
          perform public.nova_db_ring_send(ws, 'nova', tail);
        end if;
      end loop;
    elsif TG_OP = 'DELETE' then
      for ws in select distinct workspace_id from nova_ring_old loop
        n := n + 1;
        exit when n > 50;
        if public.nova_db_ring_mark('t|' || ws || '|' || tail) then
          perform public.nova_db_ring_send(ws, 'nova', tail);
        end if;
      end loop;
    end if;
  exception when others then
    null; -- звонок никогда не роняет запись
  end;
  return null;
end;
$$;

revoke all on function public.nova_db_ring_trg() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Триггер столов: rows-ring:{ws}:{page} с `tabs` — как ringRowsDoorbell.
--    Один звонок на стол за оператор; вкладки, о которых в этой транзакции
--    уже звонили, повторно не шлём. Больше 50 вкладок разом — '*' (клиент
--    понимает «все вкладки стола»).
-- ---------------------------------------------------------------------
create or replace function public.desk_rows_db_ring_page(p_ws text, p_page text, p_tabs text[])
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  fresh text[];
begin
  select coalesce(array_agg(tab order by tab), '{}'::text[]) into fresh
  from unnest(p_tabs) as tab
  where public.nova_db_ring_mark('r|' || p_ws || '|' || p_page || '|' || tab);
  if cardinality(fresh) > 50 then
    fresh := array['*'];
  end if;
  if cardinality(fresh) > 0 then
    perform public.nova_db_ring_send(p_ws, 'rows-ring', p_page, jsonb_build_object('tabs', to_jsonb(fresh)));
  end if;
exception when others then
  return;
end;
$$;

revoke all on function public.desk_rows_db_ring_page(text, text, text[]) from public, anon, authenticated;

-- Таблицы переходов есть не у каждого события (у INSERT нет старой, у
-- DELETE — новой), поэтому запрос — свой на каждую ветку: plpgsql разбирает
-- запрос при первом выполнении, и чужая ветка не мешает.
create or replace function public.desk_rows_db_ring_trg() returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  n integer := 0;
begin
  begin
    if TG_OP = 'INSERT' then
      for r in
        select x.workspace_id as ws, x.page_id as pg, array_agg(distinct x.tab_id) as tabs
        from nova_ring_new x group by x.workspace_id, x.page_id
      loop
        n := n + 1;
        exit when n > 200;
        perform public.desk_rows_db_ring_page(r.ws, r.pg, r.tabs);
      end loop;
    elsif TG_OP = 'UPDATE' then
      for r in
        select t.workspace_id as ws, t.page_id as pg, array_agg(distinct t.tab_id) as tabs
        from (
          select x.workspace_id, x.page_id, x.tab_id from nova_ring_new x
          union all
          select y.workspace_id, y.page_id, y.tab_id from nova_ring_old y
        ) t
        group by t.workspace_id, t.page_id
      loop
        n := n + 1;
        exit when n > 200;
        perform public.desk_rows_db_ring_page(r.ws, r.pg, r.tabs);
      end loop;
    elsif TG_OP = 'DELETE' then
      for r in
        select y.workspace_id as ws, y.page_id as pg, array_agg(distinct y.tab_id) as tabs
        from nova_ring_old y group by y.workspace_id, y.page_id
      loop
        n := n + 1;
        exit when n > 200;
        perform public.desk_rows_db_ring_page(r.ws, r.pg, r.tabs);
      end loop;
    end if;
  exception when others then
    null; -- звонок никогда не роняет запись
  end;
  return null;
end;
$$;

revoke all on function public.desk_rows_db_ring_trg() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Сами триггеры: на каждую таблицу три (INSERT / UPDATE / DELETE) —
--    у таблиц переходов нужен свой набор REFERENCING. Таблицы, которой в
--    этой базе нет (файл накатывают на частичную копию), пропускаются.
-- ---------------------------------------------------------------------
do $$
declare
  m record;
  fn text;
  arg text;
begin
  for m in
    select * from (values
      ('desk_rows', null),
      ('work_orders', 'orders'),
      ('order_requests', 'orderreq'),
      ('os_orders', 'osorders'),
      ('notifications', 'notif'),
      ('chat_messages', 'chat'),
      ('desk_loads', 'deskloads'),
      ('desk_load_history', 'deskloads'),
      ('os_dispatch_log', 'osdispatch'),
      ('order_ratings', 'ratings'),
      ('history_log', 'history'),
      ('schedule_docs', 'schedule'),
      ('announcement_docs', 'ann'),
      ('grok_docs', 'grok'),
      ('personal_docs', 'personal'),
      ('access_docs', 'access'),
      ('core_docs', 'core')
    ) as v(tbl, tail)
  loop
    if to_regclass('public.' || m.tbl) is null then
      continue;
    end if;
    if m.tail is null then
      fn := 'public.desk_rows_db_ring_trg()';
    else
      fn := format('public.nova_db_ring_trg(%L)', m.tail);
    end if;
    execute format('drop trigger if exists %I on public.%I', m.tbl || '_db_ring_ins', m.tbl);
    execute format('drop trigger if exists %I on public.%I', m.tbl || '_db_ring_upd', m.tbl);
    execute format('drop trigger if exists %I on public.%I', m.tbl || '_db_ring_del', m.tbl);
    execute format(
      'create trigger %I after insert on public.%I referencing new table as nova_ring_new for each statement execute function %s',
      m.tbl || '_db_ring_ins', m.tbl, fn);
    execute format(
      'create trigger %I after update on public.%I referencing old table as nova_ring_old new table as nova_ring_new for each statement execute function %s',
      m.tbl || '_db_ring_upd', m.tbl, fn);
    execute format(
      'create trigger %I after delete on public.%I referencing old table as nova_ring_old for each statement execute function %s',
      m.tbl || '_db_ring_del', m.tbl, fn);
  end loop;
end $$;
