import type { ReactNode } from "react";
import type { AssignCandidate } from "@/hooks/useOrderAssignment";
import type { RandomModeStats } from "@/components/orders/RandomModeChooser";
import type { ClaimRequest } from "@/services/orderClaimRequestService";
import type { WorkOrder, WorkOrderClaimScope, WorkOrderStatus, WorkspaceMember } from "@/types";

/**
 * Всё, что новому виду «Заказов» (бета) отдаёт `OrdersPage`: данные, права и
 * действия. Новый вид НИЧЕГО не решает сам — ни подписок, ни прав, ни записи:
 * каждая кнопка зовёт ту же функцию страницы, что и прежний вид, и
 * показывается по тем же условиям (`orderActions.ts` повторяет их один в один).
 */
export interface OrdersBetaModel {
  sectionTitle: string;
  /** NOVA Studio — только слова и отсутствие «Свободные / Все», как в прежнем виде. */
  studio: boolean;
  /** «технари» / слово компании во множественном числе. */
  techMany: string;
  uid: string;
  members: WorkspaceMember[];
  nameOf: (uid: string | null | undefined, fallback?: string | null) => string;

  // ── права (посчитаны страницей) ──
  canIssue: boolean;
  canClaim: boolean;
  /** Owner / Тимлид / Тимлид+ — снять чужой отклик, «Отклик за технаря». */
  fullAccess: boolean;
  /** Биржа в Supabase: «Изменить» и «Перевыдать» из стола. */
  sbOrders: boolean;
  /** Столы ведут в Google-таблице: забирать заказ в стол Nova некуда. */
  finOnly: boolean;
  hasMyDesk: boolean;
  myDeskClosed: boolean;

  // ── данные ──
  tab: WorkOrderStatus;
  setTab: (tab: WorkOrderStatus) => void;
  counts: Record<WorkOrderStatus, number | null>;
  /** Заказы выбранного шага — тот же список, что у прежнего вида. */
  visible: WorkOrder[];
  /** Живые (открытые/выданные) и прочитанная история — чтобы панель видела свежую версию заказа. */
  liveOrders: WorkOrder[];
  /** Живой список прочитан (или отказал) — можно решать, есть ли в нём заказ из ссылки. */
  liveReady: boolean;
  /** Ушедшие с биржи при открытой странице: "pending" — узнаём куда, null — удалён. */
  leftLive: ReadonlyMap<string, WorkOrder | null | "pending">;
  /** Один заказ разово (ссылка из уведомления); null — такого больше нет. */
  fetchOrder: (id: string) => Promise<WorkOrder | null>;
  history: WorkOrder[] | null;
  loading: boolean;
  /** Текст отказа чтения; null — всё прочиталось. */
  error: string | null;
  retry: () => void;
  historyTab: boolean;
  historyHasMore: boolean;
  historyLoading: boolean;
  loadMoreHistory: () => void;
  busyId: string | null;
  schedulesFailed: boolean;
  retrySchedules: () => void;

  // ── правила ──
  canManage: (order: WorkOrder) => boolean;
  /** Почему Я не могу откликнуться на этот заказ (null — могу). Только при `canClaim`. */
  myClaimBlock: (order: WorkOrder) => string | null;
  /** Кого руководство может отметить «Откликом за технаря». */
  notClaimedCandidates: (order: WorkOrder) => AssignCandidate[];
  /** Куда ведёт «Открыть стол» у взятого заказа; null — стола нет или он закрыт. */
  takenDeskHref: (order: WorkOrder) => string | null;

  // ── действия (те же функции, что у прежнего вида) ──
  openIssue: () => void;
  openAssign: (order: WorkOrder) => void;
  toggleClaim: (order: WorkOrder, claimed: boolean) => void;
  unclaimFor: (order: WorkOrder, who: { uid: string; name: string }) => void;
  claimFor: (order: WorkOrder, who: { uid: string; name: string }) => void;
  setScope: (order: WorkOrder, scope: WorkOrderClaimScope) => void;
  randomStatsOf: (order: WorkOrder) => RandomModeStats;
  randomPick: (order: WorkOrder, mode: "claimed" | "free") => void;
  unassign: (order: WorkOrder) => void;
  /** true — сделано; false — отказ базы или человек передумал (так же `remove` и `take`). */
  cancel: (order: WorkOrder) => Promise<boolean>;
  restore: (order: WorkOrder) => void;
  edit: (order: WorkOrder) => void;
  reissue: (order: WorkOrder) => void;
  remove: (order: WorkOrder) => Promise<boolean>;
  take: (order: WorkOrder) => Promise<boolean>;

  // ── «Запросить отклик» (SQL 20261061; нет таблицы — всё выключено) ──
  /** Фича работает: биржа в Supabase и таблица запросов есть. */
  claimRequestsOn: boolean;
  /** Мой ожидающий запрос на этот заказ (технарь). */
  myClaimRequest: (order: WorkOrder) => ClaimRequest | null;
  requestClaim: (order: WorkOrder) => void;
  cancelClaimRequest: (request: ClaimRequest) => void;
  /** Ожидающие запросы открытого заказа (руководство; без тех, у кого отклик уже есть). */
  claimRequestsFor: (order: WorkOrder) => ClaimRequest[];
  decideClaimRequest: (request: ClaimRequest, approve: boolean) => void;
  claimRequestBusy: (request: ClaimRequest) => boolean;
  /** Сколько заказов «в работе» у технаря сейчас. */
  inWorkOf: (uid: string) => number;

  // ── кнопка «Шансы» (SQL 20261062) ──
  /**
   * Кто видит кнопку правил шансов: Owner, Тимлид, Тимлид+ — одно и то же
   * (только правила, без чисел и людей). null — технари, ОС, прочие: кнопки нет.
   * Точечная подкрутка Owner — «Настройки → Рандом».
   */
  chanceRole: "owner" | "lead" | null;
  /** Кружок Owner у открытого заказа (`OwnerPickButton`); у остальных — null. */
  ownerPick: (order: WorkOrder) => ReactNode;
}
