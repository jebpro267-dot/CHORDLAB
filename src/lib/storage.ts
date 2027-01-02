import type { AnalysisResult } from "./audio-analysis";

export interface LyricLine {
  text: string;
  roman?: string;
}

export interface Song {
  id: string;
  title: string;
  artist: string;
  artwork?: string | undefined;
  audioUrl?: string | undefined;
  createdAt: number;
  analysis: AnalysisResult;
  /** raw lyrics pasted by the user or transcribed from audio */
  lyrics: string;
  /** romanized (Hinglish / Tanglish / etc.) lyrics */
  romanized: string;
  romanizationStyle: string;
  capo: number;
  transpose: number;
  notes: string;
  /** which engine produced the analysis */
  engine?: "tensorflow" | "chordmini" | "local";
  /** ChordMini models used, when engine === "chordmini" */
  models?: { beatModel: string; chordModel: string };
  /** time-synced lyric lines (with optional end & word-level timestamps) */
  syncedLyrics?: {
    time: number;
    end?: number;
    text: string;
    words?: { start: number; end: number; word: string }[];
  }[];
  /** music-only intro/interlude/outro intervals (>= 4s) detected from vocals */
  instrumentalIntervals?: { start: number; end: number; kind: string }[];
}

const LEGACY_V1_KEY = "chordlab.songs.v1";
const BACKUP_V1_KEY = "chordlab.songs.backup.v1";
const KEY = "chordlab.songs.v2";
const SCHEMA_VERSION = 2;

interface SongsEnvelopeV2 {
  version: 2;
  songs: Song[];
}

function isValidSong(raw: unknown): raw is Song {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<Song>;
  return (
    typeof s.id === "string" &&
    s.id.trim().length > 0 &&
    typeof s.title === "string" &&
    typeof s.createdAt === "number" &&
    Number.isFinite(s.createdAt) &&
    Boolean(s.analysis) &&
    typeof s.analysis === "object" &&
    Array.isArray(s.analysis!.chords) &&
    typeof s.analysis!.bpm === "number" &&
    typeof s.analysis!.key === "string"
  );
}

function normalizeSongs(raw: unknown): Song[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isValidSong).map((s) => ({
    ...s,
    artist: typeof s.artist === "string" ? s.artist : "",
    lyrics: typeof s.lyrics === "string" ? s.lyrics : "",
    romanized: typeof s.romanized === "string" ? s.romanized : "",
    romanizationStyle: typeof s.romanizationStyle === "string" ? s.romanizationStyle : "auto",
    capo: typeof s.capo === "number" && Number.isFinite(s.capo) ? s.capo : 0,
    transpose: typeof s.transpose === "number" && Number.isFinite(s.transpose) ? s.transpose : 0,
    notes: typeof s.notes === "string" ? s.notes : "",
    analysis: {
      ...s.analysis,
      beats: Array.isArray(s.analysis.beats) ? s.analysis.beats : [],
      beatChords: Array.isArray(s.analysis.beatChords) ? s.analysis.beatChords : [],
      timeSignature:
        typeof s.analysis.timeSignature === "number" && s.analysis.timeSignature >= 2
          ? s.analysis.timeSignature
          : 4,
      duration: typeof s.analysis.duration === "number" ? s.analysis.duration : 0,
    },
  }));
}

function safeSetItem(storage: Storage, key: string, value: string): void {
  try {
    storage.setItem(key, value);
  } catch (err) {
    const isQuota =
      err instanceof DOMException &&
      (err.name === "QuotaExceededError" || err.name === "NS_ERROR_DOM_QUOTA_REACHED");
    if (isQuota) {
      throw new Error(
        "Device storage is full. Export a backup in Settings and delete older songs to free space.",
      );
    }
    throw err;
  }
}

/**
 * Reads songs from `chordlab.songs.v2`, performing a non-destructive one-time
 * migration from `chordlab.songs.v1` (saving a raw backup snapshot first).
 */
function read(): Song[] {
  if (typeof window === "undefined") return [];
  const ls = window.localStorage;
  try {
    const rawV2 = ls.getItem(KEY);
    if (rawV2) {
      const parsed: unknown = JSON.parse(rawV2);
      if (
        parsed &&
        typeof parsed === "object" &&
        (parsed as { version?: unknown }).version === SCHEMA_VERSION &&
        Array.isArray((parsed as { songs?: unknown }).songs)
      ) {
        return normalizeSongs((parsed as SongsEnvelopeV2).songs);
      }
      if (Array.isArray(parsed)) {
        return normalizeSongs(parsed);
      }
    }

    // Non-destructive migration from v1 -> v2 (backup snapshot preserved)
    const rawV1 = ls.getItem(LEGACY_V1_KEY);
    if (rawV1) {
      const parsedV1: unknown = JSON.parse(rawV1);
      const migrated = normalizeSongs(parsedV1);
      if (!ls.getItem(BACKUP_V1_KEY)) {
        try {
          ls.setItem(BACKUP_V1_KEY, rawV1);
        } catch {
          // Best-effort backup snapshot when storage is tight; still never delete v1
        }
      }
      const envelope: SongsEnvelopeV2 = { version: SCHEMA_VERSION, songs: migrated };
      safeSetItem(ls, KEY, JSON.stringify(envelope));
      return migrated;
    }

    return [];
  } catch {
    return [];
  }
}

function write(songs: Song[]) {
  if (typeof window === "undefined") return;
  const envelope: SongsEnvelopeV2 = { version: SCHEMA_VERSION, songs };
  safeSetItem(window.localStorage, KEY, JSON.stringify(envelope));
  window.dispatchEvent(new CustomEvent("chordlab:songs"));
}

/**
 * Returns all saved songs sorted by creation date (newest first).
 */
export function listSongs(): Song[] {
  return read().sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Finds a single song by its unique identifier.
 */
export function getSong(id: string): Song | undefined {
  return read().find((s) => s.id === id);
}

/**
 * Upserts a song: replaces an existing record with the same `id`, or appends
 * a new one if no match is found.
 */
export function saveSong(song: Song) {
  const songs = read();
  const i = songs.findIndex((s) => s.id === song.id);
  if (i >= 0) songs[i] = song;
  else songs.push(song);
  write(songs);
}

/**
 * Permanently removes the song with the given ID from `localStorage`.
 */
export function deleteSong(id: string) {
  write(read().filter((s) => s.id !== id));
}

/**
 * Subscribes to song library updates across both the current tab and other tabs.
 */
export function subscribeSongs(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY || e.key === LEGACY_V1_KEY) callback();
  };
  window.addEventListener("chordlab:songs", callback);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener("chordlab:songs", callback);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Generates a collision-resistant unique identifier using Web Crypto when available.
 */
export function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}
