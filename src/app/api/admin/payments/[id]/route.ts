import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { SUBSCRIPTION_DAYS, toSubscriptionPaymentDTO } from "@/lib/subscription";

// PATCH /api/admin/payments/[id] — the Super Admin reviews a submitted Cash
// Plus payment confirmation:
//
//   { action: "approve" }  the payment is verified → the workspace's
//                          subscriptionUntil extends by 30 days from now
//                          (stacking on any remaining time), plan → PRO,
//                          status → ACTIVE, payment → APPROVED.
//   { action: "reject" }   the reference could not be verified → payment
//                          REJECTED (with an optional review note).
//
// SUPER_ADMIN (admin:write). Audit-logged (SUBSCRIPTION_APPROVED /
// SUBSCRIPTION_REJECTED).
export const PATCH = withAuth<{ id: string }>(
  { permission: "admin:write" },
  async (req, ctx, route) => {
    try {
      const { id } = await route.params;

      const payment = await db.subscriptionPayment.findUnique({ where: { id } });
      if (!payment) return jsonError("Payment confirmation not found.", 404);
      if (payment.status !== "PENDING") {
        return jsonError("This payment confirmation was already reviewed.", 409);
      }

      const body = (await req.json().catch(() => null)) as {
        action?: unknown;
        note?: unknown;
      } | null;
      const action = String(body?.action ?? "");
      const reviewNote =
        String(body?.note ?? "")
          .trim()
          .slice(0, 300) || null;

      if (action !== "approve" && action !== "reject") {
        return jsonError('Use { action: "approve" } or { action: "reject" }.', 400);
      }

      if (action === "reject") {
        const updated = await db.subscriptionPayment.update({
          where: { id },
          data: {
            status: "REJECTED",
            reviewedBy: ctx.user.email,
            reviewNote,
            reviewedAt: new Date(),
          },
        });

        await logAudit({
          actorEmail: ctx.user.email,
          actorName: ctx.user.name,
          action: "SUBSCRIPTION_REJECTED",
          targetType: "subscription",
          targetName: `${payment.tenantName} · ${payment.reference}`,
          details: JSON.stringify({
            paymentId: id,
            tenantId: payment.tenantId,
            reference: payment.reference,
            note: reviewNote,
          }),
        });

        return NextResponse.json({ payment: toSubscriptionPaymentDTO(updated) });
      }

      // APPROVE — atomic: mark the payment APPROVED and extend the workspace
      // subscription (+30 days, stacked on any remaining time).
      const updated = await db.$transaction(async (tx) => {
        const tenant = await tx.tenant.findUnique({
          where: { id: payment.tenantId },
          select: { subscriptionUntil: true },
        });
        const base =
          tenant?.subscriptionUntil && tenant.subscriptionUntil.getTime() > Date.now()
            ? tenant.subscriptionUntil.getTime()
            : Date.now();
        const until = new Date(base + SUBSCRIPTION_DAYS * 24 * 60 * 60 * 1000);

        await tx.tenant.update({
          where: { id: payment.tenantId },
          data: {
            subscriptionUntil: until,
            plan: "PRO",
            status: "ACTIVE",
          },
        });

        return tx.subscriptionPayment.update({
          where: { id },
          data: {
            status: "APPROVED",
            reviewedBy: ctx.user.email,
            reviewNote,
            reviewedAt: new Date(),
          },
        });
      });

      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "SUBSCRIPTION_APPROVED",
        targetType: "subscription",
        targetName: `${payment.tenantName} · ${payment.reference}`,
        details: JSON.stringify({
          paymentId: id,
          tenantId: payment.tenantId,
          reference: payment.reference,
          daysGranted: SUBSCRIPTION_DAYS,
        }),
      });

      return NextResponse.json({ payment: toSubscriptionPaymentDTO(updated) });
    } catch (err) {
      console.error("[admin/payments PATCH] failed", err);
      return jsonError("Failed to review the payment confirmation.", 500);
    }
  }
);
