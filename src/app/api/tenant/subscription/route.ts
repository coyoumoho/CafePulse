import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import {
  APPLICATION_VALUE_MAD,
  SUBSCRIPTION_MAD,
  SUBSCRIPTION_DAYS,
  computeSubscriptionState,
  effectiveTrialEndsAt,
  toSubscriptionPaymentDTO,
} from "@/lib/subscription";

// GET /api/tenant/subscription — the workspace's live subscription state:
// the computed trial/subscription status, the explicit dates, the pricing
// constants and this workspace's payment-confirmation history.
//
// OWNER + MANAGER + STAFF (settings:read). The dashboard trial banner,
// the expired-trial gate and the settings subscription card all read this.
export const GET = withAuth(
  { permission: "settings:read", requireTenant: true },
  async (_req, ctx) => {
    try {
      const tenant = await db.tenant.findUnique({
        where: { id: ctx.tenantId },
        select: {
          trialEndsAt: true,
          subscriptionUntil: true,
          createdAt: true,
          plan: true,
          status: true,
        },
      });
      if (!tenant) return jsonError("Workspace not found.", 404);

      const payments = await db.subscriptionPayment.findMany({
        where: { tenantId: ctx.tenantId },
        orderBy: { createdAt: "desc" },
        take: 50,
      });

      const computed = computeSubscriptionState(tenant);

      return NextResponse.json({
        state: computed.state,
        trialEndsAt: effectiveTrialEndsAt(tenant).toISOString(),
        subscriptionUntil: tenant.subscriptionUntil?.toISOString() ?? null,
        plan: tenant.plan,
        pricing: {
          applicationValueMad: APPLICATION_VALUE_MAD,
          subscriptionMad: SUBSCRIPTION_MAD,
          subscriptionDays: SUBSCRIPTION_DAYS,
        },
        payments: payments.map((p) => toSubscriptionPaymentDTO(p)),
      });
    } catch (err) {
      console.error("[tenant/subscription GET] failed", err);
      return jsonError("Failed to load the subscription status.", 500);
    }
  }
);
