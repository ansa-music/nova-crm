# Nova CRM

Рабочая CRM студии: заказы, столы технарей и ОС, график смен, рейтинги и отчёты.
Один Owner, Тимлиды, Технари, ОС и другие роли; у каждого технаря свой «стол» — таблица
заказов по периодам.

## Стек

- React 19, TypeScript, Vite, React Router
- Tailwind CSS, shadcn/ui (Radix), Lucide, Recharts, dnd-kit, TanStack Table/Virtual
- Zustand, React Hook Form + Zod
- Firebase: вход (Auth), Firestore (участники, настройки, часть данных), Hosting
- Supabase (Postgres + RLS, Storage, Edge Functions): строки столов, заказы, оценки и
  другое; SQL лежит в `supabase/migrations`, тесты — в `supabase/tests`

## Запуск

Нужен Node.js 20.

```bash
npm ci
cp .env.example .env.local   # заполнить VITE_FIREBASE_* и VITE_SUPABASE_*
npm run dev                  # http://localhost:5173
```

## Проверка и сборка

```bash
npm run type-check   # tsc --noEmit
npm run build        # type-check + vite build → dist/
npm run preview      # открыть собранную версию
```

## Ветки и деплой

- **Push в `main` сразу выкладывает сайт в прод** (GitHub Actions, `.github/workflows/deploy.yml`):
  type-check, сборка, накат новых SQL в Supabase, выкладка на Firebase Hosting.
- Работу вести в отдельной ветке и сливать в `main` только проверенное.
- Правила Firestore/Storage выкладываются отдельно: `npm run deploy:rules`, `npm run deploy:storage`.

## Документация

- `CLAUDE.md` — контекст проекта, роли, правила и уроки (читать перед правками).
- `.claude/skills/nova-crm-deep-dive` — подробности по таблицам, хранилищу строк, правам
  и загрузке файлов.
- `CHANGELOG.md`, `ROLLBACK.md` — история изменений и откат.
