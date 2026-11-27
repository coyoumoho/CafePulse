"use client";

import { ArrowUpRight, Ban, CheckCircle2, RefreshCw, ScrollText, ShieldCheck, Sparkles } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { RefreshButton } from "@/components/shared/refresh-button";
import { useApiData } from "@/lib/use-api-data";
import { useI18n } from "@/lib/i18n";
import { AUDIT_ACTION_KEYS } from "@/lib/i18n/translations";
import { formatRelative } from "@/lib/format";
import type { AuditEntry } from "@/lib/types";

function actionMeta(action: string): { icon: typeof Sparkles; className: string } {
  if (action.includes("SUSPEND")) return { icon: Ban, className: "bg-red-500/10 text-red-600 dark:text-red-400" };
  if (action.includes("ACTIVATE")) return { icon: CheckCircle2, className: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" };
  if (action.includes("PLAN")) return { icon: RefreshCw, className: "bg-amber-500/10 text-amber-600 dark:text-amber-400" };
  if (action.includes("CREATED")) return { icon: Sparkles, className: "bg-primary/10 text-primary" };
  return { icon: ShieldCheck, className: "bg-muted text-muted-foreground" };
}

export function AuditLogView() {
  const { t, lang } = useI18n();
  const { data, error, loading, refreshing, refresh } = useApiData<{ entries: AuditEntry[] }>(
    "/api/admin/audit",
    t("audit.loadError")
  );
  const entries = data?.entries ?? [];

  return (
    <section aria-labelledby="audit-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="audit-heading" className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl">
            <ScrollText className="h-6 w-6 text-primary" aria-hidden="true" /> {t("audit.heading")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("audit.sub")}</p>
        </div>
        <RefreshButton onClick={refresh} loading={refreshing} />
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={refresh}>
              {t("common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <Card className="border-border/80 shadow-sm">
        <CardContent className="p-4 sm:p-6">
          {loading ? (
            <div className="space-y-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="flex gap-4">
                  <Skeleton className="h-10 w-10 rounded-full" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-3 w-1/3" />
                  </div>
                </div>
              ))}
            </div>
          ) : entries.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <ScrollText className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">{t("audit.empty")}</p>
            </div>
          ) : (
            <ol className="custom-scrollbar max-h-[70vh] space-y-1 overflow-y-auto pe-2">
              {entries.map((entry) => {
                const meta = actionMeta(entry.action);
                const Icon = meta.icon;
                return (
                  <li key={entry.id} className="flex gap-4 rounded-lg p-2.5 transition-colors hover:bg-muted/50">
                    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${meta.className}`} aria-hidden="true">
                      <Icon className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold">
                        {AUDIT_ACTION_KEYS[entry.action]
                          ? t(AUDIT_ACTION_KEYS[entry.action])
                          : entry.action.replaceAll("_", " ").toLowerCase()}
                        {entry.targetName ? <span className="font-normal text-foreground"> — {entry.targetName}</span> : null}
                      </p>
                      {entry.details ? <p className="mt-0.5 text-sm text-muted-foreground">{entry.details}</p> : null}
                      <p className="mt-1 text-xs text-muted-foreground">
                        {entry.actorName} ({entry.actorEmail}) · {formatRelative(entry.createdAt, lang)}
                      </p>
                    </div>
                    <ArrowUpRight className="h-4 w-4 shrink-0 self-center text-muted-foreground/50 rtl:-scale-x-100" aria-hidden="true" />
                  </li>
                );
              })}
            </ol>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
