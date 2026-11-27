"use client";

// Client-side table QR generation — the definitive ORIGIN fix.
//
// Table QR codes used to be minted server-side from proxy-header heuristics
// (x-forwarded-host / host / x-forwarded-proto). Behind reverse proxies that
// don't set those headers (or normalise them to the internal address), that
// produced broken, unsecured `http://localhost:3000/...` URLs that a guest's
// phone could never open.
//
// Here the QR link is instead derived from `window.location.origin` — the
// EXACT origin the operator's browser is actively using:
//   • HTTPS when the app is served over HTTPS (origin carries the protocol),
//   • the public gateway hostname when the dashboard is accessed through it,
//   • localhost only when that is genuinely what is in the address bar.
//
// The URL is still a pure function of (tenant slug, table number):
//     `<origin>/menu?cafe=<slug>&table=<N>`
// — deterministic, so reprinting a table's QR always yields the same link
// and scanning it opens that table's isolated customer menu.

import QRCode from "qrcode";
import type { TableDTO } from "@/lib/types";

/**
 * Dedicated public customer-menu path (rewritten onto "/" by next.config.ts,
 * so the app still has a single real page route — "/" — while QR codes point
 * at a purpose-built, guest-only URL).
 */
export const TABLE_MENU_PATH = "/menu";

/** Deterministic customer-menu URL for one table: `<origin>/menu?cafe=<slug>&table=<N>`. */
export function buildTableMenuUrl(origin: string, slug: string, tableNumber: number): string {
  return `${origin}${TABLE_MENU_PATH}?cafe=${encodeURIComponent(slug)}&table=${tableNumber}`;
}

/**
 * The expected QR URL for a table under the CURRENT window origin.
 * Returns null outside the browser (SSR) — callers treat that as "unknown".
 */
export function expectedTableMenuUrl(slug: string, tableNumber: number): string | null {
  if (typeof window === "undefined") return null;
  return buildTableMenuUrl(window.location.origin, slug, tableNumber);
}

/** True when a DTO already carries the correct current-origin URL + QR image. */
export function tableQrIsCurrent(table: TableDTO, slug: string): boolean {
  const expected = expectedTableMenuUrl(slug, table.number);
  return (
    expected !== null &&
    table.menuUrl === expected &&
    table.qrDataUrl.startsWith("data:image/png;base64,")
  );
}

/**
 * Rebuilds ONE table's menuUrl + QR PNG data-URL on the client.
 * Returns the DTO unchanged when a slug is missing or we're not in a browser
 * (the server-provided best-effort values then remain in place).
 */
export async function regenerateTableQr(table: TableDTO, slug: string): Promise<TableDTO> {
  const menuUrl = expectedTableMenuUrl(slug, table.number);
  if (!menuUrl) return table;
  const qrDataUrl = await QRCode.toDataURL(menuUrl, { margin: 1, width: 512 });
  return { ...table, menuUrl, qrDataUrl };
}

/**
 * Rebuilds QRs for a list of tables, skipping rows that are already current
 * (keeps realtime refreshes cheap and prevents re-render loops).
 */
export async function regenerateTableQrs(
  tables: TableDTO[],
  slug: string
): Promise<TableDTO[]> {
  if (!slug || typeof window === "undefined") return tables;
  return Promise.all(
    tables.map((table) => (tableQrIsCurrent(table, slug) ? table : regenerateTableQr(table, slug)))
  );
}
