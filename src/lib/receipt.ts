// Thermal receipt + QR sheet builders and the hidden-iframe print helper.
//
// Pure string builders (no React, no external deps) so they are safe to call
// from any client component. Localized labels live in a tiny internal
// ar/en/fr mini-map — these are standalone printable documents, not app UI.

import type { Lang, OrderItemSnapshot, ReceiptContent, TableBillDTO } from "@/lib/types";

/* ------------------------------ i18n mini-map ------------------------------ */

type LabelKey =
  | "invoice"
  | "order"
  | "table"
  | "takeaway"
  | "subtotal"
  | "tax"
  | "total"
  | "rewardDiscount"
  | "paid"
  | "unpaid"
  | "thankYou"
  | "poweredBy"
  | "scanMenu"
  | "qrSheetTitle"
  | "printed";

const LABELS: Record<LabelKey, Record<Lang, string>> = {
  invoice: { ar: "فاتورة", en: "Invoice", fr: "Facture" },
  order: { ar: "طلب", en: "Order", fr: "Commande" },
  table: { ar: "طاولة", en: "Table", fr: "Table" },
  takeaway: { ar: "طلب خارجي", en: "Takeaway", fr: "À emporter" },
  subtotal: { ar: "المجموع الفرعي", en: "Subtotal", fr: "Sous-total" },
  rewardDiscount: {
    ar: "خصم مكافآت ({name})",
    en: "Reward discount ({name})",
    fr: "Remise fidélité ({name})",
  },
  tax: { ar: "الضريبة", en: "Tax", fr: "TVA" },
  total: { ar: "الإجمالي", en: "Total", fr: "Total" },
  paid: { ar: "مدفوع", en: "PAID", fr: "PAYÉ" },
  unpaid: { ar: "غير مدفوع", en: "UNPAID", fr: "NON PAYÉ" },
  thankYou: { ar: "شكراً لزيارتكم!", en: "Thank you for your visit!", fr: "Merci de votre visite !" },
  poweredBy: { ar: "مدعوم من CafePulse", en: "Powered by CafePulse", fr: "Propulsé par CafePulse" },
  scanMenu: { ar: "امسح الرمز لعرض القائمة", en: "Scan to view our menu", fr: "Scannez pour voir le menu" },
  qrSheetTitle: { ar: "رموز QR للطاولات", en: "Table QR Codes", fr: "Codes QR des tables" },
  printed: { ar: "قائمة CafePulse الرقمية", en: "CafePulse digital menu", fr: "Menu numérique CafePulse" },
};

function label(key: LabelKey, lang: Lang): string {
  return LABELS[key][lang] || LABELS[key].en;
}

/** ar-MA keeps western (Latin) digits, which thermal printers handle well. */
const LOCALES: Record<Lang, string> = { ar: "ar-MA", en: "en-US", fr: "fr-FR" };
const FONT_STACK = `'Cairo', 'Segoe UI', Tahoma, 'Helvetica Neue', Arial, sans-serif`;

/* ------------------------------ small helpers ------------------------------ */

/** Minimal HTML escaping for user-provided text interpolated into documents. */
export function esc(value: string | null | undefined): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Localized item name: ar → nameAr ?? name, fr → nameFr ?? name, en → name. */
export function localizedName(item: { name: string; nameAr?: string | null; nameFr?: string | null }, lang: Lang): string {
  if (lang === "ar") return item.nameAr || item.name;
  if (lang === "fr") return item.nameFr || item.name;
  return item.name;
}

function money(amount: number): string {
  return amount.toFixed(2);
}

function localizedDate(iso: string, lang: Lang): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(LOCALES[lang], { dateStyle: "medium", timeStyle: "short" });
}

/* ------------------------------ thermal receipt ------------------------------ */

/**
 * Builds a standalone 80mm thermal receipt HTML document (302px wide).
 * No external assets — embeds cleanly in a print iframe via srcdoc.
 */
export function buildReceiptHtml(content: ReceiptContent, lang: Lang): string {
  const dir = lang === "ar" ? "rtl" : "ltr";

  const headerRows: string[] = [];
  if (content.tenantAddress) headerRows.push(`<div class="muted">${esc(content.tenantAddress)}</div>`);
  if (content.tenantPhone) headerRows.push(`<div class="muted">${esc(content.tenantPhone)}</div>`);

  const metaLine = content.tableNumber
    ? `${label("invoice", lang)} #${content.orderNumber} · ${label("table", lang)} ${content.tableNumber}`
    : `${label("invoice", lang)} #${content.orderNumber} · ${label("takeaway", lang)}`;

  const itemRows = content.items
    .map((item: OrderItemSnapshot) => {
      const notes = item.notes
        ? `<div class="item-notes">${esc(item.notes)}</div>`
        : "";
      return `
        <div class="item">
          <div class="item-line">
            <span class="item-name">${item.qty} × ${esc(localizedName(item, lang))}</span>
            <span class="item-price">${money(item.qty * item.price)}</span>
          </div>
          ${notes}
        </div>`;
    })
    .join("");

  const status = content.status === "PAID" ? label("paid", lang) : label("unpaid", lang);
  const statusClass = content.status === "PAID" ? "paid" : "unpaid";
  const tableLabel = content.tableLabel ? ` (${esc(content.tableLabel)})` : "";

  // Phase 8 — loyalty reward redemption line (present since Phase 8 receipts).
  const loyaltyDiscountRow =
    content.loyaltyDiscount && content.loyaltyDiscount > 0
      ? `<div class="row discount"><span>${esc(
          label("rewardDiscount", lang).replace(
            /\s*\(\{name\}\)/,
            content.loyaltyRewardName ? ` (${content.loyaltyRewardName})` : ""
          )
        )}</span><span>−${money(content.loyaltyDiscount)} ${esc(content.currency)}</span></div>`
      : "";

  return `<!DOCTYPE html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${label("invoice", lang)} #${content.orderNumber}</title>
<style>
  @page { size: 80mm auto; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; }
  body {
    width: 302px;
    max-width: 302px;
    margin: 0 auto;
    padding: 14px 12px;
    color: #000;
    background: #fff;
    font-family: ${FONT_STACK};
    font-size: 13px;
    line-height: 1.5;
  }
  .cafe { text-align: center; margin-bottom: 8px; }
  .cafe-name { font-size: 17px; font-weight: 800; letter-spacing: 0.3px; }
  .muted { color: #444; font-size: 11px; }
  .meta { text-align: center; margin-bottom: 6px; }
  hr { border: 0; border-top: 1px dashed #000; margin: 8px 0; }
  .item { margin: 3px 0; }
  .item-line { display: flex; justify-content: space-between; gap: 8px; }
  .item-name { flex: 1 1 auto; overflow-wrap: anywhere; }
  .item-price { flex: 0 0 auto; font-variant-numeric: tabular-nums; }
  .item-notes { color: #444; font-size: 11px; font-style: italic; }
  .totals .row { display: flex; justify-content: space-between; gap: 8px; }
  .totals .grand { font-size: 16px; font-weight: 800; }
  .status { text-align: center; font-size: 15px; font-weight: 800; letter-spacing: 1px; margin: 8px 0 2px; }
  .status.paid { border: 2px solid #000; border-radius: 6px; padding: 2px 0; }
  .status.unpaid { border: 2px dashed #000; border-radius: 6px; padding: 2px 0; }
  .footer { text-align: center; margin-top: 10px; }
  .thank { font-size: 13px; font-weight: 700; }
  @media print {
    body { padding: 6px 8px; }
  }
</style>
</head>
<body>
  <div class="cafe">
    <div class="cafe-name">${esc(content.tenantName)}</div>
    ${headerRows.join("")}
  </div>
  <div class="meta">
    <div>${esc(metaLine)}${tableLabel}</div>
    <div class="muted">${esc(localizedDate(content.createdAt, lang))}</div>
  </div>
  <hr>
  <div class="items">${itemRows}</div>
  <hr>
  <div class="totals">
    <div class="row"><span>${label("subtotal", lang)}</span><span>${money(content.subtotal)} ${esc(content.currency)}</span></div>
    ${loyaltyDiscountRow}
    <div class="row"><span>${label("tax", lang)} (${content.taxRate}%)</span><span>${money(content.taxAmount)} ${esc(content.currency)}</span></div>
    <div class="row grand"><span>${label("total", lang)}</span><span>${money(content.total)} ${esc(content.currency)}</span></div>
  </div>
  <div class="status ${statusClass}">${esc(status)}</div>
  <div class="footer">
    <div class="thank">${esc(label("thankYou", lang))}</div>
    <div class="muted">${esc(label("poweredBy", lang))}</div>
  </div>
</body>
</html>`;
}

/* ------------------------------ hidden iframe print ------------------------------ */

/**
 * Prints a standalone HTML document through a hidden iframe (keeps the app
 * DOM untouched). The iframe is removed after 60s as a safety net.
 * No-op on the server.
 */
export function printHtml(html: string): void {
  if (typeof window === "undefined") return;
  if (typeof document === "undefined") return;

  const iframe = document.createElement("iframe");
  iframe.setAttribute("title", "print");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.position = "fixed";
  iframe.style.inset = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";

  iframe.addEventListener("load", () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      // Some browsers block programmatic print on cross-origin/blank iframes — ignore.
    }
    window.setTimeout(() => iframe.remove(), 60000);
  });

  iframe.srcdoc = html;
  document.body.appendChild(iframe);
}

/* ------------------------------ table bill receipt ------------------------------ */

/** Extra labels for the multi-order TABLE BILL receipt. */
const BILL_LABELS = {
  billTitle: { ar: "فاتورة الطاولة", en: "TABLE BILL", fr: "ADDITION" },
  table: { ar: "طاولة", en: "Table", fr: "Table" },
  opened: { ar: "بدأت", en: "Opened", fr: "Ouverte" },
  order: { ar: "طلب", en: "Order", fr: "Commande" },
  subtotal: { ar: "المجموع الفرعي", en: "Subtotal", fr: "Sous-total" },
  cartPending: {
    ar: "في السلة (لم يُرسل بعد)",
    en: "in cart (not sent yet)",
    fr: "au panier (non envoyé)",
  },
  tax: { ar: "الضريبة", en: "Tax", fr: "TVA" },
  total: { ar: "الإجمالي", en: "TOTAL", fr: "TOTAL" },
  rewardDiscount: {
    ar: "خصم مكافآت الولاء",
    en: "Loyalty reward discount",
    fr: "Remise fidélité",
  },
  tip: { ar: "إكرامية", en: "Tip", fr: "Pourboire" },
  totalWithTip: {
    ar: "الإجمالي مع الإكرامية",
    en: "Total incl. tip",
    fr: "Total avec pourboire",
  },
  loyaltyEarned: {
    ar: "نقاط ولاء: +{points} لـ {name}",
    en: "Loyalty: +{points} pts for {name}",
    fr: "Fidélité : +{points} pts pour {name}",
  },
  paid: { ar: "مدفوع", en: "PAID", fr: "PAYÉ" },
  unpaid: { ar: "غير مدفوع", en: "UNPAID", fr: "NON PAYÉ" },
  payment: { ar: "طريقة الدفع", en: "Payment", fr: "Paiement" },
  cash: { ar: "نقداً", en: "Cash", fr: "Espèces" },
  card: { ar: "بطاقة", en: "Card", fr: "Carte" },
  mobile: { ar: "إلكتروني", en: "Mobile", fr: "Mobile" },
  thankYou: { ar: "شكراً لزيارتكم!", en: "Thank you for your visit!", fr: "Merci de votre visite !" },
  poweredBy: { ar: "مدعوم من CafePulse", en: "Powered by CafePulse", fr: "Propulsé par CafePulse" },
} as const;

function billLabel(key: keyof typeof BILL_LABELS, lang: Lang): string {
  return BILL_LABELS[key][lang] || BILL_LABELS[key].en;
}

function paymentLabel(method: string, lang: Lang): string {
  if (method === "CASH") return billLabel("cash", lang);
  if (method === "CARD") return billLabel("card", lang);
  if (method === "MOBILE") return billLabel("mobile", lang);
  return method;
}

function timeOnly(iso: string, lang: Lang): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString(LOCALES[lang], { hour: "2-digit", minute: "2-digit" });
}

/**
 * Builds the standalone 80mm thermal receipt for a TABLE BILL — the itemized
 * breakdown of ALL of that table's orders in the current sitting, computed
 * live by the bill endpoint (real database data, never placeholders).
 * `tenantName` heads the receipt (the caller owns the tenant record).
 * When `paymentMethod` is set the receipt is stamped PAID with the method.
 * When `loyalty` is provided (settlement prints), the receipt also shows the
 * reward-discount line and the points the checked-in member just earned.
 */
export function buildTableBillHtml(
  bill: TableBillDTO & { paymentMethod?: string },
  lang: Lang,
  tenantName = "",
  loyalty?: { memberName: string; points: number } | null
): string {
  const dir = lang === "ar" ? "rtl" : "ltr";
  const paid = Boolean(bill.paymentMethod);

  const headerRows: string[] = [];
  if (bill.table.label) headerRows.push(`<div class="muted">${esc(bill.table.label)}</div>`);

  const openedLine = bill.session
    ? `${billLabel("opened", lang)} ${timeOnly(bill.session.openedAt, lang)} · ${bill.orders.length} × ${billLabel("order", lang)}`
    : `${bill.orders.length} × ${billLabel("order", lang)}`;

  const orderGroups = bill.orders
    .map((order) => {
      const lines = order.items
        .map(
          (item) => `
          <div class="item-line">
            <span class="item-name">${item.qty} × ${esc(localizedName(item, lang))}</span>
            <span class="item-price">${money(item.qty * item.price)}</span>
          </div>
          ${item.notes ? `<div class="item-notes">${esc(item.notes)}</div>` : ""}`
        )
        .join("");
      return `
        <div class="order">
          <div class="order-head">
            <span>${billLabel("order", lang)} #${order.orderNumber}</span>
            <span class="muted">${timeOnly(order.createdAt, lang)}</span>
          </div>
          ${lines}
          <div class="item-line order-subtotal">
            <span class="muted">${billLabel("subtotal", lang)}</span>
            <span>${money(order.subtotal)}</span>
          </div>
        </div>`;
    })
    .join("");

  const cartNote =
    bill.cart.length > 0
      ? `<div class="cart-note">${bill.cart.reduce((sum, line) => sum + line.qty, 0)} × ${esc(
          billLabel("cartPending", lang)
        )}</div>`
      : "";

  const status = paid ? billLabel("paid", lang) : billLabel("unpaid", lang);
  const statusClass = paid ? "paid" : "unpaid";
  const paymentLine = paid
    ? `<div class="row payment"><span>${billLabel("payment", lang)}</span><span>${esc(
        paymentLabel(bill.paymentMethod!, lang)
      )}</span></div>`
    : "";

  // Phase 8 — loyalty reward discount line (when any order redeemed points).
  const discountRow =
    bill.totals.discount > 0
      ? `<div class="row payment"><span>${esc(billLabel("rewardDiscount", lang))}</span><span>−${money(
          bill.totals.discount
        )} ${esc(bill.currency)}</span></div>`
      : "";

  // Phase 8 — settlement accrual: the points the checked-in member just earned.
  const loyaltyLine =
    loyalty && loyalty.points > 0
      ? `<div class="row payment">${esc(
          billLabel("loyaltyEarned", lang)
            .replace("{points}", String(loyalty.points))
            .replace("{name}", loyalty.memberName)
        )}</div>`
      : "";

  // #55 — the tip recorded with this settlement, attributed to its waiter,
  // plus the grand total including it.
  const tipRows =
    bill.tip && bill.tip.amount > 0
      ? `<div class="row payment"><span>${esc(billLabel("tip", lang))} → ${esc(
          bill.tip.waiterName
        )}</span><span>+${money(bill.tip.amount)} ${esc(bill.currency)}</span></div>
         <div class="row grand"><span>${esc(billLabel("totalWithTip", lang))}</span><span>${money(
           bill.totals.total + bill.tip.amount
         )} ${esc(bill.currency)}</span></div>`
      : "";

  return `<!DOCTYPE html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${billLabel("billTitle", lang)} — ${billLabel("table", lang)} ${bill.table.number}</title>
<style>
  @page { size: 80mm auto; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; }
  body {
    width: 302px;
    max-width: 302px;
    margin: 0 auto;
    padding: 14px 12px;
    color: #000;
    background: #fff;
    font-family: ${FONT_STACK};
    font-size: 13px;
    line-height: 1.5;
  }
  .cafe { text-align: center; margin-bottom: 6px; }
  .cafe-name { font-size: 17px; font-weight: 800; letter-spacing: 0.3px; }
  .muted { color: #444; font-size: 11px; }
  .bill-title { text-align: center; font-size: 15px; font-weight: 800; letter-spacing: 1px; margin: 2px 0; }
  .bill-meta { text-align: center; margin-bottom: 4px; }
  hr { border: 0; border-top: 1px dashed #000; margin: 8px 0; }
  .order { margin: 4px 0 8px; }
  .order-head {
    display: flex; justify-content: space-between; gap: 8px;
    font-weight: 800; font-size: 12px; text-transform: uppercase; letter-spacing: 0.4px;
  }
  .item-line { display: flex; justify-content: space-between; gap: 8px; margin: 2px 0; }
  .item-name { flex: 1 1 auto; overflow-wrap: anywhere; }
  .item-price { flex: 0 0 auto; font-variant-numeric: tabular-nums; }
  .item-notes { color: #444; font-size: 11px; font-style: italic; }
  .order-subtotal { font-size: 11px; border-bottom: 1px dotted #999; padding-bottom: 4px; margin-top: 3px; }
  .cart-note { text-align: center; font-size: 11px; font-style: italic; color: #444; margin: 4px 0; }
  .totals .row { display: flex; justify-content: space-between; gap: 8px; }
  .totals .grand { font-size: 16px; font-weight: 800; }
  .totals .payment { font-size: 12px; margin-top: 2px; }
  .status { text-align: center; font-size: 15px; font-weight: 800; letter-spacing: 1px; margin: 8px 0 2px; }
  .status.paid { border: 2px solid #000; border-radius: 6px; padding: 2px 0; }
  .status.unpaid { border: 2px dashed #000; border-radius: 6px; padding: 2px 0; }
  .footer { text-align: center; margin-top: 10px; }
  .thank { font-size: 13px; font-weight: 700; }
  @media print {
    body { padding: 6px 8px; }
  }
</style>
</head>
<body>
  <div class="cafe">
    <div class="cafe-name">${esc(tenantName)}</div>
    ${headerRows.join("")}
  </div>
  <div class="bill-title">${billLabel("billTitle", lang)}</div>
  <div class="bill-meta">
    <div>${billLabel("table", lang)} ${bill.table.number} · ${esc(openedLine)}</div>
  </div>
  <hr>
  <div class="orders">${orderGroups}</div>
  ${cartNote}
  <hr>
  <div class="totals">
    ${bill.totals.discount > 0 ? `<div class="row"><span>${billLabel("subtotal", lang)}</span><span>${money(bill.totals.itemsSubtotal)} ${esc(bill.currency)}</span></div>` : ""}
    ${discountRow}
    <div class="row"><span>${billLabel("tax", lang)} (${bill.taxRate}%)</span><span>${money(bill.totals.taxAmount)} ${esc(bill.currency)}</span></div>
    <div class="row grand"><span>${billLabel("total", lang)}</span><span>${money(bill.totals.total)} ${esc(bill.currency)}</span></div>
    ${paymentLine}
    ${tipRows}
    ${loyaltyLine}
  </div>
  <div class="status ${statusClass}">${esc(status)}</div>
  <div class="footer">
    <div class="thank">${esc(billLabel("thankYou", lang))}</div>
    <div class="muted">${esc(billLabel("poweredBy", lang))}</div>
  </div>
</body>
</html>`;
}


export interface QrSheetTable {
  number: number;
  label: string | null;
  qrDataUrl: string;
  /** Absolute customer menu URL printed under the QR (optional). */
  menuUrl?: string | null;
}

/**
 * Builds a printable A4 sheet with a 2-column grid of table QR codes.
 * Each cell: big QR image + "Table N" + café name + the menu URL.
 */
export function buildQrSheetHtml(tables: QrSheetTable[], cafeName: string, lang: Lang): string {
  const dir = lang === "ar" ? "rtl" : "ltr";

  const cells = tables
    .map((t) => {
      const labelText = t.label ? ` · ${esc(t.label)}` : "";
      const urlLine = t.menuUrl ? `<div class="url">${esc(t.menuUrl)}</div>` : "";
      return `
      <div class="cell">
        <img src="${t.qrDataUrl}" alt="${label("table", lang)} ${t.number}">
        <div class="table-no">${label("table", lang)} ${t.number}${labelText}</div>
        <div class="cafe">${esc(cafeName)}</div>
        ${urlLine}
        <div class="hint">${esc(label("scanMenu", lang))}</div>
      </div>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="utf-8">
<title>${esc(cafeName)} — ${label("qrSheetTitle", lang)}</title>
<style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; }
  body { font-family: ${FONT_STACK}; color: #000; }
  .sheet-title { text-align: center; font-size: 20px; font-weight: 800; margin: 0 0 16px; }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
  }
  .cell {
    border: 1px dashed #999;
    border-radius: 12px;
    padding: 18px 12px;
    text-align: center;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .cell img { width: 190px; height: 190px; display: block; margin: 0 auto 8px; }
  .table-no { font-size: 18px; font-weight: 800; margin-top: 4px; }
  .cafe { font-size: 14px; font-weight: 600; margin-top: 2px; }
  .url { font-size: 11px; color: #333; margin-top: 4px; overflow-wrap: anywhere; }
  .hint { font-size: 12px; color: #555; margin-top: 6px; }
  @media print {
    .cell { border-color: #000; }
  }
</style>
</head>
<body>
  <h1 class="sheet-title">${esc(cafeName)} — ${esc(label("qrSheetTitle", lang))}</h1>
  <div class="grid">${cells}</div>
</body>
</html>`;
}
