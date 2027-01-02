import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { backendJson } from "./backend";

export type ThemePresetId =
  | "studio-dark"
  | "midnight"
  | "warm-analog"
  | "emerald-stage"
  | "pure-oled";

export interface ThemePresetTokens {
  id: ThemePresetId;
  label: string;
  description: string;
  background: string;
  surface: string;
  surface2: string;
  border: string;
  sheet: string;
}

export const THEME_PRESETS: ThemePresetTokens[] = [
  {
    id: "studio-dark",
    label: "Studio Dark",
    description: "Classic cool slate rack",
    background: "oklch(0.17 0.018 260)",
    surface: "oklch(0.215 0.02 260)",
    surface2: "oklch(0.26 0.022 262)",
    border: "oklch(0.32 0.022 262)",
    sheet: "oklch(0.205 0.019 260)",
  },
  {
    id: "midnight",
    label: "Midnight Blue",
    description: "Deep concert indigo",
    background: "oklch(0.14 0.032 255)",
    surface: "oklch(0.19 0.036 255)",
    surface2: "oklch(0.24 0.04 255)",
    border: "oklch(0.31 0.04 255)",
    sheet: "oklch(0.175 0.03 255)",
  },
  {
    id: "warm-analog",
    label: "Warm Analog",
    description: "Vintage tube amp brown",
    background: "oklch(0.165 0.022 50)",
    surface: "oklch(0.21 0.025 50)",
    surface2: "oklch(0.26 0.028 50)",
    border: "oklch(0.34 0.03 50)",
    sheet: "oklch(0.2 0.022 50)",
  },
  {
    id: "emerald-stage",
    label: "Emerald Stage",
    description: "Dark green studio room",
    background: "oklch(0.145 0.026 165)",
    surface: "oklch(0.195 0.03 165)",
    surface2: "oklch(0.245 0.032 165)",
    border: "oklch(0.32 0.035 165)",
    sheet: "oklch(0.18 0.025 165)",
  },
  {
    id: "pure-oled",
    label: "Pure OLED",
    description: "True black battery saver",
    background: "oklch(0.05 0 0)",
    surface: "oklch(0.13 0.005 260)",
    surface2: "oklch(0.18 0.008 260)",
    border: "oklch(0.27 0.01 260)",
    sheet: "oklch(0.11 0.005 260)",
  },
];

export interface AppSettings {
  features: {
    song_analysis: boolean;
    tensorflow_analysis: boolean;
    chordmini_analysis: boolean;
    local_analysis: boolean;
    link_import: boolean;
    lyrics_lookup: boolean;
    lyric_romanization: boolean;
    stem_separation: boolean;
    chord_diagrams: boolean;
    live_detection: boolean;
    tuner: boolean;
  };
  navigation: {
    library: boolean;
    analyze: boolean;
    create: boolean;
    live: boolean;
    chords: boolean;
    tuner: boolean;
  };
  appearance: {
    app_name: string;
    home_title: string;
    home_description: string;
    empty_title: string;
    empty_description: string;
    primary_color: string;
    accent_color: string;
    theme_preset: ThemePresetId;
    border_radius: number;
    welcome_enabled: boolean;
    welcome_title: string;
    welcome_subtitle: string;
  };
  layout: {
    show_quick_actions: boolean;
    show_song_search: boolean;
  };
  content: {
    analyze_title: string;
    analyze_description: string;
    live_title: string;
    live_description: string;
    chords_title: string;
    chords_description: string;
    tuner_title: string;
    tuner_description: string;
    settings_title: string;
    settings_description: string;
    announcement_enabled: boolean;
    announcement_text: string;
    announcement_level: "info" | "warning" | "success";
    maintenance_mode: boolean;
    maintenance_message: string;
  };
  defaults: {
    analysis_engine: "tensorflow" | "local";
    acr_language: "auto" | "english" | "hindi" | "tamil";
    romanization_style: "auto" | "hinglish" | "tanglish" | "english";
    tuner_instrument: string;
    tuner_a4_hz: number;
    default_instrument: string;
    default_use_flats: boolean;
  };
  limits: {
    max_analysis_mb: number;
    max_separation_mb: number;
    max_link_duration_seconds: number;
    gemini_model: string;
    demucs_timeout_seconds: number;
  };
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  features: {
    song_analysis: true,
    tensorflow_analysis: true,
    chordmini_analysis: true,
    local_analysis: true,
    link_import: true,
    lyrics_lookup: true,
    lyric_romanization: true,
    stem_separation: true,
    chord_diagrams: true,
    live_detection: true,
    tuner: true,
  },
  navigation: {
    library: true,
    analyze: true,
    create: true,
    live: true,
    chords: true,
    tuner: true,
  },
  appearance: {
    app_name: "ChordLab",
    home_title: "Your song library",
    home_description: "Chords, key, tempo, lyrics and printable sheets — all on your device.",
    empty_title: "No songs analyzed yet",
    empty_description: "Upload an audio file and ChordLab will work out the chords, key and tempo.",
    primary_color: "#eeb64a",
    accent_color: "#4bbdb4",
    theme_preset: "studio-dark",
    border_radius: 0.9,
    welcome_enabled: true,
    welcome_title: "CHORDLAB",
    welcome_subtitle: "Harmonic Studio & Multi-Lingual Chord AI",
  },
  layout: { show_quick_actions: true, show_song_search: true },
  content: {
    analyze_title: "Analyze a song",
    analyze_description:
      "Paste a YouTube or Spotify link, record live audio, or upload a file to detect chords, key, tempo and lyrics.",
    live_title: "Live chords",
    live_description: "Listen through your microphone and lock in chords on every beat.",
    chords_title: "Chord library",
    chords_description: "Every chord, drawn for whichever instrument you play.",
    tuner_title: "Guitar Tuner",
    tuner_description: "Tap a string peg to hear its tone, or turn on Auto mode to tune hands-free.",
    settings_title: "Settings",
    settings_description: "Manage AI models, server routes & audio preferences",
    announcement_enabled: false,
    announcement_text: "",
    announcement_level: "info",
    maintenance_mode: false,
    maintenance_message: "ChordLab is currently undergoing maintenance. Please check back shortly.",
  },
  defaults: {
    analysis_engine: "tensorflow",
    acr_language: "auto",
    romanization_style: "auto",
    tuner_instrument: "guitar_standard",
    tuner_a4_hz: 440,
    default_instrument: "guitar",
    default_use_flats: false,
  },
  limits: {
    max_analysis_mb: 20,
    max_separation_mb: 50,
    max_link_duration_seconds: 900,
    gemini_model: "gemini-flash-lite-latest",
    demucs_timeout_seconds: 45,
  },
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function safeHex(val: string | undefined, fallback: string): string {
  return val && HEX_COLOR_RE.test(val) ? val : fallback;
}

function safeRadius(val: number | undefined, fallback: number): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
  return Math.max(0, Math.min(2, val));
}

export function mergeAppSettings(raw: Partial<AppSettings> | null | undefined): AppSettings {
  const src = raw ?? {};
  const mergedAppearance = { ...DEFAULT_APP_SETTINGS.appearance, ...(src.appearance ?? {}) };
  mergedAppearance.primary_color = safeHex(
    mergedAppearance.primary_color,
    DEFAULT_APP_SETTINGS.appearance.primary_color,
  );
  mergedAppearance.accent_color = safeHex(
    mergedAppearance.accent_color,
    DEFAULT_APP_SETTINGS.appearance.accent_color,
  );
  mergedAppearance.border_radius = safeRadius(
    mergedAppearance.border_radius,
    DEFAULT_APP_SETTINGS.appearance.border_radius,
  );
  mergedAppearance.app_name =
    typeof mergedAppearance.app_name === "string" && mergedAppearance.app_name.trim()
      ? mergedAppearance.app_name.trim().slice(0, 60)
      : DEFAULT_APP_SETTINGS.appearance.app_name;

  return {
    features: { ...DEFAULT_APP_SETTINGS.features, ...(src.features ?? {}) },
    navigation: { ...DEFAULT_APP_SETTINGS.navigation, ...(src.navigation ?? {}) },
    appearance: mergedAppearance,
    layout: { ...DEFAULT_APP_SETTINGS.layout, ...(src.layout ?? {}) },
    content: { ...DEFAULT_APP_SETTINGS.content, ...(src.content ?? {}) },
    defaults: { ...DEFAULT_APP_SETTINGS.defaults, ...(src.defaults ?? {}) },
    limits: { ...DEFAULT_APP_SETTINGS.limits, ...(src.limits ?? {}) },
  };
}

interface AppSettingsContextValue {
  settings: AppSettings;
  ready: boolean;
  refresh: () => void;
}

const AppSettingsContext = createContext<AppSettingsContextValue>({
  settings: DEFAULT_APP_SETTINGS,
  ready: false,
  refresh: () => {},
});

const SETTINGS_CACHE_KEY = "chordlab_cached_app_settings";

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const cached = localStorage.getItem(SETTINGS_CACHE_KEY);
      return cached ? mergeAppSettings(JSON.parse(cached) as Partial<AppSettings>) : DEFAULT_APP_SETTINGS;
    } catch {
      return DEFAULT_APP_SETTINGS;
    }
  });
  const [ready, setReady] = useState(() => {
    try {
      return Boolean(localStorage.getItem(SETTINGS_CACHE_KEY));
    } catch {
      return true;
    }
  });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const abortTimer = setTimeout(() => controller.abort(), 4500);

    void backendJson<Partial<AppSettings>>("/api/public-config", { signal: controller.signal })
      .then((config) => {
        if (active) {
          const merged = mergeAppSettings(config);
          setSettings(merged);
          try {
            localStorage.setItem(SETTINGS_CACHE_KEY, JSON.stringify(merged));
          } catch {
            // ignore
          }
        }
      })
      .catch((error: unknown) => {
        console.warn("Could not load app settings (using cached/default):", error);
      })
      .finally(() => {
        clearTimeout(abortTimer);
        if (active) setReady(true);
      });
    return () => {
      active = false;
      clearTimeout(abortTimer);
      controller.abort();
    };
  }, [tick]);

  useEffect(() => {
    const root = document.documentElement.style;
    const preset =
      THEME_PRESETS.find((p) => p.id === settings.appearance.theme_preset) ?? THEME_PRESETS[0]!;
    root.setProperty("--background", preset.background);
    root.setProperty("--surface", preset.surface);
    root.setProperty("--surface-2", preset.surface2);
    root.setProperty("--card", preset.surface);
    root.setProperty("--popover", preset.surface);
    root.setProperty("--border", preset.border);
    root.setProperty("--sheet", preset.sheet);
    root.setProperty("--radius", `${safeRadius(settings.appearance.border_radius, 0.9)}rem`);
    const safePrimary = safeHex(settings.appearance.primary_color, DEFAULT_APP_SETTINGS.appearance.primary_color);
    const safeAccent = safeHex(settings.appearance.accent_color, DEFAULT_APP_SETTINGS.appearance.accent_color);
    root.setProperty("--primary", safePrimary);
    root.setProperty("--ring", safePrimary);
    root.setProperty("--chord", safePrimary);
    root.setProperty("--sidebar-primary", safePrimary);
    root.setProperty("--accent", safeAccent);
    root.setProperty("--beat", safeAccent);
    root.setProperty("--chart-2", safeAccent);
    document.title = settings.appearance.app_name || DEFAULT_APP_SETTINGS.appearance.app_name;
  }, [settings]);

  return (
    <AppSettingsContext.Provider value={{ settings, ready, refresh: () => setTick((t) => t + 1) }}>
      {children}
    </AppSettingsContext.Provider>
  );
}

export function useAppSettings(): AppSettingsContextValue {
  return useContext(AppSettingsContext);
}
