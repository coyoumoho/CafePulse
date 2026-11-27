import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { parseOrderItems, round2, toInvoiceDTO, toInvoiceDetailDTO } from "@/lib/dto";
import type { ReceiptContent } from "@/lib/types";

async function loadOwnedInvoice(id: string, tenantId: string) {
  const invoice = await db.invoice.findUnique({
    where: { id },
    include: { order: { include: { table: true } } },
  });
  if (!invoice || invoice.tenantId !== tenantId) return null;
  return invoice;
}

// GET /api/tenant/invoices/[id] — InvoiceDetailDTO for the preview dialog and
// the (re)print flow.
//
// ACCURACY: the receipt content is rebuilt LIVE from the database on every
// request — item lines parsed fresh from the order row, tenant name/address/
// phone and table info read from their current rows, payment status taken
// from the invoice row. The stored contentJson snapshot is only a fallback
// for legacy invoices whose order row has been deleted. The financial
// amounts (subtotal / tax / total) remain the amounts that were actually
// charged — invoices are financial records.
export const GET = withAuth<{ id: string }>(
  { permission: "invoices:read", requireTenant: true },
  async (_req, ctx, route) => {
    const { id } = await route.params;
    const invoice = await loadOwnedInvoice(id, ctx.tenantId);
    if (!invoice) return jsonError("Invoice not found.", 404);

    const order = invoice.order;

    // Live tenant header (name/address/phone read from the current row).
    const tenantRow = await db.tenant.findUnique({
      where: { id: ctx.tenantId },
      select: { name: true, address: true, phone: true },
    });

    // Live rebuild — real-time data, no placeholders.
    let live: ReceiptContent | null = null;
    if (order) {
      const items = parseOrderItems(order.itemsJson);
      const subtotal = round2(items.reduce((sum, i) => sum + i.qty * i.price, 0));
      live = {
        tenantName: tenantRow?.name ?? ctx.tenant.name,
        tenantAddress: tenantRow?.address ?? null,
        tenantPhone: tenantRow?.phone ?? null,
        currency: invoice.currency,
        orderNumber: order.orderNumber,
        orderType: order.orderType as ReceiptContent["orderType"],
        tableNumber: order.table?.number ?? null,
        tableLabel: order.table?.label ?? null,
        items,
        subtotal: items.length > 0 ? subtotal : invoice.subtotal,
        taxRate: invoice.taxRate,
        taxAmount: invoice.taxAmount,
        total: invoice.total,
        status: invoice.status as ReceiptContent["status"],
        createdAt: order.createdAt.toISOString(),
      };
    }

    // Defensive fallbacks: stored snapshot first, then a minimal receipt
    // built from the invoice + tenant rows so printing never hard-fails.
    const fallback: ReceiptContent = {
      tenantName: tenantRow?.name ?? ctx.tenant.name,
      tenantAddress: tenantRow?.address ?? null,
      tenantPhone: tenantRow?.phone ?? null,
      currency: invoice.currency,
      orderNumber: order?.orderNumber ?? 0,
      orderType: "DINE_IN",
      tableNumber: order?.table?.number ?? null,
      tableLabel: order?.table?.label ?? null,
      items: [],
      subtotal: invoice.subtotal,
      taxRate: invoice.taxRate,
      taxAmount: invoice.taxAmount,
      total: invoice.total,
      status: invoice.status as ReceiptContent["status"],
      createdAt: invoice.createdAt.toISOString(),
    };

    const detail = toInvoiceDetailDTO(invoice, fallback);
    if (live) detail.content = live;
    return NextResponse.json({ invoice: detail });
  }
);

// PATCH /api/tenant/invoices/[id] — { printed: true } marks the invoice as
// printed (first print timestamp is kept; the call is idempotent).
export const PATCH = withAuth<{ id: string }>(
  { permission: "invoices:print", requireTenant: true },
  async (req, ctx, route) => {
    const { id } = await route.params;
    const invoice = await loadOwnedInvoice(id, ctx.tenantId);
    if (!invoice) return jsonError("Invoice not found.", 404);

    try {
      const body = (await req.json().catch(() => null)) as { printed?: boolean } | null;
      if (body?.printed !== true) {
        return jsonError('Expected { "printed": true }.', 400);
      }

      if (!invoice.printedAt) {
        await db.invoice.update({ where: { id }, data: { printedAt: new Date() } });
      }

      const fresh = await loadOwnedInvoice(id, ctx.tenantId);
      if (!fresh) return jsonError("Invoice not found.", 404);
      return NextResponse.json({ invoice: toInvoiceDTO(fresh) });
    } catch (err) {
      console.error("[tenant/invoices PATCH] failed", err);
      return jsonError("Failed to update invoice.", 500);
    }
  }
);
