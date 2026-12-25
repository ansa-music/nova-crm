import { parseScript, type TaskScene } from "@/components/interns/game/taskText";

export interface TextSection {
  /** Заголовок как написан, без «## ». */
  heading: string;
  body: string;
  scene: TaskScene;
}

/** Текст по разделам. Номера — те же, что у стажёра и в базе: их считает `parseScript`. */
export function readSections(text: string): { intro: string; sections: TextSection[] } {
  const parts: Array<{ heading: string; lines: string[] }> = [{ heading: "", lines: [] }];
  let fence = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^```/.test(line.trim())) fence = !fence;
    const heading = fence ? null : /^#{1,3}\s+(.*)$/.exec(line);
    if (heading) parts.push({ heading: heading[1].replace(/\*\*/g, "").trim(), lines: [] });
    else parts[parts.length - 1].lines.push(line);
  }
  const [intro, ...rest] = parts;
  const { scenes } = parseScript(text);
  return {
    intro: intro.lines.join("\n").trim(),
    sections: rest.flatMap((p, i) => (scenes[i] ? [{ heading: p.heading, body: p.lines.join("\n").trim(), scene: scenes[i] }] : [])),
  };
}

/** Сколько в задании сцен и промптов. */
export function taskFacts(scenario: string): { scenes: number; prompts: number } {
  const { introBlocks, scenes } = parseScript(scenario);
  return {
    scenes: scenes.length,
    prompts: introBlocks.filter((b) => b.kind === "prompt").length + scenes.reduce((n, s) => n + s.prompts.length, 0),
  };
}
