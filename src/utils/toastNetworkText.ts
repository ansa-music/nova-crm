import { toast } from "sonner";
import { networkErrorText } from "@/utils/dbError";

const human = (value: unknown) => (typeof value === "string" ? (networkErrorText(value) ?? value) : value);

/**
 * Обрыв связи браузер называет по-английски: «TypeError: Failed to fetch», и
 * больше сотни мест показывают текст ошибки как есть. Переводим в одной точке,
 * у самого тоста. Сам текст ошибки не трогаем: по нему сервисы решают, что
 * запись можно повторить (`supabaseRowStore`).
 */
export function installToastNetworkText() {
  const show = toast.error;
  toast.error = ((message: Parameters<typeof show>[0], data?: Parameters<typeof show>[1]) =>
    show(
      human(message) as typeof message,
      data && typeof data.description === "string" ? { ...data, description: human(data.description) as string } : data
    )) as typeof show;
}
