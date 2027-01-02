import { parseChordSymbol } from "../scales";
import { CARNATIC_RAGAS, melakartaIntervals, type CarnaticRaga } from "./carnatic";
import { HINDUSTANI_RAGAS, HINDUSTANI_THAATS, type HindustaniRaga } from "./hindustani";

export type AnyRaga = HindustaniRaga | CarnaticRaga;
export { CARNATIC_RAGAS, HINDUSTANI_RAGAS, HINDUSTANI_THAATS, melakartaIntervals };
export type { CarnaticRaga, HindustaniRaga };

export function suggestRagasForChord(
  chordLabel: string,
  songKeyPc?: number,
  tradition: "all" | "hindustani" | "carnatic" = "all",
): AnyRaga[] {
  const parsed = parseChordSymbol(chordLabel);
  if (!parsed) return [];
  const q = parsed.quality.toLowerCase();
  const pool: AnyRaga[] =
    tradition === "hindustani"
      ? HINDUSTANI_RAGAS
      : tradition === "carnatic"
        ? CARNATIC_RAGAS
        : [...HINDUSTANI_RAGAS, ...CARNATIC_RAGAS];

  const isMinor = q.startsWith("m") && !q.startsWith("maj");
  const isDom = q === "7" || q === "9" || q === "13";
  const isMaj = !isMinor && !isDom && !q.includes("dim");

  return pool
    .map((r) => {
      let score = 0;
      if (r.compatibleChords.some((cq) => cq.toLowerCase() === q)) score += 10;
      else if (isMinor && r.compatibleChords.includes("m")) score += 6;
      else if (isDom && r.compatibleChords.includes("7")) score += 6;
      else if (isMaj && r.compatibleChords.includes("")) score += 5;

      // Boost ragas whose pitch-class set contains the chord tones relative to Sa = songKeyPc
      if (songKeyPc !== undefined) {
        const relRoot = ((parsed.rootPc - songKeyPc) % 12 + 12) % 12;
        const third = (relRoot + (isMinor ? 3 : 4)) % 12;
        const fifth = (relRoot + 7) % 12;
        if (r.pitchClasses.includes(relRoot)) score += 3;
        if (r.pitchClasses.includes(third)) score += 3;
        if (r.pitchClasses.includes(fifth)) score += 2;
      }
      return { r, score };
    })
    .filter((item) => item.score >= 5)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.r)
    .slice(0, 6);
}
