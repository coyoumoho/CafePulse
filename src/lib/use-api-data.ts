"use client";

// Shared client-side data fetching hook.
// - `loading`  : true only during the initial load (skeletons)
// - `refreshing`: true during manual refreshes (button spinners)
// - All state updates happen asynchronously (after await), never synchronously
//   inside an effect body.

import { useCallback, useEffect, useState } from "react";
import { apiGet } from "@/lib/api";

export function useApiData<T>(path: string, errorFallback = "Failed to load data.") {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchNow = useCallback(async () => {
    const res = await apiGet<T>(path);
    if (res.ok && res.data !== null) {
      setData(res.data);
      setError(null);
    } else {
      setError(res.error ?? errorFallback);
    }
    setLoading(false);
  }, [path, errorFallback]);

  useEffect(() => {
    void fetchNow();
  }, [fetchNow]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await fetchNow();
    } finally {
      setRefreshing(false);
    }
  }, [fetchNow]);

  return { data, error, loading, refreshing, refresh, setData };
}
