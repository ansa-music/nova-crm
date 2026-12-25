import { Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { EditorNotice } from "@/components/interns/desk/editor/useTaskForm";
import { cn } from "@/utils/cn";

/** Что только что сделали со сценами — и «Вернуть» вместо вопроса перед каждым действием. */
export function UndoBar({ notice, onHide, className }: { notice: EditorNotice; onHide: (id: number) => void; className?: string }) {
  return (
    <div role="status" className={cn("flex min-w-0 flex-wrap items-center gap-x-1 rounded-lg bg-muted pl-3 pr-1 text-[13px] lg:flex-nowrap", className)}>
      <span className="min-w-0 flex-1 basis-0 py-1.5 lg:basis-auto">{notice.text}</span>
      {notice.extra ? (
        // На телефоне — второй строкой: в одной три кнопки не помещаются.
        <span className="order-last basis-full lg:order-none lg:basis-auto">
          <Button variant="ghost" size="sm" className="-ml-3 lg:ml-0 [@media(pointer:coarse)]:h-11" onClick={notice.extra.run}>
            {notice.extra.label}
          </Button>
        </span>
      ) : null}
      <Button variant="ghost" size="sm" title="Ctrl+Z" className="text-primary [@media(pointer:coarse)]:h-11" onClick={notice.undo}>
        <Undo2 className="h-4 w-4" aria-hidden />
        Вернуть
      </Button>
      <Button variant="ghost" size="icon" aria-label="Скрыть" onClick={() => onHide(notice.id)}>
        <X className="h-4 w-4" aria-hidden />
      </Button>
    </div>
  );
}
