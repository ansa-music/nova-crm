import { useEffect, useState, useSyncExternalStore } from "react";
import type { DeskSummary } from "@/types/deskSummary";
import { USER_TIMEZONE } from "@/utils/date";
import { NO_NICK_LABEL } from "@/utils/displayName";
import { pluralRu } from "@/utils/format";

/** Тот же стор, что у DeskBetaMetrics / DeskSummaryInline в DynamicTablePage. */
interface SummarySource {
  get: () => DeskSummary | null;
  subscribe: (listener: () => void) => () => void;
}

/** Час по часам компании (Алматы), а не устройства. */
function companyHour(now: number = Date.now()): number {
  const h = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: USER_TIMEZONE, hour: "2-digit", hourCycle: "h23" }).format(new Date(now))
  );
  return Number.isFinite(h) ? h : new Date(now).getHours();
}

function greetingFor(hour: number): string {
  if (hour >= 5 && hour < 12) return "Доброе утро";
  if (hour >= 12 && hour < 18) return "Добрый день";
  return "Добрый вечер";
}

/**
 * «Новый вид (бета)», только на СВОЁМ столе: одна строка «Добрый день, <ник>»
 * и коротко, что важно — «2 горят · 1 ждёт оплату» или «всё спокойно ✓».
 * Числа — из того же стора сводки, что считает DataTable по уже загруженным
 * строкам (hotCount / waitingCount в DeskSummary): новых запросов нет.
 * `note` — вместо новостей «Своей», `keep` — здороваемся и до сводки: под
 * строкой стоят «Своя | Финстол», исчезни она — они бы прыгнули.
 */
export function DeskBetaGreeting({
  store,
  nick,
  note,
  keep = false,
}: {
  store: SummarySource;
  nick: string;
  note?: string;
  keep?: boolean;
}) {
  const summary = useSyncExternalStore(store.subscribe, store.get, store.get);
  // Приветствие меняется с часом — проверяем раз в 5 минут, без перерисовки стола.
  const [hour, setHour] = useState(companyHour);
  useEffect(() => {
    const id = window.setInterval(() => setHour(companyHour()), 5 * 60 * 1000);
    return () => window.clearInterval(id);
  }, []);

  if (!summary && !note && !keep) return null;
  const name = nick && nick !== NO_NICK_LABEL ? nick : null;
  const hot = summary?.hotCount ?? 0;
  const waiting = summary?.waitingCount ?? 0;
  const parts: string[] = [];
  if (hot > 0) parts.push(`${hot} ${pluralRu(hot, ["горит", "горят", "горят"])}`);
  if (waiting > 0) parts.push(`${waiting} ${pluralRu(waiting, ["ждёт", "ждут", "ждут"])} оплату`);

  return (
    <p className="desk-beta-greeting" aria-live="polite">
      <span className="desk-beta-greeting-hello">
        {greetingFor(hour)}
        {name ? `, ${name}` : ""}
      </span>
      {summary || note ? (
        <span className="desk-beta-greeting-sep" aria-hidden>
          {" · "}
        </span>
      ) : null}
      {note ? (
        <span className="desk-beta-greeting-note">{note}</span>
      ) : parts.length > 0 ? (
        <span className="desk-beta-greeting-news" data-hot={hot > 0 ? "" : undefined}>
          {parts.join(" · ")}
        </span>
      ) : summary ? (
        <span className="desk-beta-greeting-calm">всё спокойно ✓</span>
      ) : null}
    </p>
  );
}
