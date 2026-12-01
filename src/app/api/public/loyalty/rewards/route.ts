import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { toRewardDTO } from "@/lib/loyalty";

// GET /api/public/loyalty/rewards?cafe=<slug> — the café's ACTIVE rewards
// catalog (public: guests browse what they can earn before joining).
//
//   400 missing/invalid café slug
//   404 unknown café
//   200 { rewards: RewardDTO[] }
export async function GET(req: Request): Promise<Response> {
  try {
    const slug = new URL(req.url).searchParams.get("cafe")?.trim() ?? "";
    if (!slug || slug.length > 60) {
      return NextResponse.json({ error: "Invalid café reference." }, { status: 400 });
    }

    const tenant = await db.tenant.findUnique({ where: { slug } });
    if (!tenant) {
      return NextResponse.json({ error: "Café not found." }, { status: 404 });
    }

    const rewards = await db.reward.findMany({
      where: { tenantId: tenant.id, isActive: true },
      include: { menuItem: true },
      orderBy: [{ pointsCost: "asc" }, { createdAt: "desc" }],
    });

    return NextResponse.json({ rewards: rewards.map((r) => toRewardDTO(r)) });
  } catch (err) {
    console.error("[public/loyalty/rewards GET] failed", err);
    return NextResponse.json({ error: "Failed to load the rewards catalog." }, { status: 500 });
  }
}
