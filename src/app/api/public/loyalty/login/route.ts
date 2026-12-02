import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/auth";
import { signLoyaltyToken, buildLoyaltyProfileResponse } from "@/lib/loyalty";
import { ensureSeeded } from "@/lib/seed";

// POST /api/public/loyalty/login — a returning member signs in to their
// wallet from the QR menu (email + PIN, scoped to the scanned café).
//
//   400 invalid payload
//   401 wrong email/PIN, or the account is not a member of this café
//   200 { token, profile }
export async function POST(req: Request): Promise<Response> {
  try {
    await ensureSeeded();

    const body = (await req.json().catch(() => null)) as {
      cafe?: string;
      email?: string;
      pin?: string;
    } | null;

    const slug = String(body?.cafe ?? "").trim();
    const email = String(body?.email ?? "").toLowerCase().trim();
    const pin = String(body?.pin ?? "").trim();

    if (!slug || !email || !pin) {
      return NextResponse.json({ error: "Email and PIN are required." }, { status: 400 });
    }

    const tenant = await db.tenant.findUnique({ where: { slug } });
    if (!tenant) {
      return NextResponse.json({ error: "Café not found." }, { status: 404 });
    }
    if (tenant.status === "SUSPENDED") {
      return NextResponse.json({ error: "This café is currently unavailable." }, { status: 410 });
    }

    const user = await db.user.findUnique({ where: { email } });
    if (!user || !user.isActive || user.role !== "CUSTOMER") {
      return NextResponse.json({ error: "Invalid email or PIN." }, { status: 401 });
    }
    if (user.tenantId !== tenant.id) {
      return NextResponse.json(
        { error: "This email is registered at another café.", code: "OTHER_CAFE" },
        { status: 401 }
      );
    }

    const pinOk = await verifyPassword(pin, user.passwordHash);
    if (!pinOk) {
      return NextResponse.json({ error: "Invalid email or PIN." }, { status: 401 });
    }

    const token = await signLoyaltyToken({
      id: user.id,
      tenantId: user.tenantId ?? tenant.id,
      email: user.email,
    });
    const profile = await buildLoyaltyProfileResponse(user);

    return NextResponse.json({ token, ...profile });
  } catch (err) {
    console.error("[public/loyalty/login POST] failed", err);
    return NextResponse.json({ error: "Sign-in failed. Please try again." }, { status: 500 });
  }
}
