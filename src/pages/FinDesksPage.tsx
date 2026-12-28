import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { ArrowLeft, Users } from "lucide-react";
import { AccessDenied } from "@/components/common/AccessDenied";
import { EmptyState } from "@/components/common/EmptyState";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { DeskOriginalView } from "@/components/ossheet/DeskOriginalView";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { term, useSiteConfig } from "@/config/siteTerms";
import { useCurrentPeriodKey, usePeriodSettings } from "@/hooks/useCurrentPeriodKey";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspace } from "@/hooks/useWorkspace";
import { useDeskOriginal } from "@/services/deskOriginalService";
import { finViewShown, refreshFinView, useFinView, type FinViewDesk } from "@/services/finViewService";
import type { WorkspaceMember, WorkspacePage } from "@/types";
import { cn } from "@/utils/cn";
import { displayNameOf } from "@/utils/displayName";
import type { FinDeskView } from "@/utils/finDesk";
import { hasFullAccess } from "@/utils/permissions";
import { periodLabel } from "@/utils/periods";
import { matchesPersonQuery } from "@/utils/weekTemplate";

const FinViewersDialog = lazy(() => import("@/components/ossheet/FinViewersDialog"));

interface Row extends FinViewDesk {
  member: WorkspaceMember;
  name: string;
}

/**
 * «Финстолы» — заказы всех технарей и ОС из Google-таблицы (и свои), только просмотр. Раздел есть у
 * Owner и у тех, кому он его открыл; остальным страница отвечает так же, как
 * несуществующая. Сами столы Nova отсюда не открываются, и человеку, чей
 * Финстол смотрят, об этом ничто не говорит.
 */
export default function FinDesksPage() {
  const { activeWorkspaceId: ws, activeWorkspace, members } = useWorkspace();
  const permissions = usePermissions();
  const site = useSiteConfig();
  const phone = useIsMobile();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [viewersOpen, setViewersOpen] = useState(false);
  const [view, setView] = useState<FinDeskView>("clients");
  const [tab, setTab] = useState<string | null>(null);
  const uid = permissions.uid;
  const access = useFinView(uid, ws, permissions.isResolved);
  const shown = finViewShown(access, permissions);

  const rows = useMemo<Row[]>(() => {
    const byUid = new Map(members.map((m) => [m.uid, m]));
    return access.desks
      .flatMap((d) => {
        const member = byUid.get(d.uid);
        return member ? [{ ...d, member, name: displayNameOf(member) }] : [];
      })
      .sort((a, b) =>
        a.kind !== b.kind
          ? a.kind === "tech"
            ? -1
            : 1
          : // Себя ищут первым делом.
            Number(b.uid === uid) - Number(a.uid === uid) || a.name.localeCompare(b.name, "ru", { numeric: true })
      );
  }, [access.desks, members, uid]);
  const asked = params.get("desk");
  // На телефоне сначала список; на широком экране пустой половины не оставляем.
  const current = rows.find((r) => r.page === asked) ?? (phone ? null : (rows.find((r) => r.uid !== uid) ?? rows[0] ?? null));

  if (!permissions.isResolved || (access.status === "loading" && !access.on)) {
    return (
      <div className="flex flex-col gap-3 p-4 sm:p-6" aria-label="Загрузка">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }
  if (access.status === "error") {
    return (
      <div className="p-4 sm:p-6">
        <Alert
          tone="error"
          title="Страница не загрузилась"
          action={
            <Button size="sm" variant="outline" onClick={() => uid && ws && void refreshFinView(uid, ws)}>
              Повторить
            </Button>
          }
        >
          Проверьте связь и попробуйте ещё раз.
        </Alert>
      </div>
    );
  }
  // Без единого слова о разделе: кому он не открыт, тот о нём не узнаёт.
  if (!shown || !uid || !ws) return <AccessDenied title="Страница недоступна" reason="Здесь ничего нет." />;

  const found = query.trim() ? rows.filter((r) => matchesPersonQuery(query, [r.name])) : rows;
  const groups = [
    { kind: "tech", title: term("technician", "many", site), rows: found.filter((r) => r.kind === "tech") },
    { kind: "os", title: term("os", "many", site), rows: found.filter((r) => r.kind === "os") },
  ].filter((g) => g.rows.length > 0);

  const list = (
    <nav
      aria-label="Чей Финстол открыть"
      className={cn("flex min-h-0 flex-col gap-3 p-3", phone ? "flex-1" : "w-60 shrink-0 border-r border-border xl:w-64")}
      data-fin-people
    >
      {/* На телефоне название уже стоит в верхней шапке. */}
      <div className={cn("flex shrink-0 items-center gap-2", !permissions.actsAsOwner && "max-md:hidden")}>
        <h1 className="min-w-0 flex-1 truncate font-serif text-[22px] font-light leading-7 max-md:hidden">Финстолы</h1>
        {permissions.actsAsOwner && (
          <Button size="sm" variant="outline" className="max-md:min-h-11 max-md:flex-1" onClick={() => setViewersOpen(true)} data-fin-viewers-open>
            Кто смотрит
          </Button>
        )}
      </div>
      {rows.length > 8 && (
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Найти человека" aria-label="Найти человека" className="shrink-0" />
      )}
      <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1 pb-2">
        {groups.map((g) => (
          <section key={g.kind} aria-label={g.title}>
            <h2 className="px-2 pb-1 text-xs text-muted-foreground">{g.title}</h2>
            {g.rows.map((r) => {
              const active = r.page === current?.page;
              return (
                <button
                  key={r.page}
                  type="button"
                  aria-current={active || undefined}
                  className={cn(
                    "flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-lg px-2 text-left text-sm transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none md:min-h-9",
                    active && "bg-primary/10 font-medium text-foreground"
                  )}
                  onClick={() => setParams({ desk: r.page }, { replace: !phone })}
                  data-fin-person={r.uid}
                >
                  <MemberAvatar id={r.uid} name={r.member.name} photoURL={r.member.photoURL} className="h-7 w-7 shrink-0" />
                  <span className="min-w-0 truncate">{r.name}</span>
                  {r.uid === uid && <span className="shrink-0 text-xs font-normal text-muted-foreground">вы</span>}
                </button>
              );
            })}
          </section>
        ))}
        {rows.length > 0 && found.length === 0 && <p className="px-2 py-4 text-sm text-muted-foreground">Никого не нашлось.</p>}
        {rows.length === 0 && phone && <EmptyState bordered icon={<Users />} title="Столов пока нет" description="Появятся столы технарей и ОС — они будут здесь." />}
      </div>
    </nav>
  );

  return (
    <div className="flex min-h-0 flex-1" data-fin-desks>
      {(!phone || !current) && list}
      {current ? (
        <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label={`Финстол: ${current.name}`}>
          <header className="flex shrink-0 items-center gap-2.5 px-3 pb-1 pt-3 sm:px-4">
            {phone && (
              <Button size="icon" variant="ghost" className="h-11 w-11 shrink-0" aria-label="Ко всем людям" onClick={() => setParams({}, { replace: true })}>
                <ArrowLeft className="h-5 w-5" />
              </Button>
            )}
            <MemberAvatar id={current.uid} name={current.member.name} photoURL={current.member.photoURL} className="h-8 w-8 shrink-0" />
            <h2 className="min-w-0 truncate text-lg font-medium" data-fin-whose>
              {current.name}
            </h2>
            <span className="shrink-0 text-sm text-muted-foreground">
              {term(current.kind === "os" ? "os" : "technician", "one", site)}
            </span>
          </header>
          <OneDesk
            key={current.page}
            desk={current}
            uid={uid}
            ws={ws}
            members={members}
            isLead={hasFullAccess(permissions.role)}
            amountsHidden={Boolean(activeWorkspace?.hideAmounts)}
            view={view}
            onView={setView}
            tab={tab}
            onTab={setTab}
          />
        </section>
      ) : (
        !phone && (
          <div className="flex-1 p-6">
            <EmptyState bordered icon={<Users />} title="Столов пока нет" description="Появятся столы технарей и ОС — они будут здесь." />
          </div>
        )
      )}
      {permissions.actsAsOwner && viewersOpen && (
        <Suspense fallback={null}>
          <FinViewersDialog workspaceId={ws} me={uid} members={members} open onOpenChange={setViewersOpen} />
        </Suspense>
      )}
    </div>
  );
}

function OneDesk({
  desk,
  uid,
  ws,
  members,
  isLead,
  amountsHidden,
  view,
  onView,
  tab,
  onTab,
}: {
  desk: FinViewDesk;
  uid: string;
  ws: string;
  members: WorkspaceMember[];
  isLead: boolean;
  amountsHidden: boolean;
  view: FinDeskView;
  onView: (view: FinDeskView) => void;
  tab: string | null;
  onTab: (tab: string) => void;
}) {
  const state = useDeskOriginal(uid, ws, desk.page, true, true);
  const monthKey = useCurrentPeriodKey();
  const periods = usePeriodSettings();
  // Самого стола у смотрящего может не быть в списке — «Финстолу» от него нужны только эти поля.
  const page = useMemo(() => ({ id: desk.page, workspaceId: ws, osDesk: desk.kind === "os" }) as WorkspacePage, [desk.page, desk.kind, ws]);
  // Доступ сняли при открытой странице — раздел закрывается сразу, а не через пять минут.
  const denied = state.status === "ready" && !state.allowed;
  useEffect(() => {
    if (denied) void refreshFinView(uid, ws);
  }, [denied, uid, ws]);
  return (
    <DeskOriginalView
      page={page}
      uid={uid}
      state={state}
      only
      guest
      pastSince={null}
      view={view}
      onView={onView}
      tab={tab}
      onTab={onTab}
      deskTabName={periodLabel(monthKey, periods)}
      isOwnDesk={desk.uid === uid}
      isLead={isLead}
      isOwner={false}
      ownerInDisguise={false}
      amountsHidden={amountsHidden}
      members={members}
    />
  );
}
