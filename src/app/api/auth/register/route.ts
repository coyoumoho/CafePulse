import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { hashPassword, setAuthCookies, signAccessToken, issueRefreshToken, toAuthUser, toTenantInfo, jsonError } from "@/lib/auth";
import { ensureSeeded, seedTenantStarterData } from "@/lib/seed";
import { TRIAL_DAYS } from "@/lib/subscription";
import type { RegisterPayload } from "@/lib/types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded();

    const body = (await req.json().catch(() => null)) as Partial<RegisterPayload> | null;
    const cafeName = String(body?.cafeName ?? "").trim();
    const name = String(body?.name ?? "").trim();
    const email = String(body?.email ?? "").toLowerCase().trim();
    const password = String(body?.password ?? "");

    if (cafeName.length < 2 || cafeName.length > 80) {
      return jsonError("Café name must be between 2 and 80 characters.", 400);
    }
    if (name.length < 2 || name.length > 80) {
      return jsonError("Your name must be between 2 and 80 characters.", 400);
    }
    if (!EMAIL_RE.test(email)) {
      return jsonError("Please enter a valid email address.", 400);
    }
    if (password.length < 8) {
      return jsonError("Password must be at least 8 characters.", 400);
    }

    const existing = await db.user.findUnique({ where: { email } });
    if (existing) {
      return jsonError("An account with this email already exists. Try signing in instead.", 409);
    }

    // Generate a unique workspace slug
    const baseSlug = slugify(cafeName) || "cafe";
    let slug = baseSlug;
    for (let attempt = 0; attempt < 6; attempt++) {
      const clash = await db.tenant.findUnique({ where: { slug } });
      if (!clash) break;
      slug = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`;
    }

    // Every NEW sign-up gets the clean 14-day free trial window — the
    // explicit trialEndsAt drives the dashboard countdown, the expiring
    // notification sweep and the upgrade flow.
    const trialEndsAt = new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000);

    const user = await db.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: { name: cafeName, slug, status: "TRIAL", plan: "FREE", trialEndsAt },
      });
      return tx.user.create({
        data: {
          name,
          email,
          role: "OWNER",
          tenantId: tenant.id,
          passwordHash: await hashPassword(password),
        },
        include: { tenant: true },
      });
    });

    // Give the fresh workspace a sample menu + starter orders so the dashboard is alive on day one.
    await seedTenantStarterData(user.tenantId!).catch((err) => console.error("[register] starter seed failed", err));

    const accessToken = await signAccessToken(user);
    const refreshToken = await issueRefreshToken(user.id);

    const res = NextResponse.json({ user: toAuthUser(user), tenant: toTenantInfo(user.tenant!) });
    setAuthCookies(res, accessToken, refreshToken);
    return res;
  } catch (err) {
    console.error("[register] failed", err);
    return jsonError("Something went wrong while creating your workspace. Please try again.", 500);
  }
}
