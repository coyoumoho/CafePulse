"use client";

import Link from "next/link";
import { ArrowRight, LogOut, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";

/**
 * Shown on "/" when the signed-in user is the platform Super Admin —
 * a springboard into the hidden Admin Portal.
 */
export function SuperAdminHome() {
  const { user, logout } = useAuthStore();
  const { t } = useI18n();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-muted/40 px-4">
      <main className="w-full max-w-md rounded-2xl border bg-card p-8 text-center shadow-lg">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary">
          <ShieldCheck className="h-7 w-7" aria-hidden="true" />
        </span>
        <h1 className="mt-4 text-xl font-bold">{t("sa.title")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("sa.body", { email: user?.email ?? "" })}
        </p>
        <div className="mt-6 flex flex-col gap-2">
          <Button asChild size="lg" className="gap-2">
            <Link href="/super-admin">
              {t("sa.openPortal")} <ArrowRight className="h-4 w-4 rtl:-scale-x-100" />
            </Link>
          </Button>
          <Button
            variant="ghost"
            className="gap-2 text-muted-foreground"
            onClick={async () => {
              await logout();
              window.location.hash = "#/";
            }}
          >
            <LogOut className="h-4 w-4" /> {t("common.signOut")}
          </Button>
        </div>
      </main>
    </div>
  );
}
