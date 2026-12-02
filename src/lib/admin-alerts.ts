// #54 — Multi-channel immediate Super Admin alerts.
//
// The instant a new registration lands (or a Cash Plus subscription payment
// confirmation is submitted), TWO notifications are dispatched in parallel —
// one per channel — carrying the user's details and selected plan:
//
//   • EMAIL → touilebabdelmounim74@gmail.com   (full subject + body)
//   • SMS   → +212621862014                     (compact direct alert)
//
// Delivery model (honest by design):
//   • Every dispatch is PERSISTED with its fully-composed content — the Admin
//     Portal's live alert feed (polled near-real-time) is the in-app delivery
//     channel and always works.
//   • If an outbound gateway is configured via ADMIN_ALERT_WEBHOOK_URL, the
//     exact payload is POSTed there (3s timeout, best-effort) and the row is
//     marked SENT on 2xx / FAILED otherwise. With no gateway configured the
//     row stays LOGGED — delivered to the platform alert inbox only.
//
// Dispatch failures NEVER break the triggering request (registration /
// payment submission must always succeed) — errors are swallowed after
// logging.

import { db } from "@/lib/db";
import { SUPPORT_EMAIL } from "@/lib/subscription";
import { ADMIN_SMS_PHONE } from "@/lib/admin-phone";
import type { AdminAlertChannel, AdminAlertDelivery, AdminAlertKind } from "@/lib/types";

/** Both Super Admin alert destinations, by channel. */
export const ADMIN_ALERT_RECIPIENTS: Record<AdminAlertChannel, string> = {
  EMAIL: SUPPORT_EMAIL,
  SMS: ADMIN_SMS_PHONE,
};

const WEBHOOK_TIMEOUT_MS = 3_000;

/**
 * Best-effort outbound delivery through the configured gateway.
 * Returns the delivery status for the persisted row.
 */
async function deliverViaGateway(payload: Record<string, unknown>): Promise<AdminAlertDelivery> {
  const url = process.env.ADMIN_ALERT_WEBHOOK_URL;
  if (!url) return "LOGGED";
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
    return res.ok ? "SENT" : "FAILED";
  } catch {
    return "FAILED";
  }
}

interface AlertSpec {
  kind: AdminAlertKind;
  channel: AdminAlertChannel;
  subject: string;
  body: string;
  tenantId?: string | null;
  tenantName?: string | null;
  payload: Record<string, unknown>;
}

/** Persists one dispatch row and attempts its outbound delivery. */
async function dispatch(spec: AlertSpec): Promise<void> {
  const recipient = ADMIN_ALERT_RECIPIENTS[spec.channel];
  const status = await deliverViaGateway({
    kind: spec.kind,
    channel: spec.channel,
    recipient,
    subject: spec.subject,
    body: spec.body,
    tenantId: spec.tenantId ?? null,
    ...spec.payload,
  });
  await db.adminAlert.create({
    data: {
      kind: spec.kind,
      channel: spec.channel,
      recipient,
      subject: spec.subject,
      body: spec.body,
      tenantId: spec.tenantId ?? null,
      tenantName: spec.tenantName ?? null,
      payloadJson: JSON.stringify(spec.payload),
      status,
      deliveredAt: status === "LOGGED" ? null : new Date(),
    },
  });
}

/**
 * Fires the INSTANT dual-channel alert for a new workspace registration.
 * Carries the registrant's details and their selected plan.
 */
export async function notifySuperAdminOfRegistration(input: {
  ownerName: string;
  ownerEmail: string;
  cafeName: string;
  slug: string;
  plan: string;
  tenantId: string;
}): Promise<void> {
  const registeredAt = new Date();
  const stamp = registeredAt.toISOString().replace("T", " ").slice(0, 16) + " UTC";
  const payload = {
    ownerName: input.ownerName,
    ownerEmail: input.ownerEmail,
    cafeName: input.cafeName,
    slug: input.slug,
    plan: input.plan,
    tenantId: input.tenantId,
  };

  try {
    await Promise.all([
      dispatch({
        kind: "REGISTRATION",
        channel: "EMAIL",
        subject: `[CafePulse] New registration pending verification — ${input.cafeName}`,
        body: [
          "A new workspace just registered and is PENDING VERIFICATION.",
          "",
          `Cafe:            ${input.cafeName}  (/${input.slug})`,
          `Owner:           ${input.ownerName}  <${input.ownerEmail}>`,
          `Selected plan:   ${input.plan} — 14-day free trial (app value 1,000 MAD, subscription 149 MAD)`,
          `Registered at:   ${stamp}`,
          "",
          "The workspace stays locked until you clear it from the Admin Portal:",
          "Tenants -> the pending row -> \"Activate Workspace\" (one click).",
        ].join("\n"),
        tenantId: input.tenantId,
        tenantName: input.cafeName,
        payload,
      }),
      dispatch({
        kind: "REGISTRATION",
        channel: "SMS",
        subject: "New CafePulse registration",
        body:
          `CafePulse: new signup "${input.cafeName}" (${input.plan}) by ${input.ownerName} <${input.ownerEmail}> ` +
          `is pending verification. Activate it in the Admin Portal.`,
        tenantId: input.tenantId,
        tenantName: input.cafeName,
        payload,
      }),
    ]);
  } catch (err) {
    console.error("[admin-alerts] registration dispatch failed", err);
  }
}

/**
 * Fires the INSTANT dual-channel alert when an owner submits a Cash Plus
 * payment confirmation — the Super Admin verifies it to activate the
 * subscription (+30 days).
 */
export async function notifySuperAdminOfPaymentSubmission(input: {
  tenantId: string;
  tenantName: string;
  submitterEmail: string;
  reference: string;
  amount: number;
  currency: string;
  note?: string | null;
}): Promise<void> {
  const stamp = new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC";
  const payload = {
    tenantId: input.tenantId,
    tenantName: input.tenantName,
    submitterEmail: input.submitterEmail,
    reference: input.reference,
    amount: input.amount,
    currency: input.currency,
    note: input.note ?? null,
  };

  try {
    await Promise.all([
      dispatch({
        kind: "PAYMENT_SUBMISSION",
        channel: "EMAIL",
        subject: `[CafePulse] Cash Plus payment submitted — ${input.tenantName}`,
        body: [
          `A Cash Plus payment confirmation was submitted by ${input.tenantName} and awaits verification.`,
          "",
          `Workspace:   ${input.tenantName}`,
          `Payer:      ${input.submitterEmail}`,
          `Method:     Cash Plus (RIB on file)`,
          `Amount:     ${input.amount} ${input.currency}`,
          `Reference:  ${input.reference}`,
          ...(input.note ? [`Note:       ${input.note}`] : []),
          `Submitted:  ${stamp}`,
          "",
          "Approve it in the Admin Portal (Payments) to extend the workspace subscription by 30 days.",
        ].join("\n"),
        tenantId: input.tenantId,
        tenantName: input.tenantName,
        payload,
      }),
      dispatch({
        kind: "PAYMENT_SUBMISSION",
        channel: "SMS",
        subject: "CafePulse payment verification",
        body:
          `CafePulse: ${input.tenantName} submitted a ${input.amount} ${input.currency} Cash Plus payment ` +
          `(ref ${input.reference}). Verify it in the Admin Portal to activate the subscription.`,
        tenantId: input.tenantId,
        tenantName: input.tenantName,
        payload,
      }),
    ]);
  } catch (err) {
    console.error("[admin-alerts] payment submission dispatch failed", err);
  }
}
