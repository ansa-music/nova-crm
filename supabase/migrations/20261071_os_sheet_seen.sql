-- «Таблица ОС» / «Оригинал»: связь со скриптом без ложных тревог и правка в
-- верный столбец (23.12.2026).
--
--  1. «На связи» — это и минутный опрос скрипта (pulled_at), а стол знал только
--     передачу листов (seen_at): таблица, в которой 10 минут ничего не меняли,
--     выглядела отключённой. os_sheet_mine отдаёт и pulledAt. Сливать их нельзя:
--     опрос идёт, а листы часами не передаются — это сайт должен сказать.
--  2. os_sheet_pull отдаёт версию копии (`ver`): скрипт видит, что её переписал
--     кто-то ещё (старая версия веб-приложения с тем же ключом), и передаёт свою.
--  3. Правка помнит ШАПКУ листа, какой её видел человек (`heads`): в таблице
--     успели вставить столбец — скрипт пишет в тот же по названию, а не по
--     номеру, иначе значение ложилось в соседний и отчитывалось «готово».
--  4. pushed_at — только у передачи с листами: novaSetup начинает с пустой, и
--     сайт сразу говорил «листы удалили или переименовали».
--  5. token_at — когда выдан ключ: сразу после «Нового ключа» окно «Подключение»
--     показывало зелёное «Подключено», хотя скрипт уже отрезан.
--
-- os_sheet_config_row, os_sheet_new_token, os_sheet_pull, os_sheet_push и
-- os_sheet_edit — копии из 20261053_os_sheet.sql, os_sheet_mine — из
-- 20261070_desk_original.sql, отличия только эти.
-- Повторный накат безопасен, nova_schema_version не поднята: старый скрипт
-- лишних полей не читает, новый без них работает по номеру столбца.

alter table public.os_sheet add column if not exists token_at timestamptz;
alter table public.os_sheet_edits add column if not exists heads jsonb;

-- Шапка листа: ["Имя", "", "ОП"]. Обычно её присылает браузер — ту, что была у
-- человека на экране (копия в базе могла уже смениться); сайт старый — берём из
-- копии. Формулы и числа (итоги) меняются сами — по ним столбец не узнать,
-- вместо них пусто.
create or replace function public.os_sheet_heads(p_workspace text, p_tab text, p_hdr int, p_seen jsonb) returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with sent as (
    select case when jsonb_typeof(p_seen) = 'array' then jsonb_array_length(p_seen) between 1 and 40 else false end as ok
  ), head as (
    select p_seen as cells, null::jsonb as fx from sent where sent.ok
    union all
    select h.cells, h.fx from public.os_sheet_rows h, sent
    where not sent.ok and h.workspace_id = p_workspace and h.tab = p_tab and h.r = p_hdr - 1
  )
  select jsonb_agg(case
      when jsonb_typeof(x.e) <> 'string' or coalesce(head.fx @> to_jsonb((x.i - 1)::int), false)
        or x.e #>> '{}' ~ '^[[:space:][:digit:][:punct:]₸₽€№]*$' then ''
      else left(x.e #>> '{}', 1000) end order by x.i)
  from head, jsonb_array_elements(head.cells) with ordinality as x(e, i)
$$;
revoke all on function public.os_sheet_heads(text, text, int, jsonb) from public, anon, authenticated;

create or replace function public.os_sheet_config_row(p_workspace text) returns jsonb
language sql stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'token', s.token,
    'audience', coalesce(s.audience, 'os'),
    'pick', to_jsonb(coalesce(s.pick, '{}')),
    'sheets', to_jsonb(coalesce(s.sheets, '{}')),
    'title', s.title,
    'source', s.source,
    'script', s.meta -> 'v',
    'hook', s.hook,
    'pushedAt', (extract(epoch from s.pushed_at) * 1000)::bigint,
    'seenAt', (extract(epoch from s.seen_at) * 1000)::bigint,
    'tokenAt', (extract(epoch from s.token_at) * 1000)::bigint,
    'pulledAt', (extract(epoch from s.pulled_at) * 1000)::bigint,
    'pushCount', coalesce(s.push_count, 0),
    'pending', (select count(*) from public.os_sheet_edits e
                where e.workspace_id = w.workspace_id and e.status = 'pending'),
    'salt', w.ring_salt)
  from public.rows_workspaces w
  left join public.os_sheet s on s.workspace_id = w.workspace_id
  where w.workspace_id = p_workspace
$$;
revoke all on function public.os_sheet_config_row(text) from public, anon, authenticated;

create or replace function public.os_sheet_new_token(p_workspace text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  me text := public.os_sheet_owner_guard(p_workspace, true);
  secret text := encode(sha256(convert_to(
    gen_random_uuid()::text || gen_random_uuid()::text || clock_timestamp()::text, 'UTF8')), 'hex');
begin
  insert into public.os_sheet as s (workspace_id, token, token_at, updated_at, updated_by)
  values (p_workspace, secret, now(), now(), me)
  on conflict (workspace_id) do update set token = excluded.token, token_at = excluded.token_at, updated_at = now(), updated_by = me;
  return public.os_sheet_config_row(p_workspace);
end;
$$;
revoke all on function public.os_sheet_new_token(text) from public;
grant execute on function public.os_sheet_new_token(text) to anon, authenticated;

create or replace function public.os_sheet_pull(p_workspace text, p_token text, p_source text) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  cur public.os_sheet := public.os_sheet_script_auth(p_workspace, p_token, p_source, false);
  list jsonb;
begin
  update public.os_sheet_edits set status = 'failed', reason = 'timeout', done_at = now()
  where workspace_id = p_workspace and status = 'pending' and created_at < now() - interval '1 day';
  update public.os_sheet set pulled_at = now() where workspace_id = p_workspace;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id, 'tab', e.tab, 'r', e.r, 'c', e.c, 'k', e.k, 'v', e.v, 'add', e.add, 'h', e.heads) order by e.id), '[]')
    into list
  from (select * from public.os_sheet_edits
        where workspace_id = p_workspace and status = 'pending'
        order by id limit 100) e;
  return jsonb_build_object('ok', true, 'edits', list, 'ver', cur.ver, 'pick', to_jsonb(cur.pick));
end;
$$;
revoke all on function public.os_sheet_pull(text, text, text) from public;
grant execute on function public.os_sheet_pull(text, text, text) to anon, authenticated;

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
    where o.h is distinct from excluded.h;
  get diagnostics changed_rows = row_count;

  delete from public.os_sheet_rows o
  where o.workspace_id = p_workspace
    and not exists (select 1 from jsonb_array_elements(tabs) t
                    where t.value ->> 'name' = o.tab and o.r < jsonb_array_length(t.value -> 'rows'));
  get diagnostics dropped_rows = row_count;

  select jsonb_build_object(
           'v', case when jsonb_typeof(p_payload -> 'v') = 'number' then p_payload -> 'v' end,
           'id', case when coalesce(jsonb_typeof(p_payload -> 'id'), '') = 'string' then left(p_payload ->> 'id', 100) end,
           'tabs', coalesce(jsonb_agg((t.value - 'rows' - 's' - 'fx')
                                      || jsonb_build_object('n', jsonb_array_length(t.value -> 'rows'))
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

  -- Журнал правок не копится вечно.
  delete from public.os_sheet_edits
  where workspace_id = p_workspace and status <> 'pending' and done_at < now() - interval '30 days';

  select count(*) into pending from public.os_sheet_edits where workspace_id = p_workspace and status = 'pending';
  return jsonb_build_object('ok', true, 'changed', changed, 'acked', acked, 'pending', pending,
                            'ver', case when changed then next_ver else cur.ver end, 'pick', to_jsonb(cur.pick));
end;
$$;
revoke all on function public.os_sheet_push(text, text, text, jsonb, jsonb, boolean) from public;
grant execute on function public.os_sheet_push(text, text, text, jsonb, jsonb, boolean) to anon, authenticated;

create or replace function public.os_sheet_edit(p_workspace text, p_edits jsonb) returns jsonb
language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare
  s public.os_sheet;
  me text := public.rows_uid();
  e jsonb;
  tab_meta jsonb;
  tab_name text;
  hdr int;
  n int;
  ncols int;
  v_r int;
  v_c int;
  cell_fx jsonb;
  pair jsonb;
  new_id bigint;
  ids jsonb := '[]';
  queued bigint;
  same_cols boolean;
  seen boolean;
begin
  select * into s from public.os_sheet where workspace_id = p_workspace for update;
  if public.os_sheet_access(p_workspace, coalesce(s.audience, 'os')) <> 'edit' then
    raise exception 'cannot edit' using errcode = '42501';
  end if;
  if p_workspace not in (select public.rows_writable_workspaces()) then
    raise exception 'workspace is read-only' using errcode = '42501';
  end if;
  if s.workspace_id is null or s.token is null or s.meta is null then
    raise exception 'not connected' using errcode = '55000';
  end if;
  if p_edits is null or jsonb_typeof(p_edits) <> 'array' or jsonb_array_length(p_edits) not between 1 and 200 then
    raise exception 'bad edits' using errcode = '22023';
  end if;
  select count(*) into queued from public.os_sheet_edits where workspace_id = p_workspace and status = 'pending';
  if queued + jsonb_array_length(p_edits) > 1000 then
    raise exception 'queue full' using errcode = '22023';
  end if;

  for e in select value from jsonb_array_elements(p_edits) loop
    if jsonb_typeof(e) <> 'object' or coalesce(jsonb_typeof(e -> 'tab'), '') <> 'string' then
      raise exception 'bad edit' using errcode = '22023';
    end if;
    tab_name := e ->> 'tab';
    select x into tab_meta from jsonb_array_elements(s.meta -> 'tabs') x where x ->> 'name' = tab_name limit 1;
    if tab_meta is null then
      raise exception 'no such tab' using errcode = '22023';
    end if;
    hdr := greatest(coalesce((tab_meta ->> 'hdr')::int, 1), 0);
    n := coalesce((tab_meta ->> 'n')::int, 0);
    ncols := coalesce(jsonb_array_length(tab_meta -> 'cols'), 0);
    -- Номера — с экрана человека, а копия могла уже сдвинуться: по ней сверяем, только пока шапка та же.
    -- Правку ячейки с шапкой целиком сверяет скрипт (место, формулу): его отказ — «moved» или «formula».
    same_cols := public.os_sheet_heads(p_workspace, tab_name, hdr, e -> 'h')
      is not distinct from public.os_sheet_heads(p_workspace, tab_name, hdr, null);
    seen := case when jsonb_typeof(e -> 'h') = 'array' then jsonb_array_length(e -> 'h') between 1 and 40 else false end;

    if e ? 'add' then
      if coalesce(jsonb_typeof(e -> 'add'), '') <> 'array' or jsonb_array_length(e -> 'add') not between 1 and 40 then
        raise exception 'bad edit' using errcode = '22023';
      end if;
      for pair in select value from jsonb_array_elements(e -> 'add') loop
        if jsonb_typeof(pair) <> 'array' or jsonb_array_length(pair) <> 2
           or jsonb_typeof(pair -> 0) <> 'number' or jsonb_typeof(pair -> 1) <> 'string'
           or (pair ->> 0)::int not between 0 and (case when same_cols then ncols - 1 else 39 end)
           or length(pair ->> 1) > 2000 then
          raise exception 'bad edit' using errcode = '22023';
        end if;
        if same_cols and coalesce((tab_meta -> 'cols' -> ((pair ->> 0)::int) ->> 'f')::int, 0) = 1 then
          raise exception 'formula cell' using errcode = '22023';
        end if;
      end loop;
      insert into public.os_sheet_edits (workspace_id, tab, add, heads, by_uid)
      values (p_workspace, tab_name, e -> 'add',
              public.os_sheet_heads(p_workspace, tab_name, hdr, e -> 'h'), me)
      returning id into new_id;
    else
      if jsonb_typeof(e -> 'r') <> 'number' or jsonb_typeof(e -> 'c') <> 'number'
         or coalesce(jsonb_typeof(e -> 'v'), '') <> 'string' or length(e ->> 'v') > 2000
         or coalesce(jsonb_typeof(e -> 'k'), 'array') <> 'array' or jsonb_array_length(coalesce(e -> 'k', '[]')) > 6 then
        raise exception 'bad edit' using errcode = '22023';
      end if;
      v_r := (e ->> 'r')::int;
      v_c := (e ->> 'c')::int;
      if v_r < hdr or v_r >= (case when seen then 3000 else n end)
         or v_c < 0 or v_c >= (case when same_cols then ncols else 40 end) then
        raise exception 'bad cell' using errcode = '22023';
      end if;
      cell_fx := null;
      select o.fx into cell_fx from public.os_sheet_rows o
      where o.workspace_id = p_workspace and o.tab = tab_name and o.r = v_r;
      if not seen and jsonb_typeof(cell_fx) = 'array' and cell_fx @> to_jsonb(v_c) then
        raise exception 'formula cell' using errcode = '22023';
      end if;
      insert into public.os_sheet_edits (workspace_id, tab, r, c, k, v, o, heads, by_uid)
      values (p_workspace, tab_name, v_r, v_c, coalesce(e -> 'k', '[]'), e ->> 'v', left(e ->> 'o', 2000),
              public.os_sheet_heads(p_workspace, tab_name, hdr, e -> 'h'), me)
      returning id into new_id;
    end if;
    ids := ids || to_jsonb(new_id);
  end loop;
  return jsonb_build_object('ids', ids, 'hook', s.hook);
end;
$$;
revoke all on function public.os_sheet_edit(text, jsonb) from public;
grant execute on function public.os_sheet_edit(text, jsonb) to anon, authenticated;

create or replace function public.os_sheet_mine(p_workspace text, p_page text, p_stamp text default null, p_rows boolean default true)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  d record;
  s public.os_sheet;
  my_names text[];
  my_keys text[];
  known text[];
  no_money boolean;
  is_on boolean;
  stamp text;
  base jsonb;
  t jsonb;
  tab_name text;
  pc record;
  vis int[];
  hit text[];
  own jsonb;
  head jsonb;
  tabs jsonb := '[]';
begin
  select * into d from public.os_sheet_desk(p_workspace, p_page);
  if not d.allowed then
    return jsonb_build_object('allowed', false);
  end if;
  select * into s from public.os_sheet where workspace_id = p_workspace;
  is_on := coalesce(s.desks_on, true);
  if not is_on and not coalesce(public.rows_is_owner(p_workspace), false) then
    return jsonb_build_object('allowed', true, 'off', true);
  end if;
  base := jsonb_build_object('allowed', true, 'off', not is_on, 'lead', d.lead, 'kind', d.kind, 'person', d.person,
    'connected', s.workspace_id is not null and s.token is not null);
  if s.workspace_id is null or s.token is null then
    return base;
  end if;
  select coalesce(c.data -> 'hideAmounts' = 'true'::jsonb, false) into no_money
  from public.core_docs c
  where c.workspace_id = p_workspace and c.kind = 'workspace' and c.parent_id = '' and c.id = p_workspace;
  if coalesce(no_money, false) and not d.lead then
    return base || jsonb_build_object('amountsHidden', true);
  end if;
  select coalesce(array_agg(o.name order by o.name) filter (where o.uid = d.person), '{}'),
         coalesce(array_agg(o.key order by o.key) filter (where o.uid = d.person), '{}'),
         -- Имена с разделителем внутри: по ним ячейку не делим.
         coalesce(array_agg(o.key order by o.key) filter (where o.key ~ '[,;/+\n]'), '{}')
    into my_names, my_keys, known
  from public.os_sheet_owners(p_workspace, d.kind) o;
  base := base || jsonb_build_object(
    'names', to_jsonb(my_names),
    'title', s.title,
    'source', case when d.lead then s.source end,
    'pushedAt', (extract(epoch from s.pushed_at) * 1000)::bigint,
    'seenAt', (extract(epoch from s.seen_at) * 1000)::bigint,
    'pulledAt', (extract(epoch from s.pulled_at) * 1000)::bigint);
  if not coalesce(p_rows, true) then
    return base;
  end if;
  stamp := md5(concat_ws('|', s.ver, s.meta_ver, d.kind, d.person, my_keys::text, known::text));
  base := base || jsonb_build_object('stamp', stamp);
  if p_stamp is not null and p_stamp = stamp then
    return base || jsonb_build_object('same', true);
  end if;

  for t in select x.value from jsonb_array_elements(coalesce(s.meta -> 'tabs', '[]')) with ordinality as x(value, i) order by x.i loop
    tab_name := t ->> 'name';
    pc := null;
    select * into pc from public.os_sheet_person_col(p_workspace, tab_name, d.kind);
    if pc.col is null then
      tabs := tabs || jsonb_build_object('name', tab_name, 'noColumn', true);
      continue;
    end if;
    -- Видимые столбцы листа: скрытые в таблице, комментарий и почту не отдаём.
    -- Название бывает и строкой выше шапки, и второй её строкой.
    select coalesce(array_agg(g.i order by g.i), '{}') into vis
    from generate_series(0, jsonb_array_length(coalesce(t -> 'cols', '[]')) - 1) g(i)
    where not coalesce(t -> 'hc' @> to_jsonb(g.i), false)
      and not exists (select 1 from public.os_sheet_rows h
        where h.workspace_id = p_workspace and h.tab = tab_name
          and (h.r <= pc.head or (h.r = pc.head + 1 and public.os_sheet_titles(h.cells) >= 2))
          and public.os_sheet_private_col(h.cells ->> g.i));
    select jsonb_build_array(
        (select coalesce(jsonb_agg(coalesce(o.cells -> v.c, '""') order by v.n), '[]') from unnest(vis) with ordinality v(c, n)),
        (select coalesce(jsonb_agg(coalesce(o.styles -> v.c, '""') order by v.n), '[]') from unnest(vis) with ordinality v(c, n)))
      into head
    from public.os_sheet_rows o
    where o.workspace_id = p_workspace and o.tab = tab_name and o.r = pc.head;
    -- Разных значений в столбце — десятки, строк — тысячи: сверяем значения, а
    -- не каждую строку (materialized — иначе проверка уедет под distinct).
    with seen as materialized (
      select distinct o.cells ->> pc.col as v from public.os_sheet_rows o
      where o.workspace_id = p_workspace and o.tab = tab_name and o.r > pc.head
    )
    select array_agg(seen.v) into hit from seen where public.os_sheet_cell_keys(seen.v, known) && my_keys;
    own := '[]';
    if hit is not null then
      select coalesce(jsonb_agg(jsonb_build_array(o.r,
          (select coalesce(jsonb_agg(coalesce(o.cells -> v.c, '""') order by v.n), '[]') from unnest(vis) with ordinality v(c, n)),
          (select coalesce(jsonb_agg(coalesce(o.styles -> v.c, '""') order by v.n), '[]') from unnest(vis) with ordinality v(c, n))) order by o.r), '[]')
        into own
      from public.os_sheet_rows o
      where o.workspace_id = p_workspace and o.tab = tab_name and o.r > pc.head
        and o.cells ->> pc.col = any (hit);
    end if;
    tabs := tabs || jsonb_build_object(
      'name', tab_name,
      'gid', case when d.lead then t -> 'gid' end,
      'w', (select coalesce(jsonb_agg(t -> 'w' -> v.c order by v.n), '[]') from unnest(vis) with ordinality v(c, n)),
      -- Только вид столбца: варианты выпадающих списков — имена всей команды.
      'k', (select coalesce(jsonb_agg(t -> 'cols' -> v.c ->> 'k' order by v.n), '[]') from unnest(vis) with ordinality v(c, n)),
      'st', coalesce(t -> 'st', '{}'),
      'head', head,
      'rows', own);
  end loop;
  return base || jsonb_build_object('tabs', tabs);
end;
$$;
revoke all on function public.os_sheet_mine(text, text, text, boolean) from public;
grant execute on function public.os_sheet_mine(text, text, text, boolean) to anon, authenticated;
