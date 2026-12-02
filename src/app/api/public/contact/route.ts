import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { ensureSeeded } from "@/lib/seed";
import { SUPPORT_EMAIL } from "@/lib/subscription";

// POST /api/public/contact — the "Contact Us" form. Every support inquiry —
// technical issues, billing, setup questions or anything else — is routed to
// the platform support inbox (touilebabdelmounim74@gmail.com): the message
// is stored with its topic, surfaced to the Super Admin, and the direct
// click-to-email option on the Contact page targets the same address.
//
// Public (guests and signed-in users alike). Simple in-memory rate limiting
// (5 messages / 10 min per email) keeps the inbox clean.
//
//   400 invalid payload
//   429 rate limited
//   200 { ok: true, supportEmail }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 5;
const rateBuckets = new Map<string, number[]>();

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const bucket = (rateBuckets.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (bucket.length >= RATE_MAX) {
    rateBuckets.set(key, bucket);
    return true;
  }
  bucket.push(now);
  rateBuckets.set(key, bucket);
  if (rateBuckets.size > 500) {
    for (const [k, timestamps] of rateBuckets) {
      if (timestamps.every((t) => now - t >= RATE_WINDOW_MS)) rateBuckets.delete(k);
    }
  }
  return false;
}

const TOPICS = ["TECHNICAL", "BILLING", "SETUP", "GENERAL"] as const;

export async function POST(req: Request): Promise<Response> {
  try {
    await ensureSeeded();

    const body = (await req.json().catch(() => null)) as {
      name?: unknown;
      email?: unknown;
      topic?: unknown;
      message?: unknown;
    } | null;

    const name = String(body?.name ?? "").trim();
    const email = String(body?.email ?? "")
      .trim()
      .toLowerCase();
    const topic = String(body?.topic ?? "GENERAL").trim().toUpperCase();
    const message = String(body?.message ?? "").trim();

    if (name.length < 2 || name.length > 80) {
      return NextResponse.json({ error: "Please enter your name (2–80 characters)." }, { status: 400 });
    }
    if (!EMAIL_RE.test(email)) {
      return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
    }
    if (!(TOPICS as readonly string[]).includes(topic)) {
      return NextResponse.json({ error: "Please pick an issue type." }, { status: 400 });
    }
    if (message.length < 10 || message.length > 2000) {
      return NextResponse.json(
        { error: "Please describe your question (10–2000 characters)." },
        { status: 400 }
      );
    }

    if (isRateLimited(email)) {
      return NextResponse.json(
        { error: "You have sent several messages in a row — please wait a few minutes." },
        { status: 429 }
      );
    }

    await db.contactMessage.create({
      data: { name, email, topic, message, status: "NEW" },
    });

    await logAudit({
      actorEmail: email,
      actorName: name,
      action: "CONTACT_MESSAGE",
      targetType: "support",
      targetName: `${name} · ${topic}`,
      details: JSON.stringify({ email, topic, routedTo: SUPPORT_EMAIL }),
    });

    return NextResponse.json({ ok: true, supportEmail: SUPPORT_EMAIL });
  } catch (err) {
    console.error("[public/contact POST] failed", err);
    return NextResponse.json({ error: "Failed to send your message. Please try again." }, { status: 500 });
  }
}
