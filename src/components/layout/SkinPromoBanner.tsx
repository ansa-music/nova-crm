import { useStudioMode } from "@/config/studio";
import { ThemeHint } from "@/components/layout/ThemeHint";

/**
 * Место над контентом для намёка про тему: «есть ещё яркая тема «Живая»»
 * (ThemeHint), пока человек ни разу не выбирал тему. Прежняя плашка «Новая
 * версия дизайна» (NOVA Signature) убрана 10.12.2026 вместе со старыми темами —
 * остались только «Строгая» и «Живая». В «NOVA Studio» намёка нет.
 */
export function SkinPromoBanner() {
  const studio = useStudioMode();
  return studio ? null : <ThemeHint />;
}
