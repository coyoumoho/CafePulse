"use client";

// CafePulse main SPA shell. Everything a café operator or visitor needs lives on "/"
// (landing, sign-in, sign-up, dashboard), while the platform Super Admin gets a
// dedicated hidden portal at /super-admin.
// The whole tree is wrapped in I18nProvider — Arabic is the default language.

import { useEffect, useState, type ReactNode } from "react";
import { useAuthStore } from "@/store/auth";
import { useHashRoute } from "@/lib/use-hash-route";
import { I18nProvider } from "@/lib/i18n";
import { FullPageLoader } from "@/components/shared/full-page-loader";
import { SuperAdminHome } from "@/components/shared/super-admin-home";
import { LandingPage } from "@/components/landing";
import { AuthScreen } from "@/components/auth/auth-screen";
import { SuspendedScreen } from "@/components/auth/suspended-screen";
import { PendingVerificationScreen } from "@/components/auth/pending-screen";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { ContactView } from "@/components/contact/contact-view";
import { CustomerMenuView } from "@/components/customer/customer-menu-view";
import { KitchenDisplay } from "@/components/kitchen/kitchen-display";
import { NotificationProvider } from "@/components/notifications/notification-provider";

const GUEST_VIEWS = ["", "login", "register"];
const DASHBOARD_VIEWS = [
  "dashboard",
  "dashboard/analytics",
  "dashboard/reports",
  "dashboard/margins",
  "dashboard/smart",
  "dashboard/waste",
  "dashboard/loyalty",
  "dashboard/inventory",
  "dashboard/menu",
  "dashboard/orders",
  "dashboard/floor",
  "dashboard/tables",
  "dashboard/invoices",
  "dashboard/settings",
  "dashboard/team",
];

/** A deterministic table QR target parsed from `?cafe=<slug>&table=<N>`. */
interface QrTableTarget {
  cafe: string;
  table: number;
}

/**
 * Parses the deterministic QR query params (`/menu?cafe=<slug>&table=<N>` —
 * the exact URL every table QR code encodes, also accepted on `/?cafe=...`)
 * into a validated target. Returns null for anything else (normal SPA
 * navigation).
 */
function parseQrTarget(search: string): QrTableTarget | null {
  try {
    const params = new URLSearchParams(search);
    const cafe = (params.get("cafe") ?? "").trim();
    const table = Number(params.get("table"));
    const slugOk = cafe.length >= 1 && cafe.length <= 60 && /^[a-zA-Z0-9-_]+$/.test(cafe);
    const tableOk = Number.isInteger(table) && table >= 1 && table <= 9999;
    return slugOk && tableOk ? { cafe, table } : null;
  } catch {
    return null;
  }
}

export default function Home() {
  const { user, tenant, status, bootstrap } = useAuthStore();
  const [route, navigate] = useHashRoute();

  // Deterministic table-QR target: `/menu?cafe=<slug>&table=<N>` (rewritten
  // onto "/" by next.config.ts) or the bare `/?cafe=<slug>&table=<N>` form.
  // Read after mount (same SSR-safe pattern as useHashRoute) and re-checked on
  // popstate so a guest pressing "back" from the menu lands correctly.
  const [qrTarget, setQrTarget] = useState<QrTableTarget | null>(null);
  useEffect(() => {
    const syncQr = () => setQrTarget(parseQrTarget(window.location.search));
    syncQr();
    window.addEventListener("popstate", syncQr);
    return () => window.removeEventListener("popstate", syncQr);
  }, []);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  // Keep the URL in sync with the authenticated state (no view flashes —
  // the rendered view below is derived, the hash sync is cosmetic).
  useEffect(() => {
    if (status !== "ready") return;
    // A scanned table QR (?cafe=&table=) shows the guest menu no matter who
    // is signed in — never redirect it away.
    if (qrTarget) return;
    // The customer menu and kitchen display handle their own access rules —
    // never redirect them (guests and even signed-in staff are legitimate).
    if (route.startsWith("menu/") || route === "kitchen") return;
    if (user && user.role !== "SUPER_ADMIN" && GUEST_VIEWS.includes(route)) {
      navigate("dashboard");
    } else if (!user && DASHBOARD_VIEWS.includes(route)) {
      navigate("login");
    }
  }, [status, user, route, navigate, qrTarget]);

  let content: ReactNode;
  if (qrTarget) {
    // DETERMINISTIC TABLE QR (`/?cafe=<slug>&table=<N>`) — ABSOLUTE priority
    // over everything, including the auth bootstrap: a guest scanning the
    // code must land on THAT table's menu instantly. Keyed by the target so
    // scanning a different table starts from a clean state.
    content = (
      <CustomerMenuView key={`${qrTarget.cafe}:t${qrTarget.table}`} cafe={qrTarget.cafe} table={qrTarget.table} />
    );
  } else if (status === "loading") {
    content = <FullPageLoader />;
  } else if (route.startsWith("menu/")) {
    // Customer digital menu (QR) — ABSOLUTE priority over auth redirects:
    // guests AND signed-in staff scanning a table QR always see the guest view.
    // Keyed by token so scanning a different table starts from a clean state.
    const token = route.slice("menu/".length);
    content = <CustomerMenuView key={token} token={token} />;
  } else if (route === "kitchen") {
    // Live kitchen display — handles its own login (guests land on a compact
    // sign-in card and stay on `kitchen` after signing in).
    content = <KitchenDisplay navigate={navigate} />;
  } else if (route === "contact") {
    // "Contact Us" — reachable by guests AND signed-in staff (support
    // routing never depends on being signed out).
    content = <ContactView onBack={() => navigate("")} />;
  } else if (user?.role === "SUPER_ADMIN") {
    // The platform Super Admin uses the dedicated hidden portal instead of the café app.
    content = <SuperAdminHome />;
  } else if (user) {
    // Signed-in café staff (OWNER / MANAGER / STAFF)
    content =
      tenant?.status === "SUSPENDED" ? (
        <SuspendedScreen tenantName={tenant.name} />
      ) : tenant?.status === "PENDING_VERIFICATION" ? (
        // #54 — manual activation gateway: the workspace stays locked behind
        // the verification screen until the Super Admin activates it.
        <PendingVerificationScreen tenantName={tenant.name} />
      ) : (
        <DashboardShell route={DASHBOARD_VIEWS.includes(route) ? route : "dashboard"} navigate={navigate} />
      );
  } else if (route === "login" || DASHBOARD_VIEWS.includes(route)) {
    content = (
      <AuthScreen
        mode="login"
        onBack={() => navigate("")}
        onSwitchMode={(mode) => navigate(mode)}
      />
    );
  } else if (route === "register") {
    content = (
      <AuthScreen
        mode="register"
        onBack={() => navigate("")}
        onSwitchMode={(mode) => navigate(mode)}
      />
    );
  } else {
    // Guests
    content = (
      <LandingPage
        onLogin={() => navigate("login")}
        onRegister={() => navigate("register")}
        onContact={() => navigate("contact")}
      />
    );
  }

  return (
    <I18nProvider>
      {content}
      {/* Phase 6 — global realtime notification engine (staff toasts + alerts;
          self-deactivates for guests, the customer menu and the Super Admin) */}
      <NotificationProvider navigate={navigate} />
    </I18nProvider>
  );
}
