import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Copy, ExternalLink, FileSpreadsheet, Link2, Lock, UserRoundSearch, X } from "lucide-react";
import { EmptyState } from "@/components/common/EmptyState";
import { pageChipClass } from "@/components/common/PageHeader";
import { DeskOriginalTotals } from "@/components/ossheet/DeskOriginalTotals";
import { MonthSheetsNotice } from "@/components/ossheet/MonthSheetsNotice";
import { OsSheetGrid } from "@/components/ossheet/OsSheetGrid";
import { OsSheetSetupDialog } from "@/components/ossheet/OsSheetSetupDialog";
import { SheetNamesDialog } from "@/components/ossheet/SheetNamesDialog";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { refreshDeskOriginal, setDeskOriginalOn, sheetNameErrorText } from "@/services/deskOriginalService";
import type { OsSheetSnapshot } from "@/services/osSheetService";
import { copyText } from "@/services/promptService";
import type { WorkspaceMember, WorkspacePage } from "@/types";
import { cn } from "@/utils/cn";
import { formatDate, timeAgo } from "@/utils/date";
import { deskOriginalCash, fitForPhone, isUpsellSheet, personColumnTitle, pickOriginalTab, sheetRowsWord, type DeskOriginalState } from "@/utils/deskOriginal";
import { OS_SHEET_IDLE, osSheetAliveAt, osSheetLink, osSheetWaitText } from "@/utils/osSheet";
import { personLabel } from "@/utils/peopleDesks";

/** Правок у «Оригинала» нет — сетке отдаём пустой снимок. */
const NO_EDITS: OsSheetSnapshot = { state: OS_SHEET_IDLE, edits: [] };
const noEdit = () => undefined;

function useNow(stepMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), stepMs);
    return () => clearInterval(t);
  }, [stepMs]);
  return now;
}

/**
 * «Оригинал» на столе (просьба 23.12.2026): вместо таблицы Nova — листы
 * Google-таблицы ОС, где стоят только заказы человека этого стола. Чужие
 * строки отсекает база (20261070_desk_original.sql). ТОЛЬКО ПРОСМОТР у всех,
 * и у Owner тоже: «оригинал никто не может менять».
 */
export function DeskOriginalView({
  page,
  uid,
  state,
  tab: chosen,
  onTab,
  deskTabName,
  isOwnDesk,
  isLead,
  isOwner,
  ownerInDisguise,
  amountsHidden,
  members,
}: {
  page: WorkspacePage;
  uid: string;
  state: DeskOriginalState;
  tab: string | null;
  onTab: (name: string) => void;
  /** Месяц, открытый на столе, — с него начинается и «Оригинал». */
  deskTabName: string | null;
  isOwnDesk: boolean;
  isLead: boolean;
  isOwner: boolean;
  /** Owner смотрит сайт под другой ролью — подключать таблицу ему надо из своей. */
  ownerInDisguise: boolean;
  /** В компании включено «Скрыть суммы» — тогда «Оригинал» только у руководства. */
  amountsHidden: boolean;
  members: WorkspaceMember[];
}) {
  const ws = page.workspaceId;
  const now = useNow();
  const phone = useIsMobile();
  const [setupOpen, setSetupOpen] = useState(false);
  const [namesOpen, setNamesOpen] = useState(false);
  const lead = isLead && state.lead;
  const all = state.tabs ?? [];
  // Лист без столбца с именами человеку ничего не скажет; руководству — видно, что он передаётся зря.
  const own = all.filter((t) => t.sheet);
  const tabs = lead || own.length === 0 ? all : own;
  const known = state.names.length > 0;
  const tab = pickOriginalTab(tabs, chosen, deskTabName);
  const sheet = useMemo(() => (tab?.sheet && phone ? fitForPhone(tab.sheet) : (tab?.sheet ?? null)), [tab, phone]);
  const cash = useMemo(() => deskOriginalCash(state.tabs), [state.tabs]);
  const person = members.find((m) => m.uid === state.person) ?? null;
  const personName = person ? personLabel(person) : null;
  const columnWord = state.kind === "os" ? "столбце ОС" : "столбце технаря";
  // Выбранная ячейка — под таблицей целиком: длинный текст в клетку не влезает,
  // а подсказки по наведению на телефоне нет.
  const [cell, setCell] = useState<{ tab: string; r: number; c: number } | null>(null);
  const cellText = cell && sheet && cell.tab === sheet.meta.name && cell.r > 0 ? (sheet.rows[cell.r]?.cells[cell.c] ?? "").trim() : "";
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
          ? "«Оригинал» выключен — кнопку видите только вы"
          : amountsHidden
            ? "«Оригинал» включён — пока суммы скрыты, его видит только руководство"
            : state.pushedAt === null
              ? "«Оригинал» включён — кнопка появится, когда таблица передаст листы"
              : "«Оригинал» включён на всех столах"
      );
    } catch (error) {
      toast.error(sheetNameErrorText(error, "Не получилось переключить. Проверьте связь и попробуйте ещё раз."));
    } finally {
      setSwitching(null);
    }
  };

  let body: ReactNode;
  if (state.status === "error" && !state.tabs) {
    body = (
      <Alert
        tone="error"
        title="Оригинал не загрузился"
        action={
          <Button size="sm" variant="outline" onClick={refresh}>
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
        description="Подключите её один раз — и у каждого на столе появится «Оригинал» с его заказами."
        action={
          <Button onClick={() => setSetupOpen(true)}>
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
            <Button variant="outline" onClick={() => setSetupOpen(true)}>
              <Link2 className="h-4 w-4" />
              Подключение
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
              : `Ваш ник в Nova не совпал с именем в ${columnWord}. Попросите руководство связать их: «Оригинал» → «Выбрать имя».`
        }
        action={
          lead && state.person ? (
            <Button onClick={() => setNamesOpen(true)}>
              <UserRoundSearch className="h-4 w-4" />
              Выбрать имя
            </Button>
          ) : undefined
        }
      />
    );
  } else if (!sheet) {
    body = (
      <EmptyState
        bordered
        icon={<FileSpreadsheet />}
        title={`На листе «${tab.name}» нет столбца ${state.kind === "os" ? "ОС" : "технаря"}`}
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

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden px-3 pb-3 pt-1 sm:px-4" data-desk-original>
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
            «Оригинал» на столах
          </label>
          <p className="min-w-0 flex-1 text-xs text-muted-foreground max-sm:order-last max-sm:basis-full">
            {!on
              ? "Выключен: кнопки ни у кого нет, вид открыт только вам."
              : amountsHidden
                ? "Включён, но в компании скрыты суммы — сейчас «Оригинал» видит только руководство."
                : state.pushedAt === null
                  ? "Включён: кнопка появится у всех, когда таблица передаст первые листы."
                  : "Включён: каждый видит кнопку и свои заказы."}
          </p>
          {/* Всегда на виду: в плашке месяца кнопка пропадала вместе с плашкой (жалоба 23.12.2026). */}
          <Button
            size="sm"
            variant="outline"
            className="ml-auto shrink-0 [@media(pointer:coarse)]:h-11"
            onClick={() => setSetupOpen(true)}
            data-desk-original-setup
          >
            <Link2 className="h-4 w-4 max-sm:hidden" />
            Подключение
          </Button>
        </div>
      )}
      {tabs.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-start gap-x-3 gap-y-2 lg:flex-nowrap">
          <div className="flex min-w-0 max-w-full flex-1 flex-wrap items-center gap-x-3 gap-y-2 max-lg:basis-full">
            {known && (
              <div
                className="-mx-3 flex min-w-0 max-w-[calc(100%+1.5rem)] items-center gap-1.5 overflow-x-auto px-3 max-sm:w-[calc(100%+1.5rem)] sm:mx-0 sm:flex-wrap sm:px-0"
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
            <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground" data-desk-original-status>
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
              {known && tab?.sheet && tab.count > 0 && (
                <>
                  <span aria-hidden>·</span>
                  <span>
                    {sheetRowsWord(tab.name, tab.count)}, имя в таблице: {state.names.join(", ")}
                  </span>
                </>
              )}
            </p>
          </div>
          {lead && (
            <div className="flex shrink-0 items-center gap-1.5">
              <Button size="sm" variant="ghost" className="[@media(pointer:coarse)]:h-11" onClick={() => setNamesOpen(true)}>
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
      )}
      {isOwner && (
        <MonthSheetsNotice key={ws} workspaceId={ws} shown={all.map((t) => t.name)} setupOpen={setupOpen} onSetup={() => setSetupOpen(true)} />
      )}
      {/* Заказов мало — итоги стоят сразу под ними, а не у нижнего края экрана. */}
      <div className={cn("flex min-h-0 flex-col items-stretch overflow-y-auto", !(known && cash) && "flex-1")}>{body}</div>
      {known && cash && <DeskOriginalTotals cash={cash} current={tab?.name ?? null} />}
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
