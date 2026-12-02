import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { SUPPORT_EMAIL } from "@/lib/subscription";

// GET /api/admin/messages — the platform support inbox: every "Contact Us"
// submission, routed to the platform support email on record
// (touilebabdelmounim74@gmail.com), surfaced to the Super Admin.
//
// SUPER_ADMIN (admin:read).
export const GET = withAuth(
  { permission: "admin:read" },
  async (req) => {
    try {
      const url = new URL(req.url);
      const statusFilter = url.searchParams.get("status");
      const status = statusFilter === "NEW" || statusFilter === "READ" ? statusFilter : undefined;

      const messages = await db.contactMessage.findMany({
        where: status ? { status } : undefined,
        orderBy: { createdAt: "desc" },
        take: 200,
      });

      return NextResponse.json({
        supportEmail: SUPPORT_EMAIL,
        messages: messages.map((m) => ({
          id: m.id,
          name: m.name,
          email: m.email,
          topic: m.topic,
          message: m.message,
          status: m.status,
          createdAt: m.createdAt.toISOString(),
        })),
      });
    } catch (err) {
      console.error("[admin/messages GET] failed", err);
      return jsonError("Failed to load the support inbox.", 500);
    }
  }
);
