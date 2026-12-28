import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ExternalLink, FileSpreadsheet, Link2, Plus, RefreshCw, RotateCcw, Trophy, X } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/EmptyState";
import { PageHeader, pageChipClass } from "@/components/common/PageHeader";
import { OsSheetAddRowDialog } from "@/components/ossheet/OsSheetAddRowDialog";
import { MonthSheetsNotice } from "@/components/ossheet/MonthSheetsNotice";
import { OsSheetGrid } from "@/components/ossheet/OsSheetGrid";
import { OsSheetSetupDialog } from "@/components/ossheet/OsSheetSetupDialog";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAmountsHidden } from "@/hooks/useAmountsHidden";
import { useAuth } from "@/hooks/useAuth";
import { useNavModel } from "@/hooks/useNavModel";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspace } from "@/hooks/useWorkspace";
import {
  dismissOsSheetEdit,
  editOsSheetCells,
  osSheetErrorText,
  refreshOsSheet,
  retryOsSheetEdit,
  useOsSheet,
  wireTitle,
  type CellEditInput,
  type LocalEdit,
} from "@/services/osSheetService";
import { useStudioMode } from "@/config/studio";
import { cn } from "@/utils/cn";
import { formatDate, timeAgo } from "@/utils/date";
import { myDisplayName } from "@/utils/displayName";
import { formatCount, formatNumber } from "@/utils/format";
import { osEditReasonText, osSheetAliveAt, osSheetLink, osSheetWaitText, type OsSheetTab } from "@/utils/osSheet";
import { hasFullAccess } from "@/utils/permissions";
import { dropUndoCommand, pushUndoCommand } from "@/utils/undoStore";

function tabMemoryKey(ws: string) {
  return `nova:os-sheet-tab:${ws}`;
}

function readTabMemory(ws: string): string | null {
  try {
    return localStorage.getItem(tabMemoryKey(ws));
  } catch {
    return null;
  }
}

function writeTabMemory(ws: string, name: string) {
  try {
    localStorage.setItem(tabMemoryKey(ws), name);
  } catch {
    /* память выбора — удобство, не данные */
  }
}

function useNow(stepMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), stepMs);
    return () => clearInterval(t);
  }, [stepMs]);
  return now;
}

/**
 * «Таблица ОС» (просьба 20.10.2026: «такую таблицу для ОС — редактируемую
 * сразу с сайта»): Google-таблица ОС (реестр продаж) прямо в Nova. ОС и
 * руководство правят ячейки и добавляют строки — правки уходят в саму
 * Google-таблицу через её скрипт (services/osSheetService.ts), формулы и
 * цвета приходят обратно оттуда. Подключает Owner (окно «Подключение»).
 *
 * При «Скрыть суммы» таблица (в ней деньги) открыта только руководству —
 * как «Таблица» в ABS.
 */
export default function OsSheetPage() {
  const { activeWorkspaceId, members } = useWorkspace();
  const permissions = usePermissions();
  const { profile } = useAuth();
  const amountsHidden = useAmountsHidden();
  const isOwner = permissions.actsAsOwner;
  const isLead = permissions.isResolved && hasFullAccess(permissions.role);
  const hiddenByAmounts = amountsHidden && !isLead;
  // Рейтинг по грязной кассе живёт в ABS — кнопка только тем, у кого он в меню есть.
  const { items: navItems } = useNavModel();
  const studio = useStudioMode();
  const ratingLink = !hiddenByAmounts && !studio && navItems.some((i) => i.key === "dashboard");
  const ws = activeWorkspaceId ?? "";
  const snap = useOsSheet(activeWorkspaceId, permissions.isResolved && !hiddenByAmounts, true);
  const { state } = snap;
  const now = useNow();
  const [setupOpen, setSetupOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [picked, setPicked] = useState<string | null>(() => (ws ? readTabMemory(ws) : null));
  const tabs = state.data?.tabs ?? [];
  const tab: OsSheetTab | null = tabs.find((t) => t.meta.name === picked) ?? tabs[0] ?? null;
  const myName = useMemo(() => myDisplayName(profile, members), [profile, members]);
  const failed = snap.edits.filter((e) => e.status === "failed");
  const waiting = snap.edits.filter((e) => e.status !== "failed").length;

  const refresh = async () => {
    if (!ws) return;
    setRefreshing(true);
    try {
      await refreshOsSheet(ws);
    } finally {
      setRefreshing(false);
    }
  };

  const onEdit = (target: OsSheetTab, cells: CellEditInput[]) => {
    if (!ws) return;
    const steps = editOsSheetCells(ws, target, cells);
    if (!steps) return;
    // Ошибку отдаём стеку: он скажет о ней и оставит команду на месте.
    const fail = (e: unknown): never => {
      throw new Error(osSheetErrorText(e));
    };
    const command = { undo: () => steps.undo().catch(fail), redo: () => steps.redo().catch(fail) };
    pushUndoCommand(command);
    steps.sent.catch((e) => {
      dropUndoCommand(command);
      toast.error(osSheetErrorText(e));
    });
  };

  const header = (
    <PageHeader
      eyebrow="ОС · Google-таблица"
      title="Таблица ОС"
      description={
        state.title
          ? `«${state.title}» — правки уходят в саму таблицу, формулы и цвета приходят оттуда.`
          : "Google-таблица ОС прямо здесь: правки уходят в саму таблицу, формулы и цвета приходят оттуда."
      }
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          {ratingLink && (
            <Link
              to="/abs?v=gross&k=os"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs hover:bg-accent"
              data-os-sheet-rating
            >
              <Trophy className="h-3.5 w-3.5" />
              Рейтинг
            </Link>
          )}
          {state.canEdit && tab && (
            <Button size="sm" onClick={() => setAddOpen(true)} data-os-sheet-add-open>
              <Plus className="h-4 w-4" />
              Новая строка
            </Button>
          )}
          {state.data?.id && isLead && (
            <a
              href={`https://docs.google.com/spreadsheets/d/${state.data.id}/edit${tab?.meta.gid != null ? `#gid=${tab.meta.gid}` : ""}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs hover:bg-accent"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Открыть в Google Таблицах
            </a>
          )}
          {isOwner && (
            <Button size="sm" variant="outline" onClick={() => setSetupOpen(true)}>
              Подключение
            </Button>
          )}
        </div>
      }
    />
  );

  let body: ReactNode;
  if (hiddenByAmounts) {
    body = <EmptyState bordered icon={<FileSpreadsheet />} title="Суммы скрыты" description="Пока Owner скрывает суммы, таблица ОС открыта только руководству." />;
  } else if (state.status === "idle" || state.status === "loading" || !permissions.isResolved) {
    body = (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-96 rounded-xl" />
      </div>
    );
  } else if (state.status === "missing") {
    body = (
      <EmptyState
        bordered
        icon={<FileSpreadsheet />}
        title="Таблица ОС ещё не включена в базе"
        description={isOwner ? "Вставьте свежий SQL (плашка сверху) — или он сам накатится со следующим деплоем." : "Скоро заработает."}
      />
    );
  } else if (state.status === "error" && !state.data) {
    body = (
      <Alert
        tone="error"
        title="Не удалось загрузить таблицу"
        action={
          <Button size="sm" variant="outline" onClick={() => void refresh()}>
            Повторить
          </Button>
        }
      >
        Проверьте связь и попробуйте ещё раз.
      </Alert>
    );
  } else if (!state.allowed) {
    body = <EmptyState bordered icon={<FileSpreadsheet />} title="Таблица ОС открыта только ОС и руководству" description="Так решил Owner." />;
  } else if (!state.connected) {
    body = (
      <EmptyState
        bordered
        icon={<FileSpreadsheet />}
        title={isOwner ? "Подключите Google-таблицу ОС" : "Таблица ещё не подключена"}
        description={
          isOwner
            ? "Листы появятся здесь и будут обновляться сами, а ОС смогут править их прямо из Nova — правки уходят в саму таблицу."
            : "Owner подключит Google-таблицу ОС — и её можно будет править прямо здесь."
        }
        action={
          isOwner ? (
            <Button onClick={() => setSetupOpen(true)}>
              <Link2 className="h-4 w-4" />
              Подключить таблицу
            </Button>
          ) : undefined
        }
      />
    );
  } else if (!tab) {
    const wait = osSheetWaitText(state, isOwner, now);
    body = (
      <EmptyState
        bordered
        icon={<FileSpreadsheet />}
        title={wait.title}
        description={wait.text}
        action={
          isOwner ? (
            <Button variant="outline" onClick={() => setSetupOpen(true)}>
              Подключение
            </Button>
          ) : undefined
        }
      />
    );
  } else {
    const link = osSheetLink(state, now);
    const aliveAt = osSheetAliveAt(state);
    body = (
      <div className="flex min-w-0 flex-col gap-3" data-os-sheet>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {tabs.length > 1 && (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5" role="tablist" aria-label="Листы таблицы">
              {tabs.map((t) => (
                <button
                  key={t.meta.name}
                  type="button"
                  role="tab"
                  aria-selected={t.meta.name === tab.meta.name}
                  className={pageChipClass(t.meta.name === tab.meta.name)}
                  onClick={() => {
                    setPicked(t.meta.name);
                    writeTabMemory(ws, t.meta.name);
                  }}
                >
                  {t.meta.name}
                </button>
              ))}
            </div>
          )}
          <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground" data-os-sheet-updated>
            <span className={cn("inline-block h-2 w-2 shrink-0 rounded-full", link === "ok" ? "bg-success" : "bg-warning")} aria-hidden />
            {state.pushedAt ? (
              <span title={formatDate(state.pushedAt)}>
                Обновлено {formatDate(state.pushedAt, "d MMM, HH:mm")} · {timeAgo(Math.min(state.pushedAt, now))}
              </span>
            ) : (
              <span>Обновляется само</span>
            )}
            {waiting > 0 && <span className="text-primary">· отправляется в таблицу: {waiting}</span>}
            {!state.canEdit && <span>· только просмотр</span>}
          </p>
          <div className="ml-auto flex items-center gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => void refresh()} disabled={refreshing} aria-label="Обновить">
              <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
            </Button>
          </div>
        </div>

        {link === "stuck" && state.seenAt && (
          <Alert tone="warning" title={`Листы не обновляются: последняя передача ${timeAgo(state.seenAt)}`}>
            {isOwner
              ? "Скрипт на связи, но передать листы не может. Причина видна в таблице: Расширения → Apps Script → «Выполнения». Только что заменили код — подождите 2–3 минуты."
              : "Скрипт на связи, но передать листы не может. Owner проверит — и здесь снова будут свежие данные."}
          </Alert>
        )}

        {link === "silent" && aliveAt && (
          <Alert tone="warning" title={`Скрипт таблицы последний раз выходил на связь ${timeAgo(aliveAt)}`}>
            {state.canEdit ? "Правки из Nova ждут его в очереди и лягут в таблицу, когда он вернётся. " : ""}
            {isOwner
              ? "Откройте таблицу → Расширения → Apps Script → «Триггеры» и проверьте, что они на месте, или запустите novaSetup ещё раз. Меняли ключ — замените код скрипта на новый из «Подключения»."
              : "Owner уже может проверить подключение."}
          </Alert>
        )}

        {isOwner && (
          <MonthSheetsNotice key={ws} workspaceId={ws} shown={tabs.map((t) => t.meta.name)} setupOpen={setupOpen} onSetup={() => setSetupOpen(true)} />
        )}

        {tab.meta.more > 0 && (
          <Alert tone="info">
            Из листа пришло {formatCount(tab.meta.n, ["строка", "строки", "строк"])}, ещё {formatNumber(tab.meta.more)} — только в самой
            Google-таблице.
          </Alert>
        )}

        {failed.length > 0 && <FailedEdits ws={ws} edits={failed} />}

        <OsSheetGrid key={tab.meta.name} tab={tab} snap={snap} canEdit={state.canEdit} onEdit={(cells) => onEdit(tab, cells)} />

        <PendingEdits edits={snap.edits.filter((e) => e.r === null && e.status !== "failed" && e.tab === tab.meta.name)} />
      </div>
    );
  }

  return (
    // Поля — как у остальных разделов: без них текст и кнопки стояли вплотную к краю.
    <div className="flex w-full min-w-0 flex-col gap-4 p-4 sm:p-6">
      {header}
      {body}
      {isOwner && ws && <OsSheetSetupDialog workspaceId={ws} open={setupOpen} onOpenChange={setSetupOpen} />}
      {tab && ws && state.canEdit && (
        <OsSheetAddRowDialog workspaceId={ws} tab={tab} myName={myName} open={addOpen} onOpenChange={setAddOpen} />
      )}
    </div>
  );
}

function describeEdit({ wire, r }: LocalEdit): string {
  if ("add" in wire) return `Новая строка «${wire.add[0][1]}»`;
  // Лист сдвинулся — номер строки уже чужой: называем клиента из неё.
  const who = wire.k.find(([, v]) => v.trim())?.[1];
  const row = r === null && who ? `«${who}»` : `строка ${wire.r + 1}`;
  return `${wireTitle(wire, wire.c)}, ${row}: «${wire.v || "пусто"}»`;
}

function FailedEdits({ ws, edits }: { ws: string; edits: LocalEdit[] }) {
  return (
    <Alert tone="error" title={`Не легло в таблицу: ${edits.length}`} data-os-sheet-failed>
      <ul className="mt-1 flex flex-col gap-1">
        {edits.slice(0, 8).map((e) => (
          <li key={e.key} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span className="min-w-0">
              {describeEdit(e)} — {osEditReasonText(e.reason)}
            </span>
            <span className="ml-auto flex items-center gap-1">
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2"
                onClick={() => void retryOsSheetEdit(ws, e.key).catch((err) => toast.error(osSheetErrorText(err)))}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Повторить
              </Button>
              <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => dismissOsSheetEdit(ws, e.key)} aria-label="Скрыть">
                <X className="h-3.5 w-3.5" />
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </Alert>
  );
}

/** Что ещё едет в таблицу, а в сетке показать негде: новые строки и правки, чья строка успела сдвинуться. */
function PendingEdits({ edits }: { edits: LocalEdit[] }) {
  if (edits.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-dashed border-primary/40 bg-primary/5 px-3 py-2 text-sm" data-os-sheet-pending-rows>
      {edits.map((e) => (
        <p key={e.key} className="flex min-w-0 items-center gap-2 text-muted-foreground">
          <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-primary" aria-hidden />
          <span className="truncate">
            {"add" in e.wire
              ? `Новая строка отправляется в таблицу: ${e.wire.add
                  .slice(0, 4)
                  .map(([c, v]) => `${wireTitle(e.wire, c)} — ${v}`)
                  .join(" · ")}`
              : `Отправляется в таблицу: ${describeEdit(e)}`}
          </span>
        </p>
      ))}
    </div>
  );
}
