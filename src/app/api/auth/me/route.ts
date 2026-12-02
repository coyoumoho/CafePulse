import { NextResponse } from "next/server";
import { withAuth } from "@/lib/rbac";
import { ensureSeeded } from "@/lib/seed";

/**
 * Current session profile. Enforced by withAuth(): every call requires a
 * valid, unexpired JWT access cookie AND an active user in the database.
 */
export const GET = withAuth({}, async (_req, ctx) => {
  await ensureSeeded();
  return NextResponse.json({ user: ctx.user, tenant: ctx.tenant });
});
