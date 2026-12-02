"use client";

import { Badge } from "@/components/ui/badge";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { OrderStatus, PaymentStatus, Plan, TenantStatus, UserRole } from "@/lib/types";

const TENANT_STATUS_STYLES: Record<TenantStatus, string> = {
  PENDING_VERIFICATION:
    "border-dashed bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/50",
  ACTIVE: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
  TRIAL: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30",
  SUSPENDED: "bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/30",
};

const TENANT_STATUS_KEYS: Record<TenantStatus, string> = {
  PENDING_VERIFICATION: "status.tenant.pendingVerification",
  ACTIVE: "status.tenant.active",
  TRIAL: "status.tenant.trial",
  SUSPENDED: "status.tenant.suspended",
};

const ORDER_STATUS_STYLES: Record<OrderStatus, string> = {
  PENDING: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30",
  PREPARING: "bg-orange-500/10 text-orange-700 dark:text-orange-400 border-orange-500/30",
  READY: "bg-teal-500/10 text-teal-700 dark:text-teal-400 border-teal-500/30",
  COMPLETED: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
  CANCELLED: "bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/30",
};

const ORDER_STATUS_KEYS: Record<OrderStatus, string> = {
  PENDING: "status.order.pending",
  PREPARING: "status.order.preparing",
  READY: "status.order.ready",
  COMPLETED: "status.order.completed",
  CANCELLED: "status.order.cancelled",
};

const PLAN_STYLES: Record<Plan, string> = {
  FREE: "bg-muted text-muted-foreground border-border",
  PRO: "bg-primary/10 text-primary border-primary/30",
  ENTERPRISE: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30",
};

const PLAN_KEYS: Record<Plan, string> = {
  FREE: "status.plan.free",
  PRO: "status.plan.pro",
  ENTERPRISE: "status.plan.enterprise",
};

export function TenantStatusBadge({ status }: { status: TenantStatus }) {
  const { t } = useI18n();
  return (
    <Badge variant="outline" className={cn("font-medium", TENANT_STATUS_STYLES[status])}>
      {t(TENANT_STATUS_KEYS[status])}
    </Badge>
  );
}

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const { t } = useI18n();
  return (
    <Badge variant="outline" className={cn("font-medium", ORDER_STATUS_STYLES[status])}>
      {t(ORDER_STATUS_KEYS[status])}
    </Badge>
  );
}

const PAYMENT_STATUS_STYLES: Record<PaymentStatus, string> = {
  PAID: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
  UNPAID: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30",
};

const PAYMENT_STATUS_KEYS: Record<PaymentStatus, string> = {
  PAID: "status.payment.paid",
  UNPAID: "status.payment.unpaid",
};

/** PAID / UNPAID pill shared by the orders board and the invoices view. */
export function PaymentBadge({ status }: { status: PaymentStatus }) {
  const { t } = useI18n();
  return (
    <Badge variant="outline" className={cn("font-medium", PAYMENT_STATUS_STYLES[status])}>
      {t(PAYMENT_STATUS_KEYS[status])}
    </Badge>
  );
}

export function PlanBadge({ plan }: { plan: Plan }) {
  const { t } = useI18n();
  return (
    <Badge variant="outline" className={cn("font-medium", PLAN_STYLES[plan])}>
      {t(PLAN_KEYS[plan])}
    </Badge>
  );
}

const USER_ROLE_STYLES: Record<UserRole, string> = {
  SUPER_ADMIN: "bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/30",
  OWNER: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30",
  MANAGER: "bg-primary/10 text-primary border-primary/30",
  STAFF: "bg-muted text-muted-foreground border-border",
  // Phase 8 — loyalty member accounts (never rendered in staff UIs, but the
  // badge stays type-complete).
  CUSTOMER: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
};

const USER_ROLE_KEYS: Record<UserRole, string> = {
  SUPER_ADMIN: "status.role.superAdmin",
  OWNER: "status.role.owner",
  MANAGER: "status.role.manager",
  STAFF: "status.role.staff",
  CUSTOMER: "status.role.customer",
};

export function UserRoleBadge({ role }: { role: UserRole }) {
  const { t } = useI18n();
  return (
    <Badge variant="outline" className={cn("font-medium", USER_ROLE_STYLES[role])}>
      {t(USER_ROLE_KEYS[role])}
    </Badge>
  );
}

/** Translate a user role string (used outside badges too, e.g. sidebar captions). */
export function useRoleLabel(): (role: UserRole) => string {
  const { t } = useI18n();
  return (role: UserRole) => t(USER_ROLE_KEYS[role]);
}
