import { useMemo, useState } from "react";
import { Link } from "react-router";
import { Archive, Inbox, Plus, Search, Users } from "lucide-react";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { EmptyState } from "@/components/common/EmptyState";
import { PageHeader, pageChipClass } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AddPersonDialog } from "@/components/people/AddPersonDialog";
import { PersonPanel, type PersonDesks } from "@/components/people/PersonPanel";
import { PERSON_ROLE_ICON } from "@/components/people/peopleUi";
import { useAuth } from "@/hooks/useAuth";
import { usePeople } from "@/hooks/usePeople";
import { usePermissions } from "@/hooks/usePermissions";
import { useUrlState } from "@/hooks/useUrlState";
import { useWorkspace } from "@/hooks/useWorkspace";
import { cn } from "@/utils/cn";
import {
  archivedPeople,
  nickKey,
  PERSON_ROLE_TAB,
  PERSON_ROLES,
  peopleOfRole,
  rolesText,
  type Person,
  type PersonRole,
} from "@/utils/peopleCache";
import type { WorkspaceMember, WorkspacePage } from "@/types";

type TeamTab = PersonRole | "archive";
const TEAM_TABS: TeamTab[] = [...PERSON_ROLES, "archive"];

/** Стол технаря: живой, не ОС и не дашборд; месячный — первым. */
function techDeskOf(uid: string, pages: readonly WorkspacePage[]): WorkspacePage | null {
  const own = pages.filter((p) => !p.osDesk && !p.isDashboard && !p.inactive && p.responsibleUserId === uid);
  own.sort((a, b) => Number(Boolean(b.autoMonthKey || b.technicianDesk)) - Number(Boolean(a.autoMonthKey || a.technicianDesk)));
  return own[0] ?? null;
}

function osDeskOf(uid: string, pages: readonly WorkspacePage[]): WorkspacePage | null {
  return pages.find((p) => p.id === `osdesk_${uid}`) ?? pages.find((p) => p.osDesk && p.responsibleUserId === uid) ?? null;
}

/**
 * «Команда» в новом виде (этап E, когда `people` включена и заполнена):
 * разделы по ролям (человек с несколькими ролями — в каждом своём),
 * «Архив» — фильтр, «ждёт входа» у людей без аккаунта. Управление — в
 * карточке человека. Настоящих имён здесь нет: только ник.
 */
export function PeopleTeamView() {
  const { profile } = useAuth();
  const { activeWorkspaceId, activeWorkspace, members, allPages } = useWorkspace();
  const permissions = usePermissions();
  const { people } = usePeople();
  const [tab, setTab] = useUrlState<TeamTab>("g", "os", { values: TEAM_TABS });
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const memberByUid = useMemo(() => {
    const map = new Map<string, WorkspaceMember>();
    for (const m of Array.isArray(members) ? members : []) if (m.uid) map.set(m.uid, m);
    return map;
  }, [members]);

  const counts = useMemo(() => {
    const out = {} as Record<TeamTab, number>;
    for (const r of PERSON_ROLES) out[r] = peopleOfRole(people, r).length;
    out.archive = archivedPeople(people).length;
    return out;
  }, [people]);

  if (!activeWorkspaceId) return null;
  const meUid = profile?.uid ?? "";
  const canManage = permissions.canManageUsers;
  const isOwnerView = permissions.actsAsOwner;
  const ownerUid = activeWorkspace?.ownerId ?? null;

  const isOwnerPerson = (p: Person) => {
    if (!p.uid) return false;
    return p.uid === ownerUid || memberByUid.get(p.uid)?.role === "owner";
  };

  const q = nickKey(query);
  const list = (tab === "archive" ? archivedPeople(people) : peopleOfRole(people, tab)).filter((p) => !q || nickKey(p.nick).includes(q));
  const open = openId ? people.find((p) => p.id === openId) ?? null : null;
  const desksOf = (p: Person): PersonDesks => ({
    os: p.uid ? osDeskOf(p.uid, allPages) : null,
    tech: p.uid ? techDeskOf(p.uid, allPages) : null,
  });

  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl p-4 sm:p-8">
      <PageHeader
        eyebrow="Workspace"
        title="Команда"
        description="Один человек — один ник. Роль решает, в каком разделе он виден."
        actions={
          canManage ? (
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" className="min-h-11 gap-1.5 sm:min-h-0">
                <Link to="/users">
                  <Inbox className="h-4 w-4" /> Заявки
                </Link>
              </Button>
              <Button className="min-h-11 gap-1.5 sm:min-h-0" onClick={() => setAdding(true)}>
                <Plus className="h-4 w-4" /> Человек
              </Button>
            </div>
          ) : undefined
        }
        filters={
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Разделы команды">
            {TEAM_TABS.map((t) => {
              const Icon = t === "archive" ? Archive : PERSON_ROLE_ICON[t];
              return (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  onClick={() => setTab(t)}
                  className={cn(pageChipClass(tab === t), "min-h-11 sm:min-h-0")}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t === "archive" ? "Архив" : PERSON_ROLE_TAB[t]}
                  <span className="font-mono tabular-nums opacity-80">{counts[t]}</span>
                </button>
              );
            })}
          </div>
        }
      />

      <div className="relative mb-4">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Ник" className="pl-9" aria-label="Поиск по нику" />
      </div>

      {list.length === 0 ? (
        <EmptyState
          bordered
          icon={<Users />}
          title={q ? "Никого не нашли" : tab === "archive" ? "Архив пуст" : "В разделе пока никого"}
          description={!q && tab !== "archive" && canManage ? "Добавьте человека кнопкой «+ Человек»." : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setOpenId(p.id)}
              className="flex min-h-[64px] min-w-0 items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 text-left transition-colors hover:bg-accent"
            >
              <MemberAvatar
                id={p.id}
                name={p.nick}
                photoURL={isOwnerView && p.uid ? memberByUid.get(p.uid)?.photoURL : null}
                className="h-10 w-10 shrink-0"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium">
                  {p.nick}
                  {p.uid && p.uid === meUid && <span className="ml-1.5 text-xs font-normal text-muted-foreground">(вы)</span>}
                </span>
                <span className="block truncate text-[12px] text-muted-foreground">{rolesText(p.roles)}</span>
              </span>
              {p.archived ? (
                <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">в архиве</span>
              ) : !p.uid ? (
                <span className="shrink-0 rounded-md bg-warning/12 px-1.5 py-0.5 text-[11px] text-warning">ждёт входа</span>
              ) : null}
            </button>
          ))}
        </div>
      )}

      {adding && (
        <AddPersonDialog workspaceId={activeWorkspaceId} people={people} onClose={() => setAdding(false)} />
      )}
      {open && (
        <PersonPanel
          key={open.id}
          workspaceId={activeWorkspaceId}
          person={open}
          people={people}
          member={open.uid ? memberByUid.get(open.uid) ?? null : null}
          desks={desksOf(open)}
          canManage={canManage}
          lockedReason={isOwnerPerson(open) && !isOwnerView ? "Ник и роли Owner меняет только Owner" : null}
          isOwnerView={isOwnerView}
          isMe={Boolean(open.uid && open.uid === meUid)}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}
