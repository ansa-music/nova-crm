import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/utils/cn";
import { usePeopleVersion } from "@/hooks/usePeople";
import { avatarLabelFor } from "@/utils/peopleCache";

// Cool navy/cyan/teal hues so avatars sit in the neon chrome without purple or walnut.
const AVATAR_HUES = [199, 189, 217, 164, 222, 175, 205, 152];

/** Same id always maps to the same hue — no lookups, no storage needed. */
function hueFromId(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_HUES[hash % AVATAR_HUES.length];
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

interface MemberAvatarProps {
  id: string;
  name?: string;
  nickname?: string;
  photoURL?: string | null;
  className?: string;
}

export function MemberAvatar({ id, name, photoURL, className }: MemberAvatarProps) {
  // Только инициалы на кружке (подписи тут нет): берём имя аккаунта, иначе у
  // всех без фото стояло бы одно и то же «БН» от «Без ника».
  // Этап E: в новой системе — по нику человека (`people`), настоящее имя не-Owner
  // не видит ни в инициалах, ни в `alt`. Без `people` — как раньше.
  usePeopleVersion();
  const label = avatarLabelFor(id, name);
  const hue = hueFromId(id || "unknown");
  return (
    <Avatar className={cn("h-8 w-8", className)}>
      {photoURL && <AvatarImage src={photoURL} alt={label} />}
      <AvatarFallback
        className="bg-none text-[11px] font-semibold"
        style={{
          backgroundImage: `linear-gradient(145deg, hsl(${hue} 62% 44%), hsl(${hue} 58% 22%))`,
          color: `hsl(${hue} 70% 88%)`,
        }}
      >
        {initialsOf(label)}
      </AvatarFallback>
    </Avatar>
  );
}
