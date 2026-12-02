"use client";

// Notification presentation layer — icons, colors and the trilingual
// title/message resolver.
//
// The API persists canonical English strings, but the CLIENT localizes every
// notification via `notif.<TYPE>.title` / `notif.<TYPE>.message` i18n keys
// interpolated with the payload. Payload entities arrive per-language
// (`item`/`itemAr`/`itemFr`, `items`/`itemsAr`/`itemsFr`) and some values are
// enums that map onto existing dictionary keys (waste reasons, roles, units) —
// resolved here so every view (toast, drawer, KDS) renders identically.

import {
  AlertTriangle,
  Bell,
  BellRing,
  ChefHat,
  ClipboardList,
  Hourglass,
  PackageX,
  Sparkles,
  UserPlus,
  Users,
  BadgePercent,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import type { NotificationDTO, NotificationType } from "@/lib/types";

/* ------------------------------ type visuals ------------------------------ */

interface NotificationVisual {
  icon: LucideIcon;
  /** Icon chip classes (dark-mode aware). */
  chip: string;
}

const VISUALS: Record<NotificationType, NotificationVisual> = {
  ORDER_NEW: { icon: ClipboardList, chip: "bg-primary/10 text-primary" },
  ORDER_READY: { icon: ChefHat, chip: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" },
  ORDER_CANCELLED: { icon: AlertTriangle, chip: "bg-destructive/10 text-destructive" },
  BILL_REQUESTED: { icon: BellRing, chip: "bg-amber-500/10 text-amber-600 dark:text-amber-400" },
  TABLE_IDLE: { icon: Hourglass, chip: "bg-amber-500/10 text-amber-600 dark:text-amber-400" },
  STOCK_LOW: { icon: AlertTriangle, chip: "bg-amber-500/10 text-amber-600 dark:text-amber-400" },
  STOCK_OUT: { icon: PackageX, chip: "bg-destructive/10 text-destructive" },
  WASTE_HIGH: { icon: AlertTriangle, chip: "bg-destructive/10 text-destructive" },
  PREP_ADJUSTMENT: { icon: BadgePercent, chip: "bg-primary/10 text-primary" },
  SURPLUS_SPECIAL: { icon: Sparkles, chip: "bg-primary/10 text-primary" },
  STAFF_JOINED: { icon: UserPlus, chip: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" },
  STAFF_ROLE_CHANGED: { icon: Users, chip: "bg-primary/10 text-primary" },
  TRIAL_EXPIRING: { icon: Hourglass, chip: "bg-amber-500/10 text-amber-600 dark:text-amber-400" },
};

export function notificationVisual(type: NotificationType): NotificationVisual {
  return VISUALS[type] ?? { icon: Bell, chip: "bg-primary/10 text-primary" };
}

/** Icon chip rendered identically in the toasts and the notification drawer. */
export function NotificationIcon({ type, className }: { type: NotificationType; className?: string }) {
  const visual = notificationVisual(type);
  const Icon = visual.icon;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-lg",
        visual.chip,
        className
      )}
    >
      <Icon className="h-4.5 w-4.5" />
    </span>
  );
}

/* ------------------------------ localization ------------------------------ */

/** Enum code (OVER_PREP…) → dictionary suffix (overPrep…). */
function camelEnum(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .map((part, i) => (i === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join("");
}

/** Inventory unit code → existing dictionary key suffix (g | ml | unit). */
function unitKey(unit: string): string {
  if (unit === "g") return "inventory.unitG";
  if (unit === "ml") return "inventory.unitMl";
  return "inventory.unitUnit";
}

/**
 * Resolves the interpolation vars for the active language: localized entity
 * variants (`<key>Ar` / `<key>Fr`) win over the canonical value, and enum-ish
 * values (waste reason, role, unit) map onto the existing dictionary keys.
 */
export function resolvePayloadVars(
  payload: Record<string, string | number>,
  lang: string,
  t: (key: string) => string
): Record<string, string | number> {
  const suffix = lang === "ar" ? "Ar" : lang === "fr" ? "Fr" : null;
  const vars: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (key === "itemAr" || key === "itemFr" || key === "itemsAr" || key === "itemsFr") continue;
    if (key === "reason" && typeof value === "string") {
      vars.reason = t(`waste.reason.${camelEnum(value)}`);
      continue;
    }
    if ((key === "role" || key === "from" || key === "to") && typeof value === "string") {
      vars[key] = t(`status.role.${value.toLowerCase()}`);
      continue;
    }
    if (key === "unit" && typeof value === "string") {
      vars.unit = t(unitKey(value));
      continue;
    }
    if (suffix && (key === "item" || key === "items")) {
      const localized = payload[`${key}${suffix}`];
      if (typeof localized === "string" && localized.trim()) {
        vars[key] = localized;
        continue;
      }
    }
    vars[key] = value;
  }
  return vars;
}

/** Title key with special variants (self role change, ended trial). */
function titleKeyOf(n: NotificationDTO): string {
  if (n.type === "STAFF_ROLE_CHANGED" && n.payload.self) return `notif.${n.type}.titleSelf`;
  if (n.type === "TRIAL_EXPIRING" && Number(n.payload.days) <= 0) return `notif.${n.type}.titleEnded`;
  // Phase 7 — waiter-entered orders carry the entering staff member.
  if (n.type === "ORDER_NEW" && n.payload.waiter !== undefined) return `notif.${n.type}.titleStaff`;
  return `notif.${n.type}.title`;
}

/** Message key with special variants (no table, no affected items, self, ended). */
function messageKeyOf(n: NotificationDTO): string {
  const type = n.type;
  if (
    (type === "ORDER_NEW" || type === "ORDER_READY" || type === "ORDER_CANCELLED") &&
    n.payload.table === undefined
  ) {
    return `notif.${type}.messageNoTable`;
  }
  if (type === "STOCK_OUT" && !String(n.payload.items ?? "").trim()) {
    return `notif.${type}.messageNoItems`;
  }
  if (type === "STAFF_ROLE_CHANGED" && n.payload.self) return `notif.${type}.messageSelf`;
  if (type === "TRIAL_EXPIRING" && Number(n.payload.days) <= 0) return `notif.${type}.messageEnded`;
  // Phase 7 — waiter-entered orders carry the entering staff member.
  if (type === "ORDER_NEW" && n.payload.waiter !== undefined) return `notif.${type}.messageStaff`;
  return `notif.${type}.message`;
}

/** Localized title (falls back to the stored canonical string when the key is missing). */
export function useNotificationTitle(): (n: NotificationDTO) => string {
  const { t, lang } = useI18n();
  return (n) => {
    const key = titleKeyOf(n);
    const localized = t(key, resolvePayloadVars(n.payload, lang, t));
    return localized === key ? n.title : localized;
  };
}

/** Localized message (falls back to the stored canonical string when the key is missing). */
export function useNotificationMessage(): (n: NotificationDTO) => string {
  const { t, lang } = useI18n();
  return (n) => {
    const key = messageKeyOf(n);
    const localized = t(key, resolvePayloadVars(n.payload, lang, t));
    return localized === key ? n.message : localized;
  };
}

/** Combined title+message hook for one-render usage. */
export function useNotificationText(): (n: NotificationDTO) => { title: string; message: string } {
  const title = useNotificationTitle();
  const message = useNotificationMessage();
  return (n) => ({ title: title(n), message: message(n) });
}
