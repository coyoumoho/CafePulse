"use client";

// Subscription & 14-day trial surface for the café dashboard:
//
//   • TRIAL (OWNER + MANAGER)  → a compact live countdown banner pinned at
//     the top of every dashboard view, with a one-tap "Activate" CTA that
//     opens the Cash Plus payment modal.
//   • TRIAL_EXPIRED (OWNER + MANAGER) → a professional upgrade gate that
//     replaces the dashboard content (the sidebar stays — logout and the
//     kitchen display keep working so the floor never bricks), explaining
//     how to continue via Cash Plus.
//   • SUBSCRIBED / ACTIVE → silent (an active subscription chip shows in
//     Settings → Subscription).
//
// The countdown ticks every second (days, hours, minutes, seconds) straight
// from the workspace's explicit trialEndsAt.

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { CalendarClock, Hourglass, Lock, Mail, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CashPlusModal } from "@/components/shared/cash-plus-modal";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";
import { formatDate } from "@/lib/format";
import {
  SUBSCRIPTION_MAD,
  SUPPORT_EMAIL,
  type SubscriptionPaymentDTO,
} from "@/lib/subscription";
import type { SubscriptionState } from "@/lib/subscription";

interface SubscriptionPayload {
  state: SubscriptionState["state"];
  trialEndsAt: string | null;
  subscriptionUntil: string | null;
  plan: string;
  pricing: { applicationValueMad: number; subscriptionMad: number; subscriptionDays: number };
  payments: SubscriptionPaymentDTO[];
}

/** Days / hours / minutes / seconds remaining until a target instant. */
function useCountdown(target: string | null): { d: number; h: number; m: number; s: number } | null {
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!target) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [target]);

  if (!target) return null;
  const ms = Math.max(0, new Date(target).getTime() - now);
  return {
    d: Math.floor(ms / 86_400_000),
    h: Math.floor((ms % 86_400_000) / 3_600_000),
    m: Math.floor((ms % 3_600_000) / 60_000),
    s: Math.floor((ms % 60_000) / 1000),
  };
}

/** Padded 2-digit tabular numeral. */
function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function SubscriptionGate({
  children,
  onContact,
}: {
  children: ReactNode;
  onContact: () => void;
}) {
  const { user } = useAuthStore();
  const { t, lang } = useI18n();
  const [payload, setPayload] = useState<SubscriptionPayload | null>(null);
  const [payOpen, setPayOpen] = useState(false);

  // Only OWNER + MANAGER see the trial banner / expired gate — the floor
  // team (STAFF) keeps a clean operational screen.
  const gated = user?.role === "OWNER" || user?.role === "MANAGER";

  // The countdown hook runs unconditionally (stable hook count across the
  // gate states) and only ticks while a trial window is live.
  const remaining = useCountdown(
    payload?.state === "TRIAL" ? payload.trialEndsAt : null
  );

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/tenant/subscription");
      if (!res.ok) return;
      const data = (await res.json()) as SubscriptionPayload;
      setPayload(data);
    } catch {
      // network hiccup — keep whatever we had
    }
  }, []);

  useEffect(() => {
    if (!gated) return;
    let cancelled = false;
    void (async () => {
      const res = await fetch("/api/tenant/subscription");
      if (!res.ok || cancelled) return;
      const data = (await res.json()) as SubscriptionPayload;
      if (!cancelled) setPayload(data);
    })();
    return () => {
      cancelled = true;
    };
  }, [gated]);

  if (!gated || !payload) return <>{children}</>;

  if (payload.state === "TRIAL_EXPIRED") {
    // Professional upgrade gate — the workspace continues behind it, the
    // sidebar (logout, kitchen) stays reachable.
    return (
      <>
        <div className="flex min-h-[60vh] flex-col items-center justify-center py-10 text-center">
          <span className="flex size-16 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
            <Lock className="size-8" aria-hidden="true" />
          </span>
          <h2 className="mt-5 text-2xl font-bold tracking-tight sm:text-3xl">
            {t("trial.gate.title")}
          </h2>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            {t("trial.gate.body", { price: SUBSCRIPTION_MAD })}
          </p>
          <div className="mt-7 flex flex-col gap-2.5 sm:flex-row">
            <Button size="lg" className="gap-2" onClick={() => setPayOpen(true)}>
              <ShieldCheck className="size-4.5" aria-hidden="true" />
              {t("trial.gate.cta")}
            </Button>
            <Button size="lg" variant="outline" className="gap-2" onClick={onContact}>
              <Mail className="size-4.5" aria-hidden="true" />
              {t("trial.gate.contact")}
            </Button>
          </div>
          <p className="mt-6 max-w-md text-xs leading-relaxed text-muted-foreground/80">
            {t("trial.gate.staffNote")}
          </p>
          {pendingCount(payload) > 0 ? (
            <p className="mt-4 rounded-lg bg-amber-500/10 px-3.5 py-2 text-xs font-semibold text-amber-700 dark:text-amber-400">
              {t("sub.status.pending")} — {t("cplus.submitted")}
            </p>
          ) : null}
        </div>
        <CashPlusModal open={payOpen} onOpenChange={setPayOpen} mode="owner" onSubmitted={refresh} />
      </>
    );
  }

  if (payload.state === "TRIAL") {
    // Live countdown banner — pinned above every dashboard view.
    return (
      <>
        <div className="mb-5 flex flex-col gap-3 rounded-xl border border-amber-500/40 bg-gradient-to-r from-amber-500/10 via-orange-500/10 to-amber-500/5 px-4 py-3 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
              <Hourglass className="size-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t("trial.banner.title")}
              </p>
              <p className="mt-0.5 text-sm font-semibold text-amber-700 dark:text-amber-400">
                {t("trial.banner.ends")}
                {remaining ? (
                  <span className="ms-1.5 inline-flex items-baseline gap-1 tabular-nums" dir="ltr">
                    <span className="text-base font-bold">{remaining.d}</span>
                    <span className="text-[11px] font-medium">{t("trial.banner.days")}</span>
                    <span className="text-base font-bold">{pad(remaining.h)}</span>
                    <span className="text-[11px] font-medium">{t("trial.banner.hours")}</span>
                    <span className="text-base font-bold">{pad(remaining.m)}</span>
                    <span className="text-[11px] font-medium">{t("trial.banner.minutes")}</span>
                    <span className="text-base font-bold">{pad(remaining.s)}</span>
                    <span className="text-[11px] font-medium">{t("trial.banner.seconds")}</span>
                  </span>
                ) : null}
              </p>
            </div>
          </div>
          <Button size="sm" className="gap-2" onClick={() => setPayOpen(true)}>
            <ShieldCheck className="size-4" aria-hidden="true" />
            {t("trial.banner.upgrade")}
          </Button>
        </div>
        {children}
        <CashPlusModal open={payOpen} onOpenChange={setPayOpen} mode="owner" onSubmitted={refresh} />
      </>
    );
  }

  if (payload.state === "SUBSCRIBED" && payload.subscriptionUntil) {
    // Subscribed — a slim confirmation chip above the content.
    return (
      <>
        <div className="mb-5 flex items-center gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
          {t("trial.banner.subscribed", {
            date: formatDate(payload.subscriptionUntil, lang),
          })}
        </div>
        {children}
      </>
    );
  }

  // ACTIVE (grandfathered demo workspace) — silent.
  return <>{children}</>;
}

function pendingCount(payload: SubscriptionPayload): number {
  return payload.payments.filter((p) => p.status === "PENDING").length;
}
