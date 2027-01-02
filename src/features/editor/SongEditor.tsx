import { useEffect, useMemo, useRef, useState } from "react";
import {
  Clock,
  History,
  Lock,
  Music,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Scissors,
  Trash2,
  Type,
  Undo2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ChordEvent, SongSection } from "@/lib/audio-analysis";
import { pcToNote, SHARP_NOTES, transposeChord } from "@/lib/chords";
import {
  deleteRevision,
  diffSongs,
  ensureOriginalSnapshot,
  listRevisions,
  saveRevision,
  type SongRevision,
} from "@/lib/revisions";
import type { Song } from "@/lib/storage";
import {
  canRedo,
  canUndo,
  createHistory,
  pushHistory,
  redoHistory,
  undoHistory,
  type EditorHistory,
} from "./history";

type EditorTab = "chords" | "timing" | "lyrics" | "history";

const QUALITIES = ["", "m", "7", "maj7", "m7", "dim", "aug", "sus2", "sus4", "m7b5", "6", "add9"];
const SECTION_LABELS = ["Intro", "Verse", "Pre-Chorus", "Chorus", "Bridge", "Interlude", "Solo", "Outro"];

function parseChordParts(label: string): { root: string; quality: string; bass: string } {
  if (!label || label === "N") return { root: "N", quality: "", bass: "" };
  const [core = "", bass = ""] = label.split("/");
  const m = /^([A-G](?:#|b)?)(.*)$/.exec(core);
  if (!m) return { root: "C", quality: "", bass: "" };
  return { root: m[1]!, quality: m[2] ?? "", bass };
}

function buildChordLabel(root: string, quality: string, bass: string): string {
  if (root === "N") return "N";
  return `${root}${quality}${bass ? `/${bass}` : ""}`;
}

function fmtSec(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = (s % 60).toFixed(2).padStart(5, "0");
  return `${m}:${r}`;
}

interface SongEditorProps {
  song: Song;
  currentTime: number;
  onSeek?: (seconds: number) => void;
  onSave: (updated: Song) => void;
  onClose: () => void;
}

export function SongEditor({ song, currentTime, onSeek, onSave, onClose }: SongEditorProps) {
  const [tab, setTab] = useState<EditorTab>("chords");
  const [history, setHistory] = useState<EditorHistory<Song>>(() => createHistory(song));
  const [revisions, setRevisions] = useState<SongRevision[]>(() => {
    ensureOriginalSnapshot(song);
    return listRevisions(song.id);
  });
  const [snapshotLabel, setSnapshotLabel] = useState("");
  const [tapLineIdx, setTapLineIdx] = useState(0);
  const tapsRef = useRef<number[]>([]);

  const draft = history.present;
  const isDirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(song), [draft, song]);

  const applyEdit = (updater: (cur: Song) => Song) => {
    setHistory((h) => pushHistory(h, updater(h.present)));
  };

  // Keyboard shortcuts: Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z or Ctrl+Y redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT")) return;
      if (e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        setHistory((h) => undoHistory(h));
      } else if ((e.key.toLowerCase() === "z" && e.shiftKey) || e.key.toLowerCase() === "y") {
        e.preventDefault();
        setHistory((h) => redoHistory(h));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function updateChordAt(idx: number, patch: Partial<ChordEvent>) {
    applyEdit((cur) => {
      const nextChords = cur.analysis.chords.map((c, i) => (i === idx ? { ...c, ...patch } : c));
      nextChords.sort((a, b) => a.start - b.start);
      return { ...cur, analysis: { ...cur.analysis, chords: nextChords } };
    });
  }

  function splitChordAt(idx: number) {
    applyEdit((cur) => {
      const target = cur.analysis.chords[idx];
      if (!target || target.end - target.start < 0.2) return cur;
      const mid = Number(((target.start + target.end) / 2).toFixed(3));
      const nextChords = [...cur.analysis.chords];
      nextChords.splice(
        idx,
        1,
        { ...target, end: mid },
        { ...target, start: mid, end: target.end },
      );
      return { ...cur, analysis: { ...cur.analysis, chords: nextChords } };
    });
  }

  function deleteChordAt(idx: number) {
    applyEdit((cur) => {
      const nextChords = cur.analysis.chords.filter((_, i) => i !== idx);
      return { ...cur, analysis: { ...cur.analysis, chords: nextChords } };
    });
  }

  function addChordAtTime(time: number) {
    const start = Number(Math.max(0, time).toFixed(3));
    const end = Number(Math.min(draft.analysis.duration || start + 2, start + 2).toFixed(3));
    applyEdit((cur) => {
      const nextChords = [
        ...cur.analysis.chords,
        { start, end: end > start ? end : start + 2, label: cur.analysis.key.replace(/m$/, "") || "C", confidence: 1 },
      ].sort((a, b) => a.start - b.start);
      return { ...cur, analysis: { ...cur.analysis, chords: nextChords } };
    });
  }

  function bulkTransposeChords(semitones: number) {
    applyEdit((cur) => {
      const nextPc = ((cur.analysis.keyPc + semitones) % 12 + 12) % 12;
      const nextKey = `${pcToNote(nextPc)}${cur.analysis.mode === "minor" ? "m" : ""}`;
      const nextChords = cur.analysis.chords.map((c) => ({
        ...c,
        label: transposeChord(c.label, semitones, false),
      }));
      return {
        ...cur,
        analysis: { ...cur.analysis, keyPc: nextPc, key: nextKey, chords: nextChords },
      };
    });
  }

  function nudgeBeatGrid(deltaSec: number) {
    applyEdit((cur) => {
      const dur = cur.analysis.duration || 9999;
      const nextBeats = cur.analysis.beats
        .map((b) => Number((b + deltaSec).toFixed(3)))
        .filter((b) => b >= 0 && b <= dur);
      const nextDownbeats = (cur.analysis.downbeats ?? [])
        .map((b) => Number((b + deltaSec).toFixed(3)))
        .filter((b) => b >= 0 && b <= dur);
      return {
        ...cur,
        analysis: { ...cur.analysis, beats: nextBeats, downbeats: nextDownbeats },
      };
    });
  }

  function tapTempo() {
    const now = performance.now();
    const recent = tapsRef.current.filter((t) => now - t < 3000);
    recent.push(now);
    tapsRef.current = recent;
    if (recent.length >= 2) {
      const gaps = recent.slice(1).map((t, i) => t - recent[i]!);
      const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      const bpm = Math.round(60000 / avg);
      if (bpm >= 40 && bpm <= 220) {
        applyEdit((cur) => ({ ...cur, analysis: { ...cur.analysis, bpm } }));
      }
    }
  }

  function updateSections(nextSections: SongSection[]) {
    applyEdit((cur) => ({
      ...cur,
      analysis: { ...cur.analysis, sections: nextSections },
    }));
  }

  const nonEmptyLyricLines = useMemo(
    () =>
      draft.lyrics
        .replace(/\r/g, "")
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !/^\s*\[.*\]\s*$/.test(l)),
    [draft.lyrics],
  );

  function stampLineSync(idx: number) {
    const text = nonEmptyLyricLines[idx];
    if (!text) return;
    const t = Number(Math.max(0, currentTime).toFixed(2));
    applyEdit((cur) => {
      const nextSynced = [...(cur.syncedLyrics ?? [])];
      nextSynced[idx] = { ...(nextSynced[idx] ?? { text }), time: t, text };
      return { ...cur, syncedLyrics: nextSynced };
    });
    setTapLineIdx(Math.min(nonEmptyLyricLines.length - 1, idx + 1));
    toast.success(`Stamped line ${idx + 1} at ${fmtSec(t)}`);
  }

  function handleSaveAll() {
    ensureOriginalSnapshot(song);
    if (isDirty) {
      saveRevision(draft, `Edited ${new Date().toLocaleTimeString()}`);
    }
    onSave(draft);
    setRevisions(listRevisions(song.id));
    toast.success("Changes saved (snapshot added to History)");
  }

  function handleSaveNamedSnapshot() {
    ensureOriginalSnapshot(song);
    try {
      saveRevision(draft, snapshotLabel || `Checkpoint ${revisions.length}`);
      setSnapshotLabel("");
      setRevisions(listRevisions(song.id));
      toast.success("Snapshot saved to Version History");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save snapshot");
    }
  }

  function handleRestoreRevision(rev: SongRevision) {
    if (!window.confirm(`Restore "${rev.label}"? Your current draft will be backed up first.`)) {
      return;
    }
    ensureOriginalSnapshot(song);
    if (isDirty) {
      saveRevision(draft, "Auto-backup before restore");
    }
    const restored = JSON.parse(JSON.stringify(rev.snapshot)) as Song;
    applyEdit(() => restored);
    setRevisions(listRevisions(song.id));
    toast.success(`Loaded "${rev.label}" — click Save Changes to commit.`);
  }

  return (
    <section className="panel mt-4 space-y-4 border-primary/40 p-4" aria-label="Song Editor">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">Edit Sheet</h2>
          {isDirty && (
            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
              Unsaved
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            disabled={!canUndo(history)}
            onClick={() => setHistory((h) => undoHistory(h))}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <Undo2 className="size-3.5" />
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!canRedo(history)}
            onClick={() => setHistory((h) => redoHistory(h))}
            title="Redo (Ctrl+Shift+Z)"
            aria-label="Redo"
          >
            <Redo2 className="size-3.5" />
          </Button>
          <Button size="sm" onClick={handleSaveAll} disabled={!isDirty} className="gap-1.5">
            <Save className="size-3.5" /> Save
          </Button>
          <Button size="sm" variant="ghost" onClick={onClose} aria-label="Close editor">
            <X className="size-4" />
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-4 gap-1 rounded-lg bg-surface-2 p-1 text-xs">
        {(
          [
            { id: "chords", label: "Chords", Icon: Music },
            { id: "timing", label: "Timing", Icon: Clock },
            { id: "lyrics", label: "Lyrics", Icon: Type },
            { id: "history", label: "History", Icon: History },
          ] as const
        ).map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 font-medium transition ${
              tab === id ? "bg-background text-foreground shadow" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icon className="size-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* CHORDS TAB */}
      {tab === "chords" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="secondary" onClick={() => bulkTransposeChords(-1)}>
                All −1 st
              </Button>
              <Button size="sm" variant="secondary" onClick={() => bulkTransposeChords(1)}>
                All +1 st
              </Button>
            </div>
            <Button size="sm" onClick={() => addChordAtTime(currentTime)} className="gap-1">
              <Plus className="size-3.5" /> Add @ {fmtSec(currentTime)}
            </Button>
          </div>

          <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {draft.analysis.chords.length === 0 && (
              <p className="py-6 text-center text-xs text-muted-foreground">
                No chord segments yet. Tap “Add” above to place a chord.
              </p>
            )}
            {draft.analysis.chords.map((c, idx) => {
              const parts = parseChordParts(c.label);
              return (
                <div
                  key={`${idx}-${c.start}`}
                  className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border/60 bg-surface-2/60 p-2 text-xs"
                >
                  <button
                    type="button"
                    className="font-mono text-[11px] text-primary underline"
                    onClick={() => onSeek?.(c.start)}
                    title="Jump playback to this chord"
                  >
                    {fmtSec(c.start)}
                  </button>
                  <select
                    aria-label={`Chord root ${idx + 1}`}
                    value={parts.root}
                    onChange={(e) =>
                      updateChordAt(idx, {
                        label: buildChordLabel(e.target.value, parts.quality, parts.bass),
                      })
                    }
                    className="rounded border border-border bg-background px-1.5 py-1 font-mono"
                  >
                    <option value="N">N</option>
                    {SHARP_NOTES.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                  {parts.root !== "N" && (
                    <>
                      <select
                        aria-label={`Chord quality ${idx + 1}`}
                        value={QUALITIES.includes(parts.quality) ? parts.quality : ""}
                        onChange={(e) =>
                          updateChordAt(idx, {
                            label: buildChordLabel(parts.root, e.target.value, parts.bass),
                          })
                        }
                        className="rounded border border-border bg-background px-1.5 py-1 font-mono"
                      >
                        {QUALITIES.map((q) => (
                          <option key={q} value={q}>
                            {q || "maj"}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label={`Slash bass ${idx + 1}`}
                        value={parts.bass}
                        onChange={(e) =>
                          updateChordAt(idx, {
                            label: buildChordLabel(parts.root, parts.quality, e.target.value),
                          })
                        }
                        className="rounded border border-border bg-background px-1.5 py-1 font-mono"
                      >
                        <option value="">/root</option>
                        {SHARP_NOTES.map((n) => (
                          <option key={n} value={n}>
                            /{n}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                  <div className="ml-auto flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-1.5 font-mono text-[10px]"
                      onClick={() => updateChordAt(idx, { start: Math.max(0, Number((c.start - 0.1).toFixed(3))) })}
                      title="Nudge start earlier (-0.1s)"
                    >
                      −.1s
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-1.5 font-mono text-[10px]"
                      onClick={() => updateChordAt(idx, { start: Number((c.start + 0.1).toFixed(3)) })}
                      title="Nudge start later (+0.1s)"
                    >
                      +.1s
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-1.5"
                      onClick={() => splitChordAt(idx)}
                      title="Split chord segment in half"
                      aria-label="Split chord"
                    >
                      <Scissors className="size-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-1.5 text-destructive"
                      onClick={() => deleteChordAt(idx)}
                      title="Delete chord"
                      aria-label="Delete chord"
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TIMING & SECTIONS TAB */}
      {tab === "timing" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Tempo (BPM)</Label>
              <div className="flex gap-1.5">
                <Input
                  type="number"
                  min={40}
                  max={220}
                  value={Math.round(draft.analysis.bpm)}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n) && n >= 40 && n <= 220) {
                      applyEdit((cur) => ({ ...cur, analysis: { ...cur.analysis, bpm: Math.round(n) } }));
                    }
                  }}
                  className="font-mono text-xs"
                />
                <Button size="sm" variant="secondary" onClick={tapTempo}>
                  Tap
                </Button>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Time Signature</Label>
              <select
                value={draft.analysis.timeSignature}
                onChange={(e) =>
                  applyEdit((cur) => ({
                    ...cur,
                    analysis: { ...cur.analysis, timeSignature: Number(e.target.value) },
                  }))
                }
                className="h-9 w-full rounded-md border border-border bg-background px-2 font-mono text-xs"
              >
                <option value={3}>3 / 4</option>
                <option value={4}>4 / 4</option>
                <option value={6}>6 / 8</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Key Root</Label>
              <select
                value={draft.analysis.keyPc}
                onChange={(e) => {
                  const pc = Number(e.target.value);
                  applyEdit((cur) => ({
                    ...cur,
                    analysis: {
                      ...cur.analysis,
                      keyPc: pc,
                      key: `${pcToNote(pc)}${cur.analysis.mode === "minor" ? "m" : ""}`,
                    },
                  }));
                }}
                className="h-9 w-full rounded-md border border-border bg-background px-2 font-mono text-xs"
              >
                {SHARP_NOTES.map((n, pc) => (
                  <option key={n} value={pc}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Mode</Label>
              <select
                value={draft.analysis.mode}
                onChange={(e) => {
                  const mode = e.target.value as "major" | "minor";
                  applyEdit((cur) => ({
                    ...cur,
                    analysis: {
                      ...cur.analysis,
                      mode,
                      key: `${pcToNote(cur.analysis.keyPc)}${mode === "minor" ? "m" : ""}`,
                    },
                  }));
                }}
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
              >
                <option value="major">Major</option>
                <option value="minor">Minor</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Nudge Beat Grid Offset</Label>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => nudgeBeatGrid(-0.05)}>
                −50 ms
              </Button>
              <Button size="sm" variant="secondary" onClick={() => nudgeBeatGrid(-0.01)}>
                −10 ms
              </Button>
              <Button size="sm" variant="secondary" onClick={() => nudgeBeatGrid(0.01)}>
                +10 ms
              </Button>
              <Button size="sm" variant="secondary" onClick={() => nudgeBeatGrid(0.05)}>
                +50 ms
              </Button>
            </div>
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            <div className="flex items-center justify-between">
              <Label className="text-xs">Song Sections</Label>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const list = [...(draft.analysis.sections ?? [])];
                  const start = Number(currentTime.toFixed(2));
                  const end = Number(Math.min(draft.analysis.duration || start + 16, start + 16).toFixed(2));
                  list.push({ start, end: Math.max(start + 1, end), label: "Verse" });
                  list.sort((a, b) => a.start - b.start);
                  updateSections(list);
                }}
                className="gap-1"
              >
                <Plus className="size-3.5" /> Add @ {fmtSec(currentTime)}
              </Button>
            </div>
            {(draft.analysis.sections ?? []).length === 0 ? (
              <p className="text-xs text-muted-foreground">No detected sections yet.</p>
            ) : (
              (draft.analysis.sections ?? []).map((sec, idx) => (
                <div key={idx} className="flex items-center gap-2 rounded-lg bg-surface-2/60 p-2 text-xs">
                  <select
                    value={sec.label}
                    onChange={(e) => {
                      const next = [...(draft.analysis.sections ?? [])];
                      next[idx] = { ...sec, label: e.target.value };
                      updateSections(next);
                    }}
                    className="rounded border border-border bg-background px-1.5 py-1"
                  >
                    {SECTION_LABELS.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="font-mono text-[11px] text-primary underline"
                    onClick={() => onSeek?.(sec.start)}
                  >
                    {fmtSec(sec.start)} – {fmtSec(sec.end)}
                  </button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto h-7 px-1.5 text-destructive"
                    onClick={() =>
                      updateSections((draft.analysis.sections ?? []).filter((_, i) => i !== idx))
                    }
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* LYRICS TAB */}
      {tab === "lyrics" && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {["Intro", "Verse", "Chorus", "Bridge", "Outro"].map((tag) => (
              <Button
                key={tag}
                size="sm"
                variant="outline"
                className="h-7 px-2 text-[11px]"
                onClick={() =>
                  applyEdit((cur) => ({
                    ...cur,
                    lyrics: `${cur.lyrics ? cur.lyrics.trimEnd() + "\n\n" : ""}[${tag}]\n`,
                  }))
                }
              >
                + [{tag}]
              </Button>
            ))}
          </div>

          <div className="space-y-1">
            <Label htmlFor="editor-lyrics" className="text-xs">
              Original Lyrics
            </Label>
            <Textarea
              id="editor-lyrics"
              rows={7}
              value={draft.lyrics}
              onChange={(e) => applyEdit((cur) => ({ ...cur, lyrics: e.target.value }))}
              className="font-mono text-xs"
              placeholder="[Verse]\nEnter or edit lyrics..."
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="editor-roman" className="text-xs">
              Transliteration (Hinglish / Tanglish)
            </Label>
            <Textarea
              id="editor-roman"
              rows={5}
              value={draft.romanized}
              onChange={(e) => applyEdit((cur) => ({ ...cur, romanized: e.target.value }))}
              className="font-mono text-xs"
              placeholder="Optional parallel romanized lines..."
            />
          </div>

          {nonEmptyLyricLines.length > 0 && (
            <div className="space-y-2 border-t border-border pt-3">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs">Tap-to-Sync Line Timestamps</Label>
                <span className="font-mono text-[11px] text-primary">Now: {fmtSec(currentTime)}</span>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={() => stampLineSync(tapLineIdx)}>
                  Stamp line {tapLineIdx + 1} @ {fmtSec(currentTime)}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setTapLineIdx(0)}
                >
                  Restart
                </Button>
              </div>
              <p className="truncate rounded bg-surface-2 px-2 py-1.5 text-xs text-muted-foreground">
                Next: “{nonEmptyLyricLines[tapLineIdx] ?? "—"}”
              </p>
            </div>
          )}
        </div>
      )}

      {/* HISTORY TAB */}
      {tab === "history" && (
        <div className="space-y-3">
          <div className="flex gap-2">
            <Input
              value={snapshotLabel}
              onChange={(e) => setSnapshotLabel(e.target.value)}
              placeholder="Optional snapshot label (e.g. Pre-capo chorus fix)"
              className="text-xs"
            />
            <Button size="sm" variant="secondary" onClick={handleSaveNamedSnapshot}>
              Save Snapshot
            </Button>
          </div>

          <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
            {revisions.map((rev) => {
              const diff = diffSongs(rev.snapshot, draft);
              return (
                <div
                  key={rev.id}
                  className="rounded-lg border border-border/60 bg-surface-2/60 p-3 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="flex items-center gap-1.5 font-semibold">
                        {rev.locked && <Lock className="size-3 text-amber-400" />}
                        {rev.label}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {new Date(rev.createdAt).toLocaleString()} · {diff.items.join(" · ")}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 px-2 text-[11px]"
                        onClick={() => handleRestoreRevision(rev)}
                      >
                        <RotateCcw className="size-3" /> Restore
                      </Button>
                      {!rev.locked && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-1.5 text-destructive"
                          onClick={() => {
                            if (deleteRevision(song.id, rev.id)) {
                              setRevisions(listRevisions(song.id));
                              toast.success("Revision removed");
                            }
                          }}
                          aria-label="Delete revision"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
