import { memo } from "react";
import { InternText } from "@/components/interns/InternParts";
import { fencePrompts, joinTask, splitTask } from "@/utils/taskScenes";

/** «Промпт: small fox» одной строкой — у стажёра тоже промпт с кнопкой. */
function asSeen(text: string): string {
  const doc = splitTask(text);
  return joinTask({ ...doc, scenes: doc.scenes.map((s) => ({ ...s, body: fencePrompts(s.body) })) });
}

const Text = memo(function Text({ text }: { text: string }) {
  return <InternText text={text} />;
});

/** Тем же разбором, что у стажёра: что здесь отдельная сцена и промпт с кнопкой — то и у него. */
export const Preview = memo(function Preview({ text, hint, empty }: { text: string; hint: string; empty: string }) {
  return (
    <>
      {text.trim() ? <Text text={asSeen(text)} /> : <p className="text-sm text-muted-foreground">{empty}</p>}
      {hint.trim() ? (
        <div className="mt-4 border-t border-border pt-3">
          <p className="mb-1 text-[12px] font-medium text-muted-foreground">Подсказка</p>
          <Text text={hint} />
        </div>
      ) : null}
    </>
  );
});
