import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { buildFinancialReport, resolveRange } from "@/lib/analytics";

// GET /api/tenant/analytics/report/export?from&to&type=daily|items|payments
// CSV download of one slice of the financial report. Permission is the
// stricter reports:export (OWNER/MANAGER); the computation is shared with
// GET /api/tenant/analytics/report so the two can never diverge.
export const GET = withAuth(
  { permission: "reports:export", requireTenant: true },
  async (req, ctx) => {
    try {
      const { searchParams } = new URL(req.url);
      const range = resolveRange(searchParams);
      if (!range) return jsonError("Invalid date range.", 400);

      const type = searchParams.get("type") ?? "";
      if (type !== "daily" && type !== "items" && type !== "payments") {
        return jsonError("Invalid export type. Use daily, items or payments.", 400);
      }

      const tenant = await db.tenant.findUnique({ where: { id: ctx.tenantId } });
      if (!tenant) return jsonError("Café not found.", 404);

      const report = await buildFinancialReport(ctx.tenantId, tenant, range);

      const rows: string[] = [];
      if (type === "daily") {
        rows.push("Date,Orders,Gross,Tax,Net");
        for (const day of report.daily) {
          rows.push(
            [day.date, String(day.orders), day.gross.toFixed(2), day.tax.toFixed(2), day.net.toFixed(2)].join(",")
          );
        }
      } else if (type === "items") {
        rows.push("Item,Qty,Revenue");
        for (const item of report.items) {
          rows.push([csvField(item.name), String(item.qty), item.revenue.toFixed(2)].join(","));
        }
      } else {
        rows.push("Method,Count,Amount");
        for (const payment of report.summary.paymentTotals) {
          rows.push([payment.method, String(payment.count), payment.amount.toFixed(2)].join(","));
        }
      }

      // UTF-8 BOM so Excel opens the file with the right encoding.
      const csv = `\uFEFF${rows.join("\r\n")}\r\n`;
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="cafepulse-${type}-${range.fromStr}_${range.toStr}.csv"`,
        },
      });
    } catch (err) {
      console.error("[tenant/analytics/report/export] failed", err);
      return jsonError("Failed to export the report.", 500);
    }
  }
);

/** Quotes a CSV field when it contains a separator, quote or newline. */
function csvField(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}
