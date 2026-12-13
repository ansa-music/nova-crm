-- Проверки очереди заданий «Стажёров» (20261066). Запускать ПОСЛЕ interns.sql
-- (workspace WIN, ответственный/Owner и хелперы — оттуда).
truncate tst.results;
-- interns.sql в конце накатывает старые файлы — вернуть свежие функции.
\ir ../migrations/20261066_interns_queue.sql
-- Свой стажёр, чтобы не зависеть от хвостов прошлого набора.
select tst.run('IO', $q$select intern_add('WIN', 'Очередь')$q$);
create or replace function tst.q(p_status text) returns text language sql as $$
  select coalesce(string_agg(t.scenario, ',' order by t.issued_at, t.id), '-') from public.intern_tasks t
  where t.workspace_id = 'WIN' and t.intern_id = tst.intern('Очередь') and t.status = p_status
$$;
create or replace function tst.qid(p_scenario text) returns text language sql as $$
  select id from public.intern_tasks where workspace_id = 'WIN' and intern_id = tst.intern('Очередь') and scenario = p_scenario
$$;
create or replace function tst.add(uid text, s text) returns text language sql as $$
  select tst.val(uid, format($q$select intern_add_task('WIN', %L, 'econom', %L, '')->>'status'$q$, tst.intern('Очередь'), s))
$$;

select tst.expect('посторонний не добавляет', tst.add('IX2', 'x'), 'error:42501');
select tst.expect('технарь не ответственный не добавляет', tst.add('IS', 'x'), 'error:42501');
select tst.expect('без сценария нельзя', tst.add('IO', '  '), 'error:22023');
select tst.expect('не вошёл — в очередь', tst.add('IO', 'A'), 'queued');
select tst.expect('второе — тоже в очередь', tst.add('IO', 'B'), 'queued');

select tst.expect('стажёр входит по коду',
  tst.val('IXQ', format($q$select intern_join(%L)->>'ok'$q$, tst.code('Очередь'))), 'true');
select tst.expect('до подтверждения ничего не выдано', tst.q('active'), '-');
select tst.expect('до подтверждения стажёр не видит очередь',
  tst.val('IXQ', $q$select (intern_me()->'interns'->0->>'queued')$q$), '0');
select tst.run('IO', format($q$select intern_approve('WIN', %L, 'Очередной')$q$, tst.intern('Очередь')));
select tst.expect('подтвердили — первое выдано само', tst.q('active'), 'A');
select tst.expect('второе ждёт', tst.q('queued'), 'B');
select tst.expect('стажёр видит одно задание',
  tst.val('IXQ', $q$select jsonb_array_length(intern_me()->'interns'->0->'tasks')::text$q$), '1');
select tst.expect('и сколько впереди',
  tst.val('IXQ', $q$select intern_me()->'interns'->0->>'queued'$q$), '1');
select tst.expect('есть открытое — новое в очередь', tst.add('IO', 'C'), 'queued');
select tst.expect('старая выдача по-прежнему отказывает',
  tst.val('IO', format($q$select intern_give('WIN', %L, 'base', 'x', '')::text$q$, tst.intern('Очередь'))), 'error:22023');

select tst.expect('не в очереди — первым не поставить',
  tst.val('IO', format($q$select intern_task_first('WIN', %L)::text$q$, tst.qid('A'))), 'error:22023');
select tst.expect('стажёр порядок не меняет',
  tst.val('IXQ', format($q$select intern_task_first('WIN', %L)::text$q$, tst.qid('C'))), 'error:42501');
select tst.run('IO', format($q$select intern_task_first('WIN', %L)$q$, tst.qid('C')));
select tst.expect('C теперь первый', tst.q('queued'), 'C,B');
select tst.run('IO', format($q$select intern_task_edit('WIN', %L, 'base', 'C2', 'и')$q$, tst.qid('C')));
select tst.expect('задание очереди правится', tst.q('queued'), 'C2,B');
select tst.expect('стажёр не сдаёт задание из очереди',
  tst.val('IXQ', format($q$select intern_submit('WIN', %L, null, null)::text$q$, tst.qid('B'))), 'error:22023');

select tst.run('IXQ', format($q$select intern_submit('WIN', %L, null, null)$q$, tst.qid('A')));
select tst.expect('сдал — следующее ещё не выдано', tst.q('active'), '-');
select tst.run('IO', format($q$select intern_grade('WIN', %L, 9, '')$q$, tst.qid('A')));
select tst.expect('оценили — следующее выдано', tst.q('active'), 'C2');
select tst.run('IO', format($q$select intern_task_delete('WIN', %L)$q$, tst.qid('C2')));
select tst.expect('удалили открытое — следующее выдано', tst.q('active'), 'B');
select tst.run('IO', format($q$select intern_cancel('WIN', %L)$q$, tst.qid('B')));
select tst.expect('отменили, очередь пуста — ничего не открыто', tst.q('active'), '-');
select tst.run('IO', format($q$select intern_task_delete('WIN', %L)$q$, tst.qid('B')));
select tst.expect('отменённое удаляется', tst.q('cancelled'), '-');
select tst.expect('очередь пуста — выдаётся сразу', tst.add('IO', 'D'), 'active');
select tst.expect('E в очередь', tst.add('IO', 'E'), 'queued');
select tst.run('IO', format($q$select intern_manage('WIN', %L, 'archive')$q$, tst.intern('Очередь')));
select tst.expect('архив — ничего не выдаётся', tst.q('active') || '/' || tst.q('queued'), '-/E');
select tst.expect('в архив не добавить', tst.add('IO', 'F'), 'error:22023');
select tst.run('IO', format($q$select intern_manage('WIN', %L, 'restore')$q$, tst.intern('Очередь')));
select tst.expect('вернули — очередь пошла', tst.q('active'), 'E');
select tst.expect('F в очередь', tst.add('IO', 'F'), 'queued');
select tst.run('IO', format($q$select intern_delete('WIN', %L)$q$, tst.intern('Очередь')));
select tst.expect('стажёр удалён вместе с очередью',
  (select count(*)::text from public.intern_tasks where workspace_id = 'WIN' and scenario in ('D', 'E', 'F')), '0');
-- «Взять в команду»: очередь снимается целиком, стол заводится сам, его адрес — в ответе.
\ir ../migrations/20261065_auto_desks.sql
insert into public.core_docs (workspace_id, kind, parent_id, id, data) values
  ('WIN', 'meta', '', 'imported_page', '{}'), ('WIN', 'meta', '', 'imported_member', '{}') on conflict do nothing;
select tst.run('IO', $q$select intern_add('WIN', 'Очередь')$q$);
select tst.run('IXP', format($q$select intern_join(%L)$q$, tst.code('Очередь')));
select tst.run('IO', format($q$select intern_approve('WIN', %L, 'Промо')$q$, tst.intern('Очередь')));
select tst.expect('перед приёмом: G в работе', tst.add('IO', 'G'), 'active');
select tst.expect('перед приёмом: H в очереди', tst.add('IO', 'H'), 'queued');
select tst.run('IO', format($q$select set_config('tst.desk', intern_promote('WIN', %L)->>'deskId', false)$q$, tst.intern('Очередь')));
select tst.expect('взяли в команду — вся очередь снята', tst.q('active') || '/' || tst.q('queued') || '/' ||
  (select count(*)::text from public.intern_tasks where workspace_id = 'WIN' and scenario in ('G', 'H') and status = 'cancelled'), '-/-/2');
select tst.expect('стол заведён, и в ответе его адрес',
  (select data ->> 'responsibleUserId' from public.core_docs
   where workspace_id = 'WIN' and kind = 'page' and not deleted and id = current_setting('tst.desk', true)), 'IXP');
select tst.expect('у нового технаря ровно один стол',
  (select count(*)::text from public.core_docs where workspace_id = 'WIN' and kind = 'page' and not deleted and data ->> 'responsibleUserId' = 'IXP'), '1');
select tst.expect('служебная функция закрыта',
  tst.val('IO', $q$select intern_queue_advance('WIN', 'x')::text$q$), 'error:42501');

\ir ../migrations/20261055_interns.sql
\ir ../migrations/20261056_interns_nick_promote.sql
\ir ../migrations/20261057_interns_full_control.sql
\ir ../migrations/20261066_interns_queue.sql
select tst.expect('после повторного наката статус очереди разрешён',
  (select (pg_get_constraintdef(oid) like '%queued%')::text from pg_constraint where conname = 'intern_tasks_status_check'), 'true');

select case when ok then '  OK  ' else 'FAIL  ' end || label || case when ok then '' else '  → ' || got end
from tst.results order by n;
select format('ПРОВЕРОК: %s, ПРОВАЛЕНО: %s', count(*), count(*) filter (where not ok)) from tst.results;
