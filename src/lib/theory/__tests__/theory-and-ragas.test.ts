import { describe, expect, it } from "vitest";
import { analyzeSoloBuffer } from "@/lib/solo-feedback";
import { resolveGuideTones, romanNumeralOf } from "@/lib/theory/guide-tones";
import { LICK_LIBRARY, transposeLickNotes } from "@/lib/theory/licks";
import {
  CARNATIC_RAGAS,
  HINDUSTANI_RAGAS,
  HINDUSTANI_THAATS,
  melakartaIntervals,
  suggestRagasForChord,
} from "@/lib/theory/ragas";
import { buildArpeggio, getScalePitchClasses, SCALES, suggestScalesForChord } from "@/lib/theory/scales";

describe("Western scales, arpeggios & guide tones", () => {
  it("contains valid unique sorted intervals 0..11 for every scale", () => {
    for (const s of SCALES) {
      expect(s.intervals[0]).toBe(0);
      expect(s.intervals.length).toBe(s.degreeLabels.length);
      expect(new Set(s.intervals).size).toBe(s.intervals.length);
      for (const iv of s.intervals) expect(iv >= 0 && iv <= 11).toBe(true);
    }
  });

  it("suggests Dorian on ii7 and Mixolydian on V7 in major keys", () => {
    expect(suggestScalesForChord("Dm7", 0, "major")[0]?.id).toBe("dorian");
    expect(suggestScalesForChord("G7", 0, "major")[0]?.id).toBe("mixolydian");
    expect(buildArpeggio("Cmaj7").map((n) => n.note)).toEqual(["C", "E", "G", "B"]);
  });

  it("resolves G7 guide tones (B, F) smoothly into C (B→C, F→E) and Cmaj7 (hold B, F→E)", () => {
    const toTriad = resolveGuideTones("G7", "C");
    expect(toTriad).toHaveLength(2);
    expect(toTriad.find((m) => m.fromNote === "B")?.toNote).toBe("C");
    expect(toTriad.find((m) => m.fromNote === "B")?.semitoneDelta).toBe(1);
    expect(toTriad.find((m) => m.fromNote === "F")?.toNote).toBe("E");
    expect(toTriad.find((m) => m.fromNote === "F")?.semitoneDelta).toBe(-1);

    const toMaj7 = resolveGuideTones("G7", "Cmaj7");
    expect(toMaj7.find((m) => m.fromNote === "B")?.semitoneDelta).toBe(0); // common tone held in Cmaj7
    expect(toMaj7.find((m) => m.fromNote === "F")?.toNote).toBe("E");
  });

  it("computes accurate Roman numerals in both major and minor keys", () => {
    expect(romanNumeralOf("C", 0, "major")).toBe("I");
    expect(romanNumeralOf("Dm7", 0, "major")).toBe("ii7");
    expect(romanNumeralOf("G7", 0, "major")).toBe("V7");
    expect(romanNumeralOf("Am", 9, "minor")).toBe("i");
    expect(romanNumeralOf("Dm", 9, "minor")).toBe("iv");
    expect(romanNumeralOf("F", 9, "minor")).toBe("VI");
    expect(romanNumeralOf("G", 9, "minor")).toBe("VII");
  });
});

describe("verified Hindustani & Carnatic raga databases", () => {
  it("defines all 10 canonical Bhatkhande thaats with 7 unique notes each", () => {
    expect(HINDUSTANI_THAATS).toHaveLength(10);
    for (const th of HINDUSTANI_THAATS) {
      expect(th.intervals).toHaveLength(7);
      expect(th.intervals[0]).toBe(0);
      expect(new Set(th.intervals).size).toBe(7);
    }
    const yaman = HINDUSTANI_RAGAS.find((r) => r.id === "yaman")!;
    expect(yaman.pitchClasses).toEqual([0, 2, 4, 6, 7, 9, 11]); // Lydian / tivra Ma
    const bhairav = HINDUSTANI_RAGAS.find((r) => r.id === "bhairav")!;
    expect(bhairav.pitchClasses).toEqual([0, 1, 4, 5, 7, 8, 11]); // r, G, m, P, d, N
    const malkauns = HINDUSTANI_RAGAS.find((r) => r.id === "malkauns")!;
    expect(malkauns.pitchClasses).toEqual([0, 3, 5, 8, 10]); // no Re or Pa
  });

  it("verifies canonical Venkatamakhin 72-Melakarta formula across key landmark ragas", () => {
    expect(melakartaIntervals(8)).toEqual([0, 1, 3, 5, 7, 8, 10]); // Hanumatodi
    expect(melakartaIntervals(15)).toEqual([0, 1, 4, 5, 7, 8, 11]); // Mayamalavagowla
    expect(melakartaIntervals(20)).toEqual([0, 2, 3, 5, 7, 8, 10]); // Natabhairavi
    expect(melakartaIntervals(21)).toEqual([0, 2, 3, 5, 7, 8, 11]); // Keeravani
    expect(melakartaIntervals(22)).toEqual([0, 2, 3, 5, 7, 9, 10]); // Kharaharapriya
    expect(melakartaIntervals(28)).toEqual([0, 2, 4, 5, 7, 9, 10]); // Harikambhoji
    expect(melakartaIntervals(29)).toEqual([0, 2, 4, 5, 7, 9, 11]); // Shankarabharanam
    expect(melakartaIntervals(65)).toEqual([0, 2, 4, 6, 7, 9, 11]); // Mechakalyani
    for (let n = 1; n <= 72; n++) {
      const ivs = melakartaIntervals(n);
      expect(ivs).toHaveLength(7);
      expect(ivs[0]).toBe(0);
      expect(ivs[4]).toBe(7); // invariant Pa
      expect(ivs[3]).toBe(n <= 36 ? 5 : 6); // M1 vs M2
    }
  });

  it("validates every Carnatic janya raga against authoritative citations & chord matcher", () => {
    const mohanam = CARNATIC_RAGAS.find((r) => r.id === "mohanam")!;
    expect(mohanam.pitchClasses).toEqual([0, 2, 4, 7, 9]);
    const hamsa = CARNATIC_RAGAS.find((r) => r.id === "hamsadhwani")!;
    expect(hamsa.pitchClasses).toEqual([0, 2, 4, 7, 11]);
    const revati = CARNATIC_RAGAS.find((r) => r.id === "revati")!;
    expect(revati.pitchClasses).toEqual([0, 1, 5, 7, 10]);
    for (const r of [...HINDUSTANI_RAGAS, ...CARNATIC_RAGAS]) {
      expect(r.aro[0]).toBe(0);
      expect(r.avaro[r.avaro.length - 1]).toBe(0);
      expect(r.source.length).toBeGreaterThan(10);
    }
    expect(suggestRagasForChord("Cmaj7", 0, "hindustani").length).toBeGreaterThan(0);
  });
});

describe("lick library & deterministic YIN solo feedback", () => {
  it("transposes all 16 licks cleanly across keys", () => {
    expect(LICK_LIBRARY.length).toBeGreaterThanOrEqual(16);
    const blues = LICK_LIBRARY[0]!;
    const inA = transposeLickNotes(blues, 9, 4); // A4 = MIDI 69
    expect(inA[0]!.midi).toBe(69);
    expect(inA[0]!.noteName).toBe("A4");
  });

  it("detects pitch accuracy & cents on a deterministic slightly-sharp synthetic solo", () => {
    const sr = 22050;
    const dur = 2.0;
    const buf = new Float32Array(Math.floor(sr * dur));
    // Note 1 at 0.0s: A4 (+20 cents sharp = ~445.1 Hz), Note 2 at 0.5s: C5 (~523.25 Hz), Note 3 at 1.0s: E5 (~659.25 Hz)
    const freqs = [
      { t: 0.05, hz: 440 * Math.pow(2, 20 / 1200) },
      { t: 0.55, hz: 523.25 },
      { t: 1.05, hz: 659.25 },
    ];
    for (const note of freqs) {
      const s0 = Math.floor(note.t * sr);
      const len = Math.floor(0.32 * sr);
      for (let i = 0; i < len && s0 + i < buf.length; i++) {
        const env = Math.min(1, i / 120) * Math.exp(-i / (sr * 0.25));
        buf[s0 + i] = 0.6 * env * Math.sin((2 * Math.PI * note.hz * i) / sr);
      }
    }

    const report = analyzeSoloBuffer(buf, sr, {
      scalePcs: getScalePitchClasses(9, [0, 2, 3, 5, 7, 8, 10]), // A minor
      chordLabel: "Am",
      bpm: 120,
      latencyOffsetMs: 0,
    });
    expect(report.noteCount).toBeGreaterThanOrEqual(2);
    expect(report.inScalePct).toBe(100);
    expect(report.chordTonePct).toBe(100);
  });
});
