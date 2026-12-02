// CafePulse strict server-side RBAC middleware.
//
// Every protected API route is wrapped in `withAuth()`, which acts as the
// mandatory authorization gate for the request:
//
//   1. AUTHENTICATION — the HTTP-only `cp_access` cookie must carry a
//      cryptographically valid, unexpired JWT access token. Anything else is
//      rejected immediately with 401 UNAUTHENTICATED.
//   2. ACCOUNT STATE — the user row is re-loaded from the database on EVERY
//      request. Deleted users get 401; deactivated users get 403
//      ACCOUNT_DISABLED. Deactivating an account kills its API access
//      instantly, even mid-session. Globally revoked sessions (password
//      change / forced sign-out — User.sessionsRevokedAt epoch) get 401 on
//      their very next request: immediate cross-device session revocation.
//   3. ROLE ENFORCEMENT — the role is read from the FRESH database row, never
//      from the JWT claims, so demotions/role changes take effect on the very
//      next request. If the caller's role is not in the permission matrix
//      entry for the route, the request is rejected with 403
//      INSUFFICIENT_ROLE and an ACCESS_DENIED entry is written to the audit
//      trail.
//   4. TENANT CONTEXT — `requireTenant` routes additionally demand a café
//      workspace membership (never SUPER_ADMIN) and reject members of
//      suspended workspaces with 403 TENANT_SUSPENDED.
//
// An additional Edge-level JWT pre-check (src/middleware.ts) guards the
// /api/admin/* and /api/tenant/* prefixes as defense in depth.

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { ACCESS_COOKIE, verifyAccessToken, toAuthUser, toTenantInfo } from "@/lib/auth";
import { PERMISSIONS, humanizeRoles, type Permission } from "@/lib/permissions";
import { logAudit } from "@/lib/audit";
import type { AuthUser, TenantInfo, TenantStatus, UserRole } from "@/lib/types";

/* ------------------------------ error model ------------------------------ */

export type ApiErrorCode =
  | "UNAUTHENTICATED" // 401 — missing/expired/invalid token or deleted user
  | "ACCOUNT_DISABLED" // 403 — account deactivated
  | "INSUFFICIENT_ROLE" // 403 — role lacks the required privilege level
  | "TENANT_REQUIRED" // 403 — route needs a café workspace the caller lacks
  | "TENANT_SUSPENDED" // 403 — the caller's café workspace is suspended
  | "TENANT_PENDING_VERIFICATION" // 403 — #54: workspace awaits Super Admin activation
  | "TARGET_PROTECTED"; // 403 — the acted-upon account cannot be managed

/** Structured authorization error. `error` stays a human-readable string for the UI. */
export function authzError(
  status: 401 | 403,
  code: ApiErrorCode,
  message: string,
  extra?: Record<string, unknown>
): NextResponse {
  return NextResponse.json({ error: message, code, ...extra }, { status });
}

/* ------------------------------ context types ------------------------------ */

export interface AuthContext {
  /** Fresh user snapshot from the database (role/active state is current). */
  user: AuthUser;
  /** The caller's café workspace, when they belong to one. */
  tenant: TenantInfo | null;
  tenantId: string | null;
}

export interface TenantAuthContext extends AuthContext {
  tenant: TenantInfo;
  tenantId: string;
  tenantStatus: TenantStatus;
}

type DbUserWithTenant = {
  id: string;
  email: string;
  name: string;
  role: string;
  tenantId: string | null;
  isActive: boolean;
  sessionsRevokedAt: Date | null;
  tenant: {
    id: string;
    name: string;
    slug: string;
    status: string;
    plan: string;
    createdAt: Date;
  } | null;
};

interface GuardOptions {
  /** Named permission from the matrix (preferred). */
  permission?: Permission;
  /** Explicit role allow-list (used when no matrix entry fits). */
  roles?: UserRole[];
  /** Route operates on a café workspace: caller must be a member of a non-suspended tenant. */
  requireTenant?: boolean;
}

export type RouteParams<TParams> = { params: Promise<TParams> };

export type AuthedHandler<TCtx extends AuthContext, TParams> = (
  req: NextRequest,
  ctx: TCtx,
  route: RouteParams<TParams>
) => Promise<NextResponse>;

/* ------------------------------ authentication ------------------------------ */

/**
 * Verifies the access-token JWT and re-validates the account in the database.
 * Returns the fresh user row on success, or the rejection response.
 */
async function authenticate(
  req: NextRequest
): Promise<{ ok: true; user: DbUserWithTenant } | { ok: false; res: NextResponse }> {
  const token = req.cookies.get(ACCESS_COOKIE)?.value;
  if (!token) {
    return {
      ok: false,
      res: authzError(401, "UNAUTHENTICATED", "Authentication required. Please sign in."),
    };
  }

  const session = await verifyAccessToken(token);
  if (!session) {
    return {
      ok: false,
      res: authzError(401, "UNAUTHENTICATED", "Your session is invalid or has expired. Please sign in again."),
    };
  }

  // Source of truth is the database, not the token claims: role changes,
  // deactivations and deletions apply to this very request.
  const user = await db.user.findUnique({ where: { id: session.id }, include: { tenant: true } });
  if (!user) {
    return {
      ok: false,
      res: authzError(401, "UNAUTHENTICATED", "Session is no longer valid. Please sign in again."),
    };
  }
  if (!user.isActive) {
    await auditDenial(user, req, "ACCOUNT_DISABLED", "Deactivated account attempted API access.");
    return {
      ok: false,
      res: authzError(403, "ACCOUNT_DISABLED", "Your account has been deactivated. Contact your café owner."),
    };
  }

  // Phase 9 — immediate global session revocation (Admin Account Security):
  // a password change (or forced sign-out) stamps sessionsRevokedAt on the
  // user row; any access token minted BEFORE that epoch is dead on its very
  // next request, so every OTHER device is signed out immediately — not just
  // when its 15-minute access token would have expired. The fresh token pair
  // handed to the device that performed the change is minted AFTER the epoch
  // and survives (2s tolerance absorbs the second-truncated JWT `iat`).
  if (
    user.sessionsRevokedAt &&
    session.issuedAt !== null &&
    session.issuedAt * 1000 < user.sessionsRevokedAt.getTime() - 2000
  ) {
    return {
      ok: false,
      res: authzError(
        401,
        "UNAUTHENTICATED",
        "Your session was revoked. Please sign in again."
      ),
    };
  }

  return { ok: true, user };
}

/** Best-effort ACCESS_DENIED audit entry (never throws, never blocks the response). */
async function auditDenial(
  user: Pick<DbUserWithTenant, "email" | "name">,
  req: NextRequest,
  code: string,
  details: string
): Promise<void> {
  await logAudit({
    actorEmail: user.email,
    actorName: user.name,
    action: "ACCESS_DENIED",
    targetType: "api",
    targetName: `${req.method} ${req.nextUrl.pathname}`,
    details: `${code} — ${details}`,
  });
}

/* ------------------------------ the middleware ------------------------------ */

/**
 * Wraps a protected route handler with strict server-side RBAC.
 *
 * Usage:
 *   export const GET = withAuth(
 *     { permission: "admin:read" },
 *     async (req, ctx) => { ... }
 *   );
 */
export function withAuth<TParams = Record<string, string>>(
  options: GuardOptions & { requireTenant: true },
  handler: AuthedHandler<TenantAuthContext, TParams>
): (req: NextRequest, route?: RouteParams<TParams>) => Promise<NextResponse>;
export function withAuth<TParams = Record<string, string>>(
  options?: GuardOptions,
  handler?: AuthedHandler<AuthContext, TParams>
): (req: NextRequest, route?: RouteParams<TParams>) => Promise<NextResponse>;
export function withAuth<TParams = Record<string, string>>(
  options: GuardOptions = {},
  handler?: AuthedHandler<AuthContext, TParams> | AuthedHandler<TenantAuthContext, TParams>
): (req: NextRequest, route?: RouteParams<TParams>) => Promise<NextResponse> {
  const run = handler as AuthedHandler<AuthContext, TParams>;

  return async (req: NextRequest, route?: RouteParams<TParams>): Promise<NextResponse> => {
    const auth = await authenticate(req);
    if (!auth.ok) return auth.res;
    const { user } = auth;

    // 1. Tenant context: this route operates on a café workspace.
    if (options.requireTenant) {
      if (user.role === "SUPER_ADMIN" || !user.tenantId || !user.tenant) {
        return authzError(
          403,
          "TENANT_REQUIRED",
          "No café workspace is associated with this account."
        );
      }
      // #54 — manual activation gateway: a newly registered workspace stays
      // PENDING_VERIFICATION and every workspace API stays locked until the
      // Super Admin explicitly clears it via the Admin Portal's one-click
      // "Activate Workspace" action (which starts the 14-day trial window).
      if (user.tenant.status === "PENDING_VERIFICATION") {
        return authzError(
          403,
          "TENANT_PENDING_VERIFICATION",
          "Your workspace is pending verification. We will activate it as soon as our team reviews your registration — usually within hours.",
          { pendingVerification: true }
        );
      }
      if (user.tenant.status === "SUSPENDED") {
        return authzError(
          403,
          "TENANT_SUSPENDED",
          "This café workspace is suspended. Please contact CafePulse support.",
          { suspended: true }
        );
      }
    }

    // 2. Role enforcement against the fresh database role.
    const allowedRoles =
      options.roles ?? (options.permission ? [...PERMISSIONS[options.permission]] : undefined);
    if (allowedRoles && !allowedRoles.includes(user.role as UserRole)) {
      await auditDenial(
        user,
        req,
        "INSUFFICIENT_ROLE",
        `Role ${user.role} is not permitted — requires ${humanizeRoles(allowedRoles)} privileges.`
      );
      return authzError(
        403,
        "INSUFFICIENT_ROLE",
        `Access denied: this action requires ${humanizeRoles(allowedRoles)} privileges.`,
        { requiredRoles: allowedRoles, role: user.role }
      );
    }

    const ctx: AuthContext = {
      user: toAuthUser(user),
      tenant: user.tenant ? toTenantInfo(user.tenant) : null,
      tenantId: user.tenantId,
    };
    const tenantCtx: TenantAuthContext = {
      ...ctx,
      tenant: ctx.tenant ?? {
        id: "",
        name: "",
        slug: "",
        status: "TRIAL",
        plan: "FREE",
        createdAt: new Date(0).toISOString(),
      },
      tenantId: ctx.tenantId ?? "",
      tenantStatus: (user.tenant?.status as TenantStatus) ?? "TRIAL",
    };

    return run(req, options.requireTenant ? tenantCtx : ctx, route ?? { params: Promise.resolve({} as TParams) });
  };
}
