"use client";

// Phase 3 financial reports — range-scoped summary KPIs, daily breakdown,
// top items, payment totals and category revenue, with CSV export and a
// print-optimized layout (the shell hides chrome while printing).
// Default range: this month (1st → today).

import { useState } from "react";
import {
  Ban,
  Banknote,
  BadgeCheck,
  CircleDollarSign,
  ClipboardList,
  Download,
  FileBarChart,
  FileText,
  Hourglass,
  Landmark,
  Printer,
  Receipt,
  ReceiptText,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { RangePicker, monthStartStr, todayStr } from "@/components/shared/range-picker";
import { StatCard, StatCardSkeleton } from "@/components/shared/stat-card";
import { RefreshButton } from "@/components/shared/refresh-button";
import { useApiData } from "@/lib/use-api-data";
import { can } from "@/lib/permissions";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";
import { formatDate, formatMoney, formatNumber, formatTime } from "@/lib/format";
import type { FinancialReport } from "@/lib/types";

type ExportType = "daily" | "items" | "payments";

export function ReportsView() {
  const { t, lang, pick } = useI18n();
  const role = useAuthStore((s) => s.user?.role);
  // The whole view is analytics:read-gated in the sidebar; the export/print
  // toolbar additionally requires reports:export (the API enforces both).
  const canExport = can(role, "reports:export");
  const [range, setRange] = useState(() => ({
    from: monthStartStr(),
    to: todayStr(),
  }));

  const { data, error, loading, refreshing, refresh } = useApiData<FinancialReport>(
    `/api/tenant/analytics/report?from=${range.from}&to=${range.to}`,
    t("reports.loadError")
  );

  const money = (value: number, opts?: { compact?: boolean }) =>
    formatMoney(value, data?.tenant.currency ?? "USD", lang, opts);

  const paymentLabel = (method: string) =>
    method === "CASH"
      ? t("payment.cash")
      : method === "CARD"
        ? t("payment.card")
        : method === "MOBILE"
          ? t("payment.mobile")
          : method;

  const localizedDay = (dateStr: string) => formatDate(`${dateStr}T12:00:00`, lang);

  /** Same-origin GET carries the auth cookie — the server streams the CSV. */
  function downloadCsv(type: ExportType) {
    const url = `/api/tenant/analytics/report/export?from=${range.from}&to=${range.to}&type=${type}`;
    const a = document.createElement("a");
    a.href = url;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  const summary = data?.summary;

  return (
    <section aria-labelledby="reports-heading" className="space-y-6">
      {/* ── Screen header (chrome hidden in print) ─────────────────────────── */}
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <div>
          <h1
            id="reports-heading"
            className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl"
          >
            <FileBarChart className="h-6 w-6 text-primary" aria-hidden="true" />{" "}
            {t("reports.title")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("reports.subtitle")}</p>
        </div>
        <RefreshButton onClick={() => void refresh()} loading={refreshing} />
      </div>

      {/* ── Export toolbar ─────────────────────────────────────────────────── */}
      {canExport ? (
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button variant="outline" size="sm" className="gap-2" onClick={() => window.print()}>
            <Printer className="h-4 w-4" aria-hidden="true" /> {t("reports.print")}
          </Button>
          <span className="text-xs uppercase tracking-wide text-muted-foreground" aria-hidden="true">
            {t("reports.exportCsv")}
          </span>
          <Button variant="outline" size="sm" className="gap-2" onClick={() => downloadCsv("daily")}>
            <Download className="h-4 w-4" aria-hidden="true" /> {t("reports.exportDaily")}
          </Button>
          <Button variant="outline" size="sm" className="gap-2" onClick={() => downloadCsv("items")}>
            <Download className="h-4 w-4" aria-hidden="true" /> {t("reports.exportItems")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-2"
            onClick={() => downloadCsv("payments")}
          >
            <Download className="h-4 w-4" aria-hidden="true" /> {t("reports.exportPayments")}
          </Button>
        </div>
      ) : null}

      <RangePicker
        from={range.from}
        to={range.to}
        onChange={(from, to) => setRange({ from, to })}
      />

      {error ? (
        <Alert variant="destructive" className="print:hidden">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={() => void refresh()}>
              {t("common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {loading && !data ? (
        <div className="space-y-4 print:hidden">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {Array.from({ length: 10 }).map((_, i) => (
              <StatCardSkeleton key={i} />
            ))}
          </div>
          <Skeleton className="h-80 w-full" />
        </div>
      ) : null}

      {data && summary ? (
        <>
          {/* ── Print-only document header ─────────────────────────────────── */}
          <header className="hidden space-y-1 border-b pb-4 print:block">
            <p className="text-2xl font-bold tracking-tight text-primary">CafePulse</p>
            <p className="text-lg font-semibold">
              {t("reports.printTitle", { name: data.tenant.name })}
            </p>
            <p className="text-sm">
              {t("reports.printRange", {
                from: localizedDay(range.from),
                to: localizedDay(range.to),
              })}
            </p>
            <p className="text-xs text-muted-foreground">
              {formatDate(data.generatedAt, lang)} · {formatTime(data.generatedAt, lang)}
            </p>
          </header>

          {/* ── Summary cards ──────────────────────────────────────────────── */}
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            {t("reports.summaryTitle")}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <StatCard
              icon={Banknote}
              label={t("reports.gross")}
              value={money(summary.grossRevenue)}
            />
            <StatCard
              icon={CircleDollarSign}
              label={t("reports.net")}
              value={money(summary.netRevenue)}
            />
            <StatCard
              icon={Landmark}
              label={t("reports.vat")}
              value={money(summary.taxCollected)}
              sub={t("reports.vatRate", { rate: data.tenant.taxRate })}
            />
            <StatCard
              icon={ClipboardList}
              label={t("reports.orders")}
              value={formatNumber(summary.totalOrders, lang)}
            />
            <StatCard icon={Receipt} label={t("reports.aov")} value={money(summary.avgOrderValue)} />
            <StatCard
              icon={BadgeCheck}
              label={t("reports.paidOrders")}
              value={formatNumber(summary.paidOrders, lang)}
            />
            <StatCard
              icon={Hourglass}
              label={t("reports.unpaidOrders")}
              value={formatNumber(summary.unpaidOrders, lang)}
            />
            <StatCard
              icon={Ban}
              label={t("reports.cancelledOrders")}
              value={formatNumber(summary.cancelledOrders, lang)}
            />
            <StatCard
              icon={ReceiptText}
              label={t("reports.invoices")}
              value={formatNumber(summary.invoiceCount, lang)}
            />
            <StatCard
              icon={FileText}
              label={t("reports.invoiceTotal")}
              value={money(summary.invoiceTotal)}
            />
          </div>

          {/* ── Daily breakdown ────────────────────────────────────────────── */}
          <Card className="border-border/80 shadow-sm print:shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{t("reports.dailyTitle")}</CardTitle>
            </CardHeader>
            <CardContent>
              {data.daily.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  {t("analytics.noData")}
                </p>
              ) : (
                <div className="custom-scrollbar max-h-96 overflow-y-auto print:max-h-none print:overflow-visible">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-card">
                      <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                        <th scope="col" className="py-2.5 pe-4 font-medium">
                          {t("reports.colDate")}
                        </th>
                        <th scope="col" className="py-2.5 pe-4 text-end font-medium">
                          {t("reports.colOrders")}
                        </th>
                        <th scope="col" className="py-2.5 pe-4 text-end font-medium">
                          {t("reports.colGross")}
                        </th>
                        <th scope="col" className="py-2.5 pe-4 text-end font-medium">
                          {t("reports.colVat")}
                        </th>
                        <th scope="col" className="py-2.5 text-end font-medium">
                          {t("reports.colNet")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.daily.map((row) => (
                        <tr key={row.date} className="border-b last:border-0">
                          <td className="py-2.5 pe-4">{localizedDay(row.date)}</td>
                          <td className="py-2.5 pe-4 text-end tabular-nums">
                            {formatNumber(row.orders, lang)}
                          </td>
                          <td className="py-2.5 pe-4 text-end tabular-nums">
                            {money(row.gross)}
                          </td>
                          <td className="py-2.5 pe-4 text-end tabular-nums text-muted-foreground">
                            {money(row.tax)}
                          </td>
                          <td className="py-2.5 text-end font-medium tabular-nums">
                            {money(row.net)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 font-semibold">
                        <td className="py-2.5 pe-4">{t("reports.dailyTotal")}</td>
                        <td className="py-2.5 pe-4 text-end tabular-nums">
                          {formatNumber(summary.totalOrders, lang)}
                        </td>
                        <td className="py-2.5 pe-4 text-end tabular-nums">
                          {money(summary.grossRevenue)}
                        </td>
                        <td className="py-2.5 pe-4 text-end tabular-nums">
                          {money(summary.taxCollected)}
                        </td>
                        <td className="py-2.5 text-end tabular-nums">
                          {money(summary.netRevenue)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* ── Items + payment totals ─────────────────────────────────────── */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="border-border/80 shadow-sm print:shadow-none">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("reports.itemsTitle")}</CardTitle>
              </CardHeader>
              <CardContent>
                {data.items.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    {t("analytics.noData")}
                  </p>
                ) : (
                  <div className="custom-scrollbar max-h-96 overflow-y-auto print:max-h-none print:overflow-visible">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-card">
                        <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                          <th scope="col" className="py-2.5 pe-4 font-medium">
                            {t("reports.colItem")}
                          </th>
                          <th scope="col" className="py-2.5 pe-4 text-end font-medium">
                            {t("reports.colQty")}
                          </th>
                          <th scope="col" className="py-2.5 text-end font-medium">
                            {t("reports.colRevenue")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.items.map((item) => (
                          <tr key={item.name} className="border-b last:border-0">
                            <td className="max-w-52 truncate py-2.5 pe-4 font-medium">
                              {item.name}
                            </td>
                            <td className="py-2.5 pe-4 text-end tabular-nums">
                              {formatNumber(item.qty, lang)}
                            </td>
                            <td className="py-2.5 text-end font-medium tabular-nums">
                              {money(item.revenue)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card className="border-border/80 shadow-sm print:shadow-none">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{t("reports.paymentsTitle")}</CardTitle>
              </CardHeader>
              <CardContent>
                {summary.paymentTotals.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    {t("analytics.noData")}
                  </p>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                        <th scope="col" className="py-2.5 pe-4 font-medium">
                          {t("reports.colMethod")}
                        </th>
                        <th scope="col" className="py-2.5 pe-4 text-end font-medium">
                          {t("reports.colCount")}
                        </th>
                        <th scope="col" className="py-2.5 text-end font-medium">
                          {t("reports.colAmount")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.paymentTotals.map((p) => (
                        <tr key={p.method} className="border-b last:border-0">
                          <td className="whitespace-nowrap py-2.5 pe-4 font-medium">
                            {paymentLabel(p.method)}
                          </td>
                          <td className="py-2.5 pe-4 text-end tabular-nums">
                            {formatNumber(p.count, lang)}
                          </td>
                          <td className="py-2.5 text-end font-medium tabular-nums">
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

          {/* ── Categories ─────────────────────────────────────────────────── */}
          <Card className="border-border/80 shadow-sm print:shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{t("reports.categoriesTitle")}</CardTitle>
            </CardHeader>
            <CardContent>
              {data.categories.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  {t("analytics.noData")}
                </p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                      <th scope="col" className="py-2.5 pe-4 font-medium">
                        {t("margins.colCategory")}
                      </th>
                      <th scope="col" className="py-2.5 pe-4 text-end font-medium">
                        {t("reports.colQty")}
                      </th>
                      <th scope="col" className="py-2.5 text-end font-medium">
                        {t("reports.colRevenue")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.categories.map((cat) => (
                      <tr key={cat.id} className="border-b last:border-0">
                        <td className="py-2.5 pe-4 font-medium">{pick(cat, "name")}</td>
                        <td className="py-2.5 pe-4 text-end tabular-nums">
                          {formatNumber(cat.qty, lang)}
                        </td>
                        <td className="py-2.5 text-end font-medium tabular-nums">
                          {money(cat.revenue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>

          {/* ── Print-only footer ──────────────────────────────────────────── */}
          <p className="hidden pt-4 text-center text-xs text-muted-foreground print:block">
            {t("reports.printFooter", { date: formatDate(new Date().toISOString(), lang) })}
          </p>
        </>
      ) : null}
    </section>
  );
}
