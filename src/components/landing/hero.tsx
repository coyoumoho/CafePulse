"use client"

import { motion } from "framer-motion"
import { ArrowRight, ClipboardList, QrCode, ShieldCheck, Sparkles, TrendingUp, Wallet } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"
import { formatMoney } from "@/lib/format"
import { SUBSCRIPTION_MAD } from "@/lib/subscription"

const CHART_BARS = [45, 68, 52, 80, 58, 95, 72]

const RECENT_ORDER_KEYS = [
  { customer: "Maya R.", itemKey: "landing.hero.item1", amount: 38, statusKey: "status.order.completed", dotClass: "bg-emerald-500" },
  { customer: "Daniel K.", itemKey: "landing.hero.item2", amount: 55, statusKey: "status.order.preparing", dotClass: "bg-amber-500" },
  { customer: "Sofia L.", itemKey: "landing.hero.item3", amount: 75, statusKey: "status.order.pending", dotClass: "bg-orange-500" },
]

function MiniStat({
  label,
  value,
  trend,
}: {
  label: string
  value: string
  trend?: string
}) {
  return (
    <div className="rounded-lg border border-border/80 bg-background p-3">
      <p className="text-[10px] font-medium leading-none text-foreground/75 sm:text-[11px]">
        {label}
      </p>
      <p className="mt-2 text-sm font-bold tracking-tight text-foreground tabular-nums sm:text-base">
        {value}
      </p>
      <div className="mt-1.5 flex h-3.5 items-center gap-1">
        {trend ? (
          <>
            <TrendingUp
              className="size-3 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />
            <span className="text-[10px] font-semibold leading-none text-emerald-600 dark:text-emerald-400">
              {trend}
            </span>
          </>
        ) : null}
      </div>
    </div>
  )
}

export function LandingHero({
  onLogin,
  onRegister,
  onSubscribe,
}: {
  onLogin: () => void
  onRegister: () => void
  onSubscribe: () => void
}) {
  const { t, lang, locale } = useI18n()

  // Weekday initials localized to the active language.
  const chartDays = new Intl.DateTimeFormat(locale, { weekday: "narrow" })
  const CHART_DAY_LABELS = [2, 3, 4, 5, 6, 7, 1].map(
    (weekday) => chartDays.format(new Date(Date.UTC(2024, 0, weekday)))
  )

  return (
    <section aria-label={t("landing.hero.introAria")} className="relative overflow-hidden">
      {/* Subtle warm dot-grid texture (hero only) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(rgba(146,98,54,0.16)_1px,transparent_1px)] [background-size:24px_24px] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_30%,black_20%,transparent_75%)] dark:bg-[radial-gradient(rgba(251,191,36,0.08)_1px,transparent_1px)]"
      />

      <div className="relative mx-auto grid w-full max-w-7xl items-center gap-14 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-2 lg:gap-12 lg:py-24 xl:gap-16">
        {/* Copy */}
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: "easeOut" }}
          className="max-w-xl"
        >
          <Badge
            variant="outline"
            className="gap-1.5 border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-300"
          >
            <Sparkles aria-hidden="true" />
            {t("landing.hero.badge")}
          </Badge>
          <h1 className="mt-6 text-4xl font-bold leading-[1.08] tracking-tight text-foreground sm:text-5xl">
            {t("landing.hero.title1")}
            <span className="block bg-gradient-to-r from-orange-600 via-amber-500 to-orange-400 bg-clip-text text-transparent dark:from-orange-400 dark:via-amber-400 dark:to-amber-300">
              {t("landing.hero.title2")}
            </span>
          </h1>
          <p className="mt-6 text-base leading-relaxed text-foreground/80 sm:text-lg">
            {t("landing.hero.subtitle")}
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Button size="lg" className="font-semibold" onClick={onRegister}>
              {t("landing.hero.ctaStart")}
              <ArrowRight className="rtl:-scale-x-100" aria-hidden="true" />
            </Button>
            <Button size="lg" variant="outline" className="font-semibold" asChild>
              {/* Deterministic table-QR demo — the same URL a physical table-1 QR encodes. */}
              <a href="/?cafe=brewhouse-coffee-lab&table=1">
                <QrCode aria-hidden="true" />
                {t("landing.hero.ctaDemo")}
              </a>
            </Button>
            <Button size="lg" variant="ghost" className="font-semibold" onClick={onLogin}>
              {t("common.signIn")}
            </Button>
          </div>
          <p className="mt-4 text-sm font-medium text-foreground/75">
            {t("landing.hero.note")}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              {t("landing.hero.trialBadge")}
            </span>
            <button
              type="button"
              onClick={onSubscribe}
              className="flex items-center gap-1.5 rounded-md border border-amber-500/50 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-500/20 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-300"
            >
              <Wallet className="size-3.5" aria-hidden="true" />
              <span>{t("landing.pricing.ctaSubscribe")}</span>
              <span dir="ltr" className="font-bold">
                — {SUBSCRIPTION_MAD} MAD
              </span>
              <span className="text-foreground/75">
                ({t("landing.pricing.month")})
              </span>
            </button>
          </div>
        </motion.div>

        {/* Product mock */}
        <motion.div
          initial={{ opacity: 0, y: 32 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.15, ease: "easeOut" }}
          className="relative mx-auto w-full max-w-lg lg:max-w-none"
        >
          {/* Soft warm glow blobs */}
          <div
            aria-hidden="true"
            className="absolute -end-10 -top-14 size-80 rounded-full bg-gradient-to-br from-amber-500/25 to-orange-500/15 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="absolute -bottom-20 -start-12 size-80 rounded-full bg-gradient-to-tr from-orange-500/20 via-amber-400/15 to-transparent blur-3xl"
          />

          <div className="relative z-10 rotate-1 rounded-xl border border-border/80 bg-card shadow-xl transition-transform duration-500 ease-out hover:rotate-0">
            {/* Window top bar */}
            <div className="flex items-center gap-2 border-b border-border/80 px-4 py-3">
              <span aria-hidden="true" className="size-2.5 rounded-full bg-red-400/90" />
              <span aria-hidden="true" className="size-2.5 rounded-full bg-amber-400/90" />
              <span aria-hidden="true" className="size-2.5 rounded-full bg-emerald-400/90" />
              <span className="ms-2 truncate text-xs font-medium text-foreground/75 sm:text-[13px]">
                Brewhouse Coffee Lab — {t("landing.hero.live")}
              </span>
              <span aria-hidden="true" className="relative ms-auto flex size-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
              </span>
            </div>

            <div className="space-y-4 p-4 sm:space-y-5 sm:p-5">
              {/* Mini stat cards */}
              <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                <MiniStat label={t("landing.hero.statRevenue")} value={formatMoney(4280, "MAD", lang)} trend="+12%" />
                <MiniStat label={t("landing.hero.statOrders")} value="96" />
                <MiniStat label={t("landing.hero.statTicket")} value={formatMoney(44.5, "MAD", lang)} />
              </div>

              {/* 7-day revenue chart */}
              <div className="rounded-lg border border-border/80 bg-muted/40 p-4">
                <p className="text-xs font-semibold text-foreground">{t("landing.hero.chartTitle")}</p>
                <div
                  className="mt-4 flex h-28 items-end gap-2 sm:gap-2.5"
                  role="img"
                  aria-label={t("landing.hero.chartAria")}
                >
                  {CHART_BARS.map((height, index) => (
                    <div
                      key={`bar-${index}`}
                      className="flex-1 rounded-t-[4px] bg-gradient-to-t from-orange-600 via-orange-500 to-amber-400"
                      style={{ height: `${height}%` }}
                    />
                  ))}
                </div>
                <div className="mt-2 flex gap-2 sm:gap-2.5" aria-hidden="true">
                  {CHART_DAY_LABELS.map((day, index) => (
                    <span
                      key={`day-${index}`}
                      className="flex-1 text-center text-[10px] font-medium text-foreground/75"
                    >
                      {day}
                    </span>
                  ))}
                </div>
              </div>

              {/* Recent orders */}
              <div>
                <p className="px-1 text-xs font-semibold text-foreground/80">
                  {t("landing.hero.recent")}
                </p>
                <ul className="mt-2 space-y-1.5">
                  {RECENT_ORDER_KEYS.map((order) => (
                    <li
                      key={order.customer}
                      className="flex items-center justify-between gap-3 rounded-lg border border-border/80 bg-background px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-foreground">{order.customer}</p>
                        <p className="truncate text-[11px] text-foreground/75">
                          {t(order.itemKey)}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="text-xs font-bold text-foreground tabular-nums">
                          {formatMoney(order.amount, "MAD", lang)}
                        </span>
                        <span className={`size-1.5 rounded-full ${order.dotClass}`}>
                          <span className="sr-only">{t(order.statusKey)}</span>
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          {/* Floating new-order notification */}
          <motion.div
            animate={{ y: [0, -6, 0] }}
            transition={{ duration: 4.5, repeat: Infinity, ease: "easeInOut" }}
            className="absolute -bottom-6 start-3 z-20 sm:-start-6"
          >
            <div className="flex items-center gap-3 rounded-lg border border-border/80 bg-card px-3.5 py-3 shadow-lg">
              <span className="flex size-9 items-center justify-center rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-400">
                <ClipboardList className="size-4.5" aria-hidden="true" />
              </span>
              <div>
                <p className="text-xs font-semibold text-foreground">{t("landing.hero.newOrder", { number: 1042 })}</p>
                <p className="mt-0.5 text-xs font-medium tabular-nums text-foreground/75">
                  {formatMoney(65, "MAD", lang)}
                </p>
              </div>
            </div>
          </motion.div>
        </motion.div>
      </div>
    </section>
  )
}