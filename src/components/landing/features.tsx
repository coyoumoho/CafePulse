"use client"

import { motion } from "framer-motion"
import {
  ChefHat,
  Languages,
  MoonStar,
  QrCode,
  ReceiptText,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react"

import { Card } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { useI18n } from "@/lib/i18n"

/* Warm hue rotation: amber → orange → rose → clay */
const TINTS = [
  "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-400",
  "border-orange-500/25 bg-orange-500/10 text-orange-700 dark:border-orange-400/20 dark:bg-orange-400/10 dark:text-orange-400",
  "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-400",
  "border-red-500/25 bg-red-500/10 text-red-700 dark:border-red-400/20 dark:bg-red-400/10 dark:text-red-400",
]

/* Phase 2 showcase: QR table ordering, live kitchen display, automatic thermal
   invoices, trilingual + auto RTL/LTR, dark mode, multi-tenant security. */
const FEATURES: { icon: LucideIcon; titleKey: string; descriptionKey: string }[] = [
  { icon: QrCode, titleKey: "landing.features.qr.title", descriptionKey: "landing.features.qr.desc" },
  { icon: ChefHat, titleKey: "landing.features.kds.title", descriptionKey: "landing.features.kds.desc" },
  { icon: ReceiptText, titleKey: "landing.features.invoices.title", descriptionKey: "landing.features.invoices.desc" },
  { icon: Languages, titleKey: "landing.features.i18n.title", descriptionKey: "landing.features.i18n.desc" },
  { icon: MoonStar, titleKey: "landing.features.dark.title", descriptionKey: "landing.features.dark.desc" },
  { icon: ShieldCheck, titleKey: "landing.features.security.title", descriptionKey: "landing.features.security.desc" },
]

export function Features() {
  const { t } = useI18n()

  return (
    <section
      id="features"
      aria-labelledby="features-heading"
      className="scroll-mt-20 py-16 sm:py-24"
    >
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-orange-700 dark:text-orange-400">
            {t("landing.features.eyebrow")}
          </p>
          <h2
            id="features-heading"
            className="mt-3 text-3xl font-bold tracking-tight text-foreground sm:text-4xl"
          >
            {t("landing.features.heading")}
          </h2>
          <p className="mt-4 text-base leading-relaxed text-foreground/80 sm:text-lg">
            {t("landing.features.subheading")}
          </p>
        </div>

        <div className="mt-12 grid gap-6 sm:mt-16 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((feature, index) => {
            const Icon = feature.icon
            return (
              <motion.div
                key={feature.titleKey}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-60px" }}
                transition={{ duration: 0.5, delay: (index % 3) * 0.08, ease: "easeOut" }}
                className="h-full"
              >
                <Card className="h-full gap-4 border-border/80 p-6 transition-all duration-300 hover:-translate-y-1 hover:border-orange-500/40 hover:shadow-md">
                  <div
                    className={cn(
                      "flex size-10 items-center justify-center rounded-lg border",
                      TINTS[index % TINTS.length]
                    )}
                  >
                    <Icon className="size-5" aria-hidden="true" />
                  </div>
                  <h3 className="text-base font-semibold tracking-tight text-foreground">
                    {t(feature.titleKey)}
                  </h3>
                  <p className="text-sm font-medium leading-relaxed text-foreground/80">
                    {t(feature.descriptionKey)}
                  </p>
                </Card>
              </motion.div>
            )
          })}
        </div>
      </div>
    </section>
  )
}