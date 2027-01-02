import { pcToNote } from "./chords";
import { buildArpeggio, parseChordSymbol } from "./theory/scales";

export interface ReharmSuggestion {
  label: string;
  technique:
    | "tritone_sub"
    | "relative_sub"
    | "secondary_dom"
    | "borrowed"
    | "seventh_color"
    | "passing_dim";
  reason: string;
  voiceLeadingCost: number; // total semitone motion across voiced tones (lower = smoother)
}

/**
 * Computes minimum total semitone movement between two chords (voiced around C4).
 */
export function voiceLeadingCost(fromChord: string, toChord: string): number {
  const a = buildArpeggio(fromChord);
  const b = buildArpeggio(toChord);
  if (!a.length || !b.length) return 0;

  let total = 0;
  for (const toneA of a) {
    let best = 12;
    for (const toneB of b) {
      let diff = ((toneB.pc - toneA.pc) % 12 + 12) % 12;
      if (diff > 6) diff -= 12;
      if (Math.abs(diff) < Math.abs(best)) best = diff;
    }
    total += Math.abs(best);
  }
  return total;
}

/**
 * Suggests harmonic substitutions, secondary dominants, tritone subs, and modal
 * interchange chords for `chord`, ranked by smooth voice-leading cost into `nextChord`.
 */
export function suggestReharmonizations(
  chord: string,
  nextChord?: string,
  useFlats = false,
): ReharmSuggestion[] {
  const parsed = parseChordSymbol(chord);
  if (!parsed) return [];

  const q = parsed.quality.toLowerCase();
  const isMinor = q.startsWith("m") && !q.startsWith("maj");
  const isDom = q === "7" || q === "9" || q === "13";
  const r = parsed.rootPc;
  const out: Omit<ReharmSuggestion, "voiceLeadingCost">[] = [];

  if (isDom) {
    const tritonePc = (r + 6) % 12;
    out.push({
      label: `${pcToNote(tritonePc, true)}7`,
      technique: "tritone_sub",
      reason: "Tritone substitution shares the exact same 3rd and 7th guide tones.",
    });
    out.push({
      label: `${pcToNote(r, useFlats)}9`,
      technique: "seventh_color",
      reason: "Extends dominant tension with a warm 9th color.",
    });
  }

  if (isMinor) {
    const relMaj = (r + 3) % 12;
    out.push({
      label: `${pcToNote(relMaj, useFlats)}maj7`,
      technique: "relative_sub",
      reason: "Relative major shares 2+ core notes for a brighter color.",
    });
    out.push({
      label: `${pcToNote(r, useFlats)}m9`,
      technique: "seventh_color",
      reason: "Adds silky Dorian/neo-soul 9th extension.",
    });
  } else if (!isDom) {
    const relMin = (r + 9) % 12;
    out.push({
      label: `${pcToNote(relMin, useFlats)}m7`,
      technique: "relative_sub",
      reason: "Relative minor shares two chord tones for softer emotional pull.",
    });
    out.push({
      label: `${pcToNote(r, useFlats)}maj7`,
      technique: "seventh_color",
      reason: "Elevates triad into a lush major 7th voicing.",
    });
    // Borrowed minor iv / parallel minor color
    out.push({
      label: `${pcToNote(r, useFlats)}m`,
      technique: "borrowed",
      reason: "Parallel minor modal interchange creates instant bittersweet lift.",
    });
  }

  // Approach chord pointing smoothly into nextChord
  const nextParsed = nextChord ? parseChordSymbol(nextChord) : null;
  if (nextParsed && nextParsed.rootPc !== r) {
    const secDomPc = (nextParsed.rootPc + 7) % 12;
    if (secDomPc !== r) {
      out.push({
        label: `${pcToNote(secDomPc, useFlats)}7`,
        technique: "secondary_dom",
        reason: `Secondary dominant V7/${nextChord} pulls strongly down a fifth into ${nextChord}.`,
      });
    }
    const dimPc = (nextParsed.rootPc + 11) % 12;
    out.push({
      label: `${pcToNote(dimPc, useFlats)}dim7`,
      technique: "passing_dim",
      reason: `Chromatic passing diminished resolves upward by half-step into ${nextChord}.`,
    });
  }

  const target = nextChord && parseChordSymbol(nextChord) ? nextChord : chord;
  return out
    .map((s) => ({
      ...s,
      voiceLeadingCost: voiceLeadingCost(s.label, target),
    }))
    .sort((a, b) => a.voiceLeadingCost - b.voiceLeadingCost);
}

export type ProgressionGenre =
  | "pop"
  | "rock"
  | "jazz"
  | "gospel"
  | "bollywood"
  | "kollywood"
  | "neosoul"
  | "blues";

interface PatternSpec {
  degrees: { semi: number; qual: string; beats: number }[];
  label: string;
}

const GENRE_PATTERNS: Record<ProgressionGenre, PatternSpec[]> = {
  pop: [
    { label: "Classic I–V–vi–IV", degrees: [{ semi: 0, qual: "", beats: 4 }, { semi: 7, qual: "", beats: 4 }, { semi: 9, qual: "m", beats: 4 }, { semi: 5, qual: "", beats: 4 }] },
    { label: "Lift vi–IV–I–V", degrees: [{ semi: 9, qual: "m", beats: 4 }, { semi: 5, qual: "", beats: 4 }, { semi: 0, qual: "", beats: 4 }, { semi: 7, qual: "", beats: 4 }] },
  ],
  rock: [
    { label: "Anthem I–bVII–IV–I", degrees: [{ semi: 0, qual: "", beats: 4 }, { semi: 10, qual: "", beats: 4 }, { semi: 5, qual: "", beats: 4 }, { semi: 0, qual: "", beats: 4 }] },
  ],
  jazz: [
    { label: "Turnaround ii–V–I–vi", degrees: [{ semi: 2, qual: "m7", beats: 4 }, { semi: 7, qual: "7", beats: 4 }, { semi: 0, qual: "maj7", beats: 4 }, { semi: 9, qual: "m7", beats: 4 }] },
  ],
  gospel: [
    { label: "Passing I–III7–vi–ii–V", degrees: [{ semi: 0, qual: "maj7", beats: 4 }, { semi: 4, qual: "7", beats: 2 }, { semi: 9, qual: "m7", beats: 2 }, { semi: 2, qual: "m7", beats: 4 }, { semi: 7, qual: "9", beats: 4 }] },
  ],
  bollywood: [
    { label: "Classic Andalusian i–bVII–bVI–V", degrees: [{ semi: 0, qual: "m", beats: 4 }, { semi: 10, qual: "", beats: 4 }, { semi: 8, qual: "", beats: 4 }, { semi: 7, qual: "7", beats: 4 }] },
    { label: "Romantic I–vi–ii–V", degrees: [{ semi: 0, qual: "maj7", beats: 4 }, { semi: 9, qual: "m7", beats: 4 }, { semi: 2, qual: "m7", beats: 4 }, { semi: 7, qual: "7", beats: 4 }] },
  ],
  kollywood: [
    { label: "Mediant Lift I–bIII–IV–I", degrees: [{ semi: 0, qual: "", beats: 4 }, { semi: 3, qual: "", beats: 4 }, { semi: 5, qual: "", beats: 4 }, { semi: 0, qual: "", beats: 4 }] },
    { label: "Kollywood Drama i–bVI–iv–V", degrees: [{ semi: 0, qual: "m", beats: 4 }, { semi: 8, qual: "maj7", beats: 4 }, { semi: 5, qual: "m7", beats: 4 }, { semi: 7, qual: "7", beats: 4 }] },
  ],
  neosoul: [
    { label: "Velvet IVmaj7–iii7–ii7–Imaj7", degrees: [{ semi: 5, qual: "maj7", beats: 4 }, { semi: 4, qual: "m7", beats: 4 }, { semi: 2, qual: "m9", beats: 4 }, { semi: 0, qual: "maj7", beats: 4 }] },
  ],
  blues: [
    { label: "12-Bar Blues Loop", degrees: [{ semi: 0, qual: "7", beats: 4 }, { semi: 0, qual: "7", beats: 4 }, { semi: 5, qual: "7", beats: 4 }, { semi: 0, qual: "7", beats: 4 }, { semi: 7, qual: "7", beats: 2 }, { semi: 5, qual: "7", beats: 2 }, { semi: 0, qual: "7", beats: 4 }] },
  ],
};

export interface GeneratedProgression {
  label: string;
  genre: ProgressionGenre;
  keyPc: number;
  chords: { label: string; beats: number }[];
}

export function generateProgression(
  genre: ProgressionGenre,
  keyPc: number,
  useFlats = false,
  variant = 0,
): GeneratedProgression {
  const list = GENRE_PATTERNS[genre];
  const spec = list[Math.abs(variant) % list.length]!;
  return {
    label: spec.label,
    genre,
    keyPc,
    chords: spec.degrees.map((d) => ({
      label: `${pcToNote((keyPc + d.semi) % 12, useFlats)}${d.qual}`,
      beats: d.beats,
    })),
  };
}
