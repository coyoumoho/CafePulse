import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { broadcast } from "@/lib/realtime";
import { resolvePublicTable } from "@/lib/public-menu";
import {
  buildPublicSessionPayload,
  getOrCreateOpenSession,
  findOpenSession,
  withSessionLock,
} from "@/lib/table-session";

// /api/public/session — the table's ORDER SESSION with its DB-persisted
// shared shopping cart. This is what binds a scanned QR code's cart to ONE
// table sitting at the database level: every device that scans the same
// table QR reads and mutates the SAME cart rows.
//
//   GET    ?cafe=<slug>&table=<N> | ?token=<qrToken>       read session + cart + orders
//   POST   { cafe|token, menuItemId, qty?, notes? }         add / increment a cart line
//   PATCH  { cafe|token, lineId, qty, notes? }              set line qty (0 ⇒ remove)
//   DELETE { cafe|token, lineId }                           remove a cart line
//
// Public: NO auth. The (cafe, table) pair — exactly what the deterministic QR
// URLs encode — or a legacy token resolves the single table row everything
// here is scoped to. Prices in the response are ALWAYS the live effective
// prices recomputed server-side.
//
//   400 malformed input / no open session for mutations / unknown line
//   404 unknown café/table (or deactivated)
//   410 suspended café
//   409 tracked item sold out
//   200 PublicSessionResponse

/** Max units per cart line (mirrors the order endpoint). */
const MAX_QTY = 20;
/** Max cart lines per session. */
const MAX_LINES = 40;

/** Unauthenticated surface — light per-table mutation throttle (30 / 60 s). */
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_MUTATIONS = 30;
const mutationBuckets = new Map<string, number[]>();

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const bucket = (mutationBuckets.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (bucket.length >= RATE_MAX_MUTATIONS) {
    mutationBuckets.set(key, bucket);
    return true;
  }
  bucket.push(now);
  mutationBuckets.set(key, bucket);
  if (mutationBuckets.size > 500) {
    for (const [k, timestamps] of mutationBuckets) {
      if (timestamps.every((t) => now - t >= RATE_WINDOW_MS)) mutationBuckets.delete(k);
    }
  }
  return false;
}

type SessionBody = {
  cafe?: string;
  table?: number;
  qrToken?: string;
  menuItemId?: string;
  lineId?: string;
  qty?: number;
  notes?: string;
};

/** Resolves the target table from the deterministic pair or legacy token. */
async function resolve(body: SessionBody) {
  return resolvePublicTable({
    cafe: body.cafe,
    table: body.table,
    token: body.qrToken,
  });
}

/** Parses optional notes (≤ 200 chars, trimmed; empty → null). */
function parseNotes(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return undefined;
  const trimmed = String(value).trim();
  return trimmed.length > 200 ? null : trimmed || null;
}

export async function GET(req: Request): Promise<Response> {
  try {
    const params = new URL(req.url).searchParams;
    const resolved = await resolvePublicTable({
      cafe: params.get("cafe") ?? undefined,
      table: params.get("table") ?? undefined,
      token: params.get("token") ?? undefined,
    });
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: resolved.status });
    }
    const data = await buildPublicSessionPayload(resolved.table);
    return NextResponse.json(data);
  } catch (err) {
    console.error("[public/session GET] failed", err);
    return NextResponse.json({ error: "Failed to load the session." }, { status: 500 });
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const body = (await req.json().catch(() => null)) as SessionBody | null;
    if (!body) return NextResponse.json({ error: "Invalid payload." }, { status: 400 });

    const menuItemId = String(body.menuItemId ?? "").trim();
    if (!menuItemId) {
      return NextResponse.json({ error: "Missing menu item." }, { status: 400 });
    }
    let addQty = 1;
    if (body.qty !== undefined) {
      addQty = Number(body.qty);
      if (!Number.isInteger(addQty) || addQty < 1 || addQty > MAX_QTY) {
        return NextResponse.json(
          { error: `Quantity must be between 1 and ${MAX_QTY}.` },
          { status: 400 }
        );
      }
    }
    const notes = parseNotes(body.notes);
    if (notes === null) {
      return NextResponse.json({ error: "Notes must be at most 200 characters." }, { status: 400 });
    }

    const resolved = await resolve(body);
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: resolved.status });
    }
    const table = resolved.table;

    if (isRateLimited(`t:${table.id}`)) {
      return NextResponse.json(
        { error: "Too many cart updates. Please wait a moment and try again." },
        { status: 429 }
      );
    }

    // The item must exist, belong to this café and be orderable right now.
    const item = await db.menuItem.findFirst({
      where: { id: menuItemId, tenantId: table.tenantId },
    });
    if (!item) {
      return NextResponse.json({ error: "This item is no longer on the menu." }, { status: 400 });
    }
    if (!item.available) {
      return NextResponse.json({ error: "This item is currently unavailable." }, { status: 400 });
    }
    const cap = item.trackStock ? Math.min(Math.max(item.stockCount, 0), MAX_QTY) : MAX_QTY;
    if (item.trackStock && item.stockCount <= 0) {
      return NextResponse.json(
        { error: `Sold out: ${item.name}.`, soldOut: [item.name] },
        { status: 409 }
      );
    }

    const session = await getOrCreateOpenSession({ id: table.id, tenantId: table.tenantId });

    // Serialize per-session so two devices at this table never interleave.
    const data = await withSessionLock(session.id, async () => {
      const existing = await db.cartLine.findUnique({
        where: { sessionId_menuItemId: { sessionId: session.id, menuItemId: item.id } },
      });

      if (existing) {
        // Never REDUCE the line on an add — only grow it, capped by stock.
        const nextQty = Math.max(existing.qty, Math.min(existing.qty + addQty, Math.max(cap, 1)));
        await db.cartLine.update({
          where: { id: existing.id },
          data: {
            qty: nextQty,
            ...(notes !== undefined ? { notes } : {}),
          },
        });
      } else {
        const lineCount = await db.cartLine.count({ where: { sessionId: session.id } });
        if (lineCount >= MAX_LINES) return null; // signal: cart full
        await db.cartLine.create({
          data: {
            sessionId: session.id,
            menuItemId: item.id,
            qty: Math.min(addQty, Math.max(cap, 1)),
            notes: notes ?? null,
          },
        });
      }
      return buildPublicSessionPayload(table);
    });

    if (!data) {
      return NextResponse.json(
        { error: "The cart is full. Please place an order first." },
        { status: 400 }
      );
    }

    // Live-refresh every staff bill view watching this table.
    await broadcast(`tenant:${table.tenantId}`, "cart:updated", {
      tableId: table.id,
      tableNumber: table.number,
      cartQty: data.cart.reduce((sum, line) => sum + line.qty, 0),
    });
    return NextResponse.json(data);
  } catch (err) {
    console.error("[public/session POST] failed", err);
    return NextResponse.json({ error: "Failed to update the cart." }, { status: 500 });
  }
}

export async function PATCH(req: Request): Promise<Response> {
  try {
    const body = (await req.json().catch(() => null)) as SessionBody | null;
    if (!body) return NextResponse.json({ error: "Invalid payload." }, { status: 400 });

    const lineId = String(body.lineId ?? "").trim();
    if (!lineId) {
      return NextResponse.json({ error: "Missing cart line." }, { status: 400 });
    }
    if (body.qty === undefined || !Number.isInteger(Number(body.qty)) || Number(body.qty) < 0) {
      return NextResponse.json({ error: "Quantity must be 0 or more." }, { status: 400 });
    }
    const qty = Math.min(Number(body.qty), MAX_QTY);
    const notes = parseNotes(body.notes);
    if (notes === null) {
      return NextResponse.json({ error: "Notes must be at most 200 characters." }, { status: 400 });
    }

    const resolved = await resolve(body);
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: resolved.status });
    }
    const table = resolved.table;

    if (isRateLimited(`t:${table.id}`)) {
      return NextResponse.json(
        { error: "Too many cart updates. Please wait a moment and try again." },
        { status: 429 }
      );
    }

    const session = await findOpenSession(table.id);
    if (!session) {
      return NextResponse.json({ error: "No open cart for this table." }, { status: 400 });
    }

    const data = await withSessionLock(session.id, async () => {
      const line = await db.cartLine.findUnique({ where: { id: lineId } });
      if (!line || line.sessionId !== session.id) {
        return null; // signal: unknown line
      }

      if (qty < 1) {
        await db.cartLine.delete({ where: { id: line.id } });
      } else {
        // Respect live stock when capping the requested quantity.
        const item = await db.menuItem.findUnique({ where: { id: line.menuItemId } });
        const cap = item?.trackStock
          ? Math.min(Math.max(item.stockCount, 0), MAX_QTY)
          : MAX_QTY;
        await db.cartLine.update({
          where: { id: line.id },
          data: {
            qty: Math.min(qty, Math.max(cap, 1)),
            ...(notes !== undefined ? { notes } : {}),
          },
        });
      }
      return buildPublicSessionPayload(table);
    });

    if (!data) {
      return NextResponse.json({ error: "Cart line not found." }, { status: 400 });
    }
    await broadcast(`tenant:${table.tenantId}`, "cart:updated", {
      tableId: table.id,
      tableNumber: table.number,
      cartQty: data.cart.reduce((sum, line) => sum + line.qty, 0),
    });
    return NextResponse.json(data);
  } catch (err) {
    console.error("[public/session PATCH] failed", err);
    return NextResponse.json({ error: "Failed to update the cart." }, { status: 500 });
  }
}

export async function DELETE(req: Request): Promise<Response> {
  try {
    const url = new URL(req.url);
    let body: SessionBody | null = null;
    try {
      body = (await req.json()) as SessionBody | null;
    } catch {
      body = null; // DELETE may carry the lineId as a query param instead
    }
    const merged: SessionBody = {
      cafe: body?.cafe ?? url.searchParams.get("cafe") ?? undefined,
      table: body?.table ?? (url.searchParams.get("table") as unknown as number) ?? undefined,
      qrToken: body?.qrToken ?? url.searchParams.get("token") ?? undefined,
      lineId: body?.lineId ?? url.searchParams.get("lineId") ?? undefined,
    };

    const lineId = String(merged.lineId ?? "").trim();
    if (!lineId) {
      return NextResponse.json({ error: "Missing cart line." }, { status: 400 });
    }

    const resolved = await resolve(merged);
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: resolved.status });
    }
    const table = resolved.table;

    if (isRateLimited(`t:${table.id}`)) {
      return NextResponse.json(
        { error: "Too many cart updates. Please wait a moment and try again." },
        { status: 429 }
      );
    }

    const session = await findOpenSession(table.id);
    if (!session) {
      return NextResponse.json({ error: "No open cart for this table." }, { status: 400 });
    }

    const data = await withSessionLock(session.id, async () => {
      const line = await db.cartLine.findUnique({ where: { id: lineId } });
      if (!line || line.sessionId !== session.id) {
        return null; // signal: unknown line
      }
      await db.cartLine.delete({ where: { id: line.id } });
      return buildPublicSessionPayload(table);
    });

    if (!data) {
      return NextResponse.json({ error: "Cart line not found." }, { status: 400 });
    }
    await broadcast(`tenant:${table.tenantId}`, "cart:updated", {
      tableId: table.id,
      tableNumber: table.number,
      cartQty: data.cart.reduce((sum, line) => sum + line.qty, 0),
    });
    return NextResponse.json(data);
  } catch (err) {
    console.error("[public/session DELETE] failed", err);
    return NextResponse.json({ error: "Failed to update the cart." }, { status: 500 });
  }
}
