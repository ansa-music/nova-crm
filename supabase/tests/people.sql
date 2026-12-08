-- =====================================================================
-- Проверки 20261060_people.sql: «один человек — один ник».
-- Запускать СРАЗУ ПОСЛЕ desk_rows_rls.sql (хелперы tst.*, workspace W:
-- O — создатель, TL — Тимлид, TLT — Тимлид + Технарь, T1..T3 — технари,
-- OS1/OS2 — ОС, AD — Admin, V — Viewer; X — посторонний). Документы
-- участников в core_docs набор заводит сам.
--
-- Что проверяем: перенос (отчёт ничего не пишет, перенос, повтор без
-- дублей, псевдонимы, « 2», ник без держателя, участник без ника); права
-- по ролям; уникальность без учёта регистра и подсказку; переименование
-- (подписи в списках и у участника, значения прежние); роли ↔ role /
-- extraRoles; архив; приглашение (peek, bind, повтор, просрочка, чужой
-- токен, аккаунт уже человек); заявку new / existing; звонок; повторный
-- накат. Итог — «ПРОВЕРОК: N, ПРОВАЛЕНО: 0».
-- =====================================================================
\set ON_ERROR_STOP 1
set client_min_messages = warning;
truncate tst.results;

-- Токен с почтой (приглашения и заявки смотрят на неё).
create or replace function tst.claims(uid text) returns text language sql immutable as $$
  select case
    when uid = '__anon_key__' then '{"iss":"supabase","role":"anon"}'
    else json_build_object(
      'iss', 'https://securetoken.google.com/nurba-6e70d', 'aud', 'nurba-6e70d',
      'sub', uid, 'role', 'anon', 'email', lower(uid) || '@x.io', 'name', 'Настоящее ' || uid)::text
  end
$$;

create or replace function tst.val(uid text, sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', tst.claims(uid), true);
  execute 'set local role anon';
  execute sql into v;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
exception when others then
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return 'error:' || sqlstate;
end;
$$;

-- Код и подсказка отказа: 'NV420|opt_t1'.
create or replace function tst.err(uid text, sql text) returns text language plpgsql as $$
declare v text; st text; h text;
begin
  perform set_config('request.jwt.claims', tst.claims(uid), true);
  execute 'set local role anon';
  execute sql into v;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return 'ok:' || coalesce(v, 'null');
exception when others then
  get stacked diagnostics st = returned_sqlstate, h = pg_exception_hint;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return st || '|' || coalesce(h, '');
end;
$$;

create or replace function tst.mem(p_uid text) returns jsonb language sql stable as $$
  select data from public.core_docs where workspace_id = 'W' and kind = 'member' and id = p_uid and not deleted
$$;
create or replace function tst.opt(p_list text, p_value text) returns jsonb language sql stable as $$
  select o from public.core_docs c, jsonb_array_elements(c.data -> p_list) o
  where c.workspace_id = 'W' and c.kind = 'workspace' and c.id = 'W' and o ->> 'value' = p_value limit 1
$$;
create or replace function tst.per(p_id text) returns public.people language sql stable as $$
  select * from public.people where workspace_id = 'W' and id = p_id
$$;
create or replace function tst.pid(p_nick text) returns text language sql stable as $$
  select id from public.people where workspace_id = 'W' and nick_lower = lower(p_nick)
$$;
create or replace function tst.wsdocs() returns text language sql stable as $$
  select md5(coalesce(string_agg(kind || id || data::text || deleted::text, '|' order by kind, id), ''))
  from public.core_docs where workspace_id = 'W' and kind in ('member', 'workspace', 'join', 'invite')
$$;
create or replace function tst.mdoc(p_uid text, p_role text, extra jsonb default '{}') returns jsonb language sql immutable as $$
  select jsonb_build_object('uid', p_uid, 'email', lower(p_uid) || '@x.io', 'name', 'Имя ' || p_uid, 'role', p_role,
    'status', 'active', 'joinedAt', 1000) || extra
$$;

-- ---------------------------------------------------------------------
-- Данные: участники и списки ников «как до этапа E».
-- ---------------------------------------------------------------------
-- Копия прав W до набора: документы участников ниже её правят (триггер).
drop table if exists tst.people_rm;
create table tst.people_rm as select * from public.rows_members where workspace_id = 'W';
delete from public.people where workspace_id = 'W';
delete from public.people_invites where workspace_id = 'W';
delete from public.core_docs where workspace_id = 'W' and kind in ('member', 'workspace', 'join', 'invite');
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('W', 'member', '', 'O', tst.mdoc('O', 'owner')),
  ('W', 'member', '', 'TL', tst.mdoc('TL', 'teamlead')),
  ('W', 'member', '', 'TLT', tst.mdoc('TLT', 'teamlead', '{"extraRoles":["manager"]}')),
  ('W', 'member', '', 'T1', tst.mdoc('T1', 'manager', '{"techNick":"Тимур","techNickValue":"opt_t1"}')),
  ('W', 'member', '', 'T2', tst.mdoc('T2', 'manager')),
  ('W', 'member', '', 'T3', tst.mdoc('T3', 'manager', '{"techNick":"айдана","techNickValue":"opt_t3"}')),
  ('W', 'member', '', 'OS1', tst.mdoc('OS1', 'os', '{"osNick":"Оля","osNickValue":"opt_os1","techNick":"Оля","techNickValue":"opt_os1t"}')),
  ('W', 'member', '', 'OS2', tst.mdoc('OS2', 'os', '{"osNick":"Айдана","osNickValue":"opt_os2"}')),
  ('W', 'member', '', 'AD', tst.mdoc('AD', 'admin')),
  ('W', 'member', '', 'V', tst.mdoc('V', 'viewer', '{"nickname":"Вова"}')),
  ('W', 'workspace', '', 'W', '{
     "responsibleOptions":[{"value":"opt_os1","label":"Оля","color":"1 1% 1%"},{"value":"opt_os2","label":"Айдана","color":"1 1% 1%"},
                           {"value":"opt_free","label":"Свободный","color":"1 1% 1%"},{"value":"opt_old","label":"Старый","color":"1 1% 1%","inactive":true}],
     "techNickOptions":[{"value":"opt_t1","label":"Тимур","color":"1 1% 1%"},{"value":"opt_os1t","label":"Оля","color":"1 1% 1%"},{"value":"opt_t3","label":"айдана","color":"1 1% 1%"}],
     "otherNickOptions":[]}'::jsonb);

-- =====================================================================
-- А. Перенос.
-- =====================================================================
select set_config('tst.before', tst.wsdocs(), false);
select tst.expect('отчёт: Тимлиду — нет', tst.val('TL', $q$select people_migration_report('W')::text$q$), 'error:42501');
select tst.expect('отчёт: технарю — нет', tst.val('T1', $q$select people_migration_report('W')::text$q$), 'error:42501');
select tst.expect('отчёт: анонимному ключу — нет', tst.val('__anon_key__', $q$select people_migration_report('W')::text$q$), 'error:42501');
select set_config('tst.rep', tst.val('O', $q$select people_migration_report('W')::text$q$), false);
select tst.expect('отчёт: Owner получает план на 12 человек', (current_setting('tst.rep')::jsonb -> 'people' ->> 0 is not null
  and jsonb_array_length(current_setting('tst.rep')::jsonb -> 'people') = 12)::text, 'true');
select tst.expect('отчёт ничего не пишет: людей нет', (select count(*)::text from public.people where workspace_id = 'W'), '0');
select tst.expect('отчёт ничего не пишет: участники и списки прежние', tst.wsdocs(), current_setting('tst.before'));
select tst.expect('отчёт: « 2» второму «айдана»',
  (select r ->> 'to' from jsonb_array_elements(current_setting('tst.rep')::jsonb -> 'renamed') r where r ->> 'personId' = 'opt_t3'), 'айдана 2');
select tst.expect('отчёт: псевдоним opt_os1t у opt_os1',
  (select r ->> 'personId' from jsonb_array_elements(current_setting('tst.rep')::jsonb -> 'aliases') r where r ->> 'value' = 'opt_os1t'), 'opt_os1');
select tst.expect('отчёт: два ника без держателя',
  (select string_agg((r ->> 'id') || ':' || (r ->> 'archived'), ',' order by r ->> 'id') from jsonb_array_elements(current_setting('tst.rep')::jsonb -> 'orphans') r),
  'opt_free:false,opt_old:true');
select tst.expect('отчёт: участники без ника помечены needs_rename', (select count(*)::text from jsonb_array_elements(current_setting('tst.rep')::jsonb -> 'conflicts') r
  where r ->> 'kind' = 'needs_rename'), '6');
select tst.expect('отчёт: в плане нет настоящих имён и почт',
  (select count(*)::text from jsonb_array_elements(current_setting('tst.rep')::jsonb -> 'people') r where r ->> 'nick' like 'Имя %' or r ->> 'nick' like '%@%' or r ->> 'nick' = 'Вова'), '0');
select tst.expect('отчёт из SQL Editor (без токена) — можно',
  (jsonb_array_length(public.people_migration_report('W') -> 'people'))::text, '12');

select tst.expect('перенос: Тимлиду — нет', tst.val('TL', $q$select people_migrate('W')::text$q$), 'error:42501');
select tst.expect('перенос: Owner — 12 человек', tst.val('O', $q$select people_migrate('W') ->> 'inserted'$q$), '12');
select tst.expect('перенос не трогает участников и списки', tst.wsdocs(), current_setting('tst.before'));
select tst.expect('повторный перенос — без дублей', tst.val('O', $q$select people_migrate('W') ->> 'inserted'$q$), '0');
select tst.expect('…людей по-прежнему 12', (select count(*)::text from public.people where workspace_id = 'W'), '12');
select tst.expect('повторный отчёт — план пуст, 12 уже есть',
  tst.val('O', $q$select (jsonb_array_length(people_migration_report('W') -> 'people'))::text || '/' || (people_migration_report('W') ->> 'existing')$q$), '0/12');
select tst.expect('ник ОС + ник технаря одного человека → один человек с псевдонимом',
  (select nick || '|' || uid || '|' || array_to_string(roles, ',') || '|' || array_to_string(aliases, ',') from tst.per('opt_os1')), 'Оля|OS1|os|opt_os1t');
select tst.expect('…псевдоним — не отдельный человек', (select count(*)::text from public.people where workspace_id = 'W' and id = 'opt_os1t'), '0');
select tst.expect('одинаковые подписи у разных людей → второму « 2»', (select nick || '|' || uid from tst.per('opt_t3')), 'айдана 2|T3');
select tst.expect('…первому подпись прежняя', (select nick from tst.per('opt_os2')), 'Айдана');
select tst.expect('ник без держателя → человек без аккаунта', (select coalesce(uid, '-') || '|' || archived::text || '|' || array_to_string(roles, ',') from tst.per('opt_free')), '-|false|os');
select tst.expect('неактуальный ник → человек в архиве', (select coalesce(uid, '-') || '|' || archived::text from tst.per('opt_old')), '-|true');
select tst.expect('участник без ника → p_uid, ник по роли', (select nick || '|' || array_to_string(roles, ',') from tst.per('p_T2')), 'Технарь|tech');
select tst.expect('участник без ника → не nickname и не имя, а «Участник»', (select nick || '|' || array_to_string(roles, ',') from tst.per('p_V')), 'Участник|other');
select tst.expect('два Тимлида без ника → «Тимлид» и «Тимлид 2»',
  (select string_agg(nick, ',' order by nick) from public.people where workspace_id = 'W' and id in ('p_TL', 'p_TLT')), 'Тимлид,Тимлид 2');
select tst.expect('Owner без ника → «Owner»', (select nick from tst.per('p_O')), 'Owner');
select tst.expect('Тимлид + Технарь → роли tech и other', (select array_to_string(roles, ',') from tst.per('p_TLT')), 'tech,other');

-- =====================================================================
-- Б. Права и прямая запись.
-- =====================================================================
select tst.expect('технарь людей не заводит', tst.val('T1', $q$select person_create('W', 'Хак', array['tech'])::text$q$), 'error:42501');
select tst.expect('ОС людей не заводит', tst.val('OS1', $q$select person_create('W', 'Хак', array['tech'])::text$q$), 'error:42501');
select tst.expect('Admin людей не заводит', tst.val('AD', $q$select person_create('W', 'Хак', array['tech'])::text$q$), 'error:42501');
select tst.expect('Viewer людей не заводит', tst.val('V', $q$select person_create('W', 'Хак', array['tech'])::text$q$), 'error:42501');
select tst.expect('посторонний людей не заводит', tst.val('X', $q$select person_create('W', 'Хак', array['tech'])::text$q$), 'error:42501');
select tst.expect('анонимный ключ людей не заводит', tst.val('__anon_key__', $q$select person_create('W', 'Хак', array['tech'])::text$q$), 'error:42501');
select tst.expect('Тимлид заводит человека (края срезаны, id p_…)',
  tst.val('TL', $q$select (r ->> 'nick') || '|' || (r ->> 'id' like 'p\_%')::text || '|' || (r ->> 'roles') || '|' || coalesce(r ->> 'uid', '-') from person_create('W', '  Новенький  ', array['tech']) r$q$),
  'Новенький|true|["tech"]|-');
select tst.expect('Owner заводит человека', tst.val('O', $q$select person_create('W', 'Просрочка', array['os']) ->> 'nick'$q$), 'Просрочка');
select tst.expect('напрямую в people не вставить даже Owner',
  tst.try('O', $q$insert into public.people (workspace_id, id, nick, nick_lower, created_at, updated_at) values ('W','h','Хак','хак',1,1)$q$), 'error');
select tst.expect('напрямую в people не поправить',
  tst.try('O', $q$update public.people set nick = 'Хак', nick_lower = 'хак' where workspace_id = 'W'$q$), 'deny');
select tst.expect('напрямую из people не удалить', tst.try('O', $q$delete from public.people where workspace_id = 'W'$q$), 'deny');
select tst.expect('приглашения напрямую не завести',
  tst.try('TL', $q$insert into public.people_invites (workspace_id, token, person_id, expires_at) values ('W', repeat('a', 40), 'opt_free', 9999999999999)$q$), 'error');
select tst.expect('людей читает участник', tst.try('T1', $q$select * from public.people where workspace_id = 'W'$q$, true), 'ok:14');
select tst.expect('посторонний людей не читает', tst.try('X', $q$select * from public.people$q$, true), 'ok:0');
select tst.expect('анонимный ключ людей не читает', tst.try('__anon_key__', $q$select * from public.people$q$, true), 'ok:0');

-- =====================================================================
-- В. Уникальность ника и подсказка.
-- =====================================================================
select tst.expect('тот же ник другим регистром — NV420, в hint id занявшего',
  tst.err('TL', $q$select person_create('W', 'НОВЕНЬКИЙ', array['os'])::text$q$), 'NV420|' || tst.pid('Новенький'));
select tst.expect('проверка ника: занят, кем и подсказка',
  tst.val('T1', $q$select (r ->> 'free') || '|' || (r ->> 'reason') || '|' || (r ->> 'takenById') || '|' || (r ->> 'suggestion') from person_nick_check('W', 'новенький') r$q$),
  'false|taken|' || tst.pid('Новенький') || '|новенький 2');
select tst.expect('подсказка пропускает занятые «… 2»',
  tst.val('TL', $q$select person_nick_check('W', 'Айдана') ->> 'suggestion'$q$), 'Айдана 3');
select tst.expect('подсказка не длиннее 20 знаков',
  tst.val('TL', $q$select person_create('W', '12345678901234567890', array['tech']) ->> 'nick'$q$) || '/' ||
  tst.val('TL', $q$select person_nick_check('W', '12345678901234567890') ->> 'suggestion'$q$), '12345678901234567890/123456789012345678 2');
select tst.expect('свой ник при except_id — свободен',
  tst.val('TL', format($q$select person_nick_check('W', 'НОВЕНЬКИЙ', %L) ->> 'free'$q$, tst.pid('Новенький'))), 'true');
select tst.expect('свободный ник — free', tst.val('TL', $q$select (r ->> 'ok') || '|' || (r ->> 'free') from person_nick_check('W', 'Совсем новый') r$q$), 'true|true');
select tst.expect('короткий ник — reason too_short', tst.val('TL', $q$select person_nick_check('W', ' я ') ->> 'reason'$q$), 'too_short');
select tst.expect('длинный ник — too_long', tst.val('TL', $q$select person_nick_check('W', repeat('я', 21)) ->> 'reason'$q$), 'too_long');
select tst.expect('управляющий символ — bad_chars', tst.val('TL', $q$select person_nick_check('W', E'Ник\tтаб') ->> 'reason'$q$), 'bad_chars');
select tst.expect('создать ник из 1 знака — 22023', tst.val('TL', $q$select person_create('W', 'я', array['tech'])::text$q$), 'error:22023');
select tst.expect('создать ник из 21 знака — 22023', tst.val('TL', $q$select person_create('W', repeat('я', 21), array['tech'])::text$q$), 'error:22023');
select tst.expect('создать ник с переводом строки — 22023', tst.val('TL', $q$select person_create('W', E'Две\nстроки', array['tech'])::text$q$), 'error:22023');
select tst.expect('без роли — 22023', tst.val('TL', $q$select person_create('W', 'Безролевой', array[]::text[])::text$q$), 'error:22023');
select tst.expect('неизвестная роль — 22023', tst.val('TL', $q$select person_create('W', 'Босс', array['boss'])::text$q$), 'error:22023');
select tst.expect('проверка ника — посторонним нельзя', tst.val('X', $q$select person_nick_check('W', 'Кто')::text$q$), 'error:42501');

-- =====================================================================
-- Г. Переименование.
-- =====================================================================
select set_config('tst.osnick_rm', (select coalesce(os_nick_value, '-') from public.rows_members where workspace_id = 'W' and uid = 'OS1'), false);
select tst.expect('технарь не переименовывает', tst.val('T1', $q$select person_rename('W', 'opt_os1', 'Ольга')::text$q$), 'error:42501');
select tst.expect('Тимлид переименовывает человека с ником ОС и псевдонимом',
  tst.val('TL', $q$select person_rename('W', 'opt_os1', 'Ольга') ->> 'nick'$q$), 'Ольга');
select tst.expect('…подпись в списке ОС новая, значение прежнее', (select o ->> 'label' from tst.opt('responsibleOptions', 'opt_os1') o), 'Ольга');
select tst.expect('…подпись псевдонима в списке технарей новая', (select o ->> 'label' from tst.opt('techNickOptions', 'opt_os1t') o), 'Ольга');
select tst.expect('…копии подписи на участнике новые, значения прежние',
  (select concat_ws('|', d ->> 'osNick', d ->> 'techNick', d ->> 'osNickValue', d ->> 'techNickValue') from tst.mem('OS1') d), 'Ольга|Ольга|opt_os1|opt_os1t');
select tst.expect('…копия прав видит прежнее значение',
  (select coalesce(os_nick_value, '-') from public.rows_members where workspace_id = 'W' and uid = 'OS1'), current_setting('tst.osnick_rm'));
select tst.expect('…чужие варианты не тронуты', (select o ->> 'label' from tst.opt('responsibleOptions', 'opt_os2') o), 'Айдана');
select tst.expect('…чужой участник не тронут', (select d ->> 'techNick' from tst.mem('T1') d), 'Тимур');
select tst.expect('переименовать в занятый — NV420 с id', tst.err('TL', $q$select person_rename('W', 'opt_os1', 'ТИМУР')::text$q$), 'NV420|opt_t1');
select tst.expect('свой ник другим регистром — можно', tst.val('TL', $q$select person_rename('W', 'opt_os1', 'ОЛЬГА') ->> 'nick'$q$), 'ОЛЬГА');
select tst.expect('пустой ник — 22023', tst.val('TL', $q$select person_rename('W', 'opt_os1', '   ')::text$q$), 'error:22023');
select tst.expect('нет такого человека — P0002', tst.val('TL', $q$select person_rename('W', 'nope', 'Кто-то')::text$q$), 'error:P0002');
select tst.expect('Тимлид себя не переименовывает', tst.val('TL', $q$select person_rename('W', 'p_TL', 'Лид')::text$q$), 'error:42501');
select tst.expect('Тимлид не переименовывает Owner', tst.val('TL', $q$select person_rename('W', 'p_O', 'Хозяин')::text$q$), 'error:42501');
select tst.expect('Owner переименовывает Тимлида', tst.val('O', $q$select person_rename('W', 'p_TL', 'Лид') ->> 'nick'$q$), 'Лид');
select tst.expect('Owner переименовывает себя', tst.val('O', $q$select person_rename('W', 'p_O', 'Хозяин') ->> 'nick'$q$), 'Хозяин');
select tst.expect('человека без аккаунта переименовывает Тимлид', tst.val('TL', $q$select person_rename('W', 'opt_free', 'Свободный') ->> 'nick'$q$), 'Свободный');
select tst.expect('после переименования прежний ник свободен', tst.val('TL', $q$select person_nick_check('W', 'Оля') ->> 'free'$q$), 'true');

-- =====================================================================
-- Д. Роли ↔ role / extraRoles.
-- =====================================================================
select tst.expect('технарь роли не меняет', tst.val('T1', $q$select person_set_roles('W', 'opt_t1', array['os'])::text$q$), 'error:42501');
select tst.expect('Технарь + ОС → manager и вторая роль os',
  tst.val('TL', $q$select (r ->> 'memberRole') || '|' || (r ->> 'memberExtraRoles') from person_set_roles('W', 'opt_t1', array['os', 'tech']) r$q$), 'manager|["os"]');
select tst.expect('…на участнике роль и вторая роль', (select (d ->> 'role') || '|' || (d ->> 'extraRoles') from tst.mem('T1') d), 'manager|["os"]');
select tst.expect('…ник ОС совместимости = id человека, подпись = ник',
  (select concat_ws('|', d ->> 'osNickValue', d ->> 'osNick', d ->> 'techNickValue') from tst.mem('T1') d), 'opt_t1|Тимур|opt_t1');
select tst.expect('…вариант дописан в список ОС', (select o ->> 'label' from tst.opt('responsibleOptions', 'opt_t1') o), 'Тимур');
select tst.expect('…копия прав: роль, вторая роль, ник ОС',
  (select role || '|' || array_to_string(extra_roles, ',') || '|' || coalesce(os_nick_value, '-') from public.rows_members where workspace_id = 'W' and uid = 'T1'), 'manager|os|opt_t1');
select tst.expect('только ОС → роль os, без второй',
  tst.val('TL', $q$select (r ->> 'memberRole') || '|' || (r ->> 'memberExtraRoles') from person_set_roles('W', 'opt_t1', array['os']) r$q$), 'os|[]');
select tst.expect('…ник технаря снят с участника вместе с ролью',
  (select coalesce(d ->> 'techNick', '-') || '|' || coalesce(d ->> 'techNickValue', '-') || '|' || (d ->> 'osNickValue') from tst.mem('T1') d), '-|-|opt_t1');
select tst.expect('…вариант технаря в списке остался', (select o ->> 'label' from tst.opt('techNickOptions', 'opt_t1') o), 'Тимур');
select tst.expect('только «Другое» → viewer',
  tst.val('TL', $q$select r ->> 'memberRole' from person_set_roles('W', 'opt_t1', array['other']) r$q$), 'viewer');
select tst.expect('…ник «Другие» совместимости дописан', (select concat_ws('|', d ->> 'otherNickValue', d ->> 'otherNick') from tst.mem('T1') d), 'opt_t1|Тимур');
select tst.expect('…ник ОС снят, копия прав без ника ОС',
  coalesce((select d ->> 'osNickValue' from tst.mem('T1') d), '-') || '|' || coalesce((select os_nick_value from public.rows_members where workspace_id = 'W' and uid = 'T1'), '-'), '-|-');
select tst.expect('только «Стажёр» у участника — 22023', tst.val('TL', $q$select person_set_roles('W', 'opt_t1', array['intern'])::text$q$), 'error:22023');
select tst.expect('…и роли человека не сменились', (select array_to_string(roles, ',') from tst.per('opt_t1')), 'other');
select tst.expect('обратно Технарь → manager',
  tst.val('TL', $q$select r ->> 'memberRole' from person_set_roles('W', 'opt_t1', array['tech']) r$q$), 'manager');
select tst.expect('Тимлиду (другому) Тимлид меняет рабочие роли, руководство не трогается',
  tst.val('TL', $q$select (r ->> 'memberRole') || '|' || (r ->> 'memberExtraRoles') from person_set_roles('W', 'p_TLT', array['os', 'other']) r$q$), 'teamlead|["os"]');
select tst.expect('…копия прав Тимлида: teamlead + os',
  (select role || '|' || array_to_string(extra_roles, ',') from public.rows_members where workspace_id = 'W' and uid = 'TLT'), 'teamlead|os');
select tst.expect('Тимлид себе роли не меняет', tst.val('TL', $q$select person_set_roles('W', 'p_TL', array['tech', 'other'])::text$q$), 'error:42501');
select tst.expect('Тимлид не меняет роли Owner', tst.val('TL', $q$select person_set_roles('W', 'p_O', array['tech'])::text$q$), 'error:42501');
select tst.expect('…у Owner без роли ОС ник ОС не появился', coalesce((select d ->> 'osNickValue' from tst.mem('O') d), '-'), '-');
select tst.expect('Owner себе: Owner + Технарь',
  tst.val('O', $q$select (r ->> 'memberRole') || '|' || (r ->> 'memberExtraRoles') from person_set_roles('W', 'p_O', array['tech', 'other']) r$q$), 'owner|["manager"]');
select tst.expect('человек без аккаунта: роли без участника', tst.val('TL', $q$select (r ->> 'roles') || '|' || coalesce(r ->> 'memberRole', '-') from person_set_roles('W', 'opt_free', array['os']) r$q$), '["os"]|-');
select tst.expect('стажёром можно пометить человека без аккаунта',
  tst.val('TL', format($q$select person_set_roles('W', %L, array['intern']) ->> 'roles'$q$, tst.pid('Просрочка'))), '["intern"]');

-- =====================================================================
-- Е. Архив.
-- =====================================================================
select tst.expect('технарь в архив не отправляет', tst.val('T1', $q$select person_archive('W', 'opt_free', true)::text$q$), 'error:42501');
select tst.expect('Тимлид отправляет в архив', tst.val('TL', $q$select person_archive('W', 'opt_free', true) ->> 'archived'$q$), 'true');
select tst.expect('…в списке ник неактуальный', (select o ->> 'inactive' from tst.opt('responsibleOptions', 'opt_free') o), 'true');
select tst.expect('…ник в архиве остаётся занятым', tst.err('TL', $q$select person_create('W', 'свободный', array['os'])::text$q$), 'NV420|opt_free');
select tst.expect('…в архиве не пригласить', tst.val('TL', $q$select person_invite('W', 'opt_free')::text$q$), 'error:22023');
select tst.expect('Вернуть из архива', tst.val('TL', $q$select person_archive('W', 'opt_free', false) ->> 'archived'$q$), 'false');
select tst.expect('…флага inactive в списке нет', coalesce((select o ->> 'inactive' from tst.opt('responsibleOptions', 'opt_free') o), '-'), '-');
select tst.expect('Тимлид не отправляет в архив Owner', tst.val('TL', $q$select person_archive('W', 'p_O', true)::text$q$), 'error:42501');
-- Человек без аккаунта, чей ник держит Owner (ревью eed0d6a).
insert into public.people (workspace_id, id, nick, nick_lower, roles) values ('W', 'opt_boss', 'Босс', 'босс', array['os']);
update public.core_docs set data = data || '{"osNick":"Босс","osNickValue":"opt_boss"}' where workspace_id = 'W' and kind = 'member' and id = 'O';
select tst.expect('Тимлид не переименовывает ник, который держит Owner', tst.val('TL', $q$select person_rename('W', 'opt_boss', 'Шут')::text$q$), 'error:42501');
select tst.expect('…подпись на Owner прежняя', (select d ->> 'osNick' from tst.mem('O') d), 'Босс');
select tst.expect('Тимлид не архивирует ник, который держит Owner', tst.val('TL', $q$select person_archive('W', 'opt_boss', true)::text$q$), 'error:42501');
select tst.expect('Тимлид не меняет ему роли', tst.val('TL', $q$select person_set_roles('W', 'opt_boss', array['tech'])::text$q$), 'error:42501');
select tst.expect('Тимлид не приглашает его', tst.val('TL', $q$select person_invite('W', 'opt_boss')::text$q$), 'error:42501');
select tst.expect('Owner переименовывает такой ник', tst.val('O', $q$select person_rename('W', 'opt_boss', 'Шеф') ->> 'nick'$q$), 'Шеф');
update public.core_docs set data = data - 'osNick' - 'osNickValue' where workspace_id = 'W' and kind = 'member' and id = 'O';
delete from public.people where workspace_id = 'W' and id = 'opt_boss';

-- =====================================================================
-- Ж. Приглашение.
-- =====================================================================
select set_config('tst.new', tst.pid('Новенький'), false);
select tst.expect('технарь не приглашает', tst.val('T1', format($q$select person_invite('W', %L)::text$q$, current_setting('tst.new'))), 'error:42501');
select set_config('tst.tok1', tst.val('TL', format($q$select person_invite('W', %L) ->> 'token'$q$, current_setting('tst.new'))), false);
select tst.expect('токен длиной 64', length(current_setting('tst.tok1'))::text, '64');
select tst.expect('срок — 14 дней',
  (select (abs(expires_at - created_at - 14::bigint * 86400000) < 1000)::text from public.people_invites where token = current_setting('tst.tok1')), 'true');
select tst.expect('таблицу приглашений не читает даже Тимлид', tst.try('TL', $q$select * from public.people_invites where workspace_id = 'W'$q$, true), 'deny');
select tst.expect('…и Owner', tst.try('O', $q$select * from public.people_invites$q$, true), 'deny');
select tst.expect('…и технарь', tst.try('T1', $q$select * from public.people_invites$q$, true), 'deny');
select tst.expect('ссылку человека отдаёт person_invite_link',
  tst.val('TL', format($q$select person_invite_link('W', %L) ->> 'token'$q$, current_setting('tst.new'))), current_setting('tst.tok1'));
select tst.expect('person_invite_link — технарю нет', tst.val('T1', format($q$select person_invite_link('W', %L)::text$q$, current_setting('tst.new'))), 'error:42501');
select tst.expect('person_invite_link — без приглашения null', coalesce(tst.val('TL', $q$select person_invite_link('W', 'opt_old')::text$q$), 'null'), 'null');
select tst.expect('peek — посторонний видит ник и роли',
  tst.val('X', format($q$select concat_ws('|', r ->> 'workspaceId', r ->> 'nick', r ->> 'roles', r ->> 'expired', r ->> 'used', r ->> 'alreadyMember') from person_invite_peek(%L) r$q$, current_setting('tst.tok1'))),
  'W|Новенький|["tech"]|false|false|false');
select tst.expect('peek — участник видит alreadyMember',
  tst.val('T2', format($q$select person_invite_peek(%L) ->> 'alreadyMember'$q$, current_setting('tst.tok1'))), 'true');
select tst.expect('peek — анонимный ключ нет', tst.val('__anon_key__', format($q$select person_invite_peek(%L)::text$q$, current_setting('tst.tok1'))), 'error:42501');
select tst.expect('peek — неверный токен P0002', tst.val('X', $q$select person_invite_peek('nope')::text$q$), 'error:P0002');
select set_config('tst.tok2', tst.val('TL', format($q$select person_invite('W', %L) ->> 'token'$q$, current_setting('tst.new'))), false);
select tst.expect('новый токен гасит прежний', tst.val('X', format($q$select person_invite_peek(%L) ->> 'expired'$q$, current_setting('tst.tok1'))), 'true');
select tst.expect('по погашенному токену не войти', tst.val('NEW1', format($q$select person_bind(%L)::text$q$, current_setting('tst.tok1'))), 'error:22023');
select tst.expect('анонимный ключ не входит', tst.val('__anon_key__', format($q$select person_bind(%L)::text$q$, current_setting('tst.tok2'))), 'error:42501');
-- Висящая заявка NEW1 снимается привязкой.
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('W', 'join', '', 'NEW1', '{"uid":"NEW1","email":"new1@x.io","name":"Н","status":"pending","requestedRole":"manager","requestedNick":"Новенький"}');
select tst.expect('вход по приглашению',
  tst.val('NEW1', format($q$select concat_ws('|', r ->> 'uid', r ->> 'memberRole', r ->> 'nick') from person_bind(%L) r$q$, current_setting('tst.tok2'))), 'NEW1|manager|Новенький');
select tst.expect('…участник: роль, ник технаря = id, подпись, почта, имя из токена',
  (select concat_ws('|', d ->> 'role', ((d ->> 'techNickValue') = current_setting('tst.new'))::text, d ->> 'techNick', d ->> 'email', d ->> 'name', d ->> 'status') from tst.mem('NEW1') d),
  'manager|true|Новенький|new1@x.io|Настоящее NEW1|active');
select tst.expect('…вариант дописан в список технарей', (select o ->> 'label' from tst.opt('techNickOptions', current_setting('tst.new')) o), 'Новенький');
select tst.expect('…копия прав', (select role from public.rows_members where workspace_id = 'W' and uid = 'NEW1'), 'manager');
select tst.expect('…people.uid стоит', (select uid from tst.per(current_setting('tst.new'))), 'NEW1');
select tst.expect('…приглашение использовано', (select (used_at is not null)::text from public.people_invites where token = current_setting('tst.tok2')), 'true');
select tst.expect('…заявка снята', (select (data ->> 'status') || '|' || (data ->> 'personId' = current_setting('tst.new'))::text
  from public.core_docs where workspace_id = 'W' and kind = 'join' and id = 'NEW1'), 'approved|true');
select tst.expect('…новый участник видит людей', tst.try('NEW1', $q$select * from public.people where workspace_id = 'W'$q$, true), 'ok');
select tst.expect('повтор того же токена — 22023', tst.val('NEW2', format($q$select person_bind(%L)::text$q$, current_setting('tst.tok2'))), 'error:22023');
select tst.expect('peek после входа — used', tst.val('NEW2', format($q$select person_invite_peek(%L) ->> 'used'$q$, current_setting('tst.tok2'))), 'true');
select tst.expect('пригласить вошедшего — 22023', tst.val('TL', format($q$select person_invite('W', %L)::text$q$, current_setting('tst.new'))), 'error:22023');
-- Просрочка.
select tst.run('TL', format($q$select person_set_roles('W', %L, array['os'])$q$, tst.pid('Просрочка')));
select set_config('tst.tok3', tst.val('TL', format($q$select person_invite('W', %L) ->> 'token'$q$, tst.pid('Просрочка'))), false);
update public.people_invites set expires_at = 1000 where token = current_setting('tst.tok3');
select tst.expect('просроченный токен — 22023', tst.val('NEW2', format($q$select person_bind(%L)::text$q$, current_setting('tst.tok3'))), 'error:22023');
select tst.expect('…peek: expired', tst.val('NEW2', format($q$select person_invite_peek(%L) ->> 'expired'$q$, current_setting('tst.tok3'))), 'true');
select tst.expect('…и никого не привязал', coalesce((select uid from tst.per(tst.pid('Просрочка'))), '-'), '-');
-- Аккаунт уже числится за другим человеком.
select set_config('tst.tok4', tst.val('TL', format($q$select person_invite('W', %L) ->> 'token'$q$, tst.pid('Просрочка'))), false);
select tst.expect('участник по ссылке не входит — 22023',
  tst.err('NEW1', format($q$select person_bind(%L)::text$q$, current_setting('tst.tok4'))), '22023|');
-- Убранного из команды возвращают: его человек (uid за удалённым участником) снова приглашается.
update public.core_docs set deleted = true where workspace_id = 'W' and kind = 'member' and id = 'NEW1';
select tst.expect('убранный: peek по старому токену — used больше не держит',
  tst.val('X', format($q$select person_invite_peek(%L) ->> 'used'$q$, current_setting('tst.tok2'))), 'true');
select set_config('tst.tokback', tst.val('TL', format($q$select person_invite('W', %L) ->> 'token'$q$, current_setting('tst.new'))), false);
select tst.expect('убранного можно пригласить снова (токен выдан)', (length(current_setting('tst.tokback')) = 64)::text, 'true');
select tst.expect('…и он возвращается в своего человека',
  tst.val('NEW1', format($q$select (r ->> 'uid') || '|' || (r ->> 'memberRole') from person_bind(%L) r$q$, current_setting('tst.tokback'))), 'NEW1|manager');
select tst.expect('…документ участника снова живой', (select (not deleted)::text from public.core_docs where workspace_id = 'W' and kind = 'member' and id = 'NEW1'), 'true');
select tst.expect('живого участника по ссылке в его человека не вернуть — 22023',
  tst.val('NEW1', format($q$select person_bind(%L)::text$q$, tst.val('TL', format($q$select person_invite('W', %L) ->> 'token'$q$, tst.pid('Просрочка'))))), 'error:22023');
select tst.expect('пригласить живого — по-прежнему 22023', tst.val('TL', format($q$select person_invite('W', %L)::text$q$, current_setting('tst.new'))), 'error:22023');
select tst.expect('…второй человек по-прежнему без аккаунта', coalesce((select uid from tst.per(tst.pid('Просрочка'))), '-'), '-');
select set_config('tst.tok4', tst.val('TL', format($q$select person_invite('W', %L) ->> 'token'$q$, tst.pid('Просрочка'))), false);
select tst.expect('…роль NEW1 не сменилась', (select d ->> 'role' from tst.mem('NEW1') d), 'manager');
-- Человеку уже назначили аккаунт мимо этого токена (одобрили заявку) — токен «чужой».
select tst.expect('ОС входит по этому токену', tst.val('NEW2', format($q$select person_bind(%L) ->> 'memberRole'$q$, current_setting('tst.tok4'))), 'os');
select tst.expect('…ник ОС = id, копия прав видит его',
  (select (os_nick_value = tst.pid('Просрочка'))::text from public.rows_members where workspace_id = 'W' and uid = 'NEW2'), 'true');
select set_config('tst.tok5', tst.val('TL', $q$select person_invite('W', 'opt_free') ->> 'token'$q$), false);
-- Человек за ЖИВЫМ участником (T2): его токен «чужой».
update public.people set uid = null where workspace_id = 'W' and id = 'p_T2';
update public.people set uid = 'T2' where workspace_id = 'W' and id = 'opt_free';
select tst.expect('токен человека, уже занятого другим аккаунтом, — 22023', tst.val('NEW3', format($q$select person_bind(%L)::text$q$, current_setting('tst.tok5'))), 'error:22023');
update public.people set uid = null where workspace_id = 'W' and id = 'opt_free';
update public.people set uid = 'T2' where workspace_id = 'W' and id = 'p_T2';
-- Тимлид не выдаёт себе Технаря через своё же приглашение (ревью eed0d6a).
select set_config('tst.selfp', tst.val('TL', $q$select person_create('W', 'Самтех', array['tech']) ->> 'id'$q$), false);
select set_config('tst.selftok', tst.val('TL', format($q$select person_invite('W', %L) ->> 'token'$q$, current_setting('tst.selfp'))), false);
select tst.expect('Тимлид своим токеном не входит', tst.val('TL', format($q$select person_bind(%L)::text$q$, current_setting('tst.selftok'))), 'error:22023');
select tst.expect('…вторая роль Тимлида не появилась',
  (select coalesce(array_to_string(extra_roles, ','), '') from public.rows_members where workspace_id = 'W' and uid = 'TL'), '');
select tst.expect('…и человек без аккаунта', coalesce((select uid from tst.per(current_setting('tst.selfp'))), '-'), '-');
select tst.expect('Тимлид токеном от Owner тоже не входит (он участник)',
  tst.val('TL', format($q$select person_bind(%L)::text$q$, tst.val('O', format($q$select person_invite('W', %L) ->> 'token'$q$, current_setting('tst.selfp'))))), 'error:22023');
-- Свой токен не принимается даже у бывшего участника.
select set_config('tst.selftok2', tst.val('TL', format($q$select person_invite('W', %L) ->> 'token'$q$, current_setting('tst.selfp'))), false);
update public.core_docs set deleted = true where workspace_id = 'W' and kind = 'member' and id = 'TL';
select tst.expect('свой токен — 22023 и вне команды', tst.val('TL', format($q$select person_bind(%L)::text$q$, current_setting('tst.selftok2'))), 'error:22023');
update public.core_docs set deleted = false where workspace_id = 'W' and kind = 'member' and id = 'TL';
select tst.expect('…Тимлид снова в копии прав', (select role from public.rows_members where workspace_id = 'W' and uid = 'TL'), 'teamlead');

-- Стажёр по приглашению не входит.
select tst.run('TL', $q$select person_create('W', 'Стажёрка', array['intern'])$q$);
select tst.expect('пригласить только-стажёра — 22023', tst.val('TL', format($q$select person_invite('W', %L)::text$q$, tst.pid('Стажёрка'))), 'error:22023');
-- Компания приостановлена — вход закрыт.
select set_config('tst.tok6', tst.val('TL', $q$select person_invite('W', 'opt_free') ->> 'token'$q$), false);
update public.rows_workspaces set status = 'suspended' where workspace_id = 'W';
select tst.expect('приостановлена: войти нельзя', tst.val('NEW3', format($q$select person_bind(%L)::text$q$, current_setting('tst.tok6'))), 'error:42501');
select tst.expect('приостановлена: людей не завести', tst.val('O', $q$select person_create('W', 'Пауза', array['os'])::text$q$), 'error:42501');
update public.rows_workspaces set status = 'active' where workspace_id = 'W';

-- =====================================================================
-- З. Заявка: new / existing и подсказка.
-- =====================================================================
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('W', 'join', '', 'J1', '{"uid":"J1","email":"j1@x.io","name":"Джей","status":"pending","requestedAt":7,"requestedRole":"os","requestedNick":" свобод ный"}'),
  ('W', 'join', '', 'J3', '{"uid":"J3","email":"j3@x.io","name":"Третий","status":"pending","requestedAt":7,"requestedRole":"manager","requestedNick":"Гость"}'),
  ('W', 'join', '', 'J4', '{"uid":"J4","email":"j4@x.io","name":"Четвёртый","status":"pending","requestedAt":7,"requestedRole":"manager","requestedNick":"Тимур"}');
select tst.expect('подсказка — технарю нельзя', tst.val('T1', $q$select person_suggest_for_join('W', 'J1')::text$q$), 'error:42501');
select tst.expect('подсказка: «свобод ный» → «Свободный» первым',
  tst.val('TL', $q$select person_suggest_for_join('W', 'J1') -> 0 ->> 'id'$q$), 'opt_free');
select tst.expect('подсказка не предлагает людей с аккаунтом',
  tst.val('TL', $q$select count(*)::text from jsonb_array_elements(person_suggest_for_join('W', 'J4')) x where x ->> 'id' = 'opt_t1'$q$), '0');
select tst.expect('подсказка — не больше трёх', tst.val('TL', $q$select (jsonb_array_length(person_suggest_for_join('W', 'J1')) <= 3)::text$q$), 'true');
select tst.expect('одобрить — технарю нельзя', tst.val('T1', $q$select person_approve_join('W', 'J1', 'existing', 'opt_free')::text$q$), 'error:42501');
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('W', 'join', '', 'TL', '{"uid":"TL","email":"tl@x.io","name":"Т","status":"pending","requestedRole":"manager","requestedNick":"Я"}');
select tst.expect('свою заявку не одобрить', tst.val('TL', $q$select person_approve_join('W', 'TL', 'new', null, 'Себе', array['tech'])::text$q$), 'error:22023');
select tst.expect('…роль Тимлида прежняя', (select (d ->> 'role') || '|' || coalesce(d ->> 'extraRoles', '-') from tst.mem('TL') d), 'teamlead|-');
delete from public.core_docs where workspace_id = 'W' and kind = 'join' and id = 'TL';
select tst.expect('неверный режим — 22023', tst.val('TL', $q$select person_approve_join('W', 'J1', 'bogus', 'opt_free')::text$q$), 'error:22023');
select tst.expect('existing: привязать к человеку из команды',
  tst.val('TL', $q$select concat_ws('|', r ->> 'id', r ->> 'uid', r ->> 'memberRole') from person_approve_join('W', 'J1', 'existing', 'opt_free') r$q$), 'opt_free|J1|os');
select tst.expect('…участник: ник ОС = прежнее значение, почта из заявки',
  (select concat_ws('|', d ->> 'osNickValue', d ->> 'osNick', d ->> 'email', d ->> 'invitedBy') from tst.mem('J1') d), 'opt_free|Свободный|j1@x.io|TL');
select tst.expect('…вариант в списке не задвоен',
  (select count(*)::text from public.core_docs c, jsonb_array_elements(c.data -> 'responsibleOptions') o where c.workspace_id = 'W' and c.kind = 'workspace' and o ->> 'value' = 'opt_free'), '1');
select tst.expect('…заявка одобрена', (select data ->> 'status' from public.core_docs where workspace_id = 'W' and kind = 'join' and id = 'J1'), 'approved');
select tst.expect('повтор той же заявки — P0002', tst.val('TL', $q$select person_approve_join('W', 'J1', 'existing', 'opt_free')::text$q$), 'error:P0002');
select tst.expect('existing к человеку с аккаунтом — 22023', tst.val('TL', $q$select person_approve_join('W', 'J3', 'existing', 'opt_t1')::text$q$), 'error:22023');
select tst.expect('existing к несуществующему — P0002', tst.val('TL', $q$select person_approve_join('W', 'J3', 'existing', 'nope')::text$q$), 'error:P0002');
select tst.expect('new: новый человек и участник',
  tst.val('O', $q$select concat_ws('|', r ->> 'nick', r ->> 'uid', r ->> 'memberRole', r ->> 'roles') from person_approve_join('W', 'J3', 'new', null, 'Гость', array['tech']) r$q$), 'Гость|J3|manager|["tech"]');
select tst.expect('…ник технаря у участника', (select d ->> 'techNick' from tst.mem('J3') d), 'Гость');
select tst.expect('new с занятым ником — NV420', tst.err('TL', $q$select person_approve_join('W', 'J4', 'new', null, 'тимур', array['tech'])::text$q$), 'NV420|opt_t1');
select tst.expect('…ни участника, ни заявки «одобрена»',
  coalesce((select d ->> 'role' from tst.mem('J4') d), '-') || '|' || (select data ->> 'status' from public.core_docs where workspace_id = 'W' and kind = 'join' and id = 'J4'), '-|pending');
select tst.expect('existing с правкой ролей',
  tst.val('TL', format($q$select (r ->> 'memberRole') || '|' || (r ->> 'memberExtraRoles') from person_approve_join('W', 'J4', 'existing', %L, null, array['tech','os']) r$q$, tst.pid('Совсем новый'))),
  'error:P0002');
select tst.run('TL', $q$select person_create('W', 'Четвёртый', array['os'])$q$);
select tst.expect('existing с правкой ролей: Технарь + ОС',
  tst.val('TL', format($q$select (r ->> 'memberRole') || '|' || (r ->> 'memberExtraRoles') from person_approve_join('W', 'J4', 'existing', %L, null, array['tech','os']) r$q$, tst.pid('Четвёртый'))),
  'manager|["os"]');

-- Ник человека без аккаунта держит Owner — Тимлид не привязывает к нему заявку (ревью e2).
insert into public.people (workspace_id, id, nick, nick_lower, roles) values ('W', 'opt_boss', 'Босс', 'босс', array['os']);
update public.core_docs set data = data || '{"osNick":"Босс","osNickValue":"opt_boss"}' where workspace_id = 'W' and kind = 'member' and id = 'O';
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('W', 'join', '', 'ALT', '{"uid":"ALT","email":"alt@x.io","name":"Альт","status":"pending","requestedNick":"x"}');
select tst.expect('existing: Тимлид не привязывает к нику Owner', tst.val('TL', $q$select person_approve_join('W', 'ALT', 'existing', 'opt_boss', null, array['tech'])::text$q$), 'error:42501');
select tst.expect('existing: и Owner не выдаёт чужой аккаунт под свой ник (другой вид тоже)',
  tst.val('O', $q$select person_approve_join('W', 'ALT', 'existing', 'opt_boss', null, array['tech'])::text$q$), 'error:22023');
select tst.expect('…ALT не участник, человек без аккаунта, роли прежние',
  coalesce((select d ->> 'role' from tst.mem('ALT') d), '-') || '|' || (select coalesce(uid, '-') || '|' || array_to_string(roles, ',') from tst.per('opt_boss')), '-|-|os');
update public.core_docs set data = data - 'osNick' - 'osNickValue' where workspace_id = 'W' and kind = 'member' and id = 'O';
delete from public.people where workspace_id = 'W' and id = 'opt_boss';
delete from public.core_docs where workspace_id = 'W' and kind = 'join' and id = 'ALT';
-- Убранный заявитель возвращается: в своего человека (existing) или новым (new).
update public.core_docs set deleted = true where workspace_id = 'W' and kind = 'member' and id = 'J3';
update public.core_docs set data = data || '{"status":"pending"}' where workspace_id = 'W' and kind = 'join' and id = 'J3';
select tst.expect('убранный J3 возвращается в своего человека (existing)',
  tst.val('TL', format($q$select (r ->> 'uid') || '|' || (r ->> 'memberRole') from person_approve_join('W', 'J3', 'existing', %L) r$q$, tst.pid('Гость'))), 'J3|manager');
update public.core_docs set deleted = true where workspace_id = 'W' and kind = 'member' and id = 'J3';
update public.core_docs set data = data || '{"status":"pending"}' where workspace_id = 'W' and kind = 'join' and id = 'J3';
select tst.expect('убранный J3 возвращается новым человеком (new)',
  tst.val('O', $q$select (r ->> 'nick') || '|' || (r ->> 'uid') from person_approve_join('W', 'J3', 'new', null, 'Гость Новый', array['tech']) r$q$), 'Гость Новый|J3');
select tst.expect('…прежний человек отпустил аккаунт', coalesce((select uid from tst.per(tst.pid('Гость'))), '-'), '-');
select tst.expect('…у J3 один человек', (select count(*)::text from public.people where workspace_id = 'W' and uid = 'J3'), '1');

-- =====================================================================
-- И. Звонок из базы.
-- =====================================================================
select tst.expect('у people три триггера звонка',
  (select count(*)::text from pg_trigger where tgrelid = 'public.people'::regclass and tgname like 'people\_db\_ring\_%'), '3');
do $$
begin
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null
     and obj_description(to_regprocedure('realtime.send(jsonb,text,text,boolean)'), 'pg_proc') is distinct from 'nova-test-stub' then
    raise exception 'people.sql: realtime.send уже есть и это не тестовая заглушка';
  end if;
end $$;
create schema if not exists realtime;
create table if not exists realtime.test_sent (n serial, topic text, event text, payload jsonb, private boolean);
create or replace function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void
language plpgsql as $$
begin
  insert into realtime.test_sent (topic, event, payload, private) values (topic, event, payload, private);
end;
$$;
comment on function realtime.send(jsonb, text, text, boolean) is 'nova-test-stub';
grant usage on schema realtime to anon;
grant insert on realtime.test_sent to anon;
grant usage on sequence realtime.test_sent_n_seq to anon;
delete from realtime.test_sent;
select set_config('nova.db_ring_sent', '', false);
select tst.run('TL', $q$select person_create('W', 'Звонок', array['tech'])$q$);
select tst.expect('создание человека звонит в тему people',
  (select string_agg(event || ' ' || topic || ' ' || (payload - 'rid')::text, ' ; ') from realtime.test_sent where topic like '%:people'),
  'ring ' || (select case when ring_salt ~ '^[0-9a-f]{16,64}$' then 'nova:W~' || ring_salt else 'nova:W' end from public.rows_workspaces where workspace_id = 'W')
  || ':people {"from": "db"}');
select tst.expect('…в звонке нет ника', (select count(*)::text from realtime.test_sent where payload::text like '%Звонок%'), '0');
delete from realtime.test_sent;
select set_config('nova.db_ring_sent', '', false);
select tst.run('TL', format($q$select person_rename('W', %L, 'Звонок 2')$q$, tst.pid('Звонок')));
select tst.expect('переименование звонит (people)', (select count(*)::text from realtime.test_sent where topic like '%:people'), '1');
drop function if exists realtime.send(jsonb, text, text, boolean);
drop table if exists realtime.test_sent;
select set_config('nova.db_ring_sent', '', false);

-- =====================================================================
-- К. Повторный накат файла.
-- =====================================================================
select set_config('tst.schema_v', public.nova_schema_version(), false);
select set_config('tst.cnt', (select count(*)::text from public.people where workspace_id = 'W'), false);
\ir ../migrations/20261060_people.sql
select tst.expect('после наката люди на месте', (select count(*)::text from public.people where workspace_id = 'W'), current_setting('tst.cnt'));
select tst.expect('после наката триггеров звонка по-прежнему три',
  (select count(*)::text from pg_trigger where tgrelid = 'public.people'::regclass and tgname like 'people\_db\_ring\_%'), '3');
select tst.expect('после наката функции работают', tst.val('TL', $q$select person_nick_check('W', 'Гость') ->> 'takenById'$q$), tst.pid('Гость'));
select tst.expect('после наката перенос без дублей', tst.val('O', $q$select people_migrate('W') ->> 'inserted'$q$), '0');
select tst.expect('версия схемы файлом не тронута', public.nova_schema_version(), current_setting('tst.schema_v'));

-- Уборка: люди и документы участников W, чтобы следующие наборы начинали как раньше.
delete from public.people where workspace_id = 'W';
delete from public.people_invites where workspace_id = 'W';
delete from public.core_docs where workspace_id = 'W' and kind in ('member', 'workspace', 'join', 'invite');
delete from public.rows_members where workspace_id = 'W';
insert into public.rows_members select * from tst.people_rm;
drop table tst.people_rm;

select label, got from tst.results where not ok;
select format('ПРОВЕРОК (люди): %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
