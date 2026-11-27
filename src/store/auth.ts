"use client";

// Global auth state. Bootstraps the persistent session on app load by calling
// the silent refresh endpoint (works even when the short-lived access token
// has expired, since the 30-day refresh cookie is still present).

import { create } from "zustand";
import { setSessionListener } from "@/lib/api";
import type { AuthResponse, AuthUser, RegisterPayload, TenantInfo } from "@/lib/types";

interface AuthState {
  user: AuthUser | null;
  tenant: TenantInfo | null;
  status: "loading" | "ready";
  bootstrap: () => Promise<void>;
  login: (email: string, password: string, adminPortal?: boolean) => Promise<{ ok: boolean; error?: string }>;
  register: (payload: RegisterPayload) => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
}

let bootstrapPromise: Promise<void> | null = null;

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  tenant: null,
  status: "loading",

  bootstrap: () => {
    if (!bootstrapPromise) {
      bootstrapPromise = (async () => {
        try {
          const res = await fetch("/api/auth/refresh", { method: "POST", credentials: "same-origin" });
          if (res.ok) {
            const data = (await res.json()) as AuthResponse;
            set({ user: data.user, tenant: data.tenant, status: "ready" });
            return;
          }
        } catch {
          // fall through to signed-out state
        }
        set({ user: null, tenant: null, status: "ready" });
      })().finally(() => {
        bootstrapPromise = null;
      });
    }
    return bootstrapPromise;
  },

  login: async (email, password, adminPortal = false) => {
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, adminPortal }),
      });
      const data = (await res.json().catch(() => null)) as (AuthResponse & { error?: string }) | null;
      if (!res.ok) {
        return { ok: false, error: data?.error ?? "Sign-in failed. Please try again." };
      }
      set({ user: data!.user, tenant: data!.tenant, status: "ready" });
      return { ok: true };
    } catch {
      return { ok: false, error: "Network error. Please check your connection." };
    }
  },

  register: async (payload) => {
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => null)) as (AuthResponse & { error?: string }) | null;
      if (!res.ok) {
        return { ok: false, error: data?.error ?? "Registration failed. Please try again." };
      }
      set({ user: data!.user, tenant: data!.tenant, status: "ready" });
      return { ok: true };
    } catch {
      return { ok: false, error: "Network error. Please check your connection." };
    }
  },

  logout: async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    } catch {
      // clear local state regardless
    }
    set({ user: null, tenant: null });
  },
}));

// Keep the store fresh whenever the API layer silently rotates the session.
setSessionListener((user, tenant) => {
  const current = useAuthStore.getState();
  if (current.status === "ready" || current.user) {
    useAuthStore.setState({ user, tenant, status: "ready" });
  }
});
