import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import {
  dayKey,
  ensureWeatherCoverage,
  isWeatherCondition,
  parseDayKey,
  simulateWeatherDay,
  startOfDay,
  toWeatherDayDTO,
} from "@/lib/weather";

const COVERAGE_DAYS = 14;

// GET /api/tenant/smart/weather — the next 14 local weather days (today
// included). Coverage is auto-filled by the deterministic simulator; days
// overridden by staff carry source = "MANUAL".
export const GET = withAuth(
  { permission: "smart:read", requireTenant: true },
  async (_req, ctx) => {
    try {
      const tenantId = ctx.tenantId;
      await ensureWeatherCoverage(tenantId, 0, COVERAGE_DAYS - 1);
      const rows = await db.weatherDay.findMany({
        where: { tenantId, date: { gte: startOfDay(new Date()) } },
        orderBy: { date: "asc" },
        take: COVERAGE_DAYS,
      });
      return NextResponse.json({ days: rows.map(toWeatherDayDTO) });
    } catch (err) {
      console.error("[tenant/smart/weather GET] failed", err);
      return jsonError("Failed to load weather.", 500);
    }
  }
);

// POST /api/tenant/smart/weather — manual staff override for one day
// (today .. +13). Overrides are never touched by the simulator afterwards.
export const POST = withAuth(
  { permission: "smart:write", requireTenant: true },
  async (req, ctx) => {
    try {
      const body = (await req.json().catch(() => null)) as {
        date?: unknown;
        condition?: unknown;
        tempHigh?: unknown;
        tempLow?: unknown;
      } | null;

      const date = parseDayKey(String(body?.date ?? ""));
      if (!date) return jsonError("A valid date (YYYY-MM-DD) is required.", 400);
      const today = startOfDay(new Date());
      const maxDay = new Date(today);
      maxDay.setDate(maxDay.getDate() + COVERAGE_DAYS - 1);
      if (date < today || date > maxDay) {
        return jsonError(`The date must be between ${dayKey(today)} and ${dayKey(maxDay)}.`, 400);
      }

      if (!isWeatherCondition(body?.condition)) {
        return jsonError("Invalid weather condition.", 400);
      }
      const tempHigh = Number(body?.tempHigh);
      const tempLow = Number(body?.tempLow);
      if (!Number.isFinite(tempHigh) || tempHigh < -10 || tempHigh > 60) {
        return jsonError("Daytime high must be between -10 and 60.", 400);
      }
      if (!Number.isFinite(tempLow) || tempLow < -20 || tempLow > 50) {
        return jsonError("Overnight low must be between -20 and 50.", 400);
      }
      if (tempLow > tempHigh) {
        return jsonError("The overnight low cannot exceed the daytime high.", 400);
      }

      const day = await db.weatherDay.upsert({
        where: { tenantId_date: { tenantId: ctx.tenantId, date } },
        update: { condition: body.condition, tempHigh, tempLow, source: "MANUAL" },
        create: {
          tenantId: ctx.tenantId,
          date,
          condition: body.condition,
          tempHigh,
          tempLow,
          source: "MANUAL",
        },
      });

      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "WEATHER_OVERRIDDEN",
        targetType: "weather",
        targetName: dayKey(date),
        details: JSON.stringify({
          tenantId: ctx.tenantId,
          condition: body.condition,
          tempHigh,
          tempLow,
        }),
      });

      return NextResponse.json({ day: toWeatherDayDTO(day) });
    } catch (err) {
      console.error("[tenant/smart/weather POST] failed", err);
      return jsonError("Failed to override the weather.", 500);
    }
  }
);

// DELETE /api/tenant/smart/weather?date=YYYY-MM-DD — drop a manual override
// and restore the deterministic simulation for that day.
export const DELETE = withAuth(
  { permission: "smart:write", requireTenant: true },
  async (req, ctx) => {
    try {
      const date = parseDayKey(new URL(req.url).searchParams.get("date") ?? "");
      if (!date) return jsonError("A valid date (YYYY-MM-DD) is required.", 400);

      const sim = simulateWeatherDay(ctx.tenantId, date);
      const day = await db.weatherDay.upsert({
        where: { tenantId_date: { tenantId: ctx.tenantId, date } },
        update: { ...sim, source: "SIMULATED" },
        create: { tenantId: ctx.tenantId, date, ...sim, source: "SIMULATED" },
      });

      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "WEATHER_OVERRIDDEN",
        targetType: "weather",
        targetName: dayKey(date),
        details: JSON.stringify({ tenantId: ctx.tenantId, reverted: true }),
      });

      return NextResponse.json({ day: toWeatherDayDTO(day) });
    } catch (err) {
      console.error("[tenant/smart/weather DELETE] failed", err);
      return jsonError("Failed to revert the weather.", 500);
    }
  }
);
