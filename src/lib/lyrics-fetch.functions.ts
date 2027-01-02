import { backendJson } from "./backend";

export interface SyncedWord {
  start: number;
  end: number;
  word: string;
}

export interface InstrumentalInterval {
  start: number;
  end: number;
  kind: string;
}

export interface SyncedLine {
  /** seconds */
  time: number;
  end?: number;
  text: string;
  words?: SyncedWord[];
}

export interface SyncedLyricsResult {
  found: boolean;
  plain: string;
  transliterated?: string;
  synced: SyncedLine[];
  instrumentalIntervals?: InstrumentalInterval[];
  usedDemucs?: boolean;
  trackName?: string;
  artistName?: string;
  language?: string;
  mood?: string;
  source?: string;
  generated?: boolean;
  syncedExact?: boolean;
}

interface TranscribeJobResponse {
  jobId: string;
  status: "running" | "done" | "error";
  stage?: string;
  result?: SyncedLyricsResult;
  error?: string;
}

/**
 * Polls an async Whisper transcription job every 2s until complete.
 * Every HTTP request finishes in <50ms, preventing Cloudflare 100s timeouts on mobile
 * while forwarding live server-side pipeline stages to the UI.
 */
export async function pollTranscriptionJob(
  jobId: string,
  maxWaitMs = 480_000,
  onStage?: (stage: string) => void,
): Promise<SyncedLyricsResult> {
  const start = Date.now();
  let lastStage = "";
  while (Date.now() - start < maxWaitMs) {
    await new Promise((r) => window.setTimeout(r, 2000));
    const status = await backendJson<TranscribeJobResponse>(
      `/api/transcribe-status/${encodeURIComponent(jobId)}`,
    );
    if (status.stage && status.stage !== lastStage) {
      lastStage = status.stage;
      onStage?.(status.stage);
    }
    if (status.status === "done" && status.result) {
      return status.result;
    }
    if (status.status === "error") {
      throw new Error(status.error || "Audio lyrics transcription failed");
    }
  }
  throw new Error("Audio lyrics transcription timed out");
}

/**
 * Starts async local Whisper + Demucs transcription on a cached server audio ID
 * (used after `/api/analyze-link`), polling until done with live stage updates.
 */
export async function transcribeCachedAudioLyrics({
  audioId,
  language = "auto",
  style = "auto",
  onStage,
}: {
  audioId: string;
  language?: string;
  style?: string;
  onStage?: (stage: string) => void;
}): Promise<SyncedLyricsResult> {
  const job = await backendJson<TranscribeJobResponse>("/api/transcribe-start", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ audioId, language, style }),
  });
  if (job.stage) onStage?.(job.stage);
  return pollTranscriptionJob(job.jobId, 480_000, onStage);
}

/**
 * Directly transcribes lyrics from an uploaded audio file via async Whisper + Demucs job
 * (+ ChordLab neural Hinglish/Tanglish transliteration). Zero online lyrics fetching
 * and zero risk of hitting Cloudflare's 100s HTTP timeout on long songs.
 */
export async function transcribeAudioLyrics({
  file,
  language = "auto",
  style = "auto",
  onStage,
}: {
  file: File | Blob;
  language?: string;
  style?: string;
  onStage?: (stage: string) => void;
}): Promise<SyncedLyricsResult> {
  const form = new FormData();
  const filename = file instanceof File && file.name ? file.name : "audio.wav";
  form.append("file", file, filename);
  form.append("language", language);
  form.append("style", style);
  const job = await backendJson<TranscribeJobResponse>("/api/transcribe-upload-start", {
    method: "POST",
    body: form,
  });
  if (job.stage) onStage?.(job.stage);
  return pollTranscriptionJob(job.jobId, 480_000, onStage);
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
