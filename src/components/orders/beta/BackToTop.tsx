import { useEffect, useRef, useState } from "react";
import { ArrowUp } from "lucide-react";
import { cn } from "@/utils/cn";

/** Сколько пикселей прокрутить, прежде чем показать кнопку. */
const SHOW_AFTER_PX = 900;

/**
 * «Наверх» для длинного списка заказов (новый вид). Слушает прокрутку
 * ближайшего `<main>` (у «Заказов» прокручивается он, а не окно) и прилипает к
 * низу видимой части списка. Обёртка нулевой высоты — место в потоке не
 * занимает; на телефоне `<main>` кончается над нижней панелью, так что кнопка
 * её не перекрывает.
 */
export function BackToTop() {
  const ref = useRef<HTMLDivElement>(null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    const scroller = ref.current?.closest("main");
    if (!scroller) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      setShow(scroller.scrollTop > SHOW_AFTER_PX);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  const toTop = () => {
    const scroller = ref.current?.closest("main");
    if (!scroller) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    scroller.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
  };

  return (
    <div ref={ref} className="pointer-events-none sticky bottom-4 z-10 h-0">
      <button
        type="button"
        onClick={toTop}
        aria-label="Наверх"
        title="Наверх"
        tabIndex={show ? 0 : -1}
        aria-hidden={!show}
        data-hidden={show ? undefined : ""}
        className={cn(
          "ob-top absolute bottom-0 right-0 flex h-11 w-11 items-center justify-center rounded-full border border-border bg-popover text-foreground hover:text-primary",
          show ? "pointer-events-auto opacity-100" : "invisible opacity-0"
        )}
      >
        <ArrowUp className="h-5 w-5" aria-hidden />
      </button>
    </div>
  );
}
