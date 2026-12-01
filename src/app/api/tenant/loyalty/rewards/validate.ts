// Shared validators for the tenant-side loyalty API (Phase 8).
// Kept in the route folder because only these routes use them.

import { db } from "@/lib/db";
import { REWARD_TYPES } from "@/lib/loyalty";
import { round2 } from "@/lib/dto";

export interface RewardPayloadBody {
  name?: unknown;
  nameAr?: unknown;
  nameFr?: unknown;
  description?: unknown;
  descriptionAr?: unknown;
  descriptionFr?: unknown;
  type?: unknown;
  value?: unknown;
  maxDiscountAmount?: unknown;
  menuItemId?: unknown;
  pointsCost?: unknown;
  minSubtotal?: unknown;
  isActive?: unknown;
}

/**
 * Validates a (partial) reward payload for POST (requireCore = true) / PATCH.
 * Returns Prisma-ready data, or a human-readable error. `menuItemId` is
 * verified against the tenant by the caller.
 */
export function validateRewardPayload(
  body: RewardPayloadBody | null,
  requireCore: boolean
): { data: Record<string, unknown> } | { error: string } {
  const data: Record<string, unknown> = {};

  if (body?.name !== undefined || requireCore) {
    const name = String(body?.name ?? "").trim();
    if (name.length < 2 || name.length > 60) {
      return { error: "Reward name must be between 2 and 60 characters." };
    }
    data.name = name;
  }

  for (const field of ["nameAr", "nameFr"] as const) {
    const raw = body?.[field];
    if (raw === undefined) continue;
    if (raw === null || raw === "") {
      data[field] = null;
    } else {
      const value = String(raw).trim();
      if (value.length > 60) return { error: "Translated names must be at most 60 characters." };
      data[field] = value || null;
    }
  }

  for (const field of ["description", "descriptionAr", "descriptionFr"] as const) {
    const raw = body?.[field];
    if (raw === undefined) continue;
    if (raw === null || raw === "") {
      data[field] = null;
    } else {
      const value = String(raw).trim();
      if (value.length > 200) return { error: "Descriptions must be at most 200 characters." };
      data[field] = value || null;
    }
  }

  if (body?.type !== undefined || requireCore) {
    const type = String(body?.type ?? "");
    if (!(REWARD_TYPES as readonly string[]).includes(type)) {
      return { error: "Type must be PERCENT_DISCOUNT, AMOUNT_OFF or FREE_ITEM." };
    }
    data.type = type;
  }

  if (body?.value !== undefined || requireCore) {
    const v = Number(body?.value ?? 0);
    if (!Number.isFinite(v) || v < 0 || v > 100000) {
      return { error: "Value must be a positive number." };
    }
    data.value = round2(v);
  }

  if (body?.maxDiscountAmount !== undefined) {
    if (body.maxDiscountAmount === null || body.maxDiscountAmount === "") {
      data.maxDiscountAmount = null;
    } else {
      const v = Number(body.maxDiscountAmount);
      if (!Number.isFinite(v) || v <= 0) {
        return { error: "Max discount must be a positive amount (or empty)." };
      }
      data.maxDiscountAmount = round2(v);
    }
  }

  if (body?.menuItemId !== undefined) {
    if (body.menuItemId === null || body.menuItemId === "") {
      data.menuItemId = null;
    } else {
      data.menuItemId = String(body.menuItemId);
    }
  }

  if (body?.pointsCost !== undefined || requireCore) {
    const v = Number(body?.pointsCost ?? 0);
    if (!Number.isInteger(v) || v < 1 || v > 1_000_000) {
      return { error: "Points cost must be an integer of at least 1." };
    }
    data.pointsCost = v;
  }

  if (body?.minSubtotal !== undefined) {
    const v = Number(body.minSubtotal);
    if (!Number.isFinite(v) || v < 0) {
      return { error: "Minimum subtotal must be zero or more." };
    }
    data.minSubtotal = round2(v);
  }

  if (typeof body?.isActive === "boolean") data.isActive = body.isActive;

  // Type/value consistency once both are known.
  const type = (data.type as string | undefined);
  if (type === "PERCENT_DISCOUNT") {
    const value = (data.value as number | undefined);
    if (value !== undefined && (value < 1 || value > 90)) {
      return { error: "A percent reward must be between 1% and 90%." };
    }
  } else if (type === "AMOUNT_OFF") {
    const value = (data.value as number | undefined);
    if (value !== undefined && value <= 0) {
      return { error: "An amount-off reward needs a positive amount." };
    }
  } else if (type === "FREE_ITEM") {
    data.value = 0;
  }

  return { data };
}

/** Verifies the menu item belongs to the calling tenant (FREE_ITEM targets). */
export async function rewardMenuItemOwned(
  menuItemId: string | null | undefined,
  tenantId: string
): Promise<boolean> {
  if (!menuItemId) return true;
  const item = await db.menuItem.findFirst({ where: { id: menuItemId, tenantId } });
  return Boolean(item);
}
