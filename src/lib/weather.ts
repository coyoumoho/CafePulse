// CafePulse Smart Module — weather provider (Phase 4).
//
// Supplies per-tenant daily weather for the demand forecasting engine:
// - Deterministic, seed-stable simulation (a given tenant + day always yields
//   the same conditions, so forecasts are reproducible and auditable).
// - Manual staff overrides are stored with source = "MANUAL" and are NEVER
//   overwritten by the simulator.
// - The provider is deliberately pluggable: swap `simulateWeatherDay()` with a
//   real weather-API adapter without touching the forecasting engine.

import { db } from "@/lib/db";
import { WEATHER_CONDITIONS, type WeatherCondition, type WeatherDayDTO } from "@/lib/types";

/* ------------------------------ day helpers ------------------------------ */

/** Local start-of-day (matches the analytics date helpers). */
export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Local YYYY-MM-DD key of a Date. */
export function dayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Strictly parses YYYY-MM-DD into a local start-of-day Date (null on error). */
export function parseDayKey(key: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  return date;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/* ------------------------------ condition metadata ------------------------------ */

/**
 * Demand-relevant metadata per condition:
 * - footfall   overall traffic multiplier for the café
 * - hotFactor  extra multiplier for HOT items (espresso, tea, ...)
 * - coldFactor extra multiplier for COLD items (iced drinks, smoothies, ...)
 */
export const WEATHER_META: Record<
  WeatherCondition,
  { footfall: number; hotFactor: number; coldFactor: number; icon: string }
> = {
  SUNNY: { footfall: 1.15, hotFactor: 0.9, coldFactor: 1.2, icon: "sun" },
  PARTLY_CLOUDY: { footfall: 1.05, hotFactor: 0.97, coldFactor: 1.05, icon: "cloud-sun" },
  CLOUDY: { footfall: 1.0, hotFactor: 1.02, coldFactor: 0.95, icon: "cloud" },
  WINDY: { footfall: 0.9, hotFactor: 1.05, coldFactor: 0.9, icon: "wind" },
  RAINY: { footfall: 0.85, hotFactor: 1.15, coldFactor: 0.75, icon: "cloud-rain" },
  STORM: { footfall: 0.55, hotFactor: 1.1, coldFactor: 0.7, icon: "cloud-lightning" },
};

export function isWeatherCondition(value: unknown): value is WeatherCondition {
  return typeof value === "string" && (WEATHER_CONDITIONS as readonly string[]).includes(value);
}

/* ------------------------------ deterministic simulation ------------------------------ */

/** Hash-based PRNG — the same (tenant, day) seed always produces the same weather. */
function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seasonal daytime high / overnight low baselines (temperate coastal climate). */
const SEASON_TEMPS: [high: number, low: number][] = [
  [17, 9], [18, 9], [20, 11], [21, 12], [23, 14], [25, 17],
  [27, 19], [28, 20], [27, 18], [24, 15], [20, 11], [18, 10],
];

/** Deterministic weather for one tenant-day: condition + temps from a stable seed. */
export function simulateWeatherDay(
  tenantId: string,
  date: Date
): { condition: WeatherCondition; tempHigh: number; tempLow: number } {
  const rng = seededRandom(`${tenantId}:${dayKey(date)}`);
  const [baseHigh, baseLow] = SEASON_TEMPS[date.getMonth()];

  const roll = rng();
  let condition: WeatherCondition;
  if (roll < 0.3) condition = "SUNNY";
  else if (roll < 0.55) condition = "PARTLY_CLOUDY";
  else if (roll < 0.75) condition = "CLOUDY";
  else if (roll < 0.9) condition = "RAINY";
  else if (roll < 0.95) condition = "WINDY";
  else condition = "STORM";

  return {
    condition,
    tempHigh: Math.round(baseHigh + (rng() * 6 - 3)),
    tempLow: Math.round(baseLow + (rng() * 4 - 2)),
  };
}

/**
 * Guarantees WeatherDay rows exist for the day offsets [fromOffset, toOffset]
 * around today. Missing rows are created from the simulator; existing rows
 * (including MANUAL overrides) are left untouched. Unique-constraint races
 * between concurrent requests are swallowed safely.
 */
export async function ensureWeatherCoverage(
  tenantId: string,
  fromOffset: number,
  toOffset: number
): Promise<void> {
  const today = startOfDay(new Date());
  for (let offset = fromOffset; offset <= toOffset; offset++) {
    const date = new Date(today);
    date.setDate(date.getDate() + offset);
    const existing = await db.weatherDay.findUnique({
      where: { tenantId_date: { tenantId, date } },
    });
    if (existing) continue;
    const sim = simulateWeatherDay(tenantId, date);
    await db.weatherDay
      .create({ data: { tenantId, date, ...sim, source: "SIMULATED" } })
      .catch(() => {
        // Concurrent coverage call already created the row — fine.
      });
  }
}

/** Maps a WeatherDay DB row to its DTO. */
export function toWeatherDayDTO(row: {
  date: Date;
  condition: string;
  tempHigh: number;
  tempLow: number;
  source: string;
}): WeatherDayDTO {
  return {
    date: dayKey(row.date),
    condition: (isWeatherCondition(row.condition) ? row.condition : "CLOUDY") as WeatherCondition,
    tempHigh: row.tempHigh,
    tempLow: row.tempLow,
    source: row.source === "MANUAL" ? "MANUAL" : "SIMULATED",
  };
}

/**
 * Item-level weather demand factor = footfall × temp-preference effect.
 * Heat waves boost COLD items; cold snaps boost HOT items. Clamped [0.35, 2.0].
 */
export function weatherFactor(
  condition: WeatherCondition,
  tempHigh: number,
  tempPreference: string
): number {
  const meta = WEATHER_META[condition] ?? WEATHER_META.CLOUDY;
  let itemFactor = 1;
  if (tempPreference === "HOT") itemFactor = meta.hotFactor;
  else if (tempPreference === "COLD") itemFactor = meta.coldFactor;
  if (tempHigh >= 34 && tempPreference === "COLD") itemFactor *= 1.15;
  if (tempHigh <= 12 && tempPreference === "HOT") itemFactor *= 1.1;
  return round3(Math.min(2.0, Math.max(0.35, meta.footfall * itemFactor)));
}
