"use client";

import { useState, useEffect } from "react";
import { Bell } from "lucide-react";
import { useApiData } from "@/lib/use-api-data";
import { NotificationDTO } from "@/lib/types";
import { apiPost } from "@/lib/api";

export function NotificationBell() {
  const { data, refresh } = apiData<{ notifications: NotificationDTO[] }>(
    "/api/tenant/notifications",
    "فشل تحميل الإشعارات"
  );
  const [isOpen, setIsOpen] = useState(false);
  const notifications = data?.notifications || [];
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  useEffect(() => {
    const interval = setInterval(refresh, 5000);
    return () => clearInterval(interval);
  }, [refresh]);

  const markAllRead = async () => {
    await apiPost("/api/tenant/notifications/read", { all: true });
    refresh();
  };

  return (
    <div className="relative">
      <button 
        onClick={() => setIsOpen(!isOpen)}
        className="relative p-2 rounded-lg hover:bg-slate-100"
      >
        <Bell className="h-5 w-5" />
        {unreadCount > 0 && (
          <span className="absolute top-1 right-1 h-4 w-4 bg-red-500 text-white text-xs rounded-full flex items-center justify-center">
            {unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="absolute right-0 mt-2 w-80 bg-white border rounded-lg shadow-lg p-4 z-50">
          <div className="flex justify-between items-center mb-2">
            <h3 className="font-bold">الإشعارات</h3>
            {unreadCount > 0 && (
              <button onClick={markAllRead} className="text-xs text-blue-500">
                تحديد الكل كمقروء
              </button>
            )}
          </div>
          <div className="max-h-60 overflow-y-auto space-y-2">
            {notifications.length === 0 ? (
              <p className="text-sm text-gray-500 text-center">لا توجد إشعارات</p>
            ) : (
              notifications.map((n) => (
                <div key={n.id} className={`p-2 rounded text-sm ${!n.isRead ? 'bg-blue-50 font-semibold' : 'bg-gray-50'}`}>
                  <p>{n.title}</p>
                  <p className="text-xs text-gray-500">{n.message}</p>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}