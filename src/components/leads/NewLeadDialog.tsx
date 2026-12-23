import { useEffect, useState, type FormEvent } from "react";
import { Archive, Loader2, UserPlus } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/components/ui/sonner";
import { formChanged, useDirtyClose } from "@/hooks/useDirtyClose";
import { addLead, type NewLeadInput } from "@/services/leadBoardService";
import { firestoreErrorText } from "@/utils/dbError";
import { parseDateInput } from "@/utils/osDates";
import { personLabel } from "@/utils/peopleDesks";
import type { PaymentMethod, StatusOption, WorkspaceMember, WorkspacePage } from "@/types";
import { useLocation, useNavigate } from "react-router";
import { deskFromLocation, deskNavState, deskRowHref } from "@/utils/deskLinks";

const EMPTY = { client: "", phone: "", price: "", upsell: "", link: "", note: "", persons: "", minutes: "", deadline: "" };

/**
 * «+ Клиент» в «Общей таблице»: Тимлид+ заводит нового клиента и сразу
 * назначает ОС. Строка ложится на стол ОС «на утверждении», ОС — уведомление
 * «Тимлид дал вам новый лид»; дальше ОС дополняет и выдаёт технарю, как свой
 * заказ.
 */
export function NewLeadDialog({
  open,
  onOpenChange,
  workspaceId,
  osMembers,
  inactiveOs = [],
  osDesks,
  statusOptions,
  fromUid,
  fromName,
  defaultOsUid,
  methods,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  osMembers: readonly WorkspaceMember[];
  /** Неактуальные ОС — внизу списка, в раскрывающейся папке. */
  inactiveOs?: readonly WorkspaceMember[];
  osDesks: readonly WorkspacePage[];
  statusOptions: readonly StatusOption[];
  fromUid: string;
  fromName: string;
  defaultOsUid?: string | null;
  methods: readonly PaymentMethod[];
  onCreated: () => void;
}) {
  const [form, setForm] = useState(EMPTY);
  const [osUid, setOsUid] = useState<string>("");
  /** ОС, подставленный при открытии, — его ещё не выбирали. */
  const [initialOsUid, setInitialOsUid] = useState<string>("");
  const [pricePay, setPricePay] = useState<string>("");
  const [upsellPay, setUpsellPay] = useState<string>("");
  const navigate = useNavigate();
  const location = useLocation();
  const activeMethods = methods.filter((m) => !m.inactive);
  const [busy, setBusy] = useState(false);
  const [showInactiveOs, setShowInactiveOs] = useState(false);
  // Выбранный неактуальный ОС остаётся в списке и после закрытия папки.
  const inactiveShown = showInactiveOs || inactiveOs.some((m) => m.uid === osUid);

  // Только на открытии: списки ОС — новые массивы на каждом снимке столов и
  // участников, и чужая правка стирала наполовину заполненную форму.
  useEffect(() => {
    if (!open) return;
    const os = defaultOsUid && [...osMembers, ...inactiveOs].some((m) => m.uid === defaultOsUid) ? defaultOsUid : "";
    setForm(EMPTY);
    setOsUid(os);
    setInitialOsUid(os);
    setPricePay("");
    setUpsellPay("");
    setShowInactiveOs(false);
  }, [open]);

  // Выбранного ОС не стало, пока форма открыта, — снимаем только его. Оба
  // списка пустые — это ещё не пришедший снимок, а не «все ушли».
  useEffect(() => {
    if (!open) return;
    const all = [...osMembers, ...inactiveOs];
    if (all.length === 0) return;
    // Через функцию: на открытии ОС только что подставлен эффектом выше.
    setOsUid((uid) => (uid && !all.some((m) => m.uid === uid) ? "" : uid));
  }, [open, osMembers, inactiveOs]);

  const dirty = formChanged(form, EMPTY) || Boolean(pricePay || upsellPay) || (osUid !== "" && osUid !== initialOsUid);
  const guard = useDirtyClose(dirty, () => onOpenChange(false), busy);

  const set = (key: keyof typeof EMPTY) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const missing = !form.client.trim() ? "Впишите имя клиента" : !osUid ? "Выберите ОС" : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (missing || busy) return;
    const os = [...osMembers, ...inactiveOs].find((m) => m.uid === osUid);
    if (!os) return;
    setBusy(true);
    const lead: NewLeadInput = {
      client: form.client,
      phone: form.phone,
      price: form.price,
      upsell: form.upsell,
      link: form.link,
      note: form.note,
      persons: Number(form.persons) || null,
      minutes: Number(form.minutes) || null,
      deadline: form.deadline ? parseDateInput(form.deadline) : null,
      pricePay: methods.find((m) => m.id === pricePay) ?? null,
      upsellPay: methods.find((m) => m.id === upsellPay) ?? null,
    };
    try {
      const at = await addLead({ workspaceId, os, osDesks, lead, statusOptions, fromUid, fromName });
      toast.success(`${form.client.trim()} — на столе у ${personLabel(os)}`, {
        description: "ОС получил уведомление, строка подсвечена «НОВЫЙ»",
        duration: 12000,
        action: {
          label: "Открыть на столе",
          onClick: () => navigate(deskRowHref(at.pageId, at.tabId || null, at.rowId), { state: deskNavState({ ...deskFromLocation(location), label: "Общая таблица" }) }),
        },
      });
      onCreated();
      onOpenChange(false);
    } catch (err) {
      toast.error("Клиент не добавлен", { description: firestoreErrorText(err, "Попробуйте ещё раз") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" {...guard}>
        <DialogHeader>
          <DialogTitle>Новый клиент</DialogTitle>
          <DialogDescription>Ляжет строкой на стол выбранного ОС «на утверждении». ОС получит уведомление.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="lead-client">Имя *</Label>
              <Input id="lead-client" value={form.client} onChange={set("client")} autoFocus autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="lead-phone">Номер</Label>
              <Input id="lead-phone" value={form.phone} onChange={set("phone")} inputMode="tel" autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>ОС *</Label>
              <Select value={osUid} onValueChange={setOsUid}>
                <SelectTrigger aria-label="ОС">
                  <SelectValue placeholder="Кому отдать" />
                </SelectTrigger>
                <SelectContent>
                  {osMembers.map((m) => (
                    <SelectItem key={m.uid} value={m.uid}>
                      {personLabel(m)}
                    </SelectItem>
                  ))}
                  {inactiveOs.length > 0 && !inactiveShown && (
                    <button
                      type="button"
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setShowInactiveOs(true);
                      }}
                      className="mt-1 flex w-full items-center gap-1.5 rounded-sm border-t border-border/60 px-2 pb-1 pt-2 text-left text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <Archive className="h-3 w-3 shrink-0" /> Неактуальные · {inactiveOs.length}
                    </button>
                  )}
                  {inactiveShown &&
                    inactiveOs.map((m) => (
                      <SelectItem key={m.uid} value={m.uid} className="opacity-70">
                        {personLabel(m)} · неактуальный
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="lead-price">Цена</Label>
              <Input id="lead-price" value={form.price} onChange={set("price")} inputMode="decimal" autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="lead-upsell">Апсейл</Label>
              <Input id="lead-upsell" value={form.upsell} onChange={set("upsell")} inputMode="decimal" autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Оплата цены</Label>
              <Select value={pricePay || "__none"} onValueChange={(v) => setPricePay(v === "__none" ? "" : v)}>
                <SelectTrigger aria-label="Оплата цены">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none">Без способа</SelectItem>
                  {activeMethods.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.label}{m.commissionPct ? ` −${String(m.commissionPct).replace(".", ",")}%` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Оплата апсейла</Label>
              <Select value={upsellPay || "__none"} onValueChange={(v) => setUpsellPay(v === "__none" ? "" : v)}>
                <SelectTrigger aria-label="Оплата апсейла">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none">Без способа</SelectItem>
                  {activeMethods.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.label}{m.commissionPct ? ` −${String(m.commissionPct).replace(".", ",")}%` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="lead-link">AmoCRM ссылка</Label>
              <Input id="lead-link" value={form.link} onChange={set("link")} inputMode="url" autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="lead-persons">Персонажей</Label>
              <Input id="lead-persons" value={form.persons} onChange={set("persons")} inputMode="numeric" autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="lead-minutes">Минут</Label>
              <Input id="lead-minutes" value={form.minutes} onChange={set("minutes")} inputMode="numeric" autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="lead-deadline">Дедлайн сдачи</Label>
              <Input id="lead-deadline" type="date" value={form.deadline} onChange={set("deadline")} />
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="lead-note">Пожелания</Label>
              <Textarea id="lead-note" value={form.note} onChange={set("note")} rows={2} />
            </div>
          </div>
          {missing ? <p className="text-[12.5px] text-muted-foreground">{missing}</p> : null}
          <Button type="submit" disabled={Boolean(missing) || busy} className="min-h-11 gap-1.5 sm:min-h-9">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
            Отдать ОС
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
