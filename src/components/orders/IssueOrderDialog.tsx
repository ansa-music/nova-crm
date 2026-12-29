import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Archive, Banknote, BookOpen, CalendarDays, Clock3, Link2, Loader2, Phone, Shapes, Users } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formChanged, useDirtyClose } from "@/hooks/useDirtyClose";
import { useRecentOrders } from "@/hooks/useRecentOrders";
import { parseOptionalNumber } from "@/utils/quickOrder";
import { isHttpUrl } from "@/utils/httpUrl";
import { repeatOf, repeatText } from "@/utils/orderRepeat";
import { splitOptionsByActivity } from "@/utils/columnOptions";
import { cn } from "@/utils/cn";
import { term } from "@/config/siteTerms";
import { WORK_ORDER_URGENCY_LABELS, type PaymentMethod, type StatusOption, type WorkOrderUrgency } from "@/types";

export interface IssueOrderForm {
  client: string;
  phone: string;
  link: string;
  /** «YYYY-MM-DD» из поля даты; пусто — дедлайна нет. */
  deadline: string;
  urgency: WorkOrderUrgency;
  price: string;
  persons: string;
  minutes: string;
  note: string;
  osValue: string;
  /** NOVA Studio: подпись варианта «Тип работы»; у остальных всегда пусто. */
  workType: string;
  /** NOVA Studio: тема работы; у остальных всегда пусто. */
  topic: string;
  /** Только «Новый заказ» со своего стола ОС (`fromDesk`): апсейл и способы оплаты (id). */
  upsell?: string;
  pricePayId?: string;
  upsellPayId?: string;
}

const EMPTY: IssueOrderForm = { client: "", phone: "", link: "", deadline: "", urgency: "normal", price: "", persons: "", minutes: "", note: "", osValue: "", workType: "", topic: "", upsell: "", pricePayId: "", upsellPayId: "" };

const URGENCY_PICKS: Array<{ value: WorkOrderUrgency; tone: string }> = [
  { value: "normal", tone: "border-border text-muted-foreground" },
  { value: "urgent", tone: "border-amber-400/50 bg-amber-400/12 text-amber-200" },
  { value: "fire", tone: "border-destructive/50 bg-destructive/12 text-destructive" },
];
const PERSON_CHIPS = [1, 2, 3, 4, 5, 6];
const MINUTE_CHIPS = [1, 2, 3, 5, 10];

interface IssueOrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Ник ОС самого выдающего, если он есть. Он подставляется по умолчанию и
   * стоит первым в списке, но список открыт всем: и ОС, и Тимлид могут
   * выставить заказ на любого ОС — просто свой ник в приоритете.
   */
  myOs: StatusOption | null;
  osOptions: StatusOption[];
  /** `false` — форма остаётся открытой (например, дальше выбирают технаря из очереди). */
  onSubmit: (form: IssueOrderForm) => Promise<void | false>;
  /**
   * Заказ со СВОЕГО стола ОС («Новый заказ» у ОС на «Заказах»): ник ОС —
   * только свой, выбора нет; заказ сначала ложится строкой на стол.
   */
  fromDesk?: boolean;
  /**
   * NOVA Studio (только вид): без ОС, «Персонажей» и «Минут»; вместо них «Тип
   * работы» чипами и «Тема» — они уйдут первой строкой пожеланий
   * (`packStudioOrderNote` в OrdersPage).
   */
  studio?: boolean;
  /** Варианты «Тип работы» (своё поле workspace `work_type`) — для студии. */
  workTypeOptions?: StatusOption[];
  /**
   * Правка уже опубликованного заказа: форма открывается с его полями, кнопка —
   * «Сохранить». ОС заказа правкой не меняется — показан подписью `osLabel`.
   */
  edit?: { initial: IssueOrderForm; osLabel: string } | null;
  /** Способы оплаты — для «Нового заказа» со стола ОС (`fromDesk`). */
  methods?: readonly PaymentMethod[];
  /** Заказ из Google-таблицы ОС или вписанный вручную вместо неё (`FinIssueDialog`). */
  preset?: IssueOrderPreset | null;
}

export interface IssueOrderPreset {
  title: string;
  description: string;
  /** Что уже известно из таблицы. */
  initial: Partial<IssueOrderForm>;
  /** Чей заказ — уже выбрано в списке; null — выбирают на форме. */
  osLabel: string | null;
  /** Подпись кнопки по тому, что вписано: крупный чек уходит не на «Заказы», а технарю из очереди. */
  submitLabel?: (form: IssueOrderForm) => string | null;
  /** О чём предупредить у номера, если такого же заказа в Nova нет. */
  warning?: (form: IssueOrderForm) => string | null;
}

/** «Выдать заказ» — те же поля, что попадут в строку стола технаря. */
export function IssueOrderDialog({ open, onOpenChange, myOs, osOptions, onSubmit, fromDesk = false, studio = false, workTypeOptions = [], edit = null, methods = [], preset = null }: IssueOrderDialogProps) {
  // Свой ник первым, остальные — как в общем списке «Ответственный».
  const orderedOs = myOs
    ? [myOs, ...osOptions.filter((o) => o.value !== myOs.value)]
    : osOptions;
  // Ушедшие ОС не предлагаем, но выбрать их можно — заказ иногда заводят
  // задним числом на того, кто уже не работает.
  const { active: activeOs, inactive: inactiveOs } = splitOptionsByActivity(orderedOs, [myOs?.value]);
  const [showInactiveOs, setShowInactiveOs] = useState(false);
  const [form, setForm] = useState<IssueOrderForm>(EMPTY);
  /** С чем форма открылась: поля правки или пустая со своим ником ОС. */
  const [initialForm, setInitialForm] = useState<IssueOrderForm>(EMPTY);
  const [saving, setSaving] = useState(false);
  const guard = useDirtyClose(formChanged(form, initialForm), () => onOpenChange(false), saving);
  const clientRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  /** Нажали «Выдать» с пустым обязательным полем — подсветить, что не так. */
  const [attempted, setAttempted] = useState(false);

  useEffect(() => {
    if (!open) return;
    const start = edit ? { ...EMPTY, ...edit.initial } : { ...EMPTY, osValue: myOs?.value ?? "", ...preset?.initial };
    setForm(start);
    setInitialForm(start);
    setShowInactiveOs(false);
    setAttempted(false);
    // Имя уже подставлено из таблицы — курсор в него не ставим: на телефоне клавиатура закрыла бы форму.
    if (preset?.initial.client) return;
    const t = window.setTimeout(() => clientRef.current?.focus(), 40);
    return () => window.clearTimeout(t);
    // `edit`, `preset` и `myOs` в зависимостях нет намеренно: `edit` — новый объект на
    // каждый рендер родителя, ник ОС могут закрепить, пока окно открыто, а форму
    // заполняем один раз — на открытие.
  }, [open]);

  const set = <K extends keyof IssueOrderForm>(key: K, value: string) => setForm((prev) => ({ ...prev, [key]: value }));
  const personsNum = parseOptionalNumber(form.persons);
  const minutesNum = parseOptionalNumber(form.minutes);
  const personsBad = form.persons.trim() !== "" && personsNum == null;
  const minutesBad = form.minutes.trim() !== "" && minutesNum == null;
  const priceNum = parseOptionalNumber(form.price);
  const priceBad = form.price.trim() !== "" && priceNum == null;
  const upsellBad = fromDesk && (form.upsell ?? "").trim() !== "" && parseOptionalNumber(form.upsell ?? "") == null;
  const payItems = (
    <>
      <SelectItem value="__none">Без способа</SelectItem>
      {methods
        .filter((m) => !m.inactive)
        .map((m) => (
          <SelectItem key={m.id} value={m.id}>
            {m.label}
            {m.commissionPct ? ` −${String(m.commissionPct).replace(".", ",")}%` : ""}
          </SelectItem>
        ))}
    </>
  );
  // Без схемы браузер считает адрес относительным и уводит внутрь CRM.
  const linkBad = form.link.trim() !== "" && !isHttpUrl(form.link);
  // В студии ОС нет — поле скрыто и не обязательно.
  const fixedOs = edit ? edit.osLabel : (preset?.osLabel ?? null);
  const needsOs = fixedOs === null && !fromDesk && !studio && orderedOs.length > 0;
  const canSave = Boolean(form.client.trim()) && !personsBad && !minutesBad && !priceBad && !upsellBad && (!needsOs || Boolean(form.osValue)) && !saving;

  async function handleSubmit() {
    if (saving) return;
    if (!canSave) {
      // Enter / Ctrl+Enter при неполной форме: показываем у полей, чего не хватает, и ставим курсор туда.
      setAttempted(true);
      const firstBad = !form.client.trim()
        ? "io-client"
        : needsOs && !form.osValue
          ? "io-os"
          : priceBad
            ? "io-price"
            : upsellBad
              ? "io-upsell"
              : personsBad
                ? "io-persons"
                : minutesBad
                  ? "io-minutes"
                  : null;
      if (firstBad) formRef.current?.querySelector<HTMLElement>(`#${firstBad}`)?.focus();
      return;
    }
    setSaving(true);
    try {
      if ((await onSubmit(form)) !== false) onOpenChange(false);
    } finally {
      setSaving(false);
    }
  }

  // Проверяем только новый заказ: у правки такой же номер — это он сам.
  const recent = useRecentOrders(open && !edit && !studio);
  const repeated = repeatOf(recent, form);
  const warning = repeated ? `${repeatText(repeated)}. Проверьте, не тот же ли это заказ.` : (preset?.warning?.(form) ?? null);

  const clientMissing = attempted && !form.client.trim();
  const osMissing = attempted && needsOs && !form.osValue;

  /**
   * Enter в однострочном поле — к следующему полю формы (по порядку на экране),
   * в последнем — «Выдать». Ctrl/⌘+Enter — выдать из любого места, и из
   * «Пожеланий». Поля и то, что уходит в базу, не меняются.
   */
  function onFormKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    const target = e.target as HTMLElement;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      void handleSubmit();
      return;
    }
    if (!(target instanceof HTMLInputElement) || !target.matches("[data-io-field]")) return;
    e.preventDefault();
    const fields = Array.from(formRef.current?.querySelectorAll<HTMLElement>("[data-io-field]:not([disabled])") ?? []);
    const next = fields[fields.indexOf(target) + 1];
    if (next) next.focus();
    else void handleSubmit();
  }

  const chip = (active: boolean) =>
    cn(
      "h-11 min-w-11 rounded-full border px-3 text-sm font-medium tabular-nums transition-colors sm:h-9 sm:min-w-9",
      active ? "border-primary/50 bg-primary/15 text-primary" : "border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground"
    );
  const fieldError = (text: string, id: string) => (
    <p id={id} role="alert" className="text-[11.5px] text-destructive">
      {text}
    </p>
  );

  const nameField = (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="io-client">
        {studio ? "Имя клиента" : "Имя"} <span className="text-destructive" aria-hidden>*</span>
      </Label>
      <Input
        id="io-client"
        ref={clientRef}
        data-io-field=""
        enterKeyHint="next"
        value={form.client}
        onChange={(e) => set("client", e.target.value)}
        placeholder="Айгерим"
        autoComplete="off"
        aria-invalid={clientMissing || undefined}
        aria-describedby={clientMissing ? "io-client-err" : undefined}
        className={cn(clientMissing && "border-destructive")}
      />
      {clientMissing && fieldError("Впишите имя клиента", "io-client-err")}
    </div>
  );

  const osField = (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor="io-os">
        ОС {needsOs && <span className="text-destructive" aria-hidden>*</span>}
      </Label>
      {fixedOs !== null ? (
        <Input id="io-os" value={fixedOs || "—"} disabled />
      ) : fromDesk ? (
        <Input id="io-os" value={myOs ? `${myOs.label} · вы` : "вы"} disabled />
      ) : orderedOs.length > 0 ? (
        <Select value={form.osValue || undefined} onValueChange={(v) => set("osValue", v)}>
          <SelectTrigger id="io-os" aria-invalid={osMissing || undefined} className={cn(osMissing && "border-destructive")}>
            <SelectValue placeholder="Кто ведёт клиента" />
          </SelectTrigger>
          <SelectContent>
            {(showInactiveOs ? [...activeOs, ...inactiveOs] : activeOs).map((o) => (
              <SelectItem key={o.value} value={o.value} className={o.inactive ? "opacity-70" : undefined}>
                {o.label}
                {o.value === myOs?.value ? " · вы" : ""}
                {o.inactive ? " · неактуальный" : ""}
              </SelectItem>
            ))}
            {inactiveOs.length > 0 && !showInactiveOs && (
              <button
                type="button"
                onPointerDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowInactiveOs(true);
                }}
                className="mt-1 flex w-full items-center gap-1.5 rounded-sm border-t border-border/60 px-2 pb-1 pt-2 text-left text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                <Archive className="h-3 w-3 shrink-0" /> Неактуальные ОС · {inactiveOs.length}
              </button>
            )}
          </SelectContent>
        </Select>
      ) : (
        <Input id="io-os" value="—" disabled />
      )}
      {osMissing && fieldError("Выберите ОС", "io-os-err")}
    </div>
  );

  const missing = [!form.client.trim() && "имя", needsOs && !form.osValue && "ОС"].filter(Boolean) as string[];
  const badCount = [priceBad, upsellBad, personsBad, minutesBad, linkBad].filter(Boolean).length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="io-sheet max-w-md overflow-x-hidden"
        {...guard}
        onOpenAutoFocus={(e) => {
          if (!preset?.initial.client || !(e.currentTarget instanceof HTMLElement)) return;
          e.preventDefault();
          e.currentTarget.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{edit ? "Изменить заказ" : preset ? preset.title : fromDesk ? "Новый заказ" : "Выдать заказ"}</DialogTitle>
          <DialogDescription>
            {edit
              ? "Правка сразу видна всем на «Заказах». Отклики и выдача остаются как были."
              : preset
              ? preset.description
              : fromDesk
              ? "Заказ ляжет строкой на ваш стол ОС и сразу уйдёт на «Заказы» — технари смогут откликнуться."
              : studio
                ? `${term("technician")} увидят заказ и смогут откликнуться — даже с работами в процессе.`
                : "Технари увидят заказ на «Заказах» и смогут откликнуться."}
          </DialogDescription>
        </DialogHeader>
        <form
          ref={formRef}
          noValidate
          className="flex min-w-0 flex-col gap-4"
          onKeyDown={onFormKeyDown}
          onSubmit={(e) => {
            e.preventDefault();
            void handleSubmit();
          }}
        >
          {/* Порядок: кто клиент → сколько стоит → что делать → когда → ссылка → пожелания. */}
          {studio ? (
            <>
              {nameField}
              {/* Студия: ОС нет; телефон или @username — тот же столбец стола. */}
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="io-phone" className="flex items-center gap-1.5">
                  <Phone className="h-3.5 w-3.5 text-muted-foreground" /> Телефон / Telegram
                </Label>
                <Input id="io-phone" data-io-field="" enterKeyHint="next" value={form.phone} onChange={(e) => set("phone", e.target.value)} placeholder="+7 701 000 00 00 или @username" autoComplete="off" />
              </div>
              {workTypeOptions.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <Label className="flex items-center gap-1.5">
                    <Shapes className="h-3.5 w-3.5 text-muted-foreground" /> Тип работы
                  </Label>
                  <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Тип работы">
                    {workTypeOptions.map((o) => {
                      const on = form.workType === o.label;
                      return (
                        <button
                          key={o.value}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          className={cn(chip(on), "inline-flex items-center gap-1.5")}
                          onClick={() => set("workType", on ? "" : o.label)}
                        >
                          <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: `hsl(${o.color})` }} />
                          {o.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="io-topic" className="flex items-center gap-1.5">
                  <BookOpen className="h-3.5 w-3.5 text-muted-foreground" /> Тема
                </Label>
                <Input id="io-topic" data-io-field="" enterKeyHint="next" value={form.topic} onChange={(e) => set("topic", e.target.value)} placeholder="Инфляция в Казахстане" autoComplete="off" />
              </div>
            </>
          ) : (
            <>
              <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                {nameField}
                {osField}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="io-phone" className="flex items-center gap-1.5">
                  <Phone className="h-3.5 w-3.5 text-muted-foreground" /> Номер
                </Label>
                <Input id="io-phone" data-io-field="" enterKeyHint="next" value={form.phone} onChange={(e) => set("phone", e.target.value)} placeholder="+7 701 000 00 00" inputMode="tel" autoComplete="off" />
                {warning ? (
                  <Alert tone="warning" data-order-repeat>
                    {warning}
                  </Alert>
                ) : null}
              </div>
            </>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="io-price" className="flex items-center gap-1.5">
              <Banknote className="h-3.5 w-3.5 text-muted-foreground" /> {studio ? "Сумма" : "Цена"}
            </Label>
            <Input
              id="io-price"
              data-io-field=""
              enterKeyHint="next"
              value={form.price}
              onChange={(e) => set("price", e.target.value)}
              className={cn(priceBad && "border-destructive")}
              aria-invalid={priceBad || undefined}
              inputMode="numeric"
              placeholder="60 000"
              autoComplete="off"
            />
            {priceBad && fieldError("Только число, например 60 000", "io-price-err")}
          </div>
          {/* Заказ со своего стола ОС: те же поля продажи, что в форме стола (`OsDeskOrderDialog`). */}
          {fromDesk && (
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label>Оплата цены</Label>
              <Select value={form.pricePayId || "__none"} onValueChange={(v) => set("pricePayId", v === "__none" ? "" : v)}>
                <SelectTrigger aria-label="Оплата цены">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>{payItems}</SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="io-upsell">Апсейл</Label>
              <Input
                id="io-upsell"
                data-io-field=""
                enterKeyHint="next"
                value={form.upsell ?? ""}
                onChange={(e) => set("upsell", e.target.value)}
                className={cn(upsellBad && "border-destructive")}
                aria-invalid={upsellBad || undefined}
                inputMode="numeric"
                autoComplete="off"
              />
              {upsellBad && fieldError("Только число", "io-upsell-err")}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Оплата апсейла</Label>
              <Select value={form.upsellPayId || "__none"} onValueChange={(v) => set("upsellPayId", v === "__none" ? "" : v)}>
                <SelectTrigger aria-label="Оплата апсейла">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>{payItems}</SelectContent>
              </Select>
            </div>
          </div>
          )}
          {/* Персонажи и минуты — мультфильмы Nova; у студии их нет. Чипы крупные — под палец. */}
          {!studio && (
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor="io-persons" className="flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-muted-foreground" /> Персонажи
              </Label>
              <div className="flex flex-wrap items-center gap-1.5">
                {PERSON_CHIPS.map((n) => (
                  <button key={n} type="button" aria-pressed={personsNum === n} className={chip(personsNum === n)} onClick={() => set("persons", personsNum === n ? "" : String(n))}>
                    {n}
                  </button>
                ))}
                <Input
                  id="io-persons"
                  data-io-field=""
                  enterKeyHint="next"
                  value={form.persons}
                  onChange={(e) => set("persons", e.target.value)}
                  className={cn("h-11 w-20 text-sm sm:h-9", personsBad && "border-destructive")}
                  aria-invalid={personsBad || undefined}
                  inputMode="numeric"
                  placeholder="другое"
                />
              </div>
              {personsBad && fieldError("Только число", "io-persons-err")}
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor="io-minutes" className="flex items-center gap-1.5">
                <Clock3 className="h-3.5 w-3.5 text-muted-foreground" /> Минуты
              </Label>
              <div className="flex flex-wrap items-center gap-1.5">
                {MINUTE_CHIPS.map((n) => (
                  <button key={n} type="button" aria-pressed={minutesNum === n} className={chip(minutesNum === n)} onClick={() => set("minutes", minutesNum === n ? "" : String(n))}>
                    {n}
                  </button>
                ))}
                <Input
                  id="io-minutes"
                  data-io-field=""
                  enterKeyHint="next"
                  value={form.minutes}
                  onChange={(e) => set("minutes", e.target.value)}
                  className={cn("h-11 w-20 text-sm sm:h-9", minutesBad && "border-destructive")}
                  aria-invalid={minutesBad || undefined}
                  inputMode="numeric"
                  placeholder="другое"
                />
              </div>
              {minutesBad && fieldError("Только число", "io-minutes-err")}
            </div>
          </div>
          )}
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label>Срочность</Label>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Срочность">
                {URGENCY_PICKS.map((pick) => {
                  const active = form.urgency === pick.value;
                  return (
                    <button
                      key={pick.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setForm((prev) => ({ ...prev, urgency: pick.value }))}
                      className={cn(
                        "h-11 rounded-full border px-3.5 text-sm font-medium transition-colors sm:h-9",
                        active ? pick.tone : "border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground",
                        active && pick.value === "normal" && "border-primary/50 bg-primary/12 text-primary"
                      )}
                    >
                      {WORK_ORDER_URGENCY_LABELS[pick.value]}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor="io-deadline" className="flex items-center gap-1.5">
                <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" /> Дедлайн сдачи
              </Label>
              <Input id="io-deadline" data-io-field="" enterKeyHint="next" type="date" value={form.deadline} onChange={(e) => set("deadline", e.target.value)} className="h-11 sm:h-10" />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="io-link" className="flex items-center gap-1.5">
              <Link2 className="h-3.5 w-3.5 text-muted-foreground" /> {studio ? "Ссылка на клиента" : "AmoCRM ссылка"}
            </Label>
            <Input
              id="io-link"
              data-io-field=""
              enterKeyHint="done"
              value={form.link}
              onChange={(e) => set("link", e.target.value)}
              className={cn(linkBad && "border-destructive")}
              aria-invalid={linkBad || undefined}
              placeholder="https://…"
              inputMode="url"
              autoComplete="off"
            />
            {linkBad && fieldError("Нужен полный адрес с https://", "io-link-err")}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="io-note">{studio ? "Требования" : "Пожелания"}</Label>
            <Textarea
              id="io-note"
              rows={2}
              value={form.note}
              onChange={(e) => set("note", e.target.value)}
              placeholder={studio ? "Объём, оформление, оригинальность — попадут в визитку клиента" : "Попадут в визитку клиента — их увидит технарь"}
            />
          </div>
          <DialogFooter className="flex-col gap-1.5 sm:flex-col sm:items-stretch sm:justify-start">
            <Button type="submit" className="min-h-11 w-full sm:min-h-10" disabled={!canSave}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {edit ? "Сохранить" : (preset?.submitLabel?.(form) ?? (repeated ? "Всё равно выдать" : fromDesk ? "Выдать с моего стола" : "Выдать заказ"))}
            </Button>
            {missing.length > 0 || badCount > 0 ? (
              <p className="text-center text-[11px] text-muted-foreground" aria-live="polite">
                {missing.length > 0 ? `Осталось заполнить: ${missing.join(", ")}` : "Поправьте поля, подсвеченные красным"}
              </p>
            ) : (
              <p className="hidden text-center text-[11px] text-muted-foreground sm:block">
                Enter — следующее поле · Ctrl+Enter — {edit ? "сохранить" : "выдать"}
              </p>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
