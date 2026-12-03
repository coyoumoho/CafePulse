"use client";

import { motion } from "framer-motion";
import { ArrowRight, BadgeCheck, Check, HandCoins, ShieldCheck, Sparkles, Wallet } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { useI18n } from "@/lib/i18n";
import {
  APPLICATION_VALUE_MAD,
  SUBSCRIPTION_MAD,
} from "@/lib/subscription";

const FEATURE_KEYS = [
  "landing.pricing.f1",
  "landing.pricing.f2",
  "landing.pricing.f3",
  "landing.pricing.f4",
  "landing.pricing.f5",
  "landing.pricing.f6",
] as const;

const TRUST_KEYS = [
  { icon: ShieldCheck, key: "landing.pricing.trustNoCard" },
  { icon: BadgeCheck, key: "landing.pricing.trustCancel" },
  { icon: Sparkles, key: "landing.pricing.trustSupport" },
] as const;

export function PricingSection({
  onRegister,
  onSubscribe,
}: {
  onRegister: () => void;
  onSubscribe: () => void;
}) {
  const { t } = useI18n();

  return (
    <section id="pricing" aria-labelledby="pricing-heading" className="scroll-mt-20 py-16 sm:py-24">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
        {/* Section header — the 1,000 MAD value vs the 149 MAD offer. */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-80px" }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="mx-auto max-w-2xl text-center"
        >
          <Badge
            variant="outline"
            className="gap-1.5 border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-300"
          >
            <HandCoins aria-hidden="true" />
            {t("landing.pricing.offerLabel")}
          </Badge>
          <h2 id="pricing-heading" className="mt-4 text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            {t("landing.pricing.title")}
          </h2>
          <p className="mt-4 text-base leading-relaxed text-foreground/80 sm:text-lg">
            {t("landing.pricing.subtitle", {
              value: APPLICATION_VALUE_MAD.toLocaleString("en-US"),
              price: SUBSCRIPTION_MAD,
            })}
          </p>
        </motion.div>

        {/* Pricing card */}
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-80px" }}
          transition={{ duration: 0.55, delay: 0.1, ease: "easeOut" }}
          className="relative mx-auto mt-10 max-w-xl"
        >
          {/* Soft glow */}
          <div
            aria-hidden="true"
            className="absolute -inset-3 rounded-3xl bg-gradient-to-br from-amber-500/15 via-orange-500/10 to-transparent blur-2xl"
          />

          <div className="relative overflow-hidden rounded-2xl border-2 border-amber-500/60 bg-card shadow-xl">
            {/* Value → offer strip */}
            <div className="flex flex-wrap items-center justify-center gap-2.5 border-b border-border/80 bg-gradient-to-r from-amber-500/15 via-orange-500/10 to-amber-500/15 px-6 py-4">
              <span className="text-sm font-medium text-foreground/80">
                {t("landing.pricing.valueLabel")}
              </span>
              <span className="text-lg font-semibold tabular-nums text-foreground/60 line-through" dir="ltr">
                {APPLICATION_VALUE_MAD.toLocaleString("en-US")} MAD
              </span>
              <span aria-hidden="true" className="font-bold text-amber-700 dark:text-amber-400">
                →
              </span>
              <span className="text-lg font-bold tabular-nums text-amber-800 dark:text-amber-300" dir="ltr">
                {SUBSCRIPTION_MAD} MAD
              </span>
            </div>

            <div className="p-6 sm:p-8">
              <div className="text-center">
                <p className="text-sm font-semibold text-primary">{t("landing.pricing.offerLabel")}</p>

                {/* Price + Currency + Billing Period */}
                <div className="mt-3 flex flex-wrap items-baseline justify-center gap-2">
                  <span
                    className="text-5xl font-extrabold tracking-tight text-foreground tabular-nums sm:text-6xl"
                    dir="ltr"
                  >
                    {SUBSCRIPTION_MAD}
                  </span>
                  <span
                    className="rounded-md bg-amber-500/15 px-2 py-0.5 text-lg font-bold tracking-wide text-amber-800 dark:text-amber-300"
                    dir="ltr"
                  >
                    MAD
                  </span>
                  <span className="text-base font-semibold text-foreground/80">
                    {t("landing.pricing.month")}
                  </span>
                </div>

                <p className="mt-3 text-sm font-medium text-foreground/75">{t("landing.pricing.note")}</p>
              </div>

              <Separator className="my-6" />

              <p className="text-center text-sm font-semibold text-foreground">{t("landing.pricing.includes")}</p>
              <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                {FEATURE_KEYS.map((key) => (
                  <li key={key} className="flex items-start gap-2.5">
                    <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                      <Check className="size-3.5" aria-hidden="true" />
                    </span>
                    <span className="text-sm font-medium leading-snug text-foreground/85">{t(key)}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Button size="lg" className="flex-1 gap-2 font-semibold" onClick={onRegister}>
                  {t("landing.pricing.ctaTrial")}
                  <ArrowRight className="rtl:-scale-x-100" aria-hidden="true" />
                </Button>
                <Button
                  size="lg"
                  variant="outline"
                  className="flex-1 gap-2 border-amber-500/60 bg-amber-500/10 font-semibold text-foreground hover:bg-amber-500/20"
                  onClick={onSubscribe}
                >
                  <Wallet aria-hidden="true" />
                  {t("landing.pricing.ctaSubscribe")}
                </Button>
              </div>

              {/* Trust indicators */}
              <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
                {TRUST_KEYS.map(({ icon: Icon, key }) => (
                  <span key={key} className="flex items-center gap-1.5 text-xs font-medium text-foreground/80">
                    <Icon className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    {t(key)}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}