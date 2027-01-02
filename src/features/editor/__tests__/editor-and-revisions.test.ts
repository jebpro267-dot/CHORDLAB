import { afterEach, describe, expect, it } from "vitest";
import { detectIndicScript } from "@/lib/export";
import {
  deleteRevision,
  diffSongs,
  ensureOriginalSnapshot,
  listRevisions,
  saveRevision,
} from "@/lib/revisions";
import { buildSheet, formatOrdinalFret, lyricMatchScore, sheetToText } from "@/lib/sheet";
import type { Song } from "@/lib/storage";
import {
  canRedo,
  canUndo,
  createHistory,
  pushHistory,
  redoHistory,
  undoHistory,
} from "../history";

function makeSong(overrides: Partial<Song> = {}): Song {
  return {
    id: overrides.id ?? "s-phase2",
    title: overrides.title ?? "Phase 2 Song",
    artist: "Artist",
    createdAt: 1700000000000,
    lyrics: overrides.lyrics ?? "[Verse]\nHello world today",
    romanized: overrides.romanized ?? "",
    romanizationStyle: "auto",
    capo: 0,
    transpose: 0,
    notes: "",
    analysis: overrides.analysis ?? {
      duration: 24,
      bpm: 120,
      beats: [0, 0.5, 1, 1.5, 2],
      downbeats: [0, 2],
      sections: [
        { start: 0, end: 12, label: "Intro" },
        { start: 12, end: 24, label: "Chorus" },
      ],
      key: "C",
      keyPc: 0,
      mode: "major",
      timeSignature: 4,
      chords: [
        { start: 0, end: 4, label: "C", confidence: 0.9 },
        { start: 4, end: 8, label: "G", confidence: 0.9 },
        { start: 12, end: 16, label: "Am", confidence: 0.9 },
        { start: 16, end: 24, label: "F", confidence: 0.9 },
      ],
      beatChords: ["C", "G", "Am", "F"],
    },
  };
}

afterEach(() => {
  localStorage.clear();
});

describe("editor undo/redo history stack", () => {
  it("supports push, undo, redo, branch clearing, and step caps", () => {
    let h = createHistory(0);
    expect(canUndo(h)).toBe(false);
    expect(canRedo(h)).toBe(false);

    h = pushHistory(h, 1, 3);
    h = pushHistory(h, 2, 3);
    h = pushHistory(h, 3, 3);
    h = pushHistory(h, 4, 3);
    expect(h.present).toBe(4);
    expect(h.past).toEqual([1, 2, 3]);

    h = undoHistory(h);
    expect(h.present).toBe(3);
    expect(canRedo(h)).toBe(true);

    h = redoHistory(h);
    expect(h.present).toBe(4);

    h = undoHistory(h);
    h = pushHistory(h, 99, 3);
    expect(canRedo(h)).toBe(false);
    expect(h.present).toBe(99);
  });
});

describe("version history revisions & diff", () => {
  it("locks the original AI baseline and blocks deletion", () => {
    const base = makeSong();
    const orig = ensureOriginalSnapshot(base);
    expect(orig.locked).toBe(true);
    expect(deleteRevision(base.id, orig.id)).toBe(false);

    const edited = makeSong({
      lyrics: "[Chorus]\nUpdated line",
      analysis: { ...base.analysis, bpm: 128, key: "D", keyPc: 2 },
    });
    const snap = saveRevision(edited, "Manual tweak");
    const revs = listRevisions(base.id);
    expect(revs).toHaveLength(2);
    expect(revs[0]!.id).toBe(snap.id);
    expect(revs[1]!.locked).toBe(true);

    const diff = diffSongs(base, edited);
    expect(diff.bpmChanged).toBe(true);
    expect(diff.keyChanged).toBe(true);
    expect(diff.lyricsChanged).toBe(true);
    expect(deleteRevision(base.id, snap.id)).toBe(true);
    expect(listRevisions(base.id)).toHaveLength(1);
  });
});

describe("sheet alignment, ordinals & Indic script detection", () => {
  it("formats capo ordinals accurately", () => {
    expect(formatOrdinalFret(1)).toBe("1st");
    expect(formatOrdinalFret(2)).toBe("2nd");
    expect(formatOrdinalFret(3)).toBe("3rd");
    expect(formatOrdinalFret(4)).toBe("4th");
    expect(formatOrdinalFret(11)).toBe("11th");
    expect(formatOrdinalFret(12)).toBe("12th");
  });

  it("does not misclassify parenthesized lyrics as section headers", () => {
    const song = makeSong({ lyrics: "(Ooh yeah baby)\nSing it out loud" });
    const sheet = buildSheet(song.analysis, song.lyrics);
    const sectionNames = sheet.sections.map((s) => s.name);
    expect(sectionNames).not.toContain("Ooh Yeah Baby");
  });

  it("uses analysis.sections in instrumental sheets and computes token match scores", () => {
    const song = makeSong({ lyrics: "" });
    const sheet = buildSheet(song.analysis, "");
    expect(sheet.sections.map((s) => s.name)).toEqual(["Intro", "Chorus"]);
    const txt = sheetToText(sheet, {
      title: song.title,
      artist: song.artist,
      key: "D",
      bpm: 120,
      capo: 2,
      transpose: 0,
      useFlats: false,
      showRoman: false,
    });
    expect(txt).toContain("Capo: 2nd fret");
    expect(lyricMatchScore("never gonna give you up", "never gonna give u up")).toBeGreaterThan(0.75);
    expect(lyricMatchScore("alpha beta", "zzzz yyyy")).toBeLessThan(0.2);
  });

  it("detects Tamil and Devanagari scripts for offline Noto TTF PDF export", () => {
    expect(detectIndicScript("சோர்ந்து போகாதே")).toBe("tamil");
    expect(detectIndicScript("तुम ही हो")).toBe("devanagari");
    expect(detectIndicScript("Let it be")).toBeNull();
  });
});
