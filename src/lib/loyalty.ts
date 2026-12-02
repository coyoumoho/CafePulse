// CafePulse Digital Loyalty & Rewards engine (Phase 8).
//
// Customer Points Engine
//   - Registered customers (User rows with role CUSTOMER) accrue points from
//     SETTLED bill totals (floor(total × pointsPerUnit × tierMultiplier)),
//     written atomically INSIDE the settlement transaction.
//   - The `loyaltyPoints` balance on the User row is always reconcilable with
//     the LoyaltyTransaction ledger: balance == SUM(ledger points).
//
// Redemption & Rewards Catalog
//   - Rewards (PERCENT_DISCOUNT | AMOUNT_OFF | FREE_ITEM) are redeemed during
//     checkout: the member's balance is validated BEFORE any discount lands,
//     and the discount is clamped by the tenant's margin floor
//     (loyaltyMarginFloorPct) so a redemption can never sell an order below
//     the profitability guardrail.
//
// Gamification & Retention
//   - Tier status derives from LIFETIME points (visit frequency is tracked as
//     User.visitCount); higher tiers earn an accrual multiplier.
//   - Every accrual and redemption writes both a ledger row AND a platform
//     audit-log entry for financial reconciliation.
//
// Loyalty tokens: JWTs with typ "loyalty" — cryptographically distinct from
// staff access tokens (typ "access") and rejected by the staff API surface
// (middleware + verifyAccessToken), so a member token can never act as staff.

import { SignJWT, jwtVerify } from "jose";
import { db } from "@/lib/db";
import { getJwtSecret } from "@/lib/jwt-secret";
import { round2 } from "@/lib/dto";
import { buildSalesMatcher } from "@/lib/analytics";
import type {
  LoyaltyMemberDTO,
  LoyaltyProfileResponse,
  LoyaltyTransactionDTO,
  RewardDTO,
} from "@/lib/types";

/* ------------------------------ tier system ------------------------------ */

export interface LoyaltyTier {
  key: LoyaltyMemberDTO["tier"];
  threshold: number; // lifetime points needed
  multiplier: number; // accrual multiplier
}

/** Retention ladder — lifetime points drive BOTH status and accrual speed. */
export const LOYALTY_TIERS: LoyaltyTier[] = [
  { key: "BRONZE", threshold: 0, multiplier: 1 },
  { key: "SILVER", threshold: 250, multiplier: 1.1 },
  { key: "GOLD", threshold: 750, multiplier: 1.25 },
  { key: "PLATINUM", threshold: 2000, multiplier: 1.5 },
];

export function tierFor(lifetimePoints: number): LoyaltyTier {
  let tier = LOYALTY_TIERS[0];
  for (const candidate of LOYALTY_TIERS) {
    if (lifetimePoints >= candidate.threshold) tier = candidate;
  }
  return tier;
}

export function nextTierFor(lifetimePoints: number): LoyaltyTier | null {
  return LOYALTY_TIERS.find((t) => t.threshold > lifetimePoints) ?? null;
}

/** Points earned for a settled bill (never negative; 0 for free bills). */
export function accrualPoints(
  billTotal: number,
  pointsPerUnit: number,
  tierMultiplier: number
): number {
  if (billTotal <= 0 || pointsPerUnit <= 0) return 0;
  return Math.max(0, Math.floor(billTotal * pointsPerUnit * tierMultiplier));
}

/* ------------------------------ loyalty tokens ------------------------------ */

const LOYALTY_TTL_SEC = 60 * 60 * 24 * 30; // 30 days of persistent member session
const JWT_ALG = "HS256";

export interface LoyaltySession {
  userId: string;
  tenantId: string;
  email: string;
}

export async function signLoyaltyToken(user: {
  id: string;
  tenantId: string;
  email: string;
}): Promise<string> {
  return new SignJWT({ email: user.email, tenantId: user.tenantId, typ: "loyalty" })
    .setProtectedHeader({ alg: JWT_ALG })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${LOYALTY_TTL_SEC}s`)
    .sign(getJwtSecret());
}

export async function verifyLoyaltyToken(token: string): Promise<LoyaltySession | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    if (payload.typ !== "loyalty" || typeof payload.sub !== "string") return null;
    return {
      userId: payload.sub,
      tenantId: String(payload.tenantId ?? ""),
      email: String(payload.email ?? ""),
    };
  } catch {
    return null;
  }
}

/**
 * Resolves the authenticated loyalty member from a request's Authorization
 * header ("Bearer <loyalty token>"). Revalidates against the database on every
 * call (role must still be CUSTOMER, account active, tenant matching).
 */
export async function authenticateMember(
  req: Request,
  expectedTenantId?: string
): Promise<
  | { ok: true; user: { id: string; name: string; email: string; phone: string | null; tenantId: string; loyaltyPoints: number; loyaltyLifetimePoints: number; visitCount: number; createdAt: Date } }
  | { ok: false; status: 401 | 403; error: string }
> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token) {
    return { ok: false, status: 401, error: "Sign in to your loyalty account first." };
  }
  const session = await verifyLoyaltyToken(token);
  if (!session) {
    return { ok: false, status: 401, error: "Your loyalty session expired. Please sign in again." };
  }
  const user = await db.user.findUnique({ where: { id: session.userId } });
  if (!user || user.role !== "CUSTOMER" || !user.isActive) {
    return { ok: false, status: 401, error: "Your loyalty session is no longer valid." };
  }
  if (expectedTenantId && user.tenantId !== expectedTenantId) {
    return {
      ok: false,
      status: 403,
      error: "This loyalty account belongs to a different café.",
    };
  }
  return {
    ok: true,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      tenantId: user.tenantId ?? "",
      loyaltyPoints: user.loyaltyPoints,
      loyaltyLifetimePoints: user.loyaltyLifetimePoints,
      visitCount: user.visitCount,
      createdAt: user.createdAt,
    },
  };
}

/* ------------------------------ reward types ------------------------------ */

export const REWARD_TYPES = ["PERCENT_DISCOUNT", "AMOUNT_OFF", "FREE_ITEM"] as const;
export type RewardType = (typeof REWARD_TYPES)[number];

export interface RewardRow {
  id: string;
  tenantId: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  description: string | null;
  descriptionAr: string | null;
  descriptionFr: string | null;
  type: string;
  value: number;
  maxDiscountAmount: number | null;
  menuItemId: string | null;
  menuItem?: { id: string; name: string; nameAr: string | null; nameFr: string | null; price: number } | null;
  pointsCost: number;
  minSubtotal: number;
  isActive: boolean;
  createdAt: Date;
}

export function toRewardDTO(reward: RewardRow): RewardDTO {
  return {
    id: reward.id,
    name: reward.name,
    nameAr: reward.nameAr,
    nameFr: reward.nameFr,
    description: reward.description,
    descriptionAr: reward.descriptionAr,
    descriptionFr: reward.descriptionFr,
    type: reward.type as RewardDTO["type"],
    value: reward.value,
    maxDiscountAmount: reward.maxDiscountAmount,
    menuItemId: reward.menuItemId,
    menuItemName: reward.menuItem?.name ?? null,
    menuItemNameAr: reward.menuItem?.nameAr ?? null,
    menuItemNameFr: reward.menuItem?.nameFr ?? null,
    pointsCost: reward.pointsCost,
    minSubtotal: reward.minSubtotal,
    isActive: reward.isActive,
    createdAt: reward.createdAt.toISOString(),
  };
}

/* ------------------------------ redemption engine ------------------------------ */

/** One order line used by the redemption engine (pre-discount prices). */
export interface RedemptionLine {
  menuItemId: string | null;
  qty: number;
  price: number; // effective unit price (dynamic pricing already applied)
}

export interface RedemptionGuardrail {
  minMarginPct: number; // tenant's loyalty margin floor
  costPerServing: (menuItemId: string | null) => number;
}

export type RedemptionResult =
  | {
      ok: true;
      discount: number; // pre-tax, post-guardrail discount (>= 0.01)
      clamped: boolean; // the margin guardrail reduced the raw discount
    }
  | { ok: false; code: "NOT_ACTIVE" | "MIN_SUBTOTAL" | "ITEM_NOT_IN_ORDER"; error: string }
  | { ok: false; code: "GUARDRAIL"; error: string };

/**
 * Computes the pre-tax discount a reward grants on an order's lines.
 *
 * Validation order:
 *   1. reward must be active
 *   2. pre-discount subtotal must meet the reward's minSubtotal
 *   3. FREE_ITEM rewards require the target item in the order (one unit free)
 *   4. margin guardrail: the post-discount order margin % may never fall
 *      below the tenant floor — the discount is clamped (never stacked into
 *      loss), mirroring the Phase 4 dynamic-pricing guardrail semantics.
 *      Items without cost data are treated as cost 0 (no floor contribution).
 */
export function computeRewardDiscount(
  reward: Pick<RewardRow, "type" | "value" | "maxDiscountAmount" | "menuItemId" | "pointsCost" | "minSubtotal" | "isActive">,
  lines: RedemptionLine[],
  guardrail: RedemptionGuardrail
): RedemptionResult {
  if (!reward.isActive) {
    return { ok: false, code: "NOT_ACTIVE", error: "This reward is no longer available." };
  }

  const subtotal = round2(lines.reduce((sum, l) => sum + l.qty * l.price, 0));
  if (subtotal < 0.01) {
    return { ok: false, code: "MIN_SUBTOTAL", error: "Your order is empty." };
  }
  if (subtotal < reward.minSubtotal) {
    return {
      ok: false,
      code: "MIN_SUBTOTAL",
      error: `This reward needs a minimum order of ${reward.minSubtotal}.`,
    };
  }

  let raw: number;
  switch (reward.type) {
    case "PERCENT_DISCOUNT": {
      raw = (subtotal * reward.value) / 100;
      if (reward.maxDiscountAmount != null && reward.maxDiscountAmount > 0) {
        raw = Math.min(raw, reward.maxDiscountAmount);
      }
      break;
    }
    case "AMOUNT_OFF": {
      raw = Math.min(reward.value, subtotal);
      break;
    }
    case "FREE_ITEM": {
      const target = lines.find((l) => l.menuItemId && l.menuItemId === reward.menuItemId);
      if (!target) {
        return {
          ok: false,
          code: "ITEM_NOT_IN_ORDER",
          error: "Add the reward's item to your order to redeem it.",
        };
      }
      raw = target.price; // one unit of the target item is free
      break;
    }
    default:
      return { ok: false, code: "NOT_ACTIVE", error: "Unknown reward type." };
  }
  raw = round2(Math.min(raw, subtotal));

  // Margin guardrail: post-discount revenue must keep margin% >= floor.
  let discount = raw;
  let clamped = false;
  const floor = Math.min(Math.max(guardrail.minMarginPct, 0), 95);
  if (floor > 0) {
    const cost = round2(
      lines.reduce((sum, l) => sum + l.qty * guardrail.costPerServing(l.menuItemId), 0)
    );
    if (cost > 0) {
      // revenueAfter >= cost / (1 - floor/100)  =>  discount <= subtotal - that
      const maxDiscount = round2(subtotal - cost / (1 - floor / 100));
      if (maxDiscount < discount) {
        discount = Math.max(0, maxDiscount);
        clamped = true;
      }
    }
  }

  if (discount < 0.01) {
    return {
      ok: false,
      code: "GUARDRAIL",
      error: "This reward can't be applied to this order (margin guardrail).",
    };
  }
  return { ok: true, discount: round2(Math.min(discount, subtotal)), clamped };
}

/** Convenience wrapper: builds the cost lookup from the tenant's recipes. */
export async function buildRedemptionGuardrail(
  tenantId: string,
  minMarginPct: number
): Promise<RedemptionGuardrail> {
  const matcher = await buildSalesMatcher(tenantId);
  const costById = new Map(matcher.items.map((i) => [i.id, i.costPerServing]));
  return {
    minMarginPct,
    costPerServing: (menuItemId) =>
      (menuItemId != null ? costById.get(menuItemId) : undefined) ?? 0,
  };
}

/* ------------------------------ member + ledger DTOs ------------------------------ */

export interface MemberRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  tenantId: string | null;
  loyaltyPoints: number;
  loyaltyLifetimePoints: number;
  visitCount: number;
  createdAt: Date;
}

export function toLoyaltyMemberDTO(member: MemberRow): LoyaltyMemberDTO {
  const tier = tierFor(member.loyaltyLifetimePoints);
  const next = nextTierFor(member.loyaltyLifetimePoints);
  return {
    id: member.id,
    name: member.name,
    email: member.email,
    phone: member.phone,
    points: member.loyaltyPoints,
    lifetimePoints: member.loyaltyLifetimePoints,
    tier: tier.key,
    tierMultiplier: tier.multiplier,
    nextTier: next?.key ?? null,
    nextTierThreshold: next?.threshold ?? null,
    pointsToNextTier: next ? Math.max(0, next.threshold - member.loyaltyLifetimePoints) : 0,
    visitCount: member.visitCount,
    joinedAt: member.createdAt.toISOString(),
  };
}

export interface LoyaltyTransactionRow {
  id: string;
  kind: string;
  points: number;
  orderNumber: number | null;
  rewardId: string | null;
  rewardName: string | null;
  discountAmount: number;
  clamped: boolean;
  note: string | null;
  createdAt: Date;
  user?: { id: string; name: string; email: string } | null;
}

export function toLoyaltyTransactionDTO(tx: LoyaltyTransactionRow): LoyaltyTransactionDTO {
  return {
    id: tx.id,
    kind: tx.kind as LoyaltyTransactionDTO["kind"],
    points: tx.points,
    orderNumber: tx.orderNumber,
    rewardId: tx.rewardId,
    rewardName: tx.rewardName,
    discountAmount: tx.discountAmount,
    clamped: tx.clamped,
    note: tx.note,
    createdAt: tx.createdAt.toISOString(),
    memberName: tx.user?.name ?? null,
    memberEmail: tx.user?.email ?? null,
  };
}

/** Builds the member-facing profile payload (profile + catalog + ledger). */
export async function buildLoyaltyProfileResponse(
  member: MemberRow
): Promise<LoyaltyProfileResponse> {
  const [rewards, transactions] = await Promise.all([
    db.reward.findMany({
      where: { tenantId: member.tenantId ?? undefined, isActive: true },
      include: { menuItem: true },
      orderBy: [{ pointsCost: "asc" }, { createdAt: "desc" }],
    }),
    db.loyaltyTransaction.findMany({
      where: { userId: member.id },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  ]);

  return {
    profile: toLoyaltyMemberDTO(member),
    rewards: rewards.map((r) => toRewardDTO(r)),
    transactions: transactions.map((t) => toLoyaltyTransactionDTO({ ...t, user: null })),
    // Client hint: which rewards are currently affordable with the balance.
    affordableRewardIds: rewards
      .filter((r) => r.pointsCost <= member.loyaltyPoints)
      .map((r) => r.id),
  };
}

