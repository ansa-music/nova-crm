import { useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { toast } from "@/components/ui/sonner";
import { useAuth } from "@/hooks/useAuth";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspace } from "@/hooks/useWorkspace";
import { useSiteConfig } from "@/config/siteTerms";
import { useStudioMode } from "@/config/studio";
import { isModuleEnabled } from "@/types/siteConfig";
import { listenTopic } from "@/services/sb/topicDoorbell";
import { errorCode, fetchPendingIssues, issueLine, OsQueueMissing, osQueueTopic } from "@/services/osQueueService";
import { finOnlyOf } from "@/services/periodService";
import { DeliveryProblem, deliverQueueIssue } from "@/services/rows/osQueueDelivery";
import { DEFAULT_STATUS_OPTIONS, ensureApprovalStatus, ensureDoneStatus } from "@/utils/columnOptions";
import { deskRowHref } from "@/utils/deskLinks";
import { firestoreErrorText } from "@/utils/dbError";
import { paymentMethodsOf } from "@/utils/payment";
import { personLabel } from "@/utils/peopleDesks";

/**
 * «Очередь ОС»: сессия ОС кладёт выданные ей заказы строкой на свой стол.
 * Одна на приложение (AppLayout), только у ОС (основной или второй ролью) и
 * у Owner по настоящей роли — страховка: база отдаёт Owner чужие выдачи,
 * висящие дольше 20 с (ОС не в сети), и он кладёт их в готовый стол ОС.
 *
 * Будит её звонок `nova:{ws}:osq` (база звонит на каждую выдачу), плюс
 * опрос раз в 60 с на виду и при возврате на вкладку. Захват в базе
 * (`os_queue_claim`, с токеном) не даёт двум сессиям положить один заказ
 * дважды; вкладки одного браузера вдобавок идут по очереди через
 * `navigator.locks` (где он есть).
 *
 * Неудача — пауза по id выдачи: 15 с, 30 с, 1 мин… до 10 минут. Звонок и
 * опрос паузу НЕ обходят (иначе сбой → звонок → сбой крутился бы по кругу),
 * а база сама не отдаёт выдачу раньше `next_try_at`.
 *
 * Столы ведутся по таблице ОС — строки нет: выдача только отмечается, а ОС
 * вписывает заказ сам, по карточке на «Очереди ОС».
 */
const POLL_MS = 60_000;
const RETRY_BASE_MS = 15_000;
const RETRY_MAX_MS = 10 * 60_000;

function backoffMs(failures: number): number {
  return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(0, Math.min(failures - 1, 10)));
}

/** Вкладки одного браузера — по одной; без Web Locks — как есть (спасает захват в базе). */
async function withTabLock(name: string, fn: () => Promise<void>): Promise<boolean> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks?.request) {
    await fn();
    return true;
  }
  let ran = false;
  await locks.request(name, { ifAvailable: true }, async (lock) => {
    if (!lock) return;
    ran = true;
    await fn();
  });
  return ran;
}

export function useOsQueueDelivery() {
  const { profile } = useAuth();
  const permissions = usePermissions();
  const { activeWorkspace, activeWorkspaceId, members, osDesks } = useWorkspace();
  const site = useSiteConfig();
  const studio = useStudioMode();
  const uid = profile?.uid ?? "";
  const latest = useRef({ members, osDesks, workspace: activeWorkspace });
  latest.current = { members, osDesks, workspace: activeWorkspace };
  const told = useRef(new Set<string>());
  const navigate = useNavigate();
  const navRef = useRef(navigate);
  navRef.current = navigate;

  const enabled = Boolean(
    !studio &&
      activeWorkspaceId &&
      uid &&
      permissions.isResolved &&
      isModuleEnabled(site, "osQueue") &&
      isModuleEnabled(site, "osDesk") &&
      (permissions.hasRole("os") || permissions.upkeepOwner)
  );

  useEffect(() => {
    if (!enabled || !activeWorkspaceId) return;
    const ws = activeWorkspaceId;
    let stopped = false;
    let running = false;
    let again = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    /** id выдачи → сколько раз подряд не легла и раньше какого времени не трогать. */
    const backoff = new Map<string, { failures: number; until: number }>();

    const scheduleRetry = () => {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      if (stopped || backoff.size === 0) return;
      const now = Date.now();
      let soonest = Infinity;
      for (const b of backoff.values()) if (b.until > now) soonest = Math.min(soonest, b.until);
      if (soonest === Infinity) return;
      retryTimer = setTimeout(() => void run(), soonest - now + 250);
    };

    const deliverAll = async () => {
      const pending = await fetchPendingIssues(ws);
      const now = Date.now();
      const ids = new Set(pending.map((i) => i.id));
      for (const [id, b] of backoff) if (!ids.has(id) && b.until <= now) backoff.delete(id);
      for (const issue of pending) {
        if (stopped) break;
        const paused = backoff.get(issue.id);
        if (paused && paused.until > Date.now()) continue;
        const cur = latest.current;
        const recipient = cur.members.find((m) => m.uid === issue.recipientUid) ?? null;
        try {
          const res = await deliverQueueIssue({
            workspaceId: ws,
            issue,
            meUid: uid,
            recipientName: recipient ? personLabel(recipient) : issue.recipientName,
            osDesks: cur.osDesks,
            statusOptions: ensureApprovalStatus(ensureDoneStatus(cur.workspace?.statusOptions ?? DEFAULT_STATUS_OPTIONS)),
            methods: paymentMethodsOf(cur.workspace),
          });
          if (res.status === "nodesk") {
            // Страховка Owner: стола ОС нет — ждём (опрос раз в минуту дешёвый: без захвата).
            continue;
          }
          backoff.delete(issue.id);
          if (res.status === "skipped") continue;
          if (!res.at) {
            if (issue.recipientUid !== uid) continue;
            if (res.status === "cancelled") {
              toast.warning(`Выдачу «${issue.summary.client}» отменили`, { description: "Вписывать этот заказ в таблицу ОС не нужно." });
            } else {
              toast.success(`Заказ из очереди: ${issueLine(issue.summary)}`, {
                description: "Впишите его в таблицу ОС — все данные в «Очереди ОС».",
                action: { label: "Открыть", onClick: () => navRef.current("/os-queue") },
              });
            }
            continue;
          }
          const href = deskRowHref(res.at.page, res.at.tab || null, res.at.row);
          if (res.status === "cancelled") {
            toast.warning(`Выдачу «${issue.summary.client}» отменили`, {
              description: "Строка успела лечь на стол — удалите её, если заказ не ваш.",
              action: { label: "Открыть", onClick: () => navRef.current(href) },
            });
          } else if (issue.recipientUid === uid) {
            toast.success(`Заказ из очереди: ${issueLine(issue.summary)}`, {
              description: "Лёг на ваш стол ОС, на утверждении.",
              action: { label: "Открыть", onClick: () => navRef.current(href) },
            });
          }
        } catch (error) {
          const failures = (backoff.get(issue.id)?.failures ?? 0) + 1;
          backoff.set(issue.id, { failures, until: Date.now() + backoffMs(failures) });
          const text =
            error instanceof DeliveryProblem ? error.message : firestoreErrorText(error, error instanceof Error ? error.message : "Не удалось положить заказ на стол");
          const key = `${issue.id}:${text}`;
          // Owner-страховке молчать о «нет стола» — это дело самого ОС. Без строки на
          // столе ОС и так видит заказ карточкой — о заминке с отметкой ему знать незачем.
          if (told.current.has(key) || issue.recipientUid !== uid || finOnlyOf(ws)) continue;
          told.current.add(key);
          toast.error(`Заказ «${issue.summary.client}» не лёг на стол`, { description: `${text}. Повторим сами.` });
        }
      }
    };

    let listFailures = 0;
    const run = async () => {
      if (stopped) return;
      if (running) {
        again = true;
        return;
      }
      running = true;
      let listFailed = false;
      try {
        await withTabLock(`nova-osq-deliver:${ws}`, deliverAll);
        listFailures = 0;
      } catch (error) {
        if (error instanceof OsQueueMissing || errorCode(error) === "42501") {
          stopped = true;
          stop();
          return;
        }
        listFailed = true;
        listFailures += 1;
      } finally {
        running = false;
        if (!stopped && again) {
          again = false;
          void run();
        } else if (!stopped) {
          scheduleRetry();
          // Не прочитался сам список (нет связи) — тоже с паузой.
          if (listFailed && !retryTimer) retryTimer = setTimeout(() => void run(), backoffMs(listFailures));
        }
      }
    };

    const unlisten = listenTopic(osQueueTopic(ws), () => void run());
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") void run();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void run();
    };
    document.addEventListener("visibilitychange", onVisible);
    function stop() {
      unlisten();
      clearInterval(poll);
      if (retryTimer) clearTimeout(retryTimer);
      document.removeEventListener("visibilitychange", onVisible);
    }
    void run();
    return () => {
      stopped = true;
      stop();
    };
  }, [enabled, activeWorkspaceId, uid]);
}
