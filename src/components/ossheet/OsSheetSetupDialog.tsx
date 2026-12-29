import { useEffect, useRef, useState } from "react";
import { Check, Copy, KeyRound, Unplug } from "lucide-react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  disconnectOsSheet,
  fetchOsSheetConfig,
  newOsSheetToken,
  osSheetErrorText,
  osSheetScriptFor,
  saveOsSheetOptions,
  type OsSheetConfig,
} from "@/services/osSheetService";
import { currentMonthKey } from "@/services/monthTabService";
import { copyText } from "@/services/promptService";
import { isSbMissingError } from "@/services/sb/sbCollections";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { confirmDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { formatDate, timeAgo } from "@/utils/date";
import { autoMonthSheets, hasSheet, missedMonthSheets } from "@/utils/deskOriginal";
import { osSheetAliveAt, osSheetLink } from "@/utils/osSheet";

const MAX_PICK = 4;
/** Пока окно открыто, человек вставляет скрипт в соседней вкладке — статус перечитывается сам. */
const REFRESH_MS = 15_000;
/** Настройки, которые правят в окне, — одной строкой, чтобы сравнить. */
const optionsKey = (c: { audience: string; pick: string[] }) => JSON.stringify([c.audience, c.pick]);

/**
 * Подключение Google-таблицы ОС (только Owner): секрет → текст скрипта → шаги
 * установки, какие листы показывать и кому. Как `AbsSheetSetupDialog`; обратного
 * пути нет — в таблицу Nova не пишет.
 */
export function OsSheetSetupDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const amountsHidden = useWorkspaceStore((s) => Boolean(s.workspaces.find((w) => w.id === workspaceId)?.hideAmounts));
  const [cfg, setCfg] = useState<OsSheetConfig | null>(null);
  /** Когда `cfg` прочитан: «молчит» считаем от этого времени, иначе пропавшая связь у нас выглядела бы тишиной скрипта. */
  const [readAt, setReadAt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  /** Браузер не дал скопировать — показываем текст скрипта, чтобы выделить руками. */
  const [byHand, setByHand] = useState(false);
  const [audience, setAudience] = useState<"os" | "all">("os");
  const [pick, setPick] = useState<string[]>([]);
  /** Листы выбирают руками; иначе скрипт сам берёт листы текущего месяца (в базе — пустой список). */
  const [manual, setManual] = useState(false);
  const [sheetName, setSheetName] = useState("");

  /** Только прочитанное: несохранённые правки в окне остаются. */
  const put = (next: OsSheetConfig) => {
    // Ключ сменился — скопированный раньше скрипт уже не тот.
    if (next.token !== cfg?.token) {
      setCopied(false);
      setByHand(false);
    }
    setCfg(next);
    setReadAt(Date.now());
  };
  const apply = (next: OsSheetConfig) => {
    put(next);
    setAudience(next.audience);
    setPick(next.pick);
    setManual(next.pick.length > 0);
    setSheetName("");
  };

  /** Таблица передаёт прежним кодом: листов месяца он не знает и пустой выбор понял бы как «первый лист». */
  const oldScript = cfg !== null && cfg.pushedAt !== null && cfg.script < 2;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setCfg(null);
    setError(null);
    setCopied(false);
    setByHand(false);
    fetchOsSheetConfig(workspaceId)
      .then((next) => !cancelled && apply(next))
      .catch((e) => {
        if (cancelled) return;
        setError(isSbMissingError(e) ? "Таблица ОС ещё не включена в базе — вставьте свежий SQL." : osSheetErrorText(e, "Не удалось прочитать настройку"));
      });
    return () => {
      cancelled = true;
    };
  }, [open, workspaceId]);

  /** Номер действия: ответ перечитывания, начатого до «Сохранить» или «Нового ключа», уже старый. */
  const actionRef = useRef(0);
  const run = async (key: string, action: () => Promise<OsSheetConfig>, done?: string, keepDraft = false) => {
    actionRef.current++;
    setBusy(key);
    try {
      const next = await action();
      if (keepDraft) put(next);
      else apply(next);
      if (done) toast.success(done);
    } catch (e) {
      toast.error(osSheetErrorText(e));
    } finally {
      actionRef.current++;
      setBusy(null);
    }
  };

  const script = cfg ? osSheetScriptFor(workspaceId, cfg) : null;

  const copyScript = async () => {
    if (!script) return;
    if (await copyText(script)) {
      setCopied(true);
      setByHand(false);
      toast.success("Скрипт скопирован");
    } else {
      setCopied(false);
      setByHand(true);
      toast.error("Браузер не дал скопировать", { description: "Нажмите на текст скрипта и скопируйте его: Ctrl+C." });
    }
  };

  const rotate = async () => {
    const ok = await confirmDialog({
      title: "Выдать новый ключ?",
      description: "Скрипт, который уже стоит в таблице, перестанет работать, пока вы не замените его код на новый.",
      confirmLabel: "Новый ключ",
    });
    if (ok) await run("token", () => newOsSheetToken(workspaceId), "Ключ обновлён — скопируйте скрипт и замените код в таблице", true);
  };

  const disconnect = async () => {
    const ok = await confirmDialog({
      title: "Отключить таблицу?",
      description: "Копия таблицы в Nova и очередь правок удалятся, скрипт в таблице перестанет работать. Сама Google-таблица не меняется.",
      confirmLabel: "Отключить",
      destructive: true,
    });
    if (ok) await run("off", () => disconnectOsSheet(workspaceId), "Таблица отключена");
  };

  // Название вписали, а «Добавить» не нажали — «Сохранить» берёт и его.
  const typed = sheetName.trim();
  const wantedPick = !manual ? [] : typed && !pick.includes(typed) && pick.length < MAX_PICK ? [...pick, typed] : pick;
  const dirty =
    cfg !== null && (audience !== cfg.audience || wantedPick.join("\u0001") !== cfg.pick.join("\u0001"));

  const asking = useRef(false);
  const close = async (next: boolean) => {
    if (asking.current) return;
    if (!next && dirty) {
      asking.current = true;
      const ok = await confirmDialog({
        title: "Закрыть без сохранения?",
        description: "Изменения в подключении пропадут.",
        confirmLabel: "Закрыть",
        cancelLabel: "Вернуться",
        destructive: true,
      });
      asking.current = false;
      if (!ok) return;
    }
    onOpenChange(next);
  };

  const refreshRef = useRef<() => Promise<void>>(async () => undefined);
  useEffect(() => {
    refreshRef.current = async () => {
      if (!cfg || busy !== null) return;
      const action = actionRef.current;
      try {
        const next = await fetchOsSheetConfig(workspaceId);
        if (action !== actionRef.current) return;
        // Настройки сменили в другой вкладке — показать их, если здесь ничего не начали править.
        if (!dirty && optionsKey(next) !== optionsKey(cfg)) apply(next);
        else put(next);
      } catch {
        // Не прочиталось — остаётся прежний статус, попробуем в следующий раз.
      }
    };
  });
  useEffect(() => {
    if (!open) return;
    const tick = () => {
      if (document.visibilityState === "visible") void refreshRef.current();
    };
    const timer = setInterval(tick, REFRESH_MS);
    window.addEventListener("focus", tick);
    return () => {
      actionRef.current++;
      clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [open, workspaceId]);

  const togglePick = (name: string, on: boolean) =>
    setPick((prev) => (on ? (prev.includes(name) || prev.length >= MAX_PICK ? prev : [...prev, name]) : prev.filter((n) => n !== name)));
  // Листы из таблицы и вписанные руками (до первой передачи списка ещё нет).
  const sheetList = cfg ? [...cfg.sheets, ...pick.filter((n) => !cfg.sheets.includes(n))] : [];

  // Что скрипт возьмёт сам: оформление, апсейлы и остатки месяца.
  const month = Number(currentMonthKey().slice(5));
  const autoPick = cfg ? autoMonthSheets(cfg.sheets, month) : [];
  /** Выбраны листы прошлого месяца, а новые в таблице уже есть. */
  const missed = cfg && manual && pick.length > 0 ? missedMonthSheets(cfg.sheets, pick, month) : [];

  return (
    <Dialog open={open} onOpenChange={(next) => void close(next)}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto" data-os-sheet-setup>
        <DialogHeader>
          <DialogTitle>Google-таблица ОС</DialogTitle>
          <DialogDescription>
            Листы приходят сюда сами, а обратно Nova ничего не пишет: правят таблицу в Google. Она остаётся закрытой — скрипт работает
            внутри неё, по секретному ключу.
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <Alert tone="error">{error}</Alert>
        ) : !cfg ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-24" />
          </div>
        ) : !cfg.token ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              Сначала Nova выдаст ключ и соберёт скрипт для вашей таблицы. Вставлять его нужно с компьютера.
            </p>
            <Button onClick={() => void run("token", () => newOsSheetToken(workspaceId))} disabled={busy !== null}>
              <KeyRound className="h-4 w-4" />
              Создать скрипт
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <ConnectionStatus cfg={cfg} now={readAt} oldScript={oldScript} />

            <section className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium">Скрипт для таблицы</h3>
                <Button size="sm" onClick={() => void copyScript()} data-os-sheet-copy>
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  {copied ? "Скопировано" : "Скопировать скрипт"}
                </Button>
              </div>
              {byHand && script ? (
                <textarea
                  readOnly
                  rows={4}
                  value={script}
                  aria-label="Текст скрипта"
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full resize-none rounded-lg border border-warning/40 bg-muted/40 px-3 py-2 font-mono text-[11px] text-muted-foreground"
                  data-os-sheet-script
                />
              ) : null}
              <div className="flex flex-col gap-1.5 rounded-lg border border-border px-3 py-2.5 text-sm" data-os-sheet-replace>
                <p className="font-medium">Скрипт уже стоит — замените код</p>
                <p className="text-muted-foreground">
                  В таблице <b className="text-foreground">Расширения</b> → <b className="text-foreground">Apps Script</b>: выделите весь
                  код, вставьте новый и сохраните (Ctrl+S). Листы придут за 2–3 минуты. Не пришли — выберите вверху{" "}
                  <code className="text-foreground">novaSetup</code> и нажмите <b className="text-foreground">Выполнить</b>.
                </p>
              </div>
              <p className="text-sm font-medium">Ставите впервые — с компьютера, один раз</p>
              <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm text-muted-foreground marker:text-foreground">
                <li>
                  Откройте Google-таблицу ОС → меню <b className="text-foreground">Расширения</b> →{" "}
                  <b className="text-foreground">Apps Script</b>, удалите всё, что в редакторе, и вставьте скрипт.
                </li>
                <li>
                  Слева <b className="text-foreground">Сервисы</b> (+) → <b className="text-foreground">Google Sheets API</b> →{" "}
                  <b className="text-foreground">Добавить</b> — тогда придут и цвета условного форматирования.
                </li>
                <li>
                  Сохраните (значок дискеты), вверху выберите функцию <code className="text-foreground">novaSetup</code> и
                  нажмите <b className="text-foreground">Выполнить</b>. Google попросит разрешение: если покажет
                  «Приложение не проверено» — «Дополнительно» → «Перейти к проекту».
                </li>
              </ol>
            </section>

            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">Какие листы показывать</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                <ChoiceCard
                  on={!manual}
                  onClick={() => setManual(false)}
                  label="Листы текущего месяца"
                  hint="Оформление, апсейлы и остатки. В новом месяце переключатся сами."
                />
                <ChoiceCard
                  on={manual}
                  onClick={() => {
                    setManual(true);
                    if (pick.length === 0) setPick(autoPick);
                  }}
                  label="Выбрать вручную"
                  hint={`До ${MAX_PICK} листов, менять их каждый месяц — вам.`}
                />
              </div>
              {!manual ? (
                oldScript ? (
                  <Alert tone="warning" title="Сначала замените код в таблице">
                    Сейчас там прежний скрипт: листов месяца он не знает и передаст только первый лист.
                  </Alert>
                ) : (
                  cfg.sheets.length > 0 && (
                    <p className="text-sm text-muted-foreground" data-os-sheet-auto>
                      {autoPick.length > 0
                        ? `Сейчас это: ${autoPick.join(", ")} — если они не скрыты в таблице.`
                        : `Листов с месяцем в названии нет — передаётся первый: «${cfg.sheets[0]}».`}
                    </p>
                  )
                )
              ) : (
                <>
                  {/* Лист можно вписать и до первой передачи, пока списка ещё нет. */}
                  <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const name = sheetName.trim();
                      if (!name) return;
                      togglePick(name, true);
                      setSheetName("");
                    }}
                  >
                    <Input
                      value={sheetName}
                      onChange={(e) => setSheetName(e.target.value)}
                      placeholder="Название листа, как на ярлыке внизу таблицы"
                      maxLength={100}
                      data-os-sheet-name
                    />
                    <Button type="submit" variant="outline" disabled={!sheetName.trim() || pick.length >= MAX_PICK}>
                      Добавить
                    </Button>
                  </form>
                  {sheetList.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Список листов появится после первой передачи.</p>
                  ) : (
                    <div className="flex max-h-52 flex-col gap-0.5 overflow-y-auto rounded-lg border border-border p-1">
                      {sheetList.map((name) => {
                        const on = pick.includes(name);
                        const disabled = !on && pick.length >= MAX_PICK;
                        return (
                          <label
                            key={name}
                            className={cn(
                              "flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md px-2 text-sm hover:bg-accent",
                              disabled && "cursor-not-allowed opacity-50"
                            )}
                          >
                            <Checkbox checked={on} disabled={disabled} onCheckedChange={(v) => togglePick(name, v === true)} />
                            <span className="min-w-0 truncate">{name}</span>
                            {cfg.sheets.length > 0 && !hasSheet(cfg.sheets, name) && (
                              <span className="shrink-0 text-xs text-destructive">нет в таблице</span>
                            )}
                            {on && pick.length > 1 && (
                              <span className="ml-auto text-xs text-muted-foreground">{pick.indexOf(name) + 1}</span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  )}
                  {missed.length > 0 && (
                    <Alert tone="warning" title="Выбраны листы не за этот месяц">
                      В таблице уже есть {missed.map((n) => `«${n}»`).join(", ")} — сейчас они не передаются.
                    </Alert>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {pick.length === 0
                      ? "Ничего не отмечено — будут листы текущего месяца."
                      : `Выбрано ${pick.length} из ${MAX_PICK}. Новый выбор таблица применит в течение минуты.`}
                  </p>
                </>
              )}
              <p className="text-xs text-muted-foreground">
                Эти же листы — на столах в «Финстоле»: каждый видит там только свои заказы и апсейлы, без правки.
                {manual ? " Отмеченный лист передаётся, даже если он скрыт в таблице." : " Скрытые в таблице листы пропускаются."}
                {amountsHidden && " Сейчас в компании скрыты суммы — поэтому «Финстол» видит только руководство."}
              </p>
            </section>

            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">Кто видит</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                <ChoiceCard
                  on={audience === "os"}
                  onClick={() => setAudience("os")}
                  label="ОС и руководство"
                  hint="ОС, Owner, Тимлиды и Тимлид+."
                />
                <ChoiceCard
                  on={audience === "all"}
                  onClick={() => setAudience("all")}
                  label="Все участники"
                  hint="Ещё и технари, и остальные."
                />
              </div>
            </section>

            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
              <Button
                onClick={() => void run("save", () => saveOsSheetOptions(workspaceId, audience, wantedPick, cfg.hook), "Сохранено")}
                disabled={!dirty || busy !== null}
              >
                Сохранить
              </Button>
              <Button variant="outline" onClick={() => void rotate()} disabled={busy !== null}>
                <KeyRound className="h-4 w-4" />
                Новый ключ
              </Button>
              <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => void disconnect()} disabled={busy !== null}>
                <Unplug className="h-4 w-4" />
                Отключить
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ChoiceCard({ on, onClick, label, hint }: { on: boolean; onClick: () => void; label: string; hint: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "flex flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left text-sm",
        on ? "border-primary/50 bg-primary/10 text-primary" : "border-border hover:bg-accent"
      )}
    >
      <span className="font-medium">{label}</span>
      <span className="text-xs text-muted-foreground">{hint}</span>
    </button>
  );
}

function ConnectionStatus({ cfg, now, oldScript }: { cfg: OsSheetConfig; now: number; oldScript: boolean }) {
  const link = osSheetLink(cfg, now);
  const aliveAt = osSheetAliveAt(cfg);
  if (!aliveAt) {
    return (
      <Alert tone="info" title="Скрипт ещё не выходил на связь">
        Вставьте его в таблицу по шагам ниже. Скрипт, который стоял там раньше, работал с прежним ключом и уже не подключится — нужен
        новый код. Вставили, а через 2–3 минуты связи нет — выберите вверху редактора novaSetup и нажмите «Выполнить».
      </Alert>
    );
  }
  if (cfg.tokenAt && aliveAt < cfg.tokenAt) {
    return (
      <Alert tone="warning" title="Ключ новый — замените код в таблице">
        Скрипт с прежним ключом уже отключён. Скопируйте новый и вставьте вместо старого — до этого листы не обновляются.
      </Alert>
    );
  }
  if (link === "silent") {
    return (
      <Alert tone="warning" title="Таблица не выходит на связь">
        Последний раз — {timeAgo(aliveAt)}. Проверьте в таблице: Расширения → Apps Script → «Триггеры». Меняли ключ — замените код
        скрипта на новый.
      </Alert>
    );
  }
  if (link === "stuck" && cfg.seenAt) {
    return (
      <Alert tone="warning" title="Скрипт на связи, а листы не передаёт">
        Последняя передача — {timeAgo(cfg.seenAt)}. Причина видна в таблице: Расширения → Apps Script → «Выполнения». Только что вставили
        код — подождите 2–3 минуты.
      </Alert>
    );
  }
  if (cfg.sheets.length > 0 && cfg.pick.length > 0 && !cfg.pick.some((name) => hasSheet(cfg.sheets, name))) {
    return (
      <Alert tone="warning" title="Выбранных листов нет в таблице">
        {cfg.pick.map((n) => `«${n}»`).join(", ")} — переименовали, удалили или опечатка. Отметьте нужные листы ниже и сохраните.
      </Alert>
    );
  }
  if (!cfg.pushedAt) {
    return (
      <Alert tone="info" title="Скрипт на связи, листов ещё нет">
        Обычно они приходят за 2–3 минуты. Дольше — запустите в скрипте novaSetup: причина будет видна сразу. Она же — в таблице:
        Расширения → Apps Script → «Выполнения».
      </Alert>
    );
  }
  if (oldScript) {
    return (
      <Alert tone="warning" title="В таблице стоит прежний скрипт">
        Он читает лист по несколько минут и быстро тратит суточный лимит Google — тогда листы замирают до завтра. Месяцы сам не
        переключает. Скопируйте новый и вставьте вместо старого.
      </Alert>
    );
  }
  if (cfg.script < 3) {
    return (
      <Alert tone="info" title="Подключено, но правки идут до двух минут">
        С новым скриптом — за 2–3 секунды: нажмите «Скопировать скрипт», вставьте вместо старого и сохраните. Ключ прежний, запускать
        ничего не нужно.
      </Alert>
    );
  }
  return (
    <Alert tone="success" title={cfg.title ? `Подключено: «${cfg.title}»` : "Подключено"}>
      На связи {timeAgo(aliveAt)}
      {` · таблица менялась ${formatDate(cfg.pushedAt, "d MMM, HH:mm")}`}
      {cfg.pending > 0 ? ` · в очереди правок: ${cfg.pending}` : ""}
    </Alert>
  );
}
