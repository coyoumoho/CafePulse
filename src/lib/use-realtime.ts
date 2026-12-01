"use client";

// Browser realtime hook for tenant-scoped live order feeds.
//
// Connects to the kitchen-service socket.io hub through the sandbox gateway
// (EXACTLY io("/?XTransformPort=3031") — never a direct localhost URL) and
// joins the tenant room. "connect" fires on the initial connection AND on
// every successful reconnect, so re-joining the room there covers hub
// restarts and network drops. Callers must still poll as a fallback.
//
// Phase 6: when `userId` is provided the socket ALSO joins the caller's
// private `user:<id>` room — the delivery channel for the realtime
// notification & alert engine (precise per-recipient targeting).

import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import type { NotificationDTO, OrderDTO } from "@/lib/types";

export interface RealtimeHandlers {
  /** A customer just placed a new order (payload carries the auto-print flag). */
  onOrderNew?: (payload: { order: OrderDTO; autoPrint: boolean }) => void;
  /** An existing order changed (status advanced, settled, ...). */
  onOrderUpdated?: (payload: { order: OrderDTO }) => void;
  /** A table's shared cart changed (guest added/edited/removed lines, checkout). */
  onCartUpdated?: (payload: { tableId: string; tableNumber: number; cartQty: number }) => void;
  /** A table's whole bill was settled — the sitting closed. */
  onSessionSettled?: (payload: { tableId: string; tableNumber: number; settledOrders: number }) => void;
  /** A notification targeted this user (persistent alert engine). */
  onNotification?: (payload: { notification: NotificationDTO }) => void;
}

export interface UseRealtimeResult {
  /** true while the socket is connected AND joined to the tenant room. */
  connected: boolean;
}

/**
 * Subscribes to realtime order events for a tenant workspace.
 *
 * ```ts
 * const { connected } = useRealtime(tenant?.id, {
 *   onOrderNew: ({ order, autoPrint }) => { ... },
 *   onOrderUpdated: ({ order }) => { ... },
 * }, user?.id);
 * ```
 *
 * Handlers are kept in a ref: parent components may pass fresh inline
 * lambdas on every render without tearing the connection down. The socket
 * is (re)created only when `tenantId` changes and cleaned up on unmount.
 */
export function useRealtime(
  tenantId: string | null | undefined,
  handlers: RealtimeHandlers,
  userId?: string | null
): UseRealtimeResult {
  const [connected, setConnected] = useState(false);
  const handlersRef = useRef<RealtimeHandlers>(handlers);
  // Keep the ref pointing at the freshest handlers after every render, so
  // the socket wiring never needs to be torn down/re-created for new lambdas.
  useEffect(() => {
    handlersRef.current = handlers;
  });

  useEffect(() => {
    if (!tenantId) return;

    const socket: Socket = io("/?XTransformPort=3031", {
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionDelay: 1000,
      timeout: 10000,
    });

    const room = `tenant:${tenantId}`;
    const userRoom = userId ? `user:${userId}` : null;

    const handleConnect = () => {
      // Fires on initial connect and on every reconnect — re-join each time.
      socket.emit("join", { room });
      if (userRoom) socket.emit("join", { room: userRoom });
      setConnected(true);
    };
    const handleDisconnect = () => setConnected(false);
    const handleOrderNew = (payload: { order: OrderDTO; autoPrint: boolean }) => {
      handlersRef.current.onOrderNew?.(payload);
    };
    const handleOrderUpdated = (payload: { order: OrderDTO }) => {
      handlersRef.current.onOrderUpdated?.(payload);
    };
    const handleCartUpdated = (payload: { tableId: string; tableNumber: number; cartQty: number }) => {
      handlersRef.current.onCartUpdated?.(payload);
    };
    const handleSessionSettled = (payload: {
      tableId: string;
      tableNumber: number;
      settledOrders: number;
    }) => {
      handlersRef.current.onSessionSettled?.(payload);
    };
    const handleNotification = (payload: { notification: NotificationDTO }) => {
      handlersRef.current.onNotification?.(payload);
    };

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.on("order:new", handleOrderNew);
    socket.on("order:updated", handleOrderUpdated);
    socket.on("cart:updated", handleCartUpdated);
    socket.on("session:settled", handleSessionSettled);
    socket.on("notification:new", handleNotification);

    return () => {
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.off("order:new", handleOrderNew);
      socket.off("order:updated", handleOrderUpdated);
      socket.off("cart:updated", handleCartUpdated);
      socket.off("session:settled", handleSessionSettled);
      socket.off("notification:new", handleNotification);
      socket.close(); // fires "disconnect" -> handleDisconnect -> connected=false
    };
  }, [tenantId, userId]);

  // Without a tenant there is no room to join — report disconnected without
  // touching state inside the effect body.
  const isLive = Boolean(tenantId) && connected;
  return { connected: isLive };
}
