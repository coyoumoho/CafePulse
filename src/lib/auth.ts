// CafePulse authentication core:
// - JWT access tokens (HTTP-only cookie, 15 min)
// - Rotating refresh tokens (HTTP-only cookie scoped to /api/auth, 30 days, hashed in DB)
// - Refresh reuse detection with a short multi-tab grace window
// - Password hashing via scrypt (node:crypto, no native deps)

import { SignJWT, jwtVerify } from "jose";
import { createHash, randomBytes, scrypt as _scrypt, timingSafeEqual } from "crypto";
import { promisify } from "util";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getJwtSecret } from "@/lib/jwt-secret";
import type { AuthUser, TenantInfo, UserRole } from "@/lib/types";

const scrypt = promisify(_scrypt) as (password: string, salt: string, keylen: number) => Promise<Buffer>;

export const ACCESS_COOKIE = "cp_access";
export const REFRESH_COOKIE = "cp_refresh";

export const ACCESS_TTL_SEC = 15 * 60; // 15 minutes
export const REFRESH_TTL_SEC = 60 * 60 * 24 * 30; // 30 days of persistent session
const REFRESH_GRACE_MS = 30 * 1000; // grace window for multi-tab refresh races
const JWT_ALG = "HS256";

/* ------------------------------ passwords ------------------------------ */

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  const expected = Buffer.from(hash, "hex");
  if (expected.length !== derived.length) return false;
  return timingSafeEqual(expected, derived);
}

/* ------------------------------ access token ------------------------------ */

interface JwtSessionUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  tenantId: string | null;
}

export async function signAccessToken(user: {
  id: string;
  email: string;
  name: string;
  role: string;
  tenantId: string | null;
}): Promise<string> {
  return new SignJWT({
    email: user.email,
    name: user.name,
    role: user.role,
    tenantId: user.tenantId,
    typ: "access",
  })
    .setProtectedHeader({ alg: JWT_ALG })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TTL_SEC}s`)
    .sign(getJwtSecret());
}

export async function verifyAccessToken(token: string): Promise<JwtSessionUser | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    if (payload.typ !== "access" || typeof payload.sub !== "string") return null;
    return {
      id: payload.sub,
      email: String(payload.email ?? ""),
      name: String(payload.name ?? ""),
      role: payload.role as UserRole,
      tenantId: (payload.tenantId as string | null) ?? null,
    };
  } catch {
    return null;
  }
}

/* ------------------------------ refresh tokens ------------------------------ */

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

/** Creates a new refresh token (raw value returned, only its hash is persisted). */
export async function issueRefreshToken(userId: string): Promise<string> {
  const raw = randomBytes(48).toString("base64url");
  await db.refreshToken.create({
    data: {
      userId,
      tokenHash: sha256(raw),
      expiresAt: new Date(Date.now() + REFRESH_TTL_SEC * 1000),
    },
  });
  return raw;
}

/**
 * Validates a refresh token and rotates it:
 * - unknown token            -> null
 * - expired                  -> null
 * - revoked beyond grace     -> reuse attack detected: revoke the whole family, null
 * - revoked within grace     -> multi-tab race: allow a fresh token to be issued
 */
export async function rotateRefreshToken(raw: string): Promise<{ userId: string; newRaw: string } | null> {
  const tokenHash = sha256(raw);
  const record = await db.refreshToken.findUnique({ where: { tokenHash } });
  if (!record) return null;

  const now = Date.now();

  if (record.revokedAt) {
    const sinceRevoke = now - record.revokedAt.getTime();
    if (sinceRevoke > REFRESH_GRACE_MS) {
      // Reuse of a long-revoked token: assume compromise, revoke every session for this user.
      await db.refreshToken.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: new Date(now) },
      });
      return null;
    }
    // Within the grace window: a second browser tab rotating concurrently. Re-issue quietly.
  } else if (record.expiresAt.getTime() < now) {
    return null;
  }

  if (!record.revokedAt) {
    await db.refreshToken.update({ where: { id: record.id }, data: { revokedAt: new Date(now) } });
  }
  const newRaw = await issueRefreshToken(record.userId);
  return { userId: record.userId, newRaw };
}

export async function revokeRefreshToken(raw: string): Promise<void> {
  await db.refreshToken.updateMany({
    where: { tokenHash: sha256(raw), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllUserTokens(userId: string): Promise<void> {
  await db.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/* ------------------------------ cookies ------------------------------ */

function baseCookie(maxAge: number, path: string) {
  return {
    httpOnly: true as const,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path,
    maxAge,
  };
}

export function setAuthCookies(res: NextResponse, accessToken: string, refreshToken: string): void {
  res.cookies.set(ACCESS_COOKIE, accessToken, baseCookie(ACCESS_TTL_SEC, "/"));
  res.cookies.set(REFRESH_COOKIE, refreshToken, baseCookie(REFRESH_TTL_SEC, "/api/auth"));
}

export function clearAuthCookies(res: NextResponse): void {
  res.cookies.set(ACCESS_COOKIE, "", baseCookie(0, "/"));
  res.cookies.set(REFRESH_COOKIE, "", baseCookie(0, "/api/auth"));
}

/* ------------------------------ guards ------------------------------ */

export function jsonError(message: string, status: number, extra?: Record<string, unknown>): NextResponse {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export function toAuthUser(u: { id: string; name: string; email: string; role: string; tenantId: string | null }): AuthUser {
  return { id: u.id, name: u.name, email: u.email, role: u.role as UserRole, tenantId: u.tenantId };
}

export function toTenantInfo(t: { id: string; name: string; slug: string; status: string; plan: string; createdAt: Date }): TenantInfo {
  return {
    id: t.id,
    name: t.name,
    slug: t.slug,
    status: t.status as TenantInfo["status"],
    plan: t.plan as TenantInfo["plan"],
    createdAt: t.createdAt.toISOString(),
  };
}

// Authorization enforcement lives in src/lib/rbac.ts (`withAuth`).
// Every protected API route must be wrapped in it — see the PERMISSIONS
// matrix in src/lib/permissions.ts for the role requirements.
