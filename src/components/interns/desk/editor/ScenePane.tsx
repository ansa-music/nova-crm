import { useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Copy, Trash2, type LucideIcon } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { lvSoft, lvText } from "@/components/interns/desk/DeskUi";
import { BodyEditor } from "@/components/interns/desk/editor/BodyEditor";
import { FieldLabel, HeadField } from "@/components/interns/desk/editor/fields";
import type { TaskForm } from "@/components/interns/desk/editor/useTaskForm";
import { cn } from "@/utils/cn";
import { faceName, parseTime, readHead, sameScene, writeHead, type DocScene, type SceneFace } from "@/utils/taskScenes";

const NUM_RE = /^\d{1,3}$/;

function SceneAction({
  icon: Icon,
  label,
  hint,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  hint?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button variant="ghost" size="icon" title={hint ? `${label} (${hint})` : label} aria-label={label} disabled={disabled} onClick={onClick}>
      <Icon className="h-4 w-4" aria-hidden />
    </Button>
  );
}

/** Одна сцена: заголовок, текст, промпты и всё, что с ней можно сделать. */
export function ScenePane({
  form,
  scene,
  index,
  face,
  narrow,
  shot,
  canAsk,
}: {
  form: TaskForm;
  scene: DocScene;
  index: number;
  /** Как сцену зовёт стажёр. */
  face: SceneFace;
  narrow: boolean;
  shot: boolean;
  /** Задание сейчас снимают: есть кого просить переснять. */
  canAsk: boolean;
}) {
  const head = readHead(scene.head);
  const stuck = form.state.unclear.get(scene.key);
  // Ругаемся, когда из поля ушли, а не на каждую букву.
  const [left, setLeft] = useState(stuck !== undefined);
  const badTime = left && stuck !== undefined;
  const total = form.state.doc.scenes.length;
  const was = scene.origin === null ? undefined : form.base.doc.scenes[scene.origin - 1];
  const touched = Boolean(was && !sameScene(was, scene));
  const again = form.state.again.has(scene.key);
  const setHead = (patch: Parameters<typeof writeHead>[1]) => form.editHead(scene.key, writeHead(scene.head, patch));
  const id = `scene-${scene.key}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-1 gap-y-2">
        <h3 className="mr-auto flex items-center gap-2 text-base font-semibold">
          <span className="min-w-0 break-words">
            {faceName(face)}
            {face.num === index + 1 ? <span className={cn("font-normal text-muted-foreground", shot && "max-sm:hidden")}> из {total}</span> : null}
          </span>
          {shot ? <span className={cn("rounded-md px-2 py-0.5 text-[12px] font-medium leading-5", lvSoft, lvText)}>снята</span> : null}
        </h3>
        <div className="flex items-center">
          <SceneAction
            icon={narrow ? ArrowLeft : ArrowUp}
            label="Сделать раньше"
            hint={narrow ? undefined : "Alt+↑"}
            disabled={index === 0}
            onClick={() => form.shiftScene(scene.key, index - 1)}
          />
          <SceneAction
            icon={narrow ? ArrowRight : ArrowDown}
            label="Сделать позже"
            hint={narrow ? undefined : "Alt+↓"}
            disabled={index === total - 1}
            onClick={() => form.shiftScene(scene.key, index + 1)}
          />
          <SceneAction icon={Copy} label="Сделать копию" onClick={() => form.copyScene(scene.key)} />
          <SceneAction icon={Trash2} label="Удалить сцену" onClick={() => form.dropScene(scene.key)} />
        </div>
      </div>

      {shot && canAsk && (touched || again) ? (
        <Alert tone="warning" title="Эту сцену стажёр уже снял">
          <label className="mt-1 flex min-h-8 cursor-pointer items-center gap-2.5 text-foreground [@media(pointer:coarse)]:min-h-11">
            <Checkbox checked={again} onCheckedChange={(v) => form.setAgain(scene.key, v === true)} className="border-muted-foreground/60" />
            <span>Попросить переснять: отметка «снята» пропадёт</span>
          </label>
        </Alert>
      ) : null}

      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3 sm:grid-cols-[4.5rem_minmax(0,1fr)_9rem]">
        <div>
          <FieldLabel htmlFor={`${id}-n`}>Номер</FieldLabel>
          <HeadField
            id={`${id}-n`}
            inputMode="numeric"
            maxLength={3}
            value={head.num === null ? "" : String(head.num)}
            parse={(t) => (!t.trim() || NUM_RE.test(t.trim()) ? t.trim() : undefined)}
            onCommit={(v) => setHead({ num: v ? Number(v) : null })}
            placeholder="—"
            className="text-center font-mono"
          />
        </div>
        <div>
          <FieldLabel htmlFor={`${id}-t`}>Название</FieldLabel>
          <HeadField
            id={`${id}-t`}
            value={head.title}
            maxLength={120}
            parse={(t) => t}
            onCommit={(v) => setHead({ title: v.trim() })}
            placeholder="Можно без названия"
          />
        </div>
        <div className="col-span-2 sm:col-span-1">
          <FieldLabel htmlFor={`${id}-c`}>Время в ролике</FieldLabel>
          <HeadField
            id={`${id}-c`}
            value={head.time ?? ""}
            parse={(t) => (!t.trim() ? "" : (parseTime(t) ?? undefined))}
            onCommit={(v) => setHead({ time: v || null })}
            stuck={stuck}
            onStuck={(text, gone) => {
              form.setUnclear(scene.key, text);
              setLeft((was) => text !== null && (gone || was));
            }}
            aria-describedby={badTime ? `${id}-bad` : undefined}
            placeholder="0:05–0:10"
            className="font-mono"
          />
        </div>
        {badTime ? (
          <p id={`${id}-bad`} role="alert" className="col-span-full -mt-1 text-[12px] text-warning">
            Время непонятно. Напишите так: 0:20–0:27.
          </p>
        ) : null}
      </div>

      <div>
        <FieldLabel>Что в сцене</FieldLabel>
        <BodyEditor
          body={scene.body}
          eol={form.state.doc.eol}
          label="Текст сцены"
          placeholder="Что видно, что говорят, какая музыка"
          onChange={(body) => form.editBody(scene.key, body)}
          onDrop={(body, text, back) => form.swapBody(scene.key, body, text, back)}
          onSettle={(was) => form.settleNow(scene.key, was)}
        />
      </div>
    </div>
  );
}
