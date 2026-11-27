import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { toPricingRuleDTO, validateRulePayload, type RulePayloadBody } from "@/lib/pricing";

type RuleRow = {
  id: string;
  tenantId: string;
  name: string;
  trigger: string;
  daysOfWeek: string;
  startMinute: number;
  endMinute: number;
  scope: string;
  categoryId: string | null;
  marginThreshold: number;
  adjustmentPct: number;
  minMarginPct: number;
  priority: number;
  isActive: boolean;
  createdAt: Date;
};

// PATCH /api/tenant/smart/pricing/rules/[id] — partial update (toggle active,
// edit any field). Tenant-scoped: a rule from another tenant is a 404.
export const PATCH = withAuth<{ id: string }>(
  { permission: "smart:write", requireTenant: true },
  async (req, ctx, route) => {
    const { id } = await route.params;
    const existing = await db.pricingRule.findUnique({ where: { id } });
    if (!existing || existing.tenantId !== ctx.tenantId) {
      return jsonError("Pricing rule not found.", 404);
    }

    try {
      const body = (await req.json().catch(() => null)) as RulePayloadBody | null;
      const validated = validateRulePayload(body, false);
      if ("error" in validated) return jsonError(validated.error, 400);
      const data = validated.data;

      if (typeof data.categoryId === "string" && data.categoryId) {
        const category = await db.category.findFirst({
          where: { id: data.categoryId, tenantId: ctx.tenantId },
        });
        if (!category) return jsonError("Category not found.", 400);
      }
      if (data.scope === "CATEGORY") {
        const categoryId =
          (data.categoryId as string | undefined) ??
          (Object.keys(data).includes("categoryId") ? null : existing.categoryId);
        if (!categoryId) {
          return jsonError("A category must be selected for the CATEGORY scope.", 400);
        }
      }
      if (data.scope && data.scope !== "CATEGORY") data.categoryId = null;

      // Window sanity against the merged row.
      const merged: RuleRow = {
        ...(existing as RuleRow),
        ...Object.fromEntries(
          Object.entries(data).map(([k, v]) => [k, v === undefined ? (existing as Record<string, unknown>)[k] : v])
        ),
      } as RuleRow;
      if (merged.startMinute >= merged.endMinute) {
        return jsonError("The time window start must be before its end.", 400);
      }

      const updated = await db.pricingRule.update({
        where: { id },
        data,
        include: { category: true },
      });

      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "RULE_UPDATED",
        targetType: "pricingRule",
        targetName: updated.name,
        details: JSON.stringify({ tenantId: ctx.tenantId, changes: Object.keys(data) }),
      });

      return NextResponse.json({ rule: toPricingRuleDTO(updated) });
    } catch (err) {
      console.error("[tenant/smart/pricing/rules PATCH] failed", err);
      return jsonError("Failed to update the pricing rule.", 500);
    }
  }
);

// DELETE /api/tenant/smart/pricing/rules/[id] — permanently remove a rule.
// Historical PriceAdjustmentLog entries are preserved (immutable audit).
export const DELETE = withAuth<{ id: string }>(
  { permission: "smart:write", requireTenant: true },
  async (_req, ctx, route) => {
    const { id } = await route.params;
    const existing = await db.pricingRule.findUnique({ where: { id } });
    if (!existing || existing.tenantId !== ctx.tenantId) {
      return jsonError("Pricing rule not found.", 404);
    }

    try {
      await db.pricingRule.delete({ where: { id } });
      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "RULE_DELETED",
        targetType: "pricingRule",
        targetName: existing.name,
        details: JSON.stringify({ tenantId: ctx.tenantId }),
      });
      return NextResponse.json({ ok: true });
    } catch (err) {
      console.error("[tenant/smart/pricing/rules DELETE] failed", err);
      return jsonError("Failed to delete the pricing rule.", 500);
    }
  }
);
