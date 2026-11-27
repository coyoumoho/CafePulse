import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { computeEffectivePrices, toPricingRuleDTO } from "@/lib/pricing";
import { buildSalesMatcher } from "@/lib/analytics";
import type { PriceAdjustmentLogDTO, PricePreviewItem, SmartPricingResponse } from "@/lib/types";

// GET /api/tenant/smart/pricing — the pricing tab payload in one request:
//   rules   the tenant's pricing rules (newest first)
//   preview every menu item's effective price RIGHT NOW (rule matched,
//           guardrail applied, margins before/after)
//   logs    the last 50 applied price adjustments (audit trail)
// OWNER/MANAGER only (smart:read); every query is tenant-scoped.
export const GET = withAuth(
  { permission: "smart:read", requireTenant: true },
  async (_req, ctx) => {
    try {
      const tenantId = ctx.tenantId;
      const [tenant, rules, matcher, effective, logs] = await Promise.all([
        db.tenant.findUnique({ where: { id: tenantId } }),
        db.pricingRule.findMany({
          where: { tenantId },
          include: { category: true },
          orderBy: { createdAt: "desc" },
        }),
        buildSalesMatcher(tenantId),
        computeEffectivePrices(tenantId),
        db.priceAdjustmentLog.findMany({
          where: { tenantId },
          orderBy: { createdAt: "desc" },
          take: 50,
        }),
      ]);

      const preview: PricePreviewItem[] = matcher.items.map((item) => {
        const eff = effective.get(item.id);
        return {
          menuItemId: item.id,
          name: item.name,
          nameAr: item.nameAr,
          nameFr: item.nameFr,
          categoryName: item.categoryName,
          basePrice: eff?.basePrice ?? item.price,
          cost: eff?.cost ?? item.costPerServing,
          baseMarginPct: eff?.baseMarginPct ?? 0,
          adjustedPrice: eff?.adjustedPrice ?? item.price,
          adjustmentPct: eff?.adjustmentPct ?? 0,
          ruleId: eff?.ruleId ?? null,
          ruleName: eff?.ruleName ?? null,
          clamped: eff?.clamped ?? false,
          finalMarginPct: eff?.finalMarginPct ?? 0,
          hasRule: eff?.hasRule ?? false,
        };
      });

      const logDtos: PriceAdjustmentLogDTO[] = logs.map((l) => ({
        id: l.id,
        itemName: l.itemName,
        ruleName: l.ruleName,
        basePrice: l.basePrice,
        adjustedPrice: l.adjustedPrice,
        adjustmentPct: l.adjustmentPct,
        finalMarginPct: l.finalMarginPct,
        clamped: l.clamped,
        source: l.source === "PREVIEW" ? "PREVIEW" : "ORDER",
        createdAt: l.createdAt.toISOString(),
      }));

      const data: SmartPricingResponse = {
        currency: tenant?.currency ?? "USD",
        now: new Date().toISOString(),
        rules: rules.map(toPricingRuleDTO),
        preview,
        logs: logDtos,
      };
      return NextResponse.json(data);
    } catch (err) {
      console.error("[tenant/smart/pricing GET] failed", err);
      return jsonError("Failed to load pricing data.", 500);
    }
  }
);
