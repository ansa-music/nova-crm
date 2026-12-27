import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { currentMonthKey } from "@/services/monthTabService";
import { fetchOsSheetConfig, osSheetErrorText, saveOsSheetOptions, type OsSheetConfig } from "@/services/osSheetService";
import { missedMonthSheets, monthWord, newestMonthSheets, pickForNewMonth, sheetMonth } from "@/utils/deskOriginal";

/** Пока плашка нужна: код в таблице могли заменить, листы — уже передать. */
const REFRESH_MS = 30_000;

/** «декабрь» — месяц, который назван в листе. */
const monthName = (sheet: string) => monthWord(sheetMonth(sheet));

/**
 * «Показан октябрь, в таблице уже декабрь» — только Owner, над листами
 * Google-таблицы. Листы когда-то отметили вручную, месяц кончился, а в таблице
 * уже есть новые: одна кнопка переключает на них. Прежний код в таблице сам их
 * не найдёт — тогда кнопка ведёт в «Подключение».
 */
export function MonthSheetsNotice({
  workspaceId,
  shown,
  setupOpen,
  onSetup,
  children = null,
}: {
  workspaceId: string;
  /** Листы на экране. */
  shown: string[];
  setupOpen: boolean;
  onSetup: () => void;
  /** Вместо плашки, когда листов нового месяца в таблице и правда нет. С ним не молчим: кроме этих листов на столе ничего нет. */
  children?: ReactNode;
}) {
  const month = Number(currentMonthKey().slice(5));
  const [last] = newestMonthSheets(shown, month);
  // Листы без месяца в названии («Прайс») прошлым месяцем не считаем.
  const needed = last !== undefined && sheetMonth(last) !== month;
  const [cfg, setCfg] = useState<OsSheetConfig | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  // Окно «Подключение» закрыли — выбор мог смениться, читаем заново.
  useEffect(() => {
    if (!needed || setupOpen || busy) return;
    let cancelled = false;
    const read = () => {
      if (document.visibilityState !== "visible") return;
      fetchOsSheetConfig(workspaceId)
        .then((next) => !cancelled && setCfg(next))
        .catch(() => undefined);
    };
    read();
    const timer = setInterval(read, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [workspaceId, needed, setupOpen, busy]);

  if (!needed) return children;
  if (!cfg) return null;
  const [fresh] = missedMonthSheets(cfg.sheets, shown, month);
  if (!fresh) return children;
  const title = `Показан ${monthName(last)}, в таблице уже ${monthName(fresh)}`;
  const setup = (
    <Button size="sm" variant="outline" onClick={onSetup}>
      Подключение
    </Button>
  );

  const auto = cfg.pick.length === 0;
  if (auto ? cfg.script >= 2 : missedMonthSheets(cfg.sheets, cfg.pick, month).length === 0) {
    // Выбор уже верный — ждём таблицу. Сами листы месяца не пришли и без нажатия — значит, скрыты в таблице: молчим.
    return auto && !saved && !children ? null : (
      <Alert tone="info" title={`Переключаем на ${monthName(fresh)}`} action={setup} className="shrink-0" data-os-sheet-month="wait">
        {cfg.script < 2
          ? // Несколько листов прежний код читает дольше 6 минут, и Google обрывает его на полпути.
            "Прежний скрипт может не успеть передать листы — замените его код."
          : `Листы придут за несколько минут. Не пришли — ${auto ? "проверьте, не скрыты ли они в таблице" : "проверьте подключение"}.`}
      </Alert>
    );
  }

  if (cfg.script < 2) {
    return (
      <Alert tone="warning" title={title} action={setup} className="shrink-0" data-os-sheet-month="script">
        Сначала замените код скрипта.
      </Alert>
    );
  }

  const showNew = async () => {
    setBusy(true);
    try {
      // Выбор, адрес и «кто видит» могли поменять в другой вкладке — берём свежие.
      const now = await fetchOsSheetConfig(workspaceId);
      setCfg(await saveOsSheetOptions(workspaceId, now.audience, pickForNewMonth(now.sheets, now.pick, month), now.hook));
      setSaved(true);
    } catch (e) {
      toast.error(osSheetErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Alert
      tone="warning"
      title={title}
      action={
        <Button size="sm" disabled={busy} onClick={() => void showNew()}>
          Показать {monthName(fresh)}
        </Button>
      }
      className="shrink-0"
      data-os-sheet-month="switch"
    />
  );
}
