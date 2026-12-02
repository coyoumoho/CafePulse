"use client";

// Customer loyalty wallet (Phase 8) — the guest-facing half of the Digital
// Loyalty & Rewards program, embedded in the QR menu.
//
// useLoyalty(): the member session. The token is a JWT (typ "loyalty") stored
// in localStorage, scoped per café slug (one wallet per café). Sign-in/sign-up
// auto-checks the member into the current table's sitting so the settled bill
// accrues points to them.
//
// LoyaltyPanel: the sheet opened from the QR-menu header — join / sign-in
// forms for guests, and the full wallet for members: balance, tier ladder,
// visit frequency, check-in state, rewards catalog and ledger history.
//
// RewardPicker: the checkout-time redemption control inside the cart sheet —
// validates affordability + FREE_ITEM presence client-side, previews the
// discount on the totals, and the server re-validates everything atomically.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Coins,
  Gift,
  Loader2,
  LogOut,
  Minus,
  Percent,
  Phone,
  Plus,
  Sparkles,
  Star,
  TrendingUp,
  Utensils,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { useI18n } from "@/lib/i18n";
import { formatMoney, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type {
  Lang,
  LoyaltyMemberDTO,
  LoyaltyProfileResponse,
  LoyaltyTransactionDTO,
  RewardDTO,
} from "@/lib/types";

/* ------------------------------ types ------------------------------ */

export interface LoyaltyTableRef {
  cafe?: string;
  table?: number;
  qrToken?: string;
}

interface AuthResponse extends LoyaltyProfileResponse {
  token: string;
  /** Loyalty Integration — phone wallets report whether the wallet was just created. */
  isNew?: boolean;
}

/* ------------------------------ useLoyalty ------------------------------ */

/**
 * The guest's loyalty session for ONE café (keyed by slug in localStorage).
 * `slug` may arrive late (menu fetch) — the wallet boots once it is known.
 */
export function useLoyalty(options: {
  slug: string | null | undefined;
  tableRef: LoyaltyTableRef;
  /** Refetch trigger after redemptions/settlements. */
  refreshToken?: number;
}) {
  const { t, lang } = useI18n();
  const { slug, tableRef } = options;

  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [profile, setProfile] = useState<LoyaltyMemberDTO | null>(null);
  const [rewards, setRewards] = useState<RewardDTO[]>([]);
  const [transactions, setTransactions] = useState<LoyaltyTransactionDTO[]>([]);
  const [affordable, setAffordable] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [checkingIn, setCheckingIn] = useState(false);

  const storageKey = slug ? `cp_loyalty_${slug}` : null;

  const applyResponse = useCallback((data: LoyaltyProfileResponse) => {
    setProfile(data.profile);
    setRewards(data.rewards);
    setTransactions(data.transactions);
    setAffordable(data.affordableRewardIds);
  }, []);

  const signOut = useCallback(() => {
    if (storageKey) {
      try {
        window.localStorage.removeItem(storageKey);
      } catch {
        // storage unavailable — ignore
      }
    }
    setToken(null);
    setProfile(null);
    setRewards([]);
    setTransactions([]);
    setAffordable([]);
  }, [storageKey]);

  const checkIn = useCallback(
    async (silent = false, tokenOverride?: string): Promise<boolean> => {
      // tokenOverride: freshly-issued token passed straight from authenticate()
      // / the boot restore — the `token` STATE is still stale inside those
      // closures (setToken hasn't re-rendered yet), which used to silently
      // skip the auto check-in on first sign-in.
      const activeToken = tokenOverride ?? token;
      if (!activeToken) return false;
      setCheckingIn(true);
      try {
        const res = await fetch("/api/public/loyalty/checkin", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${activeToken}`,
          },
          body: JSON.stringify(tableRef),
        });
        if (!res.ok) {
          if (!silent) {
            const data = (await res.json().catch(() => null)) as { error?: string } | null;
            toast.error(data?.error ?? t("cloy.checkInFailed"));
          }
          return false;
        }
        if (!silent) {
          toast.success(t("cloy.checkedInToast"), {
            description: t("cloy.checkedInToastDesc"),
          });
        }
        return true;
      } catch {
        if (!silent) toast.error(t("cloy.checkInFailed"));
        return false;
      } finally {
        setCheckingIn(false);
      }
    },
    [token, tableRef, t]
  );

  // Boot: restore the stored wallet once the café slug is known.
  useEffect(() => {
    if (!storageKey) return;
    let cancelled = false;
    void (async () => {
      let stored: string | null = null;
      try {
        stored = window.localStorage.getItem(storageKey);
      } catch {
        stored = null;
      }
      if (!stored) {
        if (!cancelled) setReady(true);
        return;
      }
      try {
        const res = await fetch("/api/public/loyalty/profile", {
          headers: { Authorization: `Bearer ${stored}` },
        });
        if (!res.ok) {
          // Expired/revoked wallet — drop it.
          try {
            window.localStorage.removeItem(storageKey);
          } catch {
            // ignore
          }
          if (!cancelled) setReady(true);
          return;
        }
        const data = (await res.json()) as LoyaltyProfileResponse;
        if (cancelled) return;
        setToken(stored);
        applyResponse(data);
        setReady(true);
        // Cross-device persistence: on a NEW table scan the restored wallet
        // silently re-checks into THIS table so the sitting's settled bill
        // accrues points without the guest tapping anything.
        void checkIn(true, stored);
      } catch {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storageKey, applyResponse]);

  // Refresh the wallet when the caller bumps refreshToken (post-checkout).
  useEffect(() => {
    if (!token) return;
    void (async () => {
      try {
        const res = await fetch("/api/public/loyalty/profile", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          applyResponse((await res.json()) as LoyaltyProfileResponse);
        }
      } catch {
        // transient — keep the last known wallet
      }
    })();
  }, [options.refreshToken, token, applyResponse]);

  const authenticate = useCallback(
    async (
      path: "login" | "register" | "phone",
      body: Record<string, unknown>
    ): Promise<{ ok: boolean; isNew: boolean }> => {
      if (!slug) {
        toast.error(t("cloy.stillLoading"));
        return { ok: false, isNew: false };
      }
      setBusy(true);
      try {
        const res = await fetch(`/api/public/loyalty/${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cafe: slug, ...body }),
        });
        const data = (await res.json().catch(() => null)) as
          | (AuthResponse & { error?: string })
          | null;
        if (!res.ok || !data?.token) {
          toast.error(data?.error ?? t("cloy.authFailed"));
          return { ok: false, isNew: false };
        }
        try {
          window.localStorage.setItem(`cp_loyalty_${slug}`, data.token);
        } catch {
          // storage unavailable — the session lives until reload
        }
        setToken(data.token);
        applyResponse(data);
        // Auto check-in: the guest is clearly sitting at this table (the
        // fresh token is passed directly — the state closure is stale here).
        await checkIn(true, data.token);
        return { ok: true, isNew: data.isNew === true };
      } catch {
        toast.error(t("cloy.authFailed"));
        return { ok: false, isNew: false };
      } finally {
        setBusy(false);
      }
    },
    [slug, t, applyResponse, checkIn]
  );

  const signIn = useCallback(
    async (email: string, pin: string): Promise<boolean> =>
      (await authenticate("login", { email, pin })).ok,
    [authenticate]
  );

  const signUp = useCallback(
    async (name: string, email: string, pin: string): Promise<boolean> =>
      (await authenticate("register", { name, email, pin })).ok,
    [authenticate]
  );

  // Loyalty Integration — the frictionless phone flow: ONE number opens the
  // guest's wallet (auto-registered on first use, balance restored on every
  // later device / table scan) and auto-checks them into this table.
  const identifyByPhone = useCallback(
    async (phone: string, name?: string): Promise<boolean> => {
      const r = await authenticate("phone", { phone, ...(name ? { name } : {}) });
      if (r.ok) {
        toast.success(
          r.isNew ? t("cloy.phoneNewToast") : t("cloy.phoneBackToast"),
          { description: t("cloy.checkedInToastDesc") }
        );
      }
      return r.ok;
    },
    [authenticate, t]
  );

  return {
    ready,
    token,
    profile,
    rewards,
    transactions,
    affordable,
    busy,
    checkingIn,
    signIn,
    signUp,
    identifyByPhone,
    signOut,
    checkIn,
    lang,
  };
}

export type LoyaltySession = ReturnType<typeof useLoyalty>;

/* ------------------------------ tier badges ------------------------------ */

const TIER_STYLES: Record<LoyaltyMemberDTO["tier"], string> = {
  BRONZE: "bg-amber-700/10 text-amber-800 dark:text-amber-300 border-amber-700/30",
  SILVER: "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-400/40",
  GOLD: "bg-yellow-500/15 text-yellow-700 dark:text-yellow-400 border-yellow-500/40",
  PLATINUM: "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/40",
};

const TIER_ICONS: Record<LoyaltyMemberDTO["tier"], typeof Star> = {
  BRONZE: Star,
  SILVER: Star,
  GOLD: Sparkles,
  PLATINUM: Sparkles,
};

export function TierBadge({ tier }: { tier: LoyaltyMemberDTO["tier"] }) {
  const { t } = useI18n();
  const Icon = TIER_ICONS[tier];
  return (
    <Badge variant="outline" className={cn("gap-1 font-semibold", TIER_STYLES[tier])}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {t(`cloy.tier.${tier.toLowerCase()}`)}
    </Badge>
  );
}

/* ------------------------------ reward presentation ------------------------------ */

export function rewardBadgeLabel(
  reward: Pick<RewardDTO, "type" | "value" | "menuItemName">,
  t: (key: string, vars?: Record<string, string | number>) => string
): string {
  switch (reward.type) {
    case "PERCENT_DISCOUNT":
      return t("cloy.percentBadge", { value: reward.value });
    case "AMOUNT_OFF":
      return t("cloy.amountBadge", { value: reward.value });
    case "FREE_ITEM":
      return t("cloy.freeItemBadge", { item: reward.menuItemName ?? "" });
  }
}

function RewardTypeIcon({ type }: { type: RewardDTO["type"] }) {
  if (type === "PERCENT_DISCOUNT") return <Percent className="h-4 w-4" aria-hidden="true" />;
  if (type === "AMOUNT_OFF") return <Coins className="h-4 w-4" aria-hidden="true" />;
  return <Gift className="h-4 w-4" aria-hidden="true" />;
}

/**
 * Client-side PREVIEW of a reward's discount on the current cart (the server
 * re-validates + margin-clamps atomically at checkout).
 */
export function previewRewardDiscount(
  reward: RewardDTO,
  lines: { menuItemId: string; price: number; qty: number }[]
): number {
  const subtotal = lines.reduce((sum, l) => sum + l.price * l.qty, 0);
  if (subtotal < reward.minSubtotal) return 0;
  switch (reward.type) {
    case "PERCENT_DISCOUNT": {
      let d = (subtotal * reward.value) / 100;
      if (reward.maxDiscountAmount != null && reward.maxDiscountAmount > 0) {
        d = Math.min(d, reward.maxDiscountAmount);
      }
      return Math.min(d, subtotal);
    }
    case "AMOUNT_OFF":
      return Math.min(reward.value, subtotal);
    case "FREE_ITEM": {
      const target = lines.find((l) => l.menuItemId === reward.menuItemId);
      return target ? target.price : 0;
    }
  }
}

/** True when the reward can be selected for THIS cart right now. */
export function rewardSelectable(
  reward: RewardDTO,
  pointsBalance: number,
  lines: { menuItemId: string; price: number; qty: number }[]
): { ok: boolean; reason: "points" | "minSubtotal" | "item" | null } {
  if (pointsBalance < reward.pointsCost) return { ok: false, reason: "points" };
  const subtotal = lines.reduce((sum, l) => sum + l.price * l.qty, 0);
  if (subtotal < reward.minSubtotal) return { ok: false, reason: "minSubtotal" };
  if (reward.type === "FREE_ITEM" && !lines.some((l) => l.menuItemId === reward.menuItemId)) {
    return { ok: false, reason: "item" };
  }
  return { ok: true, reason: null };
}

/* ------------------------------ the wallet panel ------------------------------ */

export function LoyaltyPanel({
  loyalty,
  currency,
  checkedInMember,
  onCheckInChanged,
}: {
  loyalty: LoyaltySession;
  currency: string;
  /** Who is currently earning THIS table's points (from the live session payload). */
  checkedInMember: { id: string; name: string } | null;
  /** Called after check-in so the caller re-pulls the shared session payload. */
  onCheckInChanged?: () => void;
}) {
  const { t, lang, pick } = useI18n();
  const {
    ready,
    token,
    profile,
    rewards,
    transactions,
    affordable,
    busy,
    checkingIn,
    signIn,
    signUp,
    identifyByPhone,
    signOut,
    checkIn,
  } = loyalty;

  // Loyalty Integration — "phone" is the default, frictionless flow: ONE
  // number opens (or instantly creates) the wallet. Email + PIN remains the
  // credential-based alternative for members who prefer it.
  const [mode, setMode] = useState<"phone" | "join" | "signin">("phone");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [pin, setPin] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const formRef = useRef<HTMLFormElement>(null);

  const isMe =
    profile != null && checkedInMember != null && checkedInMember.id === profile.id;

  /* -- phone wallet (frictionless) / join / sign-in -- */

  if (ready && !token) {
    const isPhone = mode === "phone";
    return (
      <form
        ref={formRef}
        className="flex h-full flex-col gap-4 overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        onSubmit={async (e) => {
          e.preventDefault();
          let ok = false;
          if (mode === "phone") {
            // ONE number opens the wallet — created automatically on first
            // use, restored with its full balance on every later visit.
            ok = await identifyByPhone(phoneNumber.trim(), name.trim() || undefined);
            if (ok) {
              setPhoneNumber("");
              setName("");
            }
          } else if (mode === "join") {
            ok = await signUp(name.trim(), email.trim(), pin.trim());
          } else {
            ok = await signIn(email.trim(), pin.trim());
          }
          if (ok) {
            setPin("");
            setEmail("");
            onCheckInChanged?.();
          }
        }}
      >
        <div className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          {isPhone ? (
            <Phone className="h-6 w-6" aria-hidden="true" />
          ) : (
            <Gift className="h-6 w-6" aria-hidden="true" />
          )}
        </div>
        <div className="space-y-1">
          <h2 className="text-lg font-bold">
            {mode === "phone"
              ? t("cloy.phoneJoinTitle")
              : mode === "join"
                ? t("cloy.joinTitle")
                : t("cloy.signInTitle")}
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {mode === "phone" ? t("cloy.phoneJoinDesc") : t("cloy.joinDesc")}
          </p>
        </div>

        {isPhone ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="loy-pname">{t("cloy.phoneNameOptional")}</Label>
              <Input
                id="loy-pname"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={60}
                autoComplete="name"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="loy-phone">{t("cloy.phoneLabel")}</Label>
              <Input
                id="loy-phone"
                type="tel"
                dir="ltr"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                required
                inputMode="tel"
                autoComplete="tel"
                placeholder={t("cloy.phonePlaceholder")}
                className="tabular-nums"
              />
              <p className="text-xs text-muted-foreground">{t("cloy.phoneHint")}</p>
            </div>
          </>
        ) : (
          <>
            {mode === "join" ? (
              <div className="space-y-1.5">
                <Label htmlFor="loy-name">{t("cloy.memberName")}</Label>
                <Input
                  id="loy-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  minLength={2}
                  maxLength={60}
                  autoComplete="name"
                />
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="loy-email">{t("common.email")}</Label>
              <Input
                id="loy-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                inputMode="email"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="loy-pin">{t("cloy.pinLabel")}</Label>
              <Input
                id="loy-pin"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                required
                inputMode="numeric"
                pattern="\d{4,6}"
                placeholder="••••"
                className="tracking-[0.4em]"
                autoComplete="off"
              />
              <p className="text-xs text-muted-foreground">{t("cloy.pinHint")}</p>
            </div>
          </>
        )}

        <Button type="submit" className="h-11 gap-2 font-bold" disabled={busy}>
          {busy ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              {t("common.loading")}
            </>
          ) : isPhone ? (
            t("cloy.phoneCta")
          ) : mode === "join" ? (
            t("cloy.joinCta")
          ) : (
            t("cloy.signInCta")
          )}
        </Button>

        {isPhone ? (
          <button
            type="button"
            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
            onClick={() => {
              setMode("join");
              setPhoneNumber("");
            }}
          >
            {t("cloy.switchToEmail")}
          </button>
        ) : (
          <div className="space-y-1.5">
            <button
              type="button"
              className="text-sm font-medium text-primary underline-offset-4 hover:underline"
              onClick={() => {
                setMode(mode === "join" ? "signin" : "join");
                setPin("");
              }}
            >
              {mode === "join" ? t("cloy.switchToSignIn") : t("cloy.switchToJoin")}
            </button>
            <button
              type="button"
              className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-primary hover:underline"
              onClick={() => {
                setMode("phone");
                setPin("");
                setEmail("");
              }}
            >
              {t("cloy.switchToPhone")}
            </button>
          </div>
        )}

        {/* A peek at the rewards guests can earn */}
        <RewardCatalogPreview rewards={rewards} currency={currency} lang={lang} pick={pick} t={t} />
      </form>
    );
  }

  if (!profile) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    );
  }

  /* -- the wallet -- */

  const progress =
    profile.nextTier && profile.nextTierThreshold
      ? Math.min(
          100,
          Math.max(
            2,
            (profile.lifetimePoints / profile.nextTierThreshold) * 100
          )
        )
      : 100;

  return (
    <div className="custom-scrollbar flex h-full flex-col gap-0 overflow-y-auto">
      {/* Header card: identity + balance */}
      <div className="space-y-3 border-b bg-gradient-to-b from-primary/10 to-transparent p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-lg font-bold">{profile.name}</p>
            {/* Phone wallets show the guest's number — never the synthesized
                machine email placeholder. */}
            <p className="flex items-center gap-1 truncate text-xs text-muted-foreground" dir="ltr">
              {profile.phone ? (
                <Phone className="h-3 w-3 shrink-0" aria-hidden="true" />
              ) : null}
              {profile.phone ?? profile.email}
            </p>
          </div>
          <TierBadge tier={profile.tier} />
        </div>

        <div className="flex items-end gap-2">
          <span className="text-4xl font-extrabold tabular-nums tracking-tight text-primary">
            {profile.points}
          </span>
          <span className="pb-1.5 text-sm font-medium text-muted-foreground">
            {t("cloy.pointsUnit")}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("cloy.tierMultiplierHint", {
            tier: t(`cloy.tier.${profile.tier.toLowerCase()}`),
            mult: profile.tierMultiplier,
          })}
        </p>

        {profile.nextTier ? (
          <div className="space-y-1.5">
            <Progress value={progress} className="h-2" />
            <p className="text-xs font-medium text-muted-foreground">
              {t("cloy.nextTier", {
                points: profile.pointsToNextTier,
                tier: t(`cloy.tier.${profile.nextTier.toLowerCase()}`),
              })}
            </p>
          </div>
        ) : (
          <p className="flex items-center gap-1.5 text-xs font-semibold text-primary">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            {t("cloy.maxTier")}
          </p>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl border bg-card p-2.5 text-center">
            <p className="text-xl font-bold tabular-nums">{profile.visitCount}</p>
            <p className="text-[11px] text-muted-foreground">{t("cloy.visits")}</p>
          </div>
          <div className="rounded-xl border bg-card p-2.5 text-center">
            <p className="text-xl font-bold tabular-nums">{profile.lifetimePoints}</p>
            <p className="text-[11px] text-muted-foreground">{t("cloy.lifetime")}</p>
          </div>
        </div>
      </div>

      {/* Check-in state for THIS table */}
      <div className="p-4 pb-0">
        {isMe ? (
          <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-3 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
            <Check className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
            {t("cloy.checkedInHere")}
          </div>
        ) : checkedInMember ? (
          <div className="flex items-center gap-2.5 rounded-xl border bg-muted/50 px-3.5 py-3 text-sm">
            <Star className="h-4.5 w-4.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="text-muted-foreground">
              {t("cloy.otherCheckedIn", { name: checkedInMember.name })}
            </span>
          </div>
        ) : (
          <Button
            variant="outline"
            className="h-11 w-full gap-2 font-semibold"
            disabled={checkingIn}
            onClick={async () => {
              const ok = await checkIn();
              if (ok) onCheckInChanged?.();
            }}
          >
            {checkingIn ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Utensils className="h-4 w-4" aria-hidden="true" />
            )}
            {t("cloy.checkInCta")}
          </Button>
        )}
      </div>

      {/* Rewards catalog */}
      <div className="space-y-3 p-4 pb-0">
        <h3 className="flex items-center gap-2 text-sm font-bold">
          <Gift className="h-4 w-4 text-primary" aria-hidden="true" />
          {t("cloy.rewardsTitle")}
        </h3>
        {rewards.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("cloy.noRewards")}</p>
        ) : (
          <div className="space-y-2">
            {rewards.map((reward) => {
              const canAfford = affordable.includes(reward.id);
              return (
                <div
                  key={reward.id}
                  className={cn(
                    "flex items-start gap-3 rounded-xl border bg-card p-3 shadow-sm",
                    !canAfford && "opacity-70"
                  )}
                >
                  <div
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-lg",
                      canAfford
                        ? "bg-primary/10 text-primary"
                        : "bg-muted text-muted-foreground"
                    )}
                  >
                    <RewardTypeIcon type={reward.type} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <p className="truncate text-sm font-semibold">{pick(reward, "name")}</p>
                      <Badge
                        variant="outline"
                        className={cn(
                          "shrink-0 tabular-nums",
                          canAfford
                            ? "border-primary/40 bg-primary/5 text-primary"
                            : "text-muted-foreground"
                        )}
                      >
                        {t("cloy.pointsCost", { points: reward.pointsCost })}
                      </Badge>
                    </div>
                    {pick(reward, "description") ? (
                      <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted-foreground">
                        {pick(reward, "description")}
                      </p>
                    ) : null}
                    {reward.minSubtotal > 0 ? (
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {t("cloy.minSubtotal", {
                          amount: formatMoney(reward.minSubtotal, currency, lang),
                        })}
                      </p>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          {t("cloy.redeemHint")}
        </p>
      </div>

      {/* Ledger history */}
      {transactions.length > 0 ? (
        <div className="space-y-2.5 p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <h3 className="flex items-center gap-2 text-sm font-bold">
            <TrendingUp className="h-4 w-4 text-primary" aria-hidden="true" />
            {t("cloy.historyTitle")}
          </h3>
          <div className="space-y-1.5">
            {transactions.slice(0, 10).map((tx) => (
              <div
                key={tx.id}
                className="flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={cn(
                      "flex size-7 shrink-0 items-center justify-center rounded-full",
                      tx.points >= 0
                        ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                        : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                    )}
                  >
                    {tx.points >= 0 ? (
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold">
                      {tx.kind === "ACCRUAL"
                        ? t("cloy.accrualLabel")
                        : tx.kind === "REDEMPTION"
                          ? t("cloy.redemptionLabel", { name: tx.rewardName ?? "" })
                          : t("cloy.adjustmentLabel")}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {formatRelative(tx.createdAt, lang)}
                    </p>
                  </div>
                </div>
                <span
                  className={cn(
                    "shrink-0 text-sm font-bold tabular-nums",
                    tx.points >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"
                  )}
                  dir="ltr"
                >
                  {tx.points >= 0 ? "+" : ""}
                  {tx.points}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="mt-auto border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <Button
          variant="ghost"
          className="w-full gap-2 text-muted-foreground hover:text-destructive"
          onClick={() => signOut()}
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          {t("common.signOut")}
        </Button>
      </div>
    </div>
  );
}

/** Rewards teaser shown on the join / sign-in form. */
function RewardCatalogPreview({
  rewards,
  currency,
  lang,
  pick,
  t,
}: {
  rewards: RewardDTO[];
  currency: string;
  lang: Lang;
  pick: (obj: object | null | undefined, base: string) => string;
  t: (key: string, vars?: Record<string, string | number>) => string;
}) {
  if (rewards.length === 0) return null;
  return (
    <div className="mt-2 space-y-2 rounded-xl border border-dashed bg-muted/30 p-3">
      <p className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground">
        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        {t("cloy.earnPreview")}
      </p>
      <div className="space-y-1">
        {rewards.slice(0, 4).map((reward) => (
          <div key={reward.id} className="flex items-center justify-between gap-2 text-xs">
            <span className="min-w-0 truncate font-medium">{pick(reward, "name")}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {t("cloy.pointsCost", { points: reward.pointsCost })}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------ checkout phone prompt ------------------------------ */

/**
 * Loyalty Integration — the NON-INTRUSIVE phone prompt in the cart sheet.
 * Shown to unidentified guests at checkout (their first digital order):
 * a skippable card that teases the points THIS order would earn, with a
 * single phone field — submitting it opens (or instantly creates) the
 * guest's wallet and auto-checks them into this table. Ordering is NEVER
 * blocked: the guest can dismiss it (X) or simply place the order without it.
 */
export function LoyaltyPhonePrompt({
  loyalty,
  pointsPreview,
  onDone,
}: {
  loyalty: LoyaltySession;
  /** Base-tier points THIS order's subtotal would earn at settlement. */
  pointsPreview: number;
  /** Called after a successful identification (refresh session + wallet). */
  onDone: () => void;
}) {
  const { t } = useI18n();
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;

  return (
    <div className="space-y-2.5 rounded-xl border border-dashed border-primary/40 bg-primary/5 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <Gift className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-bold text-primary">
              {pointsPreview > 0
                ? t("cloy.promptTitle", { points: pointsPreview })
                : t("cloy.promptTitlePlain")}
            </p>
            <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
              {t("cloy.promptDesc")}
            </p>
          </div>
        </div>
        <button
          type="button"
          className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          onClick={() => setDismissed(true)}
          aria-label={t("cloy.promptSkip")}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          const ok = await loyalty.identifyByPhone(phone.trim());
          setBusy(false);
          if (ok) {
            setPhone("");
            onDone();
          }
        }}
      >
        <Input
          type="tel"
          dir="ltr"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          required
          inputMode="tel"
          autoComplete="tel"
          placeholder={t("cloy.phonePlaceholder")}
          aria-label={t("cloy.phoneLabel")}
          className="h-9 bg-background tabular-nums"
          disabled={busy}
        />
        <Button
          type="submit"
          size="sm"
          className="h-9 shrink-0 gap-1.5 font-bold"
          disabled={busy}
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {t("cloy.promptCta")}
        </Button>
      </form>
    </div>
  );
}

/* ------------------------------ checkout reward picker ------------------------------ */

/**
 * The in-cart redemption control: a select of the member's redeemable
 * rewards (affordability + FREE_ITEM presence validated client-side; the
 * server re-validates and margin-clamps atomically at checkout).
 */
export function RewardPicker({
  loyalty,
  cartLines,
  currency,
  selectedRewardId,
  onSelect,
}: {
  loyalty: LoyaltySession;
  cartLines: { menuItemId: string; price: number; qty: number }[];
  currency: string;
  selectedRewardId: string | null;
  onSelect: (rewardId: string | null) => void;
}) {
  const { t, lang, pick } = useI18n();
  const { profile, rewards } = loyalty;

  const options = useMemo(() => {
    return rewards.map((reward) => ({
      reward,
      ...rewardSelectable(reward, profile?.points ?? 0, cartLines),
    }));
  }, [rewards, profile?.points, cartLines]);

  if (!profile) return null;
  const selected = options.find((o) => o.reward.id === selectedRewardId);

  return (
    <div className="space-y-2 rounded-xl border border-primary/25 bg-primary/5 p-3">
      <div className="flex items-center justify-between gap-2">
        <Label className="flex items-center gap-1.5 text-xs font-semibold text-primary">
          <Gift className="h-3.5 w-3.5" aria-hidden="true" />
          {t("cloy.rewardPicker")}
        </Label>
        <span className="text-[11px] font-semibold tabular-nums text-primary">
          {t("cloy.yourBalance", { points: profile.points })}
        </span>
      </div>
      <Select
        value={selectedRewardId ?? "none"}
        onValueChange={(v) => onSelect(v === "none" ? null : v)}
      >
        <SelectTrigger className="h-9 bg-background text-sm" aria-label={t("cloy.rewardPicker")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">{t("cloy.noReward")}</SelectItem>
          {options.map(({ reward, ok, reason }) => (
            <SelectItem
              key={reward.id}
              value={reward.id}
              disabled={!ok}
              className="text-sm"
            >
              <span className="flex w-full items-center justify-between gap-3">
                <span className="min-w-0 truncate">
                  {pick(reward, "name")}
                  {reason === "item" ? (
                    <span className="text-[11px] text-muted-foreground">
                      {" "}
                      · {t("cloy.freeItemNeeds", { item: reward.menuItemName ?? "" })}
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                  {reason === "points"
                    ? t("cloy.needMorePoints", {
                        points: reward.pointsCost - (profile?.points ?? 0),
                      })
                    : t("cloy.pointsCost", { points: reward.pointsCost })}
                </span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {selected?.ok ? (
        <p className="text-[11px] leading-snug text-muted-foreground">
          {t("cloy.discountPreviewNote")}
        </p>
      ) : null}
    </div>
  );
}
