import { pcToNote } from "../chords";
import { buildArpeggio, parseChordSymbol } from "./scales";

export interface ChordRoleNotes {
  chordLabel: string;
  rootPc: number;
  chordTones: number[];
  guideTones: number[]; // 3rd and 7th (or 2nd/4th on sus chords)
  tensionNotes: number[];
  avoidNotes: number[];
}

export interface VoiceLeadingMove {
  fromPc: number;
  toPc: number;
  fromNote: string;
  toNote: string;
  semitoneDelta: number; // signed shortest step (-6..+6)
  description: string;
}

export function analyzeChordRoles(chordLabel: string): ChordRoleNotes | null {
  const parsed = parseChordSymbol(chordLabel);
  if (!parsed) return null;
  const arp = buildArpeggio(chordLabel);
  const chordTones = arp.map((n) => n.pc);
  const guideTones = arp
    .filter((n) => n.degree === "3" || n.degree === "b3" || n.degree === "7" || n.degree === "b7" || n.degree === "bb7" || n.degree === "2" || n.degree === "4")
    .map((n) => n.pc);
  const q = parsed.quality.toLowerCase();
  const isMajTriad = q === "" || q === "maj7" || q === "6" || q === "add9";
  // Natural 4th clashes a half-step above the major 3rd; 9th & 13th are sweet tensions
  const tensionNotes = [2, 9].map((iv) => (parsed.rootPc + iv) % 12).filter((pc) => !chordTones.includes(pc));
  const avoidNotes = isMajTriad ? [(parsed.rootPc + 5) % 12] : [];

  return {
    chordLabel,
    rootPc: parsed.rootPc,
    chordTones,
    guideTones,
    tensionNotes,
    avoidNotes,
  };
}

/**
 * Computes smooth guide-tone resolutions between two consecutive chords
 * (e.g. G7's B & F resolving by half-step to Cmaj7's C & E).
 */
export function resolveGuideTones(
  currentChord: string,
  nextChord: string,
  useFlats = false,
): VoiceLeadingMove[] {
  const cur = analyzeChordRoles(currentChord);
  const nxt = analyzeChordRoles(nextChord);
  if (!cur || !nxt) return [];

  const moves: VoiceLeadingMove[] = [];
  for (const fromPc of cur.guideTones) {
    let bestTo = nxt.chordTones[0] ?? fromPc;
    let bestDelta = 12;
    for (const cand of nxt.chordTones) {
      let d = ((cand - fromPc) % 12 + 12) % 12;
      if (d > 6) d -= 12;
      if (Math.abs(d) < Math.abs(bestDelta)) {
        bestDelta = d;
        bestTo = cand;
      }
    }
    const fromNote = pcToNote(fromPc, useFlats);
    const toNote = pcToNote(bestTo, useFlats);
    const description =
      bestDelta === 0
        ? `Hold common tone ${fromNote}`
        : `${fromNote} → ${toNote} (${bestDelta > 0 ? `+${bestDelta}` : bestDelta} st)`;
    moves.push({ fromPc, toPc: bestTo, fromNote, toNote, semitoneDelta: bestDelta, description });
  }
  return moves;
}

const MAJOR_ROMAN: Record<number, string> = {
  0: "I",
  1: "bII",
  2: "II",
  3: "bIII",
  4: "III",
  5: "IV",
  6: "#IV",
  7: "V",
  8: "bVI",
  9: "VI",
  10: "bVII",
  11: "VII",
};

const MINOR_ROMAN: Record<number, string> = {
  0: "i",
  1: "bII",
  2: "ii",
  3: "III",
  4: "III+",
  5: "iv",
  6: "#iv",
  7: "v",
  8: "VI",
  9: "vi",
  10: "VII",
  11: "vii",
};

/**
 * Accurate functional Roman numeral analysis for both major AND minor keys.
 */
export function romanNumeralOf(
  chordLabel: string,
  keyPc: number,
  mode: "major" | "minor",
): string {
  const parsed = parseChordSymbol(chordLabel);
  if (!parsed) return "";
  const deg = ((parsed.rootPc - keyPc) % 12 + 12) % 12;
  const q = parsed.quality;
  const isMinor = q.startsWith("m") && !q.startsWith("maj");
  const isDim = q.includes("dim") || q === "m7b5";
  const baseMap = mode === "minor" ? MINOR_ROMAN : MAJOR_ROMAN;
  let num = baseMap[deg] ?? "?";
  // Respect actual chord quality case (lowercase for minor/dim, uppercase for major/dom)
  if (isMinor || isDim) num = num.toLowerCase();
  else num = num.replace(/^([a-z#b]+)/, (m) => (m === "b" || m === "#" ? m : m.toUpperCase()));
  if (isDim) return `${num}°`;
  if (q === "7") return `${num}7`;
  if (q === "maj7") return `${num}Δ7`;
  if (q === "m7") return `${num}7`;
  return num;
}
