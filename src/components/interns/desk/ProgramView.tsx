import { useState } from "react";
import { levelVars, lvText } from "@/components/interns/desk/DeskUi";
import { useDesk } from "@/components/interns/desk/deskContext";
import { wideHint } from "@/components/interns/desk/program/bits";
import { LessonsBlock } from "@/components/interns/desk/program/LessonsBlock";
import { LevelNav } from "@/components/interns/desk/program/LevelNav";
import { TasksBlock } from "@/components/interns/desk/program/TasksBlock";
import { TextBlock } from "@/components/interns/desk/program/TextBlock";
import { useLessons } from "@/components/interns/desk/program/useLessons";
import { fetchInternStaffNow } from "@/services/internDeskService";
import { saveInternGeneral, saveInternStageNote, stageLabel } from "@/services/internService";
import { cn } from "@/utils/cn";
import { formatDate } from "@/utils/date";
import { lessonStageLabel, type InternLessonStage } from "@/utils/internGame";

/**
 * «Программа» пульта: всё, чем наполнены уровни, — уроки, готовые задания,
 * промпты уровня, правила для всех. Раньше это были три вкладки, и каждая
 * со своим выбором уровня.
 */
export function ProgramView({ stage, onStage }: { stage: InternLessonStage; onStage: (stage: InternLessonStage) => void }) {
  const { ws, data } = useDesk();
  const lessons = useLessons();
  // Нашли на другом уровне — переход туда поиск не сбрасывает.
  const [query, setQuery] = useState("");

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col lg:flex-row">
      <LevelNav stage={stage} onStage={onStage} data={data} game={lessons.game} />
      {/* key: на новом уровне прокрутка и раскрытые строки начинаются сначала. */}
      <div key={stage} style={levelVars(stage)} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="flex w-full max-w-[58rem] 2xl:max-w-[72rem] flex-col gap-8 px-4 pb-10 pt-4 sm:px-6 lg:pt-5">
          <h2 className={cn("-mb-5 hidden text-xl font-semibold leading-8 lg:block", lvText)}>{lessonStageLabel(stage)}</h2>
          {lessons.status !== "missing" ? <LessonsBlock stage={stage} onStage={onStage} lessons={lessons} /> : null}
          {stage === "start" ? (
            <TextBlock
              title="Правила для всех"
              hint={data.generalUpdatedAt && data.general.trim() ? wideHint(`обновлены ${formatDate(data.generalUpdatedAt, "d MMM, HH:mm")}`) : undefined}
              text={data.general}
              draftKey={`${ws}:general`}
              placeholder={"Например:\n1. Рабочий день — с 10:00 до 18:00.\n2. Готовую работу загружайте на Google Диск.\n3. Вопросы — ответственному, прямо здесь."}
              maxLength={50000}
              emptyTitle="Правил пока нет"
              emptyText="Порядок работы, куда сдавать, полезные ссылки. Это видит каждый стажёр с первого дня."
              savedText="Правила сохранены"
              main
              load={async () => (await fetchInternStaffNow(ws)).general}
              onSave={(value) => saveInternGeneral(ws, value)}
            />
          ) : (
            <>
              <TasksBlock stage={stage} onStage={onStage} query={query} onQuery={setQuery} />
              <TextBlock
                title="Промпты уровня"
                hint={wideHint("видны рядом с каждым заданием уровня")}
                text={data.stageNotes[stage]}
                draftKey={`${ws}:note:${stage}`}
                placeholder={"Например: сначала картинка героя, потом сцены по порядку"}
                maxLength={100000}
                emptyTitle="Промптов уровня пока нет"
                emptyText={`Сюда кладут готовые промпты и порядок работы. Стажёр видит их рядом с каждым заданием уровня «${stageLabel(stage)}».`}
                savedText="Промпты уровня сохранены"
                load={async () => (await fetchInternStaffNow(ws)).stageNotes[stage]}
                onSave={(value) => saveInternStageNote(ws, stage, value)}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
