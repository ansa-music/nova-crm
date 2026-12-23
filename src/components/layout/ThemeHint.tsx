import { Sparkles, X } from "lucide-react";
import confetti from "canvas-confetti";
import { toast } from "@/components/ui/sonner";
import { useUiBetaMenu } from "@/hooks/useNavModel";

/**
 * Намёк «Есть ещё яркая тема «Живая»» — как в прототипе: виден, пока включён
 * «Новый вид (бета)», а тему человек ещё ни разу не выбирал. «Попробовать»
 * включает «Живую», «×» — запоминает «Строгую» (`dismissThemeHint`); в обоих
 * случаях намёк больше не появляется. Стоит в потоке колонки над контентом
 * (его рисует SkinPromoBanner), поэтому нижнюю панель телефона не перекрывает.
 * На телефоне — одна строка с коротким текстом: он стоит над КАЖДЫМ экраном, и
 * двухэтажная плашка съедала сотню пикселей.
 */
export function ThemeHint() {
  const beta = useUiBetaMenu();
  if (!beta.hint || beta.theme !== "strict") return null;

  function tryLive(e: React.MouseEvent<HTMLButtonElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    beta.themes.find((t) => t.value === "live")?.select();
    void confetti({
      particleCount: 60,
      spread: 70,
      startVelocity: 30,
      scalar: 0.85,
      ticks: 140,
      origin: { x: (r.left + r.width / 2) / window.innerWidth, y: (r.top + r.height / 2) / window.innerHeight },
      colors: ["#FF6B9C", "#F2B83C", "#4ADE80", "#73A3FF"],
      disableForReducedMotion: true,
    });
    toast.success("Это «Живая»", { description: "Вернуть «Строгую» — в меню аккаунта." });
  }

  return (
    <div className="nova-th-hint" role="region" aria-label="Подсказка про тему">
      <span className="nova-th-prev" aria-hidden>
        <i />
        <i />
        <i />
      </span>
      <span className="nova-th-txt">
        <span className="max-md:hidden">Есть ещё яркая тема </span>
        <span className="md:hidden">Яркая тема </span>
        <b>«Живая»</b>
        <span className="max-md:hidden"> — тёплая, с цветными разделами</span>
      </span>
      <button type="button" className="nova-th-go" onClick={tryLive}>
        <Sparkles className="h-4 w-4" />
        Попробовать
      </button>
      <button type="button" className="nova-th-x" aria-label="Скрыть подсказку" onClick={beta.dismissHint}>
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
