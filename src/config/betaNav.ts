import { ClipboardList, FileSpreadsheet, KeyRound, LayoutDashboard, LayoutGrid, Table2, Users } from "lucide-react";
import { DESKS_ITEM_KEY, MORE_ITEM_KEY, isNavItemActive, pathMatches, pathOnly, type NavItem, type NavSection } from "@/config/nav";
import { isHomeActive, type NavModel } from "@/hooks/useNavModel";
import { isStudioBlockedPath } from "@/components/common/StudioGate";
import { term } from "@/config/siteTerms";

/**
 * Меню «Нового вида (бета)» — пять главных пунктов, как в утверждённом
 * прототипе: Заказы · Мой стол · Команда · Таблица · Ещё. Всё остальное — в
 * «Ещё» (страница `/more` на ПК, лист «Ещё» на телефоне).
 *
 * Чистая перекладка модели `useNavModel()`: права ролей, модули Конструктора,
 * бейджи и подсветка «здесь ждёт заказ» — оттуда. Своих проверок доступа тут
 * нет: пункт появляется, только если его источник есть в модели у этой роли.
 * Без беты этот файл никто не вызывает — прежнее меню не меняется.
 */

/** Ключи пяти главных пунктов беты. */
export const BETA_KEYS = {
  orders: "beta-orders",
  desk: "beta-desk",
  desks: "beta-desks",
  grok: "beta-grok",
  osDesks: "beta-os-desks",
  interns: "beta-interns",
  motivations: "beta-motivations",
  osQueue: "beta-os-queue",
  finDesks: "beta-fin-desks",
  team: "beta-team",
  table: "beta-table",
  more: "beta-more",
} as const;

/**
 * Цвет значка раздела («у каждого раздела свой цвет», D1). Тема решает, где
 * его показать: «Строгая» красит только активный значок акцентом, «Живая» —
 * плашку под каждым значком (index.css, `.nova-beta-nav`).
 */
export const BETA_NAV_COLORS: Record<string, string> = {
  [BETA_KEYS.orders]: "var(--beta-c-orders)",
  [BETA_KEYS.desk]: "var(--beta-c-desk)",
  [BETA_KEYS.desks]: "var(--beta-c-desk)",
  [BETA_KEYS.grok]: "var(--beta-c-more)",
  [BETA_KEYS.osDesks]: "var(--beta-c-orders)",
  [BETA_KEYS.interns]: "var(--beta-c-table)",
  [BETA_KEYS.motivations]: "var(--beta-c-orders)",
  [BETA_KEYS.osQueue]: "var(--beta-c-desk)",
  [BETA_KEYS.finDesks]: "var(--beta-c-table)",
  [BETA_KEYS.team]: "var(--beta-c-team)",
  [BETA_KEYS.table]: "var(--beta-c-table)",
  [BETA_KEYS.more]: "var(--beta-c-more)",
};

/** Разделы «Команды» (D2): ОС, технари, стажёры и списки людей — один пункт. */
const TEAM_KEYS = ["team", "technicians", "users", "people"] as const;

export interface BetaNav {
  /** Главные пункты по порядку (только те, что есть у роли). Последний — «Ещё». */
  main: NavItem[];
  /** Всё, что не попало в главные, — по секциям модели («Ещё»). */
  rest: NavSection[];
}

function sumBadges(items: NavItem[]): number | undefined {
  const sum = items.reduce((s, i) => s + (i.badge ?? 0), 0);
  return sum > 0 ? sum : undefined;
}

function activeAny(items: NavItem[]) {
  return (pathname: string) => items.some((i) => isNavItemActive(i, pathname));
}

/**
 * @param opts.osDeskPath Адрес личного стола ОС (`/page/osdesk_{uid}`):
 * «/os-desk» сразу уводит туда, и «Мой стол» должен гореть и на нём.
 * @param opts.studio «NOVA Studio»: разделов StudioGate (ABS, «Команда»…) в
 * меню нет — страховка, как на странице «Ещё».
 * @param opts.sidebarExtras Боковое меню ПК (и страница «Ещё» на ПК, чтобы
 * не дублировать): добавить в главные пункты «Мотивашки». Нижняя панель
 * телефона опцию НЕ передаёт — там пункт остаётся в «Ещё» → «Частое».
 */
export function buildBetaNav(
  nav: Pick<NavModel, "home" | "items" | "sections" | "isOs" | "myDeskTo">,
  opts: { osDeskPath?: string | null; studio?: boolean; sidebarExtras?: boolean } = {}
): BetaNav {
  const { osDeskPath, studio = false, sidebarExtras = false } = opts;
  const allowed = (i: NavItem) => !studio || !isStudioBlockedPath(i.to);
  const byKey = new Map(nav.items.filter(allowed).map((i) => [i.key, i]));
  const used = new Set<string>([MORE_ITEM_KEY]);
  const main: NavItem[] = [];

  // Заказы — пункт модели как есть (зелёный, «N откр.»).
  const orders = byKey.get("orders");
  if (orders) {
    used.add(orders.key);
    main.push({ ...orders, key: BETA_KEYS.orders, icon: ClipboardList });
  }

  // Мой стол: у ОС — стол ОС, у кого есть свой стол — он, у Owner без стола —
  // «Столы». Иначе пункта нет (Тимлид без Технаря находит «Столы ОС» в «Команде»).
  const osDesk = byKey.get("os-desk");
  const desks = byKey.get(DESKS_ITEM_KEY);
  const home = byKey.get("home");
  if (nav.isOs && osDesk) {
    used.add(osDesk.key);
    main.push({
      ...osDesk,
      key: BETA_KEYS.desk,
      label: "Мой стол",
      icon: Table2,
      activeOn: (pathname) => pathMatches(pathname, "/os-desk") || Boolean(osDeskPath && pathname === osDeskPath),
    });
  } else if (nav.home.myDeskId) {
    const deskTo = `/page/${nav.home.myDeskId}`;
    if (home && pathOnly(home.to) === deskTo) used.add(home.key);
    main.push({
      key: BETA_KEYS.desk,
      to: deskTo,
      label: "Мой стол",
      icon: Table2,
      alert: nav.home.alert,
      activeOn: (pathname) => pathname === deskTo || (pathname === "/" && isHomeActive(pathname, nav.home)),
    });
  } else if (desks) {
    used.add(desks.key);
    main.push({
      ...desks,
      key: BETA_KEYS.desk,
      icon: Table2,
      children: undefined,
      // Открытый из списка стол — тоже здесь.
      activeOn: (pathname) => pathMatches(pathname, desks.to) || pathname.startsWith("/page/"),
    });
  }

  // Быстрый доступ (просьба Nurba): «Столы ТЕХ/ОС» — если пункт не стал «Моим
  // столом», и «Грок лимит» — если он у роли есть (ОС его не видит).
  if (desks && !used.has(desks.key)) {
    used.add(desks.key);
    main.push({ ...desks, key: BETA_KEYS.desks, label: "Технари", icon: LayoutDashboard, children: undefined });
  }
  const grok = byKey.get("grok");
  if (grok) {
    used.add(grok.key);
    main.push({ ...grok, key: BETA_KEYS.grok, label: "Грок", icon: KeyRound });
  }

  // «Столы ОС» и «Стажёры» — отдельными пунктами, у кого они есть (просьба Nurba).
  const osDesksItem = byKey.get("os-desks");
  if (osDesksItem && !used.has(osDesksItem.key)) {
    used.add(osDesksItem.key);
    main.push({ ...osDesksItem, key: BETA_KEYS.osDesks, label: "Столы ОС" });
  }
  const internsItem = byKey.get("interns");
  if (internsItem) {
    used.add(internsItem.key);
    main.push({ ...internsItem, key: BETA_KEYS.interns, label: "Стажёры" });
  }

  // Команда — первый доступный роли раздел, горит на любом из них.
  const teamItems = TEAM_KEYS.map((k) => byKey.get(k)).filter((i): i is NavItem => Boolean(i));
  if (teamItems.length > 0) {
    for (const i of teamItems) used.add(i.key);
    main.push({
      key: BETA_KEYS.team,
      to: teamItems[0].to,
      label: "Команда",
      icon: Users,
      badge: sumBadges(teamItems),
      alert: teamItems.some((i) => i.alert) || undefined,
      activeOn: activeAny(teamItems),
    });
  }

  // Таблица: у ОС — «Таблица ОС»; иначе ABS (открывается на Google-таблице
  // фин. отчёта) — он вкладка пункта «Дашборд · ABS», и раз тот пункт есть у
  // роли, «/abs» ей открыт; нет и его — «Таблица ОС», если есть.
  let absIsTable = false;
  const osSheet = byKey.get("os-sheet");
  const dashboard = byKey.get("dashboard");
  if (osSheet && (nav.isOs || !dashboard)) {
    used.add(osSheet.key);
    main.push({ ...osSheet, key: BETA_KEYS.table, label: "Таблица", icon: FileSpreadsheet });
  } else if (dashboard && !(studio && isStudioBlockedPath("/abs"))) {
    absIsTable = true;
    main.push({
      key: BETA_KEYS.table,
      to: "/abs",
      label: "Таблица",
      icon: FileSpreadsheet,
      activeOn: (pathname) => pathMatches(pathname, "/abs"),
    });
  }

  // «Очередь ОС» (12.12.2026) — пункт бокового меню на ПК (только у ОС и руководства).
  const osQueue = sidebarExtras ? byKey.get("os-queue") : undefined;
  if (osQueue) {
    used.add(osQueue.key);
    main.push({ ...osQueue, key: BETA_KEYS.osQueue });
  }

  // «Финстолы» (27.12.2026) — у Owner и у тех, кому он их открыл.
  const finDesks = sidebarExtras ? byKey.get("fin-desks") : undefined;
  if (finDesks) {
    used.add(finDesks.key);
    main.push({ ...finDesks, key: BETA_KEYS.finDesks });
  }

  // «Мотивашки» (12.12.2026) — пункт бокового меню на ПК.
  const motivations = sidebarExtras ? byKey.get("motivations") : undefined;
  if (motivations) {
    used.add(motivations.key);
    main.push({ ...motivations, key: BETA_KEYS.motivations });
  }

  // «Главная» модели, если она не стол и не раздел «Команды» (свой дом из
  // Конструктора, «Общая таблица» у Тимлид+), остаётся в «Ещё».
  if (home && !used.has(home.key) && main.some((m) => pathOnly(m.to) === pathOnly(home.to))) used.add(home.key);

  // ABS уже отдельный пункт «Таблица» — здесь остаются «Дашборд» и «Оценки» (28.12.2026).
  const withoutAbs = (item: NavItem): NavItem =>
    item === dashboard && absIsTable
      ? {
          ...item,
          label: `${term("dashboard", "one")} · Оценки`,
          activeOn: (pathname) => pathMatches(pathname, "/dashboard") || pathMatches(pathname, "/weekly-rating"),
        }
      : item;

  const rest: NavSection[] = nav.sections
    .map((s) => ({ ...s, items: s.items.filter((i) => !used.has(i.key) && allowed(i)).map(withoutAbs) }))
    .filter((s) => s.items.length > 0)
    .map((s, idx) => ({ ...s, title: s.title ?? (idx === 0 ? "Частое" : undefined), collapsible: false }));
  const restItems = rest.flatMap((s) => s.items);
  // Снимок ДО «Ещё»: иначе «Ещё».activeOn спрашивал бы сам себя — бесконечная рекурсия.
  const otherMain = main.slice();

  main.push({
    key: BETA_KEYS.more,
    to: "/more",
    label: "Ещё",
    icon: LayoutGrid,
    badge: sumBadges(restItems),
    activeOn: (pathname) =>
      pathname === "/more" ||
      (restItems.some((i) => isNavItemActive(i, pathname)) && !otherMain.some((m) => m.activeOn?.(pathname))),
  });

  return { main, rest };
}
