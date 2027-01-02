import { unzipSync } from "fflate";
import { backendFetch, backendJson } from "./backend";
import { STEMS, type StemName } from "./studio";

export type SeparationMode = "fast" | "studio";

export interface StemManifestEntry {
  name: StemName;
  label: string;
  prominence_pct: number;
  confidence: number;
  active_seconds: number;
  source: string;
}

export interface StemManifest {
  engine: "demucs" | "demucs_studio" | "dsp_fallback" | string;
  model?: string;
  mode?: SeparationMode;
  format?: "mp3" | "wav" | string;
  duration?: number;
  elapsed_s?: number;
  cached?: boolean;
  detected_stems: StemName[];
  stems: StemManifestEntry[];
}

export interface SeparatedStem {
  name: StemName;
  blob: Blob;
  prominencePct?: number;
  confidence?: number;
}

export interface SeparationResult {
  stems: SeparatedStem[];
  manifest?: StemManifest;
}

interface SeparateJobStatus {
  jobId: string;
  status: "running" | "done" | "error";
  progress?: number;
  stage?: string;
  detectedStems?: string[];
  engine?: string;
  model?: string;
  mode?: SeparationMode;
  elapsedS?: number;
  cached?: boolean;
  error?: string;
}

function unzipStemArchive(bytes: Uint8Array): SeparationResult {
  const archive = unzipSync(bytes);
  let manifest: StemManifest | undefined;
  const manifestEntry = Object.entries(archive).find(([path]) =>
    /(?:^|\/)manifest\.json$/i.test(path),
  );
  if (manifestEntry) {
    try {
      manifest = JSON.parse(new TextDecoder().decode(manifestEntry[1])) as StemManifest;
    } catch {
      manifest = undefined;
    }
  }

  const metaByName = new Map<string, StemManifestEntry>(
    (manifest?.stems ?? []).map((m) => [m.name, m]),
  );

  const stems: SeparatedStem[] = STEMS.flatMap((name) => {
    const entry = Object.entries(archive).find(([path]) =>
      new RegExp(`(?:^|/)${name}\\.(?:mp3|wav|m4a)$`, "i").test(path),
    );
    if (!entry) return [];
    const meta = metaByName.get(name);
    const isWav = entry[0].toLowerCase().endsWith(".wav");
    return [{
      name,
      blob: new Blob([entry[1]], {
        type: isWav ? "audio/wav" : "audio/mpeg",
      }),
      ...(meta ? { prominencePct: meta.prominence_pct, confidence: meta.confidence } : {}),
    }];
  });

  if (manifest?.stems?.length) {
    stems.sort((a, b) => (b.prominencePct ?? 0) - (a.prominencePct ?? 0));
  }

  return { stems, ...(manifest ? { manifest } : {}) };
}

async function pollAndDownloadSeparation(
  jobId: string,
  onProgress?: (pct: number, stage: string) => void,
  maxWaitMs = 600_000,
): Promise<SeparationResult> {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    await new Promise((r) => window.setTimeout(r, 1500));
    const st = await backendJson<SeparateJobStatus>(
      `/api/separate-status/${encodeURIComponent(jobId)}`,
    );
    if (st.stage || typeof st.progress === "number") {
      onProgress?.(st.progress ?? 5, st.stage ?? "Separating stems…");
    }
    if (st.status === "done") {
      onProgress?.(96, "Downloading compressed MP3 stems…");
      const dl = await backendFetch(`/api/separate-download/${encodeURIComponent(jobId)}`);
      if (!dl.ok) {
        throw new Error("Could not download separated stems archive.");
      }
      const bytes = new Uint8Array(await dl.arrayBuffer());
      onProgress?.(100, "Ready!");
      return unzipStemArchive(bytes);
    }
    if (st.status === "error") {
      throw new Error(st.error || "Stem separation failed.");
    }
  }
  throw new Error("Stem separation timed out.");
}

/**
 * Starts async commercial-grade 6-stem separation for a server-cached song ID
 * (skips re-uploading the full audio from mobile!).
 */
export async function startCachedSeparation(
  audioId: string,
  mode: SeparationMode = "fast",
  onProgress?: (pct: number, stage: string) => void,
): Promise<SeparationResult> {
  const job = await backendJson<SeparateJobStatus>("/api/separate-cached-start", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ audioId, mode }),
  });
  onProgress?.(job.progress ?? 2, job.stage ?? "Queued…");
  return pollAndDownloadSeparation(job.jobId, onProgress);
}

/**
 * Uploads an audio file to the async commercial-grade stem-separation endpoint
 * (immune to Cloudflare 100s timeouts), streams live progress, and returns compressed MP3 stems.
 */
export async function startSeparation(
  file: File | Blob,
  mode: SeparationMode = "fast",
  onProgress?: (pct: number, stage: string) => void,
): Promise<SeparationResult> {
  const form = new FormData();
  let filename = "audio.wav";
  if (file instanceof File && file.name) {
    filename = file.name;
  } else if (file.type) {
    if (file.type.includes("wav")) filename = "audio.wav";
    else if (file.type.includes("mp3") || file.type.includes("mpeg")) filename = "audio.mp3";
    else if (file.type.includes("ogg")) filename = "audio.ogg";
    else if (file.type.includes("flac")) filename = "audio.flac";
    else if (file.type.includes("webm")) filename = "audio.webm";
    else if (file.type.includes("m4a") || file.type.includes("mp4") || file.type.includes("aac"))
      filename = "audio.m4a";
  }
  form.append("file", file, filename);
  form.append("mode", mode);

  const job = await backendJson<SeparateJobStatus>("/api/separate-start", {
    method: "POST",
    body: form,
  });
  onProgress?.(job.progress ?? 2, job.stage ?? "Queued…");
  return pollAndDownloadSeparation(job.jobId, onProgress);
}
