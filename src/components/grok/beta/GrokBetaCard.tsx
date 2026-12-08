import { useState, type ReactNode } from "react";
import {
  Ban,
  Check,
  ChevronDown,
  Clock3,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  MoreHorizontal,
  Pencil,
  Phone,
  RefreshCw,
  ShieldCheck,
  Trash2,
  User,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/sonner";
import { UsagePopover } from "@/components/grok/GrokStatusControls";
import { resetLabel, type LiveUsage, type PoolAccount, type PoolPatch } from "@/components/grok/GrokPoolRow";
import { getGrokAccountStatus, isGrokResetPassed } from "@/services/grokAccountService";
import { cn } from "@/utils/cn";
import { formatDate, timeAgo } from "@/utils/date";
import { elevenLabsUsedPct, formatChars, shownUsagePct } from "@/utils/grokUsage";
import { Countdown } from "./grokClock";
import "./grokBeta.css";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Те же пресеты, что у строки старого вида (GrokPoolRow).
const PRESETS: { label: string; ms: number }[] = [
  { label: "1 час", ms: HOUR },
  { label: "3 часа", ms: 3 * HOUR },
  { label: "5 часов", ms: 5 * HOUR },
  { label: "12 часов", ms: 12 * HOUR },
  { label: "сутки", ms: DAY },
  { label: "2 дня", ms: 2 * DAY },
  { label: "3 дня", ms: 3 * DAY },
  { label: "неделю", ms: 7 * DAY },
];

function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** «вт 02:19» — день недели и время (часы компании). */
export function weekdayTime(at: number): string {
  return formatDate(at, "EEEEEE HH:mm");
}

/**
 * Карточка аккаунта в новом виде: кольцо запаса, сброс с живым отсчётом,
 * логин и пароль (пароль скрыт до нажатия) и одно главное действие на
 * состояние — то же, что у строки старого вида. Данные — только те, что
 * человек и так прочитал из базы: закрытый аккаунт сюда не попадает
 * (у него своя карточка с замком, без логина и пароля).
 */
export function GrokBetaCard({
  account,
  now,
  showService,
  canRename,
  usageHint,
  live,
  askingCount,
  alive,
  onPatch,
  onCopy,
  onEdit,
  onRename,
  onDelete,
  onAccess,
  onRefreshLive,
}: {
  account: PoolAccount;
  now: number;
  showService: boolean;
  canRename: boolean;
  usageHint: string;
  live?: LiveUsage;
  /** Запросы на доступ к аккаунту — показываются только тому, кто вправе их решать. */
  askingCount: number;
  alive: boolean;
  onPatch: (patch: PoolPatch) => Promise<void>;
  onCopy: (text: string, label: string) => void;
  onEdit: () => void;
  onRename: () => void;
  onDelete: () => void;
  onAccess?: () => void;
  onRefreshLive?: () => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const [saving, setSaving] = useState(false);
  const status = getGrokAccountStatus({ available: account.available, limitResetAt: account.limitResetAt }, now);
  const usable = status === "available";
  const resetPassed = isGrokResetPassed(account, now);
  const title = account.nickname?.trim() || account.email;
  const futureReset = account.limitResetAt != null && account.limitResetAt > now ? account.limitResetAt : null;
  const liveOk = live?.kind === "ok" ? live : null;
  const livePct = liveOk ? elevenLabsUsedPct(liveOk.usage) : null;
  const pct = livePct ?? shownUsagePct(account, now);
  // Запас: сброс прошёл — полный; доступен — 100 − использовано; кончился — 0.
  const left = resetPassed ? 100 : usable ? (pct != null ? Math.max(0, 100 - pct) : null) : 0;
  const ringTone = !usable || left == null ? "muted" : left > 50 ? "ok" : left >= 20 ? "soon" : "late";
  const restricted = account.kind === "app" && account.accessCount != null && account.accessCount > 0;

  async function patch(next: PoolPatch, message: string) {
    setSaving(true);
    try {
      await onPatch(next);
      toast.success(message, { description: title });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось обновить");
    } finally {
      setSaving(false);
    }
  }

  const ringInner = (
    <>
      <svg viewBox="0 0 44 44" aria-hidden>
        <circle className="gb-ring-track" cx="22" cy="22" r="18" />
        {left != null && left > 0 && (
          <circle className="gb-ring-value" cx="22" cy="22" r="18" pathLength={100} strokeDasharray={`${left} 100`} />
        )}
      </svg>
      <b>{usable ? (left != null ? `${left}%` : "?") : <Clock3 className="h-3.5 w-3.5" />}</b>
    </>
  );
  const ringTitle = left != null && usable ? `Запас: ${left} %` : usable ? "Сколько осталось? Нажмите, чтобы отметить" : "Лимит кончился";
  const ring =
    usable && !resetPassed && !liveOk ? (
      <UsagePopover account={account} now={now} hint={usageHint} onSave={onPatch}>
        <button type="button" className="gb-ring" data-tone={ringTone} title={ringTitle} aria-label={`${ringTitle}. Отметить использование`}>
          {ringInner}
        </button>
      </UsagePopover>
    ) : (
      <span className="gb-ring" data-tone={ringTone} title={ringTitle} role="img" aria-label={ringTitle}>
        {ringInner}
      </span>
    );

  const resetMenu = (trigger: ReactNode) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Вернётся через…</DropdownMenuLabel>
        {PRESETS.map((preset) => (
          <DropdownMenuItem
            key={preset.label}
            onSelect={() => void patch({ available: false, limitResetAt: Date.now() + preset.ms }, `Вернётся через ${preset.label}`)}
          >
            через {preset.label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void patch({ available: false, limitResetAt: null }, "Время неизвестно")}>Время неизвестно</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <li
      className={cn("gb-card", !usable && "gb-card-off", resetPassed && "gb-card-passed")}
      data-alive={alive ? "" : undefined}
      aria-label={title}
    >
      <div className="gb-top">
        {ring}
        <div className="gb-id">
          <span className="flex min-w-0 items-center gap-1.5">
            <b className="truncate">{title}</b>
            {showService && <span className="gb-tag">{account.serviceLabel}</span>}
          </span>
          <span className="gb-sub">
            {restricted ? (
              <span className="inline-flex items-center gap-1">
                <Lock className="h-3 w-3" />
                закрыт · {account.accessCount} {plural(account.accessCount ?? 0, "человек", "человека", "человек")}
              </span>
            ) : (
              <span>вход: {account.methodLabel}</span>
            )}
            {askingCount > 0 && <span className="gb-ask">просит доступ {askingCount}</span>}
          </span>
        </div>
      </div>

      <div className="gb-reset">
        {resetPassed ? (
          <>
            <span className="inline-flex items-center gap-1.5 font-medium text-success">
              <span className="h-1.5 w-1.5 rounded-full bg-success" />
              Сброс прошёл
            </span>
            <span title="Названное время сброса прошло — считаем аккаунт доступным, пока никто не отметил иное">
              {account.limitResetAt != null ? `был ${weekdayTime(account.limitResetAt)} · ` : ""}можно брать
            </span>
          </>
        ) : usable ? (
          futureReset ? (
            <>
              <span>сброс {weekdayTime(futureReset)}</span>
              <Countdown at={futureReset} />
            </>
          ) : (
            <span>{pct == null ? "сколько осталось? — нажмите на кольцо" : "сброс не отмечен"}</span>
          )
        ) : (
          <>
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span className="inline-flex items-center gap-1 font-medium text-destructive">
                <span className="h-1.5 w-1.5 rounded-full bg-destructive" />
                кончился
              </span>
              {resetMenu(
                <button type="button" className="gb-reset-btn" disabled={saving} title="Когда вернётся — изменить">
                  {account.limitResetAt != null ? `сброс ${weekdayTime(account.limitResetAt)}` : "когда вернётся?"}
                  <ChevronDown className="h-3 w-3 opacity-70" />
                </button>
              )}
            </span>
            {futureReset && <Countdown at={futureReset} warnSoon />}
          </>
        )}
      </div>

      <div className="gb-cred">
        <div className="gb-cred-row">
          <User className="gb-cred-k" aria-hidden />
          <span className="gb-cred-v">{account.email}</span>
          <button type="button" className="gb-icon-btn" onClick={() => onCopy(account.email, "Логин")} aria-label="Копировать логин" title="Копировать логин">
            <Copy className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="gb-cred-row">
          <KeyRound className="gb-cred-k" aria-hidden />
          <span className={cn("gb-cred-v", account.password && !revealed && "gb-cred-hidden")}>
            {account.password ? (revealed ? account.password : "••••••••") : "не указан"}
          </span>
          {account.password && (
            <>
              <button
                type="button"
                className="gb-icon-btn"
                onClick={() => setRevealed((v) => !v)}
                aria-pressed={revealed}
                aria-label={revealed ? "Скрыть пароль" : "Показать пароль"}
                title={revealed ? "Скрыть пароль" : "Показать пароль"}
              >
                {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
              <button type="button" className="gb-icon-btn" onClick={() => onCopy(account.password, "Пароль")} aria-label="Копировать пароль" title="Копировать пароль">
                <Copy className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
        {account.phone?.trim() && (
          <div className="gb-cred-row">
            <Phone className="gb-cred-k" aria-hidden />
            <span className="gb-cred-v">{account.phone}</span>
            <button type="button" className="gb-icon-btn" onClick={() => onCopy(account.phone ?? "", "Номер")} aria-label="Копировать номер" title="Копировать номер">
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {live && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
          <span className="text-muted-foreground">11 Labs:</span>
          {live.kind === "loading" && (
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" /> проверяем…
            </span>
          )}
          {live.kind === "error" && <span className="text-destructive">{live.message}</span>}
          {live.kind === "ok" && (
            <span className={cn("tabular-nums", live.usage.used >= live.usage.limit ? "text-destructive" : "text-foreground")}>
              {formatChars(live.usage.used)} из {formatChars(live.usage.limit)}
              {live.usage.resetAt ? ` · сброс ${formatDate(live.usage.resetAt, "d MMM")}` : ""}
            </span>
          )}
        </div>
      )}
      {account.note?.trim() && <p className="truncate text-[12px] text-muted-foreground" title={account.note}>{account.note}</p>}

      <div className="gb-act">
        {usable && !resetPassed ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="gb-main-btn h-9 flex-1 [@media(pointer:coarse)]:h-11" disabled={saving}>
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                Кончился
                <ChevronDown className="h-3.5 w-3.5 opacity-70" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-52">
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Лимит вернётся…</DropdownMenuLabel>
              {futureReset && (
                <>
                  <DropdownMenuItem
                    onSelect={() => void patch({ available: false, usagePct: 100, usageAt: Date.now() }, `Лимит кончился — сброс ${resetLabel(futureReset, now)}`)}
                  >
                    в сброс · {weekdayTime(futureReset)}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              {PRESETS.map((preset) => (
                <DropdownMenuItem
                  key={preset.label}
                  onSelect={() =>
                    void patch(
                      { available: false, limitResetAt: Date.now() + preset.ms, usagePct: 100, usageAt: Date.now() },
                      `Лимит кончился — вернётся через ${preset.label}`
                    )
                  }
                >
                  через {preset.label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void patch({ available: false, usagePct: 100, usageAt: Date.now() }, "Отмечен недоступным")}>
                Время неизвестно
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Button
            variant={resetPassed ? "default" : "outline"}
            size="sm"
            className="gb-main-btn h-9 flex-1 [@media(pointer:coarse)]:h-11"
            disabled={saving}
            title={resetPassed ? "Подтвердить: аккаунт снова работает" : "Отметить доступным"}
            onClick={() => void patch({ available: true, limitResetAt: null, usagePct: null, usageAt: Date.now() }, "Снова доступен")}
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            Доступен
          </Button>
        )}
        {onAccess && (
          <button
            type="button"
            className="gb-icon-btn gb-icon-btn-boxed relative"
            onClick={onAccess}
            aria-label={`Доступ к аккаунту${askingCount ? `, просят: ${askingCount}` : ""}`}
            title={restricted ? `Открыт ${account.accessCount} — изменить` : "Открыт всем — закрыть на список"}
          >
            {restricted ? <ShieldCheck className="h-4 w-4" /> : <Users className="h-4 w-4" />}
            {askingCount > 0 && <span className="gb-badge">{askingCount}</span>}
          </button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="gb-icon-btn gb-icon-btn-boxed" aria-label="Ещё" title="Ещё">
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onCopy([account.email, account.password, account.phone?.trim()].filter(Boolean).join("\n"), "Вход")}>
              <Copy className="mr-2 h-3.5 w-3.5" /> Копировать вход целиком
            </DropdownMenuItem>
            {account.apiKey?.trim() && (
              <DropdownMenuItem onSelect={() => onCopy(account.apiKey ?? "", "Ключ")}>
                <KeyRound className="mr-2 h-3.5 w-3.5" /> Копировать ключ API
              </DropdownMenuItem>
            )}
            {onRefreshLive && (
              <DropdownMenuItem onSelect={onRefreshLive}>
                <RefreshCw className="mr-2 h-3.5 w-3.5" /> Спросить 11 Labs заново
              </DropdownMenuItem>
            )}
            {canRename && (
              <DropdownMenuItem onSelect={onRename}>
                <Pencil className="mr-2 h-3.5 w-3.5" /> Название
              </DropdownMenuItem>
            )}
            {onAccess && (
              <DropdownMenuItem onSelect={onAccess}>
                <ShieldCheck className="mr-2 h-3.5 w-3.5" /> Доступ к аккаунту
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={onEdit}>
              <Pencil className="mr-2 h-3.5 w-3.5" /> Редактировать
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={onDelete}>
              <Trash2 className="mr-2 h-3.5 w-3.5" /> Удалить
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <p className="gb-foot">
        обновил(а) <span className="text-foreground">{account.updatedByName || "—"}</span> · {timeAgo(account.updatedAt)}
      </p>
    </li>
  );
}
