"use client"

import Link from "next/link"
import { ArrowRight, ShieldCheck } from "lucide-react"

import { CafePulseLogo } from "./navbar"
import { useI18n } from "@/lib/i18n"

const PRODUCT_LINKS = [
  { labelKey: "landing.nav.features", href: "#features" },
  { labelKey: "landing.nav.how", href: "#how-it-works" },
  { labelKey: "landing.nav.pricing", href: "#pricing" },
] as const

const COMPANY_LINKS = [
  { labelKey: "landing.footer.about" },
  { labelKey: "landing.footer.blog" },
  { labelKey: "landing.footer.careers" },
] as const

export function LandingFooter({ onContact }: { onContact: () => void }) {
  const { t } = useI18n()

  return (
    <footer className="mt-auto border-t bg-muted/30 py-12 sm:py-14">
      <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-[1.6fr_0.9fr_0.9fr_1.6fr]">
          {/* Brand */}
          <div>
            <CafePulseLogo />
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-muted-foreground">
              {t("landing.footer.tagline")}
            </p>
            <p className="mt-6 text-xs text-muted-foreground/80">
              {t("landing.footer.copyright")}
            </p>
          </div>

          {/* Product */}
          <nav aria-label={t("landing.footer.product")}>
            <h3 className="text-sm font-semibold">{t("landing.footer.product")}</h3>
            <ul className="mt-4 space-y-2.5">
              {PRODUCT_LINKS.map((link) => (
                <li key={link.href}>
                  <a
                    href={link.href}
                    className="text-sm text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {t(link.labelKey)}
                  </a>
                </li>
              ))}
              <li>
                <a
                  href="#pricing"
                  className="text-sm text-muted-foreground transition-colors hover:text-foreground"
                >
                  {t("landing.footer.pricing")}
                </a>
              </li>
            </ul>
          </nav>

          {/* Company */}
          <nav aria-label={t("landing.footer.company")}>
            <h3 className="text-sm font-semibold">{t("landing.footer.company")}</h3>
            <ul className="mt-4 space-y-2.5">
              {COMPANY_LINKS.map((link) => (
                <li key={link.labelKey}>
                  <span className="cursor-default text-sm text-muted-foreground/60">
                    {t(link.labelKey)}
                  </span>
                </li>
              ))}
              <li>
                <button
                  type="button"
                  onClick={onContact}
                  className="text-sm font-medium text-foreground transition-colors hover:text-primary"
                >
                  {t("landing.footer.contact")}
                </button>
              </li>
            </ul>
          </nav>

          {/* Admin portal shortcut — the only next/link usage */}
          <div>
            <Link
              href="/super-admin"
              className="group block rounded-xl border border-amber-500/50 bg-amber-500/5 p-4 shadow-sm transition-all hover:border-amber-500/70 hover:bg-amber-500/10 hover:shadow-[0_0_32px_-8px_rgba(245,158,11,0.5)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60 dark:border-amber-400/40 dark:bg-amber-400/5 dark:hover:border-amber-400/60 dark:hover:bg-amber-400/10 dark:hover:shadow-[0_0_32px_-8px_rgba(251,191,36,0.4)]"
            >
              <span className="flex items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:bg-amber-400/15 dark:text-amber-400">
                  <ShieldCheck className="size-5" aria-hidden="true" />
                </span>
                <span>
                  <span className="flex items-center gap-1.5 text-sm font-semibold">
                    {t("common.adminPortal")}
                    <ArrowRight
                      className="size-4 text-amber-600 transition-transform duration-200 group-hover:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5 dark:text-amber-400"
                      aria-hidden="true"
                    />
                  </span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {t("landing.footer.adminDesc")}
                  </span>
                </span>
              </span>
            </Link>
          </div>
        </div>
      </div>
    </footer>
  )
}
