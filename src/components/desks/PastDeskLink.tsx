import { Link } from "react-router";
import { Archive } from "lucide-react";
import type { WorkspacePage } from "@/types";

/**
 * «Прошлый стол» в шапке СВОЕГО стола (просьба владельца 17.12.2026): роль
 * сменилась — стол прошлой роли ушёл в «Неактуальные» (SQL 20261068), но
 * заказы там, и зайти в него можно отсюда. На столе ОС — прошлый стол
 * технаря, на столе технаря — прошлый стол ОС.
 */
export function pastDeskOf(page: WorkspacePage, allPages: readonly WorkspacePage[], uid: string | null | undefined): WorkspacePage | null {
  if (!uid || page.responsibleUserId !== uid || page.inactive) return null;
  if (page.osDesk) {
    return (
      allPages
        .filter((p) => p.inactive && !p.osDesk && !p.isDashboard && p.responsibleUserId === uid && p.createdBy === uid)
        .sort((a, b) => (b.inactiveAt ?? 0) - (a.inactiveAt ?? 0))[0] ?? null
    );
  }
  return allPages.find((p) => p.osDesk && p.inactive && p.id === `osdesk_${uid}`) ?? null;
}

export function PastDeskLink({ desk, fromOsDesk }: { desk: WorkspacePage; fromOsDesk: boolean }) {
  const label = fromOsDesk ? "Прошлый стол технаря" : "Прошлый стол ОС";
  return (
    <Link
      to={`/page/${desk.id}`}
      title={`${label} — «${desk.name}», в «Неактуальных»`}
      data-past-desk={desk.id}
      className="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-full border border-border px-2.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground max-sm:min-h-9"
    >
      <Archive className="h-3 w-3" aria-hidden />
      <span className="max-sm:sr-only">{label}</span>
    </Link>
  );
}
