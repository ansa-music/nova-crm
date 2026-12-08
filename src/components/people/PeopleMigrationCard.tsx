import { useState } from "react";
import { ArrowRightLeft, Loader2 } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/sonner";
import { confirmDialog } from "@/utils/appDialog";
import { fetchMigrationReport, peopleErrorText, runPeopleMigration, type MigrationReport } from "@/services/peopleService";
import { refreshWorkspaceMembers } from "@/hooks/useWorkspace";

/**
 * Owner: «Перенести ники в новую систему» (этап E). Сначала отчёт
 * (`people_migration_report` — сухой прогон), потом «Перенести»
 * (`people_migrate`). Конфликты база решает сама, отчёт их показывает.
 */
export function PeopleMigrationCard({ workspaceId, peopleCount }: { workspaceId: string; peopleCount: number }) {
  const [report, setReport] = useState<MigrationReport | null>(null);
  const [busy, setBusy] = useState<null | "report" | "migrate">(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<MigrationReport | null>(null);

  async function loadReport() {
    setBusy("report");
    setError(null);
    try {
      setReport(await fetchMigrationReport(workspaceId));
    } catch (e) {
      setError(peopleErrorText(e, "Не получилось собрать отчёт"));
    } finally {
      setBusy(null);
    }
  }

  async function migrate() {
    const ok = await confirmDialog({
      title: "Перенести ники?",
      description: "У каждого человека останется один ник. Старые заказы, столы и подписи не меняются — их значения прежние.",
      confirmLabel: "Перенести",
      cancelLabel: "Отмена",
    });
    if (!ok) return;
    setBusy("migrate");
    setError(null);
    try {
      const result = await runPeopleMigration(workspaceId);
      setDone(result);
      setReport(null);
      toast.success("Ники перенесены");
      void refreshWorkspaceMembers(workspaceId).catch(() => undefined);
    } catch (e) {
      setError(peopleErrorText(e, "Перенос не прошёл"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ArrowRightLeft className="h-4 w-4" /> Один человек — один ник
        </CardTitle>
        <CardDescription>
          {peopleCount > 0
            ? `В новой системе уже ${peopleCount} чел. Перенос можно запустить ещё раз — добавятся те, кого нет.`
            : "Перенесите ники из трёх списков в новую систему: у каждого человека будет один ник на все роли. Сначала посмотрите отчёт."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {!report && (
          <Button variant="outline" className="min-h-11 self-start" onClick={() => void loadReport()} disabled={busy !== null}>
            {busy === "report" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Перенести ники в новую систему
          </Button>
        )}
        {report && <ReportView report={report} />}
        {report && (
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-11" onClick={() => void migrate()} disabled={busy !== null}>
              {busy === "migrate" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Перенести
            </Button>
            <Button variant="ghost" className="min-h-11" onClick={() => setReport(null)} disabled={busy !== null}>
              Отмена
            </Button>
          </div>
        )}
        {done && (
          <Alert tone="success" title="Готово">
            Людей: {done.people}
            {done.inserted != null ? `, записано новых: ${done.inserted}` : ""}.
            {done.fromProfile.length > 0 ? ` Переименуйте (временные ники): ${done.fromProfile.map((n) => `«${n}»`).join(", ")}.` : ""}
          </Alert>
        )}
        {error && <Alert tone="error">{error}</Alert>}
      </CardContent>
    </Card>
  );
}

function ReportView({ report }: { report: MigrationReport }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm">
      <p className="font-medium">Что получится</p>
      <ul className="grid gap-1 text-[13px]">
        <li>Людей: {report.people}</li>
        <li>Прежних ников станут вторыми ключами (псевдонимами): {report.aliases}</li>
        {report.existing > 0 && <li>Уже перенесено раньше: {report.existing}</li>}
        <li>Ников без человека (будут «ждёт входа»): {report.orphans.length}</li>
      </ul>
      {report.renamed.length > 0 && (
        <div>
          <p className="text-[13px]">Переименовано автоматически (одинаковые ники у разных людей):</p>
          <ul className="mt-1 grid gap-0.5 text-[12px] text-muted-foreground">
            {report.renamed.map((r) => (
              <li key={`${r.from}->${r.to}`} className="break-words">
                «{r.from}» → «{r.to}»
              </li>
            ))}
          </ul>
        </div>
      )}
      {report.fromProfile.length > 0 && (
        <div>
          <p className="text-[13px] text-warning">У этих людей не было ника — дан временный по роли. Переименуйте их на «Команде»:</p>
          <p className="mt-1 break-words text-[12px] text-muted-foreground">{report.fromProfile.map((n) => `«${n}»`).join(", ")}</p>
        </div>
      )}
      {report.orphans.length > 0 && (
        <p className="break-words text-[12px] text-muted-foreground">Без человека: {report.orphans.join(", ")}</p>
      )}
    </div>
  );
}
