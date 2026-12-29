import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { CircleHelp, Copy, ExternalLink, FileSpreadsheet, Link2, Lock, UserRoundSearch, Users, X } from "lucide-react";
import { EmptyState } from "@/components/common/EmptyState";
import { pageChipClass } from "@/components/common/PageHeader";
import { DeskOriginalTotals } from "@/components/ossheet/DeskOriginalTotals";
import { FinClients } from "@/components/ossheet/FinClients";
import { FinDeskSwitch } from "@/components/ossheet/FinDeskSwitch";
import { FinIssuedPanel } from "@/components/ossheet/FinIssuedPanel";
import { MonthSheetsNotice } from "@/components/ossheet/MonthSheetsNotice";
import { OsSheetGrid } from "@/components/ossheet/OsSheetGrid";
import { OsSheetSetupDialog } from "@/components/ossheet/OsSheetSetupDialog";
import { SheetNamesDialog } from "@/components/ossheet/SheetNamesDialog";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useFinIssue } from "@/hooks/useCurrentPeriodKey";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { refreshDeskOriginal, setDeskOriginalOn, sheetNameErrorText } from "@/services/deskOriginalService";
import { currentMonthKey } from "@/services/monthTabService";
import { subscribeLiveOrdersFeed } from "@/services/orderStore";
import type { OsSheetSnapshot } from "@/services/osSheetService";
import { copyText } from "@/services/promptService";
import type { WorkOrderSheetSource, WorkspaceMember, WorkspacePage } from "@/types";
import { cn } from "@/utils/cn";
import { formatDate, timeAgo } from "@/utils/date";
import {
  deskOriginalCash,
  fitForPhone,
  isUpsellSheet,
  monthWord,
  monthWordOf,
  newestMonthSheets,
  personColumnTitle,
  pickOriginalTab,
  sheetMonth,
  sheetRank,
  sheetRowsWord,
  type DeskOriginalKind,
  type DeskOriginalState,
} from "@/utils/deskOriginal";
import { buildFinDesk, type FinDeskView, type FinFilter } from "@/utils/finDesk";
import { findFinItem, finIssueItems, isIssuable, type FinIssueItem } from "@/utils/finIssue";
import { OS_SHEET_IDLE, osSheetAliveAt, osSheetLink, osSheetWaitText } from "@/utils/osSheet";
import { personLabel } from "@/utils/peopleDesks";

/** Правок у «Финстола» нет — сетке отдаём пустой снимок. */
const NO_EDITS: OsSheetSnapshot = { state: OS_SHEET_IDLE, edits: [] };
const noEdit = () => undefined;
/** Кнопка под палец. */
const TOUCH = "[@media(pointer:coarse)]:h-11";

const VIEWS: { value: FinDeskView; label: string; attrs: { "data-fin-view-btn": FinDeskView } }[] = [
  { value: "clients", label: "Клиенты", attrs: { "data-fin-view-btn": "clients" } },
  { value: "sheets", label: "Листы", attrs: { "data-fin-view-btn": "sheets" } },
];

const HINT_START = "Одна строка — один клиент. «Новый» — заказ этого месяца, «Остаток» — заказ прошлых месяцев, «Апсейл» — допродажа. Нажмите на клиента — увидите, из чего сложилась сумма. Это Google-таблица, здесь только смотрим";
const HINTS: Record<DeskOriginalKind, string> = {
  tech: `${HINT_START}: работаем в «Своей». Статусы там и здесь отдельные.`,
  os: `${HINT_START}: исправить можно в ней самой, в Google. Статусы в «Своей» отдельные.`,
};

/** Стол ведут только по таблице: «Своей» рядом нет. */
const ONLY_HINTS: Record<DeskOriginalKind, string> = {
  tech: `${HINT_START}: ведёт её ОС. Что-то не так — скажите ему.`,
  os: `${HINT_START}: исправить можно в ней самой, в Google.`,
};

// У стола, который ведут только по таблице, подсказка другая — показываем и тем, кто прежнюю закрыл.
const hintKey = (uid: string, only: boolean) => `nova:fin-desk-hint:${only ? "only:" : ""}${uid}`;

function hintSeen(uid: string, only: boolean): boolean {
  try {
    return localStorage.getItem(hintKey(uid, only)) !== null;
  } catch {
    return false;
  }
}

function rememberHint(uid: string, only: boolean) {
  try {
    localStorage.setItem(hintKey(uid, only), "1");
  } catch {
    /* хранилище закрыто — подсказка просто покажется ещё раз */
  }
}

/** Заказов не показать, и сами они не придут. Где есть «Своя», «Финстол» такому человеку просто не открывается. */
type Closed = "hidden" | "missing" | "denied" | "off" | "unconnected";

function closedWhy(state: DeskOriginalState, sumsClosed: boolean, isOwner: boolean): Closed | null {
  if (sumsClosed) return "hidden";
  if (state.status === "missing") return "missing";
  if (state.status !== "ready") return null;
  if (!state.allowed) return "denied";
  // Выключенный «Финстол» база отдаёт без признака «подключена».
  if (!state.connected) return isOwner ? null : state.off ? "off" : "unconnected";
  return state.amountsHidden ? "hidden" : null;
}

/** Сделки, чей заказ сейчас на «Заказах»: этот поток и так слушает всё приложение. */
function useLiveSources(ws: string, on: boolean): WorkOrderSheetSource[] {
  const [live, setLive] = useState<WorkOrderSheetSource[]>([]);
  useEffect(() => {
    if (!on) return;
    return subscribeLiveOrdersFeed(ws, (orders) => {
      const next = orders.flatMap((o) => (o.sheetSource ? [o.sheetSource] : []));
      // Поток звенит на каждый отклик — список клиентов из-за этого не перерисовываем.
      setLive((prev) => (prev.length === next.length && prev.every((s, i) => s.key === next[i].key) ? prev : next));
    });
  }, [ws, on]);
  return live;
}

const NO_ITEMS: FinIssueItem[] = [];

function useNow(stepMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), stepMs);
    return () => clearInterval(t);
  }, [stepMs]);
  return now;
}

/**
 * «Финстол» на столе (просьбы 23–24.12.2026): вместо таблицы Nova — Google-
 * таблица ОС, где стоят только заказы человека этого стола. «Клиенты» — одна
 * строка на клиента, «Листы» — как в самой таблице. Чужие строки отсекает база
 * (20261070_desk_original.sql). ТОЛЬКО ПРОСМОТР у всех, и у Owner тоже:
 * «оригинал никто не может менять».
 *
 * `only` — месяц ведут только по таблице: другого вида у стола нет. Пустой
 * экран тут значил бы «работы нет», поэтому на каждое «показать нечего» —
 * причина и что делать.
 */
export function DeskOriginalView({
  page,
  uid,
  state: received,
  only,
  pastSince,
  tab: chosen,
  onTab,
  view,
  onView,
  deskTabName,
  isOwnDesk,
  isLead,
  isOwner,
  ownerInDisguise,
  amountsHidden,
  members,
  guest = false,
  barSlot = null,
}: {
  page: WorkspacePage;
  uid: string;
  state: DeskOriginalState;
  only: boolean;
  /** «января» — с какого месяца столы ведут по таблице; null — «Прошлых месяцев» у стола нет. */
  pastSince: string | null;
  tab: string | null;
  onTab: (name: string) => void;
  view: FinDeskView;
  onView: (view: FinDeskView) => void;
  /** Месяц, открытый на столе, — с него начинаются и «Листы». */
  deskTabName: string | null;
  isOwnDesk: boolean;
  isLead: boolean;
  isOwner: boolean;
  /** Owner смотрит сайт под другой ролью — подключать таблицу ему надо из своей. */
  ownerInDisguise: boolean;
  /** В компании включено «Скрыть суммы» — тогда «Финстол» только у руководства. */
  amountsHidden: boolean;
  members: WorkspaceMember[];
  /** Раздел «Финстолы»: стол чужой, и кроме просмотра тут ничего нет — ни выдачи, ни советов, где исправить. */
  guest?: boolean;
  /** Место слева от больших «Своя | Финстол»: туда встаёт строка управления, чтобы не занимать свою. */
  barSlot?: HTMLElement | null;
}) {
  const ws = page.workspaceId;
  const navigate = useNavigate();
  const now = useNow();
  const phone = useIsMobile();
  const [setupOpen, setSetupOpen] = useState(false);
  const [namesOpen, setNamesOpen] = useState(false);
  const closed = only ? closedWhy(received, amountsHidden && !isLead, isOwner) : null;
  // Закрылось при открытом столе — прежних листов на экране не оставляем.
  const state = closed && received.tabs ? { ...received, tabs: null, names: [] } : received;
  const lead = isLead && state.lead;
  const all = state.tabs ?? [];
  // Лист без столбца с именами человеку ничего не скажет; руководству — видно, что он передаётся зря.
  const own = all.filter((t) => t.sheet);
  const tabs = lead || own.length === 0 ? all : own;
  const known = state.names.length > 0;
  const tab = pickOriginalTab(tabs, chosen, deskTabName);
  const sheet = useMemo(() => (tab?.sheet && phone ? fitForPhone(tab.sheet) : (tab?.sheet ?? null)), [tab, phone]);
  const cash = useMemo(() => deskOriginalCash(state.tabs), [state.tabs]);
  // Листы целиком, те же, что у `cash`: отбери мы свои — сумма клиентов разошлась бы со «Всего».
  const desk = useMemo(() => buildFinDesk(state.tabs, state.kind), [state.tabs, state.kind]);
  const clientsView = view === "clients";
  // Отбор, поиск и раскрытые карточки — здесь, а не в списке: он снимается с экрана на время «Листов».
  const [filter, setFilter] = useState<FinFilter>("all");
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const toggleClient = useCallback((key: string) => {
    setOpened((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);
  const [hint, setHint] = useState(() => !hintSeen(uid, only));
  const closeHint = () => {
    rememberHint(uid, only);
    setHint(false);
  };
  // Заказы выбирают отсюда и до месяца «только Финстол».
  const issuing = useFinIssue() && Boolean(page.osDesk) && !guest;
  const items = useMemo(() => (only || issuing ? finIssueItems(desk) : NO_ITEMS), [only, issuing, desk]);
  // Таблица не прочиталась (и пока пробуем снова) или ещё не подключена: сделок не видно, а выданный заказ показать надо.
  const unseen = Boolean(closed) || (!state.tabs && (state.status === "ready" ? !state.connected : state.checkedAt > 0));
  // Выставить на «Заказы» — свою сделку ОС, а руководство — и чужую.
  const canIssue = issuing && (isOwnDesk || isLead);
  const live = useLiveSources(ws, canIssue);
  const issue = useMemo(
    () =>
      canIssue
        ? {
            free: new Set(items.filter(isIssuable).map((i) => i.source.key)),
            live: new Set(live.map((source) => findFinItem(items, source)?.source.key ?? source.key)),
            // Ключ — в состоянии перехода: в адресе остались бы имя и номер клиента.
            onIssue: (key: string) => navigate("/orders", { state: { finIssue: key } }),
          }
        : null,
    [canIssue, items, live, navigate]
  );
  const person = members.find((m) => m.uid === state.person) ?? null;
  const personName = person ? personLabel(person) : null;
  const columnName = state.kind === "os" ? "ОС" : "технаря";
  const columnWord = `столбце ${columnName}`;
  // Выбранная ячейка — под таблицей целиком: длинный текст в клетку не влезает,
  // а подсказки по наведению на телефоне нет.
  const [cell, setCell] = useState<{ tab: string; r: number; c: number } | null>(null);
  useEffect(() => {
    if (clientsView) setCell(null);
  }, [clientsView]);
  const cellText = !clientsView && cell && sheet && cell.tab === sheet.meta.name && cell.r > 0 ? (sheet.rows[cell.r]?.cells[cell.c] ?? "").trim() : "";
  const cellTitle = cellText && cell ? (sheet?.rows[0]?.cells[cell.c] ?? "").trim() : "";
  const refresh = () => void refreshDeskOriginal(uid, ws, page.id);
  const [switching, setSwitching] = useState<boolean | null>(null);
  const on = switching ?? !state.off;
  const switchAll = async (next: boolean) => {
    setSwitching(next);
    try {
      await setDeskOriginalOn(uid, ws, page.id, next);
      toast.success(
        !next
          ? only
            ? "«Финстол» выключен — заказы на столах видите только вы"
            : "«Финстол» выключен — переключатель видите только вы"
          : amountsHidden
            ? "«Финстол» включён — пока суммы скрыты, его видит только руководство"
            : state.pushedAt === null
              ? `«Финстол» включён — ${only ? "заказы появятся" : "переключатель появится"}, когда таблица передаст листы`
              : "«Финстол» включён на всех столах"
      );
    } catch (error) {
      toast.error(sheetNameErrorText(error, "Не получилось переключить. Проверьте связь и попробуйте ещё раз."));
    } finally {
      setSwitching(null);
    }
  };

  let body: ReactNode;
  if (closed) {
    body = (
      <ClosedStub
        why={closed}
        foreignOs={Boolean(page.osDesk) && !isOwnDesk}
        own={isOwnDesk}
        guest={guest}
        ownerInDisguise={ownerInDisguise}
        action={
          closed === "denied" || closed === "missing" ? (
            <Button variant="outline" className={TOUCH} onClick={refresh}>
              Проверить ещё раз
            </Button>
          ) : undefined
        }
      />
    );
  } else if (state.status === "error" && !state.tabs) {
    body = (
      <Alert
        tone="error"
        title="Финстол не загрузился"
        action={
          <Button size="sm" variant="outline" className={TOUCH} onClick={refresh}>
            Повторить
          </Button>
        }
      >
        Проверьте связь и попробуйте ещё раз.
      </Alert>
    );
  } else if (state.status === "ready" && !state.connected) {
    body = (
      <EmptyState
        bordered
        icon={<FileSpreadsheet />}
        title="Google-таблица ещё не подключена"
        description={
          only
            ? "Подключите её один раз — и каждый увидит на столе свои заказы."
            : "Подключите её один раз — и у каждого на столе появится «Финстол» с его заказами."
        }
        action={
          <Button className={TOUCH} onClick={() => setSetupOpen(true)}>
            <Link2 className="h-4 w-4" />
            Подключить таблицу
          </Button>
        }
      />
    );
  } else if (state.tabs === null) {
    body = (
      <div className="flex flex-col gap-3" aria-label="Загрузка">
        <Skeleton className="h-8 w-72 max-w-full" />
        <Skeleton className="h-80 rounded-xl" />
      </div>
    );
  } else if (!tab) {
    const wait = osSheetWaitText(state, isOwner, now);
    body = (
      <EmptyState
        bordered
        icon={<FileSpreadsheet />}
        title={wait.title}
        description={ownerInDisguise ? `${wait.text} Вы сейчас смотрите под другой ролью — вернитесь в роль Owner, и здесь появится «Подключение».` : wait.text}
        action={
          isOwner ? (
            <Button variant="outline" className={TOUCH} onClick={() => setSetupOpen(true)}>
              <Link2 className="h-4 w-4" />
              Подключение
            </Button>
          ) : undefined
        }
      />
    );
  } else if (!known && only && !pastSince && state.person && state.kind === "tech") {
    // Новый технарь: в таблице его ещё нет ни в одной строке — это не поломка.
    body = (
      <EmptyState
        bordered
        icon={<Users />}
        title={isOwnDesk ? "Ваших заказов в таблице пока нет" : `${personName ?? "У этого человека"}: заказов в таблице пока нет`}
        description={`Появятся сами, когда ОС впишет ${isOwnDesk ? "ваш ник" : "ник"} в столбец технаря. ${
          lead ? "В таблице он записан иначе — выберите имя." : "Уже вписал, а здесь пусто — попросите руководство связать имена: «Финстол» → «Кто есть кто»."
        }`}
        action={
          lead ? (
            <Button variant="outline" className={TOUCH} onClick={() => setNamesOpen(true)}>
              <UserRoundSearch className="h-4 w-4" />
              Выбрать имя
            </Button>
          ) : undefined
        }
      />
    );
  } else if (!known) {
    body = (
      <EmptyState
        bordered
        icon={<UserRoundSearch />}
        title={isOwnDesk ? "Вас пока не узнали в таблице" : personName ? `${personName}: имя в таблице пока не найдено` : "Имя этого человека в таблице пока не найдено"}
        description={
          !state.person
            ? "У стола нет ответственного — непонятно, чьи заказы показывать."
            : lead
              ? `Ни одно имя в ${columnWord} не совпало с ником. Выберите имя один раз — заказы появятся сразу.`
              : `${isOwnDesk ? "Ваш ник" : "Ник"} в Nova не совпал с именем в ${columnWord}.${guest ? "" : " Попросите руководство связать их: «Финстол» → «Кто есть кто»."}`
        }
        action={
          lead && state.person ? (
            <Button className={TOUCH} onClick={() => setNamesOpen(true)}>
              <UserRoundSearch className="h-4 w-4" />
              Выбрать имя
            </Button>
          ) : undefined
        }
      />
    );
  } else if (clientsView) {
    body =
      desk.clients.length > 0 ? null : (
        <EmptyState
          bordered
          icon={<Users />}
          title={isOwnDesk ? "Ваших клиентов в таблице пока нет" : `Клиентов в таблице пока нет${personName ? ` (${personName})` : ""}`}
          description="Появятся сами, когда ник впишут в таблицу."
        />
      );
  } else if (!sheet) {
    body = (
      <EmptyState
        bordered
        icon={<FileSpreadsheet />}
        title={`На листе «${tab.name}» нет столбца ${columnName}`}
        description="Без него не понять, чьи это заказы, — поэтому лист здесь не показывается."
      />
    );
  } else if (tab.count === 0) {
    body = (
      <EmptyState
        bordered
        icon={<FileSpreadsheet />}
        title={
          isOwnDesk
            ? `На этом листе нет ваших ${isUpsellSheet(tab.name) ? "апсейлов" : "заказов"}`
            : `На этом листе нет ${isUpsellSheet(tab.name) ? "апсейлов" : "заказов"}${personName ? ` (${personName})` : ""}`
        }
        description={`Ищем в столбце «${personColumnTitle(sheet, state.kind)}»: ${state.names.map((n) => `«${n}»`).join(", ")}.`}
      />
    );
  } else {
    body = (
      <OsSheetGrid
        key={tab.name}
        tab={sheet}
        snap={NO_EDITS}
        canEdit={false}
        onEdit={noEdit}
        onSelect={(at) => setCell(at && { tab: tab.name, ...at })}
        className="max-h-none min-h-0 shrink"
      />
    );
  }

  const link = osSheetLink(state, now);
  const aliveAt = osSheetAliveAt(state);
  const seen = state.pushedAt;
  // Листы пришли, и понятно, чьи они: есть что показывать в обоих видах.
  const named = known && tabs.length > 0;
  const noColumn = lead && clientsView && named ? all.filter((t) => !t.sheet) : [];
  // 1-го числа листов нового месяца может ещё не быть. «Остатки до Января» заводят раньше — по ним не судим.
  const month = Number(currentMonthKey(now).slice(5));
  const [orderSheet] = newestMonthSheets(all.map((t) => t.name).filter((name) => sheetRank(name) === 0), month);
  const noMonth =
    only && named && orderSheet && sheetMonth(orderSheet) !== month ? (
      <Alert
        tone="info"
        className="shrink-0"
        title={`Листов ${monthWordOf(month)} в таблице пока нет — показан ${monthWord(sheetMonth(orderSheet))}`}
        data-fin-no-month
      />
    ) : null;

  const bar = tabs.length > 0 && (
    <div className={cn("flex shrink-0 flex-wrap gap-x-3 gap-y-2", barSlot ? "w-full items-center" : "items-start lg:flex-nowrap")} data-fin-bar>
      <div className={barSlot ? "contents" : "flex min-w-0 max-w-full flex-1 flex-wrap items-center gap-x-3 gap-y-2 max-lg:basis-full"}>
        {known && <FinDeskSwitch label="Что показывать" value={view} options={VIEWS} onChange={onView} attrs={{ "data-fin-views": "" }} />}
        {/* Места мало — переносится текст внутри, а не «?» один на новую строку. На телефоне обёртки нет: «?» стоит у переключателя. */}
        <div className={barSlot ? "contents" : "max-sm:contents sm:flex sm:min-w-0 sm:flex-1 sm:items-center sm:gap-x-3"}>
          <p
            className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground max-sm:order-last max-sm:basis-full"
            data-desk-original-status
          >
            <span
              className={cn("inline-block h-2 w-2 shrink-0 rounded-full", link !== "ok" || state.stale ? "bg-warning" : "bg-success")}
              aria-hidden
            />
            {state.stale ? (
              <span>Нет связи — показываем то, что пришло раньше</span>
            ) : link === "silent" && aliveAt ? (
              <span>Таблица не выходит на связь: {timeAgo(aliveAt)}</span>
            ) : link === "stuck" && state.seenAt ? (
              <span>Листы не обновляются: последняя передача {timeAgo(state.seenAt)}</span>
            ) : seen ? (
              <span title={formatDate(seen)}>Таблица менялась {timeAgo(Math.min(seen, now))}</span>
            ) : (
              <span>Обновляется само</span>
            )}
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1">
              <Lock className="h-3 w-3" aria-hidden />
              только просмотр
            </span>
            {!clientsView && known && tab?.sheet && tab.count > 0 && (
              <>
                <span aria-hidden>·</span>
                <span>
                  {sheetRowsWord(tab.name, tab.count)}, имя в таблице: {state.names.join(", ")}
                </span>
              </>
            )}
          </p>
          {clientsView && known && (
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 shrink-0 text-muted-foreground"
              aria-label="Как читать"
              title="Как читать"
              aria-expanded={hint}
              onClick={hint ? closeHint : () => setHint(true)}
            >
              <CircleHelp className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
      {lead && (
        <div className={cn("flex shrink-0 items-center gap-1.5", barSlot && "ml-auto")}>
          <Button size="sm" variant="ghost" className={TOUCH} onClick={() => setNamesOpen(true)}>
            <UserRoundSearch className="h-4 w-4" />
            Кто есть кто
          </Button>
          {state.source && (
            <a
              href={`https://docs.google.com/spreadsheets/d/${state.source}/edit${tab?.gid != null ? `#gid=${tab.gid}` : ""}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs hover:bg-accent [@media(pointer:coarse)]:min-h-11"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              В Google Таблицах
            </a>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div
      // Прокручивается и целиком: на телефоне полосы сверху и итоги снизу иначе сплющили бы список или сетку.
      className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overflow-x-hidden px-3 pb-3 pt-1 sm:px-4"
      data-desk-original
      data-fin-view={view}
    >
      {isOwner && state.status === "ready" && state.connected && (
        <div
          className={cn(
            "flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 sm:flex-nowrap",
            on ? "border-border" : "border-warning/40 bg-warning/10"
          )}
          data-desk-original-switch
        >
          <label className="flex min-h-8 cursor-pointer items-center gap-2.5 text-sm font-medium [@media(pointer:coarse)]:min-h-11">
            <Switch checked={on} disabled={switching !== null} onCheckedChange={(v) => void switchAll(v)} />
            «Финстол» на столах
          </label>
          <p className="min-w-0 flex-1 text-xs text-muted-foreground max-sm:order-last max-sm:basis-full">
            {!on
              ? only
                ? "Выключен: на столах вместо заказов — «Финстол выключен», видите их только вы."
                : "Выключен: переключателя ни у кого нет, вид открыт только вам."
              : amountsHidden
                ? "Включён, но в компании скрыты суммы — сейчас «Финстол» видит только руководство."
                : state.pushedAt === null
                  ? `Включён: ${only ? "заказы появятся" : "переключатель появится"} у всех, когда таблица передаст первые листы.`
                  : only
                    ? "Включён: каждый видит на столе свои заказы."
                    : "Включён: каждый видит переключатель и своих клиентов."}
          </p>
          {/* Всегда на виду: в плашке месяца кнопка пропадала вместе с плашкой (жалоба 23.12.2026). */}
          <Button
            size="sm"
            variant="outline"
            className={cn("ml-auto shrink-0", TOUCH)}
            onClick={() => setSetupOpen(true)}
            data-desk-original-setup
          >
            <Link2 className="h-4 w-4 max-sm:hidden" />
            Подключение
          </Button>
        </div>
      )}
      {barSlot && bar ? createPortal(bar, barSlot) : bar}
      {isOwner ? (
        <MonthSheetsNotice key={ws} workspaceId={ws} shown={all.map((t) => t.name)} setupOpen={setupOpen} onSetup={() => setSetupOpen(true)}>
          {noMonth}
        </MonthSheetsNotice>
      ) : (
        noMonth
      )}
      {clientsView && named && hint && (
        <Alert
          tone="info"
          // На телефоне кнопка — под текстом: рядом она сжимала бы его в узкий столбик.
          className="shrink-0 max-sm:flex-wrap max-sm:[&>:last-child]:w-full max-sm:[&>:last-child]:justify-end"
          action={
            <Button size="sm" variant="outline" className={TOUCH} onClick={closeHint}>
              Понятно
            </Button>
          }
          data-fin-hint
        >
          {guest ? `${HINT_START}.` : (only ? ONLY_HINTS : HINTS)[state.kind]}
          {only && pastSince && ` Заказы до ${pastSince} — «⋯» → «Прошлые месяцы».`}
        </Alert>
      )}
      {noColumn.length > 0 && (
        <div className="shrink-0 text-xs text-muted-foreground">
          {noColumn.map((t) => (
            <p key={t.name}>
              Не учтён лист «{t.name}»: нет столбца {columnName}
            </p>
          ))}
        </div>
      )}
      {!clientsView && named && (
        <div
          className="-mx-3 flex min-w-0 max-w-[calc(100%+1.5rem)] shrink-0 items-center gap-1.5 overflow-x-auto px-3 max-sm:w-[calc(100%+1.5rem)] sm:mx-0 sm:flex-wrap sm:px-0"
          role="tablist"
          aria-label="Листы таблицы"
        >
          {tabs.map((t) => (
            <button
              key={t.name}
              type="button"
              role="tab"
              aria-selected={t.name === tab?.name}
              className={cn(pageChipClass(t.name === tab?.name), "shrink-0 whitespace-nowrap")}
              onClick={() => onTab(t.name)}
            >
              {t.name}
              {t.sheet && <span className="tabular-nums opacity-60">{t.count}</span>}
            </button>
          ))}
        </div>
      )}
      {/* Технарю выданный заказ показываем и тогда, когда таблица ему закрыта: другого места у заказа нет. */}
      {((only && !guest) || issuing) && closed !== "denied" && (
        <FinIssuedPanel
          page={page}
          kind={page.osDesk ? "os" : "tech"}
          items={state.tabs ? items : unseen && !page.osDesk ? NO_ITEMS : null}
          sheetClosed={unseen}
        />
      )}
      {body === null ? (
        // Прямым ребёнком корня: в обёртке с прокруткой список не сжался бы, и итоги ушли бы за край.
        <FinClients desk={desk} kind={state.kind} filter={filter} onFilter={setFilter} query={query} onQuery={setQuery} opened={opened} onToggle={toggleClient} only={only} pastSince={pastSince} issue={issue} />
      ) : (
        // Заказов мало — итоги стоят сразу под ними, а не у нижнего края экрана.
        <div
          className={cn(
            "flex flex-col items-stretch",
            clientsView ? "shrink-0" : cn("min-h-0 overflow-y-auto", (tab?.count ?? 0) > 6 && "max-sm:min-h-60"),
            !(known && cash) && (clientsView ? "grow" : "flex-1")
          )}
        >
          {body}
        </div>
      )}
      {known && cash && <DeskOriginalTotals cash={cash} current={clientsView ? null : (tab?.name ?? null)} collapsible={clientsView && phone} />}
      {cellText && (
        <div className="flex shrink-0 items-start gap-2 rounded-lg border border-border bg-card px-3 py-2" data-desk-original-cell>
          <div className="min-w-0 flex-1">
            {cellTitle && <p className="text-xs text-muted-foreground">{cellTitle}</p>}
            <p className="max-h-28 select-text overflow-y-auto whitespace-pre-wrap break-words text-sm">{cellText}</p>
          </div>
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8 shrink-0"
            aria-label="Скопировать"
            title="Скопировать"
            onClick={() => void copyText(cellText).then((ok) => (ok ? toast.success("Скопировано") : toast.error("Не удалось скопировать")))}
          >
            <Copy className="h-4 w-4" />
          </Button>
          <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label="Закрыть" title="Закрыть" onClick={() => setCell(null)}>
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}
      {isOwner && <OsSheetSetupDialog workspaceId={ws} open={setupOpen} onOpenChange={setSetupOpen} />}
      {lead && (
        <SheetNamesDialog
          workspaceId={ws}
          kind={state.kind}
          open={namesOpen}
          onOpenChange={setNamesOpen}
          members={members}
          deskUid={state.person}
          deskMatched={known}
          onChanged={refresh}
        />
      )}
    </div>
  );
}

const CLOSED_TITLES: Record<Closed, string> = {
  hidden: "Суммы скрыты",
  missing: "Финстол ещё не настроен",
  denied: "Заказы этого стола вам не открыты",
  off: "Финстол выключен",
  unconnected: "Google-таблица ещё не подключена",
};

function ClosedStub({
  why,
  foreignOs,
  own,
  guest,
  ownerInDisguise,
  action,
}: {
  why: Closed;
  /** Чужой стол ОС — его видят не все. */
  foreignOs: boolean;
  /** Свой стол: права на него доходят до базы не сразу. */
  own: boolean;
  guest: boolean;
  ownerInDisguise: boolean;
  action?: ReactNode;
}) {
  const texts: Record<Closed, string> = {
    hidden: "Пока в компании скрыты суммы, заказы из таблицы видит только руководство. Откроют суммы — появятся здесь сами.",
    missing: "База ещё не обновлена — это делает Owner. Заказы появятся здесь сами.",
    denied: guest
      ? "Откройте другой Финстол или обновите страницу."
      : foreignOs
      ? "Стол ОС видят он сам, другие ОС и руководство."
      : own
        ? "Доступ к столу ещё не дошёл до базы. Через пару минут то же самое — напишите Owner или Тимлиду."
        : "Нынешние заказы этого стола вам не открыты. Нужны — попросите Owner или Тимлида.",
    off: "Owner выключил его на столах. Включит — заказы появятся здесь сами.",
    unconnected: "Подключает её Owner — после этого заказы появятся здесь сами.",
  };
  return (
    <div data-fin-closed={why}>
      <EmptyState
        bordered
        icon={why === "hidden" || why === "denied" ? <Lock /> : <FileSpreadsheet />}
        title={CLOSED_TITLES[why]}
        description={ownerInDisguise ? `${texts[why]} Вы сейчас смотрите под другой ролью — вернитесь в роль Owner.` : texts[why]}
        action={action}
      />
    </div>
  );
}
