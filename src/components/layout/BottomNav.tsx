import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { NavLink, useLocation } from "react-router";
import { ClipboardList, Menu } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { bottomBarSlot, isHomeActive, useNavModel, useUiBetaMenu } from "@/hooks/useNavModel";
import { DESKS_ITEM_KEY, isNavItemActive, pathMatches, pathOnly } from "@/config/nav";
import { BETA_KEYS, BETA_NAV_COLORS, buildBetaNav } from "@/config/betaNav";
import { useStudioMode } from "@/config/studio";
import { preloadRoute } from "@/config/pageLoaders";
import { osDeskId } from "@/services/osDeskService";
import { cn } from "@/utils/cn";

/**
 * Открыта ли экранная клавиатура: visualViewport ниже трёх четвертей окна.
 * Нижняя панель под клавиатурой лишь отнимала бы у поля ввода ещё 56px.
 * Высота умножается на `scale`: при pinch-zoom visualViewport тоже
 * «сжимается», и без поправки увеличенная таблица прятала панель.
 */
export function useKeyboardOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const check = () => setOpen(vv.height * vv.scale < window.innerHeight * 0.75);
    check();
    vv.addEventListener("resize", check);
    return () => vv.removeEventListener("resize", check);
  }, []);
  return open;
}

function Tab({
  to,
  label,
  icon: Icon,
  active,
  alert,
  badge,
  onClick,
  color,
  dot,
}: {
  to?: string;
  label: string;
  icon: LucideIcon;
  active?: boolean;
  alert?: boolean;
  badge?: number;
  onClick?: () => void;
  /** «Новый вид (бета)»: цвет раздела — значок в плашке `.nova-beta-ni`. */
  color?: string;
  /** Розовая пульсирующая точка — намёк на тему «Живая». */
  dot?: boolean;
}) {
  const className = cn(
    "flex h-14 min-w-0 flex-col items-center justify-center gap-1 text-[11px] font-medium leading-none transition-colors duration-200",
    // Бета: пунктов бывает 8–9 — у каждого минимум 64 px, лишние листаются вбок.
    color && "nova-beta-tab min-w-[64px] flex-1 shrink-0",
    active ? "text-primary" : alert ? "text-success" : "text-muted-foreground"
  );
  const body = (
    <>
      <span
        className={cn("relative", color && "nova-beta-ni")}
        style={color ? ({ "--c": color } as CSSProperties) : undefined}
      >
        <Icon className="h-5 w-5" />
        {dot ? <span className="nova-th-dot" aria-hidden /> : null}
        {/* Не только цвет: точка отличает «зелёный пункт» от просто активного. */}
        {alert && !badge ? (
          <span className="absolute -right-1 -top-1 h-1.5 w-1.5 rounded-full bg-success motion-safe:animate-pulse" />
        ) : null}
        {badge ? (
          <span className="absolute -right-2 -top-1.5 rounded-full bg-primary px-1 py-0.5 font-mono text-[9px] font-semibold leading-none text-primary-foreground">
            {badge > 9 ? "9+" : badge}
          </span>
        ) : null}
      </span>
      <span className="max-w-full truncate px-0.5">{label}</span>
    </>
  );
  if (to) {
    // Касание приходит раньше клика на ~100 мс — chunk страницы начинает
    // качаться уже тогда: касание пункта панели — намерение перейти (листа
    // под ним нет, тянуть нечего), поэтому без проверок «экономия трафика /
    // человек занят». Наведение и фокус — догадка, с проверками.
    const preload = () => preloadRoute(to);
    return (
      <NavLink
        to={to}
        aria-current={active ? "page" : undefined}
        data-nav-active={active ? "true" : undefined}
        className={className}
        onPointerEnter={preload}
        onPointerDown={() => preloadRoute(to, { intent: true })}
        onFocus={preload}
      >
        {body}
      </NavLink>
    );
  }
  return (
    <button type="button" onClick={onClick} data-nav-active={active ? "true" : undefined} className={className}>
      {body}
    </button>
  );
}

/**
 * Нижняя панель телефона (≤767px). Стоит В ПОТОКЕ flex-колонки AppLayout
 * после <main>, а не fixed: иначе панель массовых действий и итоги стола
 * ложились бы под неё. Показ/скрытие решает AppLayout (полный экран стола,
 * клавиатура); лист «Ещё» и его диалоги тоже живут там — под клавиатурой
 * панель прячется, и всё, что смонтировано внутри неё, пропадало бы вместе
 * с набранным текстом.
 */
export const BottomNav = memo(function BottomNav({
  hidden = false,
  moreOpen = false,
  onMore,
}: {
  /** Спрятать, не размонтируя: клавиатура открывается и закрывается часто. */
  hidden?: boolean;
  moreOpen?: boolean;
  onMore: () => void;
}) {
  const { pathname } = useLocation();
  const { profile } = useAuth();
  const nav = useNavModel();
  const home = nav.home;
  // Своего стола нет — дом это «Столы»: открытый оттуда стол тоже «дома»
  // (слот «Столы» у такого человека занят «Дашбордом», и горело бы «Ещё»).
  const homeActive = isHomeActive(pathname, home) || (pathOnly(home.to) === "/desks" && pathname.startsWith("/page/"));
  const orders = nav.items.find((i) => i.key === "orders");
  const slot = bottomBarSlot(nav);
  // У ОС «/os-desk» сразу уводит на сам стол — `/page/osdesk_{uid}`: кнопка
  // «Стол ОС» горит и там (раньше на своём столе у ОС горело «Ещё»).
  const onMyOsDesk = slot.key === "os-desk" && Boolean(profile?.uid && pathname === `/page/${osDeskId(profile.uid)}`);
  // Чужой стол открывают из «Столов» — там и горит (раньше горело «Ещё»).
  const onOtherDesk = slot.key === DESKS_ITEM_KEY && pathname.startsWith("/page/");
  const slotActive = (pathMatches(pathname, slot.to) || onMyOsDesk || onOtherDesk) && !homeActive;
  const moreActive = !homeActive && !slotActive && !pathMatches(pathname, "/orders");
  // «NOVA Studio»: у менеджера на месте второй кнопки Telegram — его
  // непрочитанное стоит на ней, а не на «Ещё» (лист «Ещё» этот пункт прячет).
  // В Nova слот своего бейджа не несёт — 0.
  const slotBadge = nav.studioMember && slot.key === "telegram" ? (nav.items.find((i) => i.key === "telegram")?.badge ?? 0) : 0;
  // Бейдж «Ещё» — всё непрочитанное, что не видно на трёх других кнопках.
  const moreBadge = nav.badgeTotal - (orders?.badge ?? 0) - slotBadge;

  // «Новый вид (бета)»: пять кнопок из той же модели — Заказы · Мой стол ·
  // Команда · Таблица · Ещё (что есть у роли). «Ещё» открывает лист.
  const uiBeta = useUiBetaMenu();
  const osDeskPath = profile?.uid ? `/page/${osDeskId(profile.uid)}` : null;
  const studio = useStudioMode();
  const betaMain = useMemo(
    () => buildBetaNav(nav, { osDeskPath, studio }).main,
    [nav, osDeskPath, studio]
  );

  // Пунктов бывает больше, чем влезает: активный за краем панель показывает
  // сама — при переходе и когда возвращается после стола на весь экран (там она
  // размонтируется). Двигаем только саму панель: scrollIntoView потянул бы и
  // страницу. Справа место занимает прилипшая «Ещё».
  const barRef = useRef<HTMLElement>(null);
  const tabCount = betaMain.length;
  useLayoutEffect(() => {
    const bar = barRef.current;
    const tab = bar?.querySelector<HTMLElement>('[data-nav-active="true"]');
    const more = bar?.lastElementChild;
    if (hidden || !bar || !tab || !more || tab === more) return;
    const view = bar.getBoundingClientRect();
    const box = tab.getBoundingClientRect();
    const right = view.right - more.getBoundingClientRect().width;
    if (box.left < view.left) bar.scrollLeft -= view.left - box.left;
    else if (box.right > right) bar.scrollLeft += box.right - right;
  }, [pathname, hidden, tabCount]);

  if (betaMain) {
    return (
      <nav
        ref={barRef}
        aria-label="Нижняя панель"
        className={cn(
          "flex min-h-14 shrink-0 overflow-x-auto border-t border-border bg-background pb-[env(safe-area-inset-bottom)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          hidden && "hidden"
        )}
      >
        {betaMain.map((item) =>
          item.key === BETA_KEYS.more ? (
            <Tab
              key={item.key}
              label={item.label}
              icon={item.icon}
              color={BETA_NAV_COLORS[item.key]}
              active={moreOpen || isNavItemActive(item, pathname)}
              badge={uiBeta.hint ? undefined : item.badge}
              dot={uiBeta.hint}
              onClick={onMore}
            />
          ) : (
            <Tab
              key={item.key}
              to={item.to}
              label={item.label}
              icon={item.icon}
              color={BETA_NAV_COLORS[item.key]}
              active={isNavItemActive(item, pathname)}
              alert={item.alert}
              badge={item.badge}
            />
          )
        )}
      </nav>
    );
  }

  return (
    // min-h, а не h: при border-box отступ под home indicator съедал высоту
    // фиксированной панели, и кнопки уезжали под полосу жеста.
    <nav
      aria-label="Нижняя панель"
      className={cn(
        "grid min-h-14 shrink-0 border-t border-border bg-background pb-[env(safe-area-inset-bottom)]",
        orders ? "grid-cols-4" : "grid-cols-3",
        hidden && "hidden"
      )}
    >
      <Tab to={home.to} label={home.label} icon={home.icon} active={homeActive} alert={home.alert} />
      <Tab to={slot.to} label={slot.label} icon={slot.icon} active={slotActive} badge={slotBadge || undefined} />
      {orders ? (
        <Tab to="/orders" label={orders.label} icon={ClipboardList} active={pathMatches(pathname, "/orders")} alert={nav.ordersAlert} />
      ) : null}
      <Tab label="Ещё" icon={Menu} active={moreOpen || moreActive} badge={moreBadge} onClick={onMore} />
    </nav>
  );
});
