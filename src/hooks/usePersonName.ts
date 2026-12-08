import { useCallback, useMemo } from "react";
import { useWorkspace } from "@/hooks/useWorkspace";
import { usePeopleVersion } from "@/hooks/usePeople";
import { displayNameOf } from "@/utils/displayName";
import { personByUid } from "@/utils/peopleCache";

/**
 * Подпись человека по uid — ПО НИКУ, как сейчас (просьба Nurba 25.09.2026:
 * «всегда отображение по нику везде и у всех»). Имена в сообщениях,
 * уведомлениях, заказах, истории и «обновил(а)» записаны строкой в момент
 * действия — старым полным именем или старым ником. Там, где рядом есть uid,
 * показываем живую подпись участника; не участник (ушёл) — сохранённую строку.
 *
 * Этап E: сначала человек из `people` по uid (его ник один на всё), потом
 * участник, потом сохранённая строка. Без `people` — как раньше.
 */
export function usePersonName(): (uid: string | null | undefined, fallback?: string | null) => string {
  const { members } = useWorkspace();
  const peopleVersion = usePeopleVersion();
  const byUid = useMemo(() => new Map(members.map((m) => [m.uid, m])), [members]);
  return useCallback(
    (uid, fallback) => {
      const person = personByUid(uid);
      if (person) return person.nick;
      const member = uid ? byUid.get(uid) : undefined;
      if (member) return displayNameOf(member);
      return fallback?.trim() || "—";
    },
    // peopleVersion — новая функция после переименования, чтобы экраны перерисовались.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [byUid, peopleVersion]
  );
}
