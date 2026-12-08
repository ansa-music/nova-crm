import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Check, Copy, GraduationCap, Headset, Loader2, User, Wrench, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { checkNick, peopleErrorText } from "@/services/peopleService";
import { cn } from "@/utils/cn";
import {
  NICK_MAX,
  nickShapeError,
  nickTakenLocally,
  normalizeNick,
  PERSON_ROLE_LABEL,
  PERSON_ROLES,
  suggestFreeNick,
  type Person,
  type PersonRole,
} from "@/utils/peopleCache";

export const PERSON_ROLE_ICON: Record<PersonRole, LucideIcon> = {
  os: Headset,
  tech: Wrench,
  intern: GraduationCap,
  other: User,
};

// ---------------------------------------------------------------------------
// Живая проверка ника.

export type NickCheckState =
  | { kind: "empty" }
  | { kind: "bad"; message: string }
  | { kind: "checking" }
  | { kind: "free" }
  | { kind: "same" }
  | { kind: "taken"; message: string; suggestion: string | null }
  | { kind: "error"; message: string };

/** `reason` из `person_nick_check`. */
const NICK_REASON_TEXT: Record<string, string> = {
  empty: "Введите ник",
  too_short: "Минимум 2 символа",
  too_long: `Максимум ${NICK_MAX} символов`,
  bad_chars: "Недопустимые символы",
  taken: "Этот ник уже занят",
};

/**
 * Проверка ника с задержкой ~300 мс: сначала форма и кэш (сразу), потом база
 * (`person_nick_check`). Ответ базы на устаревший ввод отбрасывается.
 */
export function useNickCheck(opts: {
  workspaceId: string | null | undefined;
  nick: string;
  people: readonly Person[];
  exceptId?: string | null;
  /** Ник сейчас — тот же без изменений не проверяем. */
  current?: string | null;
}): NickCheckState {
  const { workspaceId, nick, people, exceptId, current } = opts;
  const [state, setState] = useState<NickCheckState>({ kind: "empty" });
  const seq = useRef(0);

  useEffect(() => {
    const value = normalizeNick(nick);
    const my = ++seq.current;
    if (!value) {
      setState({ kind: "empty" });
      return;
    }
    if (current && value === normalizeNick(current)) {
      setState({ kind: "same" });
      return;
    }
    const shape = nickShapeError(value);
    if (shape) {
      setState({ kind: "bad", message: shape });
      return;
    }
    const local = nickTakenLocally(value, people, exceptId);
    if (local) {
      setState({
        kind: "taken",
        message: `Занят: «${local.nick}»${local.archived ? " (в архиве)" : ""}`,
        suggestion: suggestFreeNick(value, people, exceptId) || null,
      });
      return;
    }
    setState({ kind: "checking" });
    if (!workspaceId) return;
    const timer = setTimeout(() => {
      checkNick(workspaceId, value, exceptId)
        .then((res) => {
          if (my !== seq.current) return;
          // База: `ok` — форма ника верна, `free` — не занят (у занятого ok: true, free: false).
          if (res.free) setState({ kind: "free" });
          else if (res.reason && res.reason !== "taken")
            setState({ kind: "bad", message: NICK_REASON_TEXT[res.reason] ?? "Такой ник не подходит" });
          else
            setState({
              kind: "taken",
              message: "Этот ник уже занят",
              suggestion: res.suggestion || suggestFreeNick(value, people, exceptId) || null,
            });
        })
        .catch((error: unknown) => {
          if (my !== seq.current) return;
          setState({ kind: "error", message: peopleErrorText(error, "Не получилось проверить ник") });
        });
    }, 300);
    return () => clearTimeout(timer);
  }, [workspaceId, nick, people, exceptId, current]);

  return state;
}

/** Можно ли сохранять: свободен (или ответ базы не пришёл из-за сети — решит запись). */
export function nickCheckAllows(state: NickCheckState): boolean {
  return state.kind === "free" || state.kind === "error";
}

export function NickCheckLine({
  state,
  onUseSuggestion,
  hint = `2–${NICK_MAX} символов, без повторов`,
}: {
  state: NickCheckState;
  onUseSuggestion?: (nick: string) => void;
  hint?: string;
}) {
  if (state.kind === "empty") return <p className="text-[12px] text-muted-foreground">{hint}</p>;
  if (state.kind === "same") return <p className="text-[12px] text-muted-foreground">Сейчас этот ник</p>;
  if (state.kind === "checking")
    return (
      <p className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Проверяю…
      </p>
    );
  if (state.kind === "free")
    return (
      <p className="flex items-center gap-1.5 text-[12px] text-success" aria-live="polite">
        <Check className="h-3.5 w-3.5" /> Свободен
      </p>
    );
  if (state.kind === "taken")
    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]" aria-live="polite">
        <span className="flex items-center gap-1.5 text-destructive">
          <X className="h-3.5 w-3.5" /> {state.message}
        </span>
        {state.suggestion && onUseSuggestion && (
          <button
            type="button"
            onClick={() => onUseSuggestion(state.suggestion!)}
            className="min-h-11 text-primary underline underline-offset-2 sm:min-h-0"
          >
            Взять «{state.suggestion}»
          </button>
        )}
      </div>
    );
  return (
    <p className={cn("text-[12px]", state.kind === "bad" ? "text-destructive" : "text-warning")} aria-live="polite">
      {state.message}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Роли.

export function toggleRole(roles: readonly PersonRole[], role: PersonRole): PersonRole[] {
  return roles.includes(role) ? roles.filter((r) => r !== role) : PERSON_ROLES.filter((r) => r === role || roles.includes(r));
}

/** Крупные карточки ролей (окно «+ Человек»): можно несколько. */
export function RoleCards({
  value,
  onChange,
  disabled,
}: {
  value: readonly PersonRole[];
  onChange: (roles: PersonRole[]) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Роли">
      {PERSON_ROLES.map((role) => {
        const Icon = PERSON_ROLE_ICON[role];
        const on = value.includes(role);
        return (
          <button
            key={role}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onChange(toggleRole(value, role))}
            className={cn(
              "relative flex min-h-[88px] flex-col items-center justify-center gap-2 rounded-xl border px-3 py-3 text-sm font-medium transition-colors disabled:opacity-50",
              on ? "border-primary/50 bg-primary/12 text-primary" : "border-border hover:bg-accent"
            )}
          >
            <Icon className="h-6 w-6" />
            {PERSON_ROLE_LABEL[role]}
            {on && <Check className="absolute right-2 top-2 h-4 w-4" />}
          </button>
        );
      })}
    </div>
  );
}

/** Роли переключателями (карточка человека, заявка). */
export function RoleToggles({
  value,
  onChange,
  disabled,
}: {
  value: readonly PersonRole[];
  onChange: (roles: PersonRole[]) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Роли">
      {PERSON_ROLES.map((role) => {
        const Icon = PERSON_ROLE_ICON[role];
        const on = value.includes(role);
        return (
          <button
            key={role}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onChange(toggleRole(value, role))}
            className={cn(
              "flex min-h-11 items-center gap-1.5 rounded-lg border px-3 text-[13px] transition-colors disabled:opacity-50",
              on ? "border-primary/40 bg-primary/12 text-primary" : "border-border text-muted-foreground hover:bg-accent"
            )}
          >
            <Icon className="h-4 w-4" />
            {PERSON_ROLE_LABEL[role]}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Ссылка-приглашение: QR + копировать.

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function InviteLinkBlock({ url, nick, expiresAt }: { url: string; nick: string; expiresAt?: number | null }) {
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(url, { margin: 1, width: 240, errorCorrectionLevel: "M" })
      .then((data) => alive && setQr(data))
      .catch(() => alive && setQr(null));
    return () => {
      alive = false;
    };
  }, [url]);

  async function copy() {
    const ok = await copyText(url);
    if (ok) toast.success("Ссылка скопирована");
    else toast.error("Не получилось скопировать — выделите ссылку вручную");
  }

  return (
    <div className="flex min-w-0 flex-col items-center gap-3 rounded-xl border border-border p-3 sm:flex-row sm:items-start">
      {qr ? (
        <img src={qr} alt={`QR-код приглашения «${nick}»`} className="h-36 w-36 shrink-0 rounded-md bg-white p-1" />
      ) : (
        <div className="flex h-36 w-36 shrink-0 items-center justify-center rounded-md border border-dashed border-border">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      )}
      <div className="flex w-full min-w-0 flex-col gap-2">
        <p className="text-sm font-medium">Ссылка для «{nick}»</p>
        <code className="block w-full min-w-0 select-all break-all rounded-md bg-muted px-2 py-1.5 text-[12px]">{url}</code>
        <Button type="button" variant="outline" className="min-h-11 gap-1.5" onClick={() => void copy()}>
          <Copy className="h-4 w-4" /> Скопировать
        </Button>
        <p className="text-[12px] text-muted-foreground">
          Отправьте в WhatsApp или покажите QR. Человек входит через Google и подтверждает «Это я».
          {expiresAt ? ` Ссылка действует до ${new Date(expiresAt).toLocaleDateString("ru-RU")}.` : ""}
        </p>
      </div>
    </div>
  );
}
