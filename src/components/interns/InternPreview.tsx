import { useEffect, useMemo } from "react";
import { toast } from "sonner";
import { GameShell } from "@/components/interns/game/GameShell";
import { STARTER_LESSONS } from "@/components/interns/starterLessons";
import { useBackCloses } from "@/hooks/useBackCloses";
import type { InternGameSeat, InternGameStaff } from "@/services/internGameService";
import { queuedTasksOf, type Intern, type InternSeat, type InternStaffData, type InternStage, type InternTask } from "@/services/internService";
import { DEFAULT_HERO, EMPTY_GAME, openLessons, type InternLesson } from "@/utils/internGame";

/**
 * «Глазами стажёра»: та же игра, что у него, поверх страницы ответственного.
 * Либо настоящий стажёр (его задания, уроки, награды), либо четыре выдуманных
 * состояния — показать игру, когда стажёров ещё нет. В базу отсюда не уходит
 * ничего: `preview` у GameShell.
 */

export type DemoState = "start" | "level" | "review" | "done";
export type PreviewTarget = { kind: "demo"; state: DemoState } | { kind: "intern"; internId: string };

interface PreviewData {
  seat: InternSeat;
  game: InternGameSeat;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Выдуманный сценарий: разметка та же, что у настоящих заданий. */
const DEMO_SCENES: ReadonlyArray<[visual: string, voice: string, prompt: string]> = [
  ["маленький лисёнок в жёлтом шарфе стоит у края леса.", "За лесом был дом. Осталось только дойти.", "wide shot, small fox cub in a yellow knitted scarf at the edge of a pine forest, soft morning fog"],
  ["лисёнок идёт по деревянному мосту, камера едет рядом.", "Мост скрипел, но держал.", "tracking shot from the side, small fox cub in a yellow knitted scarf walks across a wooden bridge"],
  ["крупно: лисёнок поднимает уши и прислушивается.", "Кто-то звал его по имени.", "close-up, small fox cub in a yellow knitted scarf raises his ears, soft blurred background"],
  ["лисёнок бежит по лугу навстречу солнцу.", "И тогда он побежал.", "small fox cub in a yellow knitted scarf runs across a meadow towards the sun, slow push-in"],
  ["мама-лиса ждёт у норы, в окошке горит свет.", "Дома всегда оставляют свет.", "medium shot, mother fox near a cosy burrow with a warm lit window, golden hour"],
  ["они сидят рядом, камера медленно отъезжает.", "Вот и всё. Он дошёл.", "slow pull-back, two foxes sitting together on a hill, sunset, warm rim light"],
];

function demoScenario(title: string): string {
  const time = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  const scenes = DEMO_SCENES.map(
    ([visual, voice, prompt], i) =>
      `## Сцена ${i + 1} · ${time(i * 5)}–${time(i * 5 + 5)}\nВизуал: ${visual}\nОзвучка: «${voice}»\n\`\`\`\n${prompt}, 3D animated film style\n\`\`\``
  );
  return [`Ролик «${title}» — 6 сцен по 5 секунд, вертикальный.`, ...scenes].join("\n\n");
}

const DEMO_TITLES: Record<InternStage, string> = {
  econom: "Лисёнок идёт домой",
  base: "Кот-пекарь",
  premium: "Старый маяк",
  ultima: "Ракета из картона",
};

function demoTask(stage: InternStage, status: InternTask["status"], daysAgo: number, extra: Partial<InternTask> = {}): InternTask {
  const issuedAt = Date.now() - daysAgo * DAY;
  return {
    id: `demo-${stage}`,
    internId: "demo",
    stage,
    scenario: demoScenario(DEMO_TITLES[stage]),
    instructions: "Следите, чтобы герой был одинаковым во всех сценах.",
    status,
    issuedAt,
    issuedBy: null,
    submittedAt: status === "active" ? null : issuedAt + 8 * HOUR,
    submitLink: status === "active" ? null : "https://example.com/video",
    submitNote: null,
    returnedAt: null,
    returnNote: null,
    returns: 0,
    gradedAt: status === "graded" ? issuedAt + 10 * HOUR : null,
    gradedBy: null,
    score: null,
    review: null,
    ...extra,
  };
}

function demoOf(state: DemoState, staff: InternStaffData, lessons: readonly InternLesson[]): PreviewData {
  const good = { score: 9, review: "Герой одинаковый во всех сценах, свет живой. Дальше попробуйте больше крупных планов." };
  const tasks: InternTask[] =
    state === "start"
      ? []
      : state === "level"
        ? [demoTask("econom", "active", 0.2)]
        : state === "review"
          ? [demoTask("econom", "graded", 4, good), demoTask("base", "submitted", 0.5)]
          : [
              demoTask("econom", "graded", 12, { score: 7, review: "Хорошее начало. Следите за темпом озвучки." }),
              demoTask("base", "graded", 9, good),
              demoTask("premium", "graded", 6, { score: 8, returns: 1, review: "После доработки — совсем другое дело." }),
              demoTask("ultima", "graded", 2, { score: 10, review: "Это уже кино." }),
            ];
  const opened = openLessons(lessons, tasks);
  // На открытом уровне один урок оставляем непройденным — видно, с чего стажёр начнёт.
  const done = state === "start" ? [] : opened.filter((l) => state === "done" || l.stage === "start" || (state === "review" && l.stage === "econom"));
  const at = Date.now();
  const ids = { workspaceId: "preview", internId: `preview:${state}` };
  return {
    seat: {
      ...ids,
      workspaceName: "",
      name: "Стажёр",
      nick: "Комета",
      archived: false,
      approved: true,
      promoted: false,
      joinedAt: at - 14 * DAY,
      general: staff.general,
      generalUpdatedAt: staff.generalUpdatedAt,
      stageNotes: staff.stageNotes,
      queued: 0,
      tasks,
    },
    game: {
      ...ids,
      lessons: opened,
      hero: DEFAULT_HERO,
      done: done.map((l) => ({ lessonId: l.id, doneAt: at - DAY, correct: l.quiz.length, total: l.quiz.length, attempts: 1 })),
      awards:
        state === "done"
          ? [
              { id: "demo-a1", icon: "rocket", title: "Вау-кадр", note: "Сцена на мосту — прямо как в кино.", xp: 50, at: at - 8 * DAY },
              { id: "demo-a2", icon: "flame", title: "Упорство", note: "", xp: 30, at: at - 5 * DAY },
              { id: "demo-a3", icon: "crown", title: "Лучший монтаж", note: "", xp: 50, at: at - DAY },
            ]
          : state === "review"
            ? [{ id: "demo-a1", icon: "rocket", title: "Вау-кадр", note: "Сцена на мосту — прямо как в кино.", xp: 50, at: at - 3 * DAY }]
            : [],
      shots: Object.fromEntries(
        tasks.map((t) => [t.id, { scenes: t.status === "active" ? [1, 2] : DEMO_SCENES.map((_, i) => i + 1), total: DEMO_SCENES.length, at }])
      ),
    },
  };
}

/** То, что отдала бы стажёру база: без очереди и отменённого, уроки — только открытых уровней. */
function dataOf(intern: Intern, staff: InternStaffData, game: InternGameStaff | null): PreviewData {
  const tasks = intern.tasks.filter((t) => t.status !== "queued" && t.status !== "cancelled");
  // Свой ключ памяти: просмотр не должен отмечать сцены увиденными на этом устройстве.
  const ids = { workspaceId: "preview", internId: `preview:${intern.id}` };
  return {
    seat: {
      ...ids,
      workspaceName: "",
      name: intern.name,
      nick: intern.nick,
      archived: false,
      approved: Boolean(intern.approvedAt),
      promoted: false,
      joinedAt: intern.joinedAt,
      general: staff.general,
      generalUpdatedAt: staff.generalUpdatedAt,
      stageNotes: staff.stageNotes,
      queued: queuedTasksOf(intern.tasks).length,
      tasks,
    },
    game: {
      ...(game?.interns[intern.id] ?? EMPTY_GAME),
      ...ids,
      lessons: intern.approvedAt ? openLessons(game?.lessons ?? [], tasks) : [],
    },
  };
}

const hasLessons = (game: InternGameStaff | null) => Boolean(game?.lessons.some((l) => l.published));

/** Своих уроков ещё нет — показываем готовые, чтобы игра не выглядела пустой. */
function demoLessons(game: InternGameStaff | null): InternLesson[] {
  if (game && hasLessons(game)) return game.lessons;
  return STARTER_LESSONS.map((l, i) => ({ ...l, id: `starter-${i}`, videoUrl: null, sort: i, updatedAt: 0 }));
}

const nothing = async () => undefined;

export default function InternPreview({
  target,
  staff,
  game,
  onClose,
}: {
  target: PreviewTarget;
  staff: InternStaffData;
  game: InternGameStaff | null;
  onClose: () => void;
}) {
  const data = useMemo<PreviewData | null>(() => {
    if (target.kind === "demo") return demoOf(target.state, staff, demoLessons(game));
    const intern = staff.interns.find((i) => i.id === target.internId);
    return intern ? dataOf(intern, staff, game) : null;
  }, [target, staff, game]);

  // Без этой строки готовые уроки в просмотре выглядят как уже добавленные.
  const borrowed = target.kind === "demo" && !hasLessons(game);
  useEffect(() => {
    if (!borrowed) return;
    const id = toast("Уроки здесь для примера: своих у вас ещё нет", {
      description: "Добавить готовые можно в «Программе».",
      duration: 20_000,
      action: { label: "Понятно", onClick: () => undefined },
    });
    return () => {
      toast.dismiss(id);
    };
  }, [borrowed]);

  // «Назад» на Android закрывает просмотр, а не уводит со страницы.
  useBackCloses(onClose);

  // Просмотр лежит в body поверх сайта: страница под ним не должна ловить Tab и чтение с экрана.
  useEffect(() => {
    const root = document.getElementById("root");
    if (!root) return;
    root.inert = true;
    return () => {
      root.inert = false;
    };
  }, []);

  // Стажёра удалили или убрали в архив, пока смотрели.
  const gone = data === null;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);

  return data ? <GameShell seat={data.seat} game={data.game} gameStatus="ready" preview onRefresh={nothing} onExit={onClose} /> : null;
}
