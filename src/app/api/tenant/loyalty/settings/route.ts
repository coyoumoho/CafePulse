import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { round2 } from "@/lib/dto";

// PATCH /api/tenant/loyalty/settings — tune the points engine:
//   { pointsPerUnit }   accrual rate (points per 1 currency unit of a settled bill)
//   { marginFloorPct }  reward-discount guardrail (post-discount margin % floor)
// OWNER + MANAGER (loyalty:manage). Audit-logged (LOYALTY_SETTINGS_UPDATED).
export const PATCH = withAuth(
  { permission: "loyalty:manage", requireTenant: true },
  async (req, ctx) => {
    try {
      const body = (await req.json().catch(() => null)) as {
        pointsPerUnit?: unknown;
        marginFloorPct?: unknown;
      } | null;

      const data: { loyaltyPointsPerUnit?: number; loyaltyMarginFloorPct?: number } = {};

      if (body?.pointsPerUnit !== undefined) {
        const v = Number(body.pointsPerUnit);
        if (!Number.isFinite(v) || v < 0 || v > 100) {
          return jsonError("Points per currency unit must be between 0 and 100.", 400);
        }
        data.loyaltyPointsPerUnit = round2(v);
      }
      if (body?.marginFloorPct !== undefined) {
        const v = Number(body.marginFloorPct);
        if (!Number.isFinite(v) || v < 0 || v > 95) {
          return jsonError("Margin floor must be between 0% and 95%.", 400);
        }
        data.loyaltyMarginFloorPct = round2(v);
      }
      if (Object.keys(data).length === 0) {
        return jsonError("Nothing to update.", 400);
      }

      const tenant = await db.tenant.update({ where: { id: ctx.tenantId }, data });

      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "LOYALTY_SETTINGS_UPDATED",
        targetType: "tenant",
        targetName: ctx.tenant.name,
        details: JSON.stringify({ tenantId: ctx.tenantId, ...data }),
      });

      return NextResponse.json({
        settings: {
          pointsPerUnit: tenant.loyaltyPointsPerUnit,
          marginFloorPct: tenant.loyaltyMarginFloorPct,
        },
      });
    } catch (err) {
      console.error("[tenant/loyalty/settings PATCH] failed", err);
      return jsonError("Failed to update the loyalty settings.", 500);
    }
  }
);
