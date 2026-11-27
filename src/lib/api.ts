// Client-side API helper with automatic session recovery:
// any 401 triggers a single-flight refresh-token rotation, then the request is retried once.

import type { AuthUser, TenantInfo } from "@/lib/types";

type SessionListener = (user: AuthUser, tenant: TenantInfo | null) => void;

let sessionListener: SessionListener | null = null;

export function setSessionListener(fn: SessionListener): void {
  sessionListener = fn;
}

let refreshInFlight: Promise<boolean> | null = null;

async function performRefresh(): Promise<boolean> {
  try {
    const res = await fetch("/api/auth/refresh", { method: "POST", credentials: "same-origin" });
    if (res.ok) {
      const data = (await res.json()) as { user: AuthUser; tenant: TenantInfo | null };
      sessionListener?.(data.user, data.tenant);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** Refreshes the session; concurrent callers share one in-flight request (multi-tab safe). */
export function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = performRefresh().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string | null;
}

const AUTH_PATHS = ["/api/auth/login", "/api/auth/register", "/api/auth/refresh"];

async function request<T>(path: string, options: RequestInit, retried: boolean): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...options,
      credentials: "same-origin",
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers ?? {}),
      },
    });
  } catch {
    return { ok: false, status: 0, data: null, error: "Network error. Please check your connection." };
  }

  // Access token likely expired: silently rotate the refresh token and retry once.
  if (res.status === 401 && !retried && !AUTH_PATHS.includes(path)) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return request<T>(path, options, true);
    }
  }

  let data: T | null = null;
  let error: string | null = null;
  try {
    const json = await res.json();
    if (res.ok) {
      data = json as T;
    } else {
      error = (json && typeof json.error === "string" && json.error) || `Request failed (${res.status}).`;
    }
  } catch {
    if (!res.ok) error = `Request failed (${res.status}).`;
  }

  return { ok: res.ok, status: res.status, data, error };
}

export function apiGet<T>(path: string): Promise<ApiResult<T>> {
  return request<T>(path, { method: "GET" }, false);
}

export function apiPost<T>(path: string, body?: unknown): Promise<ApiResult<T>> {
  return request<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) }, false);
}

export function apiPatch<T>(path: string, body?: unknown): Promise<ApiResult<T>> {
  return request<T>(path, { method: "PATCH", body: JSON.stringify(body ?? {}) }, false);
}

export function apiPut<T>(path: string, body?: unknown): Promise<ApiResult<T>> {
  return request<T>(path, { method: "PUT", body: JSON.stringify(body ?? {}) }, false);
}

export function apiDelete<T>(path: string): Promise<ApiResult<T>> {
  return request<T>(path, { method: "DELETE" }, false);
}
