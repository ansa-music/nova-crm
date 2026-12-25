import { Component, Suspense, lazy, useEffect, useState, type ComponentType, type MutableRefObject, type ReactNode } from "react";
import { LEVEL_META } from "@/components/interns/game/levelMeta";
import type { WorldEffect, WorldInsets, WorldState } from "@/components/interns/game/world/types";
import type { WorldNode } from "@/utils/internGame";
import { cn } from "@/utils/cn";

export type WorldRef = MutableRefObject<{ play(effect: WorldEffect): Promise<void> } | null>;

interface StageCanvasProps {
  state: WorldState;
  insets: WorldInsets;
  paused: boolean;
  onPick: (node: WorldNode) => void;
  onReady?: () => void;
  worldRef: WorldRef;
  className?: string;
}

// Мир приезжает отдельно: экран входа и карточка «Что делать сейчас» его не ждут.
const Canvas = lazy<ComponentType<StageCanvasProps>>(() =>
  import("@/components/interns/game/WorldCanvas").catch(async () => {
    // После выкладки старого файла на хостинге уже нет — тогда хотя бы плоская карта.
    const { WorldMap2D } = await import("@/components/interns/game/WorldMap2D");
    return { default: ({ state, insets, onPick, className }: StageCanvasProps) => <WorldMap2D state={state} insets={insets} onPick={onPick} className={className} /> };
  })
);

/** Мир упал — игра продолжается на фоне неба: задания важнее декораций. */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Мир игры на весь фон. Пока он грузится — небо того же времени дня. */
export function WorldStage({ defer = false, inert = false, className, ...canvas }: StageCanvasProps & {
  /** Экран входа: сначала форма, мир — когда браузер освободится. */
  defer?: boolean;
  /** Только фон: острова не нажимаются и в обход по Tab не попадают. */
  inert?: boolean;
}) {
  const [go, setGo] = useState(!defer);
  useEffect(() => {
    if (go) return;
    const start = () => setGo(true);
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(start, { timeout: 2500 });
      return () => window.cancelIdleCallback(id);
    }
    const t = window.setTimeout(start, 800);
    return () => window.clearTimeout(t);
  }, [go]);
  const sky = LEVEL_META[canvas.state.focus ?? canvas.state.heroAt].sky;
  return (
    <div
      className={cn("absolute inset-0 overflow-hidden", className)}
      style={{ background: `linear-gradient(180deg, ${sky[0]} 0%, ${sky[1]} 58%, ${sky[2]} 100%)` }}
      inert={inert}
      aria-hidden={inert || undefined}
    >
      {go ? (
        <Quiet>
          <Suspense fallback={null}>
            <Canvas {...canvas} className="absolute inset-0 h-full w-full" />
          </Suspense>
        </Quiet>
      ) : null}
    </div>
  );
}
