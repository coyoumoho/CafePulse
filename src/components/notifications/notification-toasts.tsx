"use client";

// Floating notification toasts — the top-screen alert layer of the
// realtime notification engine.
//
//   • Non-blocking cards sliding in from the TOP-CENTER of the screen
//     (framer-motion), stacking when several alerts arrive at once (max 4).
//   • Auto-dismiss after 6s with a visual progress bar, or dismissed manually.
//   • Clicking a toast deep-links straight to the task (order board, tables,
//     inventory...) and marks the notification read.
//   • RTL/LTR aware, dark/light themed, mobile-friendly (full-width on phones).

import { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { NotificationIcon, useNotificationText } from "@/components/notifications/notification-meta";
import { TOAST_DURATION_MS, useNotificationStore } from "@/store/notifications";
import { useI18n } from "@/lib/i18n";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

function NotificationToastCard({
  notificationId,
  onNavigate,
}: {
  notificationId: string;
  onNavigate: (link: string | null) => void;
}) {
  const { t, lang } = useI18n();
  const notification = useNotificationStore((state) =>
    state.items?.find((n) => n.id === notificationId) ?? null
  );
  const dismissToast = useNotificationStore((state) => state.dismissToast);
  const markRead = useNotificationStore((state) => state.markRead);
  const text = useNotificationText();

  useEffect(() => {
    // Safety net: a toast whose notification disappeared (clear all) closes.
    if (!notification) dismissToast(notificationId);
  }, [notification, notificationId, dismissToast]);

  if (!notification) return null;
  const { title, message } = text(notification);

  return (
    <motion.div
      layout
      role="alert"
      aria-live="assertive"
      initial={{ opacity: 0, y: -24, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.18 } }}
      transition={{ type: "spring", stiffness: 420, damping: 32 }}
      className={cn(
        "pointer-events-auto relative w-full max-w-md cursor-pointer overflow-hidden rounded-xl border bg-card text-card-foreground shadow-lg shadow-black/10 ring-1 ring-black/[0.03] dark:ring-white/[0.06]",
        notification.isRead ? "opacity-80" : ""
      )}
      onClick={() => {
        void markRead(notification.id);
        onNavigate(notification.link);
        dismissToast(notification.id);
      }}
    >
      <div className="flex items-start gap-3 p-3.5">
        <NotificationIcon type={notification.type} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold leading-tight">{title}</p>
          <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted-foreground">{message}</p>
          <p className="mt-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground/70">
            {formatRelative(notification.createdAt, lang)}
          </p>
        </div>
        <button
          type="button"
          aria-label={t("notif.dismissAria")}
          className="rounded-md p-1 text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
          onClick={(e) => {
            e.stopPropagation();
            dismissToast(notification.id);
          }}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {/* Auto-dismiss progress bar */}
      <motion.div
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-0.5 bg-primary/70"
        initial={{ width: "100%" }}
        animate={{ width: "0%" }}
        transition={{ duration: TOAST_DURATION_MS / 1000, ease: "linear" }}
        onAnimationComplete={() => dismissToast(notification.id)}
      />
    </motion.div>
  );
}

/**
 * The global toast stack — mounted once by the notification provider.
 * `onNavigate` receives the toast's deep link and routes the SPA.
 */
export function NotificationToasts({ onNavigate }: { onNavigate: (link: string | null) => void }) {
  const { t } = useI18n();
  const toasts = useNotificationStore((state) => state.toasts);

  return (
    <div
      aria-label={t("notif.centerTitle")}
      className="pointer-events-none fixed inset-x-0 top-0 z-[60] flex flex-col items-center gap-2 px-3 pt-3 safe-area-top sm:items-end sm:px-4 sm:pt-4"
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => (
          <NotificationToastCard
            key={toast.id}
            notificationId={toast.id}
            onNavigate={onNavigate}
          />
        ))}
      </AnimatePresence>
    </div>
  );
}
