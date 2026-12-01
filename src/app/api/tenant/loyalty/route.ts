import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { toLoyaltyMemberDTO, toLoyaltyTransactionDTO, toRewardDTO } from "@/lib/loyalty";
import type { LoyaltyOverviewResponse } from "@/lib/types";

// GET /api/tenant/loyalty — the aggregated loyalty program payload for the
// staff dashboard: program settings, headline stats, the rewards catalog,
// every member (with tier + visit frequency) and the recent ledger.
//
// OWNER + MANAGER (loyalty:read). Everything is tenant-isolated.
export const GET = withAuth(
  { permission: "loyalty:read", requireTenant: true },
  async (_req, ctx) => {
    try {
      const tenantId = ctx.tenantId;

      const [tenant, rewards, members, transactions] = await Promise.all([
        db.tenant.findUnique({
          where: { id: tenantId },
          select: { loyaltyPointsPerUnit: true, loyaltyMarginFloorPct: true },
        }),
        db.reward.findMany({
          where: { tenantId },
          include: { menuItem: true },
          orderBy: [{ isActive: "desc" }, { pointsCost: "asc" }, { createdAt: "desc" }],
        }),
        db.user.findMany({
          where: { tenantId, role: "CUSTOMER" },
          orderBy: [{ loyaltyLifetimePoints: "desc" }, { createdAt: "desc" }],
          take: 200,
        }),
        db.loyaltyTransaction.findMany({
          where: { tenantId },
          orderBy: { createdAt: "desc" },
          take: 100,
          include: { user: { select: { id: true, name: true, email: true } } },
        }),
      ]);

      const activeRewards = rewards.filter((r) => r.isActive).length;
      const pointsIssued = transactions
        .filter((t) => t.points > 0)
        .reduce((sum, t) => sum + t.points, 0);
      const pointsRedeemed = transactions
        .filter((t) => t.kind === "REDEMPTION")
        .reduce((sum, t) => sum + Math.abs(t.points), 0);
      const discountTotal = transactions
        .filter((t) => t.kind === "REDEMPTION")
        .reduce((sum, t) => sum + t.discountAmount, 0);
      const pointsOutstanding = members.reduce((sum, m) => sum + m.loyaltyPoints, 0);

      const payload: LoyaltyOverviewResponse = {
        settings: {
          pointsPerUnit: tenant?.loyaltyPointsPerUnit ?? 1,
          marginFloorPct: tenant?.loyaltyMarginFloorPct ?? 20,
        },
        stats: {
          memberCount: members.length,
          activeRewards,
          pointsIssued,
          pointsRedeemed,
          pointsOutstanding,
          discountTotal,
          accrualCount: transactions.filter((t) => t.kind === "ACCRUAL").length,
          redemptionCount: transactions.filter((t) => t.kind === "REDEMPTION").length,
        },
        rewards: rewards.map((r) => toRewardDTO(r)),
        members: members.map((m) => toLoyaltyMemberDTO(m)),
        transactions: transactions.map((t) => toLoyaltyTransactionDTO(t)),
      };

      return NextResponse.json(payload);
    } catch (err) {
      console.error("[tenant/loyalty GET] failed", err);
      return jsonError("Failed to load the loyalty program.", 500);
    }
  }
);
