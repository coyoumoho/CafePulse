"use client";

// Cash Plus payment & subscription modal — the single payment surface used by
// BOTH the public landing page (guest mode: payment details + steps + a
// create-account CTA) and the café dashboard (owner mode: the same details
// plus the payment-reference submission form and this workspace's submission
// history).
//
// Commercial constants live in src/lib/subscription.ts — the single source of
// truth for the landing pricing section, this modal and the subscription APIs.

import { useCallback, useEffect, useState } from "react";
import {
  BadgeCheck,
  Banknote,
  Check,
  Copy,
  HandCoins,
  Loader2,
  Mail,
  Receipt,
  Send,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { apiPost } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import {
  APPLICATION_VALUE_MAD,
  CASH_PLUS_RIB,
  CASH_PLUS_RIB_FORMATTED,
  SUBSCRIPTION_DAYS,
  SUBSCRIPTION_MAD,
  SUPPORT_EMAIL,
  type SubscriptionPaymentDTO,
} from "@/lib/subscription";

/** Reads the clipboard copy with a graceful fallback. */
function CopyLine({
  label,
  value,
  display,
  icon: Icon,
  strong = false,
}: {
  label: string;
  value: string;
  display?: string;
  icon: React.ComponentType<{ className?: string }>;
  strong?: boolean;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const el = document.createElement("textarea");
      el.value = value;
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      document.body.removeChild(el);
    }
    setCopied(true);
    toast.success(t("cplus.copied"));
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="flex items-center gap-3 rounded-lg border bg-background px-3 py-2.5">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400">
        <Icon className="size-4.5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-medium leading-none text-muted-foreground">{label}</p>
        <p
          className={`mt-1 truncate font-mono tabular-nums ${strong ? "text-sm font-bold tracking-wide" : "text-sm"}`}
          dir="ltr"
        >
          {display ?? value}
        </p>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={copy}
        aria-label={`${t("cplus.copy")} — ${label}`}
        className="size-8 shrink-0"
      >
        {copied ? (
          <Check className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
        ) : (
          <Copy className="size-4" aria-hidden="true" />
        )}
      </Button>
    </div>
  );
}

export interface CashPlusModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** guest = landing (details + create-account CTA); owner = dashboard (full submission flow). */
  mode?: "guest" | "owner";
  /** owner mode — fired after a successful reference submission. */
  onSubmitted?: () => void;
  /** owner mode — opens the registration view (landing usage of the owner-CTA). */
  onRegister?: () => void;
}

export function CashPlusModal({
  open,
  onOpenChange,
  mode = "guest",
  onSubmitted,
  onRegister,
}: CashPlusModalProps) {
  const { t } = useI18n();
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [lastPayment, setLastPayment] = useState<SubscriptionPaymentDTO | null>(null);

  useEffect(() => {
    if (!open) {
      setReference("");
      setNote("");
      setSubmitting(false);
    }
  }, [open]);

  const submit = useCallback(async () => {
    const trimmed = reference.trim();
    if (trimmed.length < 4) {
      toast.error(t("cplus.fReference"));
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiPost<{ payment: SubscriptionPaymentDTO }>(
        "/api/tenant/subscription/confirm",
        { reference: trimmed, note: note.trim() || undefined }
      );
      if (!res.ok || !res.data) {
        toast.error(res.error ?? t("cplus.submitFailed"));
        return;
      }
      setLastPayment(res.data.payment);
      toast.success(t("cplus.submitted"));
      setReference("");
      setNote("");
      onSubmitted?.();
    } catch {
      toast.error(t("cplus.submitFailed"));
    } finally {
      setSubmitting(false);
    }
  }, [reference, note, onSubmitted, t]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="flex size-9 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
              <Wallet className="size-5" aria-hidden="true" />
            </span>
            {t("cplus.title")}
          </DialogTitle>
          <DialogDescription>{t("cplus.subtitle")}</DialogDescription>
        </DialogHeader>

        {/* Payment details — the exact figures, copyable one tap away. */}
        <div className="space-y-2.5">
          <CopyLine label={t("cplus.method")} value="Cash Plus" icon={HandCoins} />
          <CopyLine label={t("cplus.recipient")} value={SUPPORT_EMAIL} icon={Mail} />
          <CopyLine label={t("cplus.rib")} value={CASH_PLUS_RIB} display={CASH_PLUS_RIB_FORMATTED} icon={Receipt} strong />
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <div className="flex flex-1 items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-amber-500/20 text-amber-600 dark:text-amber-400">
                <Banknote className="size-4.5" aria-hidden="true" />
              </span>
              <div>
                <p className="text-[11px] font-medium leading-none text-muted-foreground">
                  {t("cplus.amount")}
                </p>
                <p className="mt-1 text-sm font-bold tabular-nums" dir="ltr">
                  {SUBSCRIPTION_MAD} MAD
                </p>
              </div>
            </div>
            <div className="flex flex-1 items-center gap-3 rounded-lg border bg-background px-3 py-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                <BadgeCheck className="size-4.5" aria-hidden="true" />
              </span>
              <div>
                <p className="text-[11px] font-medium leading-none text-muted-foreground">
                  {t("cplus.appValue")}
                </p>
                <p className="mt-1 text-sm font-semibold tabular-nums text-muted-foreground line-through" dir="ltr">
                  {APPLICATION_VALUE_MAD} MAD
                </p>
              </div>
            </div>
          </div>
        </div>

        <Separator />

        {/* Step-by-step instructions. */}
        <div>
          <p className="text-sm font-semibold">{t("cplus.stepsTitle")}</p>
          <ol className="mt-3 space-y-2">
            {[
              t("cplus.step1"),
              t("cplus.step2", { amount: SUBSCRIPTION_MAD }),
              t("cplus.step3"),
              t("cplus.step4"),
              t("cplus.step5"),
            ].map((step, i) => (
              <li key={`step-${i}`} className="flex items-start gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">
                  {i + 1}
                </span>
                <span className="text-sm leading-relaxed text-muted-foreground">{step}</span>
              </li>
            ))}
          </ol>
        </div>

        {mode === "owner" ? (
          <>
            <Separator />
            {/* Reference submission — the activation trigger. */}
            <div className="space-y-3 rounded-xl border bg-card p-4">
              <div>
                <p className="text-sm font-semibold">{t("cplus.submit.title")}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {t("cplus.submit.desc")}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cplus-reference">{t("cplus.fReference")}</Label>
                <Input
                  id="cplus-reference"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder={t("cplus.fReferencePlaceholder")}
                  dir="ltr"
                  className="font-mono"
                  autoComplete="off"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cplus-note">{t("cplus.fNote")}</Label>
                <Textarea
                  id="cplus-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={2}
                  maxLength={300}
                />
              </div>
              {lastPayment ? (
                <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-700 dark:text-amber-400">
                  {t("cplus.submitted")} — {lastPayment.reference}
                </p>
              ) : null}
              <Button type="button" className="w-full gap-2" onClick={submit} disabled={submitting}>
                {submitting ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="size-4" aria-hidden="true" />
                )}
                {t("cplus.submit")}
              </Button>
            </div>
          </>
        ) : (
          <>
            <Separator />
            {/* Guest mode — create the account first, then submit the reference. */}
            <div className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
              <p className="text-sm font-semibold">{t("cplus.guest.title")}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">{t("cplus.guest.body")}</p>
              <Button
                type="button"
                className="w-full"
                onClick={() => {
                  onOpenChange(false);
                  onRegister?.();
                }}
              >
                {t("cplus.guest.cta")}
              </Button>
            </div>
          </>
        )}

        <DialogFooter className="text-xs text-muted-foreground">
          {t("cplus.support", { email: SUPPORT_EMAIL })}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
