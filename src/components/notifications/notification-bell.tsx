"use client";

// Header notification bell + dropdown drawer — the persistent notification
// center entry point (dashboard sidebar top bar, mobile header, KDS header).
//
//   • Bell with a live unread counter badge (99+ capped).
//   • Drawer: chronological feed with category icon chips, unread indicators,
//     relative timestamps, per-item "mark as read" (click), "Mark all as read",
//     "Clear all", and the global sound Mute/Unmute toggle.
//   • Clicking an item marks it read and deep-links to the task.
//   • RTL/LTR aware, dark/light themed, mobile-friendly width.

import { useState } from "react";
import { Bell, CheckCheck, Inbox, Trash2, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NotificationIcon, useNotificationText } from "@/components/notifications/notification-meta";
import { useNotificationStore } from "@/store/notifications";
import { useI18n } from "@/lib/i18n";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { NotificationDTO } from "@/lib/types";

function NotificationRow({
  notification,
  onOpen,
}: {
  notification: NotificationDTO;
  onOpen: (n: NotificationDTO) => void;
}) {
  const { lang } = useI18n();
  const text = useNotificationText();
  const { title, message } = text(notification);

  return (
    <button
      type="button"
      onClick={() => onOpen(notification)}
      className={cn(
        "flex w-full items-start gap-3 border-b px-3 py-3 text-start transition-colors last:border-b-0 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none",
        notification.isRead ? "opacity-70" : "bg-primary/[0.04]"
      )}
    >
      <NotificationIcon type={notification.type} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-semibold leading-tight">{title}</span>
          {!notification.isRead ? (
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-primary" />
          ) : null}
        </span>
        <span className="mt-0.5 line-clamp-2 block text-xs leading-snug text-muted-foreground">
          {message}
        </span>
        <span className="mt-1 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground/70">
          {formatRelative(notification.createdAt, lang)}
        </span>
      </span>
    </button>
  );
}

export function NotificationBell({
  onNavigate,
  className,
}: {
  /** Deep-link router (hash routes, e.g. "dashboard/orders"). */
  onNavigate?: (link: string | null) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  const items = useNotificationStore((state) => state.items);
  const unread = useNotificationStore((state) => state.unread);
  const soundEnabled = useNotificationStore((state) => state.soundEnabled);
  const fetch = useNotificationStore((state) => state.fetch);
  const markRead = useNotificationStore((state) => state.markRead);
  const markAllRead = useNotificationStore((state) => state.markAllRead);
  const clearAll = useNotificationStore((state) => state.clearAll);
  const setSound = useNotificationStore((state) => state.setSound);

  const list = items ?? [];

  function openNotification(n: NotificationDTO) {
    if (!n.isRead) void markRead(n.id);
    onNavigate?.(n.link);
    setOpen(false);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // Refresh the feed every time the drawer opens.
        if (next) void fetch();
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("notif.bellAria", { count: unread })}
          className={cn("relative text-muted-foreground hover:text-foreground", className)}
        >
          <Bell className="h-5 w-5" aria-hidden="true" />
          {unread > 0 ? (
            <span
              className={cn(
                "absolute -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground",
                // End-side badge: follows the document direction (RTL aware).
                "end-0"
              )}
            >
              {unread > 99 ? "99+" : unread}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>

      <PopoverContent align="end" side="bottom" className="w-80 p-0 sm:w-96">
        {/* Drawer header: title + live unread + sound toggle */}
        <div className="flex items-center justify-between gap-2 border-b px-3 py-2.5">
          <p className="text-sm font-bold">{t("notif.centerTitle")}</p>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground hover:text-foreground"
              aria-label={soundEnabled ? t("notif.muteAria") : t("notif.unmuteAria")}
              title={soundEnabled ? t("notif.muteAria") : t("notif.unmuteAria")}
              onClick={() => void setSound(!soundEnabled)}
            >
              {soundEnabled ? (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              ) : (
                <VolumeX className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
            {unread > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => void markAllRead()}
              >
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                {t("notif.markAllRead")}
              </Button>
            ) : null}
          </div>
        </div>

        {/* Chronological feed */}
        <div className="custom-scrollbar max-h-[60vh] overflow-y-auto" role="feed">
          {list.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <Inbox className="h-8 w-8 text-muted-foreground/40" aria-hidden="true" />
              <p className="text-sm font-medium text-muted-foreground">{t("notif.empty")}</p>
              <p className="text-xs text-muted-foreground/70">{t("notif.emptyHint")}</p>
            </div>
          ) : (
            list.map((n) => <NotificationRow key={n.id} notification={n} onOpen={openNotification} />)
          )}
        </div>

        {/* Drawer footer */}
        {list.length > 0 ? (
          <div className="flex items-center justify-between gap-2 border-t px-3 py-2">
            <p className="text-xs text-muted-foreground">
              {unread > 0 ? t("notif.unreadCount", { count: unread }) : t("notif.allRead")}
            </p>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 gap-1.5 px-2 text-xs text-muted-foreground hover:text-destructive"
              onClick={() => void clearAll()}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              {t("notif.clearAll")}
            </Button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
