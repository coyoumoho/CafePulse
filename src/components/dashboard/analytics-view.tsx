"use client";

// Phase 3 KPI analytics dashboard — range-scoped revenue KPIs, daily revenue
// trend, peak-hours chart, top sellers, category revenue donut and payment
// method totals. Default range: last 7 days.

import { useState } from "react";
import {
  Activity,
  Banknote,
  CircleDollarSign,
  Hourglass,
  LineChart,
  Landmark,
  PackageMinus,
  Receipt,
  TrendingUp,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { DonutChart, MiniBarChart } from "@/components/shared/charts";
import { RangePicker, addDaysStr, todayStr } from "@/components/shared/range-picker";
import { StatCard, StatCardSkeleton } from "@/components/shared/stat-card";
import { RefreshButton } from "@/components/shared/refresh-button";
import { useApiData } from "@/lib/use-api-data";
import { useI18n } from "@/lib/i18n";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import type { AnalyticsOverview } from "@/lib/types";

/** Warm CafePulse palette for the category revenue donut. */
const CATEGORY_COLORS = [
  "#ea580c",
  "#f59e0b",
  "#65a30d",
  "#0d9488",
  "#9333ea",
  "#e11d48",
  "#0f766e",
  "#b45309",
];

export function AnalyticsView() {
  const { t, lang, locale, pick } = useI18n();
  const [range, setRange] = useState(() => ({
    from: addDaysStr(todayStr(), -6),
    to: todayStr(),
  }));

  const { data, error, loading, refreshing, refresh } = useApiData<AnalyticsOverview>(
    `/api/tenant/analytics/overview?from=${range.from}&to=${range.to}`,
    t("analytics.loadError")
  );

  const money = (value: number, opts?: { compact?: boolean }) =>
    formatMoney(value, data?.currency ?? "USD", lang, opts);

  /** CASH | CARD | MOBILE → localized label (unknown methods fall back to raw). */
  const paymentLabel = (method: string) =>
    method === "CASH"
      ? t("payment.cash")
      : method === "CARD"
        ? t("payment.card")
        : method === "MOBILE"
          ? t("payment.mobile")
          : method;

  const kpis = data?.kpis;
  const hasOrders = (kpis?.totalOrders ?? 0) > 0;

  return (
    <section aria-labelledby="analytics-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1
            id="analytics-heading"
            className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl"
          >
            <LineChart className="h-6 w-6 text-primary" aria-hidden="true" /> {t("analytics.title")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("analytics.subtitle", {
              from: formatDate(`${range.from}T12:00:00`, lang),
              to: formatDate(`${range.to}T12:00:00`, lang),
            })}
          </p>
        </div>
        <RefreshButton onClick={() => void refresh()} loading={refreshing} />
      </div>

      <RangePicker
        from={range.from}
        to={range.to}
        onChange={(from, to) => setRange({ from, to })}
      />

      {error ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={() => void refresh()}>
              {t("common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {loading && !data ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <StatCardSkeleton key={i} />
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-5">
            <Skeleton className="h-64 lg:col-span-3" />
            <Skeleton className="h-64 lg:col-span-2" />
          </div>
        </div>
      ) : null}

      {data && kpis ? (
        <>
          {/* ── KPI cards ─────────────────────────────────────────────────── */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              icon={Banknote}
              label={t("analytics.kpiGross")}
              value={money(kpis.grossRevenue, { compact: true })}
            />
            <StatCard
              icon={CircleDollarSign}
              label={t("analytics.kpiNet")}
              value={money(kpis.netRevenue, { compact: true })}
              sub={t("analytics.kpiNetHint")}
            />
            <StatCard
              icon={Activity}
              label={t("analytics.kpiActive")}
              value={formatNumber(kpis.activeOrders, lang)}
              sub={t("analytics.kpiActiveHint")}
            />
            <StatCard
              icon={Receipt}
              label={t("analytics.kpiAov")}
              value={money(kpis.avgOrderValue)}
            />
            <StatCard
              icon={Landmark}
              label={t("analytics.kpiTax")}
              value={money(kpis.taxCollected, { compact: true })}
            />
            <StatCard
              icon={TrendingUp}
              label={t("analytics.kpiNetProfit")}
              value={money(kpis.netProfit, { compact: true })}
              sub={t("analytics.kpiNetProfitHint")}
            />
            <StatCard
              icon={PackageMinus}
              label={t("analytics.kpiLowStock")}
              value={formatNumber(kpis.lowStockCount, lang)}
              sub={t("analytics.kpiLowStockHint")}
              iconClassName={
                kpis.lowStockCount > 0
                  ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                  : undefined
              }
            />
          </div>

          {!hasOrders ? (
            <Card className="border-border/80 shadow-sm">
              <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
                <Hourglass className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
                <p className="text-sm text-muted-foreground">{t("analytics.noData")}</p>
              </CardContent>
            </Card>
          ) : (
            <>
              {/* ── Charts row: revenue trend + peak hours ─────────────────── */}
              <div className="grid gap-4 lg:grid-cols-5">
                <Card className="border-border/80 shadow-sm lg:col-span-3">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <TrendingUp className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
                      {t("analytics.revenueTrend")}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <MiniBarChart
                      ariaLabel={t("analytics.barChartAria")}
                      data={data.revenueSeries.map((d) => ({
                        label: new Date(`${d.date}T12:00:00`).toLocaleDateString(locale, {
                          weekday: "short",
                        }),
                        value: d.revenue,
                        hint: t("analytics.chartHint", { label: d.label, orders: d.orders }),
                      }))}
                      formatValue={(v) => money(v, { compact: true })}
                    />
                  </CardContent>
                </Card>

                <Card className="border-border/80 shadow-sm lg:col-span-2">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Activity className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
                      {t("analytics.peakHours")}
                    </CardTitle>
                    <CardDescription>{t("analytics.peakHoursHint")}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <MiniBarChart
                      ariaLabel={t("analytics.hourlyAria")}
                      className="gap-1 sm:gap-1.5"
                      data={data.hourly.map((h) => ({
                        label: h.hour % 3 === 0 ? t("analytics.hourLabel", { hour: h.hour }) : "",
                        value: h.orders,
                      }))}
                      formatValue={(v) => formatNumber(v, lang)}
                    />
                  </CardContent>
                </Card>
              </div>

              {/* ── Top sellers + category donut + payment methods ─────────── */}
              <div className="grid gap-4 lg:grid-cols-3">
                <Card className="border-border/80 shadow-sm">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base">{t("analytics.topSellers")}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {data.topItems.length === 0 ? (
                      <p className="py-8 text-center text-sm text-muted-foreground">
                        {t("analytics.noData")}
                      </p>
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
                                {t("analytics.sold", { qty: formatNumber(item.qty, lang) })}
                              </p>
                            </div>
                            <span className="text-sm font-semibold tabular-nums">
                              {money(item.revenue)}
                            </span>
                          </li>
                        ))}
                      </ol>
                    )}
                  </CardContent>
                </Card>

                <Card className="border-border/80 shadow-sm">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base">{t("analytics.byCategory")}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {data.categoryRevenue.length === 0 ? (
                      <p className="py-8 text-center text-sm text-muted-foreground">
                        {t("analytics.noData")}
                      </p>
                    ) : (
                      <DonutChart
                        ariaLabel={t("analytics.byCategory")}
                        data={data.categoryRevenue
                          .filter((c) => c.revenue > 0)
                          .map((c, i) => ({
                            label: pick(c, "name"),
                            value: c.revenue,
                            color: CATEGORY_COLORS[i % CATEGORY_COLORS.length],
                          }))}
                        centerValue={money(
                          data.categoryRevenue.reduce((s, c) => s + c.revenue, 0),
                          { compact: true }
                        )}
                        formatValue={(v) => money(v, { compact: true })}
                      />
                    )}
                  </CardContent>
                </Card>

                <Card className="border-border/80 shadow-sm">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base">{t("analytics.paymentMethods")}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {data.paymentTotals.length === 0 ? (
                      <p className="py-8 text-center text-sm text-muted-foreground">
                        {t("analytics.noData")}
                      </p>
                    ) : (
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                            <th scope="col" className="py-2 pe-4 font-medium">
                              {t("reports.colMethod")}
                            </th>
                            <th scope="col" className="py-2 pe-4 text-end font-medium">
                              {t("reports.colCount")}
                            </th>
                            <th scope="col" className="py-2 text-end font-medium">
                              {t("reports.colAmount")}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.paymentTotals.map((p) => (
                            <tr key={p.method} className="border-b last:border-0">
                              <td className="whitespace-nowrap py-2.5 pe-4 font-medium">
                                {paymentLabel(p.method)}
                              </td>
                              <td className="py-2.5 pe-4 text-end tabular-nums text-muted-foreground">
                                {formatNumber(p.count, lang)}
                              </td>
                              <td className="py-2.5 text-end font-semibold tabular-nums">
                                {money(p.amount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </CardContent>
                </Card>
              </div>
            </>
          )}
        </>
      ) : null}
    </section>
  );
}
