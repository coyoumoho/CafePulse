// CafePulse RBAC permission matrix — the single source of truth for
// role-based access control.
//
// The SERVER enforces every entry of this matrix inside `withAuth()`
// (src/lib/rbac.ts) on every protected API request. The CLIENT mirrors the
// same matrix via `can()` purely to hide controls the API would reject —
// client-side gating is a UX nicety, never a security boundary.
//
// Role hierarchy:
//   SUPER_ADMIN  platform owner — administers tenants (cafés) and all users
//   OWNER        tenant owner   — full control of their café workspace + team
//   MANAGER      shift manager  — runs the floor: menu + order statuses
//   STAFF        barista/cashier — day-to-day operations, read-mostly

import type { UserRole } from "@/lib/types";

export const PERMISSIONS = {
  // Platform administration (/api/admin/*)
  "admin:read": ["SUPER_ADMIN"],
  "admin:write": ["SUPER_ADMIN"],

  // Café workspace (/api/tenant/*)
  "overview:read": ["OWNER", "MANAGER", "STAFF"],
  "menu:read": ["OWNER", "MANAGER", "STAFF"],
  "menu:write": ["OWNER", "MANAGER"], // create + edit menu items
  "menu:delete": ["OWNER"], // permanently remove menu items
  "orders:read": ["OWNER", "MANAGER", "STAFF"],
  "orders:write": ["OWNER", "MANAGER", "STAFF"], // Phase 7 — waiter-assisted order entry (staff-initiated orders)
  "orders:status": ["OWNER", "MANAGER"], // move tickets through statuses
  "orders:settle": ["OWNER", "MANAGER"], // settle payment + finalize invoice
  "staff:manage": ["OWNER"], // user management endpoints

  // Phase 2 — tables & QR system
  "tables:read": ["OWNER", "MANAGER", "STAFF"],
  "tables:write": ["OWNER", "MANAGER"], // create/edit/regenerate/delete tables + QR

  // Phase 2 — kitchen display system
  "kitchen:read": ["OWNER", "MANAGER", "STAFF"],
  "kitchen:update": ["OWNER", "MANAGER", "STAFF"], // advance ticket statuses

  // Phase 2 — invoices
  "invoices:read": ["OWNER", "MANAGER", "STAFF"],
  "invoices:print": ["OWNER", "MANAGER", "STAFF"],

  // Phase 2 — workspace settings
  "settings:read": ["OWNER", "MANAGER", "STAFF"],
  "settings:write": ["OWNER"],

  // Phase 3 — analytics, KPIs & financial reporting (café admin level).
  // Strictly validated server-side on EVERY analytics/reporting endpoint.
  "analytics:read": ["OWNER", "MANAGER"],
  "reports:export": ["OWNER", "MANAGER"],

  // Phase 3 — inventory, recipes & stock movements
  "inventory:read": ["OWNER", "MANAGER", "STAFF"],
  "inventory:write": ["OWNER", "MANAGER"], // ingredients, recipes, restock, adjustments

  // Phase 4 — Smart Module: predictive analytics & dynamic pricing.
  // Forecast runs, weather overrides, calendar events, pricing rules and the
  // confidence audit trail are management-level, strictly tenant-scoped.
  "smart:read": ["OWNER", "MANAGER"],
  "smart:write": ["OWNER", "MANAGER"], // run forecasts, rules CRUD, overrides, events CRUD

  // Phase 5 — Waste Tracking module: scale/POS waste intake, ingredient-loss
  // analysis, prep adjustments and surplus-repurposing specials. Logging waste
  // is a floor operation (every role, kitchen staff included); running the
  // analysis engines, adopting prep plans, publishing specials and deleting
  // logs are management-level.
  "waste:read": ["OWNER", "MANAGER", "STAFF"],
  "waste:log": ["OWNER", "MANAGER", "STAFF"], // log discard events (scale / POS / manual)
  "waste:manage": ["OWNER", "MANAGER"], // run engines, adopt/dismiss suggestions, delete logs

  // Phase 8 — Digital Loyalty & Rewards program: points engine, rewards
  // catalog, members and the redemption ledger. Management-level (the program
  // drives pricing/margin decisions); members themselves interact through the
  // PUBLIC /api/public/loyalty/* endpoints with their own member tokens.
  "loyalty:read": ["OWNER", "MANAGER"],
  "loyalty:manage": ["OWNER", "MANAGER"], // rewards CRUD, program settings, point adjustments
} as const satisfies Record<string, readonly UserRole[]>;

export type Permission = keyof typeof PERMISSIONS;

/** Mirrors the server matrix: true when `role` is allowed to perform `permission`. */
export function can(role: UserRole | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  return (PERMISSIONS[permission] as readonly UserRole[]).includes(role);
}

/** Human-readable list, e.g. ["OWNER","MANAGER"] -> "owner or manager". */
export function humanizeRoles(roles: readonly UserRole[]): string {
  return roles.map((r) => r.toLowerCase().replace(/_/g, " ")).join(" or ");
}
