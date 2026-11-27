"use client"

import { motion } from "framer-motion"
import { ArrowRight, Coffee } from "lucide-react"

import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"

export function CtaBand({ onRegister }: { onRegister: () => void }) {
  const { t } = useI18n()

  return (
    <section aria-labelledby="cta-heading" className="py-16 sm:py-24">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-80px" }}
          transition={{ duration: 0.6, ease: "easeOut" }}
          className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-amber-500 via-orange-500 to-orange-600 px-6 py-14 text-center shadow-xl sm:px-12 sm:py-16 dark:from-amber-600 dark:via-orange-600 dark:to-orange-700"
        >
          {/* Decorative wash + coffee watermark */}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,255,255,0.22),transparent_55%)]"
          />
          <Coffee
            aria-hidden="true"
            strokeWidth={1.25}
            className="absolute -bottom-10 -end-8 size-52 rotate-12 select-none text-white/10 sm:size-64"
          />
          <Coffee
            aria-hidden="true"
            strokeWidth={1.25}
            className="absolute -top-12 -start-10 size-40 -rotate-12 select-none text-white/10 sm:size-48"
          />

          <div className="relative mx-auto max-w-2xl">
            <h2
              id="cta-heading"
              className="text-3xl font-bold tracking-tight text-white sm:text-4xl"
            >
              {t("landing.cta.heading")}
            </h2>
            <p className="mt-4 text-base leading-relaxed text-white/80 sm:text-lg">
              {t("landing.cta.sub")}
            </p>
            <div className="mt-8 flex justify-center">
              <Button
                size="lg"
                onClick={onRegister}
                className="bg-white text-orange-700 shadow-lg hover:bg-white/90 hover:shadow-xl"
              >
                {t("landing.hero.ctaStart")}
                <ArrowRight className="rtl:-scale-x-100" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  )
}
