// CafePulse Smart Module — demand forecasting engine (Phase 4).
//
// Predicts per-item daily demand for the next HORIZON_DAYS (starting tomorrow)
// with a fully explainable hybrid statistical model:
//
//   predicted = EMA(history) × dowFactor × trendFactor × weatherFactor × eventFactor
//
//   - EMA        exponentially-weighted daily sales over the last WINDOW_DAYS
//                (recent days weigh more; decay 0.94)
//   - dowFactor  smoothed day-of-week seasonality per item, clamped [0.5, 1.8]
//   - trendFactor recent momentum: last-7d avg vs last-28d avg, clamped [0.8, 1.25]
//   - weatherFactor local weather × the item's HOT/COLD/NEUTRAL sensitivity
//   - eventFactor product of that day's calendar-event multipliers
//
// Confidence scoring (0.30–0.95): data coverage (days the item sold), window
// coverage (days the café had sales) and demand volatility (coefficient of
// variation). EVERY row persists its confidence + factor breakdown in
// DemandForecast — that table is the auditable confidence log, always queried
// strictly by tenantId.
//
// Suggested prep = ceil(predicted × (1 + 0.15 × confidence)) — the safety
// buffer scales with confidence so low-confidence predictions never drive
// over-prepping (waste reduction). expectedSurplus estimates the waste risk.

import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { parseOrderItems, round2 } from "@/lib/dto";
import { logAudit } from "@/lib/audit";
import { dayKey, ensureWeatherCoverage, startOfDay, weatherFactor } from "@/lib/weather";
import type { WeatherCondition } from "@/lib/types";

const WINDOW_DAYS = 56; // training window
export const HORIZON_DAYS = 7; // forecast horizon (tomorrow … +7)
const EMA_DECAY = 0.94;
const KEEP_RUNS = 12; // forecast runs retained per tenant

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function mean(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function stdev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  return Math.sqrt(mean(values.map((v) => (v - m) * (v - m))));
}

/* ------------------------------ horizon day ------------------------------ */

interface HorizonDay {
  date: Date;
  key: string;
  dow: number;
  condition: WeatherCondition;
  tempHigh: number;
  tempLow: number;
  weatherSource: string;
  eventFactor: number;
  eventTitles: string[];
}

/* ------------------------------ run ------------------------------ */

export interface ForecastRunSummary {
  runId: string;
  itemCount: number;
  horizonDays: number;
  dataWindowDays: number;
  avgConfidence: number;
}

/**
 * Runs the demand forecast for a tenant and persists every per-item/per-day
 * prediction (with its confidence score) as an auditable DemandForecast row.
 * Retains only the newest KEEP_RUNS runs per tenant.
 */
export async function runDemandForecast(
  tenantId: string,
  actor: { email: string; name: string }
): Promise<ForecastRunSummary> {
  const windowStart = startOfDay(new Date(Date.now() - (WINDOW_DAYS - 1) * 86_400_000));
  const today = startOfDay(new Date());

  const [menuItems, orders] = await Promise.all([
    db.menuItem.findMany({ where: { tenantId }, include: { category: true } }),
    db.order.findMany({
      where: { tenantId, createdAt: { gte: windowStart, lt: new Date(today.getTime() + 86_400_000) } },
      select: { status: true, createdAt: true, itemsJson: true },
    }),
  ]);

  // Weather coverage for the horizon (SIMULATED rows only fill gaps; MANUAL
  // overrides always win), plus calendar events from today onward.
  await ensureWeatherCoverage(tenantId, 0, HORIZON_DAYS + 1);
  const [weatherRows, events] = await Promise.all([
    db.weatherDay.findMany({
      where: { tenantId, date: { gte: today } },
      orderBy: { date: "asc" },
      take: HORIZON_DAYS + 2,
    }),
    db.calendarEvent.findMany({ where: { tenantId, date: { gte: today } } }),
  ]);

  /* ---------- historical daily demand per item ---------- */

  // dayKey -> (menuItemId -> qty sold)
  const dailyQty = new Map<string, Map<string, number>>();
  const dayHasOrder = new Set<string>();
  for (const order of orders) {
    if (order.status === "CANCELLED") continue;
    const key = dayKey(order.createdAt);
    dayHasOrder.add(key);
    for (const line of parseOrderItems(order.itemsJson)) {
      if (!line.menuItemId) continue;
      const byItem = dailyQty.get(key) ?? new Map<string, number>();
      byItem.set(line.menuItemId, (byItem.get(line.menuItemId) ?? 0) + line.qty);
      dailyQty.set(key, byItem);
    }
  }

  const windowDays: { key: string; dow: number }[] = [];
  for (let i = 0; i < WINDOW_DAYS; i++) {
    const d = new Date(windowStart);
    d.setDate(d.getDate() + i);
    windowDays.push({ key: dayKey(d), dow: d.getDay() });
  }

  /* ---------- horizon days ---------- */

  const horizon: HorizonDay[] = [];
  for (let i = 1; i <= HORIZON_DAYS; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() + i);
    const key = dayKey(d);
    const weather = weatherRows.find((w) => dayKey(w.date) === key);
    const dayEvents = events.filter((e) => dayKey(e.date) === key);
    let eventFactor = 1;
    for (const e of dayEvents) eventFactor *= clamp(e.impactFactor, 0.3, 3);
    horizon.push({
      date: d,
      key,
      dow: d.getDay(),
      condition: (weather?.condition ?? "CLOUDY") as WeatherCondition,
      tempHigh: weather?.tempHigh ?? 20,
      tempLow: weather?.tempLow ?? 12,
      weatherSource: weather?.source ?? "SIMULATED",
      eventFactor: clamp(eventFactor, 0.3, 3),
      eventTitles: dayEvents.map((e) => e.title),
    });
  }

  /* ---------- per-item model ---------- */

  interface ItemForecastRow {
    menuItemId: string;
    itemName: string;
    forecastDate: Date;
    predictedDemand: number;
    suggestedPrep: number;
    expectedSurplus: number;
    confidence: number;
    baseDemand: number;
    trendFactor: number;
    dowFactor: number;
    weatherFactor: number;
    eventFactor: number;
    weatherCondition: string;
    sampleDays: number;
    sampleQty: number;
  }

  const rows: ItemForecastRow[] = [];
  const sampleDays = dayHasOrder.size; // tenant-wide days with sales in window

  for (const item of menuItems) {
    // Daily series over the training window (zero-filled).
    let totalQty = 0;
    let activeDays = 0;
    const qtyPerDay = windowDays.map((w) => {
      const q = dailyQty.get(w.key)?.get(item.id) ?? 0;
      totalQty += q;
      if (q > 0) activeDays += 1;
      return q;
    });

    // EMA base — recent days weigh more.
    let ema = 0;
    let weightSum = 0;
    for (let i = 0; i < qtyPerDay.length; i++) {
      const weight = Math.pow(EMA_DECAY, qtyPerDay.length - 1 - i);
      ema += qtyPerDay[i] * weight;
      weightSum += weight;
    }
    const baseDemand = weightSum > 0 ? ema / weightSum : 0;

    // Day-of-week seasonality per item (smoothed toward 1, clamped).
    const overallAvg = mean(qtyPerDay);
    const dowFactors: number[] = [];
    for (let dow = 0; dow < 7; dow++) {
      const values = qtyPerDay.filter((_, i) => windowDays[i].dow === dow);
      if (values.length >= 2 && overallAvg > 0) {
        const ratio = mean(values) / overallAvg;
        dowFactors[dow] = clamp(0.7 * ratio + 0.3, 0.5, 1.8);
      } else {
        dowFactors[dow] = 1;
      }
    }

    // Momentum: last 7 days vs last 28 days.
    const last7 = mean(qtyPerDay.slice(-7));
    const last28 = mean(qtyPerDay.slice(-28));
    const trendFactor = last28 > 0 ? clamp(last7 / last28, 0.8, 1.25) : 1;

    // Confidence: coverage + data volume + stability.
    const cv = mean(qtyPerDay) > 0 ? stdev(qtyPerDay) / mean(qtyPerDay) : 1;
    const confidence = clamp(
      0.3 +
        0.35 * Math.min(1, activeDays / 28) +
        0.2 * Math.min(1, sampleDays / 42) +
        0.15 * (1 - Math.min(1, cv)),
      0.3,
      0.95
    );

    for (const day of horizon) {
      const wf = weatherFactor(day.condition, day.tempHigh, item.tempPreference);
      const predicted =
        baseDemand * dowFactors[day.dow] * trendFactor * wf * day.eventFactor;
      const rounded = round2(Math.max(0, predicted));
      // Confidence-scaled safety buffer keeps over-prepping in check.
      const prep = item.available && rounded > 0
        ? Math.ceil(rounded * (1 + 0.15 * confidence))
        : 0;
      rows.push({
        menuItemId: item.id,
        itemName: item.name,
        forecastDate: day.date,
        predictedDemand: rounded,
        suggestedPrep: prep,
        expectedSurplus: round2(Math.max(0, prep - rounded)),
        confidence: round2(confidence),
        baseDemand: round2(baseDemand),
        trendFactor: round2(trendFactor),
        dowFactor: round2(dowFactors[day.dow]),
        weatherFactor: wf,
        eventFactor: round2(day.eventFactor),
        weatherCondition: day.condition,
        sampleDays,
        sampleQty: totalQty,
      });
    }
  }

  /* ---------- persist ---------- */

  const runId = `${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
  const avgConfidence = rows.length ? round2(mean(rows.map((r) => r.confidence))) : 0;

  await db.$transaction(async (tx) => {
    // Retain only the newest KEEP_RUNS runs for this tenant.
    const runs = await tx.demandForecast.groupBy({
      by: ["runId"],
      where: { tenantId },
      _max: { createdAt: true },
      orderBy: { _max: { createdAt: "desc" } },
      take: KEEP_RUNS,
    });
    const keepIds = runs.map((r) => r.runId);
    if (keepIds.length >= KEEP_RUNS) {
      await tx.demandForecast.deleteMany({
        where: { tenantId, runId: { notIn: keepIds } },
      });
    }

    if (rows.length) {
      await tx.demandForecast.createMany({
        data: rows.map((r) => ({ ...r, runId, tenantId })),
      });
    }
  });

  // Platform audit entry (super-admin trail). The per-row confidence log for
  // the tenant lives in DemandForecast itself — every score is persisted.
  await logAudit({
    actorEmail: actor.email,
    actorName: actor.name,
    action: "FORECAST_RUN",
    targetType: "smart",
    targetName: runId,
    details: JSON.stringify({
      tenantId,
      items: menuItems.length,
      horizonDays: HORIZON_DAYS,
      trainingWindowDays: WINDOW_DAYS,
      daysWithSales: sampleDays,
      avgConfidence,
    }),
  });

  return {
    runId,
    itemCount: menuItems.length,
    horizonDays: HORIZON_DAYS,
    dataWindowDays: sampleDays,
    avgConfidence,
  };
}

/* ------------------------------ read models ------------------------------ */

export interface ForecastRunRead {
  runId: string;
  createdAt: string;
  horizonDays: number;
  dataWindowDays: number;
  avgConfidence: number;
  days: {
    date: string;
    condition: WeatherCondition;
    tempHigh: number;
    tempLow: number;
    weatherSource: "SIMULATED" | "MANUAL";
    eventFactor: number;
    eventTitles: string[];
  }[];
  items: {
    menuItemId: string;
    name: string;
    nameAr: string | null;
    nameFr: string | null;
    categoryName: string | null;
    available: boolean;
    totalPredicted: number;
    avgConfidence: number;
    perDay: {
      date: string;
      predictedDemand: number;
      suggestedPrep: number;
      expectedSurplus: number;
      confidence: number;
      baseDemand: number;
      dowFactor: number;
      weatherFactor: number;
      eventFactor: number;
      trendFactor: number;
    }[];
  }[];
}

/** Loads the tenant's newest forecast run, reshaped for the API. */
export async function getLatestForecastRun(tenantId: string): Promise<ForecastRunRead | null> {
  const latest = await db.demandForecast.findFirst({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    select: { runId: true, createdAt: true },
  });
  if (!latest) return null;
  return getForecastRun(tenantId, latest.runId);
}

/** Loads one forecast run (tenant-scoped) by runId. */
export async function getForecastRun(tenantId: string, runId: string): Promise<ForecastRunRead | null> {
  const rows = await db.demandForecast.findMany({
    where: { tenantId, runId },
    orderBy: { forecastDate: "asc" },
  });
  if (!rows.length) return null;

  const [menuItems, events] = await Promise.all([
    db.menuItem.findMany({ where: { tenantId }, include: { category: true } }),
    db.calendarEvent.findMany({ where: { tenantId } }),
  ]);
  const itemById = new Map(menuItems.map((m) => [m.id, m]));

  // Distinct horizon days in run order.
  const dayKeys: string[] = [];
  for (const row of rows) {
    const key = dayKey(row.forecastDate);
    if (!dayKeys.includes(key)) dayKeys.push(key);
  }

  const days: ForecastRunRead["days"] = dayKeys.map((key) => {
    const sample = rows.find((r) => dayKey(r.forecastDate) === key)!;
    const dayEvents = events.filter((e) => dayKey(e.date) === key);
    return {
      date: key,
      condition: sample.weatherCondition as WeatherCondition,
      tempHigh: 0, // filled from WeatherDay below
      tempLow: 0,
      weatherSource: "SIMULATED",
      eventFactor: sample.eventFactor,
      eventTitles: dayEvents.map((e) => e.title),
    };
  });

  // Weather comes from the live WeatherDay rows (manual overrides included).
  const weatherRows = await db.weatherDay.findMany({ where: { tenantId } });
  for (const day of days) {
    const w = weatherRows.find((r) => dayKey(r.date) === day.date);
    if (w) {
      day.tempHigh = w.tempHigh;
      day.tempLow = w.tempLow;
      day.weatherSource = w.source === "MANUAL" ? "MANUAL" : "SIMULATED";
      if (w.condition) day.condition = w.condition as WeatherCondition;
    }
  }

  const byItem = new Map<string, ForecastRunRead["items"][number]>();
  for (const row of rows) {
    // Rows whose menu item was deleted (menuItemId SetNull) are skipped from
    // the per-item report; run-history aggregates still count them.
    if (!row.menuItemId) continue;
    const item = itemById.get(row.menuItemId);
    let bucket = byItem.get(row.menuItemId);
    if (!bucket) {
      bucket = {
        menuItemId: row.menuItemId,
        name: item?.name ?? row.itemName,
        nameAr: item?.nameAr ?? null,
        nameFr: item?.nameFr ?? null,
        categoryName: item?.category?.name ?? null,
        available: item?.available ?? false,
        totalPredicted: 0,
        avgConfidence: 0,
        perDay: [],
      };
      byItem.set(row.menuItemId, bucket);
    }
    bucket.totalPredicted = round2(bucket.totalPredicted + row.predictedDemand);
    bucket.avgConfidence = row.confidence; // last; averaged below
    bucket.perDay.push({
      date: dayKey(row.forecastDate),
      predictedDemand: row.predictedDemand,
      suggestedPrep: row.suggestedPrep,
      expectedSurplus: row.expectedSurplus,
      confidence: row.confidence,
      baseDemand: row.baseDemand,
      dowFactor: row.dowFactor,
      weatherFactor: row.weatherFactor,
      eventFactor: row.eventFactor,
      trendFactor: row.trendFactor,
    });
  }

  const items = [...byItem.values()].map((bucket) => ({
    ...bucket,
    avgConfidence: round2(mean(bucket.perDay.map((d) => d.confidence))),
  }));

  const first = rows[0];
  return {
    runId,
    createdAt: first.createdAt.toISOString(),
    horizonDays: dayKeys.length,
    dataWindowDays: first.sampleDays,
    avgConfidence: round2(mean(rows.map((r) => r.confidence))),
    days,
    items,
  };
}

/** Last N forecast runs (tenant-scoped) with aggregate confidence. */
export async function getForecastHistory(tenantId: string, limit = 10) {
  const grouped = await db.demandForecast.groupBy({
    by: ["runId"],
    where: { tenantId },
    _max: { createdAt: true },
    _count: { _all: true },
    _avg: { confidence: true },
    orderBy: { _max: { createdAt: "desc" } },
    take: limit,
  });
  return grouped.map((g) => ({
    runId: g.runId,
    createdAt: (g._max.createdAt ?? new Date()).toISOString(),
    itemCount: g._count._all,
    horizonDays: HORIZON_DAYS,
    avgConfidence: round2(g._avg.confidence ?? 0),
  }));
}

/**
 * Builds the per-day ingredient prep plan for a forecast run:
 * needed = Σ (suggested prep of each item that day × recipe qty per serving),
 * compared against live stock for shortfall + low-stock flags.
 */
export async function buildPrepPlan(tenantId: string, run: ForecastRunRead) {
  const [ingredients, recipes] = await Promise.all([
    db.ingredient.findMany({ where: { tenantId } }),
    db.recipeItem.findMany({ where: { menuItem: { tenantId } } }),
  ]);
  const prepByItem = new Map<string, Map<string, number>>(); // date -> itemId -> prep
  for (const item of run.items) {
    for (const day of item.perDay) {
      const byItem = prepByItem.get(day.date) ?? new Map<string, number>();
      byItem.set(item.menuItemId, day.suggestedPrep);
      prepByItem.set(day.date, byItem);
    }
  }

  return run.days.map((day) => {
    const needed = new Map<string, number>();
    const dayPrep = prepByItem.get(day.date) ?? new Map<string, number>();
    for (const recipe of recipes) {
      const prep = dayPrep.get(recipe.menuItemId) ?? 0;
      if (prep <= 0) continue;
      needed.set(
        recipe.ingredientId,
        (needed.get(recipe.ingredientId) ?? 0) + prep * recipe.qty
      );
    }
    const rows = ingredients.map((ing) => {
      const need = round2(needed.get(ing.id) ?? 0);
      return {
        ingredientId: ing.id,
        name: ing.name,
        nameAr: ing.nameAr,
        nameFr: ing.nameFr,
        unit: ing.unit,
        neededQty: need,
        stockQty: round2(ing.stockQty),
        shortfall: round2(Math.max(0, need - ing.stockQty)),
        isLow: ing.stockQty <= ing.lowStockAt,
      };
    });
    return {
      date: day.date,
      // Only ingredients the kitchen actually uses that day.
      ingredients: rows.filter((r) => r.neededQty > 0),
    };
  });
}
