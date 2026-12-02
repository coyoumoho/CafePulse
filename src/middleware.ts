// Edge-level RBAC pre-gate (defense in depth).
//
// Every request to /api/admin/* or /api/tenant/* is stopped here unless it
// carries a cryptographically valid, unexpired JWT access token in the
// HTTP-only `cp_access` cookie. Requests failing this check never reach the
// route handlers. The per-route role/tenant enforcement still happens in
// withAuth() (src/lib/rbac.ts) — this layer only proves the caller is
// authenticated.
//
// A 401 here is what the client's silent refresh flow expects: api.ts
// rotates the refresh token and retries the original request once.

import { NextRequest, NextResponse } from "next/server";
import { jwtVerify } from "jose";
import { getJwtSecret } from "@/lib/jwt-secret";

function reject(message: string): NextResponse {
  return NextResponse.json({ error: message, code: "UNAUTHENTICATED" }, { status: 401 });
}

export async function middleware(req: NextRequest) {
  const token = req.cookies.get("cp_access")?.value;
  if (!token) {
    return reject("Authentication required. Please sign in.");
  }

  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    // Only access tokens are ever accepted by the API surface.
    if (payload.typ !== "access" || typeof payload.sub !== "string") {
      return reject("Invalid session token.");
    }
  } catch {
    return reject("Your session is invalid or has expired. Please sign in again.");
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/api/admin/:path*", "/api/tenant/:path*"],
};
