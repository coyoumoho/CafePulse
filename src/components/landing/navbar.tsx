"use client"

import * as React from "react"
import { Coffee, Menu } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import { LanguageSwitcher } from "@/components/shared/language-switcher"
import { ThemeToggle } from "@/components/shared/theme-toggle"
import { useI18n } from "@/lib/i18n"

const NAV_LINKS = [
  { labelKey: "landing.nav.features", href: "#features" },
  { labelKey: "landing.nav.how", href: "#how-it-works" },
  { labelKey: "landing.nav.pricing", href: "#pricing" },
] as const

export function CafePulseLogo({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
        <Coffee className="size-4.5" aria-hidden="true" />
      </span>
      <span className="text-lg font-bold tracking-tight text-foreground">
        Cafe<span className="text-primary">Pulse</span>
      </span>
    </span>
  )
}

export function LandingNavbar({
  onLogin,
  onRegister,
  onContact,
}: {
  onLogin: () => void
  onRegister: () => void
  onContact: () => void
}) {
  const [open, setOpen] = React.useState(false)
  const { t, isRTL } = useI18n()

  return (
    <header className="sticky top-0 z-40 w-full border-b bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex h-16 w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <a href="#" aria-label={t("landing.nav.topAria")} className="flex items-center">
          <CafePulseLogo />
        </a>

        <nav
          aria-label={t("landing.nav.mainAria")}
          className="hidden flex-1 items-center justify-center gap-1 md:flex"
        >
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              {t(link.labelKey)}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-2 md:flex">
          <LanguageSwitcher buttonVariant="ghost" />
          <ThemeToggle variant="ghost" />
          <Button variant="ghost" onClick={onContact}>
            {t("landing.nav.contact")}
          </Button>
          <Button variant="ghost" onClick={onLogin}>
            {t("common.signIn")}
          </Button>
          <Button onClick={onRegister}>{t("landing.nav.startFree")}</Button>
        </div>

        <div className="flex items-center gap-1 md:hidden">
          <LanguageSwitcher buttonVariant="ghost" />
          <ThemeToggle variant="ghost" />
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="md:hidden"
                aria-label={t("landing.nav.open")}
              >
                <Menu className="size-5" aria-hidden="true" />
              </Button>
            </SheetTrigger>
            <SheetContent side={isRTL ? "right" : "left"}>
              <SheetHeader>
                <SheetTitle>
                  <CafePulseLogo />
                </SheetTitle>
                <SheetDescription className="sr-only">
                  {t("landing.nav.sheetDesc")}
                </SheetDescription>
              </SheetHeader>
              <nav aria-label={t("landing.nav.mobileAria")} className="flex flex-col gap-1 px-4">
                {NAV_LINKS.map((link) => (
                  <a
                    key={link.href}
                    href={link.href}
                    onClick={() => setOpen(false)}
                    className="rounded-md px-3 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                  >
                    {t(link.labelKey)}
                  </a>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    onContact()
                  }}
                  className="rounded-md px-3 py-2.5 text-start text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                >
                  {t("landing.nav.contact")}
                </button>
              </nav>
              <SheetFooter className="border-t">
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => {
                    setOpen(false)
                    onLogin()
                  }}
                >
                  {t("common.signIn")}
                </Button>
                <Button
                  className="w-full"
                  onClick={() => {
                    setOpen(false)
                    onRegister()
                  }}
                >
                  {t("landing.nav.startFree")}
                </Button>
              </SheetFooter>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  )
}
