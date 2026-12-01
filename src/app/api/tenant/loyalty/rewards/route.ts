import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { toRewardDTO } from "@/lib/loyalty";
import { validateRewardPayload, rewardMenuItemOwned } from "./validate";

// POST /api/tenant/loyalty/rewards — create a reward in the café's catalog.
// OWNER + MANAGER (loyalty:manage). Audit-logged (LOYALTY_REWARD_CREATED).
export const POST = withAuth(
  { permission: "loyalty:manage", requireTenant: true },
  async (req, ctx) => {
    try {
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      const parsed = validateRewardPayload(body, true);
      if ("error" in parsed) {
        return jsonError(parsed.error, 400);
      }
      const data = parsed.data;

      // FREE_ITEM rewards need a menu item target owned by this tenant.
      const menuItemId = (data.menuItemId as string | null | undefined) ?? null;
      if (data.type === "FREE_ITEM" && !menuItemId) {
        return jsonError("A free-item reward needs a target menu item.", 400);
      }
      if (!(await rewardMenuItemOwned(menuItemId, ctx.tenantId))) {
        return jsonError("The target menu item was not found in this workspace.", 400);
      }

      const reward = await db.reward.create({
        data: { ...(data as unknown as Prisma.RewardUncheckedCreateInput), tenantId: ctx.tenantId },
        include: { menuItem: true },
      });

      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "LOYALTY_REWARD_CREATED",
        targetType: "reward",
        targetName: `${reward.name} · ${ctx.tenant.name}`,
        details: JSON.stringify({
          tenantId: ctx.tenantId,
          rewardId: reward.id,
          type: reward.type,
          value: reward.value,
          pointsCost: reward.pointsCost,
        }),
      });

      return NextResponse.json({ reward: toRewardDTO(reward) }, { status: 201 });
    } catch (err) {
      console.error("[tenant/loyalty/rewards POST] failed", err);
      return jsonError("Failed to create the reward.", 500);
    }
  }
);
