import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { toPricingRuleDTO, validateRulePayload, type RulePayloadBody } from "@/lib/pricing";

// POST /api/tenant/smart/pricing/rules — create a dynamic pricing rule.
// OWNER/MANAGER only (smart:write). The rule must belong to the caller's
// tenant; a CATEGORY scope must reference one of the tenant's categories.
export const POST = withAuth(
  { permission: "smart:write", requireTenant: true },
  async (req, ctx) => {
    try {
      const body = (await req.json().catch(() => null)) as RulePayloadBody | null;
      const validated = validateRulePayload(body, true);
      if ("error" in validated) return jsonError(validated.error, 400);
      const data = validated.data;

      // Scope consistency: CATEGORY requires a tenant-owned category.
      if (data.scope === "CATEGORY") {
        if (typeof data.categoryId !== "string" || !data.categoryId) {
          return jsonError("A category must be selected for the CATEGORY scope.", 400);
        }
        const category = await db.category.findFirst({
          where: { id: data.categoryId, tenantId: ctx.tenantId },
        });
        if (!category) return jsonError("Category not found.", 400);
      } else {
        data.categoryId = null;
      }

      const rule = await db.pricingRule.create({
        data: { ...data, tenantId: ctx.tenantId } as Parameters<typeof db.pricingRule.create>[0]["data"],
        include: { category: true },
      });

      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "RULE_CREATED",
        targetType: "pricingRule",
        targetName: rule.name,
        details: JSON.stringify({
          tenantId: ctx.tenantId,
          trigger: rule.trigger,
          scope: rule.scope,
          adjustmentPct: rule.adjustmentPct,
          minMarginPct: rule.minMarginPct,
        }),
      });

      return NextResponse.json({ rule: toPricingRuleDTO(rule) }, { status: 201 });
    } catch (err) {
      console.error("[tenant/smart/pricing/rules POST] failed", err);
      return jsonError("Failed to create the pricing rule.", 500);
    }
  }
);
