import { Copy } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { useAmountsHidden } from "@/hooks/useAmountsHidden";
import { issueLine, type OsQueueIssue } from "@/services/osQueueService";
import { useOsSheet } from "@/services/osSheetService";
import { copyText } from "@/services/promptService";
import type { PaymentMethod } from "@/types";
import { formatDate } from "@/utils/date";
import { formatTengeShort } from "@/utils/osQueueParse";
import { newOrdersSheet, phoneKnown, queueSheetLine, sheetPhones } from "@/utils/osQueueSheet";
import { normalizeSheetDate } from "@/utils/osSheet";

const linkCls = "text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * Заказы, которые ОС получил из очереди и вписывает в таблицу ОС сам: строки
 * на столе у них нет, поэтому здесь все данные заказа и готовая строка для
 * таблицы. Номер, который на листе уже есть, — карточка свёрнута.
 */
export function OsQueueReceived({
  workspaceId,
  issues,
  methods,
  osName,
}: {
  workspaceId: string;
  issues: OsQueueIssue[];
  methods: readonly PaymentMethod[];
  /** Ник получателя — для столбца «Менеджер ОС». */
  osName: string;
}) {
  // При «Скрыть суммы» таблица ОС открыта только руководству — столбцы берём обычные.
  const amountsHidden = useAmountsHidden();
  const { state } = useOsSheet(workspaceId, !amountsHidden, false);
  const tab = useMemo(() => newOrdersSheet(state.data?.tabs ?? [], Number(formatDate(Date.now(), "M"))), [state.data]);
  const phones = useMemo(() => sheetPhones(tab), [tab]);

  const copy = async (issue: OsQueueIssue, payLabel: string) => {
    const line = queueSheetLine(issue, { tab, payLabel, osName });
    if (!(await copyText(line.text))) {
      toast.error("Не удалось скопировать — перепишите данные вручную");
      return;
    }
    const rest = line.left.length > 0 ? ` Остальное впишите сами: ${line.left.join(", ")}.` : "";
    toast.success("Скопировано — вставьте в таблицу ОС", {
      description: `Встаньте в пустую строку, в столбец «${line.start}».${rest || (tab ? "" : " Проверьте, что всё легло в свои столбцы.")}`,
      duration: 12_000,
    });
  };

  return (
    <section aria-label="Ваши заказы из очереди" className="flex flex-col gap-2">
      {issues.some((i) => !phoneKnown(phones, i.payload!.phone)) ? (
        <Alert tone="info" title="Впишите заказ в таблицу ОС">
          Строка на столе сама не появится. Впишите заказ в{" "}
          <Link to="/os-sheet" className={linkCls}>
            таблицу ОС
          </Link>{" "}
          — и он будет в вашем{" "}
          <Link to="/os-desk" className={linkCls}>
            Финстоле
          </Link>
          .
        </Alert>
      ) : null}
      {issues.map((issue) => {
        const p = issue.payload!;
        const known = phoneKnown(phones, p.phone);
        const payLabel = methods.find((m) => m.id === p.payMethodId)?.label ?? "";
        const facts: Array<[string, string]> = [
          ["Имя", p.client],
          ["Номер", p.phone],
          ["Сумма", formatTengeShort(p.total)],
          ["Предоплата", formatTengeShort(p.prepay)],
          ["Остаток", formatTengeShort(p.rest)],
          ["Оплата", payLabel],
          ["Минут", p.minutes ? String(p.minutes).replace(".", ",") : ""],
          ["Персонажей", p.persons ? String(p.persons) : ""],
          ["Срок сдачи", normalizeSheetDate(p.deadline) ?? ""],
          ["Пожелания", p.wishes],
          ["Заметка", p.osNote],
        ];
        return (
          <details key={issue.id} open={!known} className="rounded-xl border border-border bg-card" data-osq-received>
            <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[14px] text-foreground">
              <span className="min-w-0 flex-1 truncate font-medium">{issueLine(issue.summary)}</span>
              <span className="text-[12px] text-muted-foreground">
                {known ? "номер уже в таблице" : `получен ${formatDate(issue.issuedAt, "d MMM, HH:mm")}`}
              </span>
            </summary>
            <div className="flex flex-col gap-3 border-t border-border px-3 py-3">
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[14px]">
                {facts
                  .filter(([, value]) => value.trim())
                  .map(([label, value]) => (
                    <div key={label} className="contents">
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="select-text whitespace-pre-wrap break-words text-foreground">{value}</dd>
                    </div>
                  ))}
              </dl>
              <Button
                variant="outline"
                className="self-start"
                disabled={state.status === "loading"}
                onClick={() => void copy(issue, payLabel)}
              >
                <Copy className="h-4 w-4" aria-hidden />
                Скопировать строку для таблицы
              </Button>
            </div>
          </details>
        );
      })}
    </section>
  );
}
