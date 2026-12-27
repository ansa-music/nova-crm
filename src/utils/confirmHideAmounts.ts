import { finOnlyOf } from "@/services/periodService";
import { confirmDialog } from "@/utils/appDialog";

/**
 * «Скрыть суммы», когда столы ведут по Google-таблице: «Финстол» со скрытыми
 * суммами закрыт целиком, а другого стола у людей нет — предупреждаем. В обычный
 * месяц не спрашиваем: там вместо денег просто «•••».
 */
export async function confirmHideAmounts(workspaceId: string): Promise<boolean> {
  if (!finOnlyOf(workspaceId)) return true;
  return confirmDialog({
    title: "Скрыть суммы?",
    description:
      "Заказы этого месяца ОС и технари видят только в «Финстоле», а он со скрытыми суммами закрыт. Пока суммы скрыты, их столы будут пустыми.",
    confirmLabel: "Скрыть",
  });
}
