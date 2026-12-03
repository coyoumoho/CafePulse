"use client";

// Global notification orchestrator — mounted ONCE inside I18nProvider (the
// toasts localize + format relative timestamps), beside the active view.
//
// Activates for every signed-in café workspace member (OWNER / MANAGER /
// STAFF — guests, the customer menu and the Super Admin portal stay
// notification-free). While active it:
//
//   • loads the persisted feed, then re-syncs every 4s and when the tab
//     becomes visible again (fallback for socket outages);
//   • subscribes to the realtime hub (tenant room + the user's private room)
//     so `notification:new` events push instantly;
//   • primes the Web Audio context on the first user gesture so alert chimes
//     comply with browser autoplay policies;
//   • renders the floating toast layer (top-screen alert banners).
//
// On sign-out (or switching to a guest / Super Admin context) the state is
// reset and the layer unmounts without leaving stale toasts behind.

import { useEffect } from "react";
import { NotificationToasts } from "@/components/notifications/notification-toasts";
import { useRealtime } from "@/lib/use-realtime";
import { primeAudioContext } from "@/lib/sound";
import {
  initNotificationSoundPref,
  useNotificationStore,
} from "@/store/notifications";
import { useAuthStore } from "@/store/auth";

const POLL_INTERVAL_MS = 4_000;

export function NotificationProvider({ navigate }: { navigate: (to: string) => void }) {
  const user = useAuthStore((state) => state.user);
  const tenant = useAuthStore((state) => state.tenant);
  const status = useAuthStore((state) => state.status);

  // #54 — members of PENDING_VERIFICATION workspaces are behind the manual
  // activation gate: their tenant APIs are locked, so the realtime layer
  // stays off (same as suspended workspaces) until the workspace is cleared.
  const active =
    status === "ready" &&
    user !== null &&
    user.role !== "SUPER_ADMIN" &&
    tenant !== null &&
    tenant.status !== "PENDING_VERIFICATION" &&
    tenant.status !== "SUSPENDED";

  const fetch = useNotificationStore((state) => state.fetch);
  const receive = useNotificationStore((state) => state.receive);
  const reset = useNotificationStore((state) => state.reset);

  // Device sound preference (instant paint) + unlock the audio context on
  // the first user gesture (autoplay policy).
  useEffect(() => {
    initNotificationSoundPref();
    primeAudioContext();

    const unlockAudio = () => {
      primeAudioContext();
    };
    window.addEventListener("pointerdown", unlockAudio, { once: true });
    window.addEventListener("keydown", unlockAudio, { once: true });

    return () => {
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
    };
  }, []);

  // Realtime delivery: the user's PRIVATE room carries `notification:new`.
  useRealtime(
    active ? tenant!.id : null,
    {
      onNotification: ({ notification }) => receive(notification),
    },
    active ? user!.id : null
  );

  // Initial load + polling fallback (also refreshes on tab visibility).
  useEffect(() => {
    if (!active) {
      reset();
      return;
    }
    void fetch();
    const interval = window.setInterval(() => void fetch(), POLL_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void fetch();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active, fetch, reset]);

  if (!active) return null;

  return (
    <NotificationToasts
      onNavigate={(link) => {
        if (link) navigate(link);
      }}
    />
  );
}