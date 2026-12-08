import type { ReactNode } from "react";
import { Clapperboard, Flame, Hand, LayoutGrid, Loader2, Lock, Mic, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { grokAppProviderLabel } from "@/types/grokAppAccount";
import type { GrokAccessRequest, GrokAccessStub } from "@/types";
import { cn } from "@/utils/cn";
import { Countdown } from "./grokClock";
import { weekdayTime } from "./GrokBetaCard";
import "./grokBeta.css";

export type GrokBetaSectionId = "grok" | "higgsfield" | "elevenlabs" | "other";

const SECTION_ICON: Record<GrokBetaSectionId, { icon: ReactNode; emoji: string }> = {
  grok: { icon: <Flame className="h-3.5 w-3.5" />, emoji: "🔥" },
  higgsfield: { icon: <Clapperboard className="h-3.5 w-3.5" />, emoji: "🎬" },
  elevenlabs: { icon: <Mic className="h-3.5 w-3.5" />, emoji: "🎙️" },
  other: { icon: <LayoutGrid className="h-3.5 w-3.5" />, emoji: "🧩" },
};

/** Чипы разделов «Грок 3/5» — в несколько строк, без прокрутки вбок. */
export function GrokBetaSections({
  sections,
  activeId,
  onSelect,
}: {
  sections: { id: GrokBetaSectionId; title: string; subtitle: string; available: number; total: number; asking: number }[];
  activeId: GrokBetaSectionId | null;
  onSelect: (id: GrokBetaSectionId) => void;
}) {
  return (
    <div className="gb-secs" role="tablist" aria-label="Разделы">
      {sections.map((s) => {
        const active = activeId === s.id;
        return (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={`${s.title}: доступно ${s.available} из ${s.total}${s.asking ? `, просят доступ: ${s.asking}` : ""}`}
            title={s.subtitle}
            onClick={() => onSelect(s.id)}
            className={cn("gb-sec", active && "gb-sec-on")}
          >
            <span className="gb-sec-ico" aria-hidden>
              {SECTION_ICON[s.id].icon}
            </span>
            <span className="gb-sec-emo" aria-hidden>
              {SECTION_ICON[s.id].emoji}
            </span>
            {s.title}
            <span className={cn("gb-sec-n", s.available > 0 && !active && "text-success")}>{s.total === 0 ? "—" : `${s.available}/${s.total}`}</span>
            {s.asking > 0 && (
              <span className="gb-badge gb-badge-inline" title="Просят доступ">
                {s.asking}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Сводка раздела: «3 доступно из 5», полоска, ближайший сброс с отсчётом. */
export function GrokBetaSummary({
  available,
  resetToday,
  unavailable,
  total,
  subtitle,
  soonest,
  extra,
  action,
}: {
  available: number;
  resetToday: number;
  unavailable: number;
  total: number;
  subtitle: string;
  /** Ближайший к сбросу из ждущих: название и время. */
  soonest: { title: string; at: number } | null;
  extra?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="gb-sum" aria-label={`Доступно ${available} из ${total}`}>
      <div className="gb-big">
        <b className={cn(available > 0 ? "text-success" : "text-muted-foreground")}>{available}</b>
        <span>
          доступно из {total} · {subtitle}
        </span>
      </div>
      <span className="gb-bar" aria-hidden>
        {available > 0 && <i className="gb-bar-ok" style={{ flexGrow: available }} />}
        {resetToday > 0 && <i className="gb-bar-soon" style={{ flexGrow: resetToday }} />}
        {unavailable > 0 && <i className="gb-bar-late" style={{ flexGrow: unavailable }} />}
      </span>
      <span className="gb-sum-meta">
        {total === 0 ? (
          "аккаунтов пока нет"
        ) : soonest ? (
          <>
            ближайший сброс: <b>{soonest.title}</b> · {weekdayTime(soonest.at)} · <Countdown at={soonest.at} />
          </>
        ) : available === total ? (
          "все работают"
        ) : (
          "время возврата не указано"
        )}
        {extra}
      </span>
      {action ? <span className="gb-sum-action">{action}</span> : null}
    </section>
  );
}

/**
 * Закрытый аккаунт, которого человек не читает: только витрина (название и
 * сервис, БЕЗ логина и пароля) и запрос доступа.
 */
export function GrokBetaLockedCard({
  stub,
  request,
  showService,
  busy,
  onRequest,
  onWithdraw,
}: {
  stub: GrokAccessStub;
  request: GrokAccessRequest | undefined;
  showService: boolean;
  busy: boolean;
  onRequest: () => void;
  onWithdraw: (request: GrokAccessRequest) => void;
}) {
  const pending = request?.status === "pending";
  return (
    <li className="gb-card gb-card-locked" aria-label={`${stub.title} — закрыт`}>
      <div className="gb-top">
        <span className="gb-ring gb-ring-lock" aria-hidden>
          <Lock className="h-4 w-4" />
        </span>
        <div className="gb-id">
          <b className="truncate">{stub.title}</b>
          <span className="gb-sub">
            {showService ? `${grokAppProviderLabel(stub.provider, stub.providerOther)} · ` : ""}
            {pending
              ? "запрос отправлен — ждёт ответа"
              : request?.status === "declined"
                ? `в доступе отказали${request.resolvedByName ? ` (${request.resolvedByName})` : ""}`
                : "Закрыт · логин и пароль видят те, кому открыли"}
          </span>
        </div>
      </div>
      <div className="gb-act">
        {pending && request ? (
          <Button variant="ghost" size="sm" className="gb-main-btn h-9 flex-1 [@media(pointer:coarse)]:h-11" disabled={busy} onClick={() => onWithdraw(request)}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <X className="h-3.5 w-3.5" />}
            Запрошено · отозвать
          </Button>
        ) : (
          <Button variant="outline" size="sm" className="gb-main-btn h-9 flex-1 [@media(pointer:coarse)]:h-11" disabled={busy} onClick={onRequest}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Hand className="h-3.5 w-3.5" />}
            {request?.status === "declined" ? "Запросить снова" : "Запросить доступ"}
          </Button>
        )}
      </div>
    </li>
  );
}
