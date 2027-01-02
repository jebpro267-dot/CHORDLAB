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

const KEY = "chordlab.songs.v1";

/**
 * Reads and parses the songs array stored in `localStorage`.
 * Returns an empty array when running outside a browser or when the stored
 * value cannot be parsed.
 */
function read(): Song[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Song[]) : [];
  } catch {
    return [];
  }
}

/**
 * Serialises the songs array back to `localStorage` and fires a
 * `chordlab:songs` custom event so that other tabs / components can react.
 */
function write(songs: Song[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(KEY, JSON.stringify(songs));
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
 * a new one if no match is found. Persists the result to `localStorage`.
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
 * Generates a random, collision-resistant unique ID by combining a base-36
 * random string with the current timestamp in base-36.
 */
export function newId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}
