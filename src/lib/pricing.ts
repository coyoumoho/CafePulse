// CafePulse Smart Module — rules-based dynamic pricing engine (Phase 4).
//
// Adjusts menu prices automatically from tenant-owned rules:
// - Triggers: PEAK_HOURS, LOW_DEMAND, SCHEDULE — each with a weekly day set
//   and an intraday minute window.
// - Scopes: ALL items, HIGH_MARGIN items (base margin % ≥ threshold), or one
//   CATEGORY.
// - The single best-matching active rule applies (highest priority, ties
//   broken by newest) — never a stack, always deterministic.
// - Guardrail: a per-rule minimum margin % floor. A discount can NEVER raise a
//   price (unsatisfiable floors keep the base price) and no price drops below
//   0.01. Every applied adjustment is expected to be written to
//   PriceAdjustmentLog by the caller for auditability.
//
// Tenant isolation: every entry point takes an explicit tenantId and loads
// only that tenant's rules/menu/recipes.

import { db } from "@/lib/db";
import { round2 } from "@/lib/dto";
import { buildSalesMatcher, type MatcherItemInfo } from "@/lib/analytics";
import {
  PRICING_SCOPES,
  PRICING_TRIGGERS,
  type PricingRuleDTO,
  type PricingScope,
  type PricingTrigger,
} from "@/lib/types";

/* ------------------------------ rule shapes ------------------------------ */

/** Structural shape of a PricingRule DB row (loaded without includes). */
export interface PricingRuleRow {
  id: string;
  name: string;
  trigger: string;
  daysOfWeek: string;
  startMinute: number;
  endMinute: number;
  scope: string;
  categoryId: string | null;
  category?: { name: string } | null;
  marginThreshold: number;
  adjustmentPct: number;
  minMarginPct: number;
  priority: number;
  isActive: boolean;
  createdAt: Date;
}

export function toPricingRuleDTO(rule: PricingRuleRow): PricingRuleDTO {
  return {
    id: rule.id,
    name: rule.name,
    trigger: rule.trigger as PricingTrigger,
    daysOfWeek: rule.daysOfWeek
      .split(",")
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
      .sort((a, b) => a - b),
    startMinute: rule.startMinute,
    endMinute: rule.endMinute,
    scope: rule.scope as PricingScope,
    categoryId: rule.categoryId,
    categoryName: rule.category?.name ?? null,
    marginThreshold: rule.marginThreshold,
    adjustmentPct: rule.adjustmentPct,
    minMarginPct: rule.minMarginPct,
    priority: rule.priority,
    isActive: rule.isActive,
    createdAt: rule.createdAt.toISOString(),
  };
}

/* ------------------------------ matching ------------------------------ */

/** True when the rule's day set + minute window contain `when`. */
export function ruleMatchesAt(rule: PricingRuleRow, when: Date): boolean {
  const day = String(when.getDay());
  const days = rule.daysOfWeek.split(",").map((s) => s.trim());
  if (!days.includes(day)) return false;
  const minute = when.getHours() * 60 + when.getMinutes();
  return minute >= rule.startMinute && minute <= rule.endMinute;
}

/** True when the rule's scope covers the item. */
export function scopeMatches(rule: PricingRuleRow, item: MatcherItemInfo): boolean {
  switch (rule.scope) {
    case "ALL":
      return true;
    case "CATEGORY":
      return rule.categoryId != null && item.categoryId === rule.categoryId;
    case "HIGH_MARGIN": {
      if (item.price <= 0) return false;
      return marginPctOf(item.price, item.costPerServing) >= rule.marginThreshold;
    }
    default:
      return false;
  }
}

export function marginPctOf(price: number, cost: number): number {
  if (price <= 0) return 0;
  return round2(((price - cost) / price) * 100);
}

/** Applies the rule's adjustment to the base price with the margin guardrail. */
export function applyAdjustment(
  item: Pick<MatcherItemInfo, "price" | "costPerServing">,
  rule: Pick<PricingRuleRow, "adjustmentPct" | "minMarginPct">
): { adjustedPrice: number; clamped: boolean } {
  const raw = round2(item.price * (1 + rule.adjustmentPct / 100));

  // Margin floor: adjusted price must keep margin% >= minMarginPct.
  let floor =
    item.costPerServing > 0 && rule.minMarginPct < 100
      ? round2(item.costPerServing / (1 - rule.minMarginPct / 100))
      : 0.01;

  // A discount rule must never RAISE a price: when the floor already sits
  // above the base price the guardrail is unsatisfiable — keep the base price.
  if (rule.adjustmentPct < 0) floor = Math.min(floor, item.price);

  let adjusted = raw;
  let clamped = false;
  if (adjusted < floor) {
    adjusted = floor;
    clamped = true;
  }
  if (adjusted < 0.01) {
    adjusted = 0.01;
    clamped = true;
  }
  if (rule.adjustmentPct < 0 && adjusted > item.price) {
    adjusted = item.price;
    clamped = true;
  }
  return { adjustedPrice: round2(adjusted), clamped };
}

/* ------------------------------ effective prices ------------------------------ */

export interface EffectivePrice {
  menuItemId: string;
  basePrice: number;
  adjustedPrice: number;
  adjustmentPct: number;
  ruleId: string | null;
  ruleName: string | null;
  clamped: boolean;
  cost: number;
  baseMarginPct: number;
  finalMarginPct: number;
  hasRule: boolean;
}

/**
 * Computes the effective price of EVERY menu item at `when` (default now).
 * Loads the tenant's active rules ordered by priority desc / newest first and
 * applies the first matching rule per item.
 */
export async function computeEffectivePrices(
  tenantId: string,
  when: Date = new Date()
): Promise<Map<string, EffectivePrice>> {
  const [matcher, rules] = await Promise.all([
    buildSalesMatcher(tenantId),
    db.pricingRule.findMany({
      where: { tenantId, isActive: true },
      include: { category: true },
      orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
    }),
  ]);

  const map = new Map<string, EffectivePrice>();
  for (const item of matcher.items) {
    const baseMarginPct = marginPctOf(item.price, item.costPerServing);
    const entry: EffectivePrice = {
      menuItemId: item.id,
      basePrice: item.price,
      adjustedPrice: item.price,
      adjustmentPct: 0,
      ruleId: null,
      ruleName: null,
      clamped: false,
      cost: item.costPerServing,
      baseMarginPct,
      finalMarginPct: baseMarginPct,
      hasRule: false,
    };

    const rule = rules.find((r) => ruleMatchesAt(r, when) && scopeMatches(r, item));
    if (rule) {
      const { adjustedPrice, clamped } = applyAdjustment(item, rule);
      entry.adjustedPrice = adjustedPrice;
      entry.adjustmentPct = rule.adjustmentPct;
      entry.ruleId = rule.id;
      entry.ruleName = rule.name;
      entry.clamped = clamped;
      entry.finalMarginPct = marginPctOf(adjustedPrice, item.costPerServing);
      entry.hasRule = true;
    }
    map.set(item.id, entry);
  }
  return map;
}

/* ------------------------------ payload validation ------------------------------ */

export interface RulePayloadBody {
  name?: unknown;
  trigger?: unknown;
  daysOfWeek?: unknown;
  startMinute?: unknown;
  endMinute?: unknown;
  scope?: unknown;
  categoryId?: unknown;
  marginThreshold?: unknown;
  adjustmentPct?: unknown;
  minMarginPct?: unknown;
  priority?: unknown;
  isActive?: unknown;
}

/**
 * Validates a (partial) pricing-rule payload. `requireCore = true` (POST)
 * demands name + trigger + scope; PATCH validates only provided fields.
 * Returns Prisma-ready data (categoryId verified separately against the
 * tenant by the route), or a human-readable error.
 */
export function validateRulePayload(
  body: RulePayloadBody | null,
  requireCore: boolean
): { data: Record<string, unknown> } | { error: string } {
  const data: Record<string, unknown> = {};

  if (body?.name !== undefined || requireCore) {
    const name = String(body?.name ?? "").trim();
    if (name.length < 2 || name.length > 60) {
      return { error: "Rule name must be between 2 and 60 characters." };
    }
    data.name = name;
  }

  if (body?.trigger !== undefined || requireCore) {
    const trigger = String(body?.trigger ?? "");
    if (!(PRICING_TRIGGERS as readonly string[]).includes(trigger)) {
      return { error: "Trigger must be PEAK_HOURS, LOW_DEMAND or SCHEDULE." };
    }
    data.trigger = trigger;
  }

  if (body?.daysOfWeek !== undefined) {
    if (!Array.isArray(body.daysOfWeek) || body.daysOfWeek.length < 1) {
      return { error: "Select at least one day of week." };
    }
    const days = [...new Set(body.daysOfWeek.map(Number))];
    if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
      return { error: "Days of week must be integers between 0 (Sunday) and 6." };
    }
    data.daysOfWeek = days.sort((a, b) => a - b).join(",");
  }

  if (body?.startMinute !== undefined) {
    const v = Number(body.startMinute);
    if (!Number.isInteger(v) || v < 0 || v > 1439) {
      return { error: "Start time must be a minute of day between 0 and 1439." };
    }
    data.startMinute = v;
  }
  if (body?.endMinute !== undefined) {
    const v = Number(body.endMinute);
    if (!Number.isInteger(v) || v < 0 || v > 1439) {
      return { error: "End time must be a minute of day between 0 and 1439." };
    }
    data.endMinute = v;
  }

  if (body?.scope !== undefined || requireCore) {
    const scope = String(body?.scope ?? "");
    if (!(PRICING_SCOPES as readonly string[]).includes(scope)) {
      return { error: "Scope must be ALL, HIGH_MARGIN or CATEGORY." };
    }
    data.scope = scope;
  }

  if (body?.categoryId !== undefined) {
    if (body.categoryId === null || body.categoryId === "") {
      data.categoryId = null;
    } else {
      data.categoryId = String(body.categoryId);
    }
  }

  if (body?.marginThreshold !== undefined) {
    const v = Number(body.marginThreshold);
    if (!Number.isFinite(v) || v < 0 || v > 100) {
      return { error: "Margin threshold must be between 0 and 100." };
    }
    data.marginThreshold = round2(v);
  }

  if (body?.adjustmentPct !== undefined) {
    const v = Number(body.adjustmentPct);
    if (!Number.isFinite(v) || v < -90 || v > 50) {
      return { error: "Adjustment must be between -90% and +50%." };
    }
    data.adjustmentPct = round2(v);
  }

  if (body?.minMarginPct !== undefined) {
    const v = Number(body.minMarginPct);
    if (!Number.isFinite(v) || v < 0 || v > 95) {
      return { error: "Minimum margin must be between 0 and 95." };
    }
    data.minMarginPct = round2(v);
  }

  if (body?.priority !== undefined) {
    const v = Number(body.priority);
    if (!Number.isInteger(v) || v < -100 || v > 100) {
      return { error: "Priority must be an integer between -100 and 100." };
    }
    data.priority = v;
  }

  if (typeof body?.isActive === "boolean") data.isActive = body.isActive;

  // Window sanity when both sides are known (after merge with existing row
  // the route re-checks start < end).
  const start = (data.startMinute as number | undefined) ?? null;
  const end = (data.endMinute as number | undefined) ?? null;
  if (start !== null && end !== null && start >= end) {
    return { error: "The time window start must be before its end." };
  }

  return { data };
}
