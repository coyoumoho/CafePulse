"use client";

// #54 — Manual activation gateway screen.
//
// Every newly registered workspace lands in PENDING_VERIFICATION and its
// members see this professional gate instead of the dashboard: workspace
// access stays restricted until the platform Super Admin explicitly clears
// the workspace via the Admin Portal's one-click "Activate Workspace".
//
// The screen:
//   • explains the verification flow and that the full 14-day free trial
//     starts the moment the workspace is activated;
//   • routes the member straight to the platform team for payment
//     verification or onboarding assistance — the support email
//     (touilebabdelmounim74@gmail.com) AND the direct phone
//     (+212621862014), one tap each (mailto / tel);
//   • re-checks the activation status automatically every 20s (and on
//     demand) — the moment the Super Admin activates the workspace, the
//     gate flips to the live dashboard without a re-login.

import { useCallback, useEffect, useState } from "react";
import {
  BadgeCheck,
  CircleCheck,
  Copy,
  Hourglass,
  Loader2,
  LogOut,
  Mail,
  Phone,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CafePulseLogo } from "@/components/shared/logo";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";
import { ADMIN_SMS_PHONE } from "@/lib/admin-phone";
import { SUPPORT_EMAIL } from "@/lib/subscription";
import type { AuthResponse } from "@/lib/types";

const RECHECK_INTERVAL_MS = 20_000;

export function PendingVerificationScreen({ tenantName }: { tenantName?: string }) {
  const { t } = useI18n();
  const logout = useAuthStore((s) => s.logout);
  const [checking, setChecking] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<number>(Date.now());

  // Silent activation re-check: pulls the fresh session (user + tenant) —
  // the moment the Super Admin activates the workspace, the auth store
  // updates and the app shell swaps this gate for the live dashboard.
  const checkStatus = useCallback(async () => {
    if (checking) return;
    setChecking(true);
    try {
      const res = await fetch("/api/auth/refresh", { method: "POST", credentials: "same-origin" });
      if (res.ok) {
        const data = (await res.json()) as AuthResponse;
        if (data.tenant && data.tenant.status !== "PENDING_VERIFICATION") {
          useAuthStore.setState({ user: data.user, tenant: data.tenant, status: "ready" });
          toast.success(t("pending.activatedToast", { name: data.tenant.name }));
          return; // the shell re-renders — no UI left to update here
        }
      }
    } catch {
      // transient network failure — the next automatic re-check follows
    } finally {
      setChecking(false);
      setLastCheckedAt(Date.now());
    }
  }, [checking, t]);

  useEffect(() => {
    const interval = window.setInterval(() => void checkStatus(), RECHECK_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [checkStatus]);

  return (
    <div className="flex min-h-screen flex-col bg-muted/40">
      <header className="w-full border-b bg-background">
        <div className="mx-auto flex h-16 w-full max-w-3xl items-center justify-between px-4">
          <CafePulseLogo size="sm" />
          <Button
            variant="ghost"
            size="sm"
            className="gap-2 text-muted-foreground"
            onClick={async () => {
              await logout();
              window.location.hash = "#/";
            }}
          >
            <LogOut className="h-4 w-4" aria-hidden="true" /> {t("common.signOut")}
          </Button>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-2xl space-y-5">
          {/* Verification status card */}
          <div className="rounded-2xl border border-amber-500/30 bg-card p-6 text-center shadow-lg sm:p-8">
            <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <Hourglass className="h-8 w-8" aria-hidden="true" />
            </span>
            <h1 className="mt-4 text-2xl font-bold tracking-tight">{t("pending.title")}</h1>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
              {tenantName ? t("pending.body", { name: tenantName }) : t("pending.bodyNoName")}
            </p>

            {/* Verification steps */}
            <ol className="mx-auto mt-6 grid max-w-lg gap-2.5 text-start">
              <li className="flex items-center gap-3 rounded-lg border border-border/70 bg-background px-3.5 py-2.5">
                <CircleCheck className="h-4.5 w-4.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span className="text-sm">{t("pending.step1")}</span>
              </li>
              <li className="flex items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3.5 py-2.5">
                <Loader2 className="h-4.5 w-4.5 shrink-0 animate-spin text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <span className="text-sm font-medium">{t("pending.step2")}</span>
              </li>
              <li className="flex items-center gap-3 rounded-lg border border-border/70 bg-background px-3.5 py-2.5">
                <BadgeCheck className="h-4.5 w-4.5 shrink-0 text-muted-foreground/70" aria-hidden="true" />
                <span className="text-sm text-muted-foreground">{t("pending.step3")}</span>
              </li>
            </ol>

            <p className="mx-auto mt-5 max-w-md rounded-lg bg-primary/5 px-3.5 py-2.5 text-xs leading-relaxed text-primary">
              {t("pending.trialNote")}
            </p>

            {/* Status re-check */}
            <div className="mt-5 flex flex-col items-center gap-2">
              <Button variant="outline" size="sm" className="gap-2" onClick={() => void checkStatus()} disabled={checking}>
                {checking ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                )}
                {checking ? t("pending.checking") : t("pending.checkStatus")}
              </Button>
              <p className="text-xs text-muted-foreground">{t("pending.autoRefresh")}</p>
            </div>
          </div>

          {/* Direct contact card — payment verification / onboarding assistance */}
          <div className="rounded-2xl border bg-card p-6 shadow-sm">
            <h2 className="text-center text-sm font-semibold">{t("pending.contactTitle")}</h2>
            <p className="mt-1 text-center text-xs leading-relaxed text-muted-foreground">
              {t("pending.contactBody")}
            </p>
            <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
              <Button asChild className="gap-2">
                <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Workspace activation — CafePulse")}`}>
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  {t("pending.emailButton")}
                </a>
              </Button>
              <Button asChild variant="outline" className="gap-2">
                <a href={`tel:${ADMIN_SMS_PHONE}`}>
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  {t("pending.callButton")}
                </a>
              </Button>
            </div>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(SUPPORT_EMAIL).then(
                    () => toast.success(t("pending.copied")),
                    () => toast.error(t("tenants.copyFailedToast"))
                  );
                }}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-border/70 px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span dir="ltr">{SUPPORT_EMAIL}</span>
                <span className="sr-only">{t("common.copy")}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(ADMIN_SMS_PHONE).then(
                    () => toast.success(t("pending.copied")),
                    () => toast.error(t("tenants.copyFailedToast"))
                  );
                }}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-border/70 px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span dir="ltr">{ADMIN_SMS_PHONE}</span>
                <span className="sr-only">{t("common.copy")}</span>
              </button>
            </div>
            <p className="mt-4 text-center text-xs leading-relaxed text-muted-foreground">
              {t("pending.paidNote")}
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
