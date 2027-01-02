import type { Song } from "./storage";

export interface SongRevision {
  id: string;
  songId: string;
  label: string;
  createdAt: number;
  locked: boolean;
  snapshot: Song;
}

export interface SongDiffSummary {
  chordsChanged: number;
  chordCountDelta: number;
  bpmChanged: boolean;
  keyChanged: boolean;
  timeSigChanged: boolean;
  sectionsChanged: boolean;
  lyricsChanged: boolean;
  romanizedChanged: boolean;
  items: string[];
}

const REV_KEY_PREFIX = "chordlab.revisions.v1.";
const MAX_UNLOCKED_REVISIONS = 25;

function revKey(songId: string): string {
  return `${REV_KEY_PREFIX}${songId}`;
}

function deepClone<T>(val: T): T {
  if (typeof structuredClone === "function") return structuredClone(val);
  return JSON.parse(JSON.stringify(val)) as T;
}

function makeRevId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `rev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function writeRevisions(songId: string, list: SongRevision[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(revKey(songId), JSON.stringify(list));
  } catch (err) {
    const isQuota =
      err instanceof DOMException &&
      (err.name === "QuotaExceededError" || err.name === "NS_ERROR_DOM_QUOTA_REACHED");
    if (isQuota) {
      throw new Error("Storage is full — delete an older revision snapshot to free space.");
    }
    throw err;
  }
}

export function listRevisions(songId: string): SongRevision[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(revKey(songId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as SongRevision[])
      .filter((r) => r && typeof r.id === "string" && r.snapshot && r.snapshot.analysis)
      .sort((a, b) => {
        if (a.locked !== b.locked) return a.locked ? 1 : -1; // keep locked original visible at bottom
        return b.createdAt - a.createdAt;
      });
  } catch {
    return [];
  }
}

/**
 * Ensures the song's untouched initial AI analysis is recorded once as a locked baseline.
 */
export function ensureOriginalSnapshot(song: Song): SongRevision {
  const existing = listRevisions(song.id);
  const locked = existing.find((r) => r.locked);
  if (locked) return locked;
  const baseline: SongRevision = {
    id: `orig-${song.id}`,
    songId: song.id,
    label: "Original AI analysis",
    createdAt: song.createdAt || Date.now(),
    locked: true,
    snapshot: deepClone(song),
  };
  writeRevisions(song.id, [...existing, baseline]);
  return baseline;
}

export function saveRevision(song: Song, label: string, locked = false): SongRevision {
  const existing = listRevisions(song.id);
  const entry: SongRevision = {
    id: makeRevId(),
    songId: song.id,
    label: label.trim() || `Snapshot ${new Date().toLocaleTimeString()}`,
    createdAt: Date.now(),
    locked,
    snapshot: deepClone(song),
  };
  const lockedList = existing.filter((r) => r.locked);
  const unlockedList = [entry, ...existing.filter((r) => !r.locked)].slice(
    0,
    MAX_UNLOCKED_REVISIONS,
  );
  writeRevisions(song.id, [...unlockedList, ...lockedList]);
  return entry;
}

export function deleteRevision(songId: string, revisionId: string): boolean {
  const existing = listRevisions(songId);
  const target = existing.find((r) => r.id === revisionId);
  if (!target || target.locked) return false;
  writeRevisions(
    songId,
    existing.filter((r) => r.id !== revisionId),
  );
  return true;
}

export function diffSongs(before: Song, after: Song): SongDiffSummary {
  const bc = before.analysis.chords;
  const ac = after.analysis.chords;
  const maxLen = Math.max(bc.length, ac.length);
  let chordsChanged = 0;
  for (let i = 0; i < maxLen; i++) {
    const x = bc[i];
    const y = ac[i];
    if (
      !x ||
      !y ||
      x.label !== y.label ||
      Math.abs(x.start - y.start) > 0.01 ||
      Math.abs(x.end - y.end) > 0.01
    ) {
      chordsChanged++;
    }
  }
  const bpmChanged = Math.round(before.analysis.bpm) !== Math.round(after.analysis.bpm);
  const keyChanged =
    before.analysis.key !== after.analysis.key || before.analysis.mode !== after.analysis.mode;
  const timeSigChanged = before.analysis.timeSignature !== after.analysis.timeSignature;
  const sectionsChanged =
    JSON.stringify(before.analysis.sections ?? []) !==
    JSON.stringify(after.analysis.sections ?? []);
  const lyricsChanged = before.lyrics !== after.lyrics;
  const romanizedChanged = before.romanized !== after.romanized;

  const items: string[] = [];
  if (chordsChanged > 0) items.push(`${chordsChanged} chord slot(s) edited`);
  if (bpmChanged) items.push(`BPM ${Math.round(before.analysis.bpm)} → ${Math.round(after.analysis.bpm)}`);
  if (keyChanged) items.push(`Key ${before.analysis.key} → ${after.analysis.key}`);
  if (timeSigChanged) items.push(`Meter ${before.analysis.timeSignature}/4 → ${after.analysis.timeSignature}/4`);
  if (sectionsChanged) items.push("Sections updated");
  if (lyricsChanged) items.push("Lyrics updated");
  if (romanizedChanged) items.push("Transliteration updated");
  if (items.length === 0) items.push("No differences");

  return {
    chordsChanged,
    chordCountDelta: ac.length - bc.length,
    bpmChanged,
    keyChanged,
    timeSigChanged,
    sectionsChanged,
    lyricsChanged,
    romanizedChanged,
    items,
  };
}
