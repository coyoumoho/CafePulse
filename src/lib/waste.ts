// CafePulse Phase 5 — Waste Tracking engine (SERVER-SIDE ONLY).
//
// Three cooperating engines, all tenant-scoped:
//
//   1. INTAKE + RECIPE-STANDARD ANALYSIS — a discard event arrives from a
//      kitchen scale (weight in grams), the POS (wrong order / return) or a
//      manual entry. The analyzer expands the discarded amount against the
//      item's recipe standard: the weight is divided by the recipe-derived
//      serving weight to get servings, then every recipe line is scaled into
//      an exact per-ingredient loss quantity and cost. Ingredient stock is
//      deducted and a WASTE stock movement is written.
//
//   2. PREP ADJUSTMENT ENGINE — compares over-prep waste (OVER_PREP + EXPIRED)
//      against sold demand over a 14-day window and recommends a tuned daily
//      prep level per item, with a persisted confidence score and estimated
//      daily saving (the Phase 4 forecast's suggestedPrep, when present, is
//      used as the "current" baseline so both smart modules stay in sync).
//
//   3. SURPLUS REPURPOSING ENGINE — detects ingredients whose stock outlives
//      their consumption rate (days-of-stock above threshold), picks the
//      recipe that consumes the surplus fastest and proposes a limited-time
//      "rescue special" priced to convert would-be waste into margin. Names
//      and descriptions are LLM-generated in ar/en/fr with deterministic
//      fallbacks; publishing copies the base recipe so orders keep deducting
//      the surplus ingredient.

import ZAI from "z-ai-web-dev-sdk";
import { db } from "@/lib/db";
import { round2 } from "@/lib/dto";
import { parseOrderItems } from "@/lib/dto";
import { getLatestForecastRun } from "@/lib/forecast";
import type { OrderItemSnapshot } from "@/lib/types";
import {
  OVER_PREP_WASTE_REASONS,
  WASTE_REASONS,
  WASTE_SHIFTS,
  WASTE_SOURCES,
  type IngredientLossLine,
  type LogWasteResponse,
  type PrepAdjustmentDTO,
  type SpecialCompositionLine,
  type SpecialSuggestionDTO,
  type WasteAnalysis,
  type WasteAnalytics,
  type WasteContextResponse,
  type WasteDayPoint,
  type WasteIngredientRow,
  type WasteItemRow,
  type WasteKpis,
  type WasteLogDTO,
  type WasteReason,
  type WasteReasonSlice,
  type WasteShift,
  type WasteShiftSlice,
  type WasteSource,
} from "@/lib/types";

/* ------------------------------ tuning constants ------------------------------ */

export const PREP_WINDOW_DAYS = 14;
export const SURPLUS_WINDOW_DAYS = 14;
export const SURPLUS_DAYS_THRESHOLD = 7; // stock covering more days than this = surplus
export const MIN_SURPLUS_VALUE = 2; // currency — below this a rescue isn't worth it
export const MAX_PREP_SUGGESTIONS = 12;
export const MAX_SPECIAL_SUGGESTIONS = 4;
export const MAX_ANALYTICS_DAYS = 90;

/* ------------------------------ shared helpers ------------------------------ */

function dayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function daysAgoDate(n: number): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - n);
  return d;
}

export function isWasteReason(v: string): v is WasteReason {
  return (WASTE_REASONS as readonly string[]).includes(v);
}

export function isWasteShift(v: string): v is WasteShift {
  return (WASTE_SHIFTS as readonly string[]).includes(v);
}

export function isWasteSource(v: string): v is WasteSource {
  return (WASTE_SOURCES as readonly string[]).includes(v);
}

/** Derives the shift from the current UTC hour when the client omits it. */
export function autoShift(now = new Date()): WasteShift {
  const h = now.getUTCHours();
  if (h < 11) return "MORNING";
  if (h < 17) return "AFTERNOON";
  return "EVENING";
}

/* ------------------------------ recipe index ------------------------------ */

export interface RecipeLineInfo {
  ingredientId: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  unit: string;
  unitCost: number;
  qty: number; // per serving
}

export interface RecipeItemInfo {
  menuItemId: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  price: number;
  imageUrl: string | null;
  available: boolean;
  unitCost: number | null;
  categoryName: string | null;
  lines: RecipeLineInfo[];
  /** Recipe-standard serving weight: Σ of g + ml quantities (1 ml ≈ 1 g). */
  servingWeightGrams: number | null;
  costPerServing: number;
}

/** Loads the tenant's menu items with recipe lines, serving weights and costs. */
export async function loadRecipeIndex(tenantId: string): Promise<RecipeItemInfo[]> {
  const [menuItems, recipeItems] = await Promise.all([
    db.menuItem.findMany({ where: { tenantId }, include: { category: true } }),
    db.recipeItem.findMany({
      where: { menuItem: { tenantId } },
      include: { ingredient: true },
    }),
  ]);

  const linesByItem = new Map<string, typeof recipeItems>();
  for (const line of recipeItems) {
    const bucket = linesByItem.get(line.menuItemId);
    if (bucket) bucket.push(line);
    else linesByItem.set(line.menuItemId, [line]);
  }

  return menuItems.map((item) => {
    const rawLines = linesByItem.get(item.id) ?? [];
    const lines: RecipeLineInfo[] = rawLines.map((l) => ({
      ingredientId: l.ingredientId,
      name: l.ingredient.name,
      nameAr: l.ingredient.nameAr,
      nameFr: l.ingredient.nameFr,
      unit: l.ingredient.unit,
      unitCost: l.ingredient.unitCost,
      qty: l.qty,
    }));
    const weighable = lines
      .filter((l) => l.unit === "g" || l.unit === "ml")
      .reduce((sum, l) => sum + l.qty, 0);
    const recipeCost = lines.reduce((sum, l) => sum + l.qty * l.unitCost, 0);
    return {
      menuItemId: item.id,
      name: item.name,
      nameAr: item.nameAr,
      nameFr: item.nameFr,
      price: item.price,
      imageUrl: item.imageUrl,
      available: item.available,
      unitCost: item.unitCost,
      categoryName: item.category?.name ?? null,
      lines,
      servingWeightGrams: weighable > 0 ? round2(weighable) : null,
      costPerServing: lines.length ? round2(recipeCost) : (item.unitCost ?? 0),
    };
  });
}

/* ------------------------------ intake: waste context ------------------------------ */

/** Everything the logging form needs: weighable menu items + raw ingredients. */
export async function buildWasteContext(tenantId: string): Promise<WasteContextResponse> {
  const [items, ingredients] = await Promise.all([
    loadRecipeIndex(tenantId),
    db.ingredient.findMany({ where: { tenantId }, orderBy: { name: "asc" } }),
  ]);

  return {
    items: items.map((i) => ({
      id: i.menuItemId,
      name: i.name,
      nameAr: i.nameAr,
      nameFr: i.nameFr,
      categoryName: i.categoryName,
      price: i.price,
      costPerServing: i.costPerServing,
      servingWeightGrams: i.servingWeightGrams,
      recipeLineCount: i.lines.length,
      imageUrl: i.imageUrl,
      available: i.available,
    })),
    ingredients: ingredients.map((g) => ({
      id: g.id,
      name: g.name,
      nameAr: g.nameAr,
      nameFr: g.nameFr,
      unit: g.unit,
      unitCost: g.unitCost,
      stockQty: g.stockQty,
    })),
  };
}

/* ------------------------------ recipe-standard analysis ------------------------------ */

/**
 * Expands a discarded menu-item amount against its recipe standard.
 * Exactly one of `weightGrams` (scale reading) / `servings` must drive the
 * computation; weight mode requires a weighable recipe (g + ml lines).
 */
export function analyzeMenuWaste(
  item: RecipeItemInfo,
  input: { weightGrams?: number; servings?: number }
): WasteAnalysis {
  const weight = input.weightGrams && input.weightGrams > 0 ? input.weightGrams : null;
  let servings = input.servings && input.servings > 0 ? input.servings : null;
  let method: "WEIGHT" | "SERVINGS" = "SERVINGS";

  if (weight != null) {
    if (!item.servingWeightGrams || item.servingWeightGrams <= 0) {
      // Caller must guard; defensive fallback keeps the function total.
      servings = servings ?? 1;
    } else {
      servings = weight / item.servingWeightGrams;
      method = "WEIGHT";
    }
  }
  if (servings == null) servings = 1;

  const lines: IngredientLossLine[] = item.lines.map((l) => {
    const qty = l.qty * servings!;
    return {
      ingredientId: l.ingredientId,
      name: l.name,
      nameAr: l.nameAr,
      nameFr: l.nameFr,
      unit: l.unit,
      qty: round2(qty),
      unitCost: l.unitCost,
      cost: round2(qty * l.unitCost),
      recipeQty: l.qty,
    };
  });

  const recipeCost = lines.reduce((sum, l) => sum + l.cost, 0);
  const fallbackCost = item.unitCost != null ? item.unitCost * servings : 0;
  const estimatedCost = lines.length ? round2(recipeCost) : round2(fallbackCost);

  return {
    kind: "MENU_ITEM",
    servings: round2(servings),
    servingWeightGrams: item.servingWeightGrams,
    measuredWeightGrams: weight,
    method,
    lines,
    estimatedCost,
    costConfigured: lines.length > 0 || item.unitCost != null,
  };
}

/** Raw-ingredient discard (expired milk, spoiled fruit…): qty is in the ingredient's unit. */
export function analyzeIngredientWaste(
  ingredient: {
    id: string;
    name: string;
    nameAr: string | null;
    nameFr: string | null;
    unit: string;
    unitCost: number;
  },
  qty: number
): WasteAnalysis {
  const line: IngredientLossLine = {
    ingredientId: ingredient.id,
    name: ingredient.name,
    nameAr: ingredient.nameAr,
    nameFr: ingredient.nameFr,
    unit: ingredient.unit,
    qty: round2(qty),
    unitCost: ingredient.unitCost,
    cost: round2(qty * ingredient.unitCost),
    recipeQty: qty,
  };
  return {
    kind: "INGREDIENT",
    servings: round2(qty),
    servingWeightGrams: null,
    measuredWeightGrams: ingredient.unit === "g" || ingredient.unit === "ml" ? round2(qty) : null,
    method: "SERVINGS",
    lines: [line],
    estimatedCost: line.cost,
    costConfigured: true,
  };
}

/* ------------------------------ waste event logging ------------------------------ */

export interface LogWasteInput {
  kind: "MENU_ITEM" | "INGREDIENT";
  menuItemId?: string;
  ingredientId?: string;
  weightGrams?: number;
  servings?: number;
  source: WasteSource;
  reason: WasteReason;
  shift?: WasteShift;
  note?: string | null;
}

interface IngredientRowLike {
  id: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  unit: string;
  unitCost: number;
}

function toWasteLogDTO(row: {
  id: string;
  kind: string;
  menuItemId: string | null;
  itemName: string;
  ingredientId: string | null;
  ingredientName: string | null;
  source: string;
  reason: string;
  shift: string;
  weightGrams: number | null;
  servings: number;
  method: string;
  estimatedCost: number;
  note: string | null;
  actorName: string;
  createdAt: Date;
  ingredientLossJson: string;
}): WasteLogDTO {
  let lossLines: IngredientLossLine[] = [];
  try {
    const parsed = JSON.parse(row.ingredientLossJson) as unknown;
    if (Array.isArray(parsed)) lossLines = parsed as IngredientLossLine[];
  } catch {
    lossLines = [];
  }
  return {
    id: row.id,
    kind: row.kind === "INGREDIENT" ? "INGREDIENT" : "MENU_ITEM",
    menuItemId: row.menuItemId,
    itemName: row.itemName,
    ingredientId: row.ingredientId,
    ingredientName: row.ingredientName,
    source: row.source as WasteLogDTO["source"],
    reason: row.reason as WasteLogDTO["reason"],
    shift: row.shift as WasteLogDTO["shift"],
    weightGrams: row.weightGrams,
    servings: row.servings,
    method: row.method === "WEIGHT" ? "WEIGHT" : "SERVINGS",
    estimatedCost: row.estimatedCost,
    note: row.note,
    actorName: row.actorName,
    createdAt: row.createdAt.toISOString(),
    lossLines,
  };
}

/**
 * Full intake pipeline: analyze against the recipe standard, persist the log,
 * deduct ingredient stock and write WASTE stock movements. Returns the DTO,
 * the analysis and the stock impact for instant UI feedback.
 */
export async function logWasteEvent(
  tenantId: string,
  actorName: string,
  input: LogWasteInput
): Promise<LogWasteResponse | { error: string }> {
  const shift = input.shift ?? autoShift();
  const note = input.note?.trim() ? input.note.trim().slice(0, 280) : null;

  if (input.kind === "MENU_ITEM") {
    if (!input.menuItemId) return { error: "menuItemId is required for menu-item waste." };
    const index = await loadRecipeIndex(tenantId);
    const item = index.find((i) => i.menuItemId === input.menuItemId);
    if (!item) return { error: "Menu item not found in this café." };

    const wantsWeight = input.weightGrams != null && input.weightGrams > 0;
    if (wantsWeight && !item.servingWeightGrams) {
      return {
        error: `“${item.name}” has no weighable recipe standard (g/ml lines). Log it by servings instead.`,
      };
    }
    if (!wantsWeight && !(input.servings && input.servings > 0)) {
      return { error: "Provide a scale weight or a number of servings." };
    }

    const analysis = analyzeMenuWaste(item, {
      weightGrams: wantsWeight ? input.weightGrams : undefined,
      servings: wantsWeight ? undefined : input.servings,
    });

    const created = await db.wasteLog.create({
      data: {
        tenantId,
        kind: "MENU_ITEM",
        menuItemId: item.menuItemId,
        itemName: item.name,
        source: input.source,
        reason: input.reason,
        shift,
        weightGrams: wantsWeight ? round2(input.weightGrams!) : null,
        servings: analysis.servings,
        method: analysis.method,
        ingredientLossJson: JSON.stringify(analysis.lines),
        estimatedCost: analysis.estimatedCost,
        note,
        actorName,
      },
    });

    // Deduct ingredient stock + WASTE movements (recipe-driven).
    const stockImpact: { ingredientId: string; name: string; delta: number }[] = [];
    for (const line of analysis.lines) {
      const delta = -line.qty;
      if (delta === 0) continue;
      await db.ingredient.update({
        where: { id: line.ingredientId },
        data: { stockQty: { decrement: line.qty } },
      });
      await db.stockMovement.create({
        data: {
          tenantId,
          ingredientId: line.ingredientId,
          delta: round2(delta),
          reason: "WASTE",
          note: `Waste: ${item.name} ×${analysis.servings} (${input.reason})`,
          actorName,
        },
      });
      stockImpact.push({ ingredientId: line.ingredientId, name: line.name, delta: round2(delta) });
    }

    return {
      log: toWasteLogDTO(created),
      analysis,
      stockImpact,
    };
  }

  // Raw ingredient waste
  if (!input.ingredientId) return { error: "ingredientId is required for ingredient waste." };
  const ingredient = await db.ingredient.findFirst({
    where: { id: input.ingredientId, tenantId },
  });
  if (!ingredient) return { error: "Ingredient not found in this café." };

  const weighable = ingredient.unit === "g" || ingredient.unit === "ml";
  const byWeight = weighable && input.weightGrams != null && input.weightGrams > 0;
  const qty = byWeight
    ? input.weightGrams!
    : input.servings != null && input.servings > 0
      ? input.servings
      : null;
  if (qty == null) {
    return {
      error: weighable
        ? "Provide the discarded weight (g/ml) or quantity."
        : `Provide the discarded quantity (${ingredient.unit}).`,
    };
  }

  const analysis = analyzeIngredientWaste(ingredient, qty);
  const created = await db.wasteLog.create({
    data: {
      tenantId,
      kind: "INGREDIENT",
      itemName: ingredient.name,
      ingredientId: ingredient.id,
      ingredientName: ingredient.name,
      source: input.source,
      reason: input.reason,
      shift,
      weightGrams: byWeight ? round2(qty) : null,
      servings: round2(qty),
      method: byWeight ? "WEIGHT" : "SERVINGS",
      ingredientLossJson: JSON.stringify(analysis.lines),
      estimatedCost: analysis.estimatedCost,
      note,
      actorName,
    },
  });

  await db.ingredient.update({
    where: { id: ingredient.id },
    data: { stockQty: { decrement: qty } },
  });
  await db.stockMovement.create({
    data: {
      tenantId,
      ingredientId: ingredient.id,
      delta: round2(-qty),
      reason: "WASTE",
      note: `Waste: ${ingredient.name} (${input.reason})`,
      actorName,
    },
  });

  return {
    log: toWasteLogDTO(created),
    analysis,
    stockImpact: [{ ingredientId: ingredient.id, name: ingredient.name, delta: round2(-qty) }],
  };
}

/* ------------------------------ analytics ------------------------------ */

/** Aggregated waste analytics for the last `days` days (tenant-scoped). */
export async function getWasteAnalytics(tenantId: string, days: number): Promise<WasteAnalytics> {
  const windowDays = Math.max(1, Math.min(days, MAX_ANALYTICS_DAYS));
  const from = daysAgoDate(windowDays - 1);
  const to = new Date();

  const [tenant, logs] = await Promise.all([
    db.tenant.findUnique({ where: { id: tenantId } }),
    db.wasteLog.findMany({
      where: { tenantId, createdAt: { gte: from, lte: to } },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const todayKey = dayKey(new Date());
  let totalCost = 0;
  let totalServings = 0;
  let todayCost = 0;
  let recoverableCost = 0;

  const seriesMap = new Map<string, { cost: number; servings: number }>();
  const reasonMap = new Map<string, { cost: number; servings: number; count: number }>();
  const shiftMap = new Map<string, { cost: number; count: number }>();
  const itemMap = new Map<string, WasteItemRow>();
  const ingredientMap = new Map<string, WasteIngredientRow>();

  // Pre-fill the day series so short windows still render a continuous axis.
  const dayKeys: string[] = [];
  for (let i = windowDays - 1; i >= 0; i--) {
    const key = dayKey(daysAgoDate(i));
    dayKeys.push(key);
    seriesMap.set(key, { cost: 0, servings: 0 });
  }

  for (const log of logs) {
    totalCost += log.estimatedCost;
    totalServings += log.servings;
    if (dayKey(log.createdAt) === todayKey) todayCost += log.estimatedCost;
    if ((OVER_PREP_WASTE_REASONS as readonly string[]).includes(log.reason)) {
      recoverableCost += log.estimatedCost;
    }

    const key = dayKey(log.createdAt);
    const day = seriesMap.get(key);
    if (day) {
      day.cost = round2(day.cost + log.estimatedCost);
      day.servings = round2(day.servings + log.servings);
    }

    const reason = reasonMap.get(log.reason) ?? { cost: 0, servings: 0, count: 0 };
    reason.cost = round2(reason.cost + log.estimatedCost);
    reason.servings = round2(reason.servings + log.servings);
    reason.count += 1;
    reasonMap.set(log.reason, reason);

    const shift = shiftMap.get(log.shift) ?? { cost: 0, count: 0 };
    shift.cost = round2(shift.cost + log.estimatedCost);
    shift.count += 1;
    shiftMap.set(log.shift, shift);

    if (log.kind === "MENU_ITEM") {
      const item = itemMap.get(log.itemName) ?? {
        menuItemId: log.menuItemId,
        name: log.itemName,
        cost: 0,
        servings: 0,
        count: 0,
      };
      item.cost = round2(item.cost + log.estimatedCost);
      item.servings = round2(item.servings + log.servings);
      item.count += 1;
      itemMap.set(log.itemName, item);
    }

    // Ingredient-level loss from the persisted analysis snapshot.
    try {
      const parsed = JSON.parse(log.ingredientLossJson) as IngredientLossLine[];
      if (Array.isArray(parsed)) {
        for (const line of parsed) {
          const row =
            ingredientMap.get(line.ingredientId) ??
            ({
              ingredientId: line.ingredientId,
              name: line.name,
              nameAr: line.nameAr,
              nameFr: line.nameFr,
              unit: line.unit,
              qty: 0,
              cost: 0,
            } satisfies WasteIngredientRow);
          row.qty = round2(row.qty + line.qty);
          row.cost = round2(row.cost + line.cost);
          ingredientMap.set(line.ingredientId, row);
        }
      }
    } catch {
      // corrupt snapshot — skip the loss breakdown for this log
    }
  }

  const byItem = [...itemMap.values()].sort((a, b) => b.cost - a.cost).slice(0, 8);
  const worst = byItem[0] ?? null;

  const kpis: WasteKpis = {
    totalCost: round2(totalCost),
    totalServings: round2(totalServings),
    logCount: logs.length,
    todayCost: round2(todayCost),
    recoverableCost: round2(recoverableCost),
    costPerDay: round2(totalCost / windowDays),
    worstItemName: worst?.name ?? null,
    worstItemCost: worst?.cost ?? 0,
  };

  const series: WasteDayPoint[] = dayKeys.map((key) => ({
    date: key,
    label: key.slice(5), // MM-DD
    cost: seriesMap.get(key)?.cost ?? 0,
    servings: seriesMap.get(key)?.servings ?? 0,
  }));

  const byReason: WasteReasonSlice[] = [...reasonMap.entries()]
    .map(([reason, v]) => ({ reason: reason as WasteReason, ...v }))
    .sort((a, b) => b.cost - a.cost);

  const byShift: WasteShiftSlice[] = WASTE_SHIFTS.map((shift) => ({
    shift,
    cost: shiftMap.get(shift)?.cost ?? 0,
    count: shiftMap.get(shift)?.count ?? 0,
  }));

  const byIngredient = [...ingredientMap.values()].sort((a, b) => b.cost - a.cost).slice(0, 8);

  return {
    range: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), days: windowDays },
    currency: tenant?.currency ?? "USD",
    kpis,
    series,
    byReason,
    byShift,
    byItem,
    byIngredient,
    recentLogs: logs.slice(0, 12).map(toWasteLogDTO),
  };
}

/* ------------------------------ prep adjustment engine ------------------------------ */

function toPrepDTO(row: {
  id: string;
  menuItemId: string;
  itemName: string;
  nameAr: string | null;
  nameFr: string | null;
  currentPrep: number;
  suggestedPrep: number;
  demandAvg: number;
  soldQty: number;
  wasteQty: number;
  overPrepWasteQty: number;
  windowDays: number;
  dailySaving: number;
  confidence: number;
  status: string;
  createdAt: Date;
}): PrepAdjustmentDTO {
  return {
    id: row.id,
    menuItemId: row.menuItemId,
    itemName: row.itemName,
    nameAr: row.nameAr,
    nameFr: row.nameFr,
    currentPrep: row.currentPrep,
    suggestedPrep: row.suggestedPrep,
    delta: row.suggestedPrep - row.currentPrep,
    demandAvg: row.demandAvg,
    soldQty: row.soldQty,
    wasteQty: row.wasteQty,
    overPrepWasteQty: row.overPrepWasteQty,
    windowDays: row.windowDays,
    dailySaving: row.dailySaving,
    confidence: row.confidence,
    status: row.status as PrepAdjustmentDTO["status"],
    createdAt: row.createdAt.toISOString(),
  };
}

interface PrepItemStats {
  soldQty: number;
  saleDays: Set<string>;
}

/**
 * Runs the prep-adjustment analysis over the last PREP_WINDOW_DAYS days:
 * items with material over-prep waste get a lowered prep recommendation with
 * a persisted confidence score and daily cost saving. Replaces all PENDING
 * rows (ACCEPTED / DISMISSED history is kept).
 */
export async function runPrepAnalysis(tenantId: string): Promise<PrepAdjustmentDTO[]> {
  const from = daysAgoDate(PREP_WINDOW_DAYS - 1);

  const [index, orders, wasteLogs, forecast] = await Promise.all([
    loadRecipeIndex(tenantId),
    db.order.findMany({
      where: { tenantId, createdAt: { gte: from }, status: { not: "CANCELLED" } },
      select: { createdAt: true, itemsJson: true },
    }),
    db.wasteLog.findMany({
      where: { tenantId, kind: "MENU_ITEM", createdAt: { gte: from } },
      select: { menuItemId: true, servings: true, reason: true },
    }),
    getLatestForecastRun(tenantId),
  ]);

  // Sold quantity + distinct sale days per item (snapshot lines, by id or name).
  const stats = new Map<string, PrepItemStats>();
  const byId = new Map(index.map((i) => [i.menuItemId, i]));
  const byName = new Map(index.map((i) => [i.name.trim().toLowerCase(), i]));
  for (const order of orders) {
    const lines: OrderItemSnapshot[] = parseOrderItems(order.itemsJson);
    const day = dayKey(order.createdAt);
    for (const line of lines) {
      const item =
        (line.menuItemId ? byId.get(line.menuItemId) : undefined) ??
        byName.get(line.name.trim().toLowerCase());
      if (!item) continue;
      const s = stats.get(item.menuItemId) ?? { soldQty: 0, saleDays: new Set<string>() };
      s.soldQty += line.qty;
      s.saleDays.add(day);
      stats.set(item.menuItemId, s);
    }
  }

  // Waste per item (all reasons + over-prep subset).
  const waste = new Map<string, { qty: number; overPrep: number }>();
  for (const log of wasteLogs) {
    if (!log.menuItemId) continue;
    const w = waste.get(log.menuItemId) ?? { qty: 0, overPrep: 0 };
    const servings = Math.round(log.servings);
    w.qty += servings;
    if ((OVER_PREP_WASTE_REASONS as readonly string[]).includes(log.reason)) w.overPrep += servings;
    waste.set(log.menuItemId, w);
  }

  // Phase 4 forecast as the "current prep" baseline when available.
  const forecastPrep = new Map<string, number>();
  if (forecast) {
    for (const item of forecast.items) {
      const tomorrow = item.perDay[0]?.suggestedPrep;
      if (tomorrow != null) forecastPrep.set(item.menuItemId, tomorrow);
    }
  }

  interface Candidate {
    item: RecipeItemInfo;
    currentPrep: number;
    suggestedPrep: number;
    demandAvg: number;
    soldQty: number;
    wasteQty: number;
    overPrepWasteQty: number;
    excessShare: number;
    confidence: number;
    dailySaving: number;
  }
  const candidates: Candidate[] = [];

  for (const item of index) {
    const s = stats.get(item.menuItemId);
    const w = waste.get(item.menuItemId) ?? { qty: 0, overPrep: 0 };
    const soldQty = s?.soldQty ?? 0;
    if (soldQty < 5 || w.overPrep < 2) continue; // not enough signal / no actionable excess

    const demandAvg = soldQty / PREP_WINDOW_DAYS;
    const inferredPrep = Math.ceil((soldQty + w.overPrep) / PREP_WINDOW_DAYS);
    const fp = forecastPrep.get(item.menuItemId);
    const currentPrep = fp != null ? Math.max(fp, inferredPrep) : inferredPrep;

    const totalThroughput = soldQty + w.overPrep;
    const excessShare = totalThroughput > 0 ? w.overPrep / totalThroughput : 0;

    // Safety buffer shrinks linearly: full +15% when excess ≤ 0% of throughput,
    // down to +0% once excess reaches 25%.
    const buffer = 0.15 * (1 - Math.min(excessShare / 0.25, 1));
    const suggestedPrep = Math.max(1, Math.ceil(demandAvg * (1 + buffer)));
    if (currentPrep - suggestedPrep < 1) continue; // nothing material to cut

    const saleDays = s?.saleDays.size ?? 0;
    const confidence = Math.min(
      0.95,
      0.4 + 0.4 * Math.min(1, soldQty / 60) + 0.15 * Math.min(1, saleDays / 10)
    );
    const dailySaving = round2((currentPrep - suggestedPrep) * item.costPerServing);

    candidates.push({
      item,
      currentPrep,
      suggestedPrep,
      demandAvg: round2(demandAvg),
      soldQty,
      wasteQty: w.qty,
      overPrepWasteQty: w.overPrep,
      excessShare,
      confidence: round2(confidence),
      dailySaving,
    });
  }

  candidates.sort((a, b) => b.dailySaving - a.dailySaving);
  const top = candidates.slice(0, MAX_PREP_SUGGESTIONS);

  // Replace PENDING rows with this run (history is preserved).
  await db.prepAdjustment.deleteMany({ where: { tenantId, status: "PENDING" } });
  const rows = await Promise.all(
    top.map((c) =>
      db.prepAdjustment.create({
        data: {
          tenantId,
          menuItemId: c.item.menuItemId,
          itemName: c.item.name,
          currentPrep: c.currentPrep,
          suggestedPrep: c.suggestedPrep,
          demandAvg: c.demandAvg,
          soldQty: c.soldQty,
          wasteQty: c.wasteQty,
          overPrepWasteQty: c.overPrepWasteQty,
          windowDays: PREP_WINDOW_DAYS,
          dailySaving: c.dailySaving,
          confidence: c.confidence,
          status: "PENDING",
        },
      })
    )
  );

  // nameAr/nameFr are not stored on the row — enrich from the live menu.
  return rows.map((row) => {
    const info = byId.get(row.menuItemId);
    return toPrepDTO({
      ...row,
      nameAr: info?.nameAr ?? null,
      nameFr: info?.nameFr ?? null,
    });
  });
}

/** Lists suggestions: current PENDING set + decided history (newest first). */
export async function listPrepAdjustments(tenantId: string): Promise<{
  pending: PrepAdjustmentDTO[];
  history: PrepAdjustmentDTO[];
}> {
  const [rows, index] = await Promise.all([
    db.prepAdjustment.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } }),
    loadRecipeIndex(tenantId),
  ]);
  const byId = new Map(index.map((i) => [i.menuItemId, i]));
  const all = rows.map((row) =>
    toPrepDTO({
      ...row,
      nameAr: byId.get(row.menuItemId)?.nameAr ?? null,
      nameFr: byId.get(row.menuItemId)?.nameFr ?? null,
    })
  );
  return {
    pending: all.filter((s) => s.status === "PENDING"),
    history: all.filter((s) => s.status !== "PENDING").slice(0, 24),
  };
}

/* ------------------------------ surplus repurposing engine ------------------------------ */

function toSpecialDTO(row: {
  id: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  description: string;
  descriptionAr: string | null;
  descriptionFr: string | null;
  baseMenuItemId: string | null;
  baseItemName: string;
  surplusIngredientId: string;
  surplusIngredientName: string;
  surplusQty: number;
  servingsFromSurplus: number;
  compositionJson: string;
  estimatedCost: number;
  suggestedPrice: number;
  marginPct: number;
  potentialRecovery: number;
  confidence: number;
  source: string;
  status: string;
  publishedMenuItemId: string | null;
  createdAt: Date;
}): SpecialSuggestionDTO {
  let composition: SpecialCompositionLine[] = [];
  try {
    const parsed = JSON.parse(row.compositionJson) as unknown;
    if (Array.isArray(parsed)) composition = parsed as SpecialCompositionLine[];
  } catch {
    composition = [];
  }
  return {
    id: row.id,
    name: row.name,
    nameAr: row.nameAr,
    nameFr: row.nameFr,
    description: row.description,
    descriptionAr: row.descriptionAr,
    descriptionFr: row.descriptionFr,
    baseMenuItemId: row.baseMenuItemId,
    baseItemName: row.baseItemName,
    surplusIngredientId: row.surplusIngredientId,
    surplusIngredientName: row.surplusIngredientName,
    surplusQty: row.surplusQty,
    servingsFromSurplus: row.servingsFromSurplus,
    composition,
    estimatedCost: row.estimatedCost,
    suggestedPrice: row.suggestedPrice,
    marginPct: row.marginPct,
    potentialRecovery: row.potentialRecovery,
    confidence: row.confidence,
    source: row.source === "RULE" ? "RULE" : "AI",
    status: row.status as SpecialSuggestionDTO["status"],
    publishedMenuItemId: row.publishedMenuItemId,
    createdAt: row.createdAt.toISOString(),
  };
}

interface SurplusCandidate {
  ingredient: { id: string; name: string; unit: string; unitCost: number; stockQty: number };
  surplusQty: number;
  daysOfStock: number | null;
  surplusValue: number;
  baseItem: RecipeItemInfo;
  recipeQty: number; // of the surplus ingredient in the base recipe
  baseDailySold: number;
  servingsFromSurplus: number;
}

/**
 * Detects surplus ingredients (stock outliving consumption) and picks, for
 * each, the recipe that burns the surplus fastest.
 */
async function buildSurplusCandidates(tenantId: string): Promise<SurplusCandidate[]> {
  const from = daysAgoDate(SURPLUS_WINDOW_DAYS - 1);
  const [index, ingredients, orders] = await Promise.all([
    loadRecipeIndex(tenantId),
    db.ingredient.findMany({ where: { tenantId } }),
    db.order.findMany({
      where: { tenantId, createdAt: { gte: from }, status: { not: "CANCELLED" } },
      select: { itemsJson: true },
    }),
  ]);

  // Daily sold qty per menu item over the window.
  const soldByItem = new Map<string, number>();
  const byId = new Map(index.map((i) => [i.menuItemId, i]));
  const byName = new Map(index.map((i) => [i.name.trim().toLowerCase(), i]));
  for (const order of orders) {
    for (const line of parseOrderItems(order.itemsJson)) {
      const item =
        (line.menuItemId ? byId.get(line.menuItemId) : undefined) ??
        byName.get(line.name.trim().toLowerCase());
      if (!item) continue;
      soldByItem.set(item.menuItemId, (soldByItem.get(item.menuItemId) ?? 0) + line.qty);
    }
  }
  const dailySold = (menuItemId: string) => (soldByItem.get(menuItemId) ?? 0) / SURPLUS_WINDOW_DAYS;

  // Daily consumption per ingredient = Σ (item daily sold × recipe qty).
  const usagePerDay = new Map<string, number>();
  const recipeUsers = new Map<string, RecipeItemInfo[]>();
  for (const item of index) {
    for (const line of item.lines) {
      usagePerDay.set(
        line.ingredientId,
        (usagePerDay.get(line.ingredientId) ?? 0) + dailySold(item.menuItemId) * line.qty
      );
      const users = recipeUsers.get(line.ingredientId) ?? [];
      users.push(item);
      recipeUsers.set(line.ingredientId, users);
    }
  }

  const candidates: SurplusCandidate[] = [];
  for (const ingredient of ingredients) {
    const users = recipeUsers.get(ingredient.id) ?? [];
    if (!users.length) continue; // unused ingredients can't be repurposed via recipes
    const use = usagePerDay.get(ingredient.id) ?? 0;
    const surplusQty = use > 0
      ? ingredient.stockQty - use * SURPLUS_DAYS_THRESHOLD
      : ingredient.stockQty; // no consumption at all → everything is surplus
    if (surplusQty <= 0) continue;
    const surplusValue = round2(surplusQty * ingredient.unitCost);
    if (surplusValue < MIN_SURPLUS_VALUE) continue;

    // Base item: the recipe consuming the most of this ingredient per day.
    let base: { item: RecipeItemInfo; qty: number; rate: number } | null = null;
    for (const item of users) {
      const line = item.lines.find((l) => l.ingredientId === ingredient.id);
      if (!line || line.qty <= 0) continue;
      const rate = dailySold(item.menuItemId) * line.qty;
      if (!base || rate > base.rate || (rate === base.rate && line.qty > base.qty)) {
        base = { item, qty: line.qty, rate };
      }
    }
    if (!base) continue;

    candidates.push({
      ingredient: {
        id: ingredient.id,
        name: ingredient.name,
        unit: ingredient.unit,
        unitCost: ingredient.unitCost,
        stockQty: ingredient.stockQty,
      },
      surplusQty: round2(surplusQty),
      daysOfStock: use > 0 ? round2(ingredient.stockQty / use) : null,
      surplusValue,
      baseItem: base.item,
      recipeQty: base.qty,
      baseDailySold: round2(dailySold(base.item.menuItemId)),
      servingsFromSurplus: round2(surplusQty / base.qty),
    });
  }

  candidates.sort((a, b) => b.surplusValue - a.surplusValue);
  return candidates.slice(0, MAX_SPECIAL_SUGGESTIONS);
}

/** Deterministic trilingual fallback naming when the LLM is unavailable. */
function fallbackNaming(c: SurplusCandidate, price: number): {
  name: string;
  nameAr: string;
  nameFr: string;
  description: string;
  descriptionAr: string;
  descriptionFr: string;
} {
  return {
    name: `${c.baseItem.name} Rescue Special`,
    nameAr: `عرض إنقاذ ${c.baseItem.nameAr ?? c.baseItem.name}`,
    nameFr: `Spécial Rescue ${c.baseItem.nameFr ?? c.baseItem.name}`,
    description: `Limited-time special built on our ${c.baseItem.name} recipe to use up fresh ${c.ingredient.name} stock before it turns — same taste, kinder price (${price}).`,
    descriptionAr: `عرض لفترة محدودة مبني على وصفة ${c.baseItem.nameAr ?? c.baseItem.name} لاستهلاك مخزون ${c.ingredient.name} الطازج قبل فساده — نفس المذاق وسعر ألطف.`,
    descriptionFr: `Spécial à durée limitée inspiré de notre ${c.baseItem.nameFr ?? c.baseItem.name}, pour écouler le stock frais de ${c.ingredient.name} avant péremption — même goût, prix plus doux.`,
  };
}

/** One LLM round-trip naming every candidate (falls back per-candidate on failure). */
async function aiNaming(
  cafeName: string,
  currency: string,
  candidates: SurplusCandidate[],
  prices: number[]
): Promise<Map<string, Awaited<ReturnType<typeof fallbackNaming>>>> {
  const result = new Map<string, ReturnType<typeof fallbackNaming>>();
  try {
    const zai = await ZAI.create();
    const payload = candidates.map((c, i) => ({
      surplusIngredient: c.ingredient.name,
      surplusQty: `${c.surplusQty} ${c.ingredient.unit}`,
      baseRecipe: c.baseItem.name,
      specialPrice: `${prices[i]} ${currency}`,
      cafeName,
    }));
    const completion = await zai.chat.completions.create({
      messages: [
        {
          role: "assistant",
          content:
            "You are a café menu copywriter creating anti-waste 'rescue specials'. For each JSON candidate, invent ONE appealing limited-time special name (max 5 words, mention or evoke the base recipe, never the word 'waste' or 'surplus') and a 1-sentence appetizing description (max 22 words) that subtly frames it as fresh and limited. Return ONLY a JSON array, one object per candidate in the same order, each with keys: name, nameAr, nameFr, description, descriptionAr, descriptionFr (Arabic and French must be natural, fluent translations). No markdown fences.",
        },
        { role: "user", content: JSON.stringify(payload) },
      ],
      thinking: { type: "disabled" },
    });
    const raw = completion.choices[0]?.message?.content?.trim() ?? "";
    const cleaned = raw.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    const parsed = JSON.parse(cleaned) as unknown;
    if (!Array.isArray(parsed)) throw new Error("not an array");
    candidates.forEach((c, i) => {
      const entry = parsed[i] as Record<string, unknown> | undefined;
      const str = (v: unknown, max = 120) =>
        typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
      const fb = fallbackNaming(c, prices[i]);
      result.set(c.ingredient.id, {
        name: str(entry?.name, 60) ?? fb.name,
        nameAr: str(entry?.nameAr, 60) ?? fb.nameAr,
        nameFr: str(entry?.nameFr, 60) ?? fb.nameFr,
        description: str(entry?.description) ?? fb.description,
        descriptionAr: str(entry?.descriptionAr) ?? fb.descriptionAr,
        descriptionFr: str(entry?.descriptionFr) ?? fb.descriptionFr,
      });
    });
  } catch (err) {
    console.error("[waste] AI naming failed, using deterministic fallbacks", err);
  }
  return result;
}

/**
 * Generates surplus-rescue special suggestions: detect surplus, price the
 * special to recover cost plus margin, name it with the LLM (fallback to
 * templates) and persist PENDING rows. Replaces previous PENDING rows.
 */
export async function generateSpecialSuggestions(tenantId: string): Promise<SpecialSuggestionDTO[]> {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) return [];
  const candidates = await buildSurplusCandidates(tenantId);
  if (!candidates.length) return [];

  // Pricing: cover cost ×1.4 or 80% of the base price, whichever is higher,
  // but never exceed the base price (a special must look like a deal).
  const priced = candidates.map((c) => {
    const cost = c.baseItem.costPerServing;
    const price = Math.min(
      c.baseItem.price,
      round2(Math.max(cost * 1.4, c.baseItem.price * 0.8))
    );
    return { c, cost, price };
  });

  const naming = await aiNaming(tenant.name, tenant.currency, candidates, priced.map((p) => p.price));

  await db.specialSuggestion.deleteMany({ where: { tenantId, status: "PENDING" } });

  const rows: Awaited<ReturnType<typeof db.specialSuggestion.create>>[] = [];
  for (const { c, cost, price } of priced) {
    const marginPct = price > 0 ? round2(((price - cost) / price) * 100) : 0;
    const confidence = Math.min(
      0.92,
      0.45 + 0.1 * Math.min(1, c.baseDailySold / 10) + 0.15 * Math.min(1, c.surplusValue / 25)
    );
    const names = naming.get(c.ingredient.id) ?? fallbackNaming(c, price);
    const composition: SpecialCompositionLine[] = c.baseItem.lines.map((l) => ({
      ingredientId: l.ingredientId,
      name: l.name,
      unit: l.unit,
      qty: l.qty,
      unitCost: l.unitCost,
      cost: round2(l.qty * l.unitCost),
    }));

    rows.push(
      await db.specialSuggestion.create({
        data: {
          tenantId,
          name: names.name,
          nameAr: names.nameAr,
          nameFr: names.nameFr,
          description: names.description,
          descriptionAr: names.descriptionAr,
          descriptionFr: names.descriptionFr,
          baseMenuItemId: c.baseItem.menuItemId,
          baseItemName: c.baseItem.name,
          surplusIngredientId: c.ingredient.id,
          surplusIngredientName: c.ingredient.name,
          surplusQty: c.surplusQty,
          servingsFromSurplus: Math.max(1, Math.floor(c.servingsFromSurplus)),
          compositionJson: JSON.stringify(composition),
          estimatedCost: cost,
          suggestedPrice: price,
          marginPct,
          potentialRecovery: round2(c.surplusValue),
          confidence: round2(confidence),
          source: naming.has(c.ingredient.id) ? "AI" : "RULE",
          status: "PENDING",
        },
      })
    );
  }

  return rows.map(toSpecialDTO);
}

/** Lists suggestions: current PENDING set + decided history (newest first). */
export async function listSpecialSuggestions(tenantId: string): Promise<{
  pending: SpecialSuggestionDTO[];
  history: SpecialSuggestionDTO[];
}> {
  const rows = await db.specialSuggestion.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
  });
  const all = rows.map(toSpecialDTO);
  return {
    pending: all.filter((s) => s.status === "PENDING"),
    history: all.filter((s) => s.status !== "PENDING").slice(0, 24),
  };
}

/**
 * Publishes a suggestion to the REAL menu: creates/ reuses a "Specials"
 * category, adds the menu item at the suggested price (with the copied
 * recipe so live orders keep deducting the surplus ingredient) and marks
 * the suggestion PUBLISHED.
 */
export async function publishSpecial(
  tenantId: string,
  suggestionId: string
): Promise<{ menuItemId: string } | { error: string }> {
  const suggestion = await db.specialSuggestion.findFirst({
    where: { id: suggestionId, tenantId },
  });
  if (!suggestion) return { error: "Suggestion not found." };
  if (suggestion.status !== "PENDING") {
    return { error: "This suggestion has already been handled." };
  }

  let specialsCategory = await db.category.findFirst({
    where: { tenantId, name: "Specials" },
  });
  if (!specialsCategory) {
    const count = await db.category.count({ where: { tenantId } });
    specialsCategory = await db.category.create({
      data: {
        tenantId,
        name: "Specials",
        nameAr: "العروض الخاصة",
        nameFr: "Spécialités",
        sortOrder: 90 + count,
      },
    });
  }

  const baseItem = suggestion.baseMenuItemId
    ? await db.menuItem.findUnique({ where: { id: suggestion.baseMenuItemId } })
    : null;

  const created = await db.menuItem.create({
    data: {
      tenantId,
      categoryId: specialsCategory.id,
      name: suggestion.name,
      nameAr: suggestion.nameAr,
      nameFr: suggestion.nameFr,
      description: suggestion.description,
      descriptionAr: suggestion.descriptionAr,
      descriptionFr: suggestion.descriptionFr,
      price: suggestion.suggestedPrice,
      unitCost: suggestion.estimatedCost, // keeps margin analytics accurate
      imageUrl: baseItem?.imageUrl ?? null,
      available: true,
      sortOrder: 0,
      tempPreference: baseItem?.tempPreference ?? "NEUTRAL",
    },
  });

  // Copy the base recipe so orders for the special deduct the SAME ingredients
  // (the surplus burns down as the special sells).
  if (suggestion.baseMenuItemId) {
    const recipeLines = await db.recipeItem.findMany({
      where: { menuItemId: suggestion.baseMenuItemId },
    });
    for (const line of recipeLines) {
      await db.recipeItem.create({
        data: {
          menuItemId: created.id,
          ingredientId: line.ingredientId,
          qty: line.qty,
        },
      });
    }
  }

  await db.specialSuggestion.update({
    where: { id: suggestion.id },
    data: { status: "PUBLISHED", publishedMenuItemId: created.id },
  });

  return { menuItemId: created.id };
}
