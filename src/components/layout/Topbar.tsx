import { memo, useState } from "react";
import { useLocation } from "react-router";
import { Menu, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { InstallAppIcon } from "@/components/common/InstallApp";
import { RoleSwitcher } from "@/components/common/RoleSwitcher";
import { NotificationBell } from "@/components/layout/NotificationBell";
import { QuickAccess } from "@/components/layout/QuickAccess";
import { ThemeToggleButton } from "@/components/layout/ThemeToggleButton";
import { Sidebar } from "@/components/layout/Sidebar";
import { SignatureTopNav } from "@/components/layout/SignatureTopNav";
import { useSignatureSkin } from "@/config/signatureNav";
import { useIsMobile, useIsTablet } from "@/hooks/useMediaQuery";
import { usePageMeta } from "@/hooks/useNavModel";

/**
 * Шапка узких экранов. Телефон (≤767): без гамбургера и drawer — разделы
 * живут в нижней панели и листе «Ещё»; слева заголовок раздела из модели,
 * справа поиск и колокольчик. Планшет (768–1023): гамбургер с drawer,
 * как раньше. `title` — совместимость: кто передаёт, тот и подписывает.
 * `memo`: заголовок берётся из `usePageMeta` (бейджи его не трогают), и
 * перерисовка AppLayout шапку не задевает.
 */
export const Topbar = memo(function Topbar({ title }: { title?: string }) {
  const isCompactNav = useIsTablet();
  const isPhone = useIsMobile();
  const { pathname } = useLocation();
  const meta = usePageMeta(pathname);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const signature = useSignatureSkin();

  if (!isCompactNav) {
    if (!signature) return null;
    // NOVA Signature, десктоп: частые разделы — в верхней панели. Заголовка
    // тут нет (он в шапке самой страницы), колокольчик и аккаунт — в боковой.
    return (
      <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center border-b border-border bg-background px-3">
        <SignatureTopNav className="flex-1 overflow-x-auto [scrollbar-width:none]" />
      </header>
    );
  }

  const heading = title ?? meta.title;

  if (isPhone) {
    return (
      // Плоская шапка: свой фон, чтобы контент под липкой шапкой не просвечивал.
      <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center gap-1 border-b border-border bg-background pl-4 pr-1">
        <div className="min-w-0 flex-1">
          <p className="eyebrow truncate leading-none">{meta.eyebrow}</p>
          <h1 className="truncate text-[15px] font-semibold leading-tight">{heading}</h1>
        </div>
        {/* Значок установки приложения — пока его можно поставить (сам решает, показываться ли). */}
        <InstallAppIcon className="h-11 w-11" />
        <ThemeToggleButton className="h-11 w-11" />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-11 w-11 rounded-lg"
          title="Поиск"
          aria-label="Поиск и переход"
          onClick={() => window.dispatchEvent(new Event("nova:command-palette"))}
        >
          <Search className="h-[18px] w-[18px]" />
        </Button>
        <NotificationBell className="h-11 w-11 rounded-lg" />
      </header>
    );
  }

  return (
    <header className={`sticky top-0 flex h-12 shrink-0 items-center gap-1.5 border-b border-border bg-background px-3 ${mobileNavOpen ? "z-[220]" : "z-30"}`}>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="min-h-10 min-w-10"
        title="Меню"
        aria-label="Меню"
        aria-expanded={mobileNavOpen}
        onClick={(e) => {
          e.stopPropagation();
          setMobileNavOpen((open) => !open);
        }}
      >
        <Menu className="h-4 w-4" />
      </Button>
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent
          side="left"
          aria-describedby={undefined}
          className="h-[100dvh] max-h-[100dvh] w-[min(20rem,88vw)] max-w-[20rem] overflow-hidden bg-background p-0 border-r border-border backdrop-blur-none"
        >
          {/* Radix requires a title on every dialog surface for screen readers;
              the drawer shows the NOVA wordmark instead, so this stays sr-only. */}
          <SheetTitle className="sr-only">Навигация</SheetTitle>
          {/* `mobile` — drawer никогда не сворачивается в рейку: закрепление
              (`sidebarPinned`) касается только десктопного меню. */}
          <Sidebar mobile onNavigate={() => setMobileNavOpen(false)} />
        </SheetContent>
      </Sheet>
      {/* В Signature вместо заголовка — та же верхняя панель, что на десктопе. */}
      {signature ? (
        <SignatureTopNav className="flex-1 overflow-x-auto [scrollbar-width:none]" />
      ) : (
        <>
          <h1 className="min-w-0 truncate text-sm font-semibold">{heading}</h1>
          <div className="flex-1" />
          {/* Планшет: меню спрятано в «гамбургер» — главные кнопки в шапке. */}
          <QuickAccess />
        </>
      )}
      <InstallAppIcon />
      <ThemeToggleButton />
      <NotificationBell />
      <RoleSwitcher />
    </header>
  );
});
