import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { signLoyaltyToken, buildLoyaltyProfileResponse } from "@/lib/loyalty";
import { ensureSeeded } from "@/lib/seed";

// POST /api/public/loyalty/register — a guest JOINS the café's loyalty program
// straight from the QR menu. Public endpoint (no staff auth): the guest only
// knows the café through its public slug.
//
// Creates a role-CUSTOMER user bound to the café tenant with a lightweight
// PIN-protected wallet (email + 4–6 digit PIN). The member's points balance
// starts at 0 and accrues automatically when their checked-in table bills are
// settled.
//
//   400 invalid payload (name 2–60, email shape, PIN 4–6 digits)
//   404 unknown café slug
//   410 suspended café
//   409 email already registered
//   201 { token, profile }
export async function POST(req: Request): Promise<Response> {
  try {
    await ensureSeeded();

    const body = (await req.json().catch(() => null)) as {
      cafe?: string;
      name?: string;
      email?: string;
      pin?: string;
    } | null;

    const slug = String(body?.cafe ?? "").trim();
    const name = String(body?.name ?? "").trim();
    const email = String(body?.email ?? "").toLowerCase().trim();
    const pin = String(body?.pin ?? "").trim();

    if (name.length < 2 || name.length > 60) {
      return NextResponse.json({ error: "Please enter your name (2–60 characters)." }, { status: 400 });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
    }
    if (!/^\d{4,6}$/.test(pin)) {
      return NextResponse.json({ error: "Your PIN must be 4 to 6 digits." }, { status: 400 });
    }

    const tenant = await db.tenant.findUnique({ where: { slug } });
    if (!tenant) {
      return NextResponse.json({ error: "Café not found." }, { status: 404 });
    }
    if (tenant.status === "SUSPENDED") {
      return NextResponse.json({ error: "This café is currently unavailable." }, { status: 410 });
    }

    const existing = await db.user.findUnique({ where: { email } });
    if (existing) {
      if (existing.role === "CUSTOMER") {
        return NextResponse.json(
          {
            error:
              existing.tenantId === tenant.id
                ? "This email is already a member — sign in instead."
                : "This email is already registered at another café.",
            code: "EMAIL_TAKEN",
          },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: "This email is not available. Please use another one.", code: "EMAIL_TAKEN" },
        { status: 409 }
      );
    }

    const member = await db.user.create({
      data: {
        name,
        email,
        role: "CUSTOMER",
        tenantId: tenant.id,
        passwordHash: await hashPassword(pin),
      },
    });

    await logAudit({
      actorEmail: member.email,
      actorName: member.name,
      action: "LOYALTY_MEMBER_JOINED",
      targetType: "loyalty",
      targetName: `${member.name} · ${tenant.name}`,
      details: JSON.stringify({ tenantId: tenant.id, memberId: member.id }),
    });

    const token = await signLoyaltyToken({
      id: member.id,
      tenantId: tenant.id,
      email: member.email,
    });
    const profile = await buildLoyaltyProfileResponse(member);

    return NextResponse.json({ token, ...profile }, { status: 201 });
  } catch (err) {
    console.error("[public/loyalty/register POST] failed", err);
    return NextResponse.json({ error: "Failed to join the loyalty program." }, { status: 500 });
  }
}
