"use client";

// Hidden, protected super-admin portal.
// - Anyone can open this route, but only the platform Super Admin gets past the gate.
// - All underlying /api/admin/* endpoints independently require the SUPER_ADMIN role,
//   so the portal holds no data unless the session truly is a super admin.
// The tree is wrapped in I18nProvider — Arabic is the default language.

import { useEffect, type ReactNode } from "react";
import { useAuthStore } from "@/store/auth";
import { I18nProvider } from "@/lib/i18n";
import { FullPageLoader } from "@/components/shared/full-page-loader";
import { AdminLogin } from "@/components/admin/admin-login";
import { AdminShell } from "@/components/admin/admin-shell";

export default function SuperAdminPage() {
  const { user, status, bootstrap, logout } = useAuthStore();

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  let content: ReactNode;
  if (status === "loading") {
    content = <FullPageLoader dark labelKey="admin.verifyingSession" />;
  } else if (user?.role === "SUPER_ADMIN") {
    content = <AdminShell />;
  } else {
    content = <AdminLogin currentEmail={user?.email ?? null} onSignOut={logout} />;
  }

  return <I18nProvider>{content}</I18nProvider>;
}
