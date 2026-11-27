// Table QR helpers shared by the tenant tables API routes.

import { randomBytes } from "crypto";
import type { NextRequest } from "next/server";
import QRCode from "qrcode";
import type { TableBillSummary, TableDTO } from "@/lib/types";

/**
 * Best-effort external origin of the request (works behind the sandbox
 * gateway: honours x-forwarded-host/proto, falls back to the Host header,
 * then to the request URL).
 */
export function originOf(req: NextRequest): string {
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (host) {
    const proto =
      req.headers.get("x-forwarded-proto") ||
      (/^(localhost|127\.|0\.0\.0\.0|\[::)/.test(host) ? "http" : "https");
    return `${proto}://${host}`;
  }
  try {
    return new URL(req.url).origin;
  } catch {
    return "http://localhost:3000";
  }
}

/**
 * Fresh unique table QR token (18 hex chars).
 *
 * The token is now only a stable per-table identifier used for LEGACY QR
 * resolution (codes printed before the deterministic-URL refactor) and for
 * the public order rate limiter — new QR codes never embed it.
 */
export function newQrToken(): string {
  return randomBytes(9).toString("hex");
}

/**
 * Builds a TableDTO, generating the QR PNG data-URL on demand (never stored).
 *
 * DETERMINISTIC QR ROUTING: the server mints a best-effort URL from the
 * request's proxy headers:
 *     `<origin>/menu?cafe=<tenant slug>&table=<table number>`
 * The browser client (src/lib/qr-client.ts) re-mints the QR from
 * `window.location.origin` — the origin the operator is ACTUALLY on — so
 * the scanned link is always reachable; this server-side value is the
 * API-only fallback. The URL stays a pure function of (tenant slug, table
 * number), so a reprint always yields the identical link, and scanning it
 * opens the public menu bound to exactly that café + table. Orders placed
 * from that view are tied to the table's row in the DB, which is what
 * routes them to the kitchen display with the right table number.
 */
export async function toTableDTO(
  table: {
    id: string;
    number: number;
    label: string | null;
    seats: number;
    qrToken: string;
    isActive: boolean;
  },
  origin: string,
  tenantSlug: string,
  bill?: TableBillSummary
): Promise<TableDTO> {
  const menuUrl = `${origin}/menu?cafe=${encodeURIComponent(tenantSlug)}&table=${table.number}`;
  const qrDataUrl = await QRCode.toDataURL(menuUrl, { margin: 1, width: 512 });
  return {
    id: table.id,
    number: table.number,
    label: table.label,
    seats: table.seats,
    qrToken: table.qrToken,
    isActive: table.isActive,
    qrDataUrl,
    menuUrl,
    bill:
      bill ?? { sessionId: null, openedAt: null, orderCount: 0, totalDue: 0, cartQty: 0 },
  };
}
