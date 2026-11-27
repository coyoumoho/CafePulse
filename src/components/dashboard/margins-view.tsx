"use client";

// Phase 3 profit & margins insight — range-scoped profitability KPIs, loss and
// unconfigured-cost warnings, a sortable per-item margin table, top/bottom
// margin highlights and a per-category breakdown.
// Default range: last 30 days.

import { useMemo, useState } from "react";
import {
  BadgePercent,
  Banknote,
  Coins,
  Hourglass,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { MiniBarChart } from "@/components/shared/charts";
import { RangePicker, addDaysStr, todayStr } from "@/components/shared/range-picker";
import { StatCard, StatCardSkeleton } from "@/components/shared/stat-card";
import { RefreshButton } from "@/components/shared/refresh-button";
import { useApiData } from "@/lib/use-api-data";
import { useI18n } from "@/lib/i18n";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { MarginItemRow, MarginsInsight } from "@/lib/types";

type SortMode = "profit" | "margin";

/** Compact horizontal margin bar (warm gradient, red for negative margins). */
function MarginBar({ pct }: { pct: number }) {
  const width = Math.min(100, Math.max(4, Math.abs(pct)));
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
      <div
        className={cn(
          "h-full rounded-full",
          pct < 0 ? "bg-red-500" : "bg-gradient-to-r from-orange-600/80 to-amber-400"
        )}
        style={{ width: `${width}%` }}
      />
    </div>
  );
}

export function MarginsView() {
  const { t, lang, pick } = useI18n();
  const [range, setRange] = useState(() => ({
    from: addDaysStr(todayStr(), -29),
    to: todayStr(),
  }));
  const [sortMode, setSortMode] = useState<SortMode>("profit");

  const { data, error, loading, refreshing, refresh } = useApiData<MarginsInsight>(
    `/api/tenant/analytics/margins?from=${range.from}&to=${range.to}`,
    t("margins.loadError")
  );

  const money = (value: number, opts?: { compact?: boolean }) =>
    formatMoney(value, data?.currency ?? "USD", lang, opts);

  const items = useMemo(() => data?.items ?? [], [data]);

  const sortedItems = useMemo(() => {
    const copy = [...items];
    if (sortMode === "profit") {
      copy.sort((a, b) => b.profit - a.profit); // profit desc (default)
    } else {
      copy.sort((a, b) => a.marginPct - b.marginPct); // margin % asc
    }
    return copy;
  }, [items, sortMode]);

  // Highlight lists only make sense for items with a configured cost.
  const configured = useMemo(() => items.filter((i) => i.costConfigured), [items]);
  const topMargins = useMemo(
    () => [...configured].sort((a, b) => b.marginPct - a.marginPct).slice(0, 5),
    [configured]
  );
  const lowestMargins = useMemo(
    () => [...configured].sort((a, b) => a.marginPct - b.marginPct).slice(0, 5),
    [configured]
  );
  const chartTop10 = useMemo(() => sortedItems.slice(0, 10), [sortedItems]);

  const summary = data?.summary;

  return (
    <section aria-labelledby="margins-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1
            id="margins-heading"
            className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl"
          >
            <BadgePercent className="h-6 w-6 text-primary" aria-hidden="true" />{" "}
            {t("margins.title")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("margins.subtitle", {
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
            {Array.from({ length: 4 }).map((_, i) => (
              <StatCardSkeleton key={i} />
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-72" />
            <Skeleton className="h-72" />
          </div>
          <Skeleton className="h-80 w-full" />
        </div>
      ) : null}

      {data && summary ? (
        <>
          {/* ── Summary KPIs ──────────────────────────────────────────────── */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              icon={Banknote}
              label={t("margins.kpiRevenue")}
              value={money(summary.totalRevenue, { compact: true })}
            />
            <StatCard
              icon={Coins}
              label={t("margins.kpiCost")}
              value={money(summary.totalCost, { compact: true })}
            />
            <StatCard
              icon={summary.totalProfit >= 0 ? TrendingUp : TrendingDown}
              label={t("margins.kpiProfit")}
              value={money(summary.totalProfit, { compact: true })}
            />
            <StatCard
              icon={BadgePercent}
              label={t("margins.kpiAvgMargin")}
              value={`${summary.avgMarginPct.toFixed(1)}%`}
            />
          </div>

          {/* ── Warnings ──────────────────────────────────────────────────── */}
          {summary.lossItems > 0 ? (
            <Alert variant="destructive">
              <TriangleAlert aria-hidden="true" />
              <AlertDescription>
                {t("margins.lossWarning", { count: summary.lossItems })}
              </AlertDescription>
            </Alert>
          ) : null}
          {summary.unconfiguredItems > 0 ? (
            <Alert className="border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300">
              <TriangleAlert aria-hidden="true" />
              <AlertDescription className="text-amber-800 dark:text-amber-300">
                {t("margins.unconfiguredWarning", { count: summary.unconfiguredItems })}
              </AlertDescription>
            </Alert>
          ) : null}

          {items.length === 0 ? (
            <Card className="border-border/80 shadow-sm">
              <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
                <Hourglass className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
                <p className="text-sm text-muted-foreground">{t("analytics.noData")}</p>
              </CardContent>
            </Card>
          ) : (
            <>
              {/* ── Highlights: best / worst margins ───────────────────────── */}
              <div className="grid gap-4 lg:grid-cols-2">
                {(
                  [
                    { title: t("margins.topMargins"), rows: topMargins, icon: TrendingUp },
                    { title: t("margins.lowestMargins"), rows: lowestMargins, icon: TrendingDown },
                  ] as const
                ).map(({ title, rows, icon: Icon }) => (
                  <Card key={title} className="border-border/80 shadow-sm">
                    <CardHeader className="pb-3">
                      <CardTitle className="flex items-center gap-2 text-base">
                        <Icon
                          className={cn(
                            "h-4.5 w-4.5",
                            title === t("margins.topMargins")
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-red-600 dark:text-red-400"
                          )}
                          aria-hidden="true"
                        />
                        {title}
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      {rows.length === 0 ? (
                        <p className="py-6 text-center text-sm text-muted-foreground">
                          {t("analytics.noData")}
                        </p>
                      ) : (
                        <ul className="space-y-3.5">
                          {rows.map((item) => (
                            <li key={item.id} className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2 text-sm">
                                <span className="truncate font-medium">{pick(item, "name")}</span>
                                <span
                                  className={cn(
                                    "shrink-0 font-semibold tabular-nums",
                                    item.marginPct < 0
                                      ? "text-red-600 dark:text-red-400"
                                      : "text-emerald-600 dark:text-emerald-400"
                                  )}
                                  dir="ltr"
                                >
                                  {item.marginPct.toFixed(1)}%
                                </span>
                              </div>
                              <MarginBar pct={item.marginPct} />
                              <p className="text-xs text-muted-foreground">
                                {t("margins.colProfit")}:{" "}
                                <span className="font-medium text-foreground tabular-nums">
                                  {money(item.profit)}
                                </span>
                              </p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>

              {/* ── Margin % comparison chart (top 10) ────────────────────── */}
              <Card className="border-border/80 shadow-sm">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">{t("margins.marginsChart")}</CardTitle>
                </CardHeader>
                <CardContent>
                  <MiniBarChart
                    ariaLabel={t("margins.marginsAria")}
                    data={chartTop10.map((item) => ({
                      label: pick(item, "name"),
                      value: item.marginPct,
                    }))}
                    formatValue={(v) => `${v.toFixed(1)}%`}
                  />
                </CardContent>
              </Card>

              {/* ── Items table ───────────────────────────────────────────── */}
              <Card className="border-border/80 shadow-sm">
                <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
                  <CardTitle className="text-base">{t("margins.itemsTitle")}</CardTitle>
                  <div
                    role="group"
                    aria-label={t("margins.itemsTitle")}
                    className="flex gap-0.5 rounded-lg bg-muted p-0.5"
                  >
                    <button
                      type="button"
                      aria-pressed={sortMode === "profit"}
                      onClick={() => setSortMode("profit")}
                      className={cn(
                        "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                        sortMode === "profit"
                          ? "bg-background text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {t("margins.colProfit")}
                    </button>
                    <button
                      type="button"
                      aria-pressed={sortMode === "margin"}
                      onClick={() => setSortMode("margin")}
                      className={cn(
                        "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                        sortMode === "margin"
                          ? "bg-background text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {t("margins.colMarginPct")}
                    </button>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="custom-scrollbar max-h-96 overflow-auto print:max-h-none print:overflow-visible">
                    <table className="w-full min-w-180 text-sm">
                      <thead className="sticky top-0 z-10 bg-card">
                        <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                          <th scope="col" className="px-4 py-3.5 text-start font-medium sm:ps-6">
                            {t("margins.colItem")}
                          </th>
                          <th scope="col" className="hidden px-4 py-3.5 text-start font-medium lg:table-cell">
                            {t("margins.colCategory")}
                          </th>
                          <th scope="col" className="px-4 py-3.5 text-end font-medium">
                            {t("margins.colPrice")}
                          </th>
                          <th scope="col" className="px-4 py-3.5 text-end font-medium">
                            {t("margins.colCost")}
                          </th>
                          <th scope="col" className="px-4 py-3.5 text-end font-medium">
                            {t("margins.colMargin")}
                          </th>
                          <th scope="col" className="px-4 py-3.5 text-end font-medium">
                            {t("margins.colMarginPct")}
                          </th>
                          <th scope="col" className="px-4 py-3.5 text-end font-medium">
                            {t("margins.colSold")}
                          </th>
                          <th scope="col" className="px-4 py-3.5 text-end font-medium sm:pe-6">
                            {t("margins.colProfit")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {sortedItems.map((item) => (
                          <MarginRow key={item.id} item={item} />
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </>
          )}

          {/* ── By category ───────────────────────────────────────────────── */}
          <Card className="border-border/80 shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{t("margins.byCategory")}</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {data.categories.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  {t("analytics.noData")}
                </p>
              ) : (
                <div className="custom-scrollbar max-h-96 overflow-auto print:max-h-none print:overflow-visible">
                  <table className="w-full min-w-160 text-sm">
                    <thead className="sticky top-0 z-10 bg-card">
                      <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                        <th scope="col" className="px-4 py-3.5 text-start font-medium sm:ps-6">
                          {t("margins.colCategory")}
                        </th>
                        <th scope="col" className="px-4 py-3.5 text-end font-medium">
                          {t("margins.colItems")}
                        </th>
                        <th scope="col" className="px-4 py-3.5 text-end font-medium">
                          {t("margins.colSold")}
                        </th>
                        <th scope="col" className="px-4 py-3.5 text-end font-medium">
                          {t("reports.colRevenue")}
                        </th>
                        <th scope="col" className="px-4 py-3.5 text-end font-medium">
                          {t("margins.colProfit")}
                        </th>
                        <th scope="col" className="px-4 py-3.5 text-end font-medium sm:pe-6">
                          {t("margins.colMarginPct")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.categories.map((cat) => (
                        <tr key={cat.id ?? "none"} className="border-b transition-colors last:border-0 hover:bg-muted/40">
                          <td className="px-4 py-3 font-medium sm:ps-6">{pick(cat, "name")}</td>
                          <td className="px-4 py-3 text-end tabular-nums text-muted-foreground">
                            {formatNumber(cat.itemCount, lang)}
                          </td>
                          <td className="px-4 py-3 text-end tabular-nums">
                            {formatNumber(cat.qtySold, lang)}
                          </td>
                          <td className="px-4 py-3 text-end tabular-nums">
                            {money(cat.revenue)}
                          </td>
                          <td
                            className={cn(
                              "px-4 py-3 text-end font-medium tabular-nums",
                              cat.profit < 0 && "text-red-600 dark:text-red-400"
                            )}
                          >
                            {money(cat.profit)}
                          </td>
                          <td className="px-4 py-3 text-end tabular-nums sm:pe-6">
                            {cat.avgMarginPct.toFixed(1)}%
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

  /** Per-item table row (needs the component's money/pick/t). */
  function MarginRow({ item }: { item: MarginItemRow }) {
    const localized = pick(item, "name");
    return (
      <tr className="border-b transition-colors last:border-0 hover:bg-muted/40">
        <td className="max-w-44 truncate px-4 py-3 font-medium sm:ps-6" title={localized}>
          {localized}
        </td>
        <td className="hidden max-w-36 truncate px-4 py-3 text-muted-foreground lg:table-cell">
          {item.categoryName ?? "—"}
        </td>
        <td className="whitespace-nowrap px-4 py-3 text-end tabular-nums">{money(item.price)}</td>
        <td className="whitespace-nowrap px-4 py-3 text-end tabular-nums">
          {item.costConfigured ? (
            money(item.cost)
          ) : (
            <span className="text-muted-foreground/70">{t("margins.costNotSet")}</span>
          )}
        </td>
        <td
          className={cn(
            "whitespace-nowrap px-4 py-3 text-end font-medium tabular-nums",
            item.margin < 0
              ? "text-red-600 dark:text-red-400"
              : "text-emerald-600 dark:text-emerald-400"
          )}
        >
          {money(item.margin)}
        </td>
        <td
          className={cn(
            "whitespace-nowrap px-4 py-3 text-end tabular-nums",
            item.marginPct < 0 ? "text-red-600 dark:text-red-400" : "text-muted-foreground"
          )}
          dir="ltr"
        >
          {item.marginPct.toFixed(1)}%
        </td>
        <td className="px-4 py-3 text-end tabular-nums">{formatNumber(item.qtySold, lang)}</td>
        <td
          className={cn(
            "whitespace-nowrap px-4 py-3 text-end font-medium tabular-nums sm:pe-6",
            item.profit < 0 && "text-red-600 dark:text-red-400"
          )}
        >
          {money(item.profit)}
        </td>
      </tr>
    );
  }
}
