// Hash-based view router for the single-page app shell on "/".
// Routes: "" | "login" | "register" | "dashboard" | "dashboard/menu" | "dashboard/orders"

"use client";

import { useCallback, useEffect, useState } from "react";

export function parseHash(hash: string): string {
  return hash.replace(/^#\/?/, "").replace(/\/+$/, "");
}

export function useHashRoute(): [string, (to: string) => void] {
  const [route, setRoute] = useState("");

  useEffect(() => {
    const sync = () => setRoute(parseHash(window.location.hash));
    sync(); // initial sync after mount (avoids SSR hydration mismatch)
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const navigate = useCallback((to: string) => {
    const next = to ? `#/${to}` : "#/";
    if (window.location.hash === next) {
      setRoute(parseHash(next)); // force re-sync even if hash unchanged
    } else {
      window.location.hash = next;
    }
  }, []);

  return [route, navigate];
}
