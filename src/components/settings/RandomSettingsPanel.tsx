import { useEffect, useMemo, useRef, useState } from "react";
import { Banknote, Dices, Loader2, Plus, Scale, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert } from "@/components/ui/alert";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { toast } from "@/components/ui/sonner";
import { useOrderAssignment } from "@/hooks/useOrderAssignment";
import { ChanceRulesEditor } from "@/components/orders/beta/ChancesPanel";
import { RandomOwnerChances, type ChancePerson } from "@/components/settings/RandomOwnerChances";
import { useWorkspace } from "@/hooks/useWorkspace";
import { useStudioMode } from "@/config/studio";
import { bigQueueView, shortMoney, useBigOrderQueue } from "@/services/bigOrderQueueService";
import { saveRandomSettings, useRandomSettings } from "@/services/randomService";
import { confirmDialog } from "@/utils/appDialog";
import { cn } from "@/utils/cn";
import { displayNameOf } from "@/utils/displayName";
import {
  RANDOM_BANDS_MAX,
  RANDOM_BAND_MIN,
  RANDOM_WEIGHT_STEPS,
  bandRandomWeight,
  chancePercents,
  checkBandLabels,
  personalRandomWeight,
  randomSettingsKey,
  randomWeightOf,
  sanitizeRandomSettings,
  scheduleStateOf,
  type RandomSettings,
} from "@/types";

const BOOST_STEPS = [0, 0.5, 1, 1.5, 2, 3] as const;
const QUICK_BANDS = [100_000, 200_000, 300_000, 500_000] as const;

function times(n: number): string {
  return `×${String(n).replace(".", ",")}`;
}

/**
 * Несохранённый черновик по компаниям: вкладка настроек размонтируется при
 * переходе на другую, и правки порогов терялись молча. Живёт до «Сохранить»,
 * отмены или перезагрузки страницы. Ручных весов здесь нет — они всегда из базы.
 */
const keptDrafts = new Map<string, { base: string; draft: RandomSettings }>();

/** Что лежит в базе, без ручных весов: их правит карточка выше, черновику они не мешают. */
const baseKeyOf = (settings: RandomSettings) => randomSettingsKey({ ...settings, weights: undefined });

function toastDraftOutdated() {
  toast.info("Шансы «Фортуны» сохранили в другом месте", { description: "Прежние несохранённые правки убраны — ниже то, что действует сейчас." });
}

/**
 * «Настройки → Рандом» — только Owner (просьбы Nurba 03.10.2026: «подкрутка
 * шансов и настройка коэффициента», «подкрутить шансы на большие чеки»,
 * «никто другой не должен про них знать»).
 *
 * Хранится в Supabase `random_settings` — читает и пишет только Owner; бросок
 * делает база. Колесо у всех ровное, проценты видит только Owner.
 */
export function RandomSettingsPanel() {
  const { activeWorkspaceId, activeWorkspace } = useWorkspace();
  const { technicians, deskByUid, orderCounts, inWorkCounts, noLoadUids, drawPoolOf, scheduleByUid, todayKey } = useOrderAssignment(true);
  // Все, кто работает за столом (Технарь основной или второй ролью, Owner;
  // `useOrderAssignment.technicians`), — без стола или выходные тоже, приглушённо.
  const chancePeople: ChancePerson[] = useMemo(() => {
    const people = technicians.map((m) => ({
      uid: m.uid,
      name: displayNameOf(m),
      member: m,
      hasDesk: deskByUid.has(m.uid),
      absentToday: scheduleStateOf(scheduleByUid.get(m.uid), todayKey) !== "work",
    }));
    // Те же числа, что уйдут в бросок, — иначе проценты здесь разошлись бы с колесом.
    const pool = new Map(drawPoolOf(people.filter((p) => p.hasDesk && !p.absentToday)).map((p) => [p.uid, p]));
    return people.map((p) => ({
      ...p,
      count: pool.get(p.uid)?.count ?? orderCounts.get(p.uid) ?? 0,
      busy: pool.get(p.uid)?.busy ?? inWorkCounts.get(p.uid) ?? 0,
      noCount: noLoadUids.has(p.uid),
      noBusy: noLoadUids.has(p.uid) && !inWorkCounts.has(p.uid),
    }));
  }, [technicians, deskByUid, scheduleByUid, todayKey, orderCounts, inWorkCounts, noLoadUids, drawPoolOf]);
  // «NOVA Studio»: те же люди называются менеджерами (только подписи).
  const studio = useStudioMode();
  const snap = useRandomSettings(activeWorkspaceId, true, activeWorkspace?.randomSettings);
  const saved = snap.data;
  const savedKey = randomSettingsKey(saved);
  const savedBase = baseKeyOf(saved);
  // Черновик годится, только если с его начала шансы никто не сохранял: запись
  // идёт целиком и затёрла бы пороги, поставленные с другого устройства.
  const [kept] = useState(() => {
    const entry = activeWorkspaceId ? keptDrafts.get(activeWorkspaceId) : undefined;
    return { draft: entry?.base === savedBase ? entry.draft : null, outdated: Boolean(entry && entry.base !== savedBase) };
  });
  const [draft, setDraft] = useState<RandomSettings>(() => (kept.draft ? { ...kept.draft, weights: saved.weights } : saved));
  const [restored, setRestored] = useState(() => kept.draft !== null);
  /** С чего начат восстановленный черновик: на экране сначала память, свежее из базы приходит следом. */
  const restoredBase = useRef(kept.draft ? savedBase : null);
  useEffect(() => {
    if (kept.outdated && activeWorkspaceId && keptDrafts.delete(activeWorkspaceId)) toastDraftOutdated();
    // Один раз при открытии вкладки.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [busy, setBusy] = useState(false);
  const [bandInput, setBandInput] = useState("");
  // Пришёл новый снимок настроек (например, Owner поменял ручной вес в карточке
  // выше): черновик без правок берём целиком, а правленый (K, пороги, множители)
  // не трогаем — сливаем только ручные веса, их черновик не правит.
  const prevSavedKey = useRef(savedKey);
  useEffect(() => {
    const prevKey = prevSavedKey.current;
    prevSavedKey.current = savedKey;
    if (restoredBase.current !== null && restoredBase.current !== savedBase) {
      restoredBase.current = null;
      if (activeWorkspaceId) keptDrafts.delete(activeWorkspaceId);
      setDraft(saved);
      setRestored(false);
      toastDraftOutdated();
      return;
    }
    setDraft((prev) =>
      randomSettingsKey(sanitizeRandomSettings(prev)) === prevKey ? saved : { ...prev, weights: saved.weights }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const bigView = bigQueueView(useBigOrderQueue(activeWorkspaceId, true));

  const clean = sanitizeRandomSettings(draft);
  const dirty = randomSettingsKey(clean) !== savedKey;
  const boost = clean.fewerOrdersBoost ?? 0;
  const bands = clean.checkBands ?? [];
  const bandLabels = checkBandLabels(bands);

  // Уход с вкладки: несохранённое оставляем в памяти, без правок — забываем.
  const leaveRef = useRef({ clean, dirty, savedBase });
  useEffect(() => {
    leaveRef.current = { clean, dirty, savedBase };
  });
  useEffect(
    () => () => {
      if (!activeWorkspaceId) return;
      const last = leaveRef.current;
      if (last.dirty) keptDrafts.set(activeWorkspaceId, { base: last.savedBase, draft: last.clean });
      else keptDrafts.delete(activeWorkspaceId);
    },
    [activeWorkspaceId]
  );

  const sorted = useMemo(
    () => [...technicians].sort((a, b) => displayNameOf(a).localeCompare(displayNameOf(b), "ru")),
    [technicians]
  );

  function setBandWeight(uid: string, band: number, w: number) {
    setDraft((prev) => {
      const groups = (sanitizeRandomSettings(prev).checkBands?.length ?? 0) + 1;
      const row = Array.from({ length: groups }, (_, i) => bandRandomWeight(sanitizeRandomSettings(prev), uid, i));
      row[band] = w;
      return { ...prev, bandWeights: { ...(prev.bandWeights ?? {}), [uid]: row } };
    });
  }

  /** Пороги меняются — множители групп переезжают по сумме, а не по номеру. */
  function setBands(next: number[]) {
    setDraft((prev) => {
      const old = sanitizeRandomSettings(prev);
      const oldBands = old.checkBands ?? [];
      const nextClean = sanitizeRandomSettings({ checkBands: next }).checkBands ?? [];
      const sample = (i: number) => (i === 0 ? Math.max(1, (nextClean[0] ?? 1) - 1) : nextClean[i - 1]);
      const bandWeights: Record<string, number[]> = {};
      for (const uid of Object.keys(old.bandWeights ?? {})) {
        bandWeights[uid] = Array.from({ length: nextClean.length + 1 }, (_, i) => {
          const oldIndex = oldBands.filter((b) => b <= sample(i)).length;
          return bandRandomWeight(old, uid, oldIndex);
        });
      }
      return { ...prev, checkBands: nextClean, bandWeights };
    });
  }

  function addBand(value: number) {
    if (!Number.isFinite(value) || value < RANDOM_BAND_MIN) {
      toast.error(`Порог — сумма от ${RANDOM_BAND_MIN.toLocaleString("ru-RU")}`);
      return;
    }
    if (bands.length >= RANDOM_BANDS_MAX) {
      toast.error(`Порогов — не больше ${RANDOM_BANDS_MAX}`);
      return;
    }
    if (bands.includes(Math.round(value))) return;
    setBands([...bands, Math.round(value)]);
    setBandInput("");
  }

  async function save(next: RandomSettings): Promise<boolean> {
    if (!activeWorkspaceId) return false;
    setBusy(true);
    // Своя запись тоже меняет базу — за чужую её не считаем.
    const base = restoredBase.current;
    restoredBase.current = null;
    try {
      await saveRandomSettings(activeWorkspaceId, next);
      keptDrafts.delete(activeWorkspaceId);
      setRestored(false);
      toast.success("Шансы «Фортуны» сохранены");
      return true;
    } catch (error) {
      restoredBase.current = base;
      toast.error(error instanceof Error ? error.message : "Не удалось сохранить шансы");
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** Стирает сразу всё, и вернуть нельзя — поэтому с вопросом. */
  async function resetAll() {
    const ok = await confirmDialog({
      title: "Сделать шансы равными у всех?",
      description: "Сотрутся ручные веса, коэффициент, пороги чека и множители. Вернуть их нельзя — только настроить заново.",
      confirmLabel: "Стереть и сделать поровну",
      destructive: true,
    });
    if (!ok) return;
    // Черновик тоже чистим: иначе прежние пороги остались бы «несохранёнными».
    if (await save({})) setDraft({});
  }

  if (snap.status === "missing") {
    return (
      <Alert tone="warning">
        Шансы «Фортуны» ещё не включены в базе: обновите SQL (плашка сверху). До этого барабан крутит всех поровну.
      </Alert>
    );
  }
  if (snap.status === "idle" || snap.status === "loading") {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Загружаю шансы…
      </div>
    );
  }

  return (
    <>
      {snap.status === "error" ? (
        <Alert tone="error">Не удалось прочитать шансы из базы — сохранять сейчас не стоит, обновите страницу.</Alert>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Эти настройки видите только вы. Победителя выбирает база по этим шансам, а колесо у всех рисуется ровным — по нему о
        настройке не догадаться.
      </p>
      {restored && dirty ? (
        <p className="text-[12px] text-warning">
          Есть несохранённые изменения с прошлого раза — «Сохранить» или «Отменить правки» внизу страницы.
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-primary" />
            Меньше заказов — выше шанс
          </CardTitle>
          <CardDescription>
            Коэффициент для тех, у кого за текущий период меньше заказов. Считается среди тех, кто крутится в колесе: у кого
            заказов меньше всех, шанс выше в (1 + коэффициент) раз, чем у того, у кого больше всех. 0 — правило выключено.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Коэффициент «меньше заказов — выше шанс»">
            {BOOST_STEPS.map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={boost === k}
                disabled={busy}
                onClick={() => setDraft((prev) => ({ ...prev, fewerOrdersBoost: k }))}
                className={cn(
                  "min-h-9 rounded-md border px-3 font-mono text-[13px] transition-colors",
                  boost === k ? "border-primary/40 bg-primary/12 text-primary" : "border-border hover:bg-accent"
                )}
              >
                {k === 0 ? "выкл" : String(k).replace(".", ",")}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {boost === 0
              ? "Сейчас число заказов на шанс не влияет."
              : `Сейчас: у кого заказов меньше всех — шанс ${times(1 + boost)} против того, у кого больше всех.`}
          </p>
        </CardContent>
      </Card>

      <Card data-random-bands>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Banknote className="h-4 w-4 text-primary" />
            Сумма чека
          </CardTitle>
          <CardDescription>
            Пороги делят заказы на группы по сумме чека. У каждого {studio ? "менеджера" : "технаря"} ниже появится свой множитель на каждую группу —
            например, ×2 на крупных чеках и ×0 на мелких.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {bands.map((b) => (
              <span
                key={b}
                className="inline-flex min-h-9 items-center gap-1 rounded-md border border-primary/30 bg-primary/10 pl-3 pr-1 font-mono text-[13px] text-primary"
              >
                {shortMoney(b)}
                <button
                  type="button"
                  aria-label={`Убрать порог ${shortMoney(b)}`}
                  disabled={busy}
                  onClick={() => setBands(bands.filter((x) => x !== b))}
                  className="grid h-7 w-7 place-items-center rounded hover:bg-primary/15"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
            {bands.length === 0 ? <span className="text-sm text-muted-foreground">Порогов нет — сумма чека не влияет.</span> : null}
          </div>
          {bands.length < RANDOM_BANDS_MAX ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <form
                className="flex items-center gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  addBand(Number(bandInput.replace(/\s/g, "")));
                }}
              >
                <Input
                  inputMode="numeric"
                  placeholder="Порог, ₸"
                  value={bandInput}
                  onChange={(e) => setBandInput(e.target.value.replace(/[^\d\s]/g, ""))}
                  className="h-9 w-32"
                  aria-label="Новый порог суммы чека"
                />
                <Button type="submit" size="sm" variant="outline" disabled={busy || !bandInput.trim()} className="h-9 gap-1">
                  <Plus className="h-3.5 w-3.5" /> Порог
                </Button>
              </form>
              {QUICK_BANDS.filter((q) => !bands.includes(q)).map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={busy}
                  onClick={() => addBand(q)}
                  className="min-h-9 rounded-md border border-dashed border-border px-2.5 font-mono text-[12px] text-muted-foreground hover:bg-accent"
                >
                  + {shortMoney(q)}
                </button>
              ))}
            </div>
          ) : null}
          {bandLabels.length > 0 ? (
            <p className="text-xs text-muted-foreground">Группы: {bandLabels.join(" · ")}</p>
          ) : null}
          {bigView && bigView.queue.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              Чеки от {shortMoney(bigView.threshold)} выдаются через очередь «Заказы от {shortMoney(bigView.threshold)}+» —
              «Фортуна» там не крутится.
            </p>
          ) : null}
        </CardContent>
      </Card>

      {/* Точечная подкрутка Owner: настоящие проценты и ручной вес (переехало с «Заказов»). */}
      <RandomOwnerChances people={chancePeople} />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Dices className="h-4 w-4 text-primary" />
            Правила для руководства
          </CardTitle>
          <CardDescription>
            Их же видят и включают Тимлид и Тимлид+ (на «Заказах» — кнопка «Шансы» внизу слева), но без чисел и без ваших
            ручных весов.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ChanceRulesEditor />
        </CardContent>
      </Card>

      {bandLabels.length > 0 ? (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Banknote className="h-4 w-4 text-primary" />
            {studio ? "Множители менеджеров по чеку" : "Множители технарей по чеку"}
          </CardTitle>
          <CardDescription>Множитель на каждую группу суммы чека — поверх личного веса.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-1.5" data-random-weights>
          {sorted.length === 0 ? <p className="text-sm text-muted-foreground">{studio ? "Менеджеров пока нет." : "Технарей пока нет."}</p> : null}
          {sorted.map((m) => {
            const hasDesk = deskByUid.has(m.uid);
            return (
              <div key={m.uid} className="flex flex-col gap-2 rounded-lg border border-border p-2.5" data-random-row={m.uid}>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <MemberAvatar id={m.uid} name={m.name} nickname={m.nickname} photoURL={m.photoURL} className="h-8 w-8 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{displayNameOf(m)}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {hasDesk ? `заказов за период: ${noLoadUids.has(m.uid) ? "нет данных" : orderCounts.get(m.uid) ?? 0}` : "стола нет — в «Фортуну» не попадает"}
                      </p>
                    </div>
                  </div>
                </div>
                {bandLabels.length > 0 ? (
                  <div className="flex flex-wrap items-end gap-2 border-t border-border/60 pt-2" data-random-bands-row>
                    <span className="self-center text-xs text-muted-foreground">По чеку:</span>
                    {bandLabels.map((label, i) => {
                      const bw = bandRandomWeight(clean, m.uid, i);
                      return (
                        <label key={label} className="flex flex-col gap-0.5">
                          <span className="text-[11px] text-muted-foreground">{label}</span>
                          <Select value={String(bw)} disabled={busy} onValueChange={(v) => setBandWeight(m.uid, i, Number(v))}>
                            <SelectTrigger
                              aria-label={`${displayNameOf(m)}: ${label}`}
                              className={cn(
                                "h-8 w-[76px] font-mono text-[12px]",
                                bw === 0 ? "text-destructive" : bw !== 1 ? "text-primary" : ""
                              )}
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {RANDOM_WEIGHT_STEPS.map((step) => (
                                <SelectItem key={step} value={String(step)}>
                                  {times(step)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </label>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </CardContent>
      </Card>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button disabled={!dirty || busy} onClick={() => void save({ ...clean, weights: saved.weights })} className="gap-2">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          Сохранить
        </Button>
        <Button variant="outline" disabled={busy || (Object.keys(saved).length === 0 && !dirty)} onClick={() => void resetAll()}>
          Как было — всем поровну
        </Button>
        {dirty ? (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              restoredBase.current = null;
              setDraft(saved);
              setRestored(false);
            }}
          >
            Отменить правки
          </Button>
        ) : null}
        {dirty ? <span className="self-center text-[12px] text-muted-foreground">есть несохранённые изменения</span> : null}
      </div>
    </>
  );
}
