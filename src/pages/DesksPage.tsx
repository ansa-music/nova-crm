import { lazy, useEffect, useMemo, useState } from "react";
import { Archive, ArchiveRestore, LayoutGrid, List, MoreHorizontal, Search } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router";
import { EmptyState } from "@/components/common/EmptyState";
import { DeskCoverGrid } from "@/components/dashboard/DeskCoverGrid";
import { DeskCoverStrip } from "@/components/dashboard/DeskCoverStrip";
import { restoreDesk, retireDesk } from "@/components/desks/deskRetireActions";
import { AllDesksAccessButton } from "@/components/desks/AllDesksAccessButton";
import { DeskEditAccessButton } from "@/components/desks/DeskEditAccessButton";
import { DeskListView, type DeskListRow } from "@/components/desks/DeskListView";
import { RequestDeskViewButton } from "@/components/pagesnav/RequestDeskViewButton";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/sonner";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/useAuth";
import { useLeaderboard } from "@/hooks/useLeaderboard";
import { useNavModel } from "@/hooks/useNavModel";
import { usePresenceMap } from "@/hooks/usePresenceMap";
import { useUrlState } from "@/hooks/useUrlState";
import { useUserPageNav } from "@/hooks/useUserPageNav";
import { usePeopleDesks } from "@/hooks/usePeopleDesks";
import { usePermissions } from "@/hooks/usePermissions";
import { useViewRequests } from "@/hooks/useViewRequests";
import { useWorkspace } from "@/hooks/useWorkspace";
import { formatDate } from "@/utils/date";
import { deskFromLocation, deskHref, deskNavState } from "@/utils/deskLinks";
import { myDisplayName } from "@/utils/displayName";
import { canOpenDesk, deskOwnerName, personLabel, resolvedCoverUrl } from "@/utils/peopleDesks";
import { PageHeader, pageChipClass } from "@/components/common/PageHeader";
import { DesksModeSwitch } from "@/components/layout/SignatureSwitches";
import { cn } from "@/utils/cn";
import { useSiteConfig, useTerms } from "@/config/siteTerms";
import { useStudioMode } from "@/config/studio";
import { loadTechniciansPage } from "@/config/pageLoaders";
import { isModuleEnabled } from "@/types/siteConfig";
import type { WorkspacePage } from "@/types";

type DeskChip = "all" | "mine" | "others" | "hidden";
const DESK_CHIPS: readonly DeskChip[] = ["all", "mine", "others", "hidden"];

/**
 * Поиск переживает уход на стол и F5. В sessionStorage, а не в адресе: поле,
 * которым управляет адрес, теряет буквы при быстром наборе (роутер меняет
 * адрес в transition).
 */
const DESKS_QUERY_KEY = "nova:desks-query";
function readDesksQuery(): string {
  try {
    return sessionStorage.getItem(DESKS_QUERY_KEY) ?? "";
  } catch {
    return "";
  }
}

const DESKS_VIEW_KEY = "nova:desks-view";
function readDesksView(): "list" | "covers" {
  try {
    return localStorage.getItem(DESKS_VIEW_KEY) === "covers" ? "covers" : "list";
  } catch {
    return "list";
  }
}

const TechniciansPage = lazy(loadTechniciansPage);

export default function DesksPage() {
  const permissions = usePermissions();
  const site = useSiteConfig();
  const studio = useStudioMode();
  const params = new URLSearchParams(useLocation().search);
  const profilesEnabled = permissions.canSeeTechnicians && !studio && isModuleEnabled(site, "technicians");
  const view = params.get("v");
  // Keep the /desks route active in the sidebar, including when selecting a profile.
  if (profilesEnabled && (view === "arena" || (!view && !params.has("f")))) {
    return <TechniciansPage />;
  }
  return <DeskDirectory profilesEnabled={profilesEnabled} />;
}

function DeskDirectory({ profilesEnabled }: { profilesEnabled: boolean }) {
  const t = useTerms();
  const navigate = useNavigate();
  const location = useLocation();
  const { profile } = useAuth();
  const { activeWorkspaceId, members, pages, inactivePages, osDesks } = useWorkspace();
  const permissions = usePermissions();
  // Столы ОС — на этой же странице, ниже столов технарей (просьба Nurba
  // 13.10.2026: «все столы — там и ОС, и тех»). Показываем, если раздел
  // «Столы ОС» есть у роли в модели меню (роль и модули Конструктора).
  const osDesksOn = useNavModel().items.some((item) => item.key === "os-desks");
  const { isLoadingWorkspaceData, ownerUid } = usePeopleDesks();
  const { requestView, latestForPage, reload } = useViewRequests(activeWorkspaceId, profile?.uid ?? null);
  const leaderboard = useLeaderboard(activeWorkspaceId);
  const [query, setQuery] = useState(readDesksQuery);
  useEffect(() => {
    try {
      if (query) sessionStorage.setItem(DESKS_QUERY_KEY, query);
      else sessionStorage.removeItem(DESKS_QUERY_KEY);
    } catch {
      /* без sessionStorage — поиск только на этот заход */
    }
  }, [query]);
  const [inactiveOpen, setInactiveOpen] = useState(false);
  // Чип — в адресе (`?f=mine`): «Назад» со стола и F5 его не сбрасывают.
  const [chipParam, setChip] = useUrlState<DeskChip>("f", "all", { values: DESK_CHIPS });
  // Вид: список (умолчание, 25.09.2026 — «страница столы неудобная») или
  // обложки. Помнится в адресе и на устройстве.
  const [directoryView, setViewState] = useUrlState<"directory" | "list" | "covers">("v", "directory", { values: ["directory", "list", "covers"] });
  const view = directoryView === "directory" ? readDesksView() : directoryView;
  const setView = (v: "list" | "covers") => {
    setViewState(v);
    try {
      localStorage.setItem(DESKS_VIEW_KEY, v);
    } catch {
      /* без localStorage — только на этот заход */
    }
  };
  const lastActiveOf = usePresenceMap(activeWorkspaceId);
  const { pinnedIds, togglePin } = useUserPageNav(profile?.uid);

  const progressByPageId = useMemo(() => {
    const next: Record<string, number> = {};
    for (const entry of leaderboard) {
      if (!(entry.grandTotal > 0)) continue;
      const percent =
        typeof entry.percent === "number" && Number.isFinite(entry.percent)
          ? entry.percent
          : Math.round((entry.doneTotal / entry.grandTotal) * 100);
      next[entry.pageId] = percent;
    }
    return next;
  }, [leaderboard]);

  const ownerId = ownerUid ?? members.find((m) => m.role === "owner")?.uid ?? null;
  // Owner: may open every desk.
  const isOwner = permissions.hasFullDeskAccess;
  const uid = profile?.uid;

  // Hidden desks stand with everyone else — the cover shows «Скрыт» and the
  // table stays closed without the responsible person's permission.
  const mine = useMemo(() => pages.filter((page) => page.responsibleUserId === uid), [pages, uid]);
  const others = useMemo(() => pages.filter((page) => page.responsibleUserId !== uid), [pages, uid]);
  // «Скрытые» — и скрытые ответственным, и закрытые «только для Owner».
  const hidden = useMemo(() => pages.filter((page) => page.hiddenByResponsible || page.ownerOnly), [pages]);
  // Скрытых столов больше нет — нет и чипа «Скрытые»: показываем все.
  const chip: DeskChip = chipParam === "hidden" && hidden.length === 0 ? "all" : chipParam;
  const scoped = chip === "mine" ? mine : chip === "others" ? others : chip === "hidden" ? hidden : pages;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return scoped;
    return scoped.filter((page) => {
      const who = deskOwnerName(members, page) || "";
      return page.name.toLowerCase().includes(q) || who.toLowerCase().includes(q);
    });
  }, [scoped, members, query]);

  const chips: { id: DeskChip; label: string; count: number }[] = [
    { id: "all", label: "Все", count: pages.length },
    { id: "mine", label: "Мои", count: mine.length },
    { id: "others", label: "Чужие", count: others.length },
    ...(hidden.length > 0 ? [{ id: "hidden" as const, label: "Скрытые", count: hidden.length }] : []),
  ];

  // Список: свои столы сверху, потом закреплённые, потом остальные по имени.
  const listRows = useMemo<DeskListRow[]>(() => {
    const pinnedSet = new Set(pinnedIds);
    const rows = filtered.map((page) => {
      const owner = members.find((m) => m.uid === page.responsibleUserId) ?? null;
      return {
        page,
        owner,
        lastActiveAt: lastActiveOf(owner),
        percent: progressByPageId[page.id] ?? null,
        openable: mayOpen(page),
        pending: latestForPage(page.id)?.status === "pending",
        pinned: pinnedSet.has(page.id),
        mine: page.responsibleUserId === uid,
      };
    });
    return rows.sort(
      (a, b) =>
        Number(b.mine) - Number(a.mine) ||
        Number(b.pinned) - Number(a.pinned) ||
        a.page.name.localeCompare(b.page.name, "ru")
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, members, pinnedIds, progressByPageId, uid, lastActiveOf, latestForPage]);

  const inactiveSorted = useMemo(
    () => inactivePages.slice().sort((a, b) => (b.inactiveAt ?? 0) - (a.inactiveAt ?? 0)),
    [inactivePages]
  );

  // Столы ОС тем же списком: свой первым, дальше по названию. Чипы «Мои /
  // Чужие» и поиск действуют и на них; «Скрытые» — это про столы технарей.
  const osRows = useMemo<DeskListRow[]>(() => {
    if (!osDesksOn || chip === "hidden") return [];
    const q = query.trim().toLowerCase();
    return osDesks
      .filter((page) => (chip === "mine" ? page.responsibleUserId === uid : chip === "others" ? page.responsibleUserId !== uid : true))
      .map((page) => {
        const owner = members.find((m) => m.uid === page.responsibleUserId) ?? null;
        return {
          // Стол ОС заводится с `hiddenByResponsible`, но читать его может любой
          // участник — значок «скрыт от других» в списке был бы неправдой.
          page: page.hiddenByResponsible ? { ...page, hiddenByResponsible: false } : page,
          owner,
          lastActiveAt: lastActiveOf(owner),
          percent: null,
          openable: permissions.canAccessPage(page),
          pending: latestForPage(page.id)?.status === "pending",
          pinned: false,
          mine: page.responsibleUserId === uid,
        };
      })
      .filter(({ page, owner }) => !q || page.name.toLowerCase().includes(q) || personLabel(owner).toLowerCase().includes(q))
      .sort((a, b) => Number(b.mine) - Number(a.mine) || a.page.name.localeCompare(b.page.name, "ru"));
  }, [osDesksOn, osDesks, chip, query, members, uid, permissions, lastActiveOf, latestForPage]);

  function mayOpen(page: WorkspacePage) {
    return canOpenDesk({
      page,
      uid: profile?.uid,
      isOwner,
      deskBlocked: permissions.deskBlocked,
      seesAllDesks: permissions.seesAllDesks,
    });
  }

  /** Открыть стол так, чтобы «Назад» вернул сюда же — с тем же видом и чипом. */
  function openDesk(page: WorkspacePage) {
    navigate(deskHref(page.id), { state: deskNavState(deskFromLocation(location)) });
  }

  /** Стол «только для Owner» ведёт Owner — в неактуальные и обратно его переводит только он. */
  function mayRetire(page: WorkspacePage) {
    return permissions.canRetireDesks && (!page.ownerOnly || permissions.actsAsOwner);
  }

  async function sendRequest(page: WorkspacePage) {
    if (page.ownerOnly) throw new Error("Стол открыт только Owner");
    const toUid = page.responsibleUserId || ownerId;
    if (!toUid) throw new Error("Нет ответственного у стола");
    await requestView(page, myDisplayName(profile, members), toUid);
    await reload();
  }

  /** Запрос просмотра закрытого стола ОС — разрешает сам ОС. */
  async function requestOsDesk(page: WorkspacePage) {
    if (permissions.canAccessPage(page) || latestForPage(page.id)?.status === "pending") return;
    try {
      await sendRequest(page);
      toast.success("Запрос отправлен");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось отправить запрос");
    }
  }

  async function requestFromCard(page: WorkspacePage) {
    if (page.ownerOnly || mayOpen(page)) return;
    if (latestForPage(page.id)?.status === "pending") return;
    try {
      await sendRequest(page);
      toast.success("Запрос отправлен");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось отправить запрос");
    }
  }

  if (isLoadingWorkspaceData) {
    return (
      <div className="mx-auto w-full min-w-0 max-w-6xl p-5 sm:p-8 lg:p-10">
        <Skeleton className="mb-6 h-10 w-48" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="aspect-[4/3] w-full rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="relative mx-auto w-full min-w-0 max-w-6xl p-5 sm:p-8 lg:p-10">
      <DesksModeSwitch />
      <PageHeader
        eyebrow={t("studio", "one")}
        title={t("desk")==="Столы"?"Технари":t("desk")}
        description="Обложки видны всем. Свой стол открывается сразу, чужой и скрытый — после разрешения."
        actions={
          <>
            {profilesEnabled && (
              <Button asChild className="min-h-11">
                <Link to="/desks">3D-профили</Link>
              </Button>
            )}
            {/* Только Owner: разом открыть все столы на просмотр или закрыть. */}
            {permissions.isWorkspaceOwner && activeWorkspaceId && (
              <AllDesksAccessButton workspaceId={activeWorkspaceId} pages={pages} members={members} />
            )}
            {/* Только Owner: кто правит столы технарей — все, никто или выборочно. */}
            {(permissions.actsAsOwner) && activeWorkspaceId && <DeskEditAccessButton />}
            {inactivePages.length > 0 && (
              <Button type="button" variant="outline" className="min-h-11 gap-1.5" onClick={() => setInactiveOpen(true)}>
                <Archive className="h-3.5 w-3.5" />
                Неактуальные
                <span className="font-mono text-[11px] tabular text-muted-foreground">{inactivePages.length}</span>
              </Button>
            )}
            <label className="flex h-11 w-full items-center gap-2 rounded-full border border-primary/30 bg-card/80 px-4 text-[13px] text-muted-foreground sm:w-64">
              <Search className="h-3.5 w-3.5 shrink-0" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Название стола"
                className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
              />
            </label>
          </>
        }
        filters={
          <>
            {chips.map((item) => (
              <button key={item.id} type="button" onClick={() => setChip(item.id)} className={pageChipClass(chip === item.id)}>
                {item.label}
                <span className="tabular-nums text-[10px] opacity-80">{item.count}</span>
              </button>
            ))}
            <span className="ml-auto inline-flex rounded-md border border-border p-0.5" role="group" aria-label="Вид">
              <button
                type="button"
                aria-pressed={view === "list"}
                onClick={() => setView("list")}
                className={cn("flex h-10 w-11 items-center justify-center rounded-[5px] sm:h-8 sm:w-9", view === "list" ? "bg-primary/12 text-primary" : "text-muted-foreground hover:text-foreground")}
                title="Списком"
              >
                <List className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-pressed={view === "covers"}
                onClick={() => setView("covers")}
                className={cn("flex h-10 w-11 items-center justify-center rounded-[5px] sm:h-8 sm:w-9", view === "covers" ? "bg-primary/12 text-primary" : "text-muted-foreground hover:text-foreground")}
                title="Обложками"
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
            </span>
          </>
        }
      />

      {/* Подпись группы — только когда ниже есть вторая группа, столы ОС. */}
      {osRows.length > 0 && filtered.length > 0 ? (
        <h2 className="mb-2 text-sm font-semibold">
          {t("technician")}
          <span className="ml-1.5 font-mono text-[11px] font-normal tabular-nums text-muted-foreground">{filtered.length}</span>
        </h2>
      ) : null}
      {filtered.length > 0 && view === "list" ? (
        <DeskListView
          rows={listRows}
          onRequest={(page) => void requestFromCard(page)}
          onTogglePin={(page) => togglePin(page.id)}
          renderMenu={
            permissions.canRetireDesks
              ? (page) =>
                  mayRetire(page) ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label={`Действия со столом «${page.name}»`}>
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => void retireDesk(page, members, permissions.uid)}>
                          <Archive className="h-4 w-4" /> В неактуальные
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null
              : undefined
          }
        />
      ) : filtered.length > 0 ? (
        <DeskCoverGrid
          pages={filtered}
          members={members}
          ownerUid={ownerUid}
          canOpen={mayOpen}
          onOpen={openDesk}
          onRequest={(page) => void requestFromCard(page)}
          isPending={(page) => latestForPage(page.id)?.status === "pending"}
          progressByPageId={progressByPageId}
          renderAction={(page) => (
            <RequestDeskViewButton
              page={page}
              mine={latestForPage(page.id)}
              canOpen={mayOpen(page)}
              onRequest={() => sendRequest(page)}
            />
          )}
          renderCorner={
            permissions.canRetireDesks
              ? (page) =>
                  mayRetire(page) ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-9 w-9 rounded-full border border-white/20 bg-black/45 text-white backdrop-blur-sm hover:bg-black/65 hover:text-white"
                          aria-label={`Действия со столом «${page.name}»`}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => void retireDesk(page, members, permissions.uid)}>
                          <Archive className="h-4 w-4" /> В неактуальные
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null
              : undefined
          }
        />
      ) : osRows.length > 0 ? null : (
        <EmptyState
          className="rounded-2xl border border-primary/25 bg-card py-16"
          title={query.trim() || chip !== "all" ? "Нет таких столов" : "Пока нет столов"}
        />
      )}

      {osRows.length > 0 ? (
        <section className={cn(filtered.length > 0 && "mt-8")} aria-label={t("osDesk")}>
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold">
              {t("osDesk")}
              <span className="ml-1.5 font-mono text-[11px] font-normal tabular-nums text-muted-foreground">{osRows.length}</span>
            </h2>
            {/* Сводка за месяц (заказы, цена, апсейл, касса) — на отдельной странице: она читает строки столов. */}
            <Link to="/os-desks" className="text-xs text-primary underline-offset-2 hover:underline">
              Сводка за месяц →
            </Link>
          </div>
          <DeskListView rows={osRows} onRequest={(page) => void requestOsDesk(page)} />
        </section>
      ) : null}

      <Sheet open={inactiveOpen} onOpenChange={setInactiveOpen}>
        <SheetContent side="right" className="flex w-full max-w-md flex-col overflow-y-auto p-0">
          <SheetHeader className="border-b border-primary/25 px-5 py-4 pr-12">
            <SheetTitle>Неактуальные столы</SheetTitle>
            <p className="text-sm text-muted-foreground">
              Их нет в «Столах», на дашборде и в «Технарях». Вкладки и строки сохранены
              {permissions.canRetireDesks ? " — стол можно вернуть в любой момент." : "."}
            </p>
          </SheetHeader>
          <div className="flex flex-col gap-3 p-4">
            {inactiveSorted.length === 0 ? (
              <p className="text-sm text-muted-foreground">Неактуальных столов нет.</p>
            ) : (
              inactiveSorted.map((page) => {
                const who = deskOwnerName(members, page);
                const by = personLabel(members.find((m) => m.uid === page.inactiveBy) ?? null);
                const openable = mayOpen(page);
                return (
                  <div key={page.id} className="overflow-hidden rounded-xl border border-primary/25 bg-card">
                    <div className="opacity-60 grayscale">
                      <DeskCoverStrip coverUrl={resolvedCoverUrl(page, ownerUid)} name={page.name} ratio="thumb" />
                    </div>
                    <div className="flex flex-col gap-2 p-3">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{page.name}</p>
                        <p className="truncate text-[12px] text-muted-foreground">
                          {[who, page.ownerOnly ? "только Owner" : null, page.inactiveAt ? `неактуален с ${formatDate(page.inactiveAt, "d MMM yyyy")}` : null, by ? `убрал(а) ${by}` : null]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      {(openable || mayRetire(page)) && (
                        <div className="flex gap-2">
                          {openable && (
                            <Button type="button" size="sm" variant="outline" className="min-h-11 flex-1" onClick={() => openDesk(page)}>
                              Открыть
                            </Button>
                          )}
                          {mayRetire(page) && (
                            <Button
                              type="button"
                              size="sm"
                              className="min-h-11 flex-1 gap-1.5"
                              onClick={() => void restoreDesk(page, members, permissions.uid)}
                            >
                              <ArchiveRestore className="h-3.5 w-3.5" />
                              Вернуть в столы
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
