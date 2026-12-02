import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { SUPPORT_EMAIL, SUBSCRIPTION_MAD, toSubscriptionPaymentDTO } from "@/lib/subscription";
import { notifySuperAdminOfPaymentSubmission } from "@/lib/admin-alerts";

// POST /api/tenant/subscription/confirm — the owner paid the 149 MAD
// subscription via Cash Plus (RIB on file) and submits the transaction
// reference for verification. The confirmation lands as PENDING; the
// platform Super Admin verifies it and approves, which activates the
// subscription (+30 days).
//
// OWNER only (settings:write). Audit-logged (SUBSCRIPTION_SUBMITTED).
export const POST = withAuth(
  { permission: "settings:write", requireTenant: true },
  async (req, ctx) => {
    try {
      const body = (await req.json().catch(() => null)) as {
        reference?: unknown;
        note?: unknown;
      } | null;

      // The Cash Plus transaction reference / confirmation number.
      const reference = String(body?.reference ?? "").trim();
      if (reference.length < 4 || reference.length > 80) {
        return jsonError("Please enter the Cash Plus payment reference (4–80 characters).", 400);
      }

      const note =
        String(body?.note ?? "")
          .trim()
          .slice(0, 300) || null;

      // Duplicate guard: the same reference was already submitted here.
      const existing = await db.subscriptionPayment.findUnique({
        where: { tenantId_reference: { tenantId: ctx.tenantId, reference } },
      });
      if (existing) {
        return jsonError(
          "This payment reference has already been submitted — its status is visible below.",
          409
        );
      }

      const payment = await db.subscriptionPayment.create({
        data: {
          tenantId: ctx.tenantId,
          tenantName: ctx.tenant.name,
          submittedBy: ctx.user.id,
          submitterEmail: ctx.user.email,
          method: "CASH_PLUS",
          amount: SUBSCRIPTION_MAD,
          currency: "MAD",
          reference,
          note,
          status: "PENDING",
        },
      });

      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "SUBSCRIPTION_SUBMITTED",
        targetType: "subscription",
        targetName: `${ctx.tenant.name} · ${reference}`,
        details: JSON.stringify({
          tenantId: ctx.tenantId,
          paymentId: payment.id,
          reference,
          amount: SUBSCRIPTION_MAD,
          method: "CASH_PLUS",
          notify: SUPPORT_EMAIL,
        }),
      });

      // #54 — IMMEDIATE dual-channel Super Admin alert (email + SMS): a Cash
      // Plus payment confirmation was submitted and awaits verification.
      // Never blocks the submission itself.
      await notifySuperAdminOfPaymentSubmission({
        tenantId: ctx.tenantId,
        tenantName: ctx.tenant.name,
        submitterEmail: ctx.user.email,
        reference,
        amount: SUBSCRIPTION_MAD,
        currency: "MAD",
        note,
      });

      const res = NextResponse.json({ payment: toSubscriptionPaymentDTO(payment) });
      return res;
    } catch (err) {
      console.error("[tenant/subscription/confirm POST] failed", err);
      return jsonError("Failed to submit the payment confirmation.", 500);
    }
  }
);
