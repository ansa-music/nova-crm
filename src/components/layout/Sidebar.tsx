import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type PointerEvent } from "react";
import { NavLink, useLocation, useNavigate } from "react-router";
import {
  Building2,
  Check,
  ChevronDown,
  Eye,
  Moon,
  MoreHorizontal,
  MoreVertical,
  RotateCcw,
  PanelLeft,
  PanelLeftClose,
  PanelLeftDashed,
  Plus,
  Search,
  Settings,
  Sparkles,
  User,
  UserCog,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { useRoleSwitchAction } from "@/components/common/RoleSwitcher";
import { roleLabel, type Role } from "@/types";
import { NotificationBell } from "@/components/layout/NotificationBell";
import { ThemeToggleButton } from "@/components/layout/ThemeToggleButton";
import { CreatePageDialog } from "@/components/pagesnav/CreatePageDialogLazy";
import { CreateWorkspaceDialog } from "@/components/layout/CreateWorkspaceDialogLazy";
import { useAuth } from "@/hooks/useAuth";
import { usePermissions } from "@/hooks/usePermissions";
import { cn } from "@/utils/cn";
import { useUiStore, type SidebarMode } from "@/store/uiStore";
import { useCanHover } from "@/hooks/useMediaQuery";
import { useAccountMenu, useNavModel } from "@/hooks/useNavModel";
import { NAV_SECTIONS_KEY, isNavItemActive, pathMatches, type NavChild, type NavSection } from "@/config/nav";
import { BETA_NAV_COLORS, buildBetaNav } from "@/config/betaNav";
import { osDeskId } from "@/services/osDeskService";
import { useStudioMode } from "@/config/studio";
import { preloadRoute } from "@/config/pageLoaders";
import { useSiteConfig } from "@/config/siteTerms";
import { BrandMark } from "@/components/common/BrandMark";
import { InstallAppIcon } from "@/components/common/InstallApp";

/** Сколько ждать мышь на рейке, прежде чем раскрыть панель поверх стола. */
const PEEK_OPEN_MS = 220;
/** Сколько держать панель после ухода мыши — чтобы не моргала на проходе. */
const PEEK_CLOSE_MS = 180;

/**
 * Активный пункт — плоская заливка `nav-link-active` (index.css): один
 * бирюзовый акцент, без градиента и свечения. Наведение — только лёгкая
 * заливка, без сдвига и без смены цвета текста в акцент: акцентом отмечено
 * «где я сейчас», и наведение не должно с ним спорить.
 *
 * `alert` — «здесь вас ждёт заказ»: пункт горит зелёным (`--success`), пока
 * это правда. Зелёный взят намеренно не акцентный: акцентом подсвечен
 * АКТИВНЫЙ пункт, и «где я сейчас» не должно спорить с «куда надо зайти».
 */
function navActiveClass(active: boolean, collapsed?: boolean, alert?: boolean) {
  if (collapsed) {
    return cn(
      "flex h-10 w-10 items-center justify-center rounded-lg transition-colors duration-200",
      active
        ? "nav-link-active"
        : alert
          ? "bg-success/15 text-success hover:bg-success/25"
          : "text-sidebar-foreground hover:bg-foreground/5"
    );
  }
  // На телефоне (drawer) цель остаётся 44px; 40px — только у мыши (lg — там,
  // где широкое меню вообще бывает в потоке).
  return cn(
    "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-[14px] font-medium transition-colors duration-200 lg:min-h-10",
    active
      ? "nav-link-active"
      : alert
        ? "bg-success/15 text-success hover:bg-success/25"
        : "text-sidebar-foreground hover:bg-foreground/5"
  );
}

/** Три положения меню — одна подпись на кнопку и на пункты выбора. */
const SIDEBAR_MODES: { mode: SidebarMode; icon: LucideIcon; label: string; short: string; hint: string }[] = [
  { mode: "open", icon: PanelLeft, label: "Закреплено открытым", short: "открыто", hint: "Всегда с подписями" },
  {
    mode: "hover",
    icon: PanelLeftDashed,
    label: "Раскрывать при наведении",
    short: "при наведении",
    hint: "Узкое, открывается под мышью поверх стола",
  },
  { mode: "rail", icon: PanelLeftClose, label: "Закреплено узким", short: "узкое", hint: "Только значки, не раскрывается" },
];

function AppNavLink({
  to,
  end,
  icon: Icon,
  label,
  onNavigate,
  activeOn,
  badge,
  collapsed,
  alert,
  hint,
  emphasis,
  title,
  color,
}: {
  to: string;
  end?: boolean;
  icon: LucideIcon;
  label: string;
  onNavigate?: () => void;
  activeOn?: (pathname: string) => boolean;
  badge?: number;
  collapsed?: boolean;
  /** Зелёная подсветка «сюда приехал заказ». */
  alert?: boolean;
  /** Подсказка справа («3 из 8» у «Грок лимита»). */
  hint?: string;
  /** Жирная строка — частая функция. */
  emphasis?: boolean;
  /** Всплывашка с подписью — только у узкого закреплённого меню. */
  title?: string;
  /** «Новый вид (бета)»: цвет раздела — значок в плашке `.nova-beta-ni`. */
  color?: string;
}) {
  const iconEl = (cls: string) => {
    const icon = <Icon className={cls} />;
    return color ? (
      <span className="nova-beta-ni" style={{ "--c": color } as CSSProperties}>
        {icon}
      </span>
    ) : (
      icon
    );
  };
  const { pathname } = useLocation();
  const active = isNavItemActive({ to, end, activeOn }, pathname);
  const preload = () => preloadRoute(to);
  return (
    <NavLink
      to={to}
      end={end}
      // Chunk страницы начинает качаться, пока мышь ещё над пунктом (или
      // фокус пришёл с клавиатуры) — к клику он обычно уже в кэше.
      onPointerEnter={preload}
      onFocus={preload}
      // В рейке подписи нет, но `title` не ставим: при наведении панель и так
      // раскрывается с подписями, а всплывашка браузера легла бы поверх неё.
      aria-label={collapsed ? label : undefined}
      title={title}
      data-nav-active={active ? "true" : undefined}
      onClick={() => onNavigate?.()}
      className={cn(navActiveClass(active, collapsed, alert), emphasis && !active && !collapsed && "font-semibold text-foreground")}
    >
      {collapsed ? (
        <span className="relative">
          {iconEl(cn("h-[18px] w-[18px]", emphasis && !active && "text-foreground"))}
          {badge ? <span className="absolute -right-1 -top-1 h-1.5 w-1.5 rounded-full bg-primary" /> : null}
          {/* Не только цвет: в свёрнутом меню видна одна иконка, и точка
              отличает «зелёный пункт» от просто наведения. */}
          {alert && !badge ? (
            <span className="absolute -right-1 -top-1 h-1.5 w-1.5 rounded-full bg-success motion-safe:animate-pulse" />
          ) : null}
        </span>
      ) : (
        <>
          {iconEl("h-[18px] w-[18px] shrink-0")}
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {hint && !badge ? (
            <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">{hint}</span>
          ) : null}
          {alert && !badge ? (
            <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-success motion-safe:animate-pulse" />
          ) : null}
          {badge ? (
            <span className="ml-auto shrink-0 rounded-full bg-primary px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-primary-foreground">
              {badge > 9 ? "9+" : badge}
            </span>
          ) : null}
        </>
      )}
    </NavLink>
  );
}

function readSectionState(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(NAV_SECTIONS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

/** Подпункт-стол под «Столами»: иконка в цвете обложки + имя, с отступом под текст родителя. */
function DeskSubLink({ child, pathname, onNavigate }: { child: NavChild; pathname: string; onNavigate?: () => void }) {
  const Icon = child.icon;
  const active = pathMatches(pathname, child.to);
  const preload = () => preloadRoute(child.to);
  return (
    <NavLink
      to={child.to}
      onClick={() => onNavigate?.()}
      onPointerEnter={preload}
      onFocus={preload}
      data-nav-active={active ? "true" : undefined}
      className={cn(
        "flex min-h-10 w-full items-center gap-2.5 rounded-lg py-1 pl-[38px] pr-3 text-left text-[13px] transition-colors duration-200 lg:min-h-8",
        active ? "nav-link-active" : "text-sidebar-foreground/85 hover:bg-foreground/5"
      )}
    >
      <Icon className="h-[15px] w-[15px] shrink-0" style={{ color: child.color ? `hsl(${child.color})` : undefined }} />
      <span className="min-w-0 flex-1 truncate">{child.label}</span>
    </NavLink>
  );
}

function NavSections({
  sections,
  collapsed,
  titles = false,
  pathname,
  onNavigate,
}: {
  sections: NavSection[];
  collapsed: boolean;
  /** Узкое закреплённое меню не раскрывается — подписи только всплывашкой. */
  titles?: boolean;
  pathname: string;
  /** Drawer планшета закрывает себя после перехода; меню в потоке — нет. */
  onNavigate?: () => void;
}) {
  const [openState, setOpenState] = useState<Record<string, boolean>>(readSectionState);
  function toggle(key: string, fallback: boolean) {
    setOpenState((prev) => {
      const next = { ...prev, [key]: !(prev[key] ?? fallback) };
      try {
        localStorage.setItem(NAV_SECTIONS_KEY, JSON.stringify(next));
      } catch {
        /* приватное окно — просто не запомним */
      }
      return next;
    });
  }

  return (
    <nav className={cn("relative mb-4 flex shrink-0 flex-col", collapsed ? "gap-1" : "gap-2")} aria-label="Разделы">
      {sections.map((section, index) => {
        const hasActive = section.items.some((i) => isNavItemActive(i, pathname));
        // Секцию с активным пунктом не прячем: человек должен видеть, где он.
        const open = !section.collapsible || hasActive || (openState[section.key] ?? section.defaultOpen ?? true);
        if (collapsed) {
          // В рейке заголовков нет — секции разделяет тонкая черта.
          return (
            <div key={section.key} className="flex flex-col items-center gap-0.5">
              {index > 0 && <span className="my-1 h-px w-6 bg-border" aria-hidden />}
              {section.items.map((item) => (
                <AppNavLink
                  key={item.key}
                  collapsed
                  title={titles ? item.label : undefined}
                  to={item.to}
                  end={item.end}
                  icon={item.icon}
                  label={item.label}
                  activeOn={item.activeOn}
                  alert={item.alert}
                  badge={item.badge}
                  emphasis={item.emphasis}
                  color={BETA_NAV_COLORS[item.key]}
                  onNavigate={onNavigate}
                />
              ))}
            </div>
          );
        }
        return (
          <div key={section.key} className="flex flex-col gap-0.5">
            {section.title &&
              (section.collapsible ? (
                <button
                  type="button"
                  onClick={() => toggle(section.key, section.defaultOpen ?? true)}
                  className="eyebrow flex min-h-8 items-center justify-between px-3 text-muted-foreground/80 hover:text-foreground"
                  aria-expanded={open}
                >
                  {section.title}
                  <ChevronDown className={cn("h-3 w-3 transition-transform", !open && "-rotate-90")} />
                </button>
              ) : (
                <div className="eyebrow flex min-h-8 items-center px-3 text-muted-foreground/80">{section.title}</div>
              ))}
            {open &&
              section.items.map((item) => (
                <div key={item.key} className="flex flex-col gap-0.5">
                  <AppNavLink
                    to={item.to}
                    end={item.end}
                    icon={item.icon}
                    label={item.label}
                    activeOn={item.activeOn}
                    alert={item.alert}
                    badge={item.badge}
                    hint={item.hint}
                    emphasis={item.emphasis}
                    color={BETA_NAV_COLORS[item.key]}
                    onNavigate={onNavigate}
                  />
                  {/* Закреплённые/недавние столы — подпунктами под «Столами».
                      В рейке их нет: пять безымянных иконок там не читаются. */}
                  {item.children?.map((child) => (
                    <DeskSubLink key={child.key} child={child} pathname={pathname} onNavigate={onNavigate} />
                  ))}
                </div>
              ))}
          </div>
        );
      })}
    </nav>
  );
}

/**
 * `memo`: AppLayout перерисовывается на каждую смену адреса, клавиатуру и
 * флаги полноэкранного стола — меню от этого не меняется. Своё оно ловит само:
 * адрес (useLocation), модель навигации и меню аккаунта (контекст).
 */
export const Sidebar = memo(function Sidebar({ mobile, onNavigate }: { mobile?: boolean; onNavigate?: () => void }) {
  const site = useSiteConfig();
  const { profile } = useAuth();
  const permissions = usePermissions();
  const location = useLocation();
  const navigate = useNavigate();
  const sidebarPinned = useUiStore((s) => s.sidebarPinned);
  const sidebarMode = useUiStore((s) => s.sidebarMode);
  const setSidebarMode = useUiStore((s) => s.setSidebarMode);
  const canHover = useCanHover();
  /**
   * Три состояния десктопного меню: закреплено (248px в потоке), рейка (64px)
   * и «подглядывание» — панель 248px ПОВЕРХ стола, пока над ней мышь или пока
   * открыта одна из выпадашек (аккаунт, колокольчик: их содержимое живёт в
   * портале, и pointerleave по панели срабатывает, хотя человек ещё в меню).
   * Мобильный drawer (`mobile`) никогда не свёрнут — у него своя ширина.
   * Пока человек не нажимал «Закрепить/Свернуть» (`null`), умолчание зависит
   * от устройства: без наведения (iPad ≥1024 без мыши) рейка нераскрываема —
   * ни peek, ни `title` у пунктов — поэтому там меню закреплено сразу.
   */
  // Три положения (просьба Nurba 25.09.2026): открыто / раскрывать при
  // наведении / узкое без раскрытия. Старое `sidebarPinned` — до первого
  // выбора в новом переключателе.
  const mode: SidebarMode =
    sidebarMode ?? (sidebarPinned === true ? "open" : sidebarPinned === false ? "hover" : canHover ? "hover" : "open");
  const pinned = mobile ? false : mode === "open";
  /** Узкое закреплено: ни наведение, ни выпадашки панель не раскрывают. */
  const railLocked = !mobile && mode === "rail";
  const [peek, setPeek] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  /** Уведомления открыты из рейки. Панель при этом не раскрываем: у рейки и у
      широкой панели свой колокольчик, и раскрытие снимало бы первый вместе с
      его списком — клик помечал всё прочитанным и ничего не показывал. */
  const [railBellOpen, setRailBellOpen] = useState(false);
  const railBellClosedAt = useRef(0);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const holdOpen = menuOpen || bellOpen || modeMenuOpen;
  /**
   * «Закреплено узким»: панель не раскрывается ни от наведения на пункты, ни
   * от выпадашек — но наведение на нижнюю кнопку «Меню: …» раскрывает ВСЁ меню
   * целиком (просьба Nurba 25.09.2026), пока мышь на панели или открыт выбор.
   */
  const [railPeek, setRailPeek] = useState(false);
  const collapsed = !mobile && !pinned && (railBellOpen || (railLocked ? !(railPeek || modeMenuOpen) : !peek && !holdOpen));
  /** Панель раскрыта поверх стола (не закреплена и не рейка). */
  const peeking = !mobile && !pinned && !collapsed;
  const panelRef = useRef<HTMLDivElement>(null);
  const openTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);
  /** Чем последний раз трогали панель — после закрытия выпадашки оставляем
      её раскрытой только под мышью, чтобы на тач-планшете она не залипала. */
  const lastPointer = useRef<string>("");

  function clearPeekTimers() {
    if (openTimer.current !== null) window.clearTimeout(openTimer.current);
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    openTimer.current = null;
    closeTimer.current = null;
  }
  useEffect(() => clearPeekTimers, []);

  // Раскрытие — ТОЛЬКО для мыши: на таче pointerenter приходит от касания, и
  // панель раскрывалась бы на каждый тап по рейке, перекрывая стол.
  function onPanelPointerEnter(e: PointerEvent<HTMLDivElement>) {
    lastPointer.current = e.pointerType;
    if (mobile || railLocked || e.pointerType !== "mouse") return;
    clearPeekTimers();
    openTimer.current = window.setTimeout(() => setPeek(true), PEEK_OPEN_MS);
  }
  function onPanelPointerLeave(e: PointerEvent<HTMLDivElement>) {
    if (mobile || e.pointerType !== "mouse") return;
    clearPeekTimers();
    closeTimer.current = window.setTimeout(() => {
      setPeek(false);
      setRailPeek(false);
    }, PEEK_CLOSE_MS);
  }
  // Клавиатура: Tab в рейку раскрывает подписи, уход фокуса из панели —
  // сворачивает. `:focus-visible` отличает клавиатуру от клика/тапа по пункту:
  // тап по иконке рейки на планшете тоже ставит фокус, но раскрывать не должен.
  function onPanelFocus(e: FocusEvent<HTMLDivElement>) {
    if (mobile || railLocked || !(e.target instanceof HTMLElement) || !e.target.matches(":focus-visible")) return;
    // Esc закрыл уведомления, и фокус вернулся на колокольчик — это не Tab в меню.
    if (Date.now() - railBellClosedAt.current < 600) return;
    clearPeekTimers();
    setPeek(true);
  }
  function onPanelBlur(e: FocusEvent<HTMLDivElement>) {
    if (mobile) return;
    const next = e.relatedTarget;
    if (next instanceof Node && panelRef.current?.contains(next)) return;
    // Фокус ушёл, но мышь всё ещё на панели (кликнули по пустому месту) —
    // сворачивать под курсором нельзя, pointerleave закроет сам.
    if (panelRef.current?.matches(":hover") && lastPointer.current === "mouse") return;
    setPeek(false);
  }
  /**
   * Выпадашка закрылась: пункт выбрали над порталом (мышь уже вне панели —
   * сворачиваемся) или нажали Esc, не уводя мышь (панель под курсором —
   * остаёмся). `:hover` это и говорит; на таче hover «залипает» после тапа,
   * поэтому верим ему только после мыши.
   */
  function onHoldChange(setter: (open: boolean) => void) {
    return (open: boolean) => {
      setter(open);
      if (open || mobile) return;
      clearPeekTimers();
      setPeek(Boolean(panelRef.current?.matches(":hover")) && lastPointer.current === "mouse");
    };
  }
  const setModeMenu = onHoldChange(setModeMenuOpen);
  const holdRailBell = onHoldChange(setRailBellOpen);
  function onRailBellChange(open: boolean) {
    // Клик быстрее задержки раскрытия: таймер раскрыл бы панель под списком.
    if (open) clearPeekTimers();
    else railBellClosedAt.current = Date.now();
    holdRailBell(open);
  }
  /**
   * «Узкое»: наведение на нижнюю кнопку раскрывает всё меню. Сам список
   * положений открывается только кликом — от наведения он выскакивал сам и
   * мешал (просьба Nurba 25.09.2026).
   */
  function hoverModeButton() {
    if (!railLocked) return;
    clearPeekTimers();
    setRailPeek(true);
  }
  function chooseMode(next: SidebarMode) {
    // Свернуть — сразу, не дожидаясь ухода мыши: человек выбрал и должен
    // увидеть результат.
    clearPeekTimers();
    setPeek(false);
    setRailPeek(false);
    setSidebarMode(next);
  }

  const [createPageOpen, setCreatePageOpen] = useState(false);
  const [createWsOpen, setCreateWsOpen] = useState(false);

  // Секции, гейты по ролям, бейджи и «где дом» — в модели (`useNavModel`);
  // здесь только отрисовка. Пункты аккаунта — оттуда же (`useAccountMenu`),
  // одним списком с листом «Ещё» на телефоне.
  const nav = useNavModel();
  const account = useAccountMenu({
    openCreatePage: () => setCreatePageOpen(true),
    openCreateWorkspace: () => setCreateWsOpen(true),
  });
  // Новый вид — единственный (10.12.2026): пять пунктов из модели (Заказы ·
  // Мой стол · Команда · Таблица · Ещё), остальное — на странице «Ещё».
  const uid = profile?.uid;
  const studio = useStudioMode();
  const switchRole = useRoleSwitchAction();
  const sections: NavSection[] = useMemo(
    () => [{ key: "beta-main", items: buildBetaNav(nav, { osDeskPath: uid ? `/page/${osDeskId(uid)}` : null, studio, sidebarExtras: true }).main }],
    [nav, uid, studio]
  );
  // Меню аккаунта (10.12.2026, «перегружено»): редкое и админское — в
  // подменю «Ещё», workspace и режим доступа — одной строкой с подменю.
  const activeWs = account.workspaces.find((w) => w.active);
  const wsSwitchable = account.workspaces.length > 1 || account.canCreateWorkspace;
  const createWsAction = account.actions.find((a) => a.key === "create-workspace");
  const createPageAction = mobile ? undefined : account.actions.find((a) => a.key === "create-page");
  // Бэкап — на вкладке настроек и в палитре; «Новый стол» — отдельной строкой
  // (частое), «Создать workspace» — в подменю workspace.
  const moreActions = account.actions.filter((a) => a.key !== "backup" && a.key !== "create-page" && a.key !== "create-workspace");
  function goHome() {
    navigate(nav.home.to);
    onNavigate?.();
  }
  function openPalette() {
    window.dispatchEvent(new Event("nova:command-palette"));
    onNavigate?.();
  }

  const modeMeta = SIDEBAR_MODES.find((m) => m.mode === mode) ?? SIDEBAR_MODES[0];
  const ModeIcon = modeMeta.icon;
  const modeLabel = `Меню: ${modeMeta.short}`;

  return (
    <div
      className={cn(
        // z-[45], а не z-40: фейды прокрутки стола (DataTable, absolute z-40)
        // стоят в DOM позже и при равном z ложились поверх раскрытой панели.
        // PageShell постоянного stacking context больше не создаёт (GSAP с
        // его остаточным transform убран): на 150 мс CSS-появления opacity<1
        // даёт свой stacking context, containing block не создаётся. RowCardSheet z-50 и полосы z-[60] остаются выше. `isolate` на main не ставим — это меняло бы наложение
        // всего контента разом ради одного фейда.
        "relative z-[45] shrink-0",
        mobile
          ? "h-full min-h-0 w-full bg-background"
          : // Обёртка держит место в потоке: рейка 64px или закреплённые 248px.
            // Подглядывание её не трогает — стол под панелью не прыгает.
            cn("h-full transition-[width] duration-280 ease-out", pinned ? "w-[248px]" : "w-16")
      )}
    >
      <div
        ref={panelRef}
        onPointerEnter={mobile ? undefined : onPanelPointerEnter}
        onPointerLeave={mobile ? undefined : onPanelPointerLeave}
        onFocusCapture={mobile ? undefined : onPanelFocus}
        onBlurCapture={mobile ? undefined : onPanelBlur}
        className={cn(
          "flex h-full min-h-0 flex-col text-sidebar-foreground",
          // Плоская панель: свой фон и одна линия справа, как перегородка
          // экрана. Без скруглений, стекла и тени — стол начинается встык.
          mobile
            ? "w-full bg-background/95 px-3 py-4"
            : cn(
                "overflow-hidden border-r border-sidebar-border bg-sidebar px-3 py-3 transition-[width] duration-200 ease-out",
                peeking ? "absolute inset-y-0 left-0 z-50 w-[248px]" : "w-full",
                collapsed && "items-center"
              )
        )}
      >
        {collapsed ? (
          <div className="mb-3 flex flex-col items-center gap-1">
            <button
              type="button"
              onClick={goHome}
              aria-label="Главная"
              className="flex h-10 w-10 items-center justify-center rounded-lg font-serif text-[18px] font-medium leading-none text-foreground hover:bg-foreground/5"
            >
              {site.brand ? <BrandMark variant="mark" /> : "N"}
            </button>
            <NotificationBell className="h-10 w-10 rounded-lg" side="right" onOpenChange={onRailBellChange} />
            <ThemeToggleButton />
            {/* Значок установки приложения: во что сворачивается плашка над контентом. */}
            <InstallAppIcon />
          </div>
        ) : (
          <div className="mb-4 flex items-center justify-between gap-2 px-1">
            <button type="button" onClick={goHome} className="flex min-w-0 items-center" title="Главная">
              {site.brand ? (
                <BrandMark />
              ) : (
                <span className="font-serif text-[22px] font-medium leading-none text-foreground">NOVA</span>
              )}
            </button>
            {!mobile && (
              <div className="flex shrink-0 items-center gap-0.5">
                <InstallAppIcon />
                <ThemeToggleButton className="h-9 w-9" />
                <NotificationBell className="rounded-lg" onOpenChange={onHoldChange(setBellOpen)} />
              </div>
            )}
          </div>
        )}

        {/* Подсказка ⌘K — в широкой панели, где есть место для подписи; в
            рейке она была бы ещё одной безымянной иконкой. */}
        {!collapsed && (
          <button
            type="button"
            onClick={openPalette}
            className="mb-3 flex h-9 w-full items-center gap-2 rounded-lg border border-sidebar-border bg-background/60 px-2.5 text-[13px] text-muted-foreground transition-colors duration-200 hover:border-border hover:text-foreground"
          >
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span className="flex-1 truncate text-left">Поиск и переход…</span>
            <kbd className="hidden rounded-sm border border-border px-1.5 py-0.5 font-mono text-[10px] tracking-wide lg:inline">
              Ctrl K
            </kbd>
          </button>
        )}

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-thin">
          <NavSections
            sections={sections}
            collapsed={collapsed}
            titles={railLocked}
            pathname={location.pathname}
            onNavigate={onNavigate}
          />
          {mobile && permissions.canCreatePages && (
            <button
              type="button"
              onClick={() => setCreatePageOpen(true)}
              className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-[14px] font-medium text-sidebar-foreground hover:bg-foreground/5"
            >
              <Plus className="h-[18px] w-[18px] shrink-0" />
              Новый стол
            </button>
          )}
        </div>

        <div className={cn("mt-3 flex flex-col gap-1 border-t border-sidebar-border pt-3", collapsed && "items-center")}>
          {/* Закрепление живёт пунктом внизу, а не кнопкой на ребре панели:
              в рейке ребро перекрыто столом, и круглый шеврон там терялся. */}
          {!mobile && (
            <DropdownMenu modal={false} open={modeMenuOpen} onOpenChange={setModeMenu}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  // «Узкое»: наведение раскрывает всё меню; список — по клику.
                  onPointerEnter={(e) => e.pointerType === "mouse" && hoverModeButton()}
                  aria-label={modeLabel}
                  title={collapsed ? modeLabel : undefined}
                  className={cn(
                    "flex items-center rounded-lg text-sidebar-foreground transition-colors duration-200 hover:bg-foreground/5",
                    collapsed ? "h-10 w-10 justify-center" : "min-h-10 w-full gap-2.5 px-3 text-left text-[13px] font-medium"
                  )}
                >
                  <ModeIcon className="h-[18px] w-[18px] shrink-0" />
                  {!collapsed && <span className="min-w-0 flex-1 truncate">{modeLabel}</span>}
                  {!collapsed && <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                side="top"
                className="z-[330] w-64"
              >
                <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">Как показывать меню</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={mode} onValueChange={(v) => chooseMode(v as SidebarMode)}>
                  {SIDEBAR_MODES.map((m) => (
                    <DropdownMenuRadioItem key={m.mode} value={m.mode} className="items-start py-2">
                      <m.icon className="mr-2 mt-0.5 h-4 w-4 shrink-0" />
                      <span className="flex min-w-0 flex-col">
                        <span className="text-[13px] font-medium">{m.label}</span>
                        <span className="text-[11px] text-muted-foreground">{m.hint}</span>
                      </span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <DropdownMenu modal={false} onOpenChange={onHoldChange(setMenuOpen)}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={collapsed ? (account.simulating ? `Аккаунт · ${account.caption}` : "Аккаунт") : undefined}
                title={account.simulating ? `${account.caption} — сменить в меню аккаунта` : undefined}
                className={cn(
                  "relative flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-foreground/5 lg:min-h-10",
                  collapsed && "h-10 w-10 justify-center px-0 py-0"
                )}
              >
                {profile ? (
                  <span className="relative shrink-0">
                    <MemberAvatar
                      id={profile.uid}
                      name={profile.name}
                      nickname={profile.nickname}
                      photoURL={profile.photoURL}
                      className="h-[34px] w-[34px]"
                    />
                    {account.uiBeta.hint ? (
                      // Тему «Нового вида» ещё не выбирали — розовая пульсирующая точка.
                      <span className="nova-th-dot" aria-hidden />
                    ) : account.unread > 0 ? (
                      <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-primary" />
                    ) : null}
                    {/* Режим другой роли — жёлтая точка вместо плашки на весь экран. */}
                    {account.simulating && (
                      <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-sidebar bg-warning" />
                    )}
                  </span>
                ) : (
                  <Avatar className="h-[34px] w-[34px]">
                    <AvatarFallback>
                      <User className="h-3.5 w-3.5" />
                    </AvatarFallback>
                  </Avatar>
                )}
                {!collapsed && (
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-foreground">{account.name}</span>
                    <span className={cn("block truncate text-[11px]", account.simulating ? "text-warning" : "text-muted-foreground")}>
                      {account.caption}
                    </span>
                  </span>
                )}
                {!collapsed && <MoreVertical className="h-4 w-4 shrink-0 text-muted-foreground" />}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="z-[330] w-60">
              {/* Настройки — первыми: за ними и идут в меню профиля (просьба Nurba 25.09.2026). */}
              <DropdownMenuItem
                onClick={() => {
                  navigate("/settings?tab=profile");
                  onNavigate?.();
                }}
              >
                <UserCog className="h-4 w-4" /> Профиль и пароль
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  navigate("/settings");
                  onNavigate?.();
                }}
              >
                <Settings className="h-4 w-4" /> Настройки
              </DropdownMenuItem>
              {/* Тема — один сегмент «Строгая | Живая»; меню не закрывается, смена видна сразу. */}
              <div className="flex items-center gap-1 px-1 py-1" role="group" aria-label="Тема">
                {account.uiBeta.themes.map((t) => (
                  <DropdownMenuItem
                    key={t.value}
                    role="menuitemradio"
                    aria-checked={t.active}
                    onSelect={(e) => {
                      e.preventDefault();
                      t.select();
                    }}
                    className={cn(
                      "flex-1 justify-center gap-1.5 text-[13px] font-medium",
                      t.active ? "bg-primary/12 text-primary focus:bg-primary/15 focus:text-primary" : "text-muted-foreground"
                    )}
                  >
                    {t.value === "strict" ? <Moon className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
                    {t.label}
                  </DropdownMenuItem>
                ))}
                {account.uiBeta.hint && <span className="nova-th-dot" data-inline aria-hidden />}
              </div>
              <DropdownMenuSeparator />
              {wsSwitchable ? (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger className="gap-2">
                    <Building2 className="h-4 w-4" />
                    <span className="min-w-0 flex-1 truncate">{activeWs?.name ?? "Workspace"}</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="z-[331] w-56">
                    {account.workspaces.map((ws) => (
                      <DropdownMenuItem key={ws.id} onClick={ws.select}>
                        <span className="min-w-0 flex-1 truncate">{ws.name}</span>
                        {ws.active && <Check className="h-3.5 w-3.5 text-primary" />}
                      </DropdownMenuItem>
                    ))}
                    {createWsAction && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => void createWsAction.run()}>
                          <createWsAction.icon className="h-4 w-4" /> {createWsAction.label}
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              ) : activeWs ? (
                <DropdownMenuLabel className="flex items-center gap-2 text-[13px] font-normal text-muted-foreground">
                  <Building2 className="h-4 w-4" />
                  <span className="min-w-0 flex-1 truncate">{activeWs.name}</span>
                </DropdownMenuLabel>
              ) : null}
              {/* «Режим доступа» — только у Owner (как и раньше, по showRoleSwitcher). */}
              {account.showRoleSwitcher && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger className={cn("gap-2", account.simulating && "text-warning")}>
                    <Eye className="h-4 w-4" />
                    <span className="min-w-0 flex-1 truncate">Режим: {roleLabel(account.currentRole)}</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="z-[331] w-56">
                    <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">Смотреть как…</DropdownMenuLabel>
                    <DropdownMenuRadioGroup value={account.currentRole} onValueChange={(v) => void switchRole(v as Role)}>
                      {account.simulatedRoles.map((r) => (
                        <DropdownMenuRadioItem key={r} value={r}>
                          <span className="min-w-0 flex-1">{roleLabel(r)}</span>
                          {r === account.realRole && <span className="text-[10px] text-muted-foreground">реальная</span>}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                    {account.simulating && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => void switchRole(account.realRole)}>
                          <RotateCcw className="h-4 w-4" /> Вернуть реальный режим
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              {createPageAction && (
                <DropdownMenuItem onClick={() => void createPageAction.run()}>
                  <createPageAction.icon className="h-4 w-4" /> {createPageAction.label}
                </DropdownMenuItem>
              )}
              {moreActions.length > 0 ? (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger className="gap-2">
                    <MoreHorizontal className="h-4 w-4" />
                    <span className="flex-1">Ещё</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="z-[331] w-64">
                    {moreActions.map((a) => (
                      <DropdownMenuItem key={a.key} onClick={() => void a.run()}>
                        <a.icon className="h-4 w-4" /> {a.label}
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuItem onClick={() => void account.shortcuts.run()}>
                      <account.shortcuts.icon className="h-4 w-4" /> {account.shortcuts.label}
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              ) : (
                <DropdownMenuItem onClick={() => void account.shortcuts.run()}>
                  <account.shortcuts.icon className="h-4 w-4" /> {account.shortcuts.label}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => void account.signOut.run()} className="text-destructive focus:text-destructive">
                <account.signOut.icon className="h-4 w-4" /> {account.signOut.label}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <CreatePageDialog open={createPageOpen} onOpenChange={setCreatePageOpen} />
        {account.canCreateWorkspace && <CreateWorkspaceDialog open={createWsOpen} onOpenChange={setCreateWsOpen} />}
      </div>
    </div>
  );
});
