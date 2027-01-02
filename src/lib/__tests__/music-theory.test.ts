import { describe, expect, it } from "vitest";
import { transposeChord } from "../chords";
import { estimateKeyFromChords, normalizeChordLabel, parseChords } from "../chordmini";
import { noteToFrequency } from "../daw-audio";
import { normalizeFlatNoteName, noteNameToMidi } from "../real-instruments";

describe("flat note normalization & frequencies", () => {
  it("normalizes flat and sharp pitch names to canonical flat notation without mangling b into B", () => {
    expect(normalizeFlatNoteName("Db")).toBe("Db");
    expect(normalizeFlatNoteName("C#")).toBe("Db");
    expect(normalizeFlatNoteName("d#")).toBe("Eb");
    expect(normalizeFlatNoteName("F#")).toBe("Gb");
    expect(normalizeFlatNoteName("g#")).toBe("Ab");
    expect(normalizeFlatNoteName("A#")).toBe("Bb");
    expect(normalizeFlatNoteName("bb")).toBe("Bb");
    expect(normalizeFlatNoteName("b")).toBe("B");
    expect(noteNameToMidi("Db4")).toBe(61);
    expect(noteNameToMidi("C#4")).toBe(61);
    expect(noteNameToMidi("Bb4")).toBe(70);
    expect(noteNameToMidi("A#4")).toBe(70);
  });

  it("computes equal frequencies for enharmonic flat and sharp notes", () => {
    expect(noteToFrequency("Db4")).toBeCloseTo(noteToFrequency("C#4"), 4);
    expect(noteToFrequency("Eb4")).toBeCloseTo(noteToFrequency("D#4"), 4);
    expect(noteToFrequency("Bb4")).toBeCloseTo(noteToFrequency("A#4"), 4);
    expect(noteToFrequency("A4")).toBeCloseTo(440, 4);
  });
});

describe("chordmini parsing & normalization", () => {
  it("computes end = start + duration instead of treating duration as an absolute timestamp", () => {
    const chords = parseChords({
      chords: [
        { start: 10, duration: 2.5, chord: "A:min7/b3" },
        { start: 12.5, end: 15, chord: "C:maj" },
      ],
    });
    expect(chords).toHaveLength(2);
    expect(chords[0]).toMatchObject({ start: 10, end: 12.5, label: "Am7" });
    expect(chords[1]).toMatchObject({ start: 12.5, end: 15, label: "C" });
  });

  it("normalizes Harte chord labels and no-chord tokens", () => {
    expect(normalizeChordLabel("N")).toBe("N");
    expect(normalizeChordLabel("N.C.")).toBe("N");
    expect(normalizeChordLabel("F#:min")).toBe("F#m");
    expect(normalizeChordLabel("G:7")).toBe("G7");
  });

  it("estimates key from a clear I-V-vi-IV progression", () => {
    const key = estimateKeyFromChords([
      { start: 0, end: 2, label: "C", confidence: 1 },
      { start: 2, end: 4, label: "G", confidence: 1 },
      { start: 4, end: 6, label: "Am", confidence: 1 },
      { start: 6, end: 8, label: "F", confidence: 1 },
      { start: 8, end: 10, label: "C", confidence: 1 },
    ]);
    expect(key).toEqual({ pc: 0, mode: "major" });
  });
});

describe("transposition & capo math", () => {
  it("computes capo shapes relative to sounding key", () => {
    // Song in D major with capo on fret 2 -> play C major shapes
    expect(transposeChord("D", -2, false)).toBe("C");
    expect(transposeChord("A", -2, false)).toBe("G");
    expect(transposeChord("Bm", -2, false)).toBe("Am");
    expect(transposeChord("G", -2, false)).toBe("F");
    // Respects flats
    expect(transposeChord("C", -2, true)).toBe("Bb");
  });
});
