"use client";

import { Banknote, ClipboardList, Recycle, TrendingUp, UtensilsCrossed, Users } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { MiniBarChart } from "@/components/shared/charts";
import { StatCard, StatCardSkeleton } from "@/components/shared/stat-card";
import { OrderStatusBadge } from "@/components/shared/status-badges";
import { RefreshButton } from "@/components/shared/refresh-button";
import { useAuthStore } from "@/store/auth";
import { useApiData } from "@/lib/use-api-data";
import { useI18n } from "@/lib/i18n";
import { formatMoney, formatNumber, formatRelative } from "@/lib/format";
import type { TenantOverview, TenantSettingsDTO } from "@/lib/types";

export function Overview() {
  const { user } = useAuthStore();
  const { t, lang, locale } = useI18n();
  const { data, error, loading, refreshing, refresh } = useApiData<TenantOverview>(
    "/api/tenant/overview",
    t("overview.loadError")
  );
  // Tenant currency for money formatting (falls back to USD while loading).
  const { data: settingsRes } = useApiData<{ settings: TenantSettingsDTO }>("/api/tenant/settings");

  // Localized greeting for the current hour.
  const hour = new Date().getHours();
  const greetingKey =
    hour < 12
      ? "overview.greetingMorning"
      : hour < 17
        ? "overview.greetingAfternoon"
        : "overview.greetingEvening";

  const money = (value: number, opts?: { compact?: boolean }) =>
    formatMoney(value, settingsRes?.settings.currency ?? "USD", lang, opts);

  return (
    <section aria-labelledby="overview-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="overview-heading" className="text-2xl font-bold tracking-tight sm:text-3xl">
            {t(greetingKey, { name: user?.name?.split(" ")[0] ?? t("overview.friendFallback") })}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {new Date().toLocaleDateString(locale, {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
          </p>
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

      {loading && !data ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <StatCardSkeleton key={i} />
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-5">
            <Skeleton className="h-64 lg:col-span-3" />
            <Skeleton className="h-64 lg:col-span-2" />
          </div>
        </div>
      ) : null}

      {data ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <StatCard
              icon={Banknote}
              label={t("overview.statRevenue")}
              value={money(data.todayRevenue)}
              sub={t("overview.allTime", { value: money(data.totalRevenue) })}
            />
            <StatCard
              icon={ClipboardList}
              label={t("overview.statOrders")}
              value={formatNumber(data.todayOrders, lang)}
              sub={t("overview.allTime", { value: formatNumber(data.totalOrders, lang) })}
            />
            <StatCard
              icon={UtensilsCrossed}
              label={t("overview.statMenu")}
              value={formatNumber(data.menuCount, lang)}
              sub={t("overview.statMenuSub")}
            />
            <StatCard
              icon={Users}
              label={t("overview.statTeam")}
              value={formatNumber(data.staffCount, lang)}
              sub={t("overview.statTeamSub")}
            />
            {/* Phase 5 — kitchen waste KPI (7-day cost + servings discarded). */}
            <StatCard
              icon={Recycle}
              iconClassName="bg-rose-500/10 text-rose-600 dark:text-rose-400"
              label={t("overview.statWaste")}
              value={money(data.waste7d.cost)}
              sub={t("overview.statWasteSub", {
                servings: formatNumber(data.waste7d.servings, lang),
              })}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-5">
            <Card className="border-border/80 shadow-sm lg:col-span-3">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <TrendingUp className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
                  {t("overview.revenueChart")}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <MiniBarChart
                  ariaLabel={t("overview.barChartAria")}
                  data={data.weekSeries.map((d) => ({
                    label: new Date(`${d.date}T12:00:00`).toLocaleDateString(locale, {
                      weekday: "short",
                    }),
                    value: d.revenue,
                    hint: t("overview.chartHint", { label: d.label, orders: d.orders }),
                  }))}
                  formatValue={(v) => money(v, { compact: true })}
                />
              </CardContent>
            </Card>

            <Card className="border-border/80 shadow-sm lg:col-span-2">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">{t("overview.topSellers")}</CardTitle>
              </CardHeader>
              <CardContent>
                {data.topItems.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">{t("overview.noSales")}</p>
                ) : (
                  <ol className="space-y-3">
                    {data.topItems.map((item, i) => (
                      <li key={item.name} className="flex items-center gap-3">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
                          {i + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{item.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {t("overview.sold", { qty: item.qty })}
                          </p>
                        </div>
                        <span className="text-sm font-semibold">{money(item.revenue)}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </CardContent>
            </Card>
          </div>

          <Card className="border-border/80 shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{t("overview.recentOrders")}</CardTitle>
            </CardHeader>
            <CardContent>
              {data.recentOrders.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">{t("overview.noOrders")}</p>
              ) : (
                <div className="custom-scrollbar max-h-96 overflow-y-auto">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-card">
                      <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                        <th className="py-2.5 pe-4 font-medium">{t("overview.colOrder")}</th>
                        <th className="py-2.5 pe-4 font-medium">{t("overview.colCustomer")}</th>
                        <th className="hidden py-2.5 pe-4 font-medium md:table-cell">{t("overview.colItems")}</th>
                        <th className="py-2.5 pe-4 text-end font-medium">{t("overview.colTotal")}</th>
                        <th className="py-2.5 pe-4 font-medium">{t("common.status")}</th>
                        <th className="py-2.5 text-end font-medium">{t("overview.colWhen")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recentOrders.map((order) => (
                        <tr key={order.id} className="border-b last:border-0">
                          <td className="py-3 pe-4 font-semibold">#{order.orderNumber}</td>
                          <td className="py-3 pe-4">{order.customerName}</td>
                          <td className="hidden max-w-52 truncate py-3 pe-4 text-muted-foreground md:table-cell">
                            {order.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}
                          </td>
                          <td className="py-3 pe-4 text-end font-medium">{money(order.total)}</td>
                          <td className="py-3 pe-4">
                            <OrderStatusBadge status={order.status} />
                          </td>
                          <td className="py-3 text-end text-muted-foreground">
                            {formatRelative(order.createdAt, lang)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </section>
  );
}
