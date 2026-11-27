"use client"

import { motion } from "framer-motion"
import { useI18n } from "@/lib/i18n"

const STEPS = [
  { number: "01", titleKey: "landing.how.step1.title", descriptionKey: "landing.how.step1.desc" },
  { number: "02", titleKey: "landing.how.step2.title", descriptionKey: "landing.how.step2.desc" },
  { number: "03", titleKey: "landing.how.step3.title", descriptionKey: "landing.how.step3.desc" },
] as const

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
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-orange-600 dark:text-orange-400">
            {t("landing.how.eyebrow")}
          </p>
          <h2
            id="how-it-works-heading"
            className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl"
          >
            {t("landing.how.heading")}
          </h2>
        </div>

        <div className="relative mt-12 sm:mt-16">
          {/* Warm connector line behind the step numbers */}
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-6 hidden h-px bg-gradient-to-r from-transparent via-amber-500/40 to-transparent md:block"
          />
          <div className="grid gap-10 md:grid-cols-3 md:gap-8">
            {STEPS.map((step, index) => (
              <motion.div
                key={step.number}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-60px" }}
                transition={{ duration: 0.5, delay: index * 0.12, ease: "easeOut" }}
              >
                <p className="w-fit bg-background text-5xl font-bold leading-none tracking-tight">
                  <span className="bg-gradient-to-br from-orange-600 via-amber-500 to-amber-400 bg-clip-text text-transparent dark:from-orange-400 dark:via-amber-400 dark:to-amber-300">
                    {step.number}
                  </span>
                </p>
                <div
                  aria-hidden="true"
                  className="mt-5 h-1 w-10 rounded-full bg-gradient-to-r from-orange-500 to-amber-400"
                />
                <h3 className="mt-5 text-lg font-semibold tracking-tight">
                  {t(step.titleKey)}
                </h3>
                <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground sm:text-base">
                  {t(step.descriptionKey)}
                </p>
              </motion.div>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
