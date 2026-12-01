"use client";

// Global notification state (Phase 6 realtime notification & alert engine).
//
// Holds the caller's persisted notification feed (newest first), the unread
// counter, the per-user/device sound preference (localStorage for instant
// paint + the server as the source of truth on sign-in), and the live toast
// stack surfaced by the floating toast layer.
//
// Realtime: the notification provider feeds `receive()` from the private
// socket.io user room; polling fetches re-sync the whole feed as a fallback.

import { create } from "zustand";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";
import { playNotificationChime } from "@/lib/sound";
import {
  NOTIFICATION_SOUNDS,
  type NotificationDTO,
  type NotificationsResponse,
} from "@/lib/types";

const SOUND_KEY = "cp_notif_sound";
/** Toast auto-dismiss window (ms) — the progress bar duration. */
export const TOAST_DURATION_MS = 6000;
/** Maximum simultaneously visible floating toasts (oldest trimmed). */
const MAX_TOASTS = 4;

export interface NotificationToast {
  /** The notification's id (one live toast per notification). */
  id: string;
  addedAt: number;
}

function readLocalSound(): boolean {
  try {
    return window.localStorage.getItem(SOUND_KEY) !== "0";
  } catch {
    return true;
  }
}

function writeLocalSound(enabled: boolean): void {
  try {
    window.localStorage.setItem(SOUND_KEY, enabled ? "1" : "0");
  } catch {
    // Private mode — the server copy still persists the preference.
  }
}

interface NotificationState {
  /** Newest-first feed of the signed-in user (null until first fetch). */
  items: NotificationDTO[] | null;
  unread: number;
  /** Sound enabled (per user/device). true until proven otherwise. */
  soundEnabled: boolean;
  /** Live floating toast entries (bounded). */
  toasts: NotificationToast[];
  /** True while the first fetch is in flight. */
  loading: boolean;

  fetch: () => Promise<void>;
  /** Realtime arrival: prepend, bump unread, push a toast, chime. */
  receive: (notification: NotificationDTO) => void;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  clearAll: () => Promise<void>;
  dismissToast: (id: string) => void;
  setSound: (enabled: boolean) => Promise<void>;
  reset: () => void;
}

/** Chimes for a batch of newly discovered notifications (most severe wins). */
function chimeForBatch(notifications: NotificationDTO[]): void {
  if (notifications.length === 0) return;
  const kinds = notifications.map((n) => NOTIFICATION_SOUNDS[n.type] ?? "action");
  playNotificationChime(kinds.includes("urgent") ? "urgent" : "action");
}

export const useNotificationStore = create<NotificationState>((set, get) => ({
  items: null,
  unread: 0,
  soundEnabled: true,
  toasts: [],
  loading: false,

  fetch: async () => {
    if (get().loading) return;
    set({ loading: true });
    const res = await apiGet<NotificationsResponse>("/api/tenant/notifications");
    set({ loading: false });
    if (!res.ok || !res.data) return; // signed out or transient failure — keep state
    // Server is the source of truth for the per-user preference; the local
    // copy mirrors it per device for instant paint on the next load.
    const soundEnabled = !res.data.soundMuted;
    writeLocalSound(soundEnabled);
    const fetched = res.data.notifications;
    const previous = get().items;

    // Polling fallback toast path: notifications that appeared since the last
    // sync (and were never seen before) raise toasts + a chime too — realtime
    // via socket stays instant, but a hub outage must not silence the alerts.
    // The FIRST fetch only hydrates (history never toasts, e.g. on reload).
    if (previous !== null) {
      const previousIds = new Set(previous.map((n) => n.id));
      const fresh = fetched.filter((n) => !previousIds.has(n.id) && !n.isRead);
      if (fresh.length > 0) {
        const toasts = [...fresh.map((n) => ({ id: n.id, addedAt: Date.now() })).reverse(), ...get().toasts].slice(
          0,
          MAX_TOASTS
        );
        set({ toasts });
        if (get().soundEnabled) chimeForBatch(fresh);
      }
    }

    set({
      items: fetched,
      unread: res.data.unread,
      soundEnabled,
    });
  },

  receive: (notification) => {
    set((state) => {
      // Defensive de-dupe: a poll and the socket can both deliver the same row.
      if (state.items?.some((n) => n.id === notification.id)) return state;
      const items = [notification, ...(state.items ?? [])].slice(0, 50);
      const toasts = [{ id: notification.id, addedAt: Date.now() }, ...state.toasts].slice(
        0,
        MAX_TOASTS
      );
      return { items, unread: state.unread + 1, toasts };
    });
    if (get().soundEnabled) {
      playNotificationChime(NOTIFICATION_SOUNDS[notification.type] ?? "action");
    }
  },

  markRead: async (id) => {
    set((state) => ({
      items: (state.items ?? []).map((n) => (n.id === id ? { ...n, isRead: true } : n)),
      unread: Math.max(0, state.unread - 1),
    }));
    await apiPost("/api/tenant/notifications/read", { ids: [id] });
  },

  markAllRead: async () => {
    set((state) => ({
      items: (state.items ?? []).map((n) => ({ ...n, isRead: true })),
      unread: 0,
    }));
    await apiPost("/api/tenant/notifications/read", { all: true });
  },

  clearAll: async () => {
    set({ items: [], unread: 0, toasts: [] });
    await apiDelete("/api/tenant/notifications");
  },

  dismissToast: (id) => {
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
  },

  setSound: async (enabled) => {
    set({ soundEnabled: enabled });
    writeLocalSound(enabled);
    await apiPut("/api/tenant/notifications/settings", { soundMuted: !enabled });
  },

  reset: () => {
    // Signed out: drop the feed but keep the device's sound preference.
    set({ items: null, unread: 0, toasts: [], loading: false });
  },
}));

/** Hydrates the per-device sound preference synchronously on first mount. */
export function initNotificationSoundPref(): void {
  const enabled = readLocalSound();
  if (useNotificationStore.getState().soundEnabled !== enabled) {
    useNotificationStore.setState({ soundEnabled: enabled });
  }
}
