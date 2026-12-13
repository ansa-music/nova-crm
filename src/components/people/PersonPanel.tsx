import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Archive, ArchiveRestore, Check, ChevronDown, Eye, Headset, Loader2, Lock, Pencil, Plus, Send, Wrench, X } from "lucide-react";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { toast } from "@/components/ui/sonner";
import { confirmDialog } from "@/utils/appDialog";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { refreshWorkspaceMembers } from "@/hooks/useWorkspace";
import {
  archivePerson,
  fetchInviteLink,
  INTERN_ONLY_HINT,
  invitePerson,
  isInternOnly,
  peopleErrorText,
  personInviteUrl,
  renamePerson,
  setPersonRoles,
  type PersonInvite,
} from "@/services/peopleService";
import { ensureTechDesk } from "@/services/managerPageQuota";
import { deskHref } from "@/utils/deskLinks";
import { NICK_MAX, normalizeNick, PERSON_ROLE_LABEL, type Person, type PersonRole } from "@/utils/peopleCache";
import { InviteLinkBlock, NickCheckLine, nickCheckAllows, PERSON_ROLE_ICON, RoleToggles, useNickCheck } from "@/components/people/peopleUi";
import type { WorkspaceMember, WorkspacePage } from "@/types";

export interface PersonDesks {
  os: WorkspacePage | null;
  tech: WorkspacePage | null;
}

/**
 * Карточка человека (этап E) — одно место управления: ник с карандашом,
 * роли, столы, приглашение, архив, «Личные данные» (только Owner).
 * На компьютере — боковая панель, на телефоне — лист снизу.
 */
export function PersonPanel({
  workspaceId,
  person,
  people,
  member,
  desks,
  canManage,
  lockedReason,
  isOwnerView,
  isMe,
  onClose,
}: {
  workspaceId: string;
  person: Person;
  people: readonly Person[];
  member: WorkspaceMember | null;
  desks: PersonDesks;
  /** Owner и Тимлид. */
  canManage: boolean;
  /** Ник и роли закрыты (Owner меняет только Owner) — причина. */
  lockedReason: string | null;
  isOwnerView: boolean;
  isMe: boolean;
  onClose: () => void;
}) {
  const mobile = useIsMobile();
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(person.nick);
  const [busy, setBusy] = useState<null | "rename" | "roles" | "invite" | "archive" | "desk">(null);
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<PersonInvite | null>(null);
  const [privateOpen, setPrivateOpen] = useState(false);
  const check = useNickCheck({ workspaceId, nick: renaming ? draft : "", people, exceptId: person.id, current: person.nick });
  const editable = canManage && !lockedReason;

  async function run(kind: NonNullable<typeof busy>, fn: () => Promise<void>) {
    setBusy(kind);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(peopleErrorText(e));
    } finally {
      setBusy(null);
    }
  }

  const saveRename = () =>
    run("rename", async () => {
      const nick = normalizeNick(draft);
      await renamePerson(workspaceId, person.id, nick);
      setRenaming(false);
      toast.success(`Теперь «${nick}» — везде`);
    });

  const saveRoles = (roles: PersonRole[]) =>
    run("roles", async () => {
      if (roles.length === 0) {
        setError("Нужна хотя бы одна роль");
        return;
      }
      await setPersonRoles(workspaceId, person.id, roles);
      // У привязанного человека база меняет и роль участника — освежаем список.
      if (person.uid) void refreshWorkspaceMembers(workspaceId).catch(() => undefined);
    });

  // Новому технарю стол заводит база сама; кнопка — для тех, кто в команде давно.
  const createDesk = () =>
    run("desk", async () => {
      if (!person.uid) return;
      const res = await ensureTechDesk(workspaceId, person.uid);
      toast.success(res.state === "restored" ? `Стол «${res.name}» возвращён` : `Стол «${res.name}» готов`);
    });

  const makeInvite = () =>
    run("invite", async () => {
      setInvite(await invitePerson(workspaceId, person.id));
    });

  const toggleArchive = () =>
    run("archive", async () => {
      if (!person.archived) {
        const ok = await confirmDialog({
          title: `«${person.nick}» в архив?`,
          description: "Ник останется занятым, старые заказы и подписи не изменятся. Из выбора он пропадёт. Вернуть можно одной кнопкой.",
          confirmLabel: "В архив",
          cancelLabel: "Отмена",
        });
        if (!ok) return;
      }
      await archivePerson(workspaceId, person.id, !person.archived);
      toast.success(person.archived ? `«${person.nick}» вернулся в команду` : `«${person.nick}» в архиве`);
    });

  const internOnly = isInternOnly(person.roles);

  // Действующая ссылка «ждёт входа» — показываем сразу, без выдачи новой.
  useEffect(() => {
    if (!canManage || person.uid || person.archived || isInternOnly(person.roles)) return;
    let alive = true;
    fetchInviteLink(workspaceId, person.id)
      .then((link) => alive && link && setInvite((prev) => prev ?? link))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [canManage, workspaceId, person.id, person.uid, person.archived, person.roles]);
  const workRoles = person.roles.filter((r) => r === "os" || r === "tech");

  const body = (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 items-start gap-3">
        <MemberAvatar id={person.id} name={person.nick} photoURL={isOwnerView ? member?.photoURL : null} className="h-14 w-14 shrink-0" />
        <div className="min-w-0 flex-1">
          {renaming ? (
            <form
              className="flex flex-col gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (nickCheckAllows(check)) void saveRename();
              }}
            >
              <Input
                autoFocus
                value={draft}
                maxLength={NICK_MAX}
                autoComplete="off"
                aria-label="Новый ник"
                onChange={(e) => setDraft(e.target.value)}
              />
              <NickCheckLine state={check} onUseSuggestion={setDraft} />
              <div className="flex gap-2">
                <Button type="submit" className="min-h-11 gap-1.5" disabled={!nickCheckAllows(check) || busy === "rename"}>
                  {busy === "rename" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Сохранить
                </Button>
                <Button type="button" variant="ghost" className="min-h-11" onClick={() => setRenaming(false)}>
                  Отмена
                </Button>
              </div>
            </form>
          ) : (
            <div className="flex min-w-0 items-center gap-1">
              <h2 className="min-w-0 truncate text-2xl font-semibold tracking-[-0.02em]">{person.nick}</h2>
              {editable && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Переименовать"
                  title="Переименовать"
                  onClick={() => {
                    setDraft(person.nick);
                    setRenaming(true);
                  }}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
              )}
            </div>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px]">
            {person.roles.map((r) => {
              const Icon = PERSON_ROLE_ICON[r];
              return (
                <span key={r} className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5">
                  <Icon className="h-3.5 w-3.5" /> {PERSON_ROLE_LABEL[r]}
                </span>
              );
            })}
            {person.archived ? (
              <span className="rounded-md bg-muted px-1.5 py-0.5 text-muted-foreground">в архиве</span>
            ) : !person.uid ? (
              <span className="rounded-md bg-warning/12 px-1.5 py-0.5 text-warning">ждёт входа</span>
            ) : null}
            {isMe && <span className="text-muted-foreground">(вы)</span>}
          </div>
        </div>
      </div>

      {lockedReason && canManage && (
        <p className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <Lock className="h-3.5 w-3.5 shrink-0" /> {lockedReason}
        </p>
      )}

      {workRoles.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-[12px] text-muted-foreground">{workRoles.length > 1 ? "Столы · по одному на роль" : "Стол"}</p>
          <div className={workRoles.length > 1 ? "grid grid-cols-2 gap-2" : "grid grid-cols-1 gap-2"}>
            {workRoles.includes("os") && <DeskLink kind="os" page={desks.os} />}
            {workRoles.includes("tech") && (
              <DeskLink
                kind="tech"
                page={desks.tech}
                waiting={!person.uid}
                busy={busy === "desk"}
                onCreate={canManage && person.uid && !person.archived ? () => void createDesk() : undefined}
              />
            )}
          </div>
        </div>
      )}

      {canManage && (
        <div className="flex flex-col gap-1.5">
          <p className="text-[12px] text-muted-foreground">Роли · ник не меняется</p>
          <RoleToggles value={person.roles} onChange={(r) => void saveRoles(r)} disabled={!editable || busy === "roles"} />
        </div>
      )}

      {error && <Alert tone="error">{error}</Alert>}

      {canManage && (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="min-h-11 gap-1.5" onClick={() => void makeInvite()} disabled={busy === "invite" || person.archived || internOnly}>
            {busy === "invite" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            <span className="truncate">{person.uid ? "Пригласить заново" : "Пригласить"}</span>
          </Button>
          <Button
            variant={person.archived ? "secondary" : "ghost"}
            className="min-h-11 gap-1.5"
            onClick={() => void toggleArchive()}
            disabled={busy === "archive" || (!person.archived && Boolean(lockedReason))}
          >
            {person.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
            {person.archived ? "Вернуть" : "В архив"}
          </Button>
        </div>
      )}

      {canManage && internOnly && <p className="text-[12px] text-muted-foreground">{INTERN_ONLY_HINT}</p>}

      {invite && <InviteLinkBlock url={personInviteUrl(invite.token)} nick={person.nick} expiresAt={invite.expiresAt} />}

      {isOwnerView && (
        <div className="rounded-xl border border-border">
          <button
            type="button"
            aria-expanded={privateOpen}
            onClick={() => setPrivateOpen((v) => !v)}
            className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-[13px]"
          >
            <Eye className="h-4 w-4 text-muted-foreground" />
            <span className="flex-1">Личные данные · видит только Owner</span>
            <ChevronDown className={privateOpen ? "h-4 w-4 rotate-180 transition-transform" : "h-4 w-4 transition-transform"} />
          </button>
          {privateOpen && (
            <div className="grid gap-1.5 px-3 pb-3 text-sm">
              <div className="min-w-0 break-words">
                <span className="text-muted-foreground">Имя: </span>
                {member?.name?.trim() || "—"}
              </div>
              <div className="min-w-0 break-all">
                <span className="text-muted-foreground">Почта: </span>
                {member?.email?.trim() || "—"}
              </div>
              {!person.uid && <p className="text-[12px] text-muted-foreground">Аккаунта ещё нет — человек не входил по ссылке.</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <Sheet open onOpenChange={(open) => !open && !busy && onClose()}>
      <SheetContent
        side={mobile ? "bottom" : "right"}
        className={mobile ? "w-full" : "flex w-[min(26rem,100vw)] max-w-md flex-col overflow-y-auto"}
        hideClose
      >
        <SheetHeader className="flex-row items-center justify-between gap-2 space-y-0">
          <SheetTitle className="text-sm text-muted-foreground">Человек</SheetTitle>
          <SheetDescription className="sr-only">Ник, роли, столы и приглашение</SheetDescription>
          <Button variant="ghost" size="icon" aria-label="Закрыть" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </SheetHeader>
        {body}
      </SheetContent>
    </Sheet>
  );
}

function DeskLink({
  kind,
  page,
  waiting = false,
  busy = false,
  onCreate,
}: {
  kind: "os" | "tech";
  page: WorkspacePage | null;
  /** Человек ещё не вошёл — стол появится сам вместе с ним. */
  waiting?: boolean;
  busy?: boolean;
  onCreate?: () => void;
}) {
  const Icon = kind === "os" ? Headset : Wrench;
  const label = kind === "os" ? "Стол ОС" : "Стол технаря";
  if (!page && onCreate) {
    return (
      <Button variant="outline" className="min-h-11 justify-start gap-1.5" disabled={busy} onClick={onCreate}>
        {busy ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <Plus className="h-4 w-4 shrink-0" />}
        <span className="truncate">Создать стол</span>
      </Button>
    );
  }
  if (!page) {
    return (
      <div className="flex min-h-11 items-center gap-1.5 rounded-lg border border-dashed border-border px-3 text-[13px] text-muted-foreground">
        <Icon className="h-4 w-4 shrink-0" /> <span className="truncate">{waiting && kind === "tech" ? "Стол появится сам после входа" : `${label}: нет стола`}</span>
      </div>
    );
  }
  return (
    <Button asChild variant="outline" className="min-h-11 justify-start gap-1.5">
      <Link to={deskHref(page.id)}>
        <Icon className="h-4 w-4 shrink-0" />
        <span className="truncate">{label}</span>
      </Link>
    </Button>
  );
}
