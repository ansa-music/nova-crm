-- =====================================================================
-- Nova CRM — правка в Google-таблице видна на сайте сразу (28.12.2026).
-- Описание — в CLAUDE.md («Правка таблицы за секунды»).
--
--  * os_sheet_patch — скрипт таблицы шлёт только изменённые строки, пока
--    полная передача (все листы с цветами) ждёт своей очереди. Соседние
--    строки приходят для сверки: не сошлись — строки сдвинулись, и база
--    просит передать листы целиком (`full`), ничего не записав.
--  * os_sheet_push — полная копия 20261071_os_sheet_seen.sql, дальше править
--    здесь. Новое: листы, прочитанные ДО такой правки (`base`), не затирают её
--    старым значением; сколько строк оставлено — `skipped`, скрипт передаст ещё раз.
--  * Обе звонят открытым экранам сами. Номер звонка (`rid`) общий со звонком
--    скрипта: экран перечитает один раз.
--
-- Повторный накат безопасен.
-- =====================================================================

create or replace function public.os_sheet_push(
  p_workspace text, p_token text, p_source text, p_payload jsonb,
  p_done jsonb default '[]', p_claim boolean default false
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  cur public.os_sheet := public.os_sheet_script_auth(p_workspace, p_token, p_source, p_claim);
  tabs jsonb;
  tb jsonb;
  names text[] := '{}';
  sheet_names text[] := '{}';
  label text;
  next_meta jsonb;
  next_hash text;
  next_ver bigint := cur.ver + 1;
  changed_rows bigint := 0;
  dropped_rows bigint := 0;
  acked bigint := 0;
  pending bigint;
  changed boolean;
  -- Какую версию копии скрипт знал ДО чтения листов: строки, которые за это время прислала os_sheet_patch, новее его листов.
  v_base bigint := case when jsonb_typeof(p_payload -> 'base') = 'number' and p_payload ->> 'base' ~ '^[0-9]{1,15}$' then (p_payload ->> 'base')::bigint end;
  v_late boolean := false;
  v_skipped bigint := 0;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'bad payload' using errcode = '22023';
  end if;
  if octet_length(p_payload::text) > 4000000 then
    raise exception 'payload too large' using errcode = '22023';
  end if;
  tabs := p_payload -> 'tabs';
  if coalesce(jsonb_typeof(tabs), '') <> 'array' or jsonb_array_length(tabs) > 4 then
    raise exception 'bad tabs' using errcode = '22023';
  end if;
  for tb in select value from jsonb_array_elements(tabs) loop
    if coalesce(jsonb_typeof(tb), '') <> 'object'
       or coalesce(jsonb_typeof(tb -> 'name'), '') <> 'string'
       or length(tb ->> 'name') not between 1 and 100
       or (tb ->> 'name') = any (names)
       or coalesce(jsonb_typeof(tb -> 'rows'), '') <> 'array'
       or jsonb_array_length(tb -> 'rows') > 3000
       or coalesce(jsonb_typeof(tb -> 's'), 'array') <> 'array'
       or coalesce(jsonb_typeof(tb -> 'fx'), 'array') <> 'array'
       or exists (select 1 from jsonb_array_elements(tb -> 'rows') x
                  where jsonb_typeof(x) <> 'array' or jsonb_array_length(x) > 40) then
      raise exception 'bad tab' using errcode = '22023';
    end if;
    names := names || (tb ->> 'name');
  end loop;
  if coalesce(jsonb_typeof(p_done), 'array') <> 'array' or jsonb_array_length(coalesce(p_done, '[]')) > 200 then
    raise exception 'bad done' using errcode = '22023';
  end if;
  if coalesce(jsonb_typeof(p_payload -> 'sheets'), '') = 'array' then
    select coalesce(array_agg(left(x.e #>> '{}', 100) order by x.i), '{}') into sheet_names
    from jsonb_array_elements(p_payload -> 'sheets') with ordinality as x(e, i)
    where jsonb_typeof(x.e) = 'string' and x.i <= 60;
  end if;
  label := case when coalesce(jsonb_typeof(p_payload -> 'title'), '') = 'string'
                then left(p_payload ->> 'title', 200) end;

  -- Отчёт по правкам: только по своим ещё не решённым.
  update public.os_sheet_edits e
    set status = case when (d.value ->> 'ok')::boolean then 'done' else 'failed' end,
        reason = left(d.value ->> 'reason', 200),
        row_at = case when jsonb_typeof(d.value -> 'row') = 'number' then (d.value ->> 'row')::int end,
        done_at = now()
  from jsonb_array_elements(coalesce(p_done, '[]')) d
  where e.workspace_id = p_workspace and e.status = 'pending'
    -- Сравнение текстом: приведение кривого id к числу уронило бы всю передачу.
    and jsonb_typeof(d.value -> 'id') = 'number' and e.id::text = d.value ->> 'id'
    and jsonb_typeof(d.value -> 'ok') = 'boolean';
  get diagnostics acked = row_count;

  v_late := v_base is not null and exists (select 1 from public.os_sheet_rows o where o.workspace_id = p_workspace and o.ver > v_base);
  if v_late then
    select count(*) into v_skipped
    from public.os_sheet_rows o
    join (select t.value ->> 'name' as tab, t.value -> 'rows' as rows from jsonb_array_elements(tabs) t) i on i.tab = o.tab
    where o.workspace_id = p_workspace and o.ver > v_base and o.cells is distinct from i.rows -> o.r;
  end if;

  -- Строки: новая версия только у изменившихся.
  with incoming as (
    select t.value ->> 'name' as tab,
           (x.i - 1)::int as r,
           x.e as cells,
           coalesce(t.value -> 's' -> ((x.i - 1)::int), '[]') as styles,
           coalesce(t.value -> 'fx' -> ((x.i - 1)::int), 'null') as fx
    from jsonb_array_elements(tabs) t,
         jsonb_array_elements(t.value -> 'rows') with ordinality as x(e, i)
  )
  insert into public.os_sheet_rows as o (workspace_id, tab, r, cells, styles, fx, h, ver)
  select p_workspace, i.tab, i.r, i.cells, i.styles, i.fx,
         md5(i.cells::text || '|' || i.styles::text || '|' || i.fx::text), next_ver
  from incoming i
  on conflict (workspace_id, tab, r) do update
    set cells = excluded.cells, styles = excluded.styles, fx = excluded.fx, h = excluded.h, ver = excluded.ver
    where o.h is distinct from excluded.h and (not v_late or o.ver <= v_base or o.cells = excluded.cells);
  get diagnostics changed_rows = row_count;

  delete from public.os_sheet_rows o
  where o.workspace_id = p_workspace
    and not exists (select 1 from jsonb_array_elements(tabs) t
                    where t.value ->> 'name' = o.tab and (o.r < jsonb_array_length(t.value -> 'rows') or v_late and o.ver > v_base));
  get diagnostics dropped_rows = row_count;

  select jsonb_build_object(
           'v', case when jsonb_typeof(p_payload -> 'v') = 'number' then p_payload -> 'v' end,
           'id', case when coalesce(jsonb_typeof(p_payload -> 'id'), '') = 'string' then left(p_payload ->> 'id', 100) end,
           'tabs', coalesce(jsonb_agg((t.value - 'rows' - 's' - 'fx')
                                      || jsonb_build_object('n', greatest(jsonb_array_length(t.value -> 'rows'),
                                        case when v_skipped > 0 then (select max(o.r) + 1 from public.os_sheet_rows o
                                          where o.workspace_id = p_workspace and o.tab = t.value ->> 'name') end))
                                      order by t.i), '[]'))
    into next_meta
  from jsonb_array_elements(tabs) with ordinality as t(value, i);
  next_hash := md5(next_meta::text);

  changed := changed_rows > 0 or dropped_rows > 0 or next_hash is distinct from cur.meta_hash;
  if changed then
    update public.os_sheet
      set ver = next_ver,
          meta_ver = case when next_hash is distinct from cur.meta_hash then next_ver else meta_ver end,
          meta = next_meta, meta_hash = next_hash, title = label, sheets = sheet_names,
          -- Пустая передача (novaSetup сначала узнаёт выбор листов) — ещё не листы.
          pushed_at = case when jsonb_array_length(tabs) > 0 then now() else pushed_at end,
          seen_at = now(), push_count = push_count + 1
    where workspace_id = p_workspace;
  else
    update public.os_sheet set seen_at = now(), title = label, sheets = sheet_names where workspace_id = p_workspace;
  end if;

  -- Старый скрипт номера звонка не присылает и звонит сам.
  if (changed or acked > 0) and coalesce(p_payload ->> 'rid', '') ~ '^[A-Za-z0-9._-]{1,60}$' then
    perform public.nova_db_ring_send(p_workspace, 'nova', 'ossheet', jsonb_build_object('from', 'sheet', 'rid', p_payload ->> 'rid'));
  end if;

  -- Журнал правок не копится вечно.
  delete from public.os_sheet_edits
  where workspace_id = p_workspace and status <> 'pending' and done_at < now() - interval '30 days';

  select count(*) into pending from public.os_sheet_edits where workspace_id = p_workspace and status = 'pending';
  return jsonb_build_object('ok', true, 'changed', changed, 'acked', acked, 'pending', pending,
                            'ver', case when changed then next_ver else cur.ver end, 'pick', to_jsonb(cur.pick), 'skipped', v_skipped);
end;
$$;
revoke all on function public.os_sheet_push(text, text, text, jsonb, jsonb, boolean) from public;
grant execute on function public.os_sheet_push(text, text, text, jsonb, jsonb, boolean) to anon, authenticated;

create or replace function public.os_sheet_patch(
  p_workspace text, p_token text, p_source text, p_tab text, p_rows jsonb, p_near jsonb default '[]', p_rid text default null
) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  cur public.os_sheet := public.os_sheet_script_auth(p_workspace, p_token, p_source, false);
  x jsonb;
  sheet jsonb;
  sheet_i int;
  sheet_n int;
  last_r int;
  next_ver bigint := cur.ver + 1;
  next_meta jsonb := cur.meta;
  next_hash text;
  changed_rows bigint;
begin
  p_near := coalesce(p_near, '[]');
  if coalesce(jsonb_typeof(p_rows), '') <> 'array' or jsonb_typeof(p_near) <> 'array' or octet_length(p_rows::text) > 1000000
     or jsonb_array_length(p_rows) not between 1 and 100 or jsonb_array_length(p_near) > 4 then
    raise exception 'bad rows' using errcode = '22023';
  end if;
  for x in select value from jsonb_array_elements(p_rows || p_near) loop
    if jsonb_typeof(x) <> 'object' or coalesce(x ->> 'r', '') !~ '^[0-9]{1,4}$' or coalesce(jsonb_typeof(x -> 'c'), '') <> 'array'
       or jsonb_array_length(x -> 'c') > 40 or exists (select 1 from jsonb_array_elements(x -> 'c') c where jsonb_typeof(c) <> 'string') then
      raise exception 'bad row' using errcode = '22023';
    end if;
  end loop;

  select t.v, (t.i - 1)::int into sheet, sheet_i
  from jsonb_array_elements(coalesce(cur.meta -> 'tabs', '[]')) with ordinality t(v, i)
  where t.v ->> 'name' = p_tab limit 1;
  if sheet is null then
    return jsonb_build_object('ok', true, 'full', true);
  end if;
  sheet_n := coalesce((sheet ->> 'n')::int, 0);
  select max((e ->> 'r')::int) into last_r from jsonb_array_elements(p_rows) e;
  if last_r >= 3000
     -- Шапка и новый столбец меняют описание листа — это только целиком.
     or exists (select 1 from jsonb_array_elements(p_rows) e
                where (e ->> 'r')::int < coalesce((sheet ->> 'hdr')::int, 1)
                   or jsonb_array_length(e -> 'c') <> jsonb_array_length(coalesce(sheet -> 'cols', '[]')))
     -- Между последней строкой копии и новой — дыра.
     or exists (select 1 from generate_series(sheet_n, last_r) g
                where not exists (select 1 from jsonb_array_elements(p_rows) e where (e ->> 'r')::int = g))
     -- Соседи не те (по первым столбцам: имя, дата, номер) — строки вставили, удалили или пересортировали.
     or exists (select 1 from jsonb_array_elements(p_near) e
                cross join generate_series(0, 3) c
                left join public.os_sheet_rows o on o.workspace_id = p_workspace and o.tab = p_tab and o.r = (e ->> 'r')::int
                where coalesce(o.cells ->> c, '') <> coalesce(e -> 'c' ->> c, '')) then
    return jsonb_build_object('ok', true, 'full', true);
  end if;

  -- Цвета и формулы строки — прежние, их догонит полная передача.
  insert into public.os_sheet_rows as o (workspace_id, tab, r, cells, styles, fx, h, ver)
  select p_workspace, p_tab, i.r, i.cells, i.styles, i.fx, md5(i.cells::text || '|' || i.styles::text || '|' || i.fx::text), next_ver
  from (
    select distinct on (e.r) e.r, e.cells, coalesce(p.styles, '[]') as styles, coalesce(p.fx, 'null') as fx
    from (select (v ->> 'r')::int as r, v -> 'c' as cells, n from jsonb_array_elements(p_rows) with ordinality q(v, n)) e
    left join public.os_sheet_rows p on p.workspace_id = p_workspace and p.tab = p_tab and p.r = e.r
    order by e.r, e.n desc
  ) i
  on conflict (workspace_id, tab, r) do update
    set cells = excluded.cells, h = excluded.h, ver = excluded.ver
    where o.cells is distinct from excluded.cells;
  get diagnostics changed_rows = row_count;
  if changed_rows = 0 then
    return jsonb_build_object('ok', true, 'changed', false, 'ver', cur.ver, 'n', sheet_n);
  end if;

  if last_r >= sheet_n then
    sheet_n := last_r + 1;
    next_meta := jsonb_set(next_meta, array['tabs', sheet_i::text, 'n'], to_jsonb(sheet_n));
  end if;
  next_hash := md5(next_meta::text);
  -- seen_at не трогаем: по нему видно, что полная передача жива.
  update public.os_sheet
    set ver = next_ver, meta_ver = case when next_hash is distinct from cur.meta_hash then next_ver else meta_ver end,
        meta = next_meta, meta_hash = next_hash, pushed_at = now()
  where workspace_id = p_workspace;
  perform public.nova_db_ring_send(p_workspace, 'nova', 'ossheet', jsonb_build_object('from', 'sheet')
    || case when p_rid ~ '^[A-Za-z0-9._-]{1,60}$' then jsonb_build_object('rid', p_rid) else '{}'::jsonb end);
  return jsonb_build_object('ok', true, 'changed', true, 'ver', next_ver, 'n', sheet_n);
end;
$$;
revoke all on function public.os_sheet_patch(text, text, text, text, jsonb, jsonb, text) from public;
grant execute on function public.os_sheet_patch(text, text, text, text, jsonb, jsonb, text) to anon, authenticated;
