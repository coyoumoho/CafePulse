"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useNotificationStore } from "@/store/notifications";
import type { NotificationDTO } from "@/lib/types";

export function NewOrderAlertLayer({ tenantId }: { tenantId: string | null }) {
  const soundEnabled = useNotificationStore((s) => s.soundEnabled);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const isFirstLoadRef = useRef(true);

  useEffect(() => {
    if (!tenantId) return;

    const playAlertSound = () => {
      if (!soundEnabled) return;
      try {
        const audio = new Audio("/notification-sound.mp3");
        void audio.play().catch(() => {});
      } catch {
        // تجاهل أخطاء الصوت في المتصفح
      }
    };

    const triggerOrderToast = (notif: NotificationDTO) => {
      const orderNumber =
        notif.payload?.number ?? notif.payload?.orderNumber ?? "";
      const tableNumber =
        notif.payload?.table ?? notif.payload?.tableNumber ?? "";

      playAlertSound();

      toast(notif.title || "طلب جديد وصل!", {
        description:
          notif.message ||
          `الطلب رقم ${orderNumber ? `#${orderNumber}` : ""} ${
            tableNumber ? `من الطاولة ${tableNumber}` : ""
          }`.trim(),
        action: {
          label: "شوف الطلب",
          onClick: () => {
            window.location.href = "/dashboard/orders";
          },
        },
      });
    };

    const checkNotifications = async () => {
      try {
        const res = await fetch("/api/tenant/notifications", {
          cache: "no-store",
        });
        if (!res.ok) return;

        const json = await res.json();
        const list: NotificationDTO[] = Array.isArray(json?.notifications)
          ? json.notifications
          : Array.isArray(json)
          ? json
          : [];

        // في أول تحميل للصفحة، نسجل الإشعارات الحالية باش ما يرنش الصوت على طلبات قديمة
        if (isFirstLoadRef.current) {
          for (const item of list) {
            if (item?.id) seenIdsRef.current.add(item.id);
          }
          isFirstLoadRef.current = false;
          return;
        }

        // نمرر من الأقدم للأحدث باش يظهروا بالترتيب إذا وصلو جوج
        const freshNewOrders = [...list]
          .reverse()
          .filter(
            (item) =>
              item?.id &&
              !seenIdsRef.current.has(item.id) &&
              item.type === "ORDER_NEW" &&
              !item.isRead
          );

        for (const item of list) {
          if (item?.id) seenIdsRef.current.add(item.id);
        }

        for (const newOrderNotif of freshNewOrders) {
          triggerOrderToast(newOrderNotif);
        }
      } catch {
        // تجاهل أخطاء الشبكة المؤقتة أثناء الـ polling
      }
    };

    void checkNotifications();
    const interval = setInterval(() => {
      void checkNotifications();
    }, 5000);

    return () => clearInterval(interval);
  }, [tenantId, soundEnabled]);

  return null;
}