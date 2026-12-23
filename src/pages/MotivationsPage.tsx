import { useCallback, useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, FileSpreadsheet, Gift, Loader2, MoreHorizontal, Pencil, Search, Sparkles, Trash2, UserCog, X } from "lucide-react";
import { PageHeader, pageChipClass } from "@/components/common/PageHeader";
import { EmptyState } from "@/components/common/EmptyState";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { BackToTop } from "@/components/orders/beta/BackToTop";
import { MotivationEditor, type MotivationDraft } from "@/components/motivations/MotivationEditor";
import { MotivationBurst } from "@/components/motivations/MotivationBurst";
import type { MotivationsExcelKind } from "@/utils/motivationsExcel";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/sonner";
import { useAuth } from "@/hooks/useAuth";
import { usePermissions } from "@/hooks/usePermissions";
import { useUrlState } from "@/hooks/useUrlState";
import { useWorkspace } from "@/hooks/useWorkspace";
import {
  almatyToday,
  dayLabel,
  deleteMotivation,
  fetchMotivations,
  formatTenge,
  monthLabel,
  monthOf,
  restoreMotivation,
  saveMotivation,
  setMotivationPaid,
  setMotivationResponsible,
  shiftMonth,
  useMotivations,
  type Motivation,
} from "@/services/motivationService";
import type { WorkspaceMember } from "@/types";
import { confirmDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { displayNameOf, myDisplayName } from "@/utils/displayName";
import { formatCount } from "@/utils/format";
import { worksAsTechnician } from "@/utils/peopleDesks";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const RECENT_KEY = (ws: string) => `nova:motiv-recent:${ws}`;

function readRecent(ws: string): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY(ws)) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string").slice(0, 12) : [];
  } catch {
    return [];
  }
}

function pushRecent(ws: string, uid: string) {
  try {
    const next = [uid, ...readRecent(ws).filter((u) => u !== uid)].slice(0, 12);
    localStorage.setItem(RECENT_KEY(ws), JSON.stringify(next));
  } catch {
    // память «частых» — удобство, не данные
  }
}

function timeOf(ms: number): string {
  if (!ms) return "";
  return new Date(ms).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Almaty" });
}

/**
 * «Мотивашки» (просьба владельца 12.12.2026): ответственный (назначает Owner),
 * Тимлиды и Owner записывают технарю мотивашку; смотрят все. НЕ дашборд и НЕ
 * таблица — тёплая лента карточек по дням, сверху итог месяца и «Топ месяца».
 */

/** «Столбцы «Выдано»» в Excel — выбор человека, помнится на устройстве. Нет записи — есть. */
const EXCEL_PAID_KEY = "nova:motiv-excel-paid";
function readExcelPaid(): boolean {
  try {
    return localStorage.getItem(EXCEL_PAID_KEY) !== "0";
  } catch {
    return true;
  }
}

export default function MotivationsPage() {
  const { activeWorkspaceId, activeWorkspace, members } = useWorkspace();
  const { profile } = useAuth();
  const permissions = usePermissions();
  const uid = profile?.uid ?? "";
  const ws = activeWorkspaceId ?? "";
  const today = almatyToday();
  const currentMonth = monthOf(today);
  const [monthParam, setMonthParam] = useUrlState<string>("m", currentMonth);
  const month = MONTH_RE.test(monthParam) && monthParam <= currentMonth ? monthParam : currentMonth;
  const [mineParam, setMineParam] = useUrlState<"all" | "mine">("f", "all", { values: ["all", "mine"] });
  const state = useMotivations(activeWorkspaceId, month);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Motivation | null>(null);
  const [burst, setBurst] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const byUid = useMemo(() => new Map(members.map((m) => [m.uid, m])), [members]);
  const me = byUid.get(uid) ?? null;
  const ownerId = activeWorkspace?.ownerId ?? "";
  const iAmTech = worksAsTechnician(me) || (uid !== "" && uid === ownerId);
  const mine = iAmTech && mineParam === "mine";
  const senderName = useMemo(() => myDisplayName(profile, members), [profile, members]);

  // Кому можно записать: все, кто работает за столом (Технарь основной или
  // второй ролью, Owner; плюс создатель workspace). Себя — только Owner
  // (SQL motivation_save: NV422 для остальных). Создатель workspace виден
  // всегда, даже если его запись участника не «active».
  const iAmOwner = permissions.actsAsOwner || (uid !== "" && uid === ownerId);
  const technicians = useMemo(
    () =>
      members
        .filter((m) => {
          if (m.uid === uid && !iAmOwner) return false;
          if (m.uid === ownerId) return true;
          return m.status === "active" && worksAsTechnician(m);
        })
        .sort((a, b) => displayNameOf(a).localeCompare(displayNameOf(b), "ru")),
    [members, uid, ownerId, iAmOwner]
  );

  const data = state.data;
  const items = useMemo(() => {
    const all = data?.items ?? [];
    return mine ? all.filter((m) => m.recipientUid === uid) : all;
  }, [data, mine, uid]);
  const canWrite = Boolean(data?.canWrite);
  const responsibleUid = data?.settings.responsibleUid ?? null;
  const responsible = responsibleUid ? byUid.get(responsibleUid) ?? null : null;
  const isOwner = permissions.isResolved && permissions.actsAsOwner;

  const nameOf = useCallback(
    (uidOf: string, fallback: string) => {
      const m = byUid.get(uidOf);
      return m ? displayNameOf(m) : fallback || "—";
    },
    [byUid]
  );

  const frequentUids = useMemo(() => {
    if (!ws) return [];
    const counts = new Map<string, number>();
    for (const it of data?.items ?? []) counts.set(it.recipientUid, (counts.get(it.recipientUid) ?? 0) + 1);
    const recent = readRecent(ws);
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([u]) => u);
    return [...new Set([...recent.slice(0, 4), ...ranked])].slice(0, 6);
    // editorOpen — перечитать память «последних» при каждом открытии
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, ws, editorOpen]);

  // Частые причины — чипами в окне: одну и ту же «за отзыв клиента» не печатать каждый раз.
  const frequentNotes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const it of data?.items ?? []) {
      const note = it.note.trim();
      if (note) counts.set(note, (counts.get(note) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n).filter((n) => n.length <= 40).slice(0, 6);
  }, [data]);

  const total = items.reduce((s, it) => s + it.amount, 0);
  const top = useMemo(() => {
    const sums = new Map<string, { uid: string; name: string; sum: number; n: number }>();
    for (const it of data?.items ?? []) {
      const row = sums.get(it.recipientUid) ?? { uid: it.recipientUid, name: it.recipientName, sum: 0, n: 0 };
      row.sum += it.amount;
      row.n += 1;
      sums.set(it.recipientUid, row);
    }
    return [...sums.values()].sort((a, b) => b.sum - a.sum || b.n - a.n).slice(0, 3);
  }, [data]);

  // День → люди: несколько мотивашек одному человеку за день складываются в одну
  // карточку «2 раза: 5 000 + 50 000 = 55 000 ₸» (каждая запись внутри — со своими действиями).
  const days = useMemo(() => {
    const groups: Array<{ date: string; items: Motivation[]; sum: number; people: Array<{ uid: string; items: Motivation[]; sum: number }> }> = [];
    for (const it of items) {
      let day = groups[groups.length - 1];
      if (!day || day.date !== it.onDate) {
        day = { date: it.onDate, items: [], sum: 0, people: [] };
        groups.push(day);
      }
      day.items.push(it);
      day.sum += it.amount;
      let person = day.people.find((p) => p.uid === it.recipientUid);
      if (!person) {
        person = { uid: it.recipientUid, items: [], sum: 0 };
        day.people.push(person);
      }
      person.items.push(it);
      person.sum += it.amount;
    }
    // Внутри человека — по времени записи (сначала первая), чтобы «5к, потом ещё 5к» читалось по порядку.
    for (const day of groups) for (const p of day.people) p.items.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
    return groups;
  }, [items]);

  const openNew = () => {
    setEditing(null);
    setEditorOpen(true);
  };
  const openEdit = (it: Motivation) => {
    setEditing(it);
    setEditorOpen(true);
  };

  const onSave = async (draft: MotivationDraft): Promise<boolean> => {
    const target = byUid.get(draft.recipientUid);
    try {
      const saved = await saveMotivation(
        ws,
        {
          id: editing?.id,
          recipientUid: draft.recipientUid,
          recipientName: target ? displayNameOf(target) : editing?.recipientName ?? "",
          amount: draft.amount,
          note: draft.note,
          onDate: draft.onDate,
          authorName: senderName,
        },
        { uid, name: senderName }
      );
      pushRecent(ws, draft.recipientUid);
      setEditorOpen(false);
      if (editing) {
        toast.success("Мотивашка исправлена");
      } else {
        setBurst((n) => n + 1);
        toast.success(`${formatTenge(saved.amount)} → ${saved.recipientName || "технарю"}`, { description: "Мотивашка записана, получатель получит уведомление" });
        if (monthOf(saved.onDate) !== month) setMonthParam(monthOf(saved.onDate));
      }
      state.refresh();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось записать");
      return false;
    }
  };

  const onTogglePaid = async (it: Motivation) => {
    const next = !it.paid;
    state.patchLocal((list) => list.map((x) => (x.id === it.id ? { ...x, paid: next } : x)));
    try {
      await setMotivationPaid(ws, it.id, next);
    } catch (error) {
      state.patchLocal((list) => list.map((x) => (x.id === it.id ? { ...x, paid: it.paid } : x)));
      toast.error(error instanceof Error ? error.message : "Не удалось отметить");
    }
  };

  const onDelete = async (it: Motivation) => {
    state.patchLocal((list) => list.filter((x) => x.id !== it.id));
    try {
      await deleteMotivation(ws, it.id);
      toast("Мотивашка удалена", {
        description: `${formatTenge(it.amount)} · ${nameOf(it.recipientUid, it.recipientName)}`,
        action: {
          label: "Отменить",
          onClick: () => {
            void restoreMotivation(ws, it.id)
              .then(() => state.refresh())
              .catch((error) => toast.error(error instanceof Error ? error.message : "Не удалось вернуть"));
          },
        },
      });
    } catch (error) {
      state.refresh();
      toast.error(error instanceof Error ? error.message : "Не удалось удалить");
    }
  };

  const onPickResponsible = async (next: string | null) => {
    if (next === null && responsibleUid) {
      const ok = await confirmDialog({
        title: "Снять ответственного?",
        description: "Записывать мотивашки останутся Тимлиды и Owner.",
        confirmLabel: "Снять",
      });
      if (!ok) return;
    }
    try {
      await setMotivationResponsible(ws, next);
      setPickerOpen(false);
      toast.success(next ? `Ответственный — ${nameOf(next, "")}` : "Ответственный снят");
      state.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось назначить");
    }
  };

  /** «Скачать Excel»: месяцы читаем заново — в файле свежие данные, а не экран. */
  const [excelPaid, setExcelPaidState] = useState(() => readExcelPaid());
  const setExcelPaid = (on: boolean) => {
    setExcelPaidState(on);
    try {
      localStorage.setItem(EXCEL_PAID_KEY, on ? "1" : "0");
    } catch {
      /* приватный режим — выбор живёт до перезагрузки */
    }
  };
  const onExport = async (months: string[], kind: MotivationsExcelKind) => {
    if (exporting) return;
    setExporting(true);
    try {
      // Генератор грузится только по нажатию.
      const [{ downloadMotivationsExcel }, ...parts] = await Promise.all([
        import("@/utils/motivationsExcel"),
        ...months.map((m) => fetchMotivations(ws, m)),
      ]);
      const all = parts.flatMap((p) => p.items).filter((it) => !mine || it.recipientUid === uid);
      if (!all.length) {
        toast.info("За это время мотивашек нет — скачивать нечего");
        return;
      }
      downloadMotivationsExcel({ items: all, months, nameOf, kind, withPaid: excelPaid, suffix: mine ? nameOf(uid, "") : undefined });
      toast.success("Excel скачан");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось скачать Excel");
    } finally {
      setExporting(false);
    }
  };
  const exportYear = month.slice(0, 4);
  // С января по открытый год: в текущем — по этот месяц, в прошлом — все двенадцать.
  const yearMonths = Array.from({ length: 12 }, (_, i) => `${exportYear}-${String(i + 1).padStart(2, "0")}`).filter((m) => m <= currentMonth);

  const monthName = monthLabel(month);
  const isCurrent = month === currentMonth;
  const loading = state.loading && !data;
  // Месяц не прочитался: «мотивашек пока нет» и «не назначен» были бы неправдой.
  const unread = !loading && !data && Boolean(state.error);

  return (
    <div className="motiv-page mx-auto w-full min-w-0 max-w-3xl p-4 sm:p-8">
      <PageHeader
        eyebrow="Команда"
        title={
          <span className="inline-flex items-center gap-2">
            Мотивашки
            <Sparkles className="h-5 w-5 text-[hsl(var(--warning))]" aria-hidden />
          </span>
        }
        titleText="Мотивашки"
        description="Тёплые бонусы технарям: кому, сколько и за что."
        actions={
          canWrite && state.available !== false ? (
            <button
              type="button"
              onClick={openNew}
              className="motiv-cta flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-[15px] font-medium text-primary-foreground shadow-sm hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Gift className="h-5 w-5" aria-hidden />
              Мотивашка
            </button>
          ) : undefined
        }
      />

      {state.available === false ? (
        <Alert tone="info">«Мотивашки» ещё не включены в базе — Owner вставит SQL, и раздел заработает.</Alert>
      ) : (
        <div className="flex flex-col gap-5">
          {/* Ответственный: Owner выбирает, остальные видят, кто это. */}
          {!unread && (
            <div className="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-2 rounded-xl border border-border bg-card px-3 py-2 sm:gap-x-3">
              <UserCog className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="text-[13px] text-muted-foreground">Ответственный</span>
              {loading ? (
                <Skeleton className="h-6 w-32" />
              ) : responsibleUid ? (
                <span className="flex min-w-0 items-center gap-2">
                  <MemberAvatar id={responsibleUid} name={responsible?.name} photoURL={responsible?.photoURL} className="h-6 w-6 shrink-0" />
                  <span className="truncate text-[14px] font-medium text-foreground">{nameOf(responsibleUid, "")}</span>
                  {responsibleUid === uid && <span className="rounded-md bg-primary/12 px-1.5 py-0.5 text-[11px] text-primary">вы</span>}
                </span>
              ) : (
                <span className="text-[14px] text-foreground">не назначен</span>
              )}
              {isOwner && (
                <button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  className="ml-auto min-h-11 rounded-lg border border-border px-3 text-[13px] text-foreground hover:bg-accent sm:min-h-9"
                >
                  {responsibleUid ? "Сменить" : "Назначить"}
                </button>
              )}
            </div>
          )}

          {/* Месяц и «Мои». */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-xl border border-border bg-card">
              <button
                type="button"
                aria-label="Прошлый месяц"
                onClick={() => setMonthParam(shiftMonth(month, -1))}
                className="flex h-11 w-11 items-center justify-center rounded-l-xl text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="min-w-[9.5rem] px-1 text-center text-[14px] font-medium text-foreground" aria-live="polite">
                {monthName}
              </span>
              <button
                type="button"
                aria-label="Следующий месяц"
                disabled={isCurrent}
                onClick={() => setMonthParam(shiftMonth(month, 1))}
                className="flex h-11 w-11 items-center justify-center rounded-r-xl text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-35 disabled:hover:bg-transparent"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            {!isCurrent && (
              <button type="button" onClick={() => setMonthParam(currentMonth)} className={pageChipClass(false)}>
                Этот месяц
              </button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  disabled={exporting}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3 text-[14px] font-medium text-foreground hover:bg-accent disabled:opacity-60"
                >
                  {exporting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <FileSpreadsheet className="h-4 w-4 text-success" aria-hidden />}
                  {exporting ? "Готовлю…" : "Скачать Excel"}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64">
                {(
                  [
                    ["simple", "Простой", "кому сколько за период"],
                    ["detailed", "Подробный", "каждая: сумма, дата, причина"],
                  ] as const
                ).map(([kind, title, hint], i) => (
                  <div key={kind} data-motiv-excel={kind}>
                    {i > 0 && <DropdownMenuSeparator />}
                    <DropdownMenuLabel className="flex flex-col gap-0.5 py-1.5">
                      <span className="text-[13px] font-medium text-foreground">{title}</span>
                      <span className="text-[12px] font-normal text-muted-foreground">{hint}</span>
                    </DropdownMenuLabel>
                    <DropdownMenuItem className="min-h-11 pl-4 sm:min-h-9" onSelect={() => void onExport([month], kind)}>
                      {monthName}
                    </DropdownMenuItem>
                    {yearMonths.length > 1 && (
                      <DropdownMenuItem className="min-h-11 pl-4 sm:min-h-9" onSelect={() => void onExport(yearMonths, kind)}>
                        Весь {exportYear} год
                      </DropdownMenuItem>
                    )}
                  </div>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuCheckboxItem
                  className="min-h-11 sm:min-h-9"
                  checked={excelPaid}
                  onSelect={(e) => e.preventDefault()}
                  onCheckedChange={(on) => setExcelPaid(on === true)}
                >
                  Столбцы «Выдано»
                </DropdownMenuCheckboxItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {iAmTech && (
              <div className="ml-auto flex gap-1.5" role="group" aria-label="Чьи мотивашки">
                <button type="button" aria-pressed={!mine} onClick={() => setMineParam("all")} className={pageChipClass(!mine)}>
                  Все
                </button>
                <button type="button" aria-pressed={mine} onClick={() => setMineParam("mine")} className={pageChipClass(mine)}>
                  Мои
                </button>
              </div>
            )}
          </div>

          {unread && (
            <Alert
              tone="error"
              title="Не удалось загрузить мотивашки"
              action={
                <Button size="sm" variant="outline" onClick={state.refresh}>
                  Повторить
                </Button>
              }
            >
              {state.error}
            </Alert>
          )}

          {loading ? (
            <LoadingSkeleton />
          ) : unread ? null : (
            <>
              {/* Тёплая карточка месяца. */}
              {(data?.items.length ?? 0) > 0 && (
                <section className="motiv-hero relative overflow-hidden rounded-2xl border p-4 sm:p-5" aria-label="Итог месяца">
                  <p className="text-[13px] text-muted-foreground">{mine ? `Вам в ${isCurrent ? "этом месяце" : monthName.toLowerCase()}` : isCurrent ? "В этом месяце" : monthName}</p>
                  <p className="mt-1 text-[17px] leading-snug text-foreground sm:text-[19px]">
                    {items.length > 0 ? (
                      <>
                        {formatCount(items.length, ["мотивашка", "мотивашки", "мотивашек"])}{" "}
                        <span className="whitespace-nowrap">
                          на <b className="font-mono font-semibold tabular-nums">{formatTenge(total)}</b>
                        </span>
                      </>
                    ) : (
                      "Вам пока ничего — всё впереди"
                    )}
                  </p>
                  {!mine && top.length > 0 && (
                    <div className="mt-4">
                      <p className="eyebrow mb-2">Топ месяца</p>
                      <ol className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-3">
                        {top.map((t, i) => (
                          <li
                            key={t.uid}
                            className={cn(
                              "motiv-top flex min-w-0 items-center gap-2.5 rounded-xl px-2.5 py-2 sm:flex-1",
                              t.uid === uid && "motiv-top-me"
                            )}
                          >
                            <span className="motiv-top-place w-5 shrink-0 text-center font-mono text-[13px] tabular-nums" aria-label={`${i + 1} место`}>
                              {i + 1}
                            </span>
                            <MemberAvatar id={t.uid} name={byUid.get(t.uid)?.name ?? t.name} photoURL={byUid.get(t.uid)?.photoURL} className="h-8 w-8 shrink-0" />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[14px] font-medium text-foreground">{nameOf(t.uid, t.name)}</span>
                              <span className="block font-mono text-[12px] tabular-nums text-muted-foreground">{formatTenge(t.sum)}</span>
                            </span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </section>
              )}

              {days.length === 0 ? (
                <EmptyState
                  bordered
                  icon={<Gift aria-hidden />}
                  title={mine ? "Вам в этом месяце мотивашек пока нет" : isCurrent ? "В этом месяце мотивашек пока нет" : `В ${monthName.toLowerCase()} мотивашек не было`}
                  description={canWrite ? "Нажмите «Мотивашка» — выбрать технаря, сумму и за что." : "Как только ответственный запишет мотивашку, она появится здесь."}
                  action={
                    canWrite ? (
                      <button
                        type="button"
                        onClick={openNew}
                        className="flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-[14px] text-primary-foreground hover:bg-primary/90"
                      >
                        <Gift className="h-4 w-4" aria-hidden />
                        Мотивашка
                      </button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="flex flex-col gap-6">
                  {days.map((day) => (
                    <section key={day.date} aria-label={dayLabel(day.date, today)}>
                      <header className="mb-2 flex items-baseline justify-between gap-3 px-1">
                        <h2 className="text-[13px] font-medium text-foreground">{dayLabel(day.date, today)}</h2>
                        <span className="font-mono text-[12px] tabular-nums text-muted-foreground">{formatTenge(day.sum)}</span>
                      </header>
                      <ul className="flex flex-col gap-2">
                        {day.people.map((p) =>
                          p.items.length === 1 ? (
                            <MotivationCard
                              key={p.items[0].id}
                              item={p.items[0]}
                              isMine={p.uid === uid}
                              recipientName={nameOf(p.uid, p.items[0].recipientName)}
                              recipient={byUid.get(p.uid) ?? null}
                              authorName={nameOf(p.items[0].createdBy, p.items[0].createdByName)}
                              canWrite={canWrite}
                              onEdit={() => openEdit(p.items[0])}
                              onDelete={() => void onDelete(p.items[0])}
                              onTogglePaid={() => void onTogglePaid(p.items[0])}
                            />
                          ) : (
                            <MotivationGroupCard
                              key={`${day.date}:${p.uid}`}
                              items={p.items}
                              sum={p.sum}
                              isMine={p.uid === uid}
                              recipientName={nameOf(p.uid, p.items[0].recipientName)}
                              recipient={byUid.get(p.uid) ?? null}
                              authorOf={(it) => nameOf(it.createdBy, it.createdByName)}
                              canWrite={canWrite}
                              onEdit={openEdit}
                              onDelete={(it) => void onDelete(it)}
                              onTogglePaid={(it) => void onTogglePaid(it)}
                            />
                          )
                        )}
                      </ul>
                    </section>
                  ))}
                </div>
              )}
            </>
          )}
          <BackToTop />
        </div>
      )}

      {canWrite && (
        <MotivationEditor
          open={editorOpen}
          onOpenChange={setEditorOpen}
          editing={editing}
          technicians={technicians}
          frequentUids={frequentUids}
          frequentNotes={frequentNotes}
          onSave={onSave}
        />
      )}
      {isOwner && (
        <ResponsiblePicker
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          members={members}
          current={responsibleUid}
          onPick={(next) => void onPickResponsible(next)}
        />
      )}
      {burst > 0 && <MotivationBurst key={burst} onDone={() => setBurst(0)} />}
    </div>
  );
}

function LoadingSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Загрузка">
      <Skeleton className="h-32 w-full rounded-2xl" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center gap-3 rounded-xl border border-border p-3">
          <Skeleton className="h-10 w-10 rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3 w-1/2" />
          </div>
          <Skeleton className="h-5 w-20" />
        </div>
      ))}
    </div>
  );
}

function MotivationCard({
  item,
  isMine,
  recipientName,
  recipient,
  authorName,
  canWrite,
  onEdit,
  onDelete,
  onTogglePaid,
}: {
  item: Motivation;
  isMine: boolean;
  recipientName: string;
  recipient: WorkspaceMember | null;
  authorName: string;
  canWrite: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onTogglePaid: () => void;
}) {
  return (
    <li className={cn("motiv-card group relative flex items-start gap-3 rounded-xl border border-border bg-card p-3 sm:p-3.5", isMine && "motiv-card-me")}>
      <div className="relative shrink-0">
        <MemberAvatar id={item.recipientUid} name={recipient?.name ?? recipientName} photoURL={recipient?.photoURL} className="h-10 w-10" />
        <span className="motiv-gift absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full text-[11px]" aria-hidden>
          🎁
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="truncate text-[15px] font-medium text-foreground">{recipientName}</span>
          {isMine && <span className="rounded-md bg-primary/12 px-1.5 py-0.5 text-[11px] font-medium text-primary">вам</span>}
        </div>
        {item.note && <p className="mt-0.5 break-words text-[14px] leading-5 text-foreground/90">за {item.note}</p>}
        <p className="mt-1 text-[12px] text-muted-foreground">
          записал(а) {authorName}
          {item.createdAt ? ` · ${timeOf(item.createdAt)}` : ""}
          {item.paid && <span className="ml-1.5 inline-flex items-center gap-0.5 text-[hsl(var(--success))]">· <Check className="h-3 w-3" aria-hidden /> выдано</span>}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="motiv-amount font-mono text-[16px] font-semibold tabular-nums text-foreground sm:text-[17px]">{formatTenge(item.amount)}</span>
        {canWrite && <EntryActions paid={item.paid} onEdit={onEdit} onDelete={onDelete} onTogglePaid={onTogglePaid} />}
      </div>
    </li>
  );
}

function EntryActions({
  paid,
  onEdit,
  onDelete,
  onTogglePaid,
}: {
  paid: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onTogglePaid: () => void;
}) {
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={onTogglePaid}
        aria-pressed={paid}
        title={paid ? "Снять «Выдано»" : "Отметить «Выдано»"}
        className={cn(
          "flex min-h-11 items-center gap-1 rounded-lg border px-2.5 text-[12px] sm:min-h-8",
          paid ? "border-[hsl(var(--success)/0.4)] bg-[hsl(var(--success)/0.12)] text-[hsl(var(--success))]" : "border-border text-muted-foreground hover:text-foreground"
        )}
      >
        <Check className="h-3.5 w-3.5" aria-hidden />
        Выдано
      </button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Действия"
            className="flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground sm:h-8 sm:w-8"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onEdit}>
            <Pencil className="mr-2 h-4 w-4" aria-hidden />
            Исправить
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onDelete} className="text-destructive focus:text-destructive">
            <Trash2 className="mr-2 h-4 w-4" aria-hidden />
            Удалить
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** Несколько мотивашек одному человеку за день: «N раза: 5 000 + 50 000 = 55 000 ₸», ниже — каждая запись. */
function MotivationGroupCard({
  items,
  sum,
  isMine,
  recipientName,
  recipient,
  authorOf,
  canWrite,
  onEdit,
  onDelete,
  onTogglePaid,
}: {
  items: Motivation[];
  sum: number;
  isMine: boolean;
  recipientName: string;
  recipient: WorkspaceMember | null;
  authorOf: (it: Motivation) => string;
  canWrite: boolean;
  onEdit: (it: Motivation) => void;
  onDelete: (it: Motivation) => void;
  onTogglePaid: (it: Motivation) => void;
}) {
  const n = items.length;
  const times = n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? "раза" : "раз";
  const paidAll = items.every((it) => it.paid);
  return (
    <li className={cn("motiv-card relative rounded-xl border border-border bg-card p-3 sm:p-3.5", isMine && "motiv-card-me")}>
      <div className="flex items-start gap-3">
        <div className="relative shrink-0">
          <MemberAvatar id={items[0].recipientUid} name={recipient?.name ?? recipientName} photoURL={recipient?.photoURL} className="h-10 w-10" />
          <span className="motiv-gift absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full text-[11px]" aria-hidden>
            🎁
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="truncate text-[15px] font-medium text-foreground">{recipientName}</span>
            {isMine && <span className="rounded-md bg-primary/12 px-1.5 py-0.5 text-[11px] font-medium text-primary">вам</span>}
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              {n} {times}
            </span>
            {paidAll && (
              <span className="inline-flex items-center gap-0.5 text-[12px] text-[hsl(var(--success))]">
                <Check className="h-3 w-3" aria-hidden /> всё выдано
              </span>
            )}
          </div>
          <p className="mt-1 break-words font-mono text-[13px] tabular-nums text-muted-foreground">
            {items.map((it) => formatTenge(it.amount)).join(" + ")}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end">
          <span className="text-[11px] text-muted-foreground">итого</span>
          <span className="motiv-amount font-mono text-[17px] font-semibold tabular-nums text-foreground sm:text-[18px]">{formatTenge(sum)}</span>
        </div>
      </div>
      <ol className="mt-3 flex flex-col divide-y divide-border rounded-lg border border-border/70 bg-background/40">
        {items.map((it, i) => (
          <li key={it.id} className="flex items-center gap-3 px-3 py-2">
            <span className="w-5 shrink-0 text-center font-mono text-[12px] tabular-nums text-muted-foreground">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-mono text-[14px] font-semibold tabular-nums text-foreground">{formatTenge(it.amount)}</span>
                {it.note && <span className="break-words text-[13px] text-foreground/90">за {it.note}</span>}
              </div>
              <p className="text-[12px] text-muted-foreground">
                {authorOf(it)}
                {it.createdAt ? ` · ${timeOf(it.createdAt)}` : ""}
                {!canWrite && it.paid && <span className="ml-1.5 text-[hsl(var(--success))]">· выдано</span>}
              </p>
            </div>
            {canWrite && (
              <EntryActions paid={it.paid} onEdit={() => onEdit(it)} onDelete={() => onDelete(it)} onTogglePaid={() => onTogglePaid(it)} />
            )}
          </li>
        ))}
      </ol>
    </li>
  );
}

function ResponsiblePicker({
  open,
  onOpenChange,
  members,
  current,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  members: WorkspaceMember[];
  current: string | null;
  onPick: (uid: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return members
      .filter((m) => m.status === "active")
      .filter((m) => !q || [displayNameOf(m), m.name, m.nickname ?? ""].join(" ").toLowerCase().includes(q))
      .sort((a, b) => displayNameOf(a).localeCompare(displayNameOf(b), "ru"));
  }, [members, query]);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setQuery("");
        onOpenChange(next);
      }}
    >
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-md flex-col gap-3 overflow-x-hidden">
        <DialogTitle className="pr-10 font-serif text-[22px] font-light">Ответственный за мотивашки</DialogTitle>
        <DialogDescription className="text-[13px]">
          Один человек на workspace. Записывать могут он, Тимлиды и Owner; смотрят все.
        </DialogDescription>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Найти человека…"
            className="h-11 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-[14px] outline-none focus:border-primary focus:ring-1 focus:ring-primary"
          />
        </div>
        <div className="flex min-h-[7.5rem] flex-1 flex-col overflow-y-auto rounded-xl border border-border">
          {list.map((m) => (
            <button
              key={m.uid}
              type="button"
              onClick={() => onPick(m.uid)}
              className={cn("flex min-h-12 items-center gap-3 px-3 text-left hover:bg-accent", m.uid === current && "bg-primary/10")}
            >
              <MemberAvatar id={m.uid} name={m.name} photoURL={m.photoURL} className="h-8 w-8 shrink-0" />
              <span className="min-w-0 flex-1 truncate text-[14px] text-foreground">{displayNameOf(m)}</span>
              {m.uid === current && <Check className="h-4 w-4 text-primary" aria-label="сейчас" />}
            </button>
          ))}
        </div>
        {current && (
          <button
            type="button"
            onClick={() => onPick(null)}
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-border text-[13px] text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" aria-hidden />
            Снять ответственного
          </button>
        )}
      </DialogContent>
    </Dialog>
  );
}
