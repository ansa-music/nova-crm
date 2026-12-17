-- Проверки 20261068_one_desk.sql: один стол роли, прошлый — в «Неактуальных».
-- Запускать ПОСЛЕ desk_rows_rls.sql на базе со всеми миграциями.
truncate tst.results;

insert into public.rows_workspaces (workspace_id, owner_id, live) values ('WD', 'DO', true);
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WD', 'workspace', '', 'WD', '{"statusOptions":[{"value":"wip","label":"В работе"},{"value":"done","label":"Готово"}]}'),
  ('WD', 'meta', '', 'imported_page', '{}'), ('WD', 'meta', '', 'imported_member', '{}'),
  ('WD', 'member', '', 'DO', '{"uid":"DO","role":"owner","status":"active","name":"Owner"}');

create function tst.live(u text) returns text language sql as $$
  select coalesce(string_agg(id, ',' order by id), '') from public.core_docs
  where workspace_id = 'WD' and kind = 'page' and not deleted and data ->> 'responsibleUserId' = u
    and coalesce(data -> 'inactive', 'false'::jsonb) <> 'true'::jsonb $$;
create function tst.arch(u text) returns text language sql as $$
  select coalesce(string_agg(id, ',' order by id), '') from public.core_docs
  where workspace_id = 'WD' and kind = 'page' and not deleted and data ->> 'responsibleUserId' = u
    and data -> 'inactive' = 'true'::jsonb $$;
create function tst.role(u text, patch text) returns void language sql as $$
  update public.core_docs set data = data || patch::jsonb where workspace_id = 'WD' and kind = 'member' and id = u $$;
create function tst.page(id text, resp text, creator text, extra text default '{}') returns void language sql as $$
  insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
    ('WD', 'page', '', id, jsonb_build_object('id', id, 'name', id, 'responsibleUserId', resp, 'createdBy', creator, 'allowedUsers', jsonb_build_array(resp), 'columns', '[]'::jsonb) || extra::jsonb) $$;

-- 1. Тимлид со своим столом, столом ОС и чужим столом, где он ответственный.
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WD', 'member', '', 'TL', '{"uid":"TL","role":"teamlead","status":"active","name":"Тимлид"}');
select tst.page('p_tl_own', 'TL', 'TL', '{"order":5}');
select tst.page('p_tl_other', 'TL', 'DO', '{"order":1}');
select tst.page('osdesk_TL', 'TL', 'TL', '{"osDesk":true}');
select tst.role('TL', '{"role":"manager"}');
select tst.expect('Тимлид → технарь: второго стола не завелось, свой стол живой',
  tst.live('TL'), 'osdesk_TL,p_tl_other,p_tl_own');
select tst.expect('ничего не ушло в архив без нужды', tst.arch('TL'), '');

-- 2. Два своих стола у будущего технаря — живым остаётся один.
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WD', 'member', '', 'V2', '{"uid":"V2","role":"viewer","status":"active","name":"Двое"}');
select tst.page('p_v2_a', 'V2', 'V2', '{"order":1}');
select tst.page('p_v2_b', 'V2', 'V2', '{"order":2}');
select tst.role('V2', '{"role":"manager"}');
select tst.expect('два своих стола → один живой (первый)', tst.live('V2'), 'p_v2_a');
select tst.expect('лишний — в «Неактуальных»', tst.arch('V2'), 'p_v2_b');
select tst.expect('отметка «кто убрал» — роль',
  (select data ->> 'inactiveBy' from public.core_docs where kind = 'page' and id = 'p_v2_b'), 'nova:role');

-- 3. Стажёр: стол завёл Owner, стажёра сделали технарём — тот же стол.
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WD', 'member', '', 'IN', '{"uid":"IN","role":"viewer","status":"active","name":"Стажёр"}');
select tst.page('p_in', 'IN', 'DO');
select tst.role('IN', '{"role":"manager"}');
select tst.expect('стажёр → технарь: его стол, второго нет', tst.live('IN'), 'p_in');

-- 4. Новый технарь без столов — один новый.
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WD', 'member', '', 'NT', '{"uid":"NT","role":"manager","status":"active","name":"Новый","techNick":"Новый"}');
select tst.expect('новый технарь — ровно один стол',
  (select count(*)::text from public.core_docs where workspace_id = 'WD' and kind = 'page' and data ->> 'responsibleUserId' = 'NT'), '1');

-- 5. Технарь → ОС → технарь.
select tst.page('osdesk_NT', 'NT', 'NT', '{"osDesk":true,"inactive":true}');
create temp table nt_desk as select (select id from public.core_docs where kind = 'page' and data ->> 'responsibleUserId' = 'NT' and coalesce(data -> 'osDesk', 'false'::jsonb) <> 'true'::jsonb) as id;
select tst.role('NT', '{"role":"os"}');
select tst.expect('стал ОС: стол технаря в архиве', tst.arch('NT'), (select id from nt_desk));
select tst.expect('стал ОС: стол ОС из архива — живой', tst.live('NT'), 'osdesk_NT');
select tst.role('NT', '{"role":"manager"}');
select tst.expect('снова технарь: прежний стол вернулся', tst.live('NT'), (select id from nt_desk));
select tst.expect('снова технарь: стол ОС в архиве', tst.arch('NT'), 'osdesk_NT');
select tst.expect('снова технарь: третьего стола нет',
  (select count(*)::text from public.core_docs where workspace_id = 'WD' and kind = 'page' and data ->> 'responsibleUserId' = 'NT'), '2');

-- 6. Технарь + ОС второй ролью — оба стола живые.
select tst.role('NT', '{"extraRoles":["os"]}');
select tst.expect('технарь + ОС: оба стола живые', tst.live('NT'), 'osdesk_NT,' || (select id from nt_desk));

-- 7. Обычная правка участника ничего не трогает.
select tst.page('p_nt_extra', 'NT', 'NT', '{"order":99}');
select tst.role('NT', '{"photoURL":"x"}');
select tst.expect('фото поменял — лишний стол не тронут (роль не менялась)', (tst.live('NT') like '%p_nt_extra%')::text, 'true');

-- 8. Owner не трогаем.
select tst.page('p_o1', 'DO', 'DO');
select tst.page('p_o2', 'DO', 'DO');
select tst.role('DO', '{"extraRoles":["manager"]}');
select tst.expect('Owner + Технарь: все его столы живые', tst.live('DO'), 'p_o1,p_o2');

-- 9. Чужие функции закрыты.
select tst.expect('anon не зовёт desk_role_tidy и desk_set_inactive',
  (has_function_privilege('anon', 'public.desk_role_tidy(text,text,jsonb,jsonb)', 'execute')
   or has_function_privilege('authenticated', 'public.desk_set_inactive(text,text,boolean)', 'execute'))::text, 'false');

-- 10. Повторный накат.
\ir ../migrations/20261068_one_desk.sql
select tst.expect('повторный накат — столы на месте', tst.live('V2'), 'p_v2_a');

select case when ok then '  OK  ' else 'FAIL  ' end || label || case when ok then '' else '  → ' || coalesce(got, 'null') end
from tst.results order by n;
select format('ПРОВЕРОК: %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where ok is not true)) from tst.results;
