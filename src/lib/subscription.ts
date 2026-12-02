// Subscription & 14-day free trial engine (Cash Plus integration).
//
// Commercial constants — the single source of truth for the pricing shown on
// the landing page, the Cash Plus payment modal and the subscription APIs:
//
//   • APPLICATION_VALUE_MAD  1,000 MAD — the full value of the application
//   • SUBSCRIPTION_MAD       149 MAD   — the active subscription offer
//   • SUBSCRIPTION_DAYS      30 days granted by each approved payment
//   • TRIAL_DAYS             14 days free on every new sign-up
//
//   • SUPPORT_EMAIL  every support inquiry routes here (Contact Us page,
//                    payment notifications, the dashboard help links)
//   • CASH_PLUS_RIB  the Cash Plus / bank RIB the 149 MAD is sent to
//
// Trial state is derived from the tenant row:
//
//   SUBSCRIBED      subscriptionUntil > now (an approved Cash Plus payment)
//   TRIAL           trialEndsAt > now (the 14-day window is running)
//   TRIAL_EXPIRED   trialEndsAt elapsed and no active subscription
//   ACTIVE          no trial window at all (grandfathered ACTIVE workspaces
//                   like the primary demo — never locks)

export const APPLICATION_VALUE_MAD = 1000;
export const SUBSCRIPTION_MAD = 149;
export const SUBSCRIPTION_DAYS = 30;
export const TRIAL_DAYS = 14;

/** Every support inquiry routes to this inbox. */
export const SUPPORT_EMAIL = "touilebabdelmounim74@gmail.com";

/** The Cash Plus / bank RIB the 149 MAD subscription is sent to. */
export const CASH_PLUS_RIB = "835780030017326290100360";

/** Formatted RIB display (groups of 4 for easy reading/typing). */
export const CASH_PLUS_RIB_FORMATTED = "8357 8003 0017 3262 9010 0360";

export type SubscriptionState =
  | { state: "SUBSCRIBED"; until: Date }
  | { state: "TRIAL"; endsAt: Date }
  | { state: "TRIAL_EXPIRED"; endedAt: Date }
  | { state: "ACTIVE" };

/**
 * Derives the workspace's live subscription state from the tenant row.
 * An active subscription always wins over an expired trial.
 *
 * Legacy rows: tenants created before the explicit trialEndsAt field (e.g.
 * the seeded demo TRIAL workspaces) fall back to status TRIAL +
 * createdAt + TRIAL_DAYS, so their countdown shows too.
 */
export function computeSubscriptionState(tenant: {
  trialEndsAt: Date | null;
  subscriptionUntil: Date | null;
  status?: string | null;
  createdAt?: Date | null;
}): SubscriptionState {
  const now = Date.now();
  if (tenant.subscriptionUntil && tenant.subscriptionUntil.getTime() > now) {
    return { state: "SUBSCRIBED", until: tenant.subscriptionUntil };
  }
  const trialEndsAt =
    tenant.trialEndsAt ??
    (tenant.status === "TRIAL" && tenant.createdAt
      ? new Date(tenant.createdAt.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000)
      : null);
  if (trialEndsAt) {
    if (trialEndsAt.getTime() > now) {
      return { state: "TRIAL", endsAt: trialEndsAt };
    }
    return { state: "TRIAL_EXPIRED", endedAt: trialEndsAt };
  }
  return { state: "ACTIVE" };
}

/** The effective trial end (explicit field, or createdAt + 14d legacy fallback). */
export function effectiveTrialEndsAt(tenant: {
  trialEndsAt: Date | null;
  createdAt: Date;
}): Date {
  return tenant.trialEndsAt ?? new Date(tenant.createdAt.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
}

export interface SubscriptionPaymentRow {
  id: string;
  tenantId: string;
  tenantName: string;
  submittedBy: string;
  submitterEmail: string;
  method: string;
  amount: number;
  currency: string;
  reference: string;
  note: string | null;
  status: string;
  reviewedBy: string | null;
  reviewNote: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
}

export interface SubscriptionPaymentDTO {
  id: string;
  tenantId: string;
  tenantName: string;
  submitterEmail: string;
  method: string;
  amount: number;
  currency: string;
  reference: string;
  note: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED";
  reviewedBy: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export function toSubscriptionPaymentDTO(p: SubscriptionPaymentRow): SubscriptionPaymentDTO {
  return {
    id: p.id,
    tenantId: p.tenantId,
    tenantName: p.tenantName,
    submitterEmail: p.submitterEmail,
    method: p.method,
    amount: p.amount,
    currency: p.currency,
    reference: p.reference,
    note: p.note,
    status: p.status as SubscriptionPaymentDTO["status"],
    reviewedBy: p.reviewedBy,
    reviewNote: p.reviewNote,
    reviewedAt: p.reviewedAt?.toISOString() ?? null,
    createdAt: p.createdAt.toISOString(),
  };
}
