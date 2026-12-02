"use client";

import {
  ArrowRight,
  Ban,
  Building2,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Users,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { DonutChart, MiniBarChart } from "@/components/shared/charts";
import { StatCard, StatCardSkeleton } from "@/components/shared/stat-card";
import { PlanBadge, TenantStatusBadge } from "@/components/shared/status-badges";
import { RefreshButton } from "@/components/shared/refresh-button";
import { useApiData } from "@/lib/use-api-data";
import { useI18n } from "@/lib/i18n";
import { AUDIT_ACTION_KEYS } from "@/lib/i18n/translations";
import { formatMoney, formatNumber, formatRelative } from "@/lib/format";
import type { AdminStats, AuditEntry } from "@/lib/types";

const PLAN_COLORS: Record<string, string> = {
  FREE: "#a8a29e", // warm stone
  PRO: "#ea580c", // orange
  ENTERPRISE: "#f59e0b", // amber
};

export function AdminOverview({ onOpenTenants }: { onOpenTenants: () => void }) {
  const { t, lang, locale } = useI18n();
  const { data, error, loading, refreshing, refresh } = useApiData<{ stats: AdminStats; recentAudit: AuditEntry[] }>(
    "/api/admin/stats",
    t("admin.overview.loadError")
  );
  const stats = data?.stats ?? null;
  const audit = data?.recentAudit ?? [];

  return (
    <section aria-labelledby="admin-overview-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="admin-overview-heading" className="text-2xl font-bold tracking-tight sm:text-3xl">
            {t("admin.overview.heading")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("admin.overview.sub")}</p>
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

      {loading && !stats ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <StatCardSkeleton key={i} />
          ))}
        </div>
      ) : null}

      {stats ? (
        <>
          {/* #54 — pending verification banner: newly registered workspaces
              await the one-click "Activate Workspace" clearance. */}
          {stats.pendingTenants > 0 ? (
            <button
              type="button"
              onClick={onOpenTenants}
              className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3.5 text-start transition-colors hover:bg-amber-500/15"
            >
              <span className="flex items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
                  <Clock3 className="h-5 w-5" aria-hidden="true" />
                </span>
                <span>
                  <span className="block text-sm font-semibold text-amber-900 dark:text-amber-200">
                    {stats.pendingTenants === 1
                      ? t("admin.stats.pendingOne")
                      : t("admin.stats.pendingMany", { count: String(stats.pendingTenants) })}
                  </span>
                  <span className="block text-xs text-amber-800/80 dark:text-amber-300/80">
                    {t("admin.stats.pendingSub")}
                  </span>
                </span>
              </span>
              <span className="flex items-center gap-1.5 text-sm font-semibold text-amber-800 underline-offset-2 hover:underline dark:text-amber-300">
                {t("admin.stats.pendingReview")}
                <ArrowRight className="h-4 w-4 rtl:-scale-x-100" aria-hidden="true" />
              </span>
            </button>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <StatCard
              icon={Building2}
              label={t("admin.stats.totalCafes")}
              value={formatNumber(stats.totalTenants, lang)}
              sub={t("admin.stats.totalCafesSub")}
            />
            <StatCard
              icon={CheckCircle2}
              label={t("admin.stats.active")}
              value={formatNumber(stats.activeTenants, lang)}
              sub={t("admin.stats.activeSub")}
              iconClassName="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
            />
            <StatCard
              icon={Clock3}
              label={t("admin.stats.trials")}
              value={formatNumber(stats.trialTenants, lang)}
              sub={t("admin.stats.trialsSub")}
            />
            <StatCard
              icon={Ban}
              label={t("admin.stats.suspended")}
              value={formatNumber(stats.suspendedTenants, lang)}
              sub={t("admin.stats.suspendedSub")}
              iconClassName="bg-red-500/10 text-red-600 dark:text-red-400"
            />
            <StatCard
              icon={Users}
              label={t("admin.stats.users")}
              value={formatNumber(stats.totalUsers, lang)}
              sub={t("admin.stats.usersSub")}
            />
            <StatCard
              icon={ClipboardList}
              label={t("admin.stats.orders")}
              value={formatNumber(stats.totalOrders, lang)}
              sub={t("admin.stats.ordersSub", {
                value: formatMoney(stats.totalRevenue, "USD", lang, { compact: true }),
              })}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-5">
            <Card className="border-border/80 shadow-sm lg:col-span-3">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">{t("admin.overview.signups")}</CardTitle>
              </CardHeader>
              <CardContent>
                <MiniBarChart
                  ariaLabel={t("overview.barChartAria")}
                  data={stats.signups.map((s) => ({
                    label: new Date(`${s.date}T12:00:00`).toLocaleDateString(locale, {
                      day: "numeric",
                      month: "short",
                    }),
                    value: s.count,
                  }))}
                  formatValue={(v) =>
                    v === 1 ? t("admin.overview.signupOne") : t("admin.overview.signupMany", { count: v })
                  }
                  barClassName="bg-gradient-to-t from-amber-600/80 to-amber-400"
                />
              </CardContent>
            </Card>

            <Card className="border-border/80 shadow-sm lg:col-span-2">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">{t("admin.overview.planDistribution")}</CardTitle>
              </CardHeader>
              <CardContent>
                <DonutChart
                  ariaLabel={t("admin.donutAria")}
                  data={stats.planDistribution.map((p) => ({
                    label: t(
                      p.plan === "FREE" ? "status.plan.free" : p.plan === "PRO" ? "status.plan.pro" : "status.plan.enterprise"
                    ),
                    value: p.count,
                    color: PLAN_COLORS[p.plan],
                  }))}
                  centerLabel={t("admin.overview.cafesUnit")}
                />
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="border-border/80 shadow-sm">
              <CardHeader className="flex-row items-center justify-between pb-3">
                <CardTitle className="text-base">{t("admin.overview.newestCafes")}</CardTitle>
                <Button variant="ghost" size="sm" onClick={onOpenTenants} className="gap-1.5 text-primary">
                  {t("admin.overview.manageTenants")} <ArrowRight className="h-4 w-4 rtl:-scale-x-100" />
                </Button>
              </CardHeader>
              <CardContent className="space-y-3">
                {stats.recentTenants.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">{t("admin.overview.noCafes")}</p>
                ) : (
                  stats.recentTenants.map((tenant) => (
                    <div key={tenant.id} className="flex items-center justify-between gap-3 rounded-lg border border-border/60 p-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{tenant.name}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {tenant.ownerName} ·{" "}
                          {t("admin.overview.joinedAgo", { ago: formatRelative(tenant.createdAt, lang) })}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <PlanBadge plan={tenant.plan} />
                        <TenantStatusBadge status={tenant.status} />
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card className="border-border/80 shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("admin.overview.latestActivity")}</CardTitle>
              </CardHeader>
              <CardContent>
                {audit.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">{t("admin.overview.noActivity")}</p>
                ) : (
                  <ul className="custom-scrollbar max-h-72 space-y-3 overflow-y-auto pe-1">
                    {audit.map((entry) => (
                      <li key={entry.id} className="flex items-start gap-3 text-sm">
                        <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="truncate">
                            <span className="font-medium">
                              {AUDIT_ACTION_KEYS[entry.action]
                                ? t(AUDIT_ACTION_KEYS[entry.action])
                                : entry.action.replaceAll("_", " ").toLowerCase()}
                            </span>
                            {entry.targetName ? (
                              <span className="text-muted-foreground"> — {entry.targetName}</span>
                            ) : null}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {entry.actorName} · {formatRelative(entry.createdAt, lang)}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      ) : loading ? (
        <div className="grid gap-4 lg:grid-cols-5">
          <Skeleton className="h-64 lg:col-span-3" />
          <Skeleton className="h-64 lg:col-span-2" />
        </div>
      ) : null}
    </section>
  );
}
