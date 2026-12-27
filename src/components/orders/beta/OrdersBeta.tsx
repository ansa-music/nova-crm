import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { Ban, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/sonner";
import { OrdersNotifyBanner } from "@/components/common/BrowserNotifySetting";
import { cn } from "@/utils/cn";
import { firestoreErrorText } from "@/utils/dbError";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { useTopbarTitle } from "@/hooks/useNavModel";
import { isHistoryOrderStatus } from "@/services/orderService";
import type { WorkOrder } from "@/types";
import type { OrdersBetaModel } from "./types";
import { OrderSteps } from "./OrderSteps";
import { OrderCard } from "./OrderCard";
import { OrderDetailsSheet } from "./OrderDetailsSheet";
import { BackToTop } from "./BackToTop";
import { ChancesButton } from "./ChancesPanel";
import { CANCELLED_EMOJI } from "./orderBits";
import "./orders-beta.css";

/** Картинка пустого шага — цвета из токенов темы. */
function EmptyArt() {
  return (
    <svg className="ob-empty-art" viewBox="0 0 160 120" width="150" height="112" aria-hidden>
      <ellipse cx="80" cy="108" rx="54" ry="6" fill="hsl(var(--muted))" />
      <rect x="38" y="44" width="84" height="58" rx="12" fill="hsl(var(--primary) / 0.12)" stroke="hsl(var(--primary))" strokeWidth="2" />
      <path d="M38 62h84" stroke="hsl(var(--primary))" strokeWidth="2" />
      <path d="M80 90c-7-4.5-11-8-11-12a5.5 5.5 0 0 1 11-2 5.5 5.5 0 0 1 11 2c0 4-4 7.5-11 12z" fill="hsl(var(--primary))" />
      <path d="M28 24l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="hsl(var(--warning))" />
      <path d="M130 18l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="hsl(var(--success))" />
      <circle cx="120" cy="44" r="3.5" fill="hsl(var(--success))" />
    </svg>
  );
}

/**
 * «Заказы» — новый вид (бета). Шаги-счётчики, компактные карточки, панель
 * заказа. Данные, права и действия приходят из `OrdersPage` (`model`) — те же,
 * что у прежнего вида; окна выдачи, правки и барабан рисует страница.
 */
export function OrdersBeta({ model }: { model: OrdersBetaModel }) {
  const { tab, setTab, counts, visible, sectionTitle, canIssue } = model;
  const [openId, setOpenId] = useState<string | null>(null);
  /** Последний виденный снимок открытого заказа: заказ мог уйти из живого списка (в стол, отменён). */
  const [snapshot, setSnapshot] = useState<WorkOrder | null>(null);

  const liveOpen = useMemo(() => (openId ? (model.liveOrders.find((o) => o.id === openId) ?? null) : null), [openId, model.liveOrders]);
  /** Открытый заказ ушёл с биржи: что о нём известно (см. `leftLive`); на бирже — undefined. */
  const left = openId && !liveOpen ? model.leftLive.get(openId) : undefined;

  const openOrder = useMemo(() => {
    if (!openId) return null;
    if (liveOpen) return liveOpen;
    // Прочитанный после ухода — вместо прежнего снимка: у того ещё живы
    // «Выдать» и «Отменить», которые уже ничего не могут.
    if (left === null) return null;
    if (left && left !== "pending") return left;
    return (
      model.history?.find((o) => o.id === openId) ??
      visible.find((o) => o.id === openId) ??
      (snapshot?.id === openId ? snapshot : null)
    );
  }, [openId, liveOpen, left, model.history, visible, snapshot]);

  // Чтение после ухода могло не удаться, и «pending» остаётся насовсем. Заказ из
  // истории или по ссылке уже виден таким, какой он есть, — его кнопки не запираем.
  const leaving = left === "pending" && openOrder !== null && !isHistoryOrderStatus(openOrder.status);

  const deleted = left === null;
  useEffect(() => {
    if (!deleted) return;
    setOpenId(null);
    toast.info("Этот заказ удалили");
  }, [deleted]);

  /** Номер последнего открытия: ответ по ссылке не перебивает заказ, открытый после неё. */
  const openRun = useRef(0);
  const open = (order: WorkOrder) => {
    openRun.current += 1;
    setSnapshot(order);
    setOpenId(order.id);
  };
  // Ушли со страницы — ответ по ссылке уже ни к чему.
  useEffect(
    () => () => {
      openRun.current += 1;
    },
    []
  );

  // Уведомление ведёт на свой заказ (`/orders?o=…`): открываем его панель и сразу
  // убираем `o`, чтобы F5 и «Назад» не открывали её снова. Состояние перехода
  // (`from`) сохраняем.
  const location = useLocation();
  const navigate = useNavigate();
  const wantedId = new URLSearchParams(location.search).get("o");
  const { liveReady } = model;
  useEffect(() => {
    if (!wantedId || !liveReady) return;
    const params = new URLSearchParams(location.search);
    params.delete("o");
    const search = params.toString();
    navigate(
      { pathname: location.pathname, search: search ? `?${search}` : "", hash: location.hash },
      { replace: true, state: location.state }
    );
    const live = model.liveOrders.find((o) => o.id === wantedId);
    if (live) {
      open(live);
      return;
    }
    // На бирже его нет: забрали, отменили или удалили — одно чтение.
    const run = ++openRun.current;
    model.fetchOrder(wantedId).then(
      (order) => {
        if (run !== openRun.current) return;
        if (order) open(order);
        else toast.info("Заказ уже забрали");
      },
      (error) => {
        if (run === openRun.current) toast.error(firestoreErrorText(error, "Не удалось открыть заказ"));
      }
    );
    // Ссылку разбираем один раз — когда она пришла и список готов.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedId, liveReady]);

  const mobile = useIsMobile();
  // Телефон: название раздела уже в верхней шапке — отдельной строки под него не
  // тратим, «Заказ» и «Шансы» стоят в строке под шагами.
  const compactHead = useTopbarTitle() === sectionTitle && mobile;
  const issueButton = canIssue ? (
    <Button className="h-auto min-h-11 shrink-0 gap-1.5 sm:min-h-9" onClick={model.openIssue}>
      <Plus className="h-4 w-4" /> Заказ
    </Button>
  ) : null;

  const cancelledActive = tab === "cancelled";
  const emptyTitle =
    tab === "open"
      ? "Открытых заказов нет"
      : tab === "assigned"
        ? "Выданных заказов нет"
        : model.historyHasMore
          ? tab === "taken"
            ? model.finOnly
              ? "Среди последних заказов выданных нет"
              : "Среди последних заказов в столы ничего не забрали"
            : "Среди последних заказов отменённых нет"
          : tab === "taken"
            ? model.finOnly
              ? "Технарям пока ничего не выдали"
              : "В столы пока ничего не забрали"
            : "Отменённых нет";

  return (
    <div className="ob-root mx-auto w-full min-w-0 max-w-5xl px-4 pb-10 pt-5 sm:px-8 sm:pt-8">
      {!compactHead && (
        <header className="mb-4 flex min-w-0 items-center gap-3">
          <h1 className="ob-title min-w-0 truncate text-2xl font-semibold tracking-tight">{sectionTitle}</h1>
          <span className="flex-1" />
          {issueButton}
        </header>
      )}

      <OrderSteps tab={tab} counts={counts} finOnly={model.finOnly} onPick={setTab} />

      <div className="mb-3 flex min-h-9 min-w-0 flex-wrap items-center gap-2">
        {model.canClaim && tab === "open" && (
          <span className="min-w-0 flex-1 basis-40 text-xs text-muted-foreground">Откликнитесь — выдающий выберет, кому отдать.</span>
        )}
        {!compactHead && model.chanceRole ? <ChancesButton /> : null}
        {!compactHead && <span className="flex-1" />}
        <button
          type="button"
          aria-pressed={cancelledActive}
          onClick={() => setTab(cancelledActive ? "open" : "cancelled")}
          className={cn(
            "inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 text-[12.5px] font-medium transition-colors sm:min-h-8",
            cancelledActive ? "border-foreground/30 bg-muted text-foreground" : "border-border text-muted-foreground hover:text-foreground"
          )}
        >
          <span className="ob-emo" data-ob-emo={CANCELLED_EMOJI}>
            <Ban className="h-3.5 w-3.5" aria-hidden />
          </span>
          Отменённые
          {counts.cancelled !== null && <span className="font-mono tabular-nums opacity-80">{counts.cancelled}</span>}
        </button>
        {compactHead && model.chanceRole ? <ChancesButton /> : null}
        {compactHead && issueButton ? (
          <>
            <span className="flex-1" />
            {issueButton}
          </>
        ) : null}
      </div>

      {model.canClaim && <OrdersNotifyBanner className="mb-4" />}

      {model.schedulesFailed && (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
          <span className="min-w-0 flex-1">График не прочитан — выходные сейчас не учитываются в «Фортуне» и в пометках при выдаче.</span>
          <button type="button" onClick={model.retrySchedules} className="min-h-11 shrink-0 font-medium underline underline-offset-2 sm:min-h-0">
            Повторить
          </button>
        </div>
      )}

      {model.error ? (
        <div className="ob-empty">
          <b>Не удалось загрузить заказы</b>
          <span className="max-w-md text-sm">
            {model.historyTab ? `Список не прочитался — это не значит, что заказов нет. ${model.error}` : model.error}
          </span>
          <Button variant="outline" className="h-auto min-h-11 sm:min-h-9" onClick={model.retry}>
            Повторить
          </Button>
        </div>
      ) : model.loading ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(264px,100%),1fr))] gap-2" aria-busy>
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex h-[168px] flex-col gap-2.5 rounded-xl border border-border bg-card p-3" aria-hidden>
              <Skeleton className="h-5 w-24 rounded-full" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
              <span className="flex-1" />
              <div className="flex items-center gap-2">
                <Skeleton className="h-6 w-6 rounded-full" />
                <Skeleton className="h-3 w-20" />
                <span className="flex-1" />
                <Skeleton className="h-8 w-20 rounded-lg" />
              </div>
            </div>
          ))}
          <span className="sr-only">Загружаем заказы…</span>
        </div>
      ) : visible.length === 0 ? (
        <div className="ob-empty">
          <EmptyArt />
          <b>{emptyTitle}</b>
          {tab === "open" && canIssue ? (
            <Button className="h-auto min-h-11 gap-1.5 sm:min-h-9" onClick={model.openIssue}>
              <Plus className="h-4 w-4" /> Создать заказ
            </Button>
          ) : model.historyTab && model.historyHasMore ? (
            <Button variant="outline" className="h-auto min-h-11 sm:min-h-9" disabled={model.historyLoading} onClick={model.loadMoreHistory}>
              {model.historyLoading ? "Загружаем…" : "Показать ещё"}
            </Button>
          ) : tab !== "open" ? (
            <Button variant="outline" className="h-auto min-h-11 sm:min-h-9" onClick={() => setTab("open")}>
              К открытым
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(264px,100%),1fr))] gap-2">
            {visible.map((order, i) => (
              <OrderCard key={order.id} order={order} model={model} index={i} onOpen={() => open(order)} />
            ))}
          </div>
          {model.historyTab && model.historyHasMore && (
            <div className="mt-4 flex justify-center">
              <Button variant="outline" className="h-auto min-h-11 sm:min-h-9" disabled={model.historyLoading} onClick={model.loadMoreHistory}>
                {model.historyLoading ? "Загружаем…" : "Показать ещё"}
              </Button>
            </div>
          )}
        </>
      )}

      <BackToTop />

      <OrderDetailsSheet
        order={openOrder}
        model={model}
        leaving={leaving}
        onClose={() => setOpenId(null)}
        // Пока действие шло, могли открыть другой заказ — его не закрываем.
        onDone={(id) => setOpenId((current) => (current === id ? null : current))}
      />
    </div>
  );
}
