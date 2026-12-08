import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, Check, Link2, Loader2, Plus, Search, Sparkles, UserPlus, Users } from "lucide-react";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import { NickCheckLine, nickCheckAllows, RoleToggles, useNickCheck } from "@/components/people/peopleUi";
import { approveJoinAsPerson, INTERN_ONLY_HINT, isInternOnly, peopleErrorText, suggestForJoin } from "@/services/peopleService";
import { refreshWorkspaceMembers } from "@/hooks/useWorkspace";
import { usePeople } from "@/hooks/usePeople";
import { usePermissions } from "@/hooks/usePermissions";
import { cn } from "@/utils/cn";
import { NICK_MAX, nickKey, normalizeNick, rolesText, similarPeople, type Person, type PersonRole } from "@/utils/peopleCache";
import type { JoinRequest } from "@/types";

function rolesFromRequest(request: JoinRequest): PersonRole[] {
  if (request.requestedRole === "os") return ["os"];
  if (request.requestedRole === "manager") return ["tech"];
  return [];
}

/**
 * Одобрение заявки в новой системе (этап E): «Новый человек» (ник из заявки +
 * роли) или «Это уже есть в команде» (подсказки базы и поиск по людям без
 * аккаунта). Записывает `person_approve_join` — одна функция базы.
 */
export function ApprovePersonJoinDialog({
  workspaceId,
  request,
  onClose,
  onApproved,
}: {
  workspaceId: string;
  request: JoinRequest;
  onClose: () => void;
  onApproved: () => Promise<void> | void;
}) {
  const { people } = usePeople();
  const permissions = usePermissions();
  const isOwnerView = permissions.actsAsOwner;
  const [mode, setMode] = useState<"" | "new" | "existing">("");
  const [nick, setNick] = useState(request.requestedNick?.trim() ?? "");
  const [roles, setRoles] = useState<PersonRole[]>(() => rolesFromRequest(request));
  const [picked, setPicked] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [suggested, setSuggested] = useState<Person[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = useNickCheck({ workspaceId, nick: mode === "new" ? nick : "", people });

  // Подсказки базы; нет ответа — те же правила похожести на клиенте.
  const localSimilar = useMemo(() => similarPeople(request.requestedNick ?? "", people, 3), [request.requestedNick, people]);
  useEffect(() => {
    let alive = true;
    suggestForJoin(workspaceId, request.uid)
      .then((list) => alive && setSuggested(list))
      .catch(() => alive && setSuggested(null));
    return () => {
      alive = false;
    };
  }, [workspaceId, request.uid]);
  const hints = suggested && suggested.length ? suggested : localSimilar;
  const topHint = hints[0] ?? null;

  const q = nickKey(query);
  const waiting = useMemo(
    () =>
      people
        .filter((p) => !p.archived && !p.uid)
        .filter((p) => !q || nickKey(p.nick).includes(q))
        .sort((a, b) => a.nick.localeCompare(b.nick, "ru")),
    [people, q]
  );
  const hintIds = new Set(hints.map((h) => h.id));

  async function approve() {
    setSaving(true);
    setError(null);
    try {
      if (mode === "new") {
        await approveJoinAsPerson(workspaceId, request.uid, { mode: "new", nick: normalizeNick(nick), roles });
        toast.success(`«${normalizeNick(nick)}» в команде · ${rolesText(roles)}`);
      } else if (mode === "existing" && picked) {
        await approveJoinAsPerson(workspaceId, request.uid, { mode: "existing", personId: picked });
        const p = people.find((x) => x.id === picked);
        toast.success(p ? `Аккаунт привязан к «${p.nick}»` : "Аккаунт привязан");
      } else return;
      onClose();
      void refreshWorkspaceMembers(workspaceId).catch(() => undefined);
      await Promise.resolve(onApproved()).catch(() => undefined);
    } catch (e) {
      const text = peopleErrorText(e, "Не получилось впустить");
      setError(text);
      toast.error("Заявка не одобрена", { description: text });
    } finally {
      setSaving(false);
    }
  }

  const label = request.requestedNick?.trim() || "без ника";

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-primary" /> Заявка на вход
          </DialogTitle>
          <DialogDescription>Новый человек или уже есть в команде под своим ником?</DialogDescription>
        </DialogHeader>

        <div className="flex min-w-0 items-center gap-3 rounded-lg border border-border p-3">
          <MemberAvatar id={request.uid} name={label} photoURL={isOwnerView ? request.photoURL : null} className="h-9 w-9 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">«{label}»</p>
            {isOwnerView && (
              <p className="truncate text-xs text-muted-foreground">
                {request.name} · {request.email}
              </p>
            )}
            <p className="text-[12px] text-muted-foreground">
              Просит: {request.requestedRole === "os" ? "ОС" : request.requestedRole === "manager" ? "Технарь" : "роль не выбрал"}
            </p>
          </div>
        </div>

        {!mode && topHint && (
          <p className="flex items-center gap-1.5 text-[13px] text-primary">
            <Sparkles className="h-4 w-4 shrink-0" />
            <span className="min-w-0">
              Похоже на «{topHint.nick}»{!topHint.uid ? " — ждёт входа" : ""}
            </span>
          </p>
        )}

        {!mode && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <PickButton icon={<Plus className="h-5 w-5" />} title="Новый человек" sub="ник и роли" onClick={() => setMode("new")} />
            <PickButton
              icon={<Users className="h-5 w-5" />}
              title="Это уже есть в команде"
              sub="привязать к нику"
              onClick={() => {
                setMode("existing");
                setPicked(topHint && !topHint.uid ? topHint.id : null);
              }}
            />
          </div>
        )}

        {mode === "new" && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <label className="text-[13px]" htmlFor="join-nick">
                Ник
              </label>
              <Input id="join-nick" value={nick} maxLength={NICK_MAX} autoComplete="off" onChange={(e) => setNick(e.target.value)} />
              <NickCheckLine state={check} onUseSuggestion={setNick} />
            </div>
            <div className="flex flex-col gap-1.5">
              <p className="text-[13px]">Роли · можно несколько</p>
              <RoleToggles value={roles} onChange={setRoles} disabled={saving} />
              {isInternOnly(roles) && <p className="text-[12px] text-warning">{INTERN_ONLY_HINT} — добавьте рабочую роль.</p>}
            </div>
          </div>
        )}

        {mode === "existing" && (
          <div className="flex flex-col gap-2">
            {hints.length > 0 && (
              <div className="flex flex-col gap-1">
                <p className="text-[12px] text-muted-foreground">Похожие</p>
                {hints.map((p) => (
                  <PersonOption key={p.id} person={p} picked={picked === p.id} onPick={() => setPicked(p.id)} />
                ))}
              </div>
            )}
            <div className="relative mt-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Найти среди тех, кто ждёт входа" className="pl-9" />
            </div>
            <div className="flex max-h-56 flex-col gap-1 overflow-y-auto">
              {waiting.filter((p) => !hintIds.has(p.id)).map((p) => (
                <PersonOption key={p.id} person={p} picked={picked === p.id} onPick={() => setPicked(p.id)} />
              ))}
              {waiting.length === 0 && <p className="py-2 text-[12px] text-muted-foreground">Никого без аккаунта не нашли.</p>}
            </div>
          </div>
        )}

        {error && <Alert tone="error">{error}</Alert>}

        {mode && (
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" className="min-h-11 gap-1.5" onClick={() => setMode("")} disabled={saving}>
              <ArrowLeft className="h-4 w-4" /> Назад
            </Button>
            <Button
              className="min-h-11 gap-1.5"
              onClick={() => void approve()}
              disabled={saving || (mode === "new" ? !nickCheckAllows(check) || roles.length === 0 || isInternOnly(roles) : !picked)}
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : mode === "new" ? <Check className="h-4 w-4" /> : <Link2 className="h-4 w-4" />}
              {mode === "new" ? "Впустить" : "Привязать"}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PickButton({ icon, title, sub, onClick }: { icon: ReactNode; title: string; sub: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-[72px] flex-col items-center justify-center gap-1 rounded-xl border border-border px-3 py-2 text-center hover:bg-accent"
    >
      <span className="text-primary">{icon}</span>
      <span className="text-sm font-medium">{title}</span>
      <span className="text-[12px] text-muted-foreground">{sub}</span>
    </button>
  );
}

function PersonOption({ person, picked, onPick }: { person: Person; picked: boolean; onPick: () => void }) {
  const taken = Boolean(person.uid);
  const internOnly = isInternOnly(person.roles);
  return (
    <button
      type="button"
      aria-pressed={picked}
      disabled={taken || internOnly}
      title={internOnly ? INTERN_ONLY_HINT : undefined}
      onClick={onPick}
      className={cn(
        "flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg border px-3 py-1.5 text-left text-sm disabled:opacity-50",
        picked ? "border-primary/50 bg-primary/12" : "border-border hover:bg-accent"
      )}
    >
      <span className="min-w-0 flex-1 truncate font-medium">{person.nick}</span>
      <span className="shrink-0 text-[12px] text-muted-foreground">
        {rolesText(person.roles)}
        {taken ? " · уже с аккаунтом" : internOnly ? " · стажёр" : " · ждёт входа"}
      </span>
      {picked && <Check className="h-4 w-4 shrink-0 text-primary" />}
    </button>
  );
}
