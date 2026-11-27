import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import {
  buildPrepPlan,
  getForecastHistory,
  getLatestForecastRun,
  runDemandForecast,
} from "@/lib/forecast";
import type { SmartForecastResponse } from "@/lib/types";

/** Loads run + prep plan + history for the tenant (tenant-scoped). */
async function buildForecastResponse(tenantId: string): Promise<SmartForecastResponse> {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId } });
  const [run, history] = await Promise.all([
    getLatestForecastRun(tenantId),
    getForecastHistory(tenantId),
  ]);
  if (!run) {
    return { hasRun: false, run: null, history, currency: tenant?.currency ?? "USD" };
  }
  const prepByDay = await buildPrepPlan(tenantId, run);
  return {
    hasRun: true,
    run: {
      runId: run.runId,
      createdAt: run.createdAt,
      horizonDays: run.horizonDays,
      dataWindowDays: run.dataWindowDays,
      avgConfidence: run.avgConfidence,
      currency: tenant?.currency ?? "USD",
      days: run.days,
      items: run.items,
      prepByDay,
    },
    history,
    currency: tenant?.currency ?? "USD",
  };
}

// GET /api/tenant/smart/forecast — latest forecast run (items, prep plan,
// weather days, event factors), run history with confidence scores.
// OWNER/MANAGER only (smart:read); strictly scoped to the caller's tenant.
export const GET = withAuth(
  { permission: "smart:read", requireTenant: true },
  async (_req, ctx) => {
    try {
      return NextResponse.json(await buildForecastResponse(ctx.tenantId));
    } catch (err) {
      console.error("[tenant/smart/forecast GET] failed", err);
      return jsonError("Failed to load the forecast.", 500);
    }
  }
);

// POST /api/tenant/smart/forecast — run the demand forecasting engine for the
// next 7 days. Persists every confidence score (audit) and writes a
// FORECAST_RUN platform audit entry. Returns the fresh run.
export const POST = withAuth(
  { permission: "smart:write", requireTenant: true },
  async (_req, ctx) => {
    try {
      await runDemandForecast(ctx.tenantId, {
        email: ctx.user.email,
        name: ctx.user.name,
      });
      return NextResponse.json(await buildForecastResponse(ctx.tenantId));
    } catch (err) {
      console.error("[tenant/smart/forecast POST] failed", err);
      return jsonError("Failed to run the forecast engine.", 500);
    }
  }
);
