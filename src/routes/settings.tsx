import { createFileRoute } from "@tanstack/react-router";

import { useEffect, useState } from "react";

import { toast } from "sonner";

import {

  Activity,

  Check,

  Cpu,

  Download,

  Globe,

  HardDrive,

  Info,

  Layers,

  LogOut,

  Music,

  Radio,

  RotateCcw,

  Save,

  Server,

  Settings as SettingsIcon,

  Shield,
  ShieldCheck,

  Trash2,

  Upload,

  User,

  Volume2,

  Wifi,

} from "lucide-react";



import { Button } from "@/components/ui/button";

import { Input } from "@/components/ui/input";

import { Label } from "@/components/ui/label";

import {

  Select,

  SelectContent,

  SelectItem,

  SelectTrigger,

  SelectValue,

} from "@/components/ui/select";

import { useAuth } from "@/lib/auth";
import { useAppSettings } from "@/lib/app-settings";

import {
  getBackendBaseUrl,
  setBackendBaseUrl,
  validateBackendUrl,
} from "@/lib/backend";

import { clearAudioStore } from "@/lib/audio-store";
import { downloadBackupZip, restoreBackupZipBytes } from "@/lib/backup-zip";
import {
  getLocalSyncRevision,
  listMyShareLinks,
  pullCloudSync,
  pushCloudSync,
  revokeShareLink,
  type ShareSummary,
  type SyncConflictError,
} from "@/lib/sync-client";

import { listSongs, saveSong, type Song } from "@/lib/storage";



export const Route = createFileRoute("/settings")({

  head: () => ({

    meta: [

      { title: "Settings & System Diagnostics — ChordLab" },

      {

        name: "description",

        content: "Configure your ChordLab AI audio models, connection endpoints, audio fidelity and account.",

      },

    ],

  }),

  component: SettingsPage,

});



export function SettingsPage() {

  const auth = useAuth();
  const { settings } = useAppSettings();

  const [serverUrl, setServerUrl] = useState(() => getBackendBaseUrl());

  const [pingStatus, setPingStatus] = useState<"idle" | "testing" | "online" | "offline">("idle");

  const [pingLatency, setPingLatency] = useState<number | null>(null);
  const [serverDiagnostics, setServerDiagnostics] = useState<{
    status?: string;
    version?: string;
    engine?: string;
    features?: string;
  } | null>(null);



  // Audio & Engine preferences (stored in localStorage and consumed by Analyze & WelcomeScreen)

  const [defaultEngine, setDefaultEngine] = useState(() => {

    return localStorage.getItem("chordlab_pref_engine") || settings.defaults.analysis_engine;

  });

  const [defaultLanguage, setDefaultLanguage] = useState(() => {

    return localStorage.getItem("chordlab_pref_language") || settings.defaults.acr_language;

  });

  const [romanizeStyle, setRomanizeStyle] = useState(() => {

    return localStorage.getItem("chordlab_pref_romanize") || settings.defaults.romanization_style;

  });

  const [chimeEnabled, setChimeEnabled] = useState(() => {

    return localStorage.getItem("chordlab_pref_chime") !== "false";

  });



  // Storage Stats & Phase 4 Sync/Share

  const [songCount, setSongCount] = useState(0);
  const [syncRev, setSyncRev] = useState(() => getLocalSyncRevision());
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncConflict, setSyncConflict] = useState<string | null>(null);
  const [myShares, setMyShares] = useState<ShareSummary[]>([]);



  useEffect(() => {

    setSongCount(listSongs().length);
    setSyncRev(getLocalSyncRevision());

    // Auto-ping active server on mount

    void testServerPing(serverUrl);
    if (auth.account && !auth.isOfflineGuest) {
      void listMyShareLinks().then(setMyShares).catch(() => {});
    }

  }, [auth.account, auth.isOfflineGuest]);

  async function handleZipImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const res = restoreBackupZipBytes(buf);
      setSongCount(listSongs().length);
      toast.success(
        `Restored ${res.songsRestored} song(s), ${res.setlistsRestored} setlist(s), ${res.cardsRestored} flashcard(s), ${res.logsRestored} practice day(s).`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to restore .chordlab.zip archive.");
    }
    e.target.value = "";
  }

  async function handleSyncPull() {
    setSyncBusy(true);
    setSyncConflict(null);
    try {
      const res = await pullCloudSync();
      setSyncRev(res.revision);
      setSongCount(listSongs().length);
      toast.success(
        `Pulled rev ${res.revision}: ${res.applied.songsRestored} song(s), ${res.applied.setlistsRestored} setlist(s).`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not pull from server.");
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleSyncPush() {
    setSyncBusy(true);
    setSyncConflict(null);
    try {
      const res = await pushCloudSync();
      setSyncRev(res.revision);
      toast.success(`Synced to server (revision ${res.revision}).`);
    } catch (err) {
      const maybeConflict = err as Partial<SyncConflictError>;
      if (maybeConflict.status === 409) {
        setSyncConflict(
          `Conflict: server is at revision ${maybeConflict.serverRevision ?? "?"}. Pull latest changes first to avoid overwriting another device.`,
        );
      }
      toast.error(err instanceof Error ? err.message : "Could not push to server.");
    } finally {
      setSyncBusy(false);
    }
  }



  async function testServerPing(urlToTest?: string) {
    const check = validateBackendUrl(urlToTest ?? serverUrl);
    if (!check.ok) {
      setPingStatus("offline");
      setPingLatency(null);
      setServerDiagnostics(null);
      toast.error(check.error);
      return;
    }

    const target = check.url;

    setPingStatus("testing");

    const start = performance.now();

    try {

      const pingUrl = target ? `${target}/health` : "/health";

      const res = await fetch(pingUrl, { method: "GET", cache: "no-store" });

      const duration = Math.round(performance.now() - start);

      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as { status?: string; version?: string };
        setPingStatus("online");
        setPingLatency(duration);
        setServerDiagnostics({
          status: body.status || "ok",
          version: body.version || "reported",
          engine: settings.features.tensorflow_analysis ? "Enabled" : "Paused by admin",
          features: `${Object.values(settings.features).filter(Boolean).length}/${Object.keys(settings.features).length} active`,
        });

        toast.success(`Server online (${duration}ms ping)`);

      } else {

        setPingStatus("offline");

        setPingLatency(null);
        setServerDiagnostics(null);

        toast.error(`Server returned HTTP ${res.status}`);

      }

    } catch {

      setPingStatus("offline");

      setPingLatency(null);
      setServerDiagnostics(null);

      toast.error("Could not reach backend server.");

    }

  }



  function handleSaveServer() {
    const res = setBackendBaseUrl(serverUrl);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setServerUrl(res.url);

    toast.success("Backend server URL updated & saved!");

    void testServerPing(res.url);

  }



  function handlePresetSelect(preset: string) {
    const res = setBackendBaseUrl(preset);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setServerUrl(res.url);

    toast.success(`Switched to preset: ${res.url || "Same-Origin"}`);

    void testServerPing(res.url);

  }



  function handleSavePreference(key: string, value: string) {

    localStorage.setItem(key, value);

    toast.success("Preference updated");

  }



  function handleExportBackup() {

    const songs = listSongs();

    if (!songs.length) {

      toast.error("No songs in library to export");

      return;

    }

    const blob = new Blob([JSON.stringify(songs, null, 2)], { type: "application/json" });

    const url = URL.createObjectURL(blob);

    const a = document.createElement("a");

    a.href = url;

    a.download = `chordlab-library-backup-${new Date().toISOString().slice(0, 10)}.json`;

    a.click();

    URL.revokeObjectURL(url);

    toast.success(`Exported ${songs.length} song(s) successfully!`);

  }



  function handleImportBackup(e: React.ChangeEvent<HTMLInputElement>) {

    const file = e.target.files?.[0];

    if (!file) return;

    const reader = new FileReader();

    reader.onload = (event) => {

      try {

        const parsed: unknown = JSON.parse(String(event.target?.result ?? ""));

        if (Array.isArray(parsed)) {

          let imported = 0;
          let skipped = 0;

          parsed.forEach((raw) => {
            const s = raw as Partial<Song> | null;
            const hasValidAnalysis =
              s &&
              s.analysis &&
              typeof s.analysis === "object" &&
              Array.isArray(s.analysis.chords) &&
              typeof s.analysis.bpm === "number" &&
              typeof s.analysis.key === "string";

            if (s && typeof s.id === "string" && s.id.trim() && typeof s.title === "string" && hasValidAnalysis) {
              saveSong(s as Song);
              imported++;
            } else {
              skipped++;
            }
          });

          setSongCount(listSongs().length);
          if (imported === 0) {
            toast.error("No valid ChordLab songs found in that backup file.");
          } else if (skipped > 0) {
            toast.success(`Imported ${imported} song(s); skipped ${skipped} invalid item(s).`);
          } else {
            toast.success(`Imported ${imported} song(s) into your library!`);
          }

        } else {

          toast.error("Invalid backup format (expected a JSON array of songs)");

        }

      } catch {

        toast.error("Failed to parse JSON file");

      }

    };

    reader.readAsText(file);
    e.target.value = "";

  }



  async function handleClearCache() {

    if (confirm("Clear local cached song audio? Your chords and sheets will remain safe.")) {

      try {

        await clearAudioStore();

        toast.success("Local audio cache cleared successfully!");

      } catch (err) {

        toast.error("Failed to clear audio cache");

      }

    }

  }



  return (

    <div className="mx-auto w-full max-w-4xl px-4 pt-6 pb-20">

      {/* Header */}

      <header className="mb-6">

        <div className="flex items-center gap-2">

          <div className="flex size-9 items-center justify-center rounded-xl bg-primary/20 text-primary shadow-sm shadow-primary/20">

            <SettingsIcon className="size-5" />

          </div>

          <div>

            <h1 className="text-2xl font-bold tracking-tight">{settings.content.settings_title}</h1>

            <p className="text-xs text-muted-foreground">{settings.content.settings_description}</p>

          </div>

        </div>

      </header>



      <div className="space-y-6">

        {/* Account & Profile */}

        {/* Administrator Portal (visible strictly to authenticated admin accounts) */}
        {auth.account?.role === "admin" && !auth.isOfflineGuest && (
          <section className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 shadow-sm backdrop-blur-md">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
                  <ShieldCheck className="size-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-foreground">Administrator Console</h3>
                  <p className="text-xs text-muted-foreground">
                    Feature flags, live model diagnostics &amp; accounts.
                  </p>
                </div>
              </div>
              <Button asChild size="sm" className="bg-amber-500 hover:bg-amber-400 text-black font-semibold shrink-0">
                <a href="/admin/index.html">Open Admin</a>
              </Button>
            </div>
          </section>
        )}

        <section className="rounded-2xl border border-white/10 bg-card/60 p-4 shadow-sm backdrop-blur-md">

          <div className="flex items-center gap-2.5 pb-3 text-sm font-semibold text-foreground">

            <User className="size-4 text-primary" />

            <span>Account & Access</span>

          </div>

          <div className="flex items-center justify-between rounded-xl bg-background/50 p-3">

            <div>

              <p className="text-sm font-medium">{auth.isOfflineGuest ? "Offline Mode" : auth.account?.email || "Signed out"}</p>

              <div className="mt-0.5 flex items-center gap-2">

                <span className="inline-flex items-center rounded-md bg-primary/20 px-1.5 py-0.5 text-[10px] font-semibold text-primary">

                  {auth.isOfflineGuest ? "OFFLINE" : auth.account?.role?.toUpperCase() || "USER"}

                </span>

                <span className="text-[11px] text-muted-foreground">
                  {auth.isOfflineGuest ? "On-device library only" : "Session active"}
                </span>

              </div>

            </div>

            <Button

              variant="outline"

              size="sm"

              onClick={() => {

                void auth.signOut();

                toast.success(auth.isOfflineGuest ? "Ready to sign in" : "Signed out of ChordLab");

              }}

              className="gap-1.5 border-red-500/30 text-red-400 hover:bg-red-500/10 hover:text-red-300"

            >

              <LogOut className="size-3.5" />

              {auth.isOfflineGuest ? "Sign in" : "Sign out"}

            </Button>

          </div>

        </section>



        {/* Backend Server Connection */}

        <section className="rounded-2xl border border-white/10 bg-card/60 p-4 shadow-sm backdrop-blur-md">

          <div className="flex items-center justify-between pb-3">

            <div className="flex items-center gap-2.5 text-sm font-semibold text-foreground">

              <Server className="size-4 text-primary" />

              <span>Backend Server Connection</span>

            </div>

            {/* Status Badge */}

            <div

              className={`flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${

                pingStatus === "online"

                  ? "bg-emerald-500/20 text-emerald-400"

                  : pingStatus === "testing"

                    ? "bg-amber-500/20 text-amber-400 animate-pulse"

                    : pingStatus === "offline"

                      ? "bg-red-500/20 text-red-400"

                      : "bg-muted text-muted-foreground"

              }`}

            >

              <span className={`size-2 rounded-full ${

                pingStatus === "online"

                  ? "bg-emerald-400 shadow-[0_0_8px_#34d399]"

                  : pingStatus === "testing"

                    ? "bg-amber-400"

                    : pingStatus === "offline"

                      ? "bg-red-400"

                      : "bg-muted-foreground"

              }`} />

              {pingStatus === "online"

                ? `Online (${pingLatency}ms)`

                : pingStatus === "testing"

                  ? "Pinging..."

                  : pingStatus === "offline"

                    ? "Unreachable"

                    : "Idle"}

            </div>

          </div>



          <div className="space-y-3">

            <div>

              <Label className="text-xs text-muted-foreground">Active Server URL</Label>

              <div className="mt-1 flex gap-2">

                <Input

                  value={serverUrl}

                  onChange={(e) => setServerUrl(e.target.value)}

                  placeholder="https://api.example.com (blank = same-origin)"

                  className="font-mono text-xs"

                />

                <Button size="sm" onClick={handleSaveServer} className="gap-1.5">

                  <Save className="size-3.5" />

                  Save

                </Button>

              </div>

            </div>



            {/* Quick Presets */}

            <div>

              <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Connection Presets</Label>

              <div className="mt-1.5 grid grid-cols-2 gap-2">

                <button

                  type="button"

                  onClick={() => handlePresetSelect("")}

                  className="flex flex-col items-start rounded-xl border border-primary/40 bg-primary/10 p-2.5 text-left transition hover:border-primary"

                >

                  <span className="text-xs font-semibold text-primary">Same-Origin (Default)</span>

                  <span className="font-mono text-[10px] text-muted-foreground">Configured host / proxy</span>

                </button>

                <button

                  type="button"

                  onClick={() => handlePresetSelect("http://localhost:8000")}

                  className="flex flex-col items-start rounded-xl border border-white/10 bg-background/50 p-2.5 text-left transition hover:border-primary/50"

                >

                  <span className="text-xs font-semibold text-foreground">Localhost / PC</span>

                  <span className="font-mono text-[10px] text-muted-foreground">localhost:8000</span>

                </button>

                {!import.meta.env.PROD && (
                  <button
                    type="button"
                    onClick={() => handlePresetSelect("http://10.0.2.2:8000")}
                    className="flex flex-col items-start rounded-xl border border-white/10 bg-background/50 p-2.5 text-left transition hover:border-primary/50"
                  >
                    <span className="text-xs font-semibold text-foreground">Android Emulator (Dev)</span>
                    <span className="font-mono text-[10px] text-muted-foreground">10.0.2.2:8000</span>
                  </button>
                )}

              </div>

              <p className="mt-2 text-[11px] text-muted-foreground">
                Release builds require an HTTPS server URL for remote backends. Configure{" "}
                <span className="font-mono">VITE_BACKEND_URL</span> at build time or enter it above.
              </p>

            </div>



            <Button

              variant="outline"

              size="sm"

              onClick={() => void testServerPing(serverUrl)}

              disabled={pingStatus === "testing"}

              className="w-full gap-2 text-xs"

            >

              <Activity className="size-3.5" />

              Test Connection / Ping Health Endpoint

            </Button>

          </div>

        </section>



        {/* AI Model & Recognition Engine */}

        <section className="rounded-2xl border border-white/10 bg-card/60 p-4 shadow-sm backdrop-blur-md">

          <div className="flex items-center gap-2.5 pb-3 text-sm font-semibold text-foreground">

            <Cpu className="size-4 text-primary" />

            <span>Chord Recognition Engine</span>

          </div>



          <div className="space-y-4">

            <div>

              <Label className="text-xs text-muted-foreground">Default ACR Engine</Label>

              <Select

                value={defaultEngine}

                onValueChange={(val) => {

                  setDefaultEngine(val);

                  handleSavePreference("chordlab_pref_engine", val);

                }}

              >

                <SelectTrigger className="mt-1">

                  <SelectValue />

                </SelectTrigger>

                <SelectContent>

                  <SelectItem value="tensorflow">TensorFlow Deep Learning ACR (Full Accuracy)</SelectItem>

                                    <SelectItem value="local">In-Browser Harmonic Chroma (Offline / Device)</SelectItem>

                </SelectContent>

              </Select>

            </div>



            <div>

              <Label className="text-xs text-muted-foreground">Target Language / Model</Label>

              <Select

                value={defaultLanguage}

                onValueChange={(val) => {

                  setDefaultLanguage(val);

                  handleSavePreference("chordlab_pref_language", val);

                }}

              >

                <SelectTrigger className="mt-1">

                  <SelectValue />

                </SelectTrigger>

                <SelectContent>

                  <SelectItem value="auto">Auto-Detect Musical Style</SelectItem>

                  <SelectItem value="english">Western / International (Pop, Rock, Jazz)</SelectItem>

                  <SelectItem value="tamil">Tamil / South Asian (Karnatik, Kollywood)</SelectItem>

                  <SelectItem value="hindi">Hindi / Bollywood (Filmi, Classical, Sufi)</SelectItem>

                </SelectContent>

              </Select>

            </div>



            <div>

              <Label className="text-xs text-muted-foreground">Lyrics Transliteration Target</Label>

              <Select

                value={romanizeStyle}

                onValueChange={(val) => {

                  setRomanizeStyle(val);

                  handleSavePreference("chordlab_pref_romanize", val);

                }}

              >

                <SelectTrigger className="mt-1">

                  <SelectValue />

                </SelectTrigger>

                <SelectContent>

                  <SelectItem value="tanglish">Tanglish (Tamil in Roman Script)</SelectItem>

                  <SelectItem value="hinglish">Hinglish (Hindi in Roman Script)</SelectItem>

                  <SelectItem value="english">English (Full Translation)</SelectItem>

                  <SelectItem value="none">Original Script (No Conversion)</SelectItem>

                </SelectContent>

              </Select>

            </div>

          </div>

        </section>



        {/* Audio & App Preferences */}

        <section className="rounded-2xl border border-white/10 bg-card/60 p-4 shadow-sm backdrop-blur-md">

          <div className="flex items-center gap-2.5 pb-3 text-sm font-semibold text-foreground">

            <Volume2 className="size-4 text-primary" />

            <span>Audio & Playback</span>

          </div>



          <div className="space-y-3">

            <div className="flex items-center justify-between rounded-xl bg-background/50 p-3">

              <div>

                <p className="text-xs font-semibold text-foreground">Welcome Audio Chime</p>

                <p className="text-[11px] text-muted-foreground">Play Cmaj7 harmonic chord on startup</p>

              </div>

              <input

                type="checkbox"

                checked={chimeEnabled}

                onChange={(e) => {

                  setChimeEnabled(e.target.checked);

                  handleSavePreference("chordlab_pref_chime", e.target.checked ? "true" : "false");

                }}

                className="size-4 accent-primary"

              />

            </div>

          </div>

        </section>



        {/* Storage, Backup & Cache */}

        <section className="rounded-2xl border border-white/10 bg-card/60 p-4 shadow-sm backdrop-blur-md">

          <div className="flex items-center gap-2.5 pb-3 text-sm font-semibold text-foreground">

            <HardDrive className="size-4 text-primary" />

            <span>Library & Storage ({songCount} Saved Songs)</span>

          </div>



          <div className="space-y-2.5">

            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="default"
                size="sm"
                onClick={() => {
                  downloadBackupZip();
                  toast.success("Downloaded full .chordlab.zip backup!");
                }}
                className="gap-1.5 text-xs"
              >
                <Download className="size-3.5" />
                Backup (.chordlab.zip)
              </Button>

              <label className="block">
                <input
                  type="file"
                  accept=".zip"
                  onChange={(e) => void handleZipImport(e)}
                  className="hidden"
                />
                <Button variant="secondary" size="sm" asChild className="w-full cursor-pointer gap-1.5 text-xs">
                  <span>
                    <Upload className="size-3.5" />
                    Restore (.zip)
                  </span>
                </Button>
              </label>
            </div>

            <div className="flex gap-2">

              <Button

                variant="outline"

                size="sm"

                onClick={handleExportBackup}

                className="flex-1 gap-1.5 text-xs"

              >

                <Download className="size-3.5" />

                Export Songs (JSON)

              </Button>



              <label className="flex-1">

                <input

                  type="file"

                  accept=".json"

                  onChange={handleImportBackup}

                  className="hidden"

                />

                <Button

                  variant="outline"

                  size="sm"

                  asChild

                  className="w-full cursor-pointer gap-1.5 text-xs"

                >

                  <span>

                    <Upload className="size-3.5" />

                    Import JSON

                  </span>

                </Button>

              </label>

            </div>



            <Button

              variant="outline"

              size="sm"

              onClick={handleClearCache}

              className="w-full gap-2 border-red-500/20 text-xs text-red-400 hover:bg-red-500/10"

            >

              <Trash2 className="size-3.5" />

              Clear Local Audio Cache

            </Button>

          </div>

        </section>

        {/* Self-Hosted Cloud Sync & Active Share Links */}
        <section className="rounded-2xl border border-white/10 bg-card/60 p-4 shadow-sm backdrop-blur-md space-y-3">
          <div className="flex items-center justify-between text-sm font-semibold text-foreground">
            <span className="flex items-center gap-2">
              <Globe className="size-4 text-primary" />
              Self-Hosted Cloud Sync
            </span>
            <span className="font-mono text-[11px] text-muted-foreground">rev {syncRev}</span>
          </div>
          {auth.isOfflineGuest ? (
            <p className="text-xs text-muted-foreground">
              Sign in to sync songs, setlists, SM-2 cards, and practice logs across devices via your own ChordLab server.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Button size="sm" variant="outline" disabled={syncBusy} onClick={() => void handleSyncPull()} className="gap-1.5 text-xs">
                  <Download className="size-3.5" /> Pull from Server
                </Button>
                <Button size="sm" disabled={syncBusy} onClick={() => void handleSyncPush()} className="gap-1.5 text-xs">
                  <Upload className="size-3.5" /> Push to Server
                </Button>
              </div>
              {syncConflict && (
                <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200">
                  {syncConflict}
                </p>
              )}
              {myShares.length > 0 && (
                <div className="border-t border-white/10 pt-3 space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground">
                    Your Shared Links ({myShares.filter((s) => !s.revoked).length} active)
                  </p>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {myShares.map((s) => (
                      <div key={s.shareId} className="flex items-center justify-between gap-2 rounded-lg bg-background/50 px-3 py-2 text-xs">
                        <div className="min-w-0">
                          <p className="truncate font-medium">{s.title}</p>
                          <p className="font-mono text-[10px] text-muted-foreground">
                            {s.revoked ? "Revoked" : `Active · exp ${new Date(s.expiresAt * 1000).toLocaleDateString()}`}
                          </p>
                        </div>
                        {!s.revoked && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-[11px] border-red-500/30 text-red-400"
                            onClick={async () => {
                              try {
                                await revokeShareLink(s.shareId);
                                setMyShares((cur) => cur.map((x) => (x.shareId === s.shareId ? { ...x, revoked: true } : x)));
                                toast.success("Share link revoked");
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : "Could not revoke link.");
                              }
                            }}
                          >
                            Revoke
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </section>



        {/* System & Device Diagnostics */}

        <section className="rounded-2xl border border-white/10 bg-card/60 p-4 shadow-sm backdrop-blur-md">

          <div className="flex items-center gap-2.5 pb-3 text-sm font-semibold text-foreground">

            <Info className="size-4 text-primary" />

            <span>System Information</span>

          </div>



          <div className="space-y-1.5 font-mono text-[11px] text-muted-foreground">

            <div className="flex justify-between">
              <span>API Status:</span>
              <span
                className={
                  pingStatus === "online"
                    ? "text-emerald-400"
                    : pingStatus === "testing"
                      ? "text-amber-400"
                      : "text-red-400"
                }
              >
                {pingStatus === "online"
                  ? `Online (${pingLatency ?? "?"}ms)`
                  : pingStatus === "testing"
                    ? "Checking..."
                    : "Offline / Unreachable"}
              </span>
            </div>

            <div className="flex justify-between">
              <span>Server Endpoint:</span>
              <span className="truncate max-w-[200px] text-foreground">
                {getBackendBaseUrl() || "Same-origin"}
              </span>
            </div>

            <div className="flex justify-between">
              <span>WebAudio API:</span>
              <span className={typeof window !== "undefined" && ("AudioContext" in window || "webkitAudioContext" in window) ? "text-emerald-400" : "text-red-400"}>
                {typeof window !== "undefined" && ("AudioContext" in window || "webkitAudioContext" in window)
                  ? "Supported"
                  : "Unavailable"}
              </span>
            </div>

            <div className="flex justify-between">
              <span>Stem Separation:</span>
              <span className={settings.features.stem_separation ? "text-emerald-400" : "text-amber-400"}>
                {settings.features.stem_separation ? "Enabled" : "Paused"}
              </span>
            </div>

            <div className="flex justify-between">
              <span>TensorFlow ACR:</span>
              <span className={settings.features.tensorflow_analysis ? "text-emerald-400" : "text-amber-400"}>
                {serverDiagnostics?.engine || (settings.features.tensorflow_analysis ? "Enabled" : "Paused")}
              </span>
            </div>

            <div className="flex justify-between">
              <span>Configured Lyrics Model:</span>
              <span className="text-foreground">{settings.limits.gemini_model}</span>
            </div>

            <div className="flex justify-between">
              <span>Active Feature Flags:</span>
              <span className="text-foreground">
                {serverDiagnostics?.features ||
                  `${Object.values(settings.features).filter(Boolean).length}/${Object.keys(settings.features).length} active`}
              </span>
            </div>

          </div>

        </section>

      </div>

    </div>

  );

}

