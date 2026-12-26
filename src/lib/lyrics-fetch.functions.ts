import { backendJson } from "./backend";

export interface SyncedLine {
  /** seconds */
  time: number;
  text: string;
}

export interface SyncedLyricsResult {
  found: boolean;
  plain: string;
  transliterated?: string;
  synced: SyncedLine[];
  trackName?: string;
  artistName?: string;
  language?: string;
  mood?: string;
  source?: string;
  generated?: boolean;
  syncedExact?: boolean;
}

/**
 * Directly transcribes lyrics from the uploaded audio file using the local
 * faster-whisper model (+ ChordLab neural Hinglish/Tanglish transliteration).
 * Zero online lyrics fetching.
 */
export function transcribeAudioLyrics({
  file,
  language = "auto",
  style = "auto",
}: {
  file: File | Blob;
  language?: string;
  style?: string;
}) {
  const form = new FormData();
  const filename = file instanceof File && file.name ? file.name : "audio.wav";
  form.append("file", file, filename);
  form.append("language", language);
  form.append("style", style);
  return backendJson<SyncedLyricsResult>("/api/transcribe-lyrics", {
    method: "POST",
    body: form,
  });
}

/**
 * Local ChordLab multilingual lyrics generator (no online lyrics fetching).
 */
export function fetchSyncedLyrics({
  data,
}: {
  data: { title: string; artist?: string; duration?: number };
}) {
  return backendJson<SyncedLyricsResult>("/api/lyrics", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
}

/**
 * Invokes ChordLab's trained multilingual GRU lyrics model (+ neural Hinglish/Tanglish
 * transliteration) or Gemini AI when `engine: "gemini"`.
 */
export function generateLyricsAI({
  data,
}: {
  data: {
    title: string;
    artist?: string;
    duration?: number;
    style?: string;
    language?: string;
    mood?: string;
    engine?: "chordlab" | "gemini" | "auto";
  };
}) {
  return backendJson<SyncedLyricsResult>("/api/generate-lyrics", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
}
