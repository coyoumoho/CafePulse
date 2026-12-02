import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { toSubscriptionPaymentDTO } from "@/lib/subscription";

// GET /api/admin/payments — the platform-wide Cash Plus subscription payment
// queue for the Super Admin: every submitted confirmation with its workspace,
// payer email, reference and review state. Optional ?status= filter.
//
// SUPER_ADMIN (admin:read).
export const GET = withAuth(
  { permission: "admin:read" },
  async (req) => {
    try {
      const url = new URL(req.url);
      const statusFilter = url.searchParams.get("status");
      const status =
        statusFilter === "PENDING" || statusFilter === "APPROVED" || statusFilter === "REJECTED"
          ? statusFilter
          : undefined;

      const payments = await db.subscriptionPayment.findMany({
        where: status ? { status } : undefined,
        orderBy: { createdAt: "desc" },
        take: 200,
      });

      return NextResponse.json({
        payments: payments.map((p) => toSubscriptionPaymentDTO(p)),
      });
    } catch (err) {
      console.error("[admin/payments GET] failed", err);
      return jsonError("Failed to load the payment queue.", 500);
    }
  }
);
