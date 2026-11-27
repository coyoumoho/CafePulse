"use client";

import { AlertTriangle, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";

export function SuspendedScreen({ tenantName }: { tenantName?: string }) {
  const { logout } = useAuthStore();
  const { t } = useI18n();
  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/40 px-4">
      <div className="w-full max-w-md rounded-2xl border border-red-500/30 bg-card p-8 text-center shadow-lg">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-red-500/10 text-red-600 dark:text-red-400">
          <AlertTriangle className="h-7 w-7" aria-hidden="true" />
        </span>
        <h1 className="mt-4 text-xl font-bold">{t("suspended.title")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {tenantName
            ? t("suspended.body", { name: tenantName })
            : t("suspended.bodyNoName")}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">{t("suspended.contact")}</p>
        <Button
          variant="outline"
          className="mt-6 gap-2"
          onClick={async () => {
            await logout();
            window.location.hash = "#/";
          }}
        >
          <LogOut className="h-4 w-4" /> {t("common.signOut")}
        </Button>
      </div>
    </div>
  );
}
