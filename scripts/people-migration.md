# Перенос ников в «людей» (этап E) — для владельца

Миграция `supabase/migrations/20261060_people.sql` сама ничего не переносит. Перенос
запускается руками, по одному workspace, в Supabase → SQL Editor.

## 0. Узнать id workspace

```sql
select workspace_id, owner_id from public.rows_workspaces;
```

Дальше вместо `ВАШ_WS` подставьте нужный id (в кавычках).

## 1. Сначала посмотреть отчёт (ничего не пишет)

```sql
select jsonb_pretty(public.people_migration_report('ВАШ_WS'));
```

Что в отчёте:

- `people` — кто будет заведён: `id` (прежнее значение ника — ячейки и заказы его не
  заметят), `nick`, `roles`, `uid` (аккаунт; пусто — «ждёт входа»), `archived`, `aliases`
  (прежние ники других видов того же человека), `source`: `member` — участник с ником,
  `orphan` — ник без держателя, `member_no_nick` — участник без ника;
- `renamed` — одинаковые ники у разных людей: второму дописано « 2» (`from` → `to`);
- `aliases` — какие ники стали псевдонимами какого человека;
- `orphans` — ники без держателя (`archived: true` — был «неактуальным»);
- `conflicts` — на что посмотреть глазами:
  - `nick_from_profile` — у участника не было ника, взяли `nickname`, а без него —
    **настоящее имя или почту**. Ник видят все участники: такие лучше переименовать сразу
    после переноса;
  - `nick_length` — ник короче 2 или длиннее 20 знаков (перенесён как есть);
  - `shared_value` / `value_taken` — один ник был закреплён за двумя участниками
    (оставлен первому);
  - `not_in_list` — значение было у участника, но его нет в списке ников;
  - `empty_label` — у ника не было подписи.
- `existing` — сколько людей уже заведено (при повторном запуске).

Короткая сводка:

```sql
select p ->> 'id' as id, p ->> 'nick' as nick, p ->> 'source' as source, p ->> 'uid' as uid
from (select public.people_migration_report('ВАШ_WS') as r) x,
     jsonb_array_elements(r -> 'people') p;
```

## 2. Запустить перенос

```sql
select jsonb_pretty(public.people_migrate('ВАШ_WS'));
```

Ответ — тот же отчёт плюс `inserted` (сколько людей заведено). Списки ников, участники,
заказы и ячейки НЕ меняются: пишется только таблица `people`.

Повторный запуск безопасен: уже заведённые люди пропускаются (`inserted: 0`), новые ники,
появившиеся с прошлого раза, доезжают.

## 3. Проверить

```sql
select id, nick, roles, uid, archived, aliases
from public.people where workspace_id = 'ВАШ_WS' order by nick;
```

Неудачный ник поправить — в приложении (карточка человека → «Переименовать») или
`select public.person_rename('ВАШ_WS', '<id>', 'Новый ник');` из приложения под Owner.
Из SQL Editor функции `person_*` не работают (им нужен вход), работают только
`people_migration_report` и `people_migrate`.
