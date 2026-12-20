// Shared DB-row → DTO mappers for Phase 2 API routes.
//
// Kept structural (no Prisma model imports) so any query result with the
// right shape (via `include: { table: true, invoice: true }`) maps cleanly.

import type { InvoiceDTO, InvoiceDetailDTO, MenuItemDTO, OrderDTO, OrderItemSnapshot, ReceiptContent } from "@/lib/types";

/* ------------------------------ money helpers ------------------------------ */

/** Round a monetary amount to 2 decimals (never trust float arithmetic). */
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/* ------------------------------ order snapshots ------------------------------ */

/** Parses the immutable `itemsJson` snapshot; corrupt payloads degrade to []. */
export function parseOrderItems(itemsJson: string): OrderItemSnapshot[] {
  try {
    const parsed = JSON.parse(itemsJson) as unknown;
    return Array.isArray(parsed) ? (parsed as OrderItemSnapshot[]) : [];
  } catch {
    return [];
  }
}

function parseReceiptItems(contentJson?: string | null): OrderItemSnapshot[] {
  if (!contentJson) return [];
  const receipt = parseReceiptContent(contentJson);
  return receipt && Array.isArray(receipt.items) ? receipt.items : [];
}

/* ------------------------------ order DTO ------------------------------ */

/** Structural shape required to map an Order row (+ relations) to an OrderDTO. */
export interface OrderRowForDTO {
  id: string;
  orderNumber: number;
  customerName: string;
  status: string;
  orderType: string;
  paymentStatus: string;
  paymentMethod: string | null;
  total: number;
  itemsJson: string;
  notes: string | null;
  createdAt: Date;
  tableId: string | null;
  table: { number: number; label: string | null } | null;
  invoice: { id: string; number: number; contentJson?: string | null } | null;
  // Phase 7 — waiter-assisted ordering attribution (optional on legacy rows).
  createdBySource?: string | null;
  createdByName?: string | null;
}

export function toOrderDTO(o: OrderRowForDTO): OrderDTO {
  const parsedItems = parseOrderItems(o.itemsJson);
  const items = parsedItems.length > 0 ? parsedItems : parseReceiptItems(o.invoice?.contentJson);

  return {
    id: o.id,
    orderNumber: o.orderNumber,
    customerName: o.customerName,
    status: o.status as OrderDTO["status"],
    orderType: o.orderType as OrderDTO["orderType"],
    paymentStatus: o.paymentStatus as OrderDTO["paymentStatus"],
    paymentMethod: o.paymentMethod ?? null,
    total: o.total,
    items,
    notes: o.notes,
    createdAt: o.createdAt.toISOString(),
    tableId: o.tableId,
    tableNumber: o.table?.number ?? null,
    tableLabel: o.table?.label ?? null,
    invoiceId: o.invoice?.id ?? null,
    invoiceNumber: o.invoice?.number ?? null,
    // Phase 7 — attribution: null on legacy rows, "CUSTOMER" on QR self-orders,
    // "STAFF" on waiter-assisted orders (createdByName carries the waiter).
    createdBy: (o.createdBySource as OrderDTO["createdBy"]) ?? null,
    createdByName: o.createdByName ?? null,
  };
}

/* ------------------------------ menu item DTO ------------------------------ */

/** Structural shape required to map a MenuItem row (+ category) to a MenuItemDTO. */
export interface MenuItemRowForDTO {
  id: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  description: string | null;
  descriptionAr: string | null;
  descriptionFr: string | null;
  categoryId: string | null;
  price: number;
  imageUrl: string | null;
  available: boolean;
  trackStock: boolean;
  stockCount: number;
  lowStockAt: number;
  createdAt: Date;
}

export function toMenuItemDTO(
  item: MenuItemRowForDTO,
  category: { name: string } | null
): MenuItemDTO {
  return {
    id: item.id,
    name: item.name,
    nameAr: item.nameAr,
    nameFr: item.nameFr,
    description: item.description,
    descriptionAr: item.descriptionAr,
    descriptionFr: item.descriptionFr,
    categoryId: item.categoryId,
    categoryName: category?.name ?? null,
    price: item.price,
    imageUrl: item.imageUrl,
    available: item.available,
    trackStock: item.trackStock,
    stockCount: item.stockCount,
    lowStockAt: item.lowStockAt,
    createdAt: item.createdAt.toISOString(),
  };
}

/* ------------------------------ invoice DTO ------------------------------ */

/** Structural shape required to map an Invoice row (+ order/table) to an InvoiceDTO. */
export interface InvoiceRowForDTO {
  id: string;
  number: number;
  orderId: string;
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  total: number;
  currency: string;
  status: string;
  printedAt: Date | null;
  createdAt: Date;
  order: { orderNumber: number; table: { number: number } | null } | null;
}

export function toInvoiceDTO(inv: InvoiceRowForDTO): InvoiceDTO {
  return {
    id: inv.id,
    number: inv.number,
    orderId: inv.orderId,
    orderNumber: inv.order?.orderNumber ?? 0,
    tableNumber: inv.order?.table?.number ?? null,
    status: inv.status as InvoiceDTO["status"],
    subtotal: inv.subtotal,
    taxRate: inv.taxRate,
    taxAmount: inv.taxAmount,
    total: inv.total,
    currency: inv.currency,
    printedAt: inv.printedAt ? inv.printedAt.toISOString() : null,
    createdAt: inv.createdAt.toISOString(),
  };
}

/** Parses the immutable receipt snapshot stored in Invoice.contentJson. */
export function parseReceiptContent(contentJson: string): ReceiptContent | null {
  try {
    const parsed = JSON.parse(contentJson) as ReceiptContent;
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.items)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

/** Builds the InvoiceDetailDTO (list DTO + parsed receipt snapshot). */
export function toInvoiceDetailDTO(
  inv: InvoiceRowForDTO,
  fallback: ReceiptContent
): InvoiceDetailDTO {
  return {
    ...toInvoiceDTO(inv),
    content: parseReceiptContent((inv as { contentJson?: string }).contentJson ?? "") ?? fallback,
  };
}