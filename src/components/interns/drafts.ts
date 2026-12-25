import type { InternStage } from "@/services/internService";

/** Несохранённый текст форм «Стажёров»: живёт на устройстве, пока человек не сохранит или не выбросит. */

export interface TaskDraft {
  stage: InternStage;
  title: string;
  scenario: string;
  instructions: string;
}

const DRAFT_PREFIX = "nova:intern-draft:";

export function readDraft<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeDraft(key: string, value: unknown) {
  try {
    if (value === null) window.localStorage.removeItem(DRAFT_PREFIX + key);
    else window.localStorage.setItem(DRAFT_PREFIX + key, JSON.stringify(value));
  } catch {
    /* память переполнена или закрыта — форма работает и без черновика */
  }
}
