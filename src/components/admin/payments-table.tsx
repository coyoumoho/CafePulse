"use client";

// Super Admin — Cash Plus subscription payment queue. Every owner-submitted
// payment confirmation lands here as PENDING; the Super Admin verifies it
// against the Cash Plus account and approves (workspace +30 days, plan PRO)
// or rejects it with an optional note.

import { useState } from "react";
import { Ban, CheckCircle2, HandCoins, Loader2, Mail, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { RefreshButton } from "@/components/shared/refresh-button";
import { useApiData } from "@/lib/use-api-data";
import { useI18n } from "@/lib/i18n";
import { formatDate, formatMoney } from "@/lib/format";
import { SUBSCRIPTION_MAD, SUPPORT_EMAIL, type SubscriptionPaymentDTO } from "@/lib/subscription";

interface PaymentsPayload {
  payments: SubscriptionPaymentDTO[];
}

function StatusBadge({ status }: { status: SubscriptionPaymentDTO["status"] }) {
  const { t } = useI18n();
  return (
    <Badge
      variant="outline"
      className={
        status === "APPROVED"
          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
          : status === "PENDING"
            ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
            : "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-400"
      }
    >
      {t(`sub.status.${status.toLowerCase()}`)}
    </Badge>
  );
}

export function PaymentsTable() {
  const { t, lang } = useI18n();
  const { data, error, loading, refreshing, refresh } = useApiData<PaymentsPayload>(
    "/api/admin/payments",
    t("admin.payments.loadError")
  );
  const [reviewing, setReviewing] = useState<string | null>(null);
  const payments = data?.payments ?? [];

  async function review(payment: SubscriptionPaymentDTO, action: "approve" | "reject") {
    if (reviewing) return;
    setReviewing(payment.id);
    try {
      const res = await fetch(`/api/admin/payments/${payment.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        toast.error(body?.error ?? t("admin.payments.reviewFailed"));
        return;
      }
      toast.success(
        action === "approve"
          ? t("admin.payments.approvedToast", { name: payment.tenantName })
          : t("admin.payments.rejectedToast", { name: payment.tenantName })
      );
      await refresh();
    } catch {
      toast.error(t("admin.payments.reviewFailed"));
    } finally {
      setReviewing(null);
    }
  }

  return (
    <section aria-labelledby="payments-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="payments-heading" className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl">
            <HandCoins className="h-6 w-6 text-primary" aria-hidden="true" /> {t("admin.payments.heading")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("admin.payments.sub")}</p>
        </div>
        <RefreshButton onClick={refresh} loading={refreshing} />
      </div>

      {/* The payment rail on file — always visible for verification. */}
      <Alert>
        <Wallet className="size-4 shrink-0" aria-hidden="true" />
        <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="font-semibold">{t("cplus.methodValue")} — {SUBSCRIPTION_MAD} MAD</span>
          <span className="inline-flex items-center gap-1">
            <Mail className="size-3.5" aria-hidden="true" />
            <span dir="ltr">{SUPPORT_EMAIL}</span>
          </span>
        </AlertDescription>
      </Alert>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={refresh}>
              {t("common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <Card className="border-border/80 shadow-sm">
        <CardContent className="p-4 sm:p-6">
          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : payments.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <HandCoins className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">{t("admin.payments.empty")}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("admin.payments.tenant")}</TableHead>
                    <TableHead>{t("cplus.fReference")}</TableHead>
                    <TableHead>{t("cplus.amount")}</TableHead>
                    <TableHead>{t("common.status")}</TableHead>
                    <TableHead>{t("sub.colDate")}</TableHead>
                    <TableHead className="text-end">{t("admin.payments.review")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payments.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>
                        <p className="font-semibold">{p.tenantName}</p>
                        <p className="text-xs text-muted-foreground" dir="ltr">
                          {p.submitterEmail}
                        </p>
                        {p.note ? (
                          <p className="mt-1 max-w-56 text-[11px] leading-snug text-muted-foreground">{p.note}</p>
                        ) : null}
                      </TableCell>
                      <TableCell className="font-mono text-xs" dir="ltr">
                        {p.reference}
                      </TableCell>
                      <TableCell className="tabular-nums" dir="ltr">
                        {formatMoney(p.amount, p.currency, lang)}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={p.status} />
                        {p.reviewedBy ? (
                          <p className="mt-1 text-[11px] text-muted-foreground" dir="ltr">
                            {t("sub.reviewedBy", { email: p.reviewedBy })}
                          </p>
                        ) : null}
                        {p.status === "REJECTED" && p.reviewNote ? (
                          <p className="mt-1 max-w-48 text-[11px] leading-snug text-muted-foreground">
                            {p.reviewNote}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDate(p.createdAt, lang)}
                      </TableCell>
                      <TableCell className="text-end">
                        {p.status === "PENDING" ? (
                          <div className="flex justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              className="gap-1.5 border-emerald-500/40 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-400"
                              disabled={reviewing !== null}
                              onClick={() => void review(p, "approve")}
                            >
                              {reviewing === p.id ? (
                                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                              )}
                              {t("admin.payments.approve")}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="gap-1.5 border-red-500/40 text-red-700 hover:bg-red-500/10 dark:text-red-400"
                              disabled={reviewing !== null}
                              onClick={() => void review(p, "reject")}
                            >
                              <Ban className="size-3.5" aria-hidden="true" />
                              {t("admin.payments.reject")}
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
