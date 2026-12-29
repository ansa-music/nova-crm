import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { ChevronRight, ClipboardList, Crown, Loader2, PencilLine, RefreshCw, Search } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/components/ui/sonner";
import { IssueOrderDialog, type IssueOrderForm } from "@/components/orders/IssueOrderDialog";
import { TechPickerSheet, type TechPick } from "@/components/os/TechPickerSheet";
import { StatusBadge } from "@/components/table/StatusBadge";
import { useAuth } from "@/hooks/useAuth";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspace } from "@/hooks/useWorkspace";
import { bigQueueView, isBigCheck, shortMoney, useBigOrderQueue } from "@/services/bigOrderQueueService";
import { refreshDeskOriginal, useDeskOriginal } from "@/services/deskOriginalService";
import { splitOsMembers } from "@/services/leadBoardService";
import { osNickLabel } from "@/services/memberService";
import { OrderAlreadyIssuedError } from "@/services/orderService";
import { OrderSheetDuplicateError, subscribeFinTakenOrders } from "@/services/orderStore";
import { findOsDeskOf } from "@/services/osDeskService";
import { cn } from "@/utils/cn";
import { formatDate, timeAgo, ymdInTimeZone } from "@/utils/date";
import { firestoreErrorText } from "@/utils/dbError";
import { titleKey } from "@/utils/deskOriginal";
import { buildFinDesk, FIN_STAGE_LABELS, type FinStage } from "@/utils/finDesk";
import { findFinItem, findFinItemByPhone, finIssueItems, isIssuable, type FinIssueItem } from "@/utils/finIssue";
import { formatCurrencyAlways } from "@/utils/format";
import { generateId } from "@/utils/id";
import { normalizeSheetDate, osSheetAliveAt, osSheetLink, osSheetWaitText } from "@/utils/osSheet";
import { personLabel } from "@/utils/peopleDesks";
import { parseOptionalNumber } from "@/utils/quickOrder";
import { hasFullAccess } from "@/utils/permissions";
import type { StatusOption, WorkOrder, WorkOrderSheetSource, WorkspaceMember } from "@/types";

/** Что известно о заказе сверх полей формы. */
export interface FinOrderExtra {
  /** Один на открытую форму: повтор после обрыва связи не заведёт второй заказ. */
  id: string;
  /** Сделка Google-таблицы; null — вписан вручную. */
  sheetSource: WorkOrderSheetSource | null;
  /** Чей заказ — выбран в списке; null — ОС выбран в самой форме. */
  os: { value: string; label: string } | null;
  /** Крупный чек сразу уходит технарю из очереди: «Новый заказ» всем не шлём. */
  forQueue: boolean;
  /** Своя новая сделка ОС: пока ведут и «Свою», заказ должен стоять и на его столе. */
  ownNew: boolean;
}

const SECTIONS: Array<{ kind: FinIssueItem["kind"]; title: string }> = [
  { kind: "new", title: "Новые" },
  { kind: "rest", title: "Остатки" },
  { kind: "upsell", title: "Апсейлы" },
  { kind: "other", title: "Другие листы" },
];
/** Технарей в таблицу вписывают не сразу: за столько дней смотрим, что уже выдано. */
const TAKEN_MS = 92 * 86_400_000;
/** Сколько сделок раздела видно сразу: за старыми месяцами не должны прятаться «Остатки» и «Апсейлы». */
const SECTION_SIZE = 15;

/** Те же цвета, что у статусов в Финстоле (`FinClientRow`). */
const TONES: Record<FinStage, string> = {
  prep: "var(--fin-prep, 40 30% 62%)",
  work: "var(--fin-work, 210 90% 65%)",
  wait: "var(--warning)",
  none: "var(--muted-foreground)",
  other: "var(--muted-foreground)",
  done: "var(--success)",
  lost: "var(--muted-foreground)",
};

/** «2», «2,5 мин» — минуты; «2-3 минуты» и «короткий» — нет: пусть впишут сами. */
function minutesOf(length: string): string {
  return /^\s*(\d+(?:[.,]\d+)?)\s*(?:м|мин\p{L}*)?\.?\s*$/iu.exec(length)?.[1].replace(",", ".") ?? "";
}

/** «Дата сдачи» → YYYY-MM-DD. Год в таблице часто не пишут — берём ближайший после дня заказа. */
function dueDay(due: string, day: string | null): string {
  const text = due.trim().replace(/\.$/, "");
  const from = day ?? ymdInTimeZone(Date.now());
  const year = Number(from.slice(0, 4));
  for (const date of /^\d{1,2}[./]\d{1,2}$/.test(text) ? [`${text}.${year}`, `${text}.${year + 1}`] : [text]) {
    const [d, m, y] = (normalizeSheetDate(date.replaceAll("/", ".")) ?? "").split(".");
    if (y && (date === text || `${y}-${m}-${d}` >= from)) return `${y}-${m}-${d}`;
  }
  return "";
}

/**
 * «Выдать заказ», когда столы ведут в Google-таблице: ОС выбирает свою сделку
 * без технаря, дописывает пожелания и срок — и заказ на «Заказах». Строк на
 * столах Nova не заводим, в таблицу ничего не пишем. Нет сделки в таблице или
 * таблица не читается — та же форма, вписанная вручную.
 *
 * До месяца, с которого столы ведут только по таблице, окно то же, но у ОС есть
 * ещё и «Своя» (`ownDesk`): выдать можно с неё, а вписанное вручную ляжет туда.
 */
export function FinIssueDialog({
  open,
  onOpenChange,
  finKey,
  orders,
  myOs,
  osOptions,
  techs,
  hasDesk,
  onCreate,
  onAssign,
  onIssued,
  ownDesk = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Сделка, на которой нажали «На „Заказы“» в Финстоле, — сразу её форма. */
  finKey: string | null;
  /** Живые заказы страницы; null — ещё читаются. */
  orders: readonly WorkOrder[] | null;
  myOs: StatusOption | null;
  osOptions: StatusOption[];
  techs: readonly WorkspaceMember[];
  hasDesk: (uid: string) => boolean;
  onCreate: (form: IssueOrderForm, extra: FinOrderExtra) => Promise<WorkOrder>;
  /** Отдать созданный заказ технарю из очереди «300к+». */
  onAssign: (order: WorkOrder, tech: { uid: string; name: string }) => Promise<void>;
  /** Заказ открыт на «Заказах» — показать эту вкладку. */
  onIssued: () => void;
  /** ОС ведёт и «Свою»: выдать с неё или завести там новый заказ. null — только таблица. */
  ownDesk?: { onPick: () => void; onNew: () => void } | null;
}) {
  const { profile } = useAuth();
  const { activeWorkspaceId, activeWorkspace, members, osDesks } = useWorkspace();
  const permissions = usePermissions();
  const uid = profile?.uid ?? "";
  const lead = hasFullAccess(permissions.role);
  const ownUid = permissions.hasRole("os") ? uid : null;

  const [ownerUid, setOwnerUid] = useState<string | null>(null);
  const [forOther, setForOther] = useState(false);
  const [wanted, setWanted] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  /** Выставленные в этом окне — уходят из списка сразу, не дожидаясь снимка заказов. */
  const [sent, setSent] = useState<ReadonlySet<string>>(() => new Set());
  /** Уже у технарей: в живом списке страницы таких нет, а в таблицу технаря могли ещё не вписать. */
  const [taken, setTaken] = useState<readonly WorkOrder[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  /** `direct` — пришли по кнопке со сделки: форма закрылась — закрываем и список. */
  const [form, setForm] = useState<{ id: string; item: FinIssueItem | null; direct: boolean } | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  /** Вписанное в форму крупного заказа, пока выбирают технаря из очереди. */
  const [queued, setQueued] = useState<IssueOrderForm | null>(null);
  const [giving, setGiving] = useState(false);

  const labelOf = (m: WorkspaceMember) => osNickLabel(m, activeWorkspace?.responsibleOptions) ?? personLabel(m);
  const people = useMemo(
    () => splitOsMembers(members, osDesks, activeWorkspace?.responsibleOptions),
    [members, osDesks, activeWorkspace?.responsibleOptions]
  );
  const owner = members.find((m) => m.uid === ownerUid) ?? null;
  const desk = ownerUid ? findOsDeskOf(osDesks, ownerUid) : null;
  const state = useDeskOriginal(uid, activeWorkspaceId, desk?.id, open, open);
  const bigView = bigQueueView(useBigOrderQueue(activeWorkspaceId, open));
  const goesToQueue = (price: number | null) =>
    Boolean(bigView && bigView.queue.length > 0 && price !== null && isBigCheck(price, bigView.threshold));

  useEffect(() => {
    if (!open) return;
    // Имя ОС — последняя часть ключа сделки: совпало с ником — сразу его стол.
    const osName = finKey?.split("|").at(-1);
    const byName = osName ? [...people.active, ...people.inactive].find((m) => titleKey(labelOf(m)) === osName) : undefined;
    setOwnerUid(byName?.uid ?? ownUid);
    setForOther(false);
    setWanted(finKey);
    setQuery("");
    setExpanded(new Set());
    setSent(new Set());
    setFormOpen(false);
    setQueued(null);
    // Только при открытии: участники и права приходят новыми снимками, а выбор человека остаётся.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const ownerOs = owner?.osNickValue ?? "";
  useEffect(() => {
    setTaken([]);
    if (!open || !activeWorkspaceId || !ownerUid) return;
    return subscribeFinTakenOrders(activeWorkspaceId, { kind: "os", uid: ownerUid, osValue: ownerOs }, TAKEN_MS, setTaken);
  }, [open, activeWorkspaceId, ownerUid, ownerOs]);

  const items = useMemo(() => (open && state.tabs ? finIssueItems(buildFinDesk(state.tabs, state.kind)) : []), [open, state.tabs, state.kind]);

  /** Сделки, чей заказ уже выставлен: ключ → у технаря он или ещё на «Заказах». */
  const issued = useMemo(() => {
    const keys = new Map<string, "live" | "taken">([...sent].map((key) => [key, "live"]));
    for (const o of [...taken, ...(orders ?? [])]) {
      if (!o.sheetSource) continue;
      // Дату в таблице могли поправить — ищем и по соседним дням.
      keys.set(findFinItem(items, o.sheetSource)?.source.key ?? o.sheetSource.key, o.status === "taken" ? "taken" : "live");
    }
    return keys;
  }, [items, orders, taken, sent]);

  const free = useMemo(
    () =>
      items
        .filter((i) => isIssuable(i) && !issued.has(i.source.key))
        .sort((a, b) => (b.source.day ?? "").localeCompare(a.source.day ?? "")),
    [items, issued]
  );
  const hidden = items.filter((i) => isIssuable(i) && issued.has(i.source.key)).map((i) => issued.get(i.source.key));
  const liveCount = hidden.filter((s) => s === "live").length;
  const takenCount = hidden.length - liveCount;

  /** Заказ с тем же номером, выставленный не из таблицы, — не прячем, но предупреждаем. */
  const samePhone = useMemo(() => {
    const keys = new Map<string, string>();
    for (const o of [...taken, ...(orders ?? [])]) {
      const hit = o.sheetSource || !o.phone ? null : findFinItemByPhone(free, o.phone, ymdInTimeZone(o.createdAt));
      if (hit) keys.set(hit.source.key, o.status === "taken" ? `заказ с этим номером уже у технаря${o.assignedName ? `: ${o.assignedName}` : ""}` : "этот номер уже на «Заказах»");
    }
    return keys;
  }, [free, orders, taken]);
  const formWarning = form?.item ? samePhone.get(form.item.source.key) : undefined;

  const reason = reasonOf();
  const loading = Boolean(ownerUid) && !reason && (state.tabs === null || orders === null);
  const ready = Boolean(ownerUid) && !reason && !loading;
  const lost = Boolean(wanted) && (!ownerUid || (ready && !items.some((i) => i.source.key === wanted)));

  // Пришли со сделки Финстола — её форма открывается, как только стол прочитан.
  useEffect(() => {
    // Ключ бывает общим у двух сделок — открываем ту, которую ещё можно выставить.
    const item = open && ready && wanted ? (free.find((i) => i.source.key === wanted) ?? items.find((i) => i.source.key === wanted)) : undefined;
    if (!item) return;
    setWanted(null);
    if (issued.has(item.source.key)) toast.info(`${item.client || "Заказ"}: уже выставлен — второй раз не нужно`);
    else if (!isIssuable(item)) toast.info(`${item.client || "Заказ"}: в таблице уже стоит технарь или заказ закрыт`);
    else openForm(item, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ready, wanted, items, issued]);

  /** Почему сделок этого ОС здесь нет; null — всё читается. */
  function reasonOf(): { title: string; text: string; error?: boolean } | null {
    if (!ownerUid) return null;
    const own = ownerUid === uid;
    const name = owner ? labelOf(owner) : "ОС";
    if (!desk) {
      return own
        ? { title: "У вас ещё нет стола ОС", text: "Откройте «Мой стол ОС» — и ваши сделки из таблицы появятся здесь." }
        : { title: `У ${name} ещё нет стола ОС`, text: "Пока его нет, сделки из таблицы не показать." };
    }
    if (state.status === "error") return { title: "Сделки не загрузились", text: "Проверьте связь и попробуйте ещё раз.", error: true };
    if (state.status === "missing") return { title: "Сделки из таблицы пока недоступны", text: "База ещё не обновлена — это сделает Owner." };
    if (state.status !== "ready") return null;
    if (!state.allowed) {
      return { title: "Сделки этого стола вам не открыты", text: own ? "Попросите руководство проверить вашу роль ОС." : "Их видит сам ОС и руководство." };
    }
    if (!state.connected) {
      return state.off
        ? { title: "«Финстол» выключен", text: "Owner выключил его на столах — сделок из таблицы не видно." }
        : { title: "Google-таблица ещё не подключена", text: "Подключает Owner — после этого сделки появятся здесь сами." };
    }
    if (state.amountsHidden) return { title: "Суммы скрыты", text: "Пока в компании скрыты суммы, сделки из таблицы видит только руководство." };
    if (state.tabs === null) return null;
    if (state.names.length === 0) {
      return {
        title: own ? "Ваш ник не совпал с именем в таблице" : `Ник «${name}» не совпал с именем в таблице`,
        text: `${lead ? "Свяжите их" : "Попросите руководство связать их"}: «Финстол» → «Кто есть кто».`,
      };
    }
    return state.tabs.length === 0 ? osSheetWaitText(state, permissions.actsAsOwner) : null;
  }

  async function refresh() {
    if (!activeWorkspaceId || !desk) return;
    setRefreshing(true);
    await refreshDeskOriginal(uid, activeWorkspaceId, desk.id);
    setRefreshing(false);
  }

  function openForm(item: FinIssueItem | null, direct = false) {
    setWanted(null);
    setForm({ id: generateId("order"), item, direct });
    setFormOpen(true);
  }

  function create(values: IssueOrderForm, forQueue: boolean): Promise<WorkOrder> {
    if (!form) throw new Error("Форма закрыта");
    return onCreate(values, {
      id: form.id,
      sheetSource: form.item?.source ?? null,
      os: form.item && owner ? { value: owner.osNickValue ?? "", label: labelOf(owner) } : null,
      forQueue,
      ownNew: form.item?.kind === "new" && ownerUid === ownUid,
    });
  }

  /** Свой заказ, пока ведут и «Свою», вписывают через неё: иначе в кассе ОС его не будет. */
  const writeByHand = () => (ownDesk && ownerUid === ownUid ? ownDesk.onNew() : openForm(null));

  /** Повтор после обрыва связи отдаёт заказ, который уже лёг: правки, внесённые между попытками, в него не попали. */
  function warnIfOld(order: WorkOrder, values: IssueOrderForm) {
    if (order.osSource) {
      // Ушла строка своего стола, и сумма у заказа — с неё (там мог быть вычет комиссии).
      if ((order.price ?? null) !== (parseOptionalNumber(values.price) ?? null)) {
        toast.info(`${order.client || "Заказ"}: сумма взята с вашего стола — ${order.price ? formatCurrencyAlways(order.price) : "там её нет"}`, { duration: 8_000 });
      }
      return;
    }
    if (order.client === values.client.trim() && (order.price ?? null) === (parseOptionalNumber(values.price) ?? null)) return;
    toast.warning(`${order.client || "Заказ"}: на «Заказах» — то, что было вписано в первый раз`, {
      description: "Последние исправления не попали. Нажмите «Изменить» на карточке заказа.",
      duration: 12_000,
    });
  }

  /** Заказ заведён (или он уже есть): форма закрыта, следующий — из списка. */
  function finish(keepList: boolean) {
    const key = form?.item?.source.key;
    if (key) setSent((prev) => new Set(prev).add(key));
    setQueued(null);
    setFormOpen(false);
    if (!keepList) onOpenChange(false);
  }

  function failed(error: unknown) {
    toast.error(firestoreErrorText(error, "Не удалось выдать заказ"));
    // Заказ по этой сделке уже есть — форма больше не нужна, остаёмся в списке.
    if (error instanceof OrderSheetDuplicateError) finish(true);
  }

  async function submit(values: IssueOrderForm): Promise<false> {
    if (goesToQueue(parseOptionalNumber(values.price))) {
      setQueued(values);
      return false;
    }
    try {
      const order = await create(values, false);
      toast.success(`${order.client || "Заказ"} — на «Заказах»`, {
        description: `Технари получили уведомление.${order.osSource ? " Заказ стоит и на вашем столе ОС." : order.sheetSource ? "" : " Не забудьте внести заказ в Google-таблицу."}`,
      });
      warnIfOld(order, values);
      onIssued();
      finish(Boolean(form?.item) && !form?.direct);
    } catch (error) {
      failed(error);
    }
    return false;
  }

  async function giveFromQueue(tech: TechPick) {
    if (!queued) return;
    setGiving(true);
    try {
      const order = await create(queued, true);
      warnIfOld(order, queued);
      try {
        await onAssign(order, tech);
      } catch (error) {
        onIssued();
        toast.error("Заказ создан, но не выдан — он открыт на «Заказах»", {
          description: error instanceof OrderAlreadyIssuedError ? error.message : `Выдайте его оттуда. ${firestoreErrorText(error, "")}`,
        });
      }
      finish(Boolean(form?.item) && !form?.direct);
    } catch (error) {
      failed(error);
    } finally {
      setGiving(false);
    }
  }

  const text = titleKey(query);
  const digits = /\p{L}/u.test(text) ? "" : text.replace(/\D/g, "");
  const visible = text
    ? free.filter((i) => titleKey(i.client).includes(text) || (digits.length >= 3 && i.phone.replace(/\D/g, "").includes(digits)))
    : free;
  const now = Date.now();
  const link = osSheetLink(state, now);
  const aliveAt = osSheetAliveAt(state);
  const chooseOwner = lead || forOther;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          // Поверх стоит форма: края списка вокруг неё только мешали бы. Не закрываем — место в списке остаётся.
          className={cn("flex max-h-[90dvh] max-w-lg flex-col gap-3", formOpen && "invisible")}
          // Первым в окне стоит поле: на телефоне клавиатура закрыла бы список.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Выдать заказ</DialogTitle>
            <DialogDescription>Сделки из Google-таблицы, где ещё нет технаря. Нажмите на свою — имя, номер и цена уже подставлены.</DialogDescription>
          </DialogHeader>

          {chooseOwner ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="fin-issue-os">Чей заказ</Label>
              <Select value={ownerUid ?? undefined} onValueChange={setOwnerUid}>
                <SelectTrigger id="fin-issue-os" className="min-h-11 sm:min-h-0">
                  <SelectValue placeholder="Выберите ОС" />
                </SelectTrigger>
                <SelectContent>
                  {people.active.map((m) => (
                    <SelectItem key={m.uid} value={m.uid}>
                      {labelOf(m)}
                      {m.uid === uid ? " · вы" : ""}
                    </SelectItem>
                  ))}
                  {people.inactive.length > 0 ? (
                    <SelectGroup>
                      <SelectLabel>Неактуальные</SelectLabel>
                      {people.inactive.map((m) => (
                        <SelectItem key={m.uid} value={m.uid} className="opacity-70">
                          {labelOf(m)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ) : null}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          {lost ? (
            <Alert tone="info">
              {!ownerUid || chooseOwner
                ? "Сделка из Финстола — на столе другого ОС. Выберите, чей это заказ."
                : "Этой сделки больше нет в таблице — возможно, её поправили. Найдите её в списке ниже."}
            </Alert>
          ) : null}

          {ready && owner && ownerUid !== uid && !owner.osNickValue ? (
            <Alert tone="warning">
              У {labelOf(owner)} нет ника ОС в Nova — напоминание вписать технаря в таблицу ему не придёт. Закрепите ник на «Команде» или впишите технаря сами.
            </Alert>
          ) : null}

          {ready && free.length > 5 ? (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Имя или номер" aria-label="Имя или номер" className="pl-8" autoComplete="off" />
            </div>
          ) : null}

          <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 scrollbar-thin">
            {reason ? (
              <div className="flex flex-col gap-3">
                <Alert
                  tone={reason.error ? "error" : "warning"}
                  title={reason.title}
                  action={
                    reason.error ? (
                      <Button size="sm" variant="outline" className="min-h-11 sm:min-h-0" disabled={refreshing} onClick={() => void refresh()}>
                        Повторить
                      </Button>
                    ) : undefined
                  }
                >
                  {reason.text}
                </Alert>
                <Button className="min-h-11 w-full gap-1.5 sm:min-h-10" onClick={writeByHand}>
                  <PencilLine className="h-4 w-4" /> Вписать заказ вручную
                </Button>
              </div>
            ) : !ownerUid ? (
              lost ? null : <p className="py-6 text-sm text-muted-foreground">Выберите ОС — покажем его сделки без технаря.</p>
            ) : loading ? (
              <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Читаю сделки из таблицы…
              </div>
            ) : visible.length === 0 ? (
              <p className="py-6 text-sm text-muted-foreground">
                {text ? "Ничего не нашлось." : "Сделок без технаря нет. Заказа ещё нет в таблице — впишите его вручную."}
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {SECTIONS.map(({ kind, title }) => {
                  const all = visible.filter((i) => i.kind === kind);
                  if (all.length === 0) return null;
                  const shown = expanded.has(kind) || text ? all : all.slice(0, SECTION_SIZE);
                  return (
                    <section key={kind} aria-label={title}>
                      <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">
                        {title} · {all.length}
                      </h3>
                      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
                        {shown.map((item) => (
                          <li key={item.source.key}>
                            <ItemButton
                              item={item}
                              queueFrom={goesToQueue(item.price) ? (bigView?.threshold ?? null) : null}
                              samePhone={samePhone.get(item.source.key) ?? null}
                              onClick={() => openForm(item)}
                            />
                          </li>
                        ))}
                      </ul>
                      {shown.length < all.length ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="mt-1 min-h-11 w-full sm:min-h-0"
                          onClick={() => setExpanded((prev) => new Set(prev).add(kind))}
                        >
                          Показать ещё {all.length - shown.length}
                        </Button>
                      ) : null}
                    </section>
                  );
                })}
              </div>
            )}
          </div>

          {ready ? (
            <div className="flex flex-col gap-1 text-[11px] text-muted-foreground">
              {hidden.length > 0 ? (
                <p>
                  {liveCount > 0 ? `Уже на «Заказах»: ${liveCount}. ` : ""}
                  {takenCount > 0 ? `Уже у технарей: ${takenCount}.` : ""}
                </p>
              ) : null}
              <p className="flex flex-wrap items-center gap-x-1.5">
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
                ) : state.pushedAt ? (
                  <span title={formatDate(state.pushedAt)}>Таблица менялась {timeAgo(Math.min(state.pushedAt, now))}</span>
                ) : null}
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={() => void refresh()}
                  className="inline-flex min-h-11 items-center gap-1 underline-offset-2 hover:text-foreground hover:underline sm:min-h-0"
                >
                  <RefreshCw className={cn("h-3 w-3", refreshing && "animate-spin")} aria-hidden /> Обновить
                </button>
              </p>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            {reason ? null : (
              <Button variant="outline" className="h-auto min-h-11 gap-1.5 whitespace-normal text-left sm:min-h-9" onClick={writeByHand}>
                <PencilLine className="h-4 w-4 shrink-0" /> Заказа ещё нет в таблице — вписать вручную
              </Button>
            )}
            {ownDesk ? (
              <Button variant="ghost" className="min-h-11 gap-1.5 sm:min-h-0" onClick={ownDesk.onPick}>
                <ClipboardList className="h-4 w-4" /> Со своего стола
              </Button>
            ) : ownUid ? (
              <Button variant="ghost" className="min-h-11 gap-1.5 sm:min-h-0" asChild>
                <Link to="/os-desk" onClick={() => onOpenChange(false)}>
                  <ClipboardList className="h-4 w-4" /> Мой стол ОС
                </Link>
              </Button>
            ) : null}
            {chooseOwner ? null : (
              <button
                type="button"
                onClick={() => setForOther(true)}
                className="ml-auto min-h-11 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline sm:min-h-0"
              >
                Выдать за другого ОС
              </button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <IssueOrderDialog
        open={open && formOpen}
        onOpenChange={(next) => {
          if (next) return;
          setFormOpen(false);
          if (form?.direct) onOpenChange(false);
        }}
        myOs={myOs}
        osOptions={osOptions}
        onSubmit={submit}
        preset={{
          title: form?.item ? "Заказ из таблицы" : "Заказ вручную",
          description: form?.item
            ? "Имя, номер и цена — из Google-таблицы, поправить можно. Допишите пожелания и срок."
            : "Когда заказа ещё нет в Google-таблице. Он уйдёт на «Заказы», а в таблицу внесите его сами — тогда он попадёт и в Финстол.",
          initial: form?.item
            ? {
                client: form.item.client,
                phone: form.item.phone,
                price: form.item.price === null ? "" : String(form.item.price),
                minutes: minutesOf(form.item.length),
                deadline: dueDay(form.item.due, form.item.source.day),
              }
            : owner?.osNickValue
              ? { osValue: owner.osNickValue }
              : {},
          osLabel: form?.item && owner ? labelOf(owner) : null,
          submitLabel: (values) =>
            bigView && goesToQueue(parseOptionalNumber(values.price)) ? `Выбрать технаря из очереди ${shortMoney(bigView.threshold)}+` : null,
          warning: (values) => {
            if (form?.item) return formWarning ? `Проверьте, не тот же ли это заказ: ${formWarning}.` : null;
            const listed = findFinItemByPhone(free, values.phone, ymdInTimeZone(Date.now()));
            return listed ? `Этот клиент уже есть в таблице: ${listed.client || "без имени"}. Закройте форму и выберите его из списка — тогда заказ не раздвоится.` : null;
          },
        }}
      />

      <TechPickerSheet
        open={open && queued !== null}
        checkTotal={queued ? parseOptionalNumber(queued.price) : null}
        title={`Кому отдать «${queued?.client.trim() || "Заказ"}»?`}
        description="Крупный заказ на «Заказы» всем не выходит — его сразу получает технарь из очереди."
        busy={giving}
        requireNick={false}
        onlyUids={new Set(techs.map((m) => m.uid))}
        problemOf={(techUid) => (hasDesk(techUid) || permissions.canManageUsers ? null : "Нет своего стола")}
        onPick={(tech) => void giveFromQueue(tech)}
        onClose={() => setQueued(null)}
      />
    </>
  );
}

function ItemButton({
  item,
  queueFrom,
  samePhone,
  onClick,
}: {
  item: FinIssueItem;
  /** Порог очереди, если заказ уйдёт в неё, а не на «Заказы». */
  queueFrom: number | null;
  samePhone: string | null;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-accent/40 focus-visible:bg-accent/40"
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.client || "Без имени"}</span>
          {item.price !== null && item.price > 0 ? (
            <span className="shrink-0 font-mono text-[12.5px] tabular-nums">{formatCurrencyAlways(item.price)}</span>
          ) : (
            <span className="shrink-0 text-[11px] text-warning">без цены</span>
          )}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
          {item.dateText ? <span className="font-mono tabular-nums">{item.dateText}</span> : null}
          {item.phone && item.phone !== item.client ? <span className="font-mono tabular-nums">{item.phone}</span> : null}
          <StatusBadge
            value="status"
            options={[{ value: "status", label: item.status || FIN_STAGE_LABELS.none, color: TONES[item.stage] }]}
            variant="plain"
            className="![background:color-mix(in_srgb,currentColor_6%,transparent)]"
          />
          {queueFrom !== null ? (
            <span className="inline-flex items-center gap-1 text-warning">
              <Crown className="h-3 w-3" aria-hidden /> из очереди {shortMoney(queueFrom)}+
            </span>
          ) : null}
          {samePhone ? <span className="text-warning">{samePhone}</span> : null}
        </span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
}
