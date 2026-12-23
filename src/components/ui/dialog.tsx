import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useBackCloses } from "@/hooks/useBackCloses";
import { cn } from "@/utils/cn";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogPortal = DialogPrimitive.Portal;
export const DialogClose = DialogPrimitive.Close;

/** Событие «нажали или ушли фокусом мимо окна» у DialogContent и SheetContent. */
export type OutsideInteraction = Parameters<
  NonNullable<React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>["onInteractOutside"]>
>[0];

/**
 * Окно заказа (`data-over-dialog`) и тосты лежат поверх диалога, но вне его: для
 * Radix нажатие на них — «мимо окна», и «Позже» закрывало форму под ним вместе с
 * введённым. `data-closes-dialog` — кнопка, которая уводит на другой экран: под
 * ней диалог закрывается, иначе он остался бы поверх новой страницы.
 */
export function keepOpenUnderPopup(e: OutsideInteraction) {
  if (!(e.target instanceof Element)) return;
  if (!e.target.closest("[data-over-dialog], [data-sonner-toaster], [data-sonner-toast]")) return;
  if (!e.target.closest("[data-closes-dialog]")) e.preventDefault();
}

/** «Назад» на Android закрывает окно. Отдельным компонентом: содержимое есть, только пока окно открыто. */
export function CloseOnBack() {
  useBackCloses();
  return null;
}

export const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      // Оверлей — просто затемнение без blur: размытие создаёт containing block
      // для fixed-потомков и дорого красится на телефоне.
      "fixed inset-0 z-[300] bg-black/60 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 duration-280",
      className
    )}
    {...props}
  />
));
DialogOverlay.displayName = "DialogOverlay";

export const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>
>(({ className, children, onInteractOutside, ...props }, ref) => (
  <DialogPortal>
    <DialogOverlay />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(
        // max-h + overflow-y-auto is load-bearing, not decorative: without
        // it a dialog taller than the viewport (a long list, a small laptop
        // screen, a phone) has no scroll mechanism at all — it's centered
        // via fixed + translate(-50%,-50%), so it simply extends off both
        // the top and bottom edges with the parts past the edges completely
        // unreachable. Every dialog built on this component inherits the
        // fix; don't remove it in a caller's className override.
        "nova-dialog animate-glass-pop fixed left-[50%] top-[50%] z-[310] grid max-h-[85vh] w-[calc(100%-2rem)] max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4 overflow-y-auto rounded-xl border border-border bg-popover p-6 text-popover-foreground shadow-lg",
        className
      )}
      onInteractOutside={(e) => {
        keepOpenUnderPopup(e);
        onInteractOutside?.(e);
      }}
      {...props}
    >
      <CloseOnBack />
      {children}
      {/* На телефоне крестик — единственный способ закрыть карточку, а сама
          иконка 16×16: кнопке нужен тач-размер. На десктопе (sm+) всё как было. */}
      <DialogPrimitive.Close className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-md opacity-60 transition-opacity hover:opacity-100 focus:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none sm:right-4 sm:top-4 sm:h-auto sm:w-auto">
        <X className="h-4 w-4" />
        <span className="sr-only">Закрыть</span>
      </DialogPrimitive.Close>
    </DialogPrimitive.Content>
  </DialogPortal>
));
DialogContent.displayName = "DialogContent";

export const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col gap-1.5 text-left", className)} {...props} />
);

export const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)} {...props} />
);

export const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title ref={ref} className={cn("text-base font-medium tracking-[-0.02em] leading-none", className)} {...props} />
));
DialogTitle.displayName = "DialogTitle";

export const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description ref={ref} className={cn("text-sm text-muted-foreground", className)} {...props} />
));
DialogDescription.displayName = "DialogDescription";
