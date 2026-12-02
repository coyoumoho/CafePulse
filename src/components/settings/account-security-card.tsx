"use client";

// Phase 9 (Admin Account Security) — Account Security card (Settings). Lets
// the signed-in OWNER or MANAGER update their own sign-in password:
//   - the CURRENT password must be provided and is verified server-side
//   - the new password is validated (≥ 8 chars, differs from current, matches
//     the confirmation field)
//   - on success the session-revocation epoch is stamped atomically with the
//     new hash (withAuth rejects every pre-epoch access token on its next
//     request → every OTHER device is signed out IMMEDIATELY) and all refresh
//     tokens are revoked grace-proof — while this device receives a fresh
//     token pair minted after the epoch and stays signed in.

import { useState } from "react";
import { Eye, EyeOff, Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiPost } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

interface PasswordFields {
  current: string;
  next: string;
  confirm: string;
}

type PasswordKey = keyof PasswordFields;

const EMPTY: PasswordFields = { current: "", next: "", confirm: "" };
const HIDDEN: Record<PasswordKey, boolean> = { current: false, next: false, confirm: false };

export function AccountSecurityCard() {
  const { t } = useI18n();
  const [pw, setPw] = useState<PasswordFields>(EMPTY);
  const [show, setShow] = useState<Record<PasswordKey, boolean>>({ ...HIDDEN });
  const [saving, setSaving] = useState(false);

  function update(key: PasswordKey, value: string) {
    setPw((prev) => ({ ...prev, [key]: value }));
  }

  function toggle(key: PasswordKey) {
    setShow((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (pw.next.length < 8) {
      toast.error(t("settings.securityTooShort"));
      return;
    }
    if (pw.next !== pw.confirm) {
      toast.error(t("settings.securityMismatch"));
      return;
    }
    if (pw.next === pw.current) {
      toast.error(t("settings.securitySame"));
      return;
    }
    setSaving(true);
    const res = await apiPost<{ ok: boolean }>("/api/auth/change-password", {
      currentPassword: pw.current,
      newPassword: pw.next,
    });
    setSaving(false);
    if (res.ok) {
      setPw(EMPTY);
      toast.success(t("settings.securityUpdated"));
    } else {
      toast.error(res.error ?? t("settings.securityFailed"));
    }
  }

  /** One labelled password field with a RTL-safe show/hide eye toggle. */
  function field(key: PasswordKey, labelKey: string, autoComplete: string) {
    const visible = show[key];
    const id = `security-${key}`;
    return (
      <div className="space-y-2">
        <Label htmlFor={id}>{t(labelKey)}</Label>
        <div className="relative">
          <Input
            id={id}
            type={visible ? "text" : "password"}
            dir="ltr"
            value={pw[key]}
            onChange={(e) => update(key, e.target.value)}
            autoComplete={autoComplete}
            className="pe-10"
            disabled={saving}
            required
          />
          <button
            type="button"
            onClick={() => toggle(key)}
            className="absolute inset-y-0 end-0 flex w-10 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
            aria-label={visible ? t("common.hidePassword") : t("common.showPassword")}
          >
            {visible ? (
              <EyeOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Eye className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    );
  }

  return (
    <Card className="border-border/80 shadow-sm">
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
          {t("settings.security")}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <p className="text-xs text-muted-foreground">{t("settings.securityNote")}</p>
          <div className="grid gap-4 md:grid-cols-3">
            {field("current", "settings.securityCurrent", "current-password")}
            {field("next", "settings.securityNew", "new-password")}
            {field("confirm", "settings.securityConfirm", "new-password")}
          </div>
          <div className="flex justify-end">
            <Button type="submit" disabled={saving}>
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{" "}
                  {t("settings.securityUpdating")}
                </>
              ) : (
                t("settings.securityUpdate")
              )}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
