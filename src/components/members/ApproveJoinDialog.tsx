import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, UserPlus } from "lucide-react";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/sonner";
import { RoleSelect } from "@/components/members/RoleSelect";
import {
  adoptScheduleRowByNick,
  NickPicker,
  nickChoiceToTarget,
  suggestNickChoice,
  type NickChoice,
} from "@/components/members/NickDialog";
import { approveJoinRequest, DEFAULT_JOIN_ROLE, nickKindForRole } from "@/services/joinRequestService";
import { memberNickValue, NICK_KIND_META, nickOptionsOf, type NickKind } from "@/services/memberService";
import { realNameOf } from "@/utils/displayName";
import { firestoreErrorText } from "@/utils/dbError";
import { refreshWorkspaceMembers } from "@/hooks/useWorkspace";
import { useTenantInfo } from "@/hooks/useTenantInfo";
import { assertSeatAvailable } from "@/utils/seats";
import { studioSavedFor, useStudioMode } from "@/config/studio";
import { usePeople } from "@/hooks/usePeople";
import { ApprovePersonJoinDialog } from "@/components/people/ApprovePersonJoinDialog";
import { roleLabel, type JoinRequest, type Role, type Workspace, type WorkspaceMember } from "@/types";

/**
 * «NOVA Studio»: после одобрения — доступ к общему Telegram новому человеку и
 * всем активным (только ДОБАВИТЬ, решает studioService). Модуль грузится лишь
 * в студии; null («не выполнено») не ошибка, сбой — только в консоль: заявка
 * уже одобрена, а недостающих догонит сверка в сессии Owner.
 */
function grantStudioTelegram(workspaceId: string, uids: string[]): void {
  void import("@/services/studioService")
    .then(({ ensureStudioTelegramAccess }) => ensureStudioTelegramAccess(workspaceId, uids))
    .catch((error: unknown) => console.warn("studio: Telegram access after approve failed:", error));
}

/**
 * Одобрить заявку на вход. Человек пришёл без роли и сам написал, кем
 * работает и под каким ником; здесь это можно оставить как есть или
 * поменять — и роль, и ник — и уже потом впустить. Участник, ник и статус
 * заявки пишутся одной транзакцией (`approveJoinRequest`).
 */
type ApproveJoinDialogProps = {
  workspaceId: string;
  workspace: Workspace | null | undefined;
  request: JoinRequest;
  members: WorkspaceMember[];
  approverUid: string;
  onClose: () => void;
  onApproved: () => Promise<void> | void;
};

/**
 * Этап E: когда `people` включена и заполнена — новое окно («Новый человек» /
 * «Это уже есть в команде», `person_approve_join`). Иначе — прежнее окно с
 * выбором роли и вида ника.
 */
export function ApproveJoinDialog(props: ApproveJoinDialogProps) {
  const { enabled } = usePeople();
  const studio = useStudioMode();
  if (enabled && !studio) {
    return (
      <ApprovePersonJoinDialog
        workspaceId={props.workspaceId}
        request={props.request}
        onClose={props.onClose}
        onApproved={props.onApproved}
      />
    );
  }
  return <LegacyApproveJoinDialog {...props} />;
}

function LegacyApproveJoinDialog({
  workspaceId,
  workspace,
  request,
  members,
  approverUid,
  onClose,
  onApproved,
}: {
  workspaceId: string;
  workspace: Workspace | null | undefined;
  request: JoinRequest;
  members: WorkspaceMember[];
  approverUid: string;
  onClose: () => void;
  onApproved: () => Promise<void> | void;
}) {
  const requestedRole: Role = request.requestedRole ?? DEFAULT_JOIN_ROLE;
  const [pickedRole, setRole] = useState<Role>(requestedRole);
  // «NOVA Studio»: роль одна — «Менеджер», выбора нет (просьба «ОС» из старой
  // формы там не действует). Только вид: пишет одобрение тот же код.
  const studio = useStudioMode();
  const role: Role = studio ? "manager" : pickedRole;
  const kind = nickKindForRole(role);
  const options = useMemo(() => (kind ? nickOptionsOf(workspace, kind) : []), [workspace, kind]);
  // Выбор ника живёт по роли: сменили Технаря на ОС — предлагаем тот же ник,
  // но уже из списка ников ОС (а не тащим вариант из чужого списка).
  const [choices, setChoices] = useState<Partial<Record<NickKind, NickChoice | null>>>({});
  const suggested = kind ? suggestNickChoice(request.requestedNick, options, kind, members, request.uid) : null;
  // Ник, который человек попросил, уже у другого — занятые ники в выборе
  // скрыты, поэтому говорим об этом прямо, иначе просьба просто пропала бы.
  const requestedLabel = request.requestedNick?.trim().toLowerCase() ?? "";
  const requestedOption = kind && requestedLabel ? options.find((o) => o.label.trim().toLowerCase() === requestedLabel) : undefined;
  const requestedTakenBy =
    kind && requestedOption
      ? members.find((m) => m.uid !== request.uid && memberNickValue(m, kind) === requestedOption.value)
      : undefined;
  const choice = kind ? (kind in choices ? choices[kind] ?? null : suggested) : null;
  const [saving, setSaving] = useState(false);
  /**
   * Ошибка показывается ПРЯМО В ОКНЕ, а не только тостом: тост живёт внизу
   * справа, за диалогом его не видно, и «нажимаю — ничего не происходит»
   * выглядит именно так. Тост оставлен для тех, кто уже закрыл окно.
   */
  const [error, setError] = useState<string | null>(null);
  // Предел мест компании (SaaS) — проверяется до записи, объяснение в окне.
  const tenant = useTenantInfo(workspaceId, true);

  // Список участников в браузере не живой — освежаем, чтобы «занят» в
  // выборе ника был правдой. Окончательно занятость проверяет сервер.
  useEffect(() => {
    void refreshWorkspaceMembers(workspaceId).catch(() => undefined);
  }, [workspaceId]);

  async function approve() {
    setSaving(true);
    setError(null);
    try {
      assertSeatAvailable(members, tenant?.seatsLimit ?? null);
      const { nickLabel } = await approveJoinRequest({
        workspaceId,
        request,
        role,
        nick: kind && choice ? nickChoiceToTarget(choice) : null,
        approvedBy: approverUid,
        members,
      });
      // Пишет — значит, по СОХРАНЁННОМУ флагу этого workspace, а не по черновику.
      if (studioSavedFor(workspaceId)) {
        const active = members.filter((m) => m.status === "active" && m.uid).map((m) => m.uid);
        grantStudioTelegram(workspaceId, [...new Set([request.uid, ...active])]);
      }
      const adopted = nickLabel
        ? await adoptScheduleRowByNick({ workspaceId, memberUid: request.uid, nickLabel, actorUid: approverUid, kind: kind!, role })
        : null;
      toast.success(`${request.name} в workspace как ${roleLabel(role)}`, {
        description: nickLabel
          ? `Ник: ${nickLabel}${adopted ? ` · график «${adopted}» перенесён на аккаунт` : ""}`
          : undefined,
      });
      onClose();
      // Одобрение уже записано — сбой обновления списка его не отменяет.
      await Promise.resolve(onApproved()).catch(() => undefined);
    } catch (e) {
      const text = firestoreErrorText(e, "База не приняла запись");
      setError(text);
      console.error("approveJoinRequest failed:", e);
      toast.error("Не удалось одобрить заявку", { description: text });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 shrink-0 text-primary" />
            Впустить в workspace
          </DialogTitle>
          <DialogDescription>
            Проверьте роль и ник — можно оставить, как человек попросил, или поменять.
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-w-0 items-center gap-3 rounded-lg border border-border/70 p-3">
          <MemberAvatar id={request.uid} name={request.name} photoURL={request.photoURL} className="h-9 w-9 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{request.name}</p>
            <p className="truncate text-xs text-muted-foreground">{request.email}</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Просит: <span className="text-foreground">{request.requestedRole ? roleLabel(request.requestedRole) : "роль не выбрал"}</span>
              {request.requestedNick ? (
                <>
                  {" "}· ник <span className="font-medium text-foreground">«{request.requestedNick}»</span>
                </>
              ) : null}
            </p>
          </div>
        </div>

        {studio ? (
          <div className="flex items-center justify-between gap-3 text-[13px]">
            Роль
            <span className="font-medium">{roleLabel(role)}</span>
          </div>
        ) : (
          <label className="flex items-center justify-between gap-3 text-[13px]">
            Роль
            <RoleSelect value={role} onChange={setRole} className="w-40" />
          </label>
        )}

        {kind ? (
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 text-[13px]">
              <span>{studio ? "Ник" : NICK_KIND_META[kind].title}</span>
              {choice && (
                <button
                  type="button"
                  onClick={() => setChoices((prev) => ({ ...prev, [kind]: null }))}
                  className="min-h-11 text-[11px] text-muted-foreground underline underline-offset-2 sm:min-h-0"
                >
                  без ника
                </button>
              )}
            </div>
            <NickPicker
              key={kind}
              kind={kind}
              options={options}
              members={members}
              selfUid={request.uid}
              currentValue={null}
              choice={choice}
              onChoice={(next) => setChoices((prev) => ({ ...prev, [kind]: next }))}
              initialQuery={choice?.kind === "new" ? choice.label : ""}
            />
            {requestedTakenBy && requestedOption && (
              <p className="text-[11px] text-warning">
                Ник «{requestedOption.label}», который просил человек, уже закреплён за {realNameOf(requestedTakenBy)}.
              </p>
            )}
            {!choice && !studio && (
              <p className="text-[11px] text-muted-foreground">
                Без ника — его можно закрепить позже на странице «Команда».
              </p>
            )}
          </div>
        ) : (
          <p className="text-[11px] text-muted-foreground">Для роли «{roleLabel(role)}» ник не нужен.</p>
        )}

        {error && (
          <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
            {error}
          </p>
        )}

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Отмена
          </Button>
          <Button className="gap-1.5" onClick={() => void approve()} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            {saving ? "Впускаю…" : "Впустить"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
