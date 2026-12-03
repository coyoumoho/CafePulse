"use client"

import { motion } from "framer-motion"
import { useI18n } from "@/lib/i18n"

const STATS = [
  { value: "45+", labelKey: "landing.stats.cafes" },
  { value: "18.5K", labelKey: "landing.stats.orders" },
  { value: "99.9%", labelKey: "landing.stats.uptime" },
  { value: "4.9/5", labelKey: "landing.stats.rating" },
] as const

export function StatsStrip() {
  const { t } = useI18n()

  return (
    <section
      aria-label={t("landing.stats.aria")}
      className="border-y border-border/80 bg-muted/50 py-8 sm:py-10"
    >
      <div className="mx-auto grid w-full max-w-6xl grid-cols-2 gap-x-6 gap-y-8 px-4 sm:px-6 md:grid-cols-4 lg:px-8">
        {STATS.map((stat, index) => (
          <motion.div
            key={stat.labelKey}
            initial={{ opacity: 0, y: 16 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-40px" }}
            transition={{ duration: 0.45, delay: index * 0.06, ease: "easeOut" }}
            className="text-center"
          >
            <p className="text-3xl font-bold tracking-tight text-foreground tabular-nums sm:text-4xl">
              {stat.value}
            </p>
            <p className="mt-1.5 text-sm font-medium text-foreground/80">
              {t(stat.labelKey)}
            </p>
          </motion.div>
        ))}
      </div>
    </section>
  )
}