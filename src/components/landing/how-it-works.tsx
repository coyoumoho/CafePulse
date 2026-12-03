"use client"

// #55 — Comprehensive "How It Works" walkthrough.
//
// Two seamless lanes covering the end-to-end operational journey the platform
// really runs (every step maps to a shipped feature):
//
//   GUEST JOURNEY          01 table QR ordering → 02 live kitchen → 03 loyalty
//   YOUR OPERATIONS        04 waiters on the floor → 05 tips + oversight → 06 close the day
//
// The continuous numbering (01–06) reads as ONE journey across both lanes:
// the guest-side flow feeds directly into the staff-side flow.

import { motion } from "framer-motion"
import {
  BarChart3,
  ChefHat,
  Coins,
  ConciergeBell,
  Gift,
  QrCode,
  type LucideIcon,
} from "lucide-react"

import { useI18n } from "@/lib/i18n"

interface Step {
  number: string
  icon: LucideIcon
  titleKey: string
  descriptionKey: string
}

const GUEST_STEPS: Step[] = [
  { number: "01", icon: QrCode, titleKey: "landing.how.step1.title", descriptionKey: "landing.how.step1.desc" },
  { number: "02", icon: ChefHat, titleKey: "landing.how.step2.title", descriptionKey: "landing.how.step2.desc" },
  { number: "03", icon: Gift, titleKey: "landing.how.step3.title", descriptionKey: "landing.how.step3.desc" },
]

const OPS_STEPS: Step[] = [
  { number: "04", icon: ConciergeBell, titleKey: "landing.how.step4.title", descriptionKey: "landing.how.step4.desc" },
  { number: "05", icon: Coins, titleKey: "landing.how.step5.title", descriptionKey: "landing.how.step5.desc" },
  { number: "06", icon: BarChart3, titleKey: "landing.how.step6.title", descriptionKey: "landing.how.step6.desc" },
]

function Lane({
  laneIcon: LaneIcon,
  laneKey,
  laneDescKey,
  steps,
  delayBase = 0,
}: {
  laneIcon: LucideIcon
  laneKey: string
  laneDescKey: string
  steps: Step[]
  delayBase?: number
}) {
  const { t } = useI18n()

  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ duration: 0.55, delay: delayBase, ease: "easeOut" }}
      className="relative flex flex-col rounded-2xl border border-border/80 bg-card/80 p-6 shadow-sm sm:p-8"
    >
      {/* Lane header */}
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/25 bg-gradient-to-br from-orange-500/15 to-amber-500/15 text-orange-700 dark:text-amber-400">
          <LaneIcon className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h3 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">{t(laneKey)}</h3>
          <p className="truncate text-xs font-medium text-foreground/75 sm:text-sm">{t(laneDescKey)}</p>
        </div>
      </div>

      {/* Steps — vertical connector line behind the numbers */}
      <div className="relative mt-7 flex-1">
        <div
          aria-hidden="true"
          className="absolute bottom-3 start-[23px] top-3 w-px bg-gradient-to-b from-amber-500/50 via-amber-500/25 to-transparent"
        />
        <ol className="space-y-7">
          {steps.map((step) => {
            const Icon = step.icon
            return (
              <li key={step.number} className="relative flex gap-4">
                <span className="relative z-10 flex size-12 shrink-0 items-center justify-center rounded-2xl border border-border/80 bg-background text-lg font-bold tabular-nums">
                  <span className="bg-gradient-to-br from-orange-600 via-amber-500 to-amber-400 bg-clip-text text-transparent dark:from-orange-400 dark:via-amber-400 dark:to-amber-300">
                    {step.number}
                  </span>
                </span>
                <div className="min-w-0 pt-0.5">
                  <h4 className="flex flex-wrap items-center gap-2 text-sm font-semibold tracking-tight text-foreground sm:text-base">
                    {t(step.titleKey)}
                    <Icon
                      className="size-4 shrink-0 text-amber-700 dark:text-amber-400"
                      aria-hidden="true"
                    />
                  </h4>
                  <p className="mt-1.5 text-sm font-medium leading-relaxed text-foreground/80">
                    {t(step.descriptionKey)}
                  </p>
                </div>
              </li>
            )
          })}
        </ol>
      </div>
    </motion.div>
  )
}

export function HowItWorks() {
  const { t } = useI18n()

  return (
    <section
      id="how-it-works"
      aria-labelledby="how-it-works-heading"
      className="scroll-mt-20 py-16 sm:py-24"
    >
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-orange-700 dark:text-orange-400">
            {t("landing.how.eyebrow")}
          </p>
          <h2
            id="how-it-works-heading"
            className="mt-3 text-3xl font-bold tracking-tight text-foreground sm:text-4xl"
          >
            {t("landing.how.heading")}
          </h2>
          <p className="mt-4 text-base font-medium leading-relaxed text-foreground/80 sm:text-lg">
            {t("landing.how.subheading")}
          </p>
        </div>

        <div className="mt-12 grid gap-6 lg:mt-16 lg:grid-cols-2 lg:gap-8">
          <Lane
            laneIcon={QrCode}
            laneKey="landing.how.guestLane"
            laneDescKey="landing.how.guestLaneDesc"
            steps={GUEST_STEPS}
          />
          <Lane
            laneIcon={ConciergeBell}
            laneKey="landing.how.opsLane"
            laneDescKey="landing.how.opsLaneDesc"
            steps={OPS_STEPS}
            delayBase={0.12}
          />
        </div>
      </div>
    </section>
  )
}