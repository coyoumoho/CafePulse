import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { signLoyaltyToken, buildLoyaltyProfileResponse } from "@/lib/loyalty";
import { ensureSeeded } from "@/lib/seed";

// POST /api/public/loyalty/phone — the FRICTIONLESS identification flow of the
// Loyalty Integration module. A guest types their mobile number on the QR menu
// (first digital order) and a digital wallet is assigned AUTOMATICALLY —
// no email, no PIN, no forms beyond the number itself.
//
//   • UNKNOWN number → the wallet is CREATED on the spot (auto-registration,
//     bound to this café) and the guest is checked in so the very order they
//     are placing already earns points at settlement.
//   • KNOWN number   → the SAME wallet is restored with its full balance —
//     point balances persist across device sessions and table scans via the
//     user's phone number (the phone IS the wallet key, per café).
//
// The response is shape-compatible with login/register ({ token, ...profile })
// plus an `isNew` flag so the UI can welcome first-timers vs. returning guests.
//
// Security note: phone-only identification is deliberately frictionless
// (the requirement's non-intrusive flow). The PIN-protected email+PIN wallet
// (login/register) remains available for members who prefer credential-based
// access; phone wallets hold loyalty points only (never staff privileges —
// loyalty tokens are cryptographically rejected by every staff API surface).
//
//   400 invalid payload / malformed phone (7–15 digits, optional leading +)
//   404 unknown café slug
//   410 suspended café
//   403 the wallet was locked by staff (inactive account)
//   200 { token, isNew, profile }
export async function POST(req: Request): Promise<Response> {
  try {
    await ensureSeeded();

    const body = (await req.json().catch(() => null)) as {
      cafe?: string;
      phone?: string;
      name?: string;
    } | null;

    const slug = String(body?.cafe ?? "").trim();
    const rawPhone = String(body?.phone ?? "").trim();
    const name = String(body?.name ?? "").trim();

    if (!slug) {
      return NextResponse.json({ error: "Café not found." }, { status: 404 });
    }

    // Normalize to the CANONICAL wallet key: DIGITS ONLY (the optional "+",
    // spaces and dashes are presentation — the same physical phone typed with
    // or without them must resolve to the SAME wallet on every device).
    const digits = rawPhone.replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) {
      return NextResponse.json(
        { error: "Please enter a valid mobile number (7–15 digits)." },
        { status: 400 }
      );
    }
    const phone = digits;

    const tenant = await db.tenant.findUnique({ where: { slug } });
    if (!tenant) {
      return NextResponse.json({ error: "Café not found." }, { status: 404 });
    }
    if (tenant.status === "SUSPENDED") {
      return NextResponse.json({ error: "This café is currently unavailable." }, { status: 410 });
    }

    // The wallet lookup: ONE phone number → ONE wallet per café workspace.
    const existing = await db.user.findFirst({
      where: { tenantId: tenant.id, phone, role: "CUSTOMER" },
    });

    if (existing) {
      if (!existing.isActive) {
        return NextResponse.json(
          { error: "This wallet is locked. Please ask our staff for help." },
          { status: 403 }
        );
      }
      // Returning guest — same wallet, same balance, any device / table scan.
      const token = await signLoyaltyToken({
        id: existing.id,
        tenantId: tenant.id,
        email: existing.email,
      });
      const profile = await buildLoyaltyProfileResponse(existing);
      return NextResponse.json({ token, isNew: false, ...profile });
    }

    // First digital order with this number — auto-register the wallet:
    //   name    : guest-provided (2–60) or a masked "Guest ··1234" default
    //   email   : machine-synthesized placeholder (never a login credential
    //             path — its password hash is random and unknown to everyone)
    //   password: random 16-byte hash (unusable for email+PIN sign-in)
    const displayName =
      name.length >= 2 && name.length <= 60 ? name : `Guest ··${digits.slice(-4)}`;
    const baseEmail = `phone.${tenant.slug}.${digits}@loyalty.cafepulse.app`;
    const emailTaken = await db.user.findUnique({ where: { email: baseEmail } });
    const email = emailTaken
      ? `phone.${tenant.slug}.${digits}.${randomBytes(3).toString("hex")}@loyalty.cafepulse.app`
      : baseEmail;

    const member = await db.user.create({
      data: {
        name: displayName,
        email,
        phone,
        role: "CUSTOMER",
        tenantId: tenant.id,
        passwordHash: await hashPassword(randomBytes(16).toString("hex")),
      },
    });

    await logAudit({
      actorEmail: member.email,
      actorName: member.name,
      action: "LOYALTY_MEMBER_JOINED",
      targetType: "loyalty",
      targetName: `${displayName} · ${tenant.name} (phone wallet)`,
      details: JSON.stringify({
        tenantId: tenant.id,
        memberId: member.id,
        channel: "phone",
        phone,
      }),
    });

    const token = await signLoyaltyToken({
      id: member.id,
      tenantId: tenant.id,
      email: member.email,
    });
    const profile = await buildLoyaltyProfileResponse(member);

    return NextResponse.json({ token, isNew: true, ...profile });
  } catch (err) {
    console.error("[public/loyalty/phone POST] failed", err);
    return NextResponse.json({ error: "Failed to open your points wallet." }, { status: 500 });
  }
}
