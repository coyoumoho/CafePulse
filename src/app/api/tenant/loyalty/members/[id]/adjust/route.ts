import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { toLoyaltyMemberDTO } from "@/lib/loyalty";

// POST /api/tenant/loyalty/members/[id]/adjust — manual point adjustment by
// staff (e.g. service recovery / comp points / correction). The signed delta
// is applied atomically with a matching ADJUSTMENT ledger row, so the balance
// and the ledger always reconcile.
//
// OWNER + MANAGER (loyalty:manage). Audit-logged (LOYALTY_ADJUSTED).
export const POST = withAuth<{ id: string }>(
  { permission: "loyalty:manage", requireTenant: true },
  async (req, ctx, route) => {
    try {
      const { id } = await route.params;

      const member = await db.user.findFirst({
        where: { id, tenantId: ctx.tenantId, role: "CUSTOMER" },
      });
      if (!member) return jsonError("Loyalty member not found.", 404);

      const body = (await req.json().catch(() => null)) as {
        delta?: unknown;
        note?: unknown;
      } | null;

      const delta = Number(body?.delta);
      if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100_000) {
        return jsonError("The adjustment must be a non-zero number of points.", 400);
      }

      // Never drive the balance below zero.
      if (delta < 0 && member.loyaltyPoints + delta < 0) {
        return jsonError(
          `This member only has ${member.loyaltyPoints} points — the adjustment would go below zero.`,
          400
        );
      }

      const note = String(body?.note ?? "").trim().slice(0, 200) || null;

      const updated = await db.$transaction(async (tx) => {
        // Conditional update: another concurrent adjustment cannot push the
        // balance negative without failing this transaction.
        const guard =
          delta < 0
            ? await tx.user.updateMany({
                where: { id: member.id, loyaltyPoints: { gte: -delta } },
                data: { loyaltyPoints: { increment: delta } },
              })
            : await tx.user.updateMany({
                where: { id: member.id },
                data: { loyaltyPoints: { increment: delta } },
              });
        if (guard.count !== 1) {
          return null;
        }

        if (delta > 0) {
          // Positive adjustments count toward lifetime points (they are
          // "issued" points, like accruals) — and can lift a member's tier.
          await tx.user.update({
            where: { id: member.id },
            data: { loyaltyLifetimePoints: { increment: delta } },
          });
        }

        await tx.loyaltyTransaction.create({
          data: {
            tenantId: ctx.tenantId,
            userId: member.id,
            kind: "ADJUSTMENT",
            points: delta,
            note: note ?? `Manual adjustment by ${ctx.user.name}`,
          },
        });

        return tx.user.findUnique({ where: { id: member.id } });
      });

      if (!updated) {
        return jsonError("The balance changed while adjusting — please retry.", 409);
      }

      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "LOYALTY_ADJUSTED",
        targetType: "loyalty",
        targetName: `${member.name} · ${ctx.tenant.name}`,
        details: JSON.stringify({
          tenantId: ctx.tenantId,
          memberId: member.id,
          delta,
          note,
        }),
      });

      return NextResponse.json({ member: toLoyaltyMemberDTO(updated) });
    } catch (err) {
      console.error("[tenant/loyalty/members/adjust POST] failed", err);
      return jsonError("Failed to adjust the member's points.", 500);
    }
  }
);
