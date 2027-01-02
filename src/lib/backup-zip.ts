/**
 * Full offline `.chordlab.zip` backup & restore archive built with `fflate` (zero extra deps).
 * Bundles songs, version history revisions, practice logs, SM-2 cards, and setlists.
 */

import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  loadPracticeGoal,
  loadPracticeLog,
  loadSm2Cards,
  savePracticeGoal,
  savePracticeLog,
  saveSm2Cards,
  type PracticeGoal,
  type PracticeLogEntry,
  type Sm2Card,
} from "./sm2";
import { listSetlists, saveSetlist, type Setlist } from "./setlists";
import { listSongs, saveSong, type Song } from "./storage";

export interface BackupPayload {
  schema: "chordlab-backup-v1";
  exportedAt: string;
  songs: Song[];
  setlists: Setlist[];
  sm2Cards: Sm2Card[];
  practiceLog: PracticeLogEntry[];
  practiceGoal?: PracticeGoal;
}

export function buildBackupPayload(): BackupPayload {
  return {
    schema: "chordlab-backup-v1",
    exportedAt: new Date().toISOString(),
    songs: listSongs(),
    setlists: listSetlists(),
    sm2Cards: loadSm2Cards(),
    practiceLog: loadPracticeLog(),
    practiceGoal: loadPracticeGoal(),
  };
}

export function applyBackupPayload(parsed: Partial<BackupPayload>): {
  songsRestored: number;
  setlistsRestored: number;
  cardsRestored: number;
  logsRestored: number;
} {
  let songsRestored = 0;
  if (Array.isArray(parsed.songs)) {
    for (const s of parsed.songs) {
      if (s && s.id && s.title && s.analysis && Array.isArray(s.analysis.chords)) {
        saveSong(s);
        songsRestored++;
      }
    }
  }
  let setlistsRestored = 0;
  if (Array.isArray(parsed.setlists)) {
    for (const sl of parsed.setlists) {
      if (sl && sl.id && sl.name && Array.isArray(sl.items)) {
        saveSetlist(sl);
        setlistsRestored++;
      }
    }
  }
  let cardsRestored = 0;
  if (Array.isArray(parsed.sm2Cards) && parsed.sm2Cards.length) {
    saveSm2Cards(parsed.sm2Cards);
    cardsRestored = parsed.sm2Cards.length;
  }
  let logsRestored = 0;
  if (Array.isArray(parsed.practiceLog) && parsed.practiceLog.length) {
    const merged = new Map<string, PracticeLogEntry>();
    for (const e of loadPracticeLog()) merged.set(e.date, e);
    for (const e of parsed.practiceLog) {
      if (!e || typeof e.date !== "string") continue;
      const cur = merged.get(e.date);
      if (!cur || e.minutes >= cur.minutes) {
        merged.set(e.date, e);
      }
      logsRestored++;
    }
    savePracticeLog(Array.from(merged.values()));
  }
  if (parsed.practiceGoal && typeof parsed.practiceGoal.dailyMinutes === "number") {
    savePracticeGoal(parsed.practiceGoal);
  }
  return { songsRestored, setlistsRestored, cardsRestored, logsRestored };
}

export function createBackupZipBytes(): Uint8Array {
  const payload = buildBackupPayload();
  return zipSync({
    "backup.json": strToU8(JSON.stringify(payload, null, 2)),
  });
}

export function downloadBackupZip() {
  const bytes = createBackupZipBytes();
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `chordlab-backup-${new Date().toISOString().slice(0, 10)}.chordlab.zip`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function restoreBackupZipBytes(bytes: Uint8Array): {
  songsRestored: number;
  setlistsRestored: number;
  cardsRestored: number;
  logsRestored: number;
} {
  const entries = unzipSync(bytes);
  const raw = entries["backup.json"];
  if (!raw) throw new Error("Invalid .chordlab.zip archive: missing backup.json");
  const parsed = JSON.parse(strFromU8(raw)) as Partial<BackupPayload>;
  if (parsed.schema !== "chordlab-backup-v1") {
    throw new Error("Unsupported backup archive version.");
  }
  return applyBackupPayload(parsed);
}
