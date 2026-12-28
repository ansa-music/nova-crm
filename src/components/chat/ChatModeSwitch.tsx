import { CalendarCheck2, LayoutDashboard, MessageCircle, MessageSquare, Trophy } from "lucide-react";
import { PageModeSwitch } from "@/components/common/PageModeSwitch";
import { useNavModel } from "@/hooks/useNavModel";
import { useStudioMode } from "@/config/studio";

/**
 * «Общий / Личные» — переключатель одного пункта меню «Чат» (просьба Nurba
 * 25.09.2026: «чат в быстром доступе — одна страница, внутри переключиться
 * на общий и личный»). Адреса прежние (`/chat` и `/messages`), чтобы ссылки
 * из уведомлений, с «Технарей» и старые закладки вели куда вели. Счётчики —
 * из навигационной модели: там уже одна подписка на непрочитанное.
 */
export function ChatModeSwitch({ className }: { className?: string }) {
  const { chatUnread } = useNavModel();
  return (
    <PageModeSwitch
      label="Чат"
      className={className}
      tabs={[
        { to: "/chat", label: "Общий", icon: MessageSquare, count: chatUnread.workspace },
        { to: "/messages", label: "Личные", icon: MessageCircle, count: chatUnread.private },
      ]}
    />
  );
}

/**
 * «Дашборд / ABS система» — один пункт меню «Дашборд · ABS» (просьба Nurba
 * 25.09.2026: «объедини так же Дашборд и ABS систему в одну вкладку»).
 * С 28.12.2026 на самой ABS его нет: она — раздел меню «Таблица», и у кого он
 * есть, здесь только «Дашборд / Оценки». У ОС «Таблица» — своя, «Таблица ОС»:
 * в ABS они по-прежнему приходят отсюда.
 */
export function StatsModeSwitch({ className }: { className?: string }) {
  // Третья вкладка — «Оценки» (оценка недели, 27.09.2026: «рядом с ABS»);
  // счётчик — сколько мне ещё оценить на этой неделе.
  const { weeklyToRate, isOs, items } = useNavModel();
  const absHere = isOs && items.some((i) => i.key === "os-sheet");
  // «NOVA Studio»: ни ABS, ни оценок — переключателю нечего переключать
  // (их адреса закрывает StudioGate). Только вид — флаг с черновиком.
  const studio = useStudioMode();
  if (studio) return null;
  return (
    <PageModeSwitch
      label="Дашборд и оценки"
      className={className}
      tabs={[
        { to: "/dashboard", label: "Дашборд", icon: LayoutDashboard },
        ...(absHere ? [{ to: "/abs", label: "ABS система", icon: Trophy }] : []),
        { to: "/weekly-rating", label: "Оценки", icon: CalendarCheck2, count: weeklyToRate },
      ]}
    />
  );
}
