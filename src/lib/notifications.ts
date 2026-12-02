// CafePulse — server-side realtime notification & alert engine (Phase 6).
//
// Every operational event fans out ONE persisted Notification row PER targeted
// recipient (so `isRead` is personal), then broadcasts `notification:new` to
// that user's private hub room (`user:<id>`) — the client subscribes to both
// the tenant room and its own user room, so delivery is precise and no
// notification ever leaks to a non-targeted member of the workspace.
//
// Titles/messages are stored canonically in English (audit fallback); the
// client localizes via `notif.<TYPE>.title` / `notif.<TYPE>.message` i18n keys
// interpolated with `payload` (item names are carried per-language as
// `<key>Ar` / `<key>Fr`).
//
// Threshold alerts (low/out of stock) are deduped per entity so a busy dinner
// rush never spams the same ingredient twice inside the window.

import { db } from "@/lib/db";
import { broadcast } from "@/lib/realtime";
import { effectiveTrialEndsAt } from "@/lib/subscription";
import {
  NOTIFICATION_TYPES,
  type NotificationDTO,
  type NotificationType,
  type UserRole,
} from "@/lib/types";

/** Standard CaféPulse trial window (days) — matches the seeded TRIAL tenants. */
export const TRIAL_DAYS = 14;

/** Dedupe window for ingredient stock threshold alerts. */
const STOCK_DEDUPE_MS = 6 * 60 * 60 * 1000;

export interface NotifyInput {
  type: NotificationType;
  /** Canonical fallback title (English). */
  title: string;
  /** Canonical fallback message (English). */
  message: string;
  /** Hash-route deep link, e.g. "dashboard/orders". */
  link?: string | null;
  /** Dedupe/context key: orderId, tableId, ingredientId, userId... */
  entityId?: string | null;
  /** Localization params for the client ({table, number, count, item...}). */
  payload?: Record<string, string | number>;
  /** Skip creation entirely when the same type+entity fired within this window. */
  dedupeMs?: number;
  /** The acting user (never notified about their own action). */
  excludeUserId?: string | null;
}

type NotificationRow = {
  id: string;
  tenantId: string;
  userId: string;
  role: string;
  type: string;
  title: string;
  message: string;
  link: string | null;
  entityId: string | null;
  payloadJson: string;
  isRead: boolean;
  createdAt: Date;
};

/** DB row → wire DTO (payload parsed, dates ISO). */
export function toNotificationDTO(row: NotificationRow): NotificationDTO {
  let payload: Record<string, string | number> = {};
  try {
    const parsed = JSON.parse(row.payloadJson) as Record<string, unknown>;
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string" || typeof value === "number") payload[key] = value;
    }
  } catch {
    payload = {};
  }
  return {
    id: row.id,
    type: (NOTIFICATION_TYPES as readonly string[]).includes(row.type)
      ? (row.type as NotificationType)
      : "ORDER_NEW",
    title: row.title,
    message: row.message,
    link: row.link,
    payload,
    isRead: row.isRead,
    createdAt: row.createdAt.toISOString(),
  };
}

/** True when a same-type/same-entity notification fired within the window. */
async function firedRecently(
  tenantId: string,
  type: NotificationType,
  entityId: string | null | undefined,
  windowMs: number
): Promise<boolean> {
  if (!entityId) return false;
  const since = new Date(Date.now() - windowMs);
  const recent = await db.notification.findFirst({
    where: { tenantId, type, entityId, createdAt: { gte: since } },
    select: { id: true },
  });
  return recent !== null;
}

/**
 * Fan a notification out to every ACTIVE member of the tenant holding one of
 * `roles` (the actor is excluded). One persisted row per recipient + one
 * `notification:new` broadcast per recipient's private user room.
 */
export async function notifyRoles(
  tenantId: string,
  roles: readonly UserRole[],
  input: NotifyInput
): Promise<NotificationDTO[]> {
  try {
    if (input.dedupeMs && (await firedRecently(tenantId, input.type, input.entityId, input.dedupeMs))) {
      return [];
    }
    const recipients = await db.user.findMany({
      where: {
        tenantId,
        isActive: true,
        role: { in: [...roles] },
        ...(input.excludeUserId ? { id: { not: input.excludeUserId } } : {}),
      },
      select: { id: true, role: true },
    });
    const payloadJson = JSON.stringify(input.payload ?? {});
    const sent: NotificationDTO[] = [];
    for (const recipient of recipients) {
      const row = await db.notification.create({
        data: {
          tenantId,
          userId: recipient.id,
          role: recipient.role,
          type: input.type,
          title: input.title,
          message: input.message,
          link: input.link ?? null,
          entityId: input.entityId ?? null,
          payloadJson,
        },
      });
      const dto = toNotificationDTO(row);
      sent.push(dto);
      // Private per-user room — only this recipient's clients receive it.
      await broadcast(`user:${recipient.id}`, "notification:new", { notification: dto });
    }
    return sent;
  } catch (err) {
    // A notification failure must NEVER break the operation that triggered it.
    console.error("[notifications] notifyRoles failed", err);
    return [];
  }
}

/** Target exactly one user (e.g. "your role was changed"). */
export async function notifyUser(
  tenantId: string,
  userId: string,
  input: NotifyInput
): Promise<NotificationDTO | null> {
  try {
    const recipient = await db.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, isActive: true },
    });
    if (!recipient || !recipient.isActive) return null;
    const row = await db.notification.create({
      data: {
        tenantId,
        userId: recipient.id,
        role: recipient.role,
        type: input.type,
        title: input.title,
        message: input.message,
        link: input.link ?? null,
        entityId: input.entityId ?? null,
        payloadJson: JSON.stringify(input.payload ?? {}),
      },
    });
    const dto = toNotificationDTO(row);
    await broadcast(`user:${recipient.id}`, "notification:new", { notification: dto });
    return dto;
  } catch (err) {
    console.error("[notifications] notifyUser failed", err);
    return null;
  }
}

/**
 * Post-deduction ingredient threshold sweep: after an order, a waste event or
 * a manual adjustment moved stock, check every touched ingredient and alert
 * Managers + Owners when it dropped below its minimum or reached zero.
 *
 * STOCK_OUT additionally carries the sold-out warning: the menu items whose
 * recipes burn this ingredient (up to 3 named), so the team knows exactly
 * what is about to stop being servable.
 */
export async function checkIngredientStockAlerts(
  tenantId: string,
  ingredientIds: readonly string[],
  opts: { excludeUserId?: string | null } = {}
): Promise<void> {
  if (ingredientIds.length === 0) return;
  try {
    const ingredients = await db.ingredient.findMany({
      where: { id: { in: [...ingredientIds] }, tenantId },
    });
    const outIds = ingredients.filter((i) => i.stockQty <= 0).map((i) => i.id);
    const lowIds = ingredients
      .filter((i) => i.stockQty > 0 && i.lowStockAt > 0 && i.stockQty <= i.lowStockAt)
      .map((i) => i.id);

    for (const ingredient of ingredients) {
      const isOut = ingredient.stockQty <= 0;
      const isLow = !isOut && ingredient.lowStockAt > 0 && ingredient.stockQty <= ingredient.lowStockAt;
      if (!isOut && !isLow) continue;

      // Sold-out warning: which menu items burn this ingredient?
      let items = "";
      let itemsAr = "";
      let itemsFr = "";
      if (isOut) {
        const recipes = await db.recipeItem.findMany({
          where: { ingredientId: ingredient.id },
          include: { menuItem: { select: { name: true, nameAr: true, nameFr: true, tenantId: true } } },
          take: 12,
        });
        const mine = recipes.filter((r) => r.menuItem.tenantId === tenantId).slice(0, 3);
        items = mine.map((r) => r.menuItem.name).join(", ");
        itemsAr = mine.map((r) => r.menuItem.nameAr || r.menuItem.name).join("، ");
        itemsFr = mine.map((r) => r.menuItem.nameFr || r.menuItem.name).join(", ");
      }

      const roundedStock = Math.round(ingredient.stockQty * 100) / 100;
      await notifyRoles(tenantId, ["MANAGER", "OWNER"], {
        type: isOut ? "STOCK_OUT" : "STOCK_LOW",
        title: isOut ? `Out of stock: ${ingredient.name}` : `Low stock: ${ingredient.name}`,
        message: isOut
          ? `${ingredient.name} is at ${roundedStock} ${ingredient.unit}. Check menu items that use it.`
          : `${ingredient.name} dropped to ${roundedStock} ${ingredient.unit} (minimum ${ingredient.lowStockAt}).`,
        link: "dashboard/inventory",
        entityId: ingredient.id,
        dedupeMs: STOCK_DEDUPE_MS,
        excludeUserId: opts.excludeUserId ?? null,
        payload: {
          item: ingredient.name,
          itemAr: ingredient.nameAr || ingredient.name,
          itemFr: ingredient.nameFr || ingredient.name,
          stock: roundedStock,
          unit: ingredient.unit,
          min: ingredient.lowStockAt,
          ...(isOut ? { items, itemsAr, itemsFr } : {}),
        },
      });
    }
  } catch (err) {
    console.error("[notifications] stock alert sweep failed", err);
  }
}

/**
 * Lazy time-based alert sweep, evaluated whenever any team member's
 * notification center is fetched (poll + realtime fallbacks make this
 * effectively continuous):
 *
 *   1. TABLE_IDLE — an OPEN sitting with no cart/order activity for longer
 *      than the tenant's configured idle threshold (45 min default, 0 = off).
 *   2. TRIAL_EXPIRING — the Owner's trial window is ending (once per day).
 *
 * Both are deduped per entity so the sweep is idempotent.
 */
export async function runNotificationSweep(tenantId: string): Promise<void> {
  try {
    const tenant = await db.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) return;

    /* -- idle table sessions -- */
    if (tenant.idleTableAlertMin > 0) {
      const idleBefore = new Date(Date.now() - tenant.idleTableAlertMin * 60 * 1000);
      const candidates = await db.tableSession.findMany({
        where: {
          tenantId,
          status: "OPEN",
          updatedAt: { lt: idleBefore },
        },
        include: { table: { select: { id: true, number: true, label: true } } },
        take: 10,
      });
      for (const session of candidates) {
        // Placing an order is ALSO activity: a sitting whose latest order is
        // more recent than the threshold is NOT idle (the guests are being
        // served — cart lines only record pre-order activity).
        const latestOrder = await db.order.findFirst({
          where: { sessionId: session.id, status: { not: "CANCELLED" } },
          orderBy: { createdAt: "desc" },
          select: { createdAt: true },
        });
        const lastActivity =
          latestOrder && latestOrder.createdAt > session.updatedAt
            ? latestOrder.createdAt
            : session.updatedAt;
        if (lastActivity >= idleBefore) continue;

        await notifyRoles(tenantId, ["STAFF", "MANAGER", "OWNER"], {
          type: "TABLE_IDLE",
          title: `Table ${session.table.number} is idle`,
          message: `Table ${session.table.number} has been idle for over ${tenant.idleTableAlertMin} minutes. Check on the guests.`,
          link: "dashboard/tables",
          entityId: session.table.id,
          // Re-alert at most once per idle window per table.
          dedupeMs: tenant.idleTableAlertMin * 60 * 1000,
          payload: { table: session.table.number, minutes: tenant.idleTableAlertMin },
        });
      }
    }

    /* -- trial expiration reminder (Owners, once per day) -- */
    if (tenant.status === "TRIAL") {
      // The explicit sign-up trial window, with the legacy createdAt fallback.
      const trialEndsAt = effectiveTrialEndsAt(tenant).getTime();
      const daysLeft = Math.ceil((trialEndsAt - Date.now()) / (24 * 60 * 60 * 1000));
      if (daysLeft <= 3) {
        const shownDays = Math.max(0, daysLeft);
        await notifyRoles(tenantId, ["OWNER"], {
          type: "TRIAL_EXPIRING",
          title: daysLeft > 0 ? "Your trial ends soon" : "Your trial has ended",
          message:
            daysLeft > 0
              ? `The CafePulse trial for ${tenant.name} ends in ${shownDays} day(s).`
              : `The CafePulse trial for ${tenant.name} has ended. Upgrade to keep every feature.`,
          link: "dashboard/settings",
          entityId: tenantId,
          dedupeMs: 24 * 60 * 60 * 1000,
          payload: { days: shownDays, name: tenant.name },
        });
      }
    }
  } catch (err) {
    console.error("[notifications] sweep failed", err);
  }
}
