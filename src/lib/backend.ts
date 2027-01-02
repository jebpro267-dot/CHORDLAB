/**
 * Centralized backend API URL configuration & authenticated fetch wrapper.
 *
 * Security (Phase 1):
 * - No hardcoded temporary trycloudflare tunnels or developer LAN IPs.
 * - Validates user-supplied URLs with the URL parser.
 * - Requires HTTPS in production builds (except localhost / 127.0.0.1 / 10.0.2.2 dev emulators).
 * - Never retries Bearer tokens across different origins or over cleartext HTTP fallback.
 */

const STORAGE_KEY = "chordlab_backend_url";
const TOKEN_KEY = "chordlab-user-token";

export function isNativePlatform(): boolean {
  if (typeof window === "undefined") return false;
  const proto = window.location.protocol;
  if (proto === "capacitor:" || proto === "ionic:" || proto === "file:") return true;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
}

/**
 * Validates and normalizes a backend base URL string.
 * Returns `{ ok: true, url }` (empty string allowed for same-origin) or `{ ok: false, error }`.
 */
export function validateBackendUrl(
  raw: string,
  requireHttps: boolean = Boolean(import.meta.env.PROD),
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = (raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) return { ok: true, url: "" };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Enter a valid URL starting with https:// (e.g. https://api.example.com)." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Only https:// or http:// server URLs are supported." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Server URL must not contain embedded credentials." };
  }
  if (requireHttps && parsed.protocol === "http:" && !isLoopbackHost(parsed.hostname)) {
    return { ok: false, error: "Release builds require HTTPS for remote backend servers." };
  }
  return { ok: true, url: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "") };
}

/**
 * Priority:
 *  1. Validated user override in localStorage ("chordlab_backend_url")
 *  2. Build-time VITE_BACKEND_URL env var
 *  3. Same-origin ("")
 */
export function getBackendBaseUrl(): string {
  try {
    const custom = localStorage.getItem(STORAGE_KEY);
    if (custom && custom.trim()) {
      const check = validateBackendUrl(custom);
      if (check.ok) return check.url;
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // ignore storage access errors
  }
  const envUrl = String(import.meta.env["VITE_BACKEND_URL"] || "").trim();
  if (envUrl) {
    const check = validateBackendUrl(envUrl);
    if (check.ok) return check.url;
  }
  return "";
}

export function setBackendBaseUrl(url: string): { ok: true; url: string } | { ok: false; error: string } {
  const check = validateBackendUrl(url);
  if (!check.ok) return check;
  try {
    if (!check.url) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, check.url);
    }
  } catch {
    // ignore
  }
  return check;
}

export function backendUrl(path: string): string {
  return `${getBackendBaseUrl()}${path}`;
}

export function getAuthToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

/**
 * Single-origin authenticated fetch wrapper (no blind cross-host retries).
 */
export async function backendFetch(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  const token = getAuthToken();
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  return fetch(backendUrl(path), { ...init, headers });
}

export async function backendJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await backendFetch(path, init);
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { detail?: string; error?: string };
    throw new Error(body.detail ?? body.error ?? `Request failed (HTTP ${response.status}).`);
  }
  return (await response.json()) as T;
}
