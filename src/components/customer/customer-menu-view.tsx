"use client";

// Customer digital menu — the ONLY face a guest sees after scanning a table QR
// (deterministic `/?cafe=<slug>&table=<N>` or legacy hash route `menu/<qrToken>`).
// Completely isolated from the staff app: zero administrative controls.
// Guests may still switch language and theme (readability), which is allowed.
//
// SESSION-BOUND CART: the shopping cart is NOT localStorage — it lives in the
// database, bound to THIS table's order session (/api/public/session). Every
// device scanning the same table QR reads and mutates the SAME cart rows, a
// reload resumes it, and the guest's orders are tracked live from the session
// (all orders of this sitting, not just the last one).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChefHat,
  Coffee,
  Gift,
  Loader2,
  MapPin,
  Minus,
  Phone,
  Plus,
  QrCode,
  ReceiptText,
  SearchX,
  ShoppingBag,
  Trash2,
  UtensilsCrossed,
  WifiOff,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { LanguageSwitcher } from "@/components/shared/language-switcher";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import {
  LoyaltyPanel,
  LoyaltyPhonePrompt,
  RewardPicker,
  previewRewardDiscount,
  rewardSelectable,
  useLoyalty,
} from "@/components/customer/loyalty-panel";
import { useI18n } from "@/lib/i18n";
import { formatMoney, formatNumber, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type {
  OrderDTO,
  OrderStatus,
  PublicCartLine,
  PublicMenuResponse,
  PublicMenuItem,
  PublicSessionResponse,
} from "@/lib/types";

/* ------------------------------ constants ------------------------------ */

/** The public order API accepts 1–20 units per line. */
const MAX_QTY = 20;
/** Customer tracker steps in kitchen progression order. */
const TRACKER_STEPS: OrderStatus[] = ["PENDING", "PREPARING", "READY", "COMPLETED"];
const ACTIVE_STATUSES: OrderStatus[] = ["PENDING", "PREPARING", "READY"];
/** Session refresh cadence (shared cart + order statuses). */
const POLL_MS = 8000;

type ErrorKind = "notfound" | "suspended" | "network";

const round2 = (value: number): number => Math.round(value * 100) / 100;

/* ------------------------------ component ------------------------------ */

export interface CustomerMenuViewProps {
  /** Deterministic QR target: tenant slug (`?cafe=<slug>`). */
  cafe?: string;
  /** Deterministic QR target: table number (`&table=<N>`). */
  table?: number;
  /** Legacy table QR token (pre-deterministic printed codes). */
  token?: string;
}

export function CustomerMenuView({ cafe, table, token }: CustomerMenuViewProps) {
  const { t, lang, pick, isRTL } = useI18n();

  // The deterministic (cafe, table) pair from the new QR codes takes
  // precedence; the legacy token is the fallback. Both resolve to ONE table
  // row server-side — the row the session, cart and orders are bound to.
  const hasPair = Boolean(cafe && typeof table === "number");
  const menuEndpoint = hasPair
    ? `/api/public/menu?cafe=${encodeURIComponent(cafe!)}&table=${table}`
    : `/api/public/menu/${encodeURIComponent(token ?? "")}`;
  const sessionEndpoint = hasPair
    ? `/api/public/session?cafe=${encodeURIComponent(cafe!)}&table=${table}`
    : `/api/public/session?token=${encodeURIComponent(token ?? "")}`;
  const tableRef = useMemo(
    () => (hasPair ? { cafe: cafe!, table: table! } : { qrToken: token ?? "" }),
    [hasPair, cafe, table, token]
  );

  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [errorKind, setErrorKind] = useState<ErrorKind>("network");
  const [menu, setMenu] = useState<PublicMenuResponse | null>(null);

  /* -- the table's DB-persisted order session (shared cart + orders) -- */
  const [sessionData, setSessionData] = useState<PublicSessionResponse | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [mutating, setMutating] = useState(false);
  /** Order number of the checkout confirmation (dismissed by "order more"). */
  const [justPlaced, setJustPlaced] = useState<OrderDTO | null>(null);
  /** Bill request state — "sent" holds a local cooldown (server dedupes 5 min). */
  const [billRequest, setBillRequest] = useState<"idle" | "sending" | "sent">("idle");
  /** "menu" (browsing) | "orders" (order status list). */
  const [view, setView] = useState<"menu" | "orders">("menu");
  /** True while a notes input is focused — pauses polling so typing is never clobbered. */
  const notesEditing = useRef(false);

  const [activeCat, setActiveCat] = useState<string | null>(null);
  const chipRefs = useRef(new Map<string, HTMLButtonElement>());

  /* -- loyalty wallet (Phase 8): member session + checkout redemption -- */
  const [loyaltyOpen, setLoyaltyOpen] = useState(false);
  const [selectedRewardId, setSelectedRewardId] = useState<string | null>(null);
  const [loyaltyRefreshTick, setLoyaltyRefreshTick] = useState(0);
  const loyalty = useLoyalty({
    slug: menu?.tenant.slug,
    tableRef,
    refreshToken: loyaltyRefreshTick,
  });

  /* -- load the public menu -- */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(menuEndpoint);
        if (cancelled) return;
        if (res.status === 404) {
          setErrorKind("notfound");
          setPhase("error");
          return;
        }
        if (res.status === 410) {
          setErrorKind("suspended");
          setPhase("error");
          return;
        }
        if (!res.ok) {
          setErrorKind("network");
          setPhase("error");
          return;
        }
        const data = (await res.json()) as PublicMenuResponse;
        if (cancelled) return;
        setMenu(data);
        setPhase("ready");
        setActiveCat(data.categories[0]?.id ?? null);
      } catch {
        if (!cancelled) {
          setErrorKind("network");
          setPhase("error");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [menuEndpoint]);

  /* -- session (shared cart + this sitting's orders) -- */

  const refreshSession = useCallback(async (): Promise<PublicSessionResponse | null> => {
    try {
      const res = await fetch(sessionEndpoint);
      if (!res.ok) return null; // keep the last known state on transient errors
      const data = (await res.json()) as PublicSessionResponse;
      setSessionData(data);
      return data;
    } catch {
      return null;
    }
  }, [sessionEndpoint]);

  // Initial load + polling: keeps the shared cart and every order status live
  // across ALL devices at this table (the DB is the source of truth).
  useEffect(() => {
    if (phase !== "ready") return;
    void refreshSession();
    const id = window.setInterval(() => {
      if (document.hidden || notesEditing.current) return;
      void refreshSession();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [phase, refreshSession]);

  /* -- derived menu lookups -- */
  const itemsById = useMemo(() => {
    const map = new Map<string, PublicMenuItem>();
    if (menu) {
      for (const category of menu.categories) {
        for (const item of category.items) map.set(item.id, item);
      }
    }
    return map;
  }, [menu]);

  const currency = menu?.tenant.currency ?? "USD";
  const taxRate = menu?.tenant.taxRate ?? 0;

  const cart = sessionData?.cart ?? [];
  const sessionOrders = sessionData?.orders ?? [];
  const count = cart.reduce((sum, line) => sum + line.qty, 0);
  const subtotal = round2(cart.reduce((sum, line) => sum + line.price * line.qty, 0));
  const hasActiveOrders = sessionOrders.some((o) => ACTIVE_STATUSES.includes(o.status));

  /* -- loyalty (Phase 8): the checked-in member + checkout redemption preview -- */

  const loyaltyMember = sessionData?.session?.loyaltyMember ?? null;
  const cartLinesForReward = cart.map((l) => ({ menuItemId: l.menuItemId, price: l.price, qty: l.qty }));
  const selectedReward = selectedRewardId
    ? (loyalty.rewards.find((r) => r.id === selectedRewardId) ?? null)
    : null;
  const rewardDiscount = selectedReward
    ? round2(previewRewardDiscount(selectedReward, cartLinesForReward))
    : 0;
  const rewardSubtotal = round2(Math.max(0, subtotal - rewardDiscount));
  const taxAmount = round2((rewardSubtotal * taxRate) / 100);
  const total = round2(rewardSubtotal + taxAmount);

  // Drop a selected reward the moment the cart no longer supports it.
  useEffect(() => {
    if (!selectedRewardId || !loyalty.profile) return;
    const reward = loyalty.rewards.find((r) => r.id === selectedRewardId);
    if (!reward) {
      setSelectedRewardId(null);
      return;
    }
    if (!rewardSelectable(reward, loyalty.profile.points, cartLinesForReward).ok) {
      setSelectedRewardId(null);
    }
  }, [selectedRewardId, cart, loyalty.profile?.points, loyalty.rewards]);

  /* -- cart mutations (optimistic UI, DB reconciled) -- */

  function capForLine(line: PublicCartLine): number {
    return line.stockLeft !== null ? Math.min(line.stockLeft, MAX_QTY) : MAX_QTY;
  }

  function capForItem(item: PublicMenuItem): number {
    return item.stockLeft !== null ? Math.min(item.stockLeft, MAX_QTY) : MAX_QTY;
  }

  /** Sends a cart mutation to the session endpoint and reconciles from the DB. */
  async function sendCartMutation(
    method: "POST" | "PATCH" | "DELETE",
    payload: Record<string, unknown>
  ): Promise<boolean> {
    setMutating(true);
    try {
      const res = await fetch("/api/public/session", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...tableRef, ...payload }),
      });
      if (res.ok) {
        const data = (await res.json()) as PublicSessionResponse;
        setSessionData(data);
        return true;
      }
      if (res.status === 409) {
        const data = (await res.json().catch(() => null)) as { soldOut?: string[] } | null;
        toast.warning(t("customer.soldOutToastTitle"), {
          description: data?.soldOut?.join(" · "),
        });
      } else {
        toast.error(t("customer.cartUpdateFailed"));
      }
      await refreshSession();
      return false;
    } catch {
      toast.error(t("customer.cartUpdateFailed"));
      return false;
    } finally {
      setMutating(false);
    }
  }

  function addToCart(item: PublicMenuItem) {
    const existing = cart.find((line) => line.menuItemId === item.id);
    const atCap = existing ? existing.qty >= capForItem(item) : false;
    if (atCap) return;
    // Optimistic: the line appears instantly, the server payload reconciles.
    setSessionData((prev) =>
      prev
        ? {
            ...prev,
            cart: existing
              ? prev.cart.map((line) =>
                  line.menuItemId === item.id
                    ? { ...line, qty: Math.min(line.qty + 1, capForItem(item)) }
                    : line
                )
              : [
                  ...prev.cart,
                  {
                    id: `pending-${item.id}`,
                    menuItemId: item.id,
                    name: item.name,
                    nameAr: item.nameAr,
                    nameFr: item.nameFr,
                    imageUrl: item.imageUrl,
                    price: item.price,
                    qty: 1,
                    notes: null,
                    stockLeft: item.stockLeft,
                    available: item.available,
                  } satisfies PublicCartLine,
                ],
          }
        : prev
    );
    toast.success(t("customer.addedToast", { name: pick(item, "name") }));
    void sendCartMutation("POST", { menuItemId: item.id, qty: 1 });
  }

  function changeQty(line: PublicCartLine, delta: number) {
    const nextQty = line.qty + delta;
    if (nextQty < 1) {
      removeLine(line);
      return;
    }
    if (line.qty >= capForLine(line) && delta > 0) return;
    setSessionData((prev) =>
      prev
        ? {
            ...prev,
            cart: prev.cart.map((l) =>
              l.id === line.id ? { ...l, qty: Math.min(nextQty, capForLine(l)) } : l
            ),
          }
        : prev
    );
    void sendCartMutation("PATCH", { lineId: line.id, qty: nextQty });
  }

  function removeLine(line: PublicCartLine) {
    setSessionData((prev) =>
      prev ? { ...prev, cart: prev.cart.filter((l) => l.id !== line.id) } : prev
    );
    void sendCartMutation("DELETE", { lineId: line.id });
  }

  function changeNotes(line: PublicCartLine, notes: string) {
    // Local typing only — persisted on blur (see commitNotes).
    setSessionData((prev) =>
      prev
        ? { ...prev, cart: prev.cart.map((l) => (l.id === line.id ? { ...l, notes } : l)) }
        : prev
    );
  }

  function commitNotes(line: PublicCartLine) {
    notesEditing.current = false;
    void sendCartMutation("PATCH", {
      lineId: line.id,
      qty: line.qty,
      notes: line.notes ?? "",
    });
  }

  /* -- place order: the DB cart becomes the order (checkout) -- */

  async function placeOrder() {
    if (placing || cart.length === 0) return;
    setPlacing(true);
    try {
      const res = await fetch("/api/public/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...tableRef,
          checkout: true,
          // Phase 8 — loyalty redemption at checkout (member token + reward).
          ...(loyalty.token && selectedRewardId
            ? { loyaltyToken: loyalty.token, rewardId: selectedRewardId }
            : {}),
        }),
      });
      if (res.status === 409) {
        const data = (await res.json().catch(() => null)) as { soldOut?: string[] } | null;
        if (data?.soldOut?.length) {
          toast.warning(t("customer.soldOutToastTitle"), { description: data.soldOut.join(" · ") });
        } else {
          // Concurrent checkout from another device at this table claimed the
          // cart first — refresh and let the guest review.
          toast.info(t("customer.cartChanged"));
        }
        await refreshSession();
        return;
      }
      if (res.status === 429) {
        toast.error(t("customer.rateLimited"));
        return;
      }
      if (res.status === 400) {
        // Phase 8 — redemption rejections (balance / guardrail / missing item).
        const data = (await res.json().catch(() => null)) as
          | { error?: string; code?: string }
          | null;
        toast.error(data?.error ?? t("customer.orderFailed"));
        setSelectedRewardId(null);
        setLoyaltyRefreshTick((n) => n + 1);
        await refreshSession();
        return;
      }
      if (!res.ok) {
        toast.error(t("customer.orderFailed"));
        await refreshSession();
        return;
      }
      const data = (await res.json()) as {
        order: OrderDTO;
        loyalty?: { rewardName: string; pointsSpent: number; discount: number };
      };
      setJustPlaced(data.order);
      setCartOpen(false);
      setView("orders");
      window.scrollTo({ top: 0, behavior: "smooth" });
      // Phase 8 — confirm the redemption + refresh the wallet balance.
      if (data.loyalty) {
        toast.success(
          t("cloy.redeemedToast", {
            points: data.loyalty.pointsSpent,
            name: data.loyalty.rewardName,
          })
        );
        setSelectedRewardId(null);
        setLoyaltyRefreshTick((n) => n + 1);
      }
      await refreshSession();
    } catch {
      toast.error(t("customer.orderFailed"));
    } finally {
      setPlacing(false);
    }
  }

  /* -- request the bill: waiters/managers get an instant BILL_REQUESTED alert -- */

  async function requestBill() {
    if (billRequest !== "idle") return;
    setBillRequest("sending");
    try {
      const res = await fetch("/api/public/bill-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(tableRef),
      });
      if (!res.ok) {
        toast.error(t("customer.billRequestFailed"));
        setBillRequest("idle");
        return;
      }
      setBillRequest("sent");
      toast.success(t("customer.billRequestedTitle"), {
        description: t("customer.billRequestedDesc"),
      });
      // Local cooldown — a guest cannot hammer the button; the server
      // additionally dedupes the staff alert per table for 5 minutes.
      window.setTimeout(() => setBillRequest("idle"), 120_000);
    } catch {
      toast.error(t("customer.billRequestFailed"));
      setBillRequest("idle");
    }
  }

  /* -- category chips: auto-scroll the active chip into view -- */
  useEffect(() => {
    if (!activeCat) return;
    chipRefs.current.get(activeCat)?.scrollIntoView({
      inline: "center",
      block: "nearest",
      behavior: "smooth",
    });
  }, [activeCat]);

  /* -- scroll-spy: highlight the section currently in view -- */
  useEffect(() => {
    if (phase !== "ready" || !menu || view !== "menu") return;
    const sections = menu.categories
      .map((category) => document.getElementById(`cat-${category.id}`))
      .filter((el): el is HTMLElement => el !== null);
    if (sections.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActiveCat(entry.target.id.replace(/^cat-/, ""));
        }
      },
      { rootMargin: "-15% 0px -65% 0px", threshold: 0 }
    );
    for (const section of sections) observer.observe(section);
    return () => observer.disconnect();
  }, [phase, menu, view]);

  function scrollToCategory(categoryId: string) {
    setActiveCat(categoryId);
    document
      .getElementById(`cat-${categoryId}`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /* ------------------------------ render ------------------------------ */

  if (phase === "loading") {
    return (
      <div className="min-h-screen bg-background">
        <div className="mx-auto max-w-5xl space-y-6 px-4 py-6">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Skeleton className="size-12 rounded-2xl" />
              <div className="space-y-2">
                <Skeleton className="h-6 w-44" />
                <Skeleton className="h-5 w-24" />
              </div>
            </div>
            <div className="flex gap-2">
              <Skeleton className="size-9 rounded-md" />
              <Skeleton className="size-9 rounded-md" />
            </div>
          </div>
          <div className="flex gap-2 overflow-hidden">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-9 w-24 shrink-0 rounded-full" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <Card key={i} className="overflow-hidden rounded-xl">
                <Skeleton className="aspect-video w-full rounded-none" />
                <CardContent className="space-y-3 p-4">
                  <Skeleton className="h-5 w-2/3" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-1/2" />
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
        <span className="sr-only">{t("customer.loadingMenu")}</span>
      </div>
    );
  }

  if (phase === "error" || !menu) {
    const notFound = errorKind === "notfound";
    const suspended = errorKind === "suspended";
    const Icon = notFound ? SearchX : suspended ? Coffee : WifiOff;
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 text-center">
        <div className="flex size-16 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
          <Icon className="h-8 w-8" aria-hidden="true" />
        </div>
        <h1 className="mt-5 text-xl font-bold sm:text-2xl">
          {notFound
            ? t("customer.tableNotFound")
            : suspended
              ? t("customer.cafeUnavailable")
              : t("customer.loadError")}
        </h1>
        {(notFound || suspended) && (
          <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
            {notFound ? t("customer.tableNotFoundDesc") : t("customer.cafeUnavailableDesc")}
          </p>
        )}
        {notFound ? (
          <QrCode className="mt-6 h-10 w-10 text-muted-foreground/40" aria-hidden="true" />
        ) : null}
      </div>
    );
  }

  const { tenant, table: tableInfo } = menu;

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* ── Café header (guests may switch language + theme — allowed) ─────── */}
      <header className="border-b bg-gradient-to-b from-primary/10 via-primary/5 to-transparent">
        <div className="mx-auto w-full max-w-5xl px-4 pb-5 pt-5 sm:pt-7">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-md">
                <Coffee className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-2xl font-extrabold tracking-tight sm:text-3xl">
                  {tenant.name}
                </h1>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Badge className="gap-1.5 bg-primary/15 text-primary hover:bg-primary/15">
                    {t("common.tableN", { number: tableInfo.number })}
                  </Badge>
                  {tableInfo.label ? (
                    <span className="text-xs text-muted-foreground">{tableInfo.label}</span>
                  ) : null}
                  <span className="text-xs text-muted-foreground">
                    {t("customer.seatsUnit", { number: tableInfo.seats })}
                  </span>
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {/* Phase 8 — loyalty wallet (join / sign in / balance) */}
              <Button
                variant="outline"
                size="icon"
                onClick={() => setLoyaltyOpen(true)}
                aria-label={t("cloy.openAria")}
                className="relative"
              >
                <Gift className="h-4.5 w-4.5" aria-hidden="true" />
                {loyalty.profile ? (
                  <span className="absolute -right-1 -top-1 rounded-full bg-primary px-1.5 py-px text-[10px] font-bold tabular-nums text-primary-foreground">
                    {loyalty.profile.points}
                  </span>
                ) : null}
              </Button>
              <LanguageSwitcher buttonVariant="outline" />
              <ThemeToggle variant="outline" />
            </div>
          </div>
          {tenant.address || tenant.phone ? (
            <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {tenant.address ? (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {tenant.address}
                </span>
              ) : null}
              {tenant.phone ? (
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span dir="ltr">{tenant.phone}</span>
                </span>
              ) : null}
            </p>
          ) : null}
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4">
        {view === "orders" ? (
          /* ── Order status: every order of this table's sitting ─────────── */
          <section
            aria-live="polite"
            className="mx-auto max-w-lg animate-in fade-in-95 slide-in-from-bottom-4 space-y-5 py-8 duration-500"
          >
            {justPlaced ? (
              <div className="space-y-2 text-center">
                <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                  <Check className="h-8 w-8" strokeWidth={2.5} aria-hidden="true" />
                </div>
                <h2 className="text-xl font-bold sm:text-2xl">
                  {t("customer.orderPlacedTitle")}
                </h2>
                <p className="text-3xl font-extrabold tracking-tight text-primary tabular-nums sm:text-4xl">
                  {t("customer.orderN", { number: justPlaced.orderNumber })}
                </p>
                <p className="mx-auto max-w-sm text-sm leading-relaxed text-muted-foreground">
                  {t("customer.orderPlacedDesc")}
                </p>
              </div>
            ) : (
              <div className="flex items-center gap-2.5 pt-1">
                <ChefHat className="h-6 w-6 text-primary" aria-hidden="true" />
                <h2 className="text-xl font-bold tracking-tight sm:text-2xl">
                  {t("customer.ordersThisVisit")}
                </h2>
              </div>
            )}

            <div className="custom-scrollbar max-h-[62vh] space-y-3 overflow-y-auto pe-1">
              {sessionOrders.map((order) => (
                <OrderStatusCard key={order.id} order={order} currency={currency} />
              ))}
            </div>

            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
              <Button
                variant="outline"
                size="lg"
                className="h-12 w-full gap-2 rounded-full px-6 text-base font-semibold"
                onClick={() => {
                  setJustPlaced(null);
                  setView("menu");
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t("customer.startNewOrder")}
              </Button>
              {/* Request the bill — the staff get a realtime BILL_REQUESTED alert. */}
              <Button
                size="lg"
                disabled={billRequest !== "idle" || sessionOrders.length === 0}
                className="h-12 w-full gap-2 rounded-full px-6 text-base font-semibold"
                onClick={() => void requestBill()}
              >
                {billRequest === "sent" ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ReceiptText className="h-4 w-4" aria-hidden="true" />
                )}
                {billRequest === "sent"
                  ? t("customer.billRequested")
                  : billRequest === "sending"
                    ? t("common.loading")
                    : t("customer.requestBill")}
              </Button>
            </div>
          </section>
        ) : (
          /* ── Menu browser ───────────────────────────────────────────────── */
          <>
            {/* Compact banner: orders already placed at this table */}
            {sessionOrders.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setJustPlaced(null);
                  setView("orders");
                }}
                className="mt-4 flex w-full items-center justify-between gap-3 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 text-start shadow-sm transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex min-w-0 items-center gap-2.5 text-sm font-semibold">
                  <ReceiptText className="h-4.5 w-4.5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="truncate">
                    {t("customer.ordersThisVisit")} ·{" "}
                    <span className="tabular-nums">{sessionOrders.length}</span>
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-orange-700 dark:text-orange-400">
                  {hasActiveOrders ? (
                    <span className="h-2 w-2 animate-pulse rounded-full bg-orange-600 dark:bg-orange-400" aria-hidden="true" />
                  ) : null}
                  {t("customer.viewStatus")}
                </span>
              </button>
            ) : null}

            <nav
              aria-label={t("customer.ourMenu")}
              className="sticky top-0 z-30 -mx-4 mt-4 border-b bg-background/90 px-4 py-2.5 backdrop-blur"
            >
              <div className="custom-scrollbar flex gap-2 overflow-x-auto pb-1">
                {menu.categories.map((category) => {
                  const active = category.id === activeCat;
                  return (
                    <button
                      key={category.id}
                      ref={(el) => {
                        if (el) chipRefs.current.set(category.id, el);
                        else chipRefs.current.delete(category.id);
                      }}
                      type="button"
                      onClick={() => scrollToCategory(category.id)}
                      aria-pressed={active}
                      className={cn(
                        "shrink-0 rounded-full border px-4 py-2 text-sm font-semibold transition-all",
                        active
                          ? "border-primary bg-primary text-primary-foreground shadow-sm"
                          : "border-border bg-muted/50 text-foreground hover:border-primary/40 hover:bg-muted"
                      )}
                    >
                      {pick(category, "name")}
                    </button>
                  );
                })}
              </div>
            </nav>

            <div className="space-y-10 pb-32 pt-6">
              {menu.categories.map((category) => (
                <section
                  key={category.id}
                  id={`cat-${category.id}`}
                  aria-labelledby={`cat-h-${category.id}`}
                  className="scroll-mt-20"
                >
                  <h2
                    id={`cat-h-${category.id}`}
                    className="mb-4 text-xl font-extrabold tracking-tight sm:text-2xl"
                  >
                    {pick(category, "name")}
                  </h2>
                  {category.items.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("customer.unavailable")}</p>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {category.items.map((item) => {
                        const line = cart.find((l) => l.menuItemId === item.id);
                        return (
                          <MenuCard
                            key={item.id}
                            item={item}
                            qty={line?.qty ?? 0}
                            currency={currency}
                            disabled={mutating}
                            onAdd={() => addToCart(item)}
                            onInc={() => line && changeQty(line, 1)}
                            onDec={() => line && changeQty(line, -1)}
                          />
                        );
                      })}
                    </div>
                  )}
                </section>
              ))}
            </div>
          </>
        )}
      </main>

      {/* ── Minimal footer ─────────────────────────────────────────────────── */}
      <footer className="mt-auto border-t bg-muted/30">
        <p className="mx-auto w-full max-w-5xl px-4 py-4 text-center text-xs text-muted-foreground">
          {t("common.poweredBy")}
        </p>
      </footer>

      {/* ── Floating cart button ──────────────────────────────────────────── */}
      {count > 0 ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Button
            size="lg"
            className="pointer-events-auto h-14 min-w-64 animate-in slide-in-from-bottom-8 gap-3 rounded-full px-6 text-base font-bold shadow-xl shadow-primary/25 duration-300"
            onClick={() => setCartOpen(true)}
            aria-label={t("customer.cartAria", { count })}
          >
            <ShoppingBag className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="truncate">{t("customer.cart")}</span>
            <Badge className="min-w-6 rounded-full bg-primary-foreground px-1.5 font-bold text-primary tabular-nums hover:bg-primary-foreground">
              {count}
            </Badge>
            <Separator className="h-6 bg-primary-foreground/25" orientation="vertical" />
            <span className="tabular-nums">{formatMoney(total, currency, lang)}</span>
          </Button>
        </div>
      ) : null}

      {/* ── Cart sheet (the table's SHARED cart — DB-backed) ───────────────── */}
      <Sheet open={cartOpen} onOpenChange={setCartOpen}>
        <SheetContent
          side={isRTL ? "left" : "right"}
          className="flex w-full flex-col gap-0 p-0 sm:max-w-md"
        >
          <SheetHeader className="border-b bg-card/60 px-5 py-4">
            <SheetTitle className="flex items-center gap-2 text-lg">
              <ShoppingBag className="h-5 w-5 text-primary" aria-hidden="true" />
              {t("customer.cart")}
            </SheetTitle>
            <SheetDescription>
              {t("common.tableN", { number: tableInfo.number })} · {tenant.name}
            </SheetDescription>
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="inline-block size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
              {t("customer.sharedCartNote")}
            </p>
          </SheetHeader>

          {cart.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
              <ShoppingBag className="h-10 w-10 text-muted-foreground/40" aria-hidden="true" />
              <p className="font-semibold">{t("customer.cartEmpty")}</p>
              <p className="max-w-xs text-sm text-muted-foreground">
                {t("customer.cartEmptyDesc")}
              </p>
              <Button
                variant="outline"
                className="mt-2 rounded-full"
                onClick={() => setCartOpen(false)}
              >
                {t("customer.browseMenu")}
              </Button>
            </div>
          ) : (
            <>
              <div className="custom-scrollbar flex-1 space-y-3 overflow-y-auto p-4">
                {cart.map((line) => {
                  const lineTotal = round2(line.price * line.qty);
                  const cap = capForLine(line);
                  const pending = line.id.startsWith("pending-");
                  return (
                    <div
                      key={line.id}
                      className="space-y-3 rounded-xl border bg-card p-3.5 shadow-sm"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className={cn("truncate font-semibold", !line.available && "text-muted-foreground line-through")}>
                            {pick(line, "name")}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {formatMoney(line.price, currency, lang)} · {t("customer.unitPrice")}
                          </p>
                          {!line.available ? (
                            <p className="mt-1 inline-block rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                              {t("customer.unavailable")}
                            </p>
                          ) : null}
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-10 w-10 shrink-0 text-muted-foreground hover:text-destructive"
                          disabled={mutating && !pending}
                          onClick={() => removeLine(line)}
                          aria-label={t("customer.removeItem", { name: pick(line, "name") })}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>

                      <Input
                        value={line.notes ?? ""}
                        onChange={(e) => changeNotes(line, e.target.value)}
                        onFocus={() => {
                          notesEditing.current = true;
                        }}
                        onBlur={() => commitNotes(line)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                        }}
                        placeholder={t("customer.notesPlaceholder")}
                        aria-label={t("customer.notesPlaceholder")}
                        className="h-9 bg-background text-sm"
                        maxLength={200}
                      />

                      <div className="flex items-center justify-between gap-2">
                        <QtyStepper
                          qty={line.qty}
                          disabledDec={mutating && !pending}
                          disabledInc={line.qty >= cap || (mutating && !pending)}
                          onDec={() => changeQty(line, -1)}
                          onInc={() => changeQty(line, 1)}
                        />
                        <span className="font-bold tabular-nums">
                          {formatMoney(lineTotal, currency, lang)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-4 border-t bg-card/60 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
                {/* Phase 8 — who is earning this table's points */}
                {loyaltyMember ? (
                  <div
                    className={cn(
                      "flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold",
                      loyaltyMember.id === loyalty.profile?.id
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                        : "bg-muted/50 text-muted-foreground"
                    )}
                  >
                    <Gift className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {loyaltyMember.id === loyalty.profile?.id
                      ? t("cloy.earningHere")
                      : t("cloy.otherEarning", { name: loyaltyMember.name })}
                  </div>
                ) : loyalty.profile ? (
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await loyalty.checkIn();
                      if (ok) await refreshSession();
                    }}
                    className="flex w-full items-center gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/10"
                  >
                    <Gift className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {loyalty.checkingIn ? t("common.loading") : t("cloy.checkInCta")}
                  </button>
                ) : (
                  /* Loyalty Integration — the non-intrusive phone prompt: enter
                   * the number and the wallet opens (auto-registered on first
                   * order). Skippable — ordering is never blocked. */
                  <LoyaltyPhonePrompt
                    loyalty={loyalty}
                    pointsPreview={Math.floor(
                      subtotal * (tenant.loyaltyPointsPerUnit ?? 0)
                    )}
                    onDone={() => {
                      setLoyaltyRefreshTick((n) => n + 1);
                      void refreshSession();
                    }}
                  />
                )}

                {/* Phase 8 — checkout-time reward redemption */}
                {loyalty.profile ? (
                  <RewardPicker
                    loyalty={loyalty}
                    cartLines={cartLinesForReward}
                    currency={currency}
                    selectedRewardId={selectedRewardId}
                    onSelect={setSelectedRewardId}
                  />
                ) : null}

                <div className="space-y-1.5 text-sm">
                  <div className="flex items-center justify-between text-muted-foreground">
                    <span>{t("customer.subtotal")}</span>
                    <span className="tabular-nums">
                      {formatMoney(subtotal, currency, lang)}
                    </span>
                  </div>
                  {rewardDiscount > 0 && selectedReward ? (
                    <div className="flex items-center justify-between font-semibold text-emerald-600 dark:text-emerald-400">
                      <span className="truncate">
                        {t("cloy.rewardLine", { name: pick(selectedReward, "name") })}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        −{formatMoney(rewardDiscount, currency, lang)}
                      </span>
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between text-muted-foreground">
                    <span>{t("customer.tax", { rate: taxRate })}</span>
                    <span className="tabular-nums">
                      {formatMoney(taxAmount, currency, lang)}
                    </span>
                  </div>
                  <Separator />
                  <div className="flex items-center justify-between text-base font-bold">
                    <span>{t("customer.total")}</span>
                    <span className="tabular-nums">{formatMoney(total, currency, lang)}</span>
                  </div>
                </div>

                <Button
                  size="lg"
                  className="h-12 w-full gap-2 text-base font-bold"
                  disabled={placing}
                  onClick={() => void placeOrder()}
                >
                  {placing ? (
                    <>
                      <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                      {t("customer.placing")}
                    </>
                  ) : (
                    <>
                      <Check className="h-5 w-5" aria-hidden="true" />
                      {t("customer.placeOrder")}
                    </>
                  )}
                </Button>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* ── Loyalty wallet sheet (Phase 8) ─────────────────────────────── */}
      <Sheet open={loyaltyOpen} onOpenChange={setLoyaltyOpen}>
        <SheetContent
          side={isRTL ? "left" : "right"}
          className="flex w-full flex-col gap-0 p-0 sm:max-w-md"
        >
          <SheetHeader className="border-b bg-card/60 px-5 py-4">
            <SheetTitle className="flex items-center gap-2 text-lg">
              <Gift className="h-5 w-5 text-primary" aria-hidden="true" />
              {t("cloy.title")}
            </SheetTitle>
            <SheetDescription>{t("cloy.subtitle")}</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1">
            <LoyaltyPanel
              loyalty={loyalty}
              currency={currency}
              checkedInMember={loyaltyMember}
              onCheckInChanged={() => void refreshSession()}
            />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

/* ------------------------------ subcomponents ------------------------------ */

/** Compact status card for ONE order of the table's sitting. */
function OrderStatusCard({ order, currency }: { order: OrderDTO; currency: string }) {
  const { t, lang, pick } = useI18n();

  const cancelled = order.status === "CANCELLED";
  const stepIndex = cancelled ? -1 : TRACKER_STEPS.indexOf(order.status);
  const itemsSummary = order.items
    .map((item) => `${item.qty}× ${pick(item, "name")}`)
    .join(" · ");

  return (
    <Card className="rounded-xl border-border/80 shadow-sm">
      <CardContent className="space-y-4 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="text-lg font-extrabold tabular-nums">#{order.orderNumber}</span>
            <span className="text-xs text-muted-foreground">
              {formatRelative(order.createdAt, lang)}
            </span>
          </div>
          <span className="text-sm font-bold tabular-nums">
            {formatMoney(order.total, currency, lang)}
          </span>
        </div>

        <p className="truncate text-sm text-muted-foreground" title={itemsSummary}>
          {itemsSummary}
        </p>

        {cancelled ? (
          <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-center text-sm font-medium text-red-600 dark:text-red-400">
            {t("status.order.cancelled")}
          </p>
        ) : (
          <ol className="flex items-start">
            {TRACKER_STEPS.map((step, index) => {
              const done = index < stepIndex;
              const current = index === stepIndex;
              return (
                <li
                  key={step}
                  className="relative flex flex-1 flex-col items-center gap-1.5 text-center"
                  aria-current={current ? "step" : undefined}
                >
                  {index > 0 ? (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "absolute top-3 end-1/2 h-0.5 w-full",
                        done || current ? "bg-primary" : "bg-border"
                      )}
                    />
                  ) : null}
                  <span
                    className={cn(
                      "relative z-10 flex size-6 items-center justify-center rounded-full border-2 transition-colors",
                      done
                        ? "border-primary bg-primary text-primary-foreground"
                        : current
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-muted text-muted-foreground"
                    )}
                  >
                    {done ? (
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : current ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
                    )}
                  </span>
                  <span
                    className={cn(
                      "text-[11px] leading-tight",
                      current
                        ? "font-bold text-foreground"
                        : done
                          ? "font-medium text-foreground/80"
                          : "text-muted-foreground"
                    )}
                  >
                    {t(`status.order.${step.toLowerCase()}`)}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

/** Item card for the menu grid — image, localized name/description, price, add/stepper. */
function MenuCard({
  item,
  qty,
  currency,
  disabled,
  onAdd,
  onInc,
  onDec,
}: {
  item: PublicMenuItem;
  qty: number;
  currency: string;
  disabled?: boolean;
  onAdd: () => void;
  onInc: () => void;
  onDec: () => void;
}) {
  const { t, lang, pick } = useI18n();

  const soldOut = item.stockLeft !== null && item.stockLeft <= 0;
  const isDisabled = soldOut || !item.available;
  const localized = pick(item, "name");
  const showEnglish = lang !== "en" && item.name && item.name !== localized;
  const cap = item.stockLeft !== null ? Math.min(item.stockLeft, MAX_QTY) : MAX_QTY;

  return (
    <article
      className={cn(
        "group flex flex-col overflow-hidden rounded-xl border bg-card shadow-sm transition-all",
        isDisabled ? "opacity-90" : "hover:-translate-y-0.5 hover:shadow-md"
      )}
    >
      <div className="relative aspect-video overflow-hidden bg-muted">
        {item.imageUrl ? (
          <img
            src={item.imageUrl}
            alt={localized}
            loading="lazy"
            className={cn(
              "h-full w-full object-cover transition-transform duration-300",
              !isDisabled && "group-hover:scale-105"
            )}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-primary/15 via-amber-500/10 to-primary/5 text-muted-foreground/50">
            <UtensilsCrossed className="h-10 w-10" aria-hidden="true" />
          </div>
        )}

        {isDisabled ? (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/75 backdrop-blur-[2px]">
            <span className="rounded-full bg-foreground/85 px-3.5 py-1 text-xs font-bold uppercase tracking-wide text-background">
              {soldOut ? t("customer.soldOut") : t("customer.unavailable")}
            </span>
          </div>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-bold leading-tight">{localized}</h3>
            {showEnglish ? (
              <p className="mt-0.5 truncate text-xs text-muted-foreground">{item.name}</p>
            ) : null}
          </div>
          <div className="shrink-0 text-end">
            {item.basePrice != null && item.discountPct ? (
              <p className="text-xs text-muted-foreground line-through tabular-nums" dir="ltr">
                {formatMoney(item.basePrice, currency, lang)}
              </p>
            ) : null}
            <p className="text-base font-bold text-orange-700 tabular-nums dark:text-orange-400">
              {formatMoney(item.price, currency, lang)}
              {item.discountPct ? (
                <span
                  className="ms-1.5 inline-block rounded-full bg-emerald-500/15 px-1.5 py-0.5 align-middle text-[10px] font-bold text-emerald-700 dark:text-emerald-400"
                  dir="ltr"
                >
                  −{formatNumber(item.discountPct, lang)}%
                </span>
              ) : null}
            </p>
          </div>
        </div>

        {pick(item, "description") ? (
          <p className="line-clamp-2 text-sm leading-snug text-muted-foreground">
            {pick(item, "description")}
          </p>
        ) : null}

        <div className="mt-auto flex items-center justify-between gap-2 pt-1.5">
          {item.stockLeft !== null && item.stockLeft > 0 ? (
            <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
              {t("customer.stockLeft", { count: item.stockLeft })}
            </span>
          ) : (
            <span />
          )}

          {isDisabled ? null : qty === 0 ? (
            <Button
              size="sm"
              className="gap-1.5 rounded-full px-4 font-semibold"
              disabled={disabled}
              onClick={onAdd}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t("customer.add")}
            </Button>
          ) : (
            <QtyStepper
              qty={qty}
              disabledInc={qty >= cap || disabled}
              disabledDec={disabled}
              onInc={onInc}
              onDec={onDec}
            />
          )}
        </div>
      </div>
    </article>
  );
}

/** Round − qty + stepper (RTL-safe, touch friendly). */
function QtyStepper({
  qty,
  onInc,
  onDec,
  disabledInc,
  disabledDec = false,
}: {
  qty: number;
  onInc: () => void;
  onDec: () => void;
  disabledInc?: boolean;
  disabledDec?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div
      className="flex items-center gap-1 rounded-full border bg-background p-1 shadow-sm"
      role="group"
    >
      <button
        type="button"
        onClick={onDec}
        disabled={disabledDec}
        aria-label={t("customer.decreaseQty")}
        className="flex size-10 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
      >
        <Minus className="h-4 w-4" aria-hidden="true" />
      </button>
      <span className="min-w-7 text-center text-sm font-bold tabular-nums" aria-live="polite">
        {qty}
      </span>
      <button
        type="button"
        onClick={onInc}
        disabled={disabledInc}
        aria-label={t("customer.increaseQty")}
        className="flex size-10 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
