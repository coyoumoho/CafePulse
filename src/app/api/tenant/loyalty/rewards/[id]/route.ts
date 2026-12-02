import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { toRewardDTO } from "@/lib/loyalty";
import { validateRewardPayload, rewardMenuItemOwned } from "../validate";

// PATCH /api/tenant/loyalty/rewards/[id] — edit / toggle a catalog reward.
// DELETE — remove it (ledger rows keep their own reward-name snapshot, so
// historical redemptions survive the deletion).
// OWNER + MANAGER (loyalty:manage). Audit-logged.
async function loadOwnedReward(id: string, tenantId: string) {
  const reward = await db.reward.findUnique({ where: { id }, include: { menuItem: true } });
  if (!reward || reward.tenantId !== tenantId) return null;
  return reward;
}

export const PATCH = withAuth<{ id: string }>(
  { permission: "loyalty:manage", requireTenant: true },
  async (req, ctx, route) => {
    try {
      const { id } = await route.params;
      const existing = await loadOwnedReward(id, ctx.tenantId);
      if (!existing) return jsonError("Reward not found.", 404);

      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      const parsed = validateRewardPayload(body, false);
      if ("error" in parsed) {
        return jsonError(parsed.error, 400);
      }
      const data = parsed.data;

      const nextType = (data.type as string | undefined) ?? existing.type;
      const nextMenuItemId =
        data.menuItemId !== undefined ? ((data.menuItemId as string | null) ?? null) : existing.menuItemId;
      if (nextType === "FREE_ITEM" && !nextMenuItemId) {
        return jsonError("A free-item reward needs a target menu item.", 400);
      }
      if (!(await rewardMenuItemOwned(nextMenuItemId, ctx.tenantId))) {
        return jsonError("The target menu item was not found in this workspace.", 400);
      }
      if (nextType === "FREE_ITEM") data.value = 0;

      const reward = await db.reward.update({
        where: { id },
        data: { ...(data as unknown as Prisma.RewardUncheckedUpdateInput) },
        include: { menuItem: true },
      });

      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "LOYALTY_REWARD_UPDATED",
        targetType: "reward",
        targetName: `${reward.name} · ${ctx.tenant.name}`,
        details: JSON.stringify({
          tenantId: ctx.tenantId,
          rewardId: reward.id,
          fields: Object.keys(data),
          isActive: reward.isActive,
        }),
      });

      return NextResponse.json({ reward: toRewardDTO(reward) });
    } catch (err) {
      console.error("[tenant/loyalty/rewards PATCH] failed", err);
      return jsonError("Failed to update the reward.", 500);
    }
  }
);

export const DELETE = withAuth<{ id: string }>(
  { permission: "loyalty:manage", requireTenant: true },
  async (_req, ctx, route) => {
    try {
      const { id } = await route.params;
      const existing = await loadOwnedReward(id, ctx.tenantId);
      if (!existing) return jsonError("Reward not found.", 404);

      await db.reward.delete({ where: { id } });

      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "LOYALTY_REWARD_DELETED",
        targetType: "reward",
        targetName: `${existing.name} · ${ctx.tenant.name}`,
        details: JSON.stringify({ tenantId: ctx.tenantId, rewardId: existing.id }),
      });

      return NextResponse.json({ ok: true });
    } catch (err) {
      console.error("[tenant/loyalty/rewards DELETE] failed", err);
      return jsonError("Failed to delete the reward.", 500);
    }
  }
);
