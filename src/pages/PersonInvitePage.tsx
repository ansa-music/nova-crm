import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { Check, Clock, Loader2, UserCheck, X } from "lucide-react";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { JoinAccountBar } from "@/components/members/JoinAccountBar";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useWorkspace } from "@/hooks/useWorkspace";
import { addOwnWorkspaceId } from "@/services/authService";
import { bindInvite, isPeopleMissing, PeopleError, peekInvite, peopleErrorText, type InvitePeek } from "@/services/peopleService";
import { toast } from "@/components/ui/sonner";
import { clearPersonInvite, rememberPersonInvite } from "@/utils/joinIntent";
import { rolesText } from "@/utils/peopleCache";

type View =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; peek: InvitePeek }
  | { kind: "declined" }
  | { kind: "member"; workspaceId: string };

/**
 * Приглашение конкретного человека (этап E, `/join/p/:token`). Вход через
 * Google делает `RequireAuth` (ссылка запомнена в `joinIntent` — переживает
 * редирект). Дальше: «Вы — «Айдана», Технарь. Это вы?» → «Да» → `person_bind`
 * → сразу в workspace. Отдельно: просрочено, уже использовано, уже в команде.
 */
export default function PersonInvitePage() {
  const { token = "" } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const { workspaces, setActiveWorkspaceId } = useWorkspace();
  const [view, setView] = useState<View>({ kind: "loading" });
  const [binding, setBinding] = useState(false);
  const [bindError, setBindError] = useState<string | null>(null);
  const goBack = workspaces.length > 0 ? () => leave() : undefined;

  useEffect(() => {
    if (!token) return;
    rememberPersonInvite(token);
    let alive = true;
    peekInvite(token)
      .then((peek) => alive && setView({ kind: "ready", peek }))
      .catch((e: unknown) => {
        if (!alive) return;
        setView({
          kind: "error",
          message: isPeopleMissing(e) ? "Приглашения по ссылке ещё не включены. Попросите руководителя впустить вас по заявке." : peopleErrorText(e, "Ссылка не найдена"),
        });
      });
    return () => {
      alive = false;
    };
  }, [token]);

  // Мёртвая ссылка не должна возвращать сюда после каждого входа.
  useEffect(() => {
    if (view.kind === "error" || (view.kind === "ready" && (view.peek.used || view.peek.expired))) clearPersonInvite();
  }, [view]);

  function leave() {
    clearPersonInvite();
    navigate("/", { replace: true });
  }

  function openWorkspace(ws: string) {
    clearPersonInvite();
    setActiveWorkspaceId(ws);
    navigate("/", { replace: true });
  }

  async function confirm(peek: InvitePeek) {
    setBinding(true);
    setBindError(null);
    try {
      const ws = (await bindInvite(token)) ?? peek.workspaceId;
      if (profile?.uid) await addOwnWorkspaceId(profile.uid, ws).catch((e: unknown) => console.warn("[invite] workspace list", e));
      // Дать списку workspace подхватить новый id, как после одобрения заявки.
      setTimeout(() => openWorkspace(ws), 400);
    } catch (e) {
      setBinding(false);
      // 22023 без hint — вы уже участник (или ссылку выдали вы сами); с hint —
      // этот аккаунт уже числится за другим человеком.
      if (e instanceof PeopleError && e.code === "22023") {
        if (e.hint) {
          const text = "Этот аккаунт Google уже привязан к другому человеку в команде. Войдите другим аккаунтом или напишите руководителю.";
          toast.error(text);
          setBindError(text);
          return;
        }
        toast.error(e.message || "Вы уже в команде — привязку делает Owner");
        clearPersonInvite();
        setView({ kind: "member", workspaceId: peek.workspaceId });
        return;
      }
      const text = peopleErrorText(e, "Не получилось войти");
      toast.error(text);
      setBindError(text);
    }
  }

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4 py-6">
      <div className="flex w-full max-w-sm flex-col items-center gap-4 rounded-xl border border-border bg-card p-6 text-center shadow-sm sm:p-8">
        <p className="text-[12px] text-muted-foreground">Nova · приглашение</p>

        {view.kind === "loading" && <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />}

        {view.kind === "error" && (
          <>
            <X className="h-8 w-8 text-destructive" />
            <p className="text-sm">{view.message}</p>
          </>
        )}

        {view.kind === "declined" && (
          <>
            <p className="text-lg font-semibold">Понятно</p>
            <p className="text-sm text-muted-foreground">
              Попросите руководителя прислать вашу ссылку. Если вы вошли не тем аккаунтом Google — выйдите и войдите нужным.
            </p>
          </>
        )}

        {view.kind === "member" && (
          <>
            <UserCheck className="h-8 w-8 text-success" />
            <p className="text-lg font-semibold">Вы уже в команде</p>
            <p className="text-sm text-muted-foreground">
              Этот аккаунт уже участник. Связать его с ником может только Owner — напишите ему.
            </p>
            <Button className="min-h-11 w-full" onClick={() => openWorkspace(view.workspaceId)}>
              Открыть
            </Button>
          </>
        )}

        {view.kind === "ready" && view.peek.alreadyMember && (
          <>
            <UserCheck className="h-8 w-8 text-success" />
            <p className="text-lg font-semibold">Вы уже в команде</p>
            <Button className="min-h-11 w-full" onClick={() => openWorkspace(view.peek.workspaceId)}>
              Открыть
            </Button>
          </>
        )}

        {view.kind === "ready" && !view.peek.alreadyMember && view.peek.used && (
          <>
            <Check className="h-8 w-8 text-muted-foreground" />
            <p className="text-lg font-semibold">Ссылка уже использована</p>
            <p className="text-sm text-muted-foreground">По ней уже вошли. Если это были не вы — попросите руководителя пригласить заново.</p>
          </>
        )}

        {view.kind === "ready" && !view.peek.alreadyMember && !view.peek.used && view.peek.expired && (
          <>
            <Clock className="h-8 w-8 text-warning" />
            <p className="text-lg font-semibold">Ссылка просрочена</p>
            <p className="text-sm text-muted-foreground">Попросите руководителя нажать «Пригласить заново» в вашей карточке.</p>
          </>
        )}

        {view.kind === "ready" && !view.peek.alreadyMember && !view.peek.used && !view.peek.expired && (
          <>
            <MemberAvatar id={view.peek.personId} name={view.peek.nick} className="h-16 w-16" />
            <p className="text-xl font-semibold leading-snug">
              Вы — «{view.peek.nick}»,
              <br />
              <span className="text-base font-normal text-muted-foreground">{rolesText(view.peek.roles)}</span>
            </p>
            <p className="text-lg font-semibold">Это вы?</p>
            {bindError && <Alert tone="error" className="w-full text-left">{bindError}</Alert>}
            <div className="grid w-full grid-cols-2 gap-2">
              <Button
                variant="outline"
                className="min-h-11 gap-1.5"
                disabled={binding}
                onClick={() => {
                  clearPersonInvite();
                  setView({ kind: "declined" });
                }}
              >
                <X className="h-4 w-4" /> Нет
              </Button>
              <Button className="min-h-11 gap-1.5" disabled={binding} onClick={() => void confirm(view.peek)}>
                {binding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Да, это я
              </Button>
            </div>
          </>
        )}

        <JoinAccountBar email={profile?.email} onBack={goBack} />
      </div>
    </div>
  );
}
