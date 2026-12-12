-- Проверки 20261063: взятый в команду стажёр появляется в people («Команда»).
-- Запускать ПОСЛЕ desk_rows_rls.sql и interns.sql (хелперы tst.*, workspace WIN,
-- стажёр Вера/IX4 там уже взят в команду — до переноса людей).
truncate tst.results;

select tst.expect('до переноса людей: у WIN нет людей',
  (select count(*)::text from public.people where workspace_id = 'WIN'), '0');

-- «Перенос» людей WIN: Гена (участник IT), Миша ждёт входа, Оля — с чужим аккаунтом.
insert into public.people (workspace_id, id, nick, nick_lower, roles, uid, created_at, updated_at) values
  ('WIN', 'opt_gena', 'Гена', 'гена', array['tech'], 'IT', 1, 1),
  ('WIN', 'p_misha', 'Миша', 'миша', array['tech'], null, 1, 1),
  ('WIN', 'p_olya', 'Оля', 'оля', array['os'], 'ZZ', 1, 1);

\ir ../migrations/20261063_intern_promote_people.sql

select tst.expect('досборка: Вера, взятая раньше, теперь человек',
  (select nick || ':' || array_to_string(roles, ',') || ':' || (id = (
     select data->>'techNickValue' from public.core_docs where workspace_id = 'WIN' and kind = 'member' and id = 'IX4'))::text
   from public.people where workspace_id = 'WIN' and uid = 'IX4'), 'Вера:tech:true');

-- Новый стажёр — новый человек.
select tst.run('IO', $q$select intern_add('WIN', 'Лена')$q$);
select tst.run('IX7', format($q$select intern_join(%L)$q$, tst.code('Лена')));
select tst.run('IO', format($q$select intern_approve('WIN', %L, 'Лена')$q$, tst.intern('Лена')));
select tst.expect('Лена взята в команду',
  tst.val_mail('IO', format($q$select intern_promote('WIN', %L)->>'nickLabel'$q$, tst.intern('Лена'))), 'Лена');
select tst.expect('Лена — человек с аккаунтом и ролью Технарь',
  (select nick || ':' || array_to_string(roles, ',') || ':' || (not archived)::text from public.people where workspace_id = 'WIN' and uid = 'IX7'),
  'Лена:tech:true');
select tst.expect('Лена видна участнику (RLS people)',
  tst.val('IT', $q$select count(*)::text from public.people where workspace_id = 'WIN' and uid = 'IX7'$q$), '1');

-- Ник человека, ждущего входа, — привязка, без дубля.
select tst.run('IO', $q$select intern_add('WIN', 'Миша-стажёр')$q$);
select tst.run('IX8', format($q$select intern_join(%L)$q$, tst.code('Миша-стажёр')));
select tst.run('IO', format($q$select intern_approve('WIN', %L, 'Миша')$q$, tst.intern('Миша-стажёр')));
select tst.expect('Миша взят в команду',
  tst.val_mail('IO', format($q$select intern_promote('WIN', %L)->>'nickLabel'$q$, tst.intern('Миша-стажёр'))), 'Миша');
select tst.expect('ждущий входа Миша привязан к аккаунту',
  (select id || ':' || coalesce(uid, '-') from public.people where workspace_id = 'WIN' and nick_lower = 'миша'), 'p_misha:IX8');
select tst.expect('дубля Миши нет', (select count(*)::text from public.people where workspace_id = 'WIN' and nick_lower = 'миша'), '1');

-- Ник у человека с другим аккаунтом — отказ, ничего не создано.
select tst.run('IO', $q$select intern_add('WIN', 'Оля-стажёр')$q$);
select tst.run('IX19', format($q$select intern_join(%L)$q$, tst.code('Оля-стажёр')));
select tst.run('IO', format($q$select intern_approve('WIN', %L, 'Оля')$q$, tst.intern('Оля-стажёр')));
select tst.expect('ник у чужого человека — отказ',
  tst.val_mail('IO', format($q$select intern_promote('WIN', %L)::text$q$, tst.intern('Оля-стажёр'))), 'error:23505');
select tst.expect('после отказа участник не создан',
  (select count(*)::text from public.core_docs where workspace_id = 'WIN' and kind = 'member' and id = 'IX19'), '0');
select tst.expect('после отказа стажёр не взят',
  (select (promoted_at is null)::text from public.interns where workspace_id = 'WIN' and uid = 'IX19'), 'true');
select tst.expect('Оля не тронута', (select coalesce(uid, '-') from public.people where workspace_id = 'WIN' and id = 'p_olya'), 'ZZ');

select tst.expect('служебные функции закрыты API',
  (has_function_privilege('anon', 'public.intern_people_ensure(text,text,text)', 'execute')
   or has_function_privilege('authenticated', 'public.intern_people_ensure(text,text,text)', 'execute'))::text, 'false');

\ir ../migrations/20261063_intern_promote_people.sql
select tst.expect('повторный накат — без дублей',
  (select count(*)::text from public.people where workspace_id = 'WIN'), '5');

-- ---------------------------------------------------------------------
select case when ok then '  OK  ' else 'FAIL  ' end || label || case when ok then '' else '  → ' || got end
from tst.results order by n;
select format('ПРОВЕРОК: %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
