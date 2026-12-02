"use client";

// Phase 2 invoices view — thermal receipt archive with preview + reprint.
// Printing a receipt also marks it printed (PATCH { printed: true }).

import { useState } from "react";
import { Eye, Printer, ReceiptText } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { PaymentBadge } from "@/components/shared/status-badges";
import { RefreshButton } from "@/components/shared/refresh-button";
import { apiGet, apiPatch } from "@/lib/api";
import { useApiData } from "@/lib/use-api-data";
import { can } from "@/lib/permissions";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";
import { buildReceiptHtml, printHtml } from "@/lib/receipt";
import { formatDate, formatMoney } from "@/lib/format";
import type { InvoiceDetailDTO, InvoiceDTO } from "@/lib/types";

export function InvoicesView() {
  const { t, lang } = useI18n();
  const role = useAuthStore((s) => s.user?.role);
  const canPrint = can(role, "invoices:print");

  const { data, error, loading, refreshing, refresh, setData } = useApiData<{ invoices: InvoiceDTO[] }>(
    "/api/tenant/invoices",
    t("invoices.loadError")
  );
  const invoices = data?.invoices ?? [];

  const setInvoices = (updater: (prev: InvoiceDTO[]) => InvoiceDTO[]) => {
    setData((prev) => (prev ? { invoices: updater(prev.invoices) } : prev));
  };

  /* -- preview -- */
  const [preview, setPreview] = useState<{ invoice: InvoiceDTO; html: string } | null>(null);
  const [previewLoading, setPreviewLoading] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);

  async function openPreview(invoice: InvoiceDTO) {
    setPreviewLoading(invoice.id);
    const res = await apiGet<{ invoice: InvoiceDetailDTO }>(`/api/tenant/invoices/${invoice.id}`);
    setPreviewLoading(null);
    if (res.ok && res.data) {
      // The stored snapshot may predate a later payment — the invoice row's
      // status is authoritative, so stamp it onto the rendered receipt.
      const content = { ...res.data.invoice.content, status: res.data.invoice.status };
      setPreview({ invoice, html: buildReceiptHtml(content, lang) });
    } else {
      toast.error(res.error ?? t("invoices.loadError"));
    }
  }

  /** Prints the previewed receipt, then marks the invoice as printed. */
  async function printPreviewed() {
    if (!preview) return;
    printHtml(preview.html);
    if (canPrint && !preview.invoice.printedAt) {
      setPrinting(true);
      const res = await apiPatch<{ invoice: InvoiceDTO }>(`/api/tenant/invoices/${preview.invoice.id}`, {
        printed: true,
      });
      setPrinting(false);
      if (res.ok && res.data) {
        const updated = res.data.invoice;
        setInvoices((prev) => prev.map((inv) => (inv.id === updated.id ? updated : inv)));
        setPreview((p) => (p ? { ...p, invoice: updated } : p));
        toast.success(t("invoices.printedToast", { number: preview.invoice.number }));
      } else {
        toast.error(res.error ?? t("invoices.markFailed"));
      }
    } else if (preview.invoice.printedAt) {
      toast.success(t("invoices.printedToast", { number: preview.invoice.number }));
    }
  }

  return (
    <section aria-labelledby="invoices-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="invoices-heading" className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl">
            <ReceiptText className="h-6 w-6 text-primary" aria-hidden="true" /> {t("invoices.heading")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("invoices.sub")}</p>
        </div>
        <RefreshButton onClick={refresh} loading={refreshing} />
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={() => void refresh()}>
              {t("common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <Card className="border-border/80 shadow-sm">
        <CardContent className="p-0">
          {loading ? (
            <div className="space-y-3 p-6">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : invoices.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <ReceiptText className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">{t("invoices.empty")}</p>
            </div>
          ) : (
            <div className="custom-scrollbar max-h-[70vh] overflow-auto">
              <table className="w-full min-w-160 text-sm">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className="border-b text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-3.5 text-start font-medium sm:ps-6">{t("invoices.colInvoice")}</th>
                    <th className="px-4 py-3.5 text-start font-medium">{t("invoices.colOrder")}</th>
                    <th className="px-4 py-3.5 text-start font-medium">{t("invoices.colTable")}</th>
                    <th className="px-4 py-3.5 text-end font-medium">{t("invoices.colTotal")}</th>
                    <th className="px-4 py-3.5 text-center font-medium">{t("invoices.colStatus")}</th>
                    <th className="px-4 py-3.5 text-center font-medium">{t("invoices.colPrinted")}</th>
                    <th className="px-4 py-3.5 text-end font-medium sm:pe-6">{t("common.actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((invoice) => (
                    <tr key={invoice.id} className="border-b transition-colors last:border-0 hover:bg-muted/40">
                      <td className="px-4 py-3.5 sm:ps-6">
                        <p className="font-semibold tabular-nums">#{invoice.number}</p>
                        <p className="text-xs text-muted-foreground">{formatDate(invoice.createdAt, lang)}</p>
                      </td>
                      <td className="px-4 py-3.5 font-medium tabular-nums">#{invoice.orderNumber}</td>
                      <td className="px-4 py-3.5">
                        {invoice.tableNumber ? (
                          <Badge variant="secondary" className="font-medium">
                            {t("common.tableN", { number: invoice.tableNumber })}
                          </Badge>
                        ) : (
                          <Badge variant="secondary" className="font-medium">
                            {t("common.takeaway")}
                          </Badge>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-end font-medium tabular-nums">
                        {formatMoney(invoice.total, invoice.currency, lang)}
                      </td>
                      <td className="px-4 py-3.5 text-center">
                        <PaymentBadge status={invoice.status} />
                      </td>
                      <td className="px-4 py-3.5 text-center">
                        <span
                          className="inline-flex items-center gap-1.5 text-xs"
                          title={invoice.printedAt ? t("invoices.printed") : t("invoices.notPrinted")}
                        >
                          <span
                            className={
                              invoice.printedAt
                                ? "h-2 w-2 rounded-full bg-emerald-500"
                                : "h-2 w-2 rounded-full bg-muted-foreground/30"
                            }
                            aria-hidden="true"
                          />
                          <span className="hidden text-muted-foreground sm:inline">
                            {invoice.printedAt ? t("invoices.printed") : t("invoices.notPrinted")}
                          </span>
                        </span>
                      </td>
                      <td className="px-4 py-3.5 sm:pe-6">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground hover:text-foreground"
                            disabled={previewLoading === invoice.id}
                            onClick={() => void openPreview(invoice)}
                            aria-label={t("invoices.previewAria", { number: invoice.number })}
                            title={t("invoices.previewAria", { number: invoice.number })}
                          >
                            <Eye className="h-4 w-4" />
                          </Button>
                          {canPrint ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-foreground"
                              disabled={previewLoading === invoice.id}
                              onClick={() => void openPreview(invoice)}
                              aria-label={t("invoices.printAria", { number: invoice.number })}
                              title={t("common.print")}
                            >
                              <Printer className="h-4 w-4" />
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Receipt preview ───────────────────────────────────────────────── */}
      <Dialog open={Boolean(preview)} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("invoices.previewTitle", { number: preview?.invoice.number ?? "" })}</DialogTitle>
            <DialogDescription>
              {preview
                ? `${t("invoices.colOrder")} #${preview.invoice.orderNumber} · ${formatDate(
                    preview.invoice.createdAt,
                    lang
                  )}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {preview ? (
            <div className="space-y-3">
              <div className="custom-scrollbar max-h-[60vh] overflow-y-auto rounded-lg border bg-white">
                {/* Standalone receipt document rendered in an isolated iframe */}
                <iframe
                  srcDoc={preview.html}
                  title={t("invoices.previewTitle", { number: preview.invoice.number })}
                  className="h-[480px] w-full border-0"
                />
              </div>
              <div className="flex justify-end gap-2">
                {canPrint ? (
                  <Button className="gap-2" disabled={printing} onClick={() => void printPreviewed()}>
                    <Printer className="h-4 w-4" /> {t("common.print")}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
