"use client";

import { motion } from "framer-motion";
import { CalendarClock, Mail, Quote, Star } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { SUPPORT_EMAIL } from "@/lib/subscription";

const TESTIMONIAL_KEYS = [
  "landing.testimonials.t1",
  "landing.testimonials.t2",
  "landing.testimonials.t3",
  "landing.testimonials.t4",
] as const;

// One voice per vertical — café, full-service restaurant, fast food, snack bar.
const TESTIMONIAL_META = [
  { name: "Yasmine El Fassi", roleKey: "landing.testimonials.r1", initials: "YF" },
  { name: "Karim Benali", roleKey: "landing.testimonials.r2", initials: "KB" },
  { name: "Sanaa Idrissi", roleKey: "landing.testimonials.r3", initials: "SI" },
  { name: "Omar Tazi", roleKey: "landing.testimonials.r4", initials: "OT" },
] as const;

function Stars() {
  return (
    <div className="flex items-center gap-0.5" aria-label="5/5">
      {Array.from({ length: 5 }).map((_, i) => (
        <Star key={`star-${i}`} className="size-4 fill-amber-400 text-amber-400" aria-hidden="true" />
      ))}
    </div>
  );
}

export function TestimonialsSection({ onContact }: { onContact: () => void }) {
  const { t } = useI18n();

  return (
    <section id="testimonials" aria-labelledby="testimonials-heading" className="scroll-mt-20 border-t bg-muted/30 py-16 sm:py-24">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
        {/* Section header */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-80px" }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="mx-auto max-w-2xl text-center"
        >
          <h2 id="testimonials-heading" className="text-3xl font-bold tracking-tight sm:text-4xl">
            {t("landing.testimonials.title")}
          </h2>
          <p className="mt-4 text-base leading-relaxed text-muted-foreground sm:text-lg">
            {t("landing.testimonials.subtitle")}
          </p>
        </motion.div>

        {/* Testimonial cards — one social-proof voice per food-service vertical. */}
        <div className="mt-10 grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          {TESTIMONIAL_KEYS.map((key, index) => {
            const meta = TESTIMONIAL_META[index];
            return (
              <motion.figure
                key={key}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-60px" }}
                transition={{ duration: 0.5, delay: index * 0.08, ease: "easeOut" }}
                className="relative flex flex-col rounded-2xl border bg-card p-6 shadow-sm"
              >
                <Quote
                  aria-hidden="true"
                  className="absolute -top-3 end-5 size-8 rotate-180 text-amber-500/25"
                />
                <Stars />
                <blockquote className="mt-4 flex-1 text-sm leading-relaxed text-muted-foreground">
                  {t(key)}
                </blockquote>
                <figcaption className="mt-5 flex items-center gap-3 border-t pt-4">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-orange-500/20 to-amber-500/20 text-sm font-bold text-orange-700 dark:text-amber-400">
                    {meta.initials}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{meta.name}</p>
                    <p className="truncate text-xs text-muted-foreground">{t(meta.roleKey)}</p>
                  </div>
                </figcaption>
              </motion.figure>
            );
          })}
        </div>

        {/* Risk-free trial + direct contact band — conversion closers. */}
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-60px" }}
          transition={{ duration: 0.55, ease: "easeOut" }}
          className="mt-12 grid gap-5 md:grid-cols-2"
        >
          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-6">
            <div className="flex items-start gap-4">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <CalendarClock className="size-5.5" aria-hidden="true" />
              </span>
              <div>
                <h3 className="text-base font-semibold">{t("landing.trialNote.title")}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                  {t("landing.trialNote.body")}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-6">
            <div className="flex items-start gap-4">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <Mail className="size-5.5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h3 className="text-base font-semibold">{t("landing.contactCta.title")}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                  {t("landing.contactCta.body")}
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" onClick={onContact}>
                    {t("landing.contactCta.button")}
                  </Button>
                  <a
                    href={`mailto:${SUPPORT_EMAIL}`}
                    className="truncate text-xs font-medium text-primary hover:underline"
                    dir="ltr"
                  >
                    {SUPPORT_EMAIL}
                  </a>
                </div>
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
