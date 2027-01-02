import { noteToPc, pcToNote } from "../chords";

export interface ScaleDefinition {
  id: string;
  name: string;
  family: "diatonic" | "melodic_minor" | "harmonic_minor" | "pentatonic" | "symmetric" | "bebop";
  intervals: number[]; // semitones from root 0..11
  degreeLabels: string[]; // matching interval labels e.g. 1, b3, 4, 5, b7
  compatibleQualities: string[];
  description: string;
}

export const SCALES: ScaleDefinition[] = [
  {
    id: "ionian",
    name: "Major (Ionian)",
    family: "diatonic",
    intervals: [0, 2, 4, 5, 7, 9, 11],
    degreeLabels: ["1", "2", "3", "4", "5", "6", "7"],
    compatibleQualities: ["", "maj7", "maj9", "6", "add9", "sus2", "sus4"],
    description: "Bright diatonic resolution over tonic I and subdominant IV major chords.",
  },
  {
    id: "lydian",
    name: "Lydian",
    family: "diatonic",
    intervals: [0, 2, 4, 6, 7, 9, 11],
    degreeLabels: ["1", "2", "3", "#4", "5", "6", "7"],
    compatibleQualities: ["maj7", "maj9", "", "6", "add9"],
    description: "No avoid notes on maj7 — raises the 4th (#4) for a glowing open sound.",
  },
  {
    id: "mixolydian",
    name: "Mixolydian",
    family: "diatonic",
    intervals: [0, 2, 4, 5, 7, 9, 10],
    degreeLabels: ["1", "2", "3", "4", "5", "6", "b7"],
    compatibleQualities: ["7", "9", "13", "sus4", ""],
    description: "Standard dominant V7 chord scale for blues-rock, pop, and jazz.",
  },
  {
    id: "dorian",
    name: "Dorian",
    family: "diatonic",
    intervals: [0, 2, 3, 5, 7, 9, 10],
    degreeLabels: ["1", "2", "b3", "4", "5", "6", "b7"],
    compatibleQualities: ["m", "m7", "m9", "m11", "m6"],
    description: "Smooth minor groove scale with a raised natural 6th; ideal for ii7 and funk/neo-soul.",
  },
  {
    id: "aeolian",
    name: "Natural Minor (Aeolian)",
    family: "diatonic",
    intervals: [0, 2, 3, 5, 7, 8, 10],
    degreeLabels: ["1", "2", "b3", "4", "5", "b6", "b7"],
    compatibleQualities: ["m", "m7", "m9"],
    description: "Classic minor tonality over tonic vi and minor ballads.",
  },
  {
    id: "phrygian",
    name: "Phrygian",
    family: "diatonic",
    intervals: [0, 1, 3, 5, 7, 8, 10],
    degreeLabels: ["1", "b2", "b3", "4", "5", "b6", "b7"],
    compatibleQualities: ["m", "m7", "sus4"],
    description: "Dark b2 tension; suits Spanish, metal, and iii7 modal vamps.",
  },
  {
    id: "locrian",
    name: "Locrian",
    family: "diatonic",
    intervals: [0, 1, 3, 5, 6, 8, 10],
    degreeLabels: ["1", "b2", "b3", "4", "b5", "b6", "b7"],
    compatibleQualities: ["m7b5", "dim"],
    description: "Half-diminished viiø7 scale with b2 and b5.",
  },
  {
    id: "melodic_minor",
    name: "Melodic Minor (Jazz Minor)",
    family: "melodic_minor",
    intervals: [0, 2, 3, 5, 7, 9, 11],
    degreeLabels: ["1", "2", "b3", "4", "5", "6", "7"],
    compatibleQualities: ["mMaj7", "m6", "m"],
    description: "Minor third with bright major 6th and leading tone 7th.",
  },
  {
    id: "lydian_dominant",
    name: "Lydian Dominant",
    family: "melodic_minor",
    intervals: [0, 2, 4, 6, 7, 9, 10],
    degreeLabels: ["1", "2", "3", "#4", "5", "6", "b7"],
    compatibleQualities: ["7", "9", "13"],
    description: "Over tritone subs (bII7) and non-resolving dominant 7th chords.",
  },
  {
    id: "altered",
    name: "Altered (Super-Locrian)",
    family: "melodic_minor",
    intervals: [0, 1, 3, 4, 6, 8, 10],
    degreeLabels: ["1", "b9", "#9", "3", "b5", "#5", "b7"],
    compatibleQualities: ["7", "7alt"],
    description: "Maximum jazz tension resolving strongly down a fifth to minor or major.",
  },
  {
    id: "harmonic_minor",
    name: "Harmonic Minor",
    family: "harmonic_minor",
    intervals: [0, 2, 3, 5, 7, 8, 11],
    degreeLabels: ["1", "2", "b3", "4", "5", "b6", "7"],
    compatibleQualities: ["m", "mMaj7", "dim7"],
    description: "Dramatic augmented 2nd between b6 and 7; neo-classical and Bollywood minor drama.",
  },
  {
    id: "phrygian_dominant",
    name: "Phrygian Dominant",
    family: "harmonic_minor",
    intervals: [0, 1, 4, 5, 7, 8, 10],
    degreeLabels: ["1", "b2", "3", "4", "5", "b6", "b7"],
    compatibleQualities: ["7", ""],
    description: "Middle Eastern / Hijaz / V7 of minor sound (5th mode of harmonic minor).",
  },
  {
    id: "major_pentatonic",
    name: "Major Pentatonic",
    family: "pentatonic",
    intervals: [0, 2, 4, 7, 9],
    degreeLabels: ["1", "2", "3", "5", "6"],
    compatibleQualities: ["", "maj7", "6", "add9", "sus2", "7"],
    description: "Five consonant notes — effortless melodic phrasing across pop, country, and Mohanam.",
  },
  {
    id: "minor_pentatonic",
    name: "Minor Pentatonic",
    family: "pentatonic",
    intervals: [0, 3, 5, 7, 10],
    degreeLabels: ["1", "b3", "4", "5", "b7"],
    compatibleQualities: ["m", "m7", "7", ""],
    description: "Core blues/rock improvisation box; also matches Hindolam/Dhani mood.",
  },
  {
    id: "blues",
    name: "Blues Scale",
    family: "pentatonic",
    intervals: [0, 3, 5, 6, 7, 10],
    degreeLabels: ["1", "b3", "4", "b5", "5", "b7"],
    compatibleQualities: ["7", "m", "m7", ""],
    description: "Minor pentatonic plus expressive chromatic blue note (b5).",
  },
  {
    id: "hw_diminished",
    name: "Half-Whole Diminished",
    family: "symmetric",
    intervals: [0, 1, 3, 4, 6, 7, 9, 10],
    degreeLabels: ["1", "b9", "#9", "3", "#11", "5", "13", "b7"],
    compatibleQualities: ["7", "dim7"],
    description: "Symmetric 8-note dominant color containing both b9 and #9.",
  },
  {
    id: "whole_tone",
    name: "Whole-Tone",
    family: "symmetric",
    intervals: [0, 2, 4, 6, 8, 10],
    degreeLabels: ["1", "2", "3", "#4", "#5", "b7"],
    compatibleQualities: ["aug", "7"],
    description: "Dreamy floating symmetry over augmented and altered dominant chords.",
  },
  {
    id: "bebop_dominant",
    name: "Bebop Dominant",
    family: "bebop",
    intervals: [0, 2, 4, 5, 7, 9, 10, 11],
    degreeLabels: ["1", "2", "3", "4", "5", "6", "b7", "7"],
    compatibleQualities: ["7", "9", "13"],
    description: "Adds chromatic natural 7th so chord tones land cleanly on downbeats.",
  },
];

export interface ParsedChord {
  rootPc: number;
  rootName: string;
  quality: string;
  bassPc: number | null;
}

export function parseChordSymbol(label: string): ParsedChord | null {
  const token = (label || "").trim();
  if (!token || token === "N" || token === "NC" || token === "X") return null;
  const [core = "", bassStr = ""] = token.split("/");
  const m = /^([A-G](?:#|b)?)(.*)$/.exec(core);
  if (!m) return null;
  const rootPc = noteToPc(m[1]!);
  if (rootPc === null) return null;
  const bassPc = bassStr ? noteToPc(bassStr) : null;
  return { rootPc, rootName: m[1]!, quality: (m[2] ?? "").trim(), bassPc };
}

export function getScalePitchClasses(rootPc: number, intervals: number[]): number[] {
  return intervals.map((iv) => ((rootPc + iv) % 12 + 12) % 12);
}

export function getScaleNotes(rootPc: number, intervals: number[], useFlats = false): string[] {
  return getScalePitchClasses(rootPc, intervals).map((pc) => pcToNote(pc, useFlats));
}

export function suggestScalesForChord(
  chordLabel: string,
  songKeyPc?: number,
  songMode?: "major" | "minor",
): ScaleDefinition[] {
  const parsed = parseChordSymbol(chordLabel);
  if (!parsed) return [];
  const q = parsed.quality.replace(/\(.*\)/g, "").toLowerCase();

  // Check diatonic function inside the song key first for smart ordering
  let relDegree = -1;
  if (songKeyPc !== undefined && songMode) {
    relDegree = ((parsed.rootPc - songKeyPc) % 12 + 12) % 12;
  }

  const scored = SCALES.map((scale) => {
    let score = 0;
    if (scale.compatibleQualities.some((cq) => cq.toLowerCase() === q)) score += 10;
    else if (q.startsWith("m") && !q.startsWith("maj") && scale.compatibleQualities.includes("m")) score += 6;
    else if (q.includes("7") && scale.compatibleQualities.includes("7")) score += 5;

    // Prioritize functional chord-scale fit when key is known
    if (songMode === "major") {
      if (relDegree === 0 && (scale.id === "ionian" || scale.id === "major_pentatonic" || scale.id === "lydian")) score += 6;
      if (relDegree === 2 && scale.id === "dorian") score += 6;
      if (relDegree === 4 && scale.id === "phrygian") score += 6;
      if (relDegree === 5 && scale.id === "lydian") score += 6;
      if (relDegree === 7 && (scale.id === "mixolydian" || scale.id === "bebop_dominant")) score += 6;
      if (relDegree === 9 && (scale.id === "aeolian" || scale.id === "minor_pentatonic")) score += 6;
      if (relDegree === 11 && scale.id === "locrian") score += 6;
    } else if (songMode === "minor") {
      if (relDegree === 0 && (scale.id === "aeolian" || scale.id === "minor_pentatonic" || scale.id === "dorian")) score += 6;
      if (relDegree === 2 && scale.id === "locrian") score += 6;
      if (relDegree === 3 && (scale.id === "ionian" || scale.id === "lydian")) score += 5;
      if (relDegree === 7 && (scale.id === "phrygian_dominant" || scale.id === "harmonic_minor")) score += 6;
    }
    return { scale, score };
  });

  return scored
    .filter((item) => item.score >= 5)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.scale)
    .slice(0, 5);
}

export interface ArpeggioNote {
  pc: number;
  note: string;
  interval: number;
  degree: string;
}

export function buildArpeggio(chordLabel: string, useFlats = false): ArpeggioNote[] {
  const parsed = parseChordSymbol(chordLabel);
  if (!parsed) return [];
  const q = parsed.quality.toLowerCase();

  let pairs: [number, string][];
  if (q === "dim7") pairs = [[0, "1"], [3, "b3"], [6, "b5"], [9, "bb7"]];
  else if (q === "m7b5" || q === "hdim7") pairs = [[0, "1"], [3, "b3"], [6, "b5"], [10, "b7"]];
  else if (q === "dim") pairs = [[0, "1"], [3, "b3"], [6, "b5"]];
  else if (q === "aug") pairs = [[0, "1"], [4, "3"], [8, "#5"]];
  else if (q === "sus2") pairs = [[0, "1"], [2, "2"], [7, "5"]];
  else if (q === "sus4" || q === "sus") pairs = [[0, "1"], [5, "4"], [7, "5"]];
  else if (q === "mmaj7" || q === "minmaj7") pairs = [[0, "1"], [3, "b3"], [7, "5"], [11, "7"]];
  else if (q === "m7" || q === "min7") pairs = [[0, "1"], [3, "b3"], [7, "5"], [10, "b7"]];
  else if (q === "m6") pairs = [[0, "1"], [3, "b3"], [7, "5"], [9, "6"]];
  else if (q === "m9") pairs = [[0, "1"], [3, "b3"], [7, "5"], [10, "b7"], [2, "9"]];
  else if (q === "m") pairs = [[0, "1"], [3, "b3"], [7, "5"]];
  else if (q === "maj9") pairs = [[0, "1"], [4, "3"], [7, "5"], [11, "7"], [2, "9"]];
  else if (q === "maj7") pairs = [[0, "1"], [4, "3"], [7, "5"], [11, "7"]];
  else if (q === "9") pairs = [[0, "1"], [4, "3"], [7, "5"], [10, "b7"], [2, "9"]];
  else if (q === "7") pairs = [[0, "1"], [4, "3"], [7, "5"], [10, "b7"]];
  else if (q === "6") pairs = [[0, "1"], [4, "3"], [7, "5"], [9, "6"]];
  else if (q === "add9") pairs = [[0, "1"], [4, "3"], [7, "5"], [2, "9"]];
  else pairs = [[0, "1"], [4, "3"], [7, "5"]];

  return pairs.map(([interval, degree]) => {
    const pc = (parsed.rootPc + interval) % 12;
    return { pc, note: pcToNote(pc, useFlats), interval, degree };
  });
}
