import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Check,
  Code2,
  Compass,
  Cpu,
  Download,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Music2,
  Palette,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from "lucide-react";

import {
  DEFAULT_APP_SETTINGS,
  mergeAppSettings,
  THEME_PRESETS,
  type AppSettings,
  type ThemePresetId,
} from "./lib/app-settings";
import {
  getBackendBaseUrl,
  isNativePlatform,
  validateBackendUrl,
} from "./lib/backend";
import "./styles.css";
import "./admin.css";

type AdminPageId =
  | "overview"
  | "features"
  | "navigation"
  | "appearance"
  | "content"
  | "defaults"
  | "models"
  | "users"
  | "advanced";

interface HealthCheck {
  name: string;
  status: string;
  detail: string;
}

interface HealthReport {
  checks: HealthCheck[];
  features: AppSettings["features"];
}

interface OverviewReport {
  accounts: { total: number; admins: number; users: number };
  active_sessions: number;
  cache: { files: number; size_bytes: number; size_mb: number };
  features: { enabled: number; total: number };
  uptime_seconds: number;
  api_version: string;
  python_version: string;
  ytdlp_version: string;
  ai_configured: boolean;
  gemini_configured: boolean;
  maintenance_mode: boolean;
  announcement_enabled: boolean;
}

interface AdminUserRow {
  id: string;
  role: "user" | "admin";
  email: string | null;
  username: string | null;
  created_at?: string;
  active_sessions: number;
}

interface CacheFileRow {
  name: string;
  size_bytes: number;
  modified_at: number;
}

interface CacheReport {
  files: CacheFileRow[];
  count: number;
  size_bytes: number;
  size_mb: number;
}

const ADMIN_API_KEY = "chordlab_admin_backend_url";
const ADMIN_TOKEN_KEY = "chordlab_admin_token";
const LEGACY_CREDENTIAL_KEYS = [
  "chordlab_admin_username",
  "chordlab_admin_password",
  "chordlab-saved-password",
];

function scrubLegacyAdminCreds() {
  try {
    for (const key of LEGACY_CREDENTIAL_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore
  }
}

const PAGES: { id: AdminPageId; label: string; subtitle: string; Icon: typeof LayoutDashboard }[] = [
  { id: "overview", label: "Overview", subtitle: "Live metrics & health diagnostics", Icon: LayoutDashboard },
  { id: "features", label: "Features", subtitle: "Enable or pause any module globally", Icon: SlidersHorizontal },
  { id: "navigation", label: "Navigation & Layout", subtitle: "Tabs, home layout & maintenance lock", Icon: Compass },
  { id: "appearance", label: "Appearance & Theme", subtitle: "Branding, presets, colors & live preview", Icon: Palette },
  { id: "content", label: "Content & Banners", subtitle: "Page copy & system announcements", Icon: Megaphone },
  { id: "defaults", label: "App Defaults", subtitle: "Default engine, language & tuner setup", Icon: Sparkles },
  { id: "models", label: "AI Models & Cache", subtitle: "Gemini model, upload limits & audio cache", Icon: Cpu },
  { id: "users", label: "Users & Sessions", subtitle: "Manage accounts, roles & active logins", Icon: Users },
  { id: "advanced", label: "Advanced / JSON", subtitle: "Raw config editor, export, import & reset", Icon: Code2 },
];

const FEATURE_GROUPS: {
  title: string;
  detail: string;
  items: { key: keyof AppSettings["features"]; label: string; detail: string }[];
}[] = [
  {
    title: "Analysis Engines",
    detail: "Control which chord & beat recognition pipelines users can run.",
    items: [
      { key: "song_analysis", label: "Song analysis workflow", detail: "Master toggle for the Analyze page." },
      { key: "tensorflow_analysis", label: "TensorFlow Conv2D ACR", detail: "Trained neural network models (English, Hindi, Tamil)." },
      { key: "local_analysis", label: "On-device analysis", detail: "Offline Web Audio chromagram fallback." },
      { key: "link_import", label: "YouTube & Spotify link import", detail: "Full-song link downloading & analysis via yt-dlp." },
      { key: "chordmini_analysis", label: "ChordMini (legacy API)", detail: "Optional remote beat/chord service." },
    ],
  },
  {
    title: "Lyrics & AI",
    detail: "Toggle synchronized lyrics generation and transliteration.",
    items: [
      { key: "lyrics_lookup", label: "Lyrics generation & lookup", detail: "Gemini AI lyrics + LRCLIB fallback." },
      { key: "lyric_romanization", label: "Lyric transliteration", detail: "Hinglish, Tanglish, auto, and English conversion." },
    ],
  },
  {
    title: "Audio & Practice Tools",
    detail: "Manage studio separation, diagrams, live mic, and GuitarTuna tuner.",
    items: [
      { key: "stem_separation", label: "Stem separation", detail: "Demucs / spectral vocals, drums, bass & instrument stems." },
      { key: "chord_diagrams", label: "Chord library & diagrams", detail: "Fretboard & piano chord reference." },
      { key: "live_detection", label: "Live mic chord detection", detail: "Real-time beat-grid recognition." },
      { key: "tuner", label: "GuitarTuna instrument tuner", detail: "Headstock pitch detector with reference tones." },
    ],
  },
];

const NAV_ITEMS: { key: keyof AppSettings["navigation"]; label: string; detail: string }[] = [
  { key: "library", label: "Library (Home)", detail: "Saved songs library screen at /." },
  { key: "analyze", label: "Analyze Song", detail: "Link import, mic recording & upload at /analyze." },
  { key: "chords", label: "Chord Library", detail: "Interactive chord browser at /chords." },
  { key: "create", label: "Create Music Studio", detail: "Multi-track DAW composer at /create." },
  { key: "live", label: "Live Mic Mode", detail: "Real-time chord tracker at /live." },
  { key: "tuner", label: "Instrument Tuner", detail: "GuitarTuna-style tuner at /tuner." },
];

const PRIMARY_SWATCHES = ["#eeb64a", "#38bdf8", "#34d399", "#f472b6", "#a78bfa", "#fb7185"];
const ACCENT_SWATCHES = ["#4bbdb4", "#fbbf24", "#60a5fa", "#4ade80", "#f97316", "#c084fc"];

function getApiBase(): string {
  try {
    const custom = localStorage.getItem(ADMIN_API_KEY);
    if (custom && custom.trim()) {
      const check = validateBackendUrl(custom);
      if (check.ok) return check.url;
      localStorage.removeItem(ADMIN_API_KEY);
    }
  } catch {
    // Ignore storage errors
  }
  const envUrl = String(import.meta.env["VITE_BACKEND_URL"] || "").trim();
  if (envUrl) {
    const check = validateBackendUrl(envUrl);
    if (check.ok) return check.url;
  }
  if (isNativePlatform()) {
    return getBackendBaseUrl().replace(/\/+$/, "");
  }
  return "";
}

function getAppHref(): string {
  if (typeof window === "undefined") return "/";
  if (window.location.port === "5174") {
    return `${window.location.protocol}//${window.location.hostname}:5173/`;
  }
  return "/";
}

function readHashPage(): AdminPageId {
  if (typeof window === "undefined") return "overview";
  const raw = window.location.hash.replace(/^#\/?/, "").trim();
  const match = PAGES.find((p) => p.id === raw);
  return match ? match.id : "overview";
}

function formatUptime(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = Math.floor(secs % 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function adminFetch(path: string, init?: RequestInit): Promise<Response> {
  const base = getApiBase();
  return fetch(`${base}${path}`, init);
}

async function adminRequest<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const response = await adminFetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      Authorization: `Bearer ${token}`,
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { detail?: string };
    throw new Error(body.detail ?? `Request failed (${response.status})`);
  }
  return (await response.json()) as T;
}

function AdminApp() {
  const [token, setToken] = useState(() => {
    scrubLegacyAdminCreds();
    try {
      return sessionStorage.getItem(ADMIN_TOKEN_KEY) || "";
    } catch {
      return "";
    }
  });
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  const [page, setPage] = useState<AdminPageId>(() => readHashPage());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [savedSnapshot, setSavedSnapshot] = useState<string>(JSON.stringify(DEFAULT_APP_SETTINGS));
  const [health, setHealth] = useState<HealthReport | null>(null);
  const [overview, setOverview] = useState<OverviewReport | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [cacheInfo, setCacheInfo] = useState<CacheReport | null>(null);

  const [jsonDraft, setJsonDraft] = useState(() => JSON.stringify(DEFAULT_APP_SETTINGS, null, 2));
  const [jsonError, setJsonError] = useState("");
  const fileImportRef = useRef<HTMLInputElement>(null);

  const [newUserId, setNewUserId] = useState("");
  const [newUserPass, setNewUserPass] = useState("");
  const [newUserRole, setNewUserRole] = useState<"user" | "admin">("user");
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPass, setResetPass] = useState("");

  const [busy, setBusy] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [serverInput, setServerInput] = useState(() => getApiBase());

  const isDirty = useMemo(() => JSON.stringify(settings) !== savedSnapshot, [settings, savedSnapshot]);
  const currentMeta = useMemo(() => PAGES.find((p) => p.id === page) ?? PAGES[0]!, [page]);

  // Hash-based page routing
  useEffect(() => {
    const onHash = () => setPage(readHashPage());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Warn before closing tab with unsaved settings edits
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  function navigate(target: AdminPageId) {
    setPage(target);
    setMobileMenuOpen(false);
    setError("");
    setMessage("");
    window.location.hash = `#/${target}`;
    if (target === "advanced") {
      setJsonDraft(JSON.stringify(settings, null, 2));
      setJsonError("");
    }
  }

  // Restore session if token cached in sessionStorage
  useEffect(() => {
    if (!token) {
      setAuthReady(true);
      return;
    }
    void loadAll(token).finally(() => setAuthReady(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadAll(tokenToUse: string) {
    setBusy(true);
    setError("");
    try {
      const [config, ov, usr, cache] = await Promise.all([
        adminRequest<Partial<AppSettings>>("/api/admin/settings", tokenToUse),
        adminRequest<OverviewReport>("/api/admin/overview", tokenToUse),
        adminRequest<{ users: AdminUserRow[] }>("/api/admin/users", tokenToUse),
        adminRequest<CacheReport>("/api/admin/cache", tokenToUse),
      ]);
      // Only persist and enter the console AFTER the server validates the admin token.
      setToken(tokenToUse);
      try {
        sessionStorage.setItem(ADMIN_TOKEN_KEY, tokenToUse);
      } catch {
        // ignore
      }
      const merged = mergeAppSettings(config);
      setSettings(merged);
      setSavedSnapshot(JSON.stringify(merged));
      setJsonDraft(JSON.stringify(merged, null, 2));
      setOverview(ov);
      setUsers(usr.users);
      setCacheInfo(cache);
      // Fetch health checks in parallel without stalling initial render
      void adminRequest<HealthReport>("/api/admin/health", tokenToUse)
        .then((report) => setHealth(report))
        .catch(() => {
          // keep last known health state
        });
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : "Could not connect to the admin API.";
      setError(msg);
      if (msg.includes("401") || msg.includes("403") || msg.toLowerCase().includes("sign in")) {
        try {
          sessionStorage.removeItem(ADMIN_TOKEN_KEY);
        } catch {
          // ignore
        }
        setToken("");
      }
    } finally {
      setBusy(false);
    }
  }

  async function refreshUsersAndOverview() {
    if (!token) return;
    try {
      const [ov, usr, cache] = await Promise.all([
        adminRequest<OverviewReport>("/api/admin/overview", token),
        adminRequest<{ users: AdminUserRow[] }>("/api/admin/users", token),
        adminRequest<CacheReport>("/api/admin/cache", token),
      ]);
      setOverview(ov);
      setUsers(usr.users);
      setCacheInfo(cache);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Failed to refresh data.");
    }
  }

  async function signIn(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await adminFetch("/api/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        token?: string;
        detail?: string;
      };
      if (!response.ok || !result.token) {
        throw new Error(result.detail ?? "Username or password is incorrect.");
      }
      scrubLegacyAdminCreds();
      setPassword("");
      await loadAll(result.token);
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : "Could not sign in.";
      const lower = msg.toLowerCase();
      if (
        lower.includes("failed to fetch") ||
        lower.includes("networkerror") ||
        lower.includes("network request failed")
      ) {
        const target = getApiBase() || "same-origin (/api)";
        setError(
          `Cannot reach backend API (${target}). Verify the backend server is running or update the Server URL below.`,
        );
        setShowServerConfig(true);
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  async function saveSettings(next?: AppSettings) {
    const payload = next ?? settings;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const saved = await adminRequest<Partial<AppSettings>>("/api/admin/settings", token, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      const merged = mergeAppSettings(saved);
      setSettings(merged);
      setSavedSnapshot(JSON.stringify(merged));
      setJsonDraft(JSON.stringify(merged, null, 2));
      setMessage("Saved! Changes are immediately live across the app.");
      // Refresh overview/health to reflect new limits/flags
      const [report, ov] = await Promise.all([
        adminRequest<HealthReport>("/api/admin/health", token),
        adminRequest<OverviewReport>("/api/admin/overview", token),
      ]);
      setHealth(report);
      setOverview(ov);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save settings.");
    } finally {
      setBusy(false);
    }
  }

  async function resetToDefaults() {
    if (!window.confirm("Reset all ChordLab app settings back to factory defaults?")) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const saved = await adminRequest<Partial<AppSettings>>("/api/admin/settings/reset", token, {
        method: "POST",
      });
      const merged = mergeAppSettings(saved);
      setSettings(merged);
      setSavedSnapshot(JSON.stringify(merged));
      setJsonDraft(JSON.stringify(merged, null, 2));
      setMessage("Reset all settings back to factory defaults.");
      await refreshUsersAndOverview();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Reset failed.");
    } finally {
      setBusy(false);
    }
  }

  async function clearCache() {
    if (!window.confirm("Delete all cached downloaded audio files on the server?")) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await adminRequest<{ removed: number; freed_mb: number }>(
        "/api/admin/cache",
        token,
        { method: "DELETE" },
      );
      setMessage(`Cleared ${res.removed} cached audio file(s), freed ${res.freed_mb} MB.`);
      await refreshUsersAndOverview();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not clear cache.");
    } finally {
      setBusy(false);
    }
  }

  async function createAccount(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await adminRequest("/api/admin/users", token, {
        method: "POST",
        body: JSON.stringify({
          identifier: newUserId.trim(),
          password: newUserPass,
          role: newUserRole,
        }),
      });
      setNewUserId("");
      setNewUserPass("");
      setNewUserRole("user");
      setMessage("Account created successfully.");
      await refreshUsersAndOverview();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create account.");
    } finally {
      setBusy(false);
    }
  }

  async function updateRole(user: AdminUserRow) {
    const nextRole = user.role === "admin" ? "user" : "admin";
    const label = user.email || user.username || user.id;
    if (!window.confirm(`Change role of "${label}" to ${nextRole.toUpperCase()}? Their active sessions will be revoked.`)) {
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await adminRequest(`/api/admin/users/${user.id}`, token, {
        method: "PATCH",
        body: JSON.stringify({ role: nextRole }),
      });
      setMessage(`Updated role to ${nextRole}.`);
      await refreshUsersAndOverview();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not change role.");
    } finally {
      setBusy(false);
    }
  }

  async function submitResetPassword(userId: string) {
    if (resetPass.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await adminRequest(`/api/admin/users/${userId}`, token, {
        method: "PATCH",
        body: JSON.stringify({ password: resetPass }),
      });
      setResetTargetId(null);
      setResetPass("");
      setMessage("Password updated.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not reset password.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeSessions(userId: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await adminRequest<{ revoked: number }>(
        `/api/admin/users/${userId}/revoke-sessions`,
        token,
        { method: "POST" },
      );
      setMessage(`Revoked ${res.revoked} active session(s).`);
      await refreshUsersAndOverview();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not revoke sessions.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteAccount(userId: string) {
    if (!window.confirm("Permanently delete this user account and revoke all of its sessions?")) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await adminRequest(`/api/admin/users/${userId}`, token, { method: "DELETE" });
      setMessage("Account deleted.");
      await refreshUsersAndOverview();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete account.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (token) {
      try {
        await adminRequest("/api/auth/logout", token, { method: "POST" });
      } catch {
        // ignore
      }
    }
    try {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    } catch {
      // ignore
    }
    setToken("");
    setHealth(null);
    setOverview(null);
    setError("");
    setMessage("");
  }

  function exportSettings() {
    const blob = new Blob([JSON.stringify(settings, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "chordlab-settings.json";
    a.click();
    URL.revokeObjectURL(url);
    setMessage("Exported chordlab-settings.json.");
  }

  function applyJsonDraft() {
    try {
      const parsed = JSON.parse(jsonDraft) as Partial<AppSettings>;
      const merged = mergeAppSettings(parsed);
      setSettings(merged);
      setJsonError("");
      void saveSettings(merged);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : "Invalid JSON.");
    }
  }

  function patch<K extends keyof AppSettings>(section: K, update: Partial<AppSettings[K]>) {
    setSettings((prev) => ({
      ...prev,
      [section]: { ...prev[section], ...update },
    }));
  }

  if (!token) {
    return (
      <main className="admin-login min-h-screen px-5 py-10">
        <form onSubmit={signIn} className="admin-login-panel mx-auto mt-[8vh] max-w-md p-7 sm:p-9">
          <div className="admin-mark mb-7 flex size-12 items-center justify-center rounded-xl">
            <ShieldCheck className="size-6" />
          </div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
            ChordLab Control
          </p>
          <h1 className="mt-2 text-2xl font-bold">Administrator sign in</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Manage features, theme, page copy, AI limits, cache &amp; accounts.
          </p>

          <label htmlFor="admin-username" className="mt-6 block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Username
          </label>
          <div className="relative mt-1.5">
            <KeyRound className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              id="admin-username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              className="admin-input w-full pl-10"
              required
            />
          </div>

          <label htmlFor="admin-password" className="mt-4 block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Password
          </label>
          <input
            id="admin-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="admin-input mt-1.5 w-full"
            required
          />

          {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
          {message && !error && <p className="mt-3 text-sm text-primary">{message}</p>}

          <button type="submit" disabled={busy || !authReady} className="admin-primary mt-5 w-full">
            {busy ? "Signing in…" : "Sign in"}
          </button>

          <div className="mt-4 space-y-2">
            <button
              type="button"
              onClick={() => setShowServerConfig((open) => !open)}
              className="w-full text-center text-xs text-muted-foreground transition hover:text-foreground"
            >
              API: {getApiBase() || "Same-origin (auto)"} ·{" "}
              <span className="underline">{showServerConfig ? "Hide" : "Change server"}</span>
            </button>
            {showServerConfig && (
              <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3 text-xs">
                <label htmlFor="admin-server-url" className="block font-medium">
                  Backend Server URL (blank = auto same-origin)
                </label>
                <div className="flex gap-2">
                  <input
                    id="admin-server-url"
                    type="text"
                    placeholder="Same-origin or https://api.example.com"
                    value={serverInput}
                    onChange={(event) => setServerInput(event.target.value)}
                    className="admin-input min-w-0 flex-1 font-mono text-xs"
                  />
                  <button
                    type="button"
                    className="admin-quiet shrink-0"
                    onClick={() => {
                      const check = validateBackendUrl(serverInput);
                      if (!check.ok) {
                        setError(check.error);
                        return;
                      }
                      try {
                        if (check.url) localStorage.setItem(ADMIN_API_KEY, check.url);
                        else localStorage.removeItem(ADMIN_API_KEY);
                      } catch {
                        // ignore storage errors
                      }
                      setServerInput(check.url);
                      setError("");
                      setMessage(check.url ? `API set to ${check.url}` : "API reset to auto (same-origin)");
                    }}
                  >
                    Save
                  </button>
                </div>
                <div className="flex flex-wrap gap-3 text-[11px]">
                  <button
                    type="button"
                    className="text-primary underline"
                    onClick={() => {
                      setServerInput("");
                      try {
                        localStorage.removeItem(ADMIN_API_KEY);
                      } catch {
                        // ignore storage errors
                      }
                      setError("");
                    }}
                  >
                    Auto (same-origin)
                  </button>
                  {!import.meta.env.PROD && (
                    <button
                      type="button"
                      className="text-muted-foreground underline hover:text-foreground"
                      onClick={() => {
                        setServerInput("http://localhost:8000");
                        try {
                          localStorage.setItem(ADMIN_API_KEY, "http://localhost:8000");
                        } catch {
                          // ignore storage errors
                        }
                        setError("");
                      }}
                    >
                      Local dev (localhost:8000)
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="mt-5 text-center">
            <a href={getAppHref()} className="text-xs text-muted-foreground underline transition hover:text-foreground">
              ← Back to ChordLab App
            </a>
          </div>
        </form>
      </main>
    );
  }

  return (
    <div className="admin-shell min-h-screen px-3 py-4 sm:px-6 sm:py-6">
      <div className="mx-auto flex max-w-7xl flex-col gap-5 lg:flex-row">
        {/* Mobile Header & Drawer Toggle */}
        <div className="flex items-center justify-between lg:hidden">
          <div className="flex items-center gap-2.5">
            <div className="admin-mark flex size-9 items-center justify-center rounded-lg">
              <ShieldCheck className="size-5" />
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-primary">ChordLab Admin</p>
              <p className="text-sm font-semibold">{currentMeta.label}</p>
            </div>
          </div>
          <button
            type="button"
            className="admin-quiet"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X className="size-4" /> : <Menu className="size-4" />}
            Pages
          </button>
        </div>

        {/* Sidebar Navigation */}
        <aside
          className={`admin-sidebar w-full shrink-0 p-3 lg:sticky lg:top-6 lg:block lg:h-[calc(100vh-3rem)] lg:w-64 lg:overflow-y-auto ${
            mobileMenuOpen ? "block" : "hidden"
          }`}
        >
          <div className="mb-4 hidden items-center gap-3 px-2 pt-1 lg:flex">
            <div className="admin-mark flex size-9 items-center justify-center rounded-xl">
              <ShieldCheck className="size-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary">
                ChordLab Admin
              </p>
              <p className="truncate text-sm font-semibold">{settings.appearance.app_name}</p>
            </div>
          </div>

          <nav className="space-y-1">
            {PAGES.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                data-active={page === id}
                onClick={() => navigate(id)}
                className="admin-nav-btn"
              >
                <Icon className="size-4 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </nav>

          <div className="mt-5 space-y-2 border-t border-border pt-4">
            <a href={getAppHref()} className="admin-quiet w-full justify-start">
              <ArrowLeft className="size-4" />
              Back to App
            </a>
            <button type="button" onClick={() => void signOut()} className="admin-danger w-full justify-start">
              <LogOut className="size-4" />
              Sign out
            </button>
          </div>
        </aside>

        {/* Main Workspace */}
        <main className="min-w-0 flex-1 space-y-5 pb-12">
          {/* Top Action Bar */}
          <header className="admin-card flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold">{currentMeta.label}</h1>
                {isDirty && (
                  <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                    Unsaved changes
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">{currentMeta.subtitle}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="admin-quiet"
                disabled={busy}
                onClick={() => void loadAll(token)}
              >
                <RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} />
                Refresh
              </button>
              <button
                type="button"
                className="admin-primary"
                disabled={busy}
                onClick={() => void saveSettings()}
              >
                <Save className="size-4" />
                {busy ? "Saving…" : "Save all changes"}
              </button>
            </div>
          </header>

          {/* Status Feedback Banner */}
          {error && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-destructive/50 bg-destructive/15 px-4 py-3 text-sm text-rose-200">
              <span className="flex items-center gap-2">
                <AlertTriangle className="size-4 shrink-0" />
                {error}
              </span>
              <button type="button" onClick={() => setError("")} aria-label="Dismiss error">
                <X className="size-4" />
              </button>
            </div>
          )}
          {message && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-sm text-emerald-200">
              <span className="flex items-center gap-2">
                <Check className="size-4 shrink-0" />
                {message}
              </span>
              <button type="button" onClick={() => setMessage("")} aria-label="Dismiss message">
                <X className="size-4" />
              </button>
            </div>
          )}

          {/* ============ PAGE 1: OVERVIEW ============ */}
          {page === "overview" && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiCard
                  label="Total Accounts"
                  value={overview ? String(overview.accounts.total) : "—"}
                  detail={overview ? `${overview.accounts.admins} admin · ${overview.accounts.users} user` : "Loading"}
                />
                <KpiCard
                  label="Active Sessions"
                  value={overview ? String(overview.active_sessions) : "—"}
                  detail="Live signed-in tokens"
                />
                <KpiCard
                  label="Audio Cache"
                  value={overview ? `${overview.cache.size_mb} MB` : "—"}
                  detail={overview ? `${overview.cache.files} cached tracks` : "Loading"}
                />
                <KpiCard
                  label="Features Active"
                  value={overview ? `${overview.features.enabled}/${overview.features.total}` : "—"}
                  detail={overview ? `Uptime ${formatUptime(overview.uptime_seconds)}` : "Loading"}
                />
              </div>

              <section className="admin-card p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-4">
                  <div className="flex items-center gap-2">
                    <Activity className="size-4 text-primary" />
                    <h2 className="text-base font-semibold">Live System Health</h2>
                  </div>
                  <span className="font-mono text-xs text-muted-foreground">
                    API v{overview?.api_version ?? "1.0.0"} · Python {overview?.python_version ?? "—"} · yt-dlp {overview?.ytdlp_version ?? "—"}
                  </span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {(health?.checks ?? []).map((check) => (
                    <div key={check.name} className="admin-health-item flex min-w-0 items-start gap-2.5 p-3">
                      <span
                        className={`mt-1 size-2.5 shrink-0 rounded-full ${
                          check.status === "healthy"
                            ? "bg-emerald-400"
                            : check.status === "degraded"
                              ? "bg-amber-400"
                              : "bg-rose-400"
                        }`}
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">{check.name}</span>
                        <span className="block text-xs text-muted-foreground">{check.detail}</span>
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              <section className="admin-card flex flex-wrap items-center justify-between gap-3 p-5">
                <div>
                  <h2 className="text-base font-semibold">Quick Actions</h2>
                  <p className="text-xs text-muted-foreground">
                    Jump to common maintenance tasks across ChordLab.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="admin-quiet" onClick={() => navigate("appearance")}>
                    <Palette className="size-4" /> Edit Theme
                  </button>
                  <button type="button" className="admin-quiet" onClick={() => navigate("users")}>
                    <Users className="size-4" /> Manage Users
                  </button>
                  <button type="button" className="admin-quiet" onClick={exportSettings}>
                    <Download className="size-4" /> Export Config
                  </button>
                  <button type="button" className="admin-danger" disabled={busy} onClick={() => void clearCache()}>
                    <Trash2 className="size-4" /> Clear Cache
                  </button>
                </div>
              </section>
            </div>
          )}

          {/* ============ PAGE 2: FEATURES ============ */}
          {page === "features" && (
            <div className="space-y-5">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="admin-quiet"
                  onClick={() =>
                    patch("features", {
                      song_analysis: true,
                      tensorflow_analysis: true,
                      local_analysis: true,
                      link_import: true,
                      lyrics_lookup: true,
                      lyric_romanization: true,
                      stem_separation: true,
                      chord_diagrams: true,
                      live_detection: true,
                      tuner: true,
                    })
                  }
                >
                  Enable all core features
                </button>
              </div>
              {FEATURE_GROUPS.map((group) => (
                <section key={group.title} className="admin-card p-5">
                  <SectionHeading title={group.title} detail={group.detail} />
                  <div className="mt-3 divide-y divide-border/70">
                    {group.items.map((item) => (
                      <ToggleRow
                        key={item.key}
                        label={item.label}
                        detail={item.detail}
                        checked={settings.features[item.key]}
                        onChange={(checked) => patch("features", { [item.key]: checked })}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}

          {/* ============ PAGE 3: NAVIGATION & LAYOUT ============ */}
          {page === "navigation" && (
            <div className="grid gap-5 lg:grid-cols-2">
              <section className="admin-card p-5">
                <SectionHeading
                  title="Routes & Navigation Visibility"
                  detail="Toggle which tabs and pages are accessible inside the app."
                />
                <div className="mt-3 divide-y divide-border/70">
                  {NAV_ITEMS.map((item) => (
                    <ToggleRow
                      key={item.key}
                      label={item.label}
                      detail={item.detail}
                      checked={settings.navigation[item.key]}
                      onChange={(checked) => patch("navigation", { [item.key]: checked })}
                    />
                  ))}
                </div>
              </section>

              <div className="space-y-5">
                <section className="admin-card p-5">
                  <SectionHeading
                    title="Home Screen Layout"
                    detail="Control optional sections displayed on the Library screen."
                  />
                  <div className="mt-3 divide-y divide-border/70">
                    <ToggleRow
                      label="Quick action buttons"
                      detail="Analyze, Create, Live Mic & Tuner shortcut grid."
                      checked={settings.layout.show_quick_actions}
                      onChange={(checked) => patch("layout", { show_quick_actions: checked })}
                    />
                    <ToggleRow
                      label="Song search bar"
                      detail="Filter saved songs by title or artist."
                      checked={settings.layout.show_song_search}
                      onChange={(checked) => patch("layout", { show_song_search: checked })}
                    />
                    <ToggleRow
                      label="Startup welcome screen"
                      detail="Animated brand splash when launching the app."
                      checked={settings.appearance.welcome_enabled}
                      onChange={(checked) => patch("appearance", { welcome_enabled: checked })}
                    />
                  </div>
                </section>

                <section className="admin-card border-amber-500/40 p-5">
                  <SectionHeading
                    title="Maintenance Mode"
                    detail="Temporarily lock non-admin users behind a maintenance notice."
                  />
                  <div className="mt-3 space-y-3">
                    <ToggleRow
                      label="Enable maintenance lock"
                      detail="Admins can still sign in and manage everything."
                      checked={settings.content.maintenance_mode}
                      onChange={(checked) => patch("content", { maintenance_mode: checked })}
                    />
                    <TextAreaField
                      label="Maintenance message"
                      value={settings.content.maintenance_message}
                      maxLength={280}
                      onChange={(val) => patch("content", { maintenance_message: val })}
                    />
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* ============ PAGE 4: APPEARANCE & THEME ============ */}
          {page === "appearance" && (
            <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
              <div className="space-y-5">
                <section className="admin-card p-5">
                  <SectionHeading
                    title="Surface Theme Preset"
                    detail="Instantly change background, card, and border palette across ChordLab."
                  />
                  <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {THEME_PRESETS.map((preset) => {
                      const active = settings.appearance.theme_preset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => patch("appearance", { theme_preset: preset.id as ThemePresetId })}
                          className={`flex flex-col items-start gap-2 rounded-xl border p-3 text-left transition ${
                            active
                              ? "border-primary bg-primary/10 ring-1 ring-primary/40"
                              : "border-border bg-background/50 hover:border-primary/40"
                          }`}
                        >
                          <div className="flex w-full items-center gap-1.5">
                            <span className="h-4 flex-1 rounded" style={{ background: preset.background }} />
                            <span className="h-4 flex-1 rounded" style={{ background: preset.surface }} />
                            <span className="h-4 flex-1 rounded" style={{ background: preset.surface2 }} />
                          </div>
                          <div>
                            <p className="text-xs font-semibold">{preset.label}</p>
                            <p className="text-[11px] text-muted-foreground">{preset.description}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="admin-card space-y-4 p-5">
                  <SectionHeading
                    title="Brand Colors & Corner Radius"
                    detail="Applied live to buttons, active chords, meters, and cards."
                  />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <ColorField
                      label="Primary color"
                      value={settings.appearance.primary_color}
                      swatches={PRIMARY_SWATCHES}
                      onChange={(val) => patch("appearance", { primary_color: val })}
                    />
                    <ColorField
                      label="Accent color"
                      value={settings.appearance.accent_color}
                      swatches={ACCENT_SWATCHES}
                      onChange={(val) => patch("appearance", { accent_color: val })}
                    />
                  </div>
                  <label className="block text-xs font-semibold text-muted-foreground">
                    Card corner radius: <span className="font-mono text-foreground">{settings.appearance.border_radius}rem</span>
                    <input
                      type="range"
                      min={0.25}
                      max={1.5}
                      step={0.05}
                      value={settings.appearance.border_radius}
                      onChange={(e) => patch("appearance", { border_radius: Number(e.target.value) })}
                      className="mt-2 w-full accent-[var(--primary)]"
                    />
                  </label>
                </section>

                <section className="admin-card space-y-3 p-5">
                  <SectionHeading title="Branding & Home Copy" detail="Shown on the Library & Welcome screens." />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <TextField
                      label="App name"
                      value={settings.appearance.app_name}
                      maxLength={40}
                      onChange={(v) => patch("appearance", { app_name: v })}
                    />
                    <TextField
                      label="Home title"
                      value={settings.appearance.home_title}
                      maxLength={80}
                      onChange={(v) => patch("appearance", { home_title: v })}
                    />
                  </div>
                  <TextField
                    label="Home description"
                    value={settings.appearance.home_description}
                    maxLength={240}
                    onChange={(v) => patch("appearance", { home_description: v })}
                  />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <TextField
                      label="Empty library title"
                      value={settings.appearance.empty_title}
                      maxLength={80}
                      onChange={(v) => patch("appearance", { empty_title: v })}
                    />
                    <TextField
                      label="Welcome screen title"
                      value={settings.appearance.welcome_title}
                      maxLength={40}
                      onChange={(v) => patch("appearance", { welcome_title: v })}
                    />
                  </div>
                  <TextField
                    label="Empty library description"
                    value={settings.appearance.empty_description}
                    maxLength={240}
                    onChange={(v) => patch("appearance", { empty_description: v })}
                  />
                  <TextField
                    label="Welcome screen subtitle"
                    value={settings.appearance.welcome_subtitle}
                    maxLength={120}
                    onChange={(v) => patch("appearance", { welcome_subtitle: v })}
                  />
                </section>
              </div>

              {/* Live Mobile App Preview */}
              <div className="xl:sticky xl:top-6 xl:self-start">
                <section className="admin-card p-4">
                  <p className="mb-3 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Live Mobile Preview
                  </p>
                  {(() => {
                    const tp =
                      THEME_PRESETS.find((p) => p.id === settings.appearance.theme_preset) ?? THEME_PRESETS[0]!;
                    return (
                      <div
                        className="overflow-hidden border p-4 shadow-2xl"
                        style={{
                          background: tp.background,
                          borderColor: tp.border,
                          borderRadius: `${Math.min(1.5, settings.appearance.border_radius + 0.35)}rem`,
                        }}
                      >
                        <div className="mb-4 flex items-center justify-between border-b pb-2.5" style={{ borderColor: tp.border }}>
                          <span className="flex items-center gap-2 text-sm font-bold text-white">
                            <span
                              className="flex size-6 items-center justify-center rounded-md"
                              style={{ background: settings.appearance.primary_color, color: "#111" }}
                            >
                              <Music2 className="size-3.5" />
                            </span>
                            {settings.appearance.app_name || "ChordLab"}
                          </span>
                          <span
                            className="rounded px-1.5 py-0.5 text-[9px] font-bold"
                            style={{ background: `${settings.appearance.accent_color}33`, color: settings.appearance.accent_color }}
                          >
                            LIVE
                          </span>
                        </div>
                        <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: settings.appearance.primary_color }}>
                          {settings.appearance.app_name}
                        </p>
                        <h3 className="mt-1 text-xl font-bold text-white">
                          {settings.appearance.home_title}
                        </h3>
                        <p className="mt-1 text-xs text-zinc-400">
                          {settings.appearance.home_description}
                        </p>
                        {settings.content.announcement_enabled && settings.content.announcement_text && (
                          <div
                            className="mt-3 border px-2.5 py-1.5 text-[10px] font-medium text-white"
                            style={{
                              borderRadius: `${settings.appearance.border_radius * 0.7}rem`,
                              borderColor: settings.appearance.accent_color,
                              background: `${settings.appearance.accent_color}22`,
                            }}
                          >
                            {settings.content.announcement_text}
                          </div>
                        )}
                        <div
                          className="mt-4 border p-4 text-center"
                          style={{
                            background: tp.surface,
                            borderColor: tp.border,
                            borderRadius: `${settings.appearance.border_radius}rem`,
                          }}
                        >
                          <p className="text-xs font-semibold text-white">{settings.appearance.empty_title}</p>
                          <p className="mt-1 text-[11px] text-zinc-400">{settings.appearance.empty_description}</p>
                          <div
                            className="mt-3 inline-block px-3 py-1.5 text-[11px] font-bold text-black"
                            style={{
                              background: settings.appearance.primary_color,
                              borderRadius: `${settings.appearance.border_radius * 0.65}rem`,
                            }}
                          >
                            Analyze your first song
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </section>
              </div>
            </div>
          )}

          {/* ============ PAGE 5: CONTENT & BANNERS ============ */}
          {page === "content" && (
            <div className="space-y-5">
              <section className="admin-card space-y-3 p-5">
                <SectionHeading
                  title="Global Announcement Banner"
                  detail="Display a top banner across the user app for updates, tips, or notices."
                />
                <ToggleRow
                  label="Show announcement banner"
                  checked={settings.content.announcement_enabled}
                  onChange={(checked) => patch("content", { announcement_enabled: checked })}
                />
                <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
                  <label className="block text-xs font-semibold text-muted-foreground">
                    Banner style
                    <select
                      className="admin-select mt-1.5 w-full"
                      value={settings.content.announcement_level}
                      onChange={(e) =>
                        patch("content", {
                          announcement_level: e.target.value as "info" | "warning" | "success",
                        })
                      }
                    >
                      <option value="info">Info (Primary)</option>
                      <option value="warning">Warning (Amber)</option>
                      <option value="success">Success (Green)</option>
                    </select>
                  </label>
                  <TextField
                    label="Banner text"
                    value={settings.content.announcement_text}
                    maxLength={240}
                    onChange={(v) => patch("content", { announcement_text: v })}
                  />
                </div>
              </section>

              <section className="admin-card space-y-4 p-5">
                <SectionHeading
                  title="Page Titles & Descriptions"
                  detail="Customize headings across every screen in the ChordLab app."
                />
                <div className="grid gap-4 md:grid-cols-2">
                  <TextField
                    label="Analyze page title"
                    value={settings.content.analyze_title}
                    maxLength={80}
                    onChange={(v) => patch("content", { analyze_title: v })}
                  />
                  <TextField
                    label="Live chords title"
                    value={settings.content.live_title}
                    maxLength={80}
                    onChange={(v) => patch("content", { live_title: v })}
                  />
                  <TextAreaField
                    label="Analyze page description"
                    value={settings.content.analyze_description}
                    maxLength={280}
                    onChange={(v) => patch("content", { analyze_description: v })}
                  />
                  <TextAreaField
                    label="Live chords description"
                    value={settings.content.live_description}
                    maxLength={240}
                    onChange={(v) => patch("content", { live_description: v })}
                  />
                  <TextField
                    label="Chord library title"
                    value={settings.content.chords_title}
                    maxLength={80}
                    onChange={(v) => patch("content", { chords_title: v })}
                  />
                  <TextField
                    label="Tuner page title"
                    value={settings.content.tuner_title}
                    maxLength={80}
                    onChange={(v) => patch("content", { tuner_title: v })}
                  />
                  <TextAreaField
                    label="Chord library description"
                    value={settings.content.chords_description}
                    maxLength={240}
                    onChange={(v) => patch("content", { chords_description: v })}
                  />
                  <TextAreaField
                    label="Tuner page description"
                    value={settings.content.tuner_description}
                    maxLength={240}
                    onChange={(v) => patch("content", { tuner_description: v })}
                  />
                  <TextField
                    label="Settings page title"
                    value={settings.content.settings_title}
                    maxLength={80}
                    onChange={(v) => patch("content", { settings_title: v })}
                  />
                  <TextField
                    label="Settings page description"
                    value={settings.content.settings_description}
                    maxLength={240}
                    onChange={(v) => patch("content", { settings_description: v })}
                  />
                </div>
              </section>
            </div>
          )}

          {/* ============ PAGE 6: APP DEFAULTS ============ */}
          {page === "defaults" && (
            <section className="admin-card space-y-4 p-5">
              <SectionHeading
                title="Default User Preferences"
                detail="Initial engine, language, chord & GuitarTuna tuner settings for all users."
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField
                  label="Default analysis engine"
                  value={settings.defaults.analysis_engine}
                  onChange={(v) => patch("defaults", { analysis_engine: v as "tensorflow" | "local" })}
                  options={[
                    { value: "tensorflow", label: "TensorFlow Neural Model (API)" },
                    { value: "local", label: "On-device (Offline)" },
                  ]}
                />
                <SelectField
                  label="Default ACR musical language"
                  value={settings.defaults.acr_language}
                  onChange={(v) =>
                    patch("defaults", { acr_language: v as "auto" | "english" | "hindi" | "tamil" })
                  }
                  options={[
                    { value: "auto", label: "Auto detect" },
                    { value: "english", label: "English" },
                    { value: "hindi", label: "Hindi / Bollywood" },
                    { value: "tamil", label: "Tamil / Kollywood" },
                  ]}
                />
                <SelectField
                  label="Default transliteration style"
                  value={settings.defaults.romanization_style}
                  onChange={(v) =>
                    patch("defaults", {
                      romanization_style: v as "auto" | "hinglish" | "tanglish" | "english",
                    })
                  }
                  options={[
                    { value: "auto", label: "Auto detect" },
                    { value: "hinglish", label: "Hinglish" },
                    { value: "tanglish", label: "Tanglish" },
                    { value: "english", label: "None / Original" },
                  ]}
                />
                <SelectField
                  label="Default GuitarTuna tuning"
                  value={settings.defaults.tuner_instrument}
                  onChange={(v) => patch("defaults", { tuner_instrument: v })}
                  options={[
                    { value: "guitar_standard", label: "Guitar · Standard (E A D G B E)" },
                    { value: "guitar_drop_d", label: "Guitar · Drop D" },
                    { value: "guitar_eb", label: "Guitar · Half-Step Down" },
                    { value: "guitar_open_g", label: "Guitar · Open G" },
                    { value: "ukulele_standard", label: "Ukulele · Standard" },
                    { value: "bass_4", label: "Bass · 4-String" },
                    { value: "violin", label: "Violin / Mandolin" },
                    { value: "chromatic", label: "Chromatic" },
                  ]}
                />
                <NumberField
                  label="Default A4 calibration (Hz)"
                  min={430}
                  max={450}
                  value={settings.defaults.tuner_a4_hz}
                  onChange={(v) => patch("defaults", { tuner_a4_hz: v })}
                />
                <SelectField
                  label="Default chord diagram instrument"
                  value={settings.defaults.default_instrument}
                  onChange={(v) => patch("defaults", { default_instrument: v })}
                  options={[
                    { value: "guitar", label: "Guitar" },
                    { value: "ukulele", label: "Ukulele" },
                    { value: "piano", label: "Piano" },
                    { value: "bass", label: "Bass" },
                    { value: "banjo", label: "Banjo" },
                    { value: "mandolin", label: "Mandolin" },
                  ]}
                />
              </div>
              <ToggleRow
                label="Use flats (♭) by default on chord sheets"
                detail="Shows Bb, Eb, Ab instead of A#, D#, G# when opening songs."
                checked={settings.defaults.default_use_flats}
                onChange={(checked) => patch("defaults", { default_use_flats: checked })}
              />
            </section>
          )}

          {/* ============ PAGE 7: AI MODELS & CACHE ============ */}
          {page === "models" && (
            <div className="space-y-5">
              <section className="admin-card space-y-4 p-5">
                <SectionHeading
                  title="AI Model & Backend Limits"
                  detail="These limits are enforced live on the FastAPI server."
                />
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <TextField
                    label="Primary Gemini lyrics model"
                    value={settings.limits.gemini_model}
                    maxLength={80}
                    onChange={(v) => patch("limits", { gemini_model: v })}
                  />
                  <NumberField
                    label="Max analysis upload (MB)"
                    min={5}
                    max={100}
                    value={settings.limits.max_analysis_mb}
                    onChange={(v) => patch("limits", { max_analysis_mb: v })}
                  />
                  <NumberField
                    label="Max stem separation upload (MB)"
                    min={10}
                    max={200}
                    value={settings.limits.max_separation_mb}
                    onChange={(v) => patch("limits", { max_separation_mb: v })}
                  />
                  <NumberField
                    label="Max link duration (seconds)"
                    min={60}
                    max={3600}
                    value={settings.limits.max_link_duration_seconds}
                    onChange={(v) => patch("limits", { max_link_duration_seconds: v })}
                  />
                  <NumberField
                    label="Demucs timeout (seconds)"
                    min={15}
                    max={180}
                    value={settings.limits.demucs_timeout_seconds}
                    onChange={(v) => patch("limits", { demucs_timeout_seconds: v })}
                  />
                </div>
              </section>

              <section className="admin-card space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <HardDrive className="size-4 text-primary" />
                    <div>
                      <h2 className="text-base font-semibold">Audio Cache Storage</h2>
                      <p className="text-xs text-muted-foreground">
                        {cacheInfo ? `${cacheInfo.count} file(s) · ${cacheInfo.size_mb} MB used` : "Loading…"}
                      </p>
                    </div>
                  </div>
                  <button type="button" className="admin-danger" disabled={busy || !cacheInfo?.count} onClick={() => void clearCache()}>
                    <Trash2 className="size-4" /> Clear all cached audio
                  </button>
                </div>

                {cacheInfo && cacheInfo.files.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border text-muted-foreground">
                        <tr>
                          <th className="py-2 pr-3 font-medium">File</th>
                          <th className="py-2 pr-3 font-medium">Size</th>
                          <th className="py-2 font-medium">Modified</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60 font-mono">
                        {cacheInfo.files.map((f) => (
                          <tr key={f.name}>
                            <td className="py-2 pr-3">{f.name}</td>
                            <td className="py-2 pr-3 text-muted-foreground">{formatBytes(f.size_bytes)}</td>
                            <td className="py-2 text-muted-foreground">
                              {new Date(f.modified_at * 1000).toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">No cached downloaded tracks on disk.</p>
                )}
              </section>
            </div>
          )}

          {/* ============ PAGE 8: USERS & SESSIONS ============ */}
          {page === "users" && (
            <div className="space-y-5">
              <section className="admin-card p-5">
                <SectionHeading
                  title="Create Account"
                  detail="Provision a new user or administrator account directly in SQLite."
                />
                <form onSubmit={createAccount} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_130px_auto] sm:items-end">
                  <TextField
                    label="Email or Username"
                    value={newUserId}
                    maxLength={254}
                    onChange={setNewUserId}
                    required
                  />
                  <label className="block text-xs font-semibold text-muted-foreground">
                    Password (min 8)
                    <input
                      type="password"
                      minLength={8}
                      required
                      value={newUserPass}
                      onChange={(e) => setNewUserPass(e.target.value)}
                      className="admin-input mt-1.5 w-full"
                    />
                  </label>
                  <SelectField
                    label="Role"
                    value={newUserRole}
                    onChange={(v) => setNewUserRole(v as "user" | "admin")}
                    options={[
                      { value: "user", label: "User" },
                      { value: "admin", label: "Admin" },
                    ]}
                  />
                  <button type="submit" disabled={busy} className="admin-primary">
                    <UserPlus className="size-4" /> Add
                  </button>
                </form>
              </section>

              <section className="admin-card p-5">
                <SectionHeading
                  title={`Accounts (${users.length})`}
                  detail="Reset passwords, revoke active sessions, toggle roles, or delete accounts."
                />
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border text-muted-foreground">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Account</th>
                        <th className="py-2 pr-3 font-medium">Role</th>
                        <th className="py-2 pr-3 font-medium">Sessions</th>
                        <th className="py-2 pr-3 font-medium">Created</th>
                        <th className="py-2 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {users.map((u) => (
                        <tr key={u.id}>
                          <td className="py-2.5 pr-3 font-mono font-medium">
                            {u.email || u.username || u.id}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                u.role === "admin"
                                  ? "bg-primary/20 text-primary"
                                  : "bg-surface-2 text-muted-foreground"
                              }`}
                            >
                              {u.role}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-muted-foreground">{u.active_sessions}</td>
                          <td className="py-2.5 pr-3 text-muted-foreground">{u.created_at ?? "—"}</td>
                          <td className="py-2.5 text-right">
                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                              {resetTargetId === u.id ? (
                                <>
                                  <input
                                    type="password"
                                    placeholder="New password"
                                    value={resetPass}
                                    onChange={(e) => setResetPass(e.target.value)}
                                    className="admin-input min-h-[30px] w-32 px-2 py-1 text-xs"
                                  />
                                  <button
                                    type="button"
                                    className="admin-primary min-h-[30px] px-2 text-[11px]"
                                    onClick={() => void submitResetPassword(u.id)}
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    className="admin-quiet min-h-[30px] px-2 text-[11px]"
                                    onClick={() => {
                                      setResetTargetId(null);
                                      setResetPass("");
                                    }}
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    className="admin-quiet min-h-[30px] px-2 text-[11px]"
                                    onClick={() => setResetTargetId(u.id)}
                                  >
                                    Password
                                  </button>
                                  <button
                                    type="button"
                                    className="admin-quiet min-h-[30px] px-2 text-[11px]"
                                    onClick={() => void updateRole(u)}
                                  >
                                    {u.role === "admin" ? "Demote" : "Make admin"}
                                  </button>
                                  {u.active_sessions > 0 && (
                                    <button
                                      type="button"
                                      className="admin-quiet min-h-[30px] px-2 text-[11px]"
                                      onClick={() => void revokeSessions(u.id)}
                                    >
                                      Revoke
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="admin-danger min-h-[30px] px-2 text-[11px]"
                                    onClick={() => void deleteAccount(u.id)}
                                  >
                                    Delete
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {/* ============ PAGE 9: ADVANCED / JSON ============ */}
          {page === "advanced" && (
            <div className="space-y-5">
              <section className="admin-card space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <SectionHeading
                    title="Raw Configuration JSON"
                    detail="Edit the entire ChordLab configuration directly, export backups, or import a file."
                  />
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className="admin-quiet" onClick={exportSettings}>
                      <Download className="size-4" /> Export
                    </button>
                    <button
                      type="button"
                      className="admin-quiet"
                      onClick={() => fileImportRef.current?.click()}
                    >
                      <Upload className="size-4" /> Import
                    </button>
                    <input
                      ref={fileImportRef}
                      type="file"
                      accept="application/json,.json"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        void file.text().then((txt) => {
                          setJsonDraft(txt);
                          setJsonError("");
                          setMessage("Loaded JSON into editor — click Apply & Save JSON to persist.");
                        });
                      }}
                    />
                    <button
                      type="button"
                      className="admin-danger"
                      disabled={busy}
                      onClick={() => void resetToDefaults()}
                    >
                      <RotateCcw className="size-4" /> Reset Defaults
                    </button>
                  </div>
                </div>
                <textarea
                  value={jsonDraft}
                  onChange={(e) => {
                    setJsonDraft(e.target.value);
                    setJsonError("");
                  }}
                  spellCheck={false}
                  className="admin-textarea min-h-[380px] w-full font-mono text-xs leading-relaxed"
                />
                {jsonError && <p className="text-xs text-destructive">JSON Error: {jsonError}</p>}
                <button type="button" className="admin-primary" disabled={busy} onClick={applyJsonDraft}>
                  <Save className="size-4" /> Apply &amp; Save JSON
                </button>
              </section>

              <section className="admin-card space-y-3 p-5">
                <SectionHeading
                  title="Admin API Endpoint"
                  detail="Leave blank for automatic same-origin routing in web browsers."
                />
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    placeholder="Auto (same-origin)"
                    value={serverInput}
                    onChange={(e) => setServerInput(e.target.value)}
                    className="admin-input min-w-0 flex-1 font-mono text-xs"
                  />
                  <button
                    type="button"
                    className="admin-quiet"
                    onClick={() => {
                      const check = validateBackendUrl(serverInput);
                      if (!check.ok) {
                        setError(check.error);
                        return;
                      }
                      try {
                        if (check.url) localStorage.setItem(ADMIN_API_KEY, check.url);
                        else localStorage.removeItem(ADMIN_API_KEY);
                      } catch {
                        // ignore storage errors
                      }
                      setServerInput(check.url);
                      setError("");
                      setMessage(check.url ? `Saved endpoint: ${check.url}` : "Reset to automatic same-origin endpoint.");
                    }}
                  >
                    Save endpoint
                  </button>
                </div>
              </section>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

function SectionHeading({ title, detail }: { title: string; detail: string }) {
  return (
    <div>
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}

function KpiCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="admin-kpi">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1.5 text-2xl font-bold">{value}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}

function ToggleRow({
  label,
  detail,
  checked,
  onChange,
}: {
  label: string;
  detail?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 py-3">
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        {detail && <span className="mt-0.5 block text-xs text-muted-foreground">{detail}</span>}
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="admin-switch shrink-0"
      />
    </label>
  );
}

function TextField({
  label,
  value,
  maxLength,
  required,
  onChange,
}: {
  label: string;
  value: string;
  maxLength: number;
  required?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block text-xs font-semibold text-muted-foreground">
      {label}
      <input
        value={value}
        maxLength={maxLength}
        required={required}
        onChange={(event) => onChange(event.target.value)}
        className="admin-input mt-1.5 w-full"
      />
    </label>
  );
}

function TextAreaField({
  label,
  value,
  maxLength,
  onChange,
}: {
  label: string;
  value: string;
  maxLength: number;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block text-xs font-semibold text-muted-foreground">
      {label}
      <textarea
        value={value}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        className="admin-textarea mt-1.5 w-full"
      />
    </label>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block text-xs font-semibold text-muted-foreground">
      {label}
      <input
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(event) => {
          const n = Number(event.target.value);
          if (Number.isFinite(n)) onChange(Math.max(min, Math.min(max, Math.round(n))));
        }}
        className="admin-input mt-1.5 w-full font-mono"
      />
    </label>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="block text-xs font-semibold text-muted-foreground">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="admin-select mt-1.5 w-full"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function ColorField({
  label,
  value,
  swatches,
  onChange,
}: {
  label: string;
  value: string;
  swatches: string[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
        <span>{label}</span>
        <span className="font-mono text-foreground">{value}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="color"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="admin-color"
        />
        {swatches.map((hex) => (
          <button
            key={hex}
            type="button"
            title={hex}
            onClick={() => onChange(hex)}
            className={`size-6 rounded-full border transition hover:scale-110 ${
              value.toLowerCase() === hex.toLowerCase() ? "ring-2 ring-white" : "border-white/20"
            }`}
            style={{ backgroundColor: hex }}
          />
        ))}
      </div>
    </div>
  );
}

const adminRoot = document.getElementById("admin-root");
if (!adminRoot) throw new Error("Missing admin root element");
createRoot(adminRoot).render(<AdminApp />);
