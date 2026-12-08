import { useState } from "react";
import { ArrowLeft, ArrowRight, Check, Loader2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/alert";
import { createPerson, INTERN_ONLY_HINT, invitePerson, isInternOnly, peopleErrorText, personInviteUrl, type PersonInvite } from "@/services/peopleService";
import { cn } from "@/utils/cn";
import { NICK_MAX, normalizeNick, rolesText, type Person, type PersonRole } from "@/utils/peopleCache";
import { InviteLinkBlock, NickCheckLine, nickCheckAllows, RoleCards, useNickCheck } from "@/components/people/peopleUi";

const STEPS = ["Ник", "Роль", "Пригласить"] as const;

/**
 * «+ Человек» — три шага в одном окне (этап E): ник с живой проверкой →
 * роли крупными карточками (можно несколько) → ссылка и QR. Карточка
 * появляется в команде сразу, с отметкой «ждёт входа».
 */
export function AddPersonDialog({
  workspaceId,
  people,
  onClose,
  onCreated,
}: {
  workspaceId: string;
  people: readonly Person[];
  onClose: () => void;
  onCreated?: (person: Person) => void;
}) {
  const [step, setStep] = useState(1);
  const [nick, setNick] = useState("");
  const [roles, setRoles] = useState<PersonRole[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Person | null>(null);
  const [invite, setInvite] = useState<PersonInvite | null>(null);
  const check = useNickCheck({ workspaceId, nick, people });

  async function create() {
    setSaving(true);
    setError(null);
    try {
      const person = await createPerson(workspaceId, normalizeNick(nick), roles);
      setCreated(person);
      onCreated?.(person);
      setStep(3);
      // «Только Стажёр» по ссылке не входит — у стажёров свой кабинет.
      if (isInternOnly(person.roles)) return;
      try {
        setInvite(await invitePerson(workspaceId, person.id));
      } catch (e) {
        setError(`Человек добавлен, но ссылку выдать не вышло: ${peopleErrorText(e)}`);
      }
    } catch (e) {
      setError(peopleErrorText(e, "Не получилось добавить человека"));
    } finally {
      setSaving(false);
    }
  }

  async function retryInvite() {
    if (!created) return;
    setSaving(true);
    setError(null);
    try {
      setInvite(await invitePerson(workspaceId, created.id));
    } catch (e) {
      setError(peopleErrorText(e, "Не получилось выдать ссылку"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-primary" /> {step === 3 ? "Пригласить" : "Новый человек"}
          </DialogTitle>
          <DialogDescription>Один ник на все роли. Его увидят все — на столах, в заказах и графике.</DialogDescription>
        </DialogHeader>

        <ol className="flex items-center gap-2 text-[12px]" aria-label="Шаги">
          {STEPS.map((label, i) => {
            const n = i + 1;
            return (
              <li
                key={label}
                aria-current={n === step ? "step" : undefined}
                className={cn("flex items-center gap-1.5", n === step ? "text-foreground" : "text-muted-foreground")}
              >
                <span
                  className={cn(
                    "flex h-6 w-6 items-center justify-center rounded-full border text-[11px]",
                    n < step ? "border-primary/40 bg-primary/12 text-primary" : n === step ? "border-primary text-primary" : "border-border"
                  )}
                >
                  {n < step ? <Check className="h-3.5 w-3.5" /> : n}
                </span>
                {label}
              </li>
            );
          })}
        </ol>

        {step === 1 && (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (nickCheckAllows(check)) setStep(2);
            }}
          >
            <label className="text-[13px]" htmlFor="new-person-nick">
              Ник — так человека увидят все
            </label>
            <Input
              id="new-person-nick"
              autoFocus
              value={nick}
              maxLength={NICK_MAX}
              autoComplete="off"
              placeholder="Например, Айко"
              onChange={(e) => setNick(e.target.value)}
            />
            <NickCheckLine state={check} onUseSuggestion={setNick} />
            <Button type="submit" className="mt-1 min-h-11 gap-1.5" disabled={!nickCheckAllows(check)}>
              Дальше <ArrowRight className="h-4 w-4" />
            </Button>
          </form>
        )}

        {step === 2 && (
          <div className="flex flex-col gap-3">
            <p className="text-[13px] text-muted-foreground">Можно несколько — ник один на все роли.</p>
            <RoleCards value={roles} onChange={setRoles} disabled={saving} />
            {error && <Alert tone="error">{error}</Alert>}
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" className="min-h-11 gap-1.5" onClick={() => setStep(1)} disabled={saving}>
                <ArrowLeft className="h-4 w-4" /> Назад
              </Button>
              <Button className="min-h-11 gap-1.5" onClick={() => void create()} disabled={saving || roles.length === 0}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                <span className="truncate">Создать «{normalizeNick(nick)}»</span>
              </Button>
            </div>
          </div>
        )}

        {step === 3 && created && (
          <div className="flex flex-col gap-3">
            <p className="text-sm">
              «{created.nick}» · {rolesText(created.roles)} — уже в команде с отметкой «ждёт входа».
            </p>
            {isInternOnly(created.roles) ? (
              <p className="text-[13px] text-muted-foreground">{INTERN_ONLY_HINT} — ссылка не нужна.</p>
            ) : invite ? (
              <InviteLinkBlock url={personInviteUrl(invite.token)} nick={created.nick} expiresAt={invite.expiresAt} />
            ) : saving ? (
              <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
            ) : (
              <Button variant="outline" className="min-h-11" onClick={() => void retryInvite()}>
                Выдать ссылку
              </Button>
            )}
            {error && <Alert tone="warning">{error}</Alert>}
            <Button className="min-h-11 gap-1.5" onClick={onClose}>
              <Check className="h-4 w-4" /> Готово
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
