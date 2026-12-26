import { unzipSync } from "fflate";
import { backendFetch } from "./backend";
import { STEMS, type StemName } from "./studio";

export interface StemManifestEntry {
  name: StemName;
  label: string;
  prominence_pct: number;
  confidence: number;
  active_seconds: number;
  source: string;
}

export interface StemManifest {
  engine: "demucs" | "dsp_fallback" | string;
  duration?: number;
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

/**
 * Uploads an audio file to the backend stem-separation endpoint and returns
 * ONLY the stems genuinely detected in the song, plus optional manifest metadata.
 */
export async function startSeparation(file: File | Blob): Promise<SeparationResult> {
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
  const res = await backendFetch("/api/separate", { method: "POST", body: form });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { detail?: string; error?: string };
    throw new Error(body.detail ?? body.error ?? "Could not separate stems.");
  }

  const archive = unzipSync(new Uint8Array(await res.arrayBuffer()));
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
    return [{
      name,
      blob: new Blob([entry[1]], {
        type: entry[0].toLowerCase().endsWith(".wav") ? "audio/wav" : "audio/mpeg",
      }),
      ...(meta ? { prominencePct: meta.prominence_pct, confidence: meta.confidence } : {}),
    }];
  });

  // Sort by prominence descending when manifest provides percentages
  if (manifest?.stems?.length) {
    stems.sort((a, b) => (b.prominencePct ?? 0) - (a.prominencePct ?? 0));
  }

  return { stems, ...(manifest ? { manifest } : {}) };
}
