/**
 * Verified Carnatic 72-Melakarta schema & core Janya Ragas knowledge base.
 *
 * Pitch classes use Sa = 0:
 *   S=0, R1=1, R2/G1=2, R3/G2=3, G3=4, M1=5, M2=6, P=7, D1=8, D2/N1=9, D3/N2=10, N3=11.
 *
 * Primary references:
 *   - Venkatamakhin, "Chaturdandi Prakasika" (72 Melakarta system)
 *   - Subbarama Dikshitar, "Sangeetha Sampradaya Pradarsini"
 *   - Prof. P. Sambamoorthy, "South Indian Music"
 */

export interface CarnaticRaga {
  id: string;
  name: string;
  tradition: "carnatic";
  melakartaNumber: number;
  melakartaName: string;
  aro: number[];
  avaro: number[];
  pitchClasses: number[];
  swaraLabels: string[];
  compatibleChords: string[];
  mood: string;
  source: string;
}

const SRC_CARNATIC =
  "Venkatamakhin (72 Melakarta) · Subbarama Dikshitar, Sangeetha Sampradaya Pradarsini";

const SWARA_CARNATIC_MAP: Record<number, string> = {
  0: "S",
  1: "R1",
  2: "R2",
  3: "G2",
  4: "G3",
  5: "M1",
  6: "M2",
  7: "P",
  8: "D1",
  9: "D2",
  10: "N2",
  11: "N3",
  12: "S'",
};

/** 6 Ri-Ga combinations inside each chakra (Venkatamakhin canonical ordering). */
const RI_GA_COMBOS: [number, number][] = [
  [1, 2], // R1 G1
  [1, 3], // R1 G2
  [1, 4], // R1 G3
  [2, 3], // R2 G2
  [2, 4], // R2 G3
  [3, 4], // R3 G3
];

/** 6 Dha-Ni combinations within each chakra. */
const DHA_NI_COMBOS: [number, number][] = [
  [8, 9], // D1 N1
  [8, 10], // D1 N2
  [8, 11], // D1 N3
  [9, 10], // D2 N2
  [9, 11], // D2 N3
  [10, 11], // D3 N3
];

/**
 * Generates exact 7-note pitch-class scale for any Melakarta number 1..72.
 */
export function melakartaIntervals(number: number): number[] {
  const n = Math.max(1, Math.min(72, Math.floor(number))) - 1;
  const ma = n < 36 ? 5 : 6; // M1 (Shuddha Ma) for 1..36, M2 (Prati Ma) for 37..72
  const idx = n % 36;
  const chakra = Math.floor(idx / 6); // 0..5
  const inChakra = idx % 6; // 0..5
  const [ri, ga] = RI_GA_COMBOS[chakra]!;
  const [dha, ni] = DHA_NI_COMBOS[inChakra]!;
  return [0, ri, ga, ma, 7, dha, ni];
}

function makeCarnatic(
  r: Omit<CarnaticRaga, "tradition" | "pitchClasses" | "swaraLabels" | "source">,
): CarnaticRaga {
  const pcs = Array.from(new Set([...r.aro, ...r.avaro].map((x) => x % 12))).sort((a, b) => a - b);
  return {
    ...r,
    tradition: "carnatic",
    pitchClasses: pcs,
    swaraLabels: pcs.map((pc) => SWARA_CARNATIC_MAP[pc]!),
    source: SRC_CARNATIC,
  };
}

export const CARNATIC_RAGAS: CarnaticRaga[] = [
  makeCarnatic({
    id: "mayamalavagowla",
    name: "Mayamalavagowla",
    melakartaNumber: 15,
    melakartaName: "Mayamalavagowla",
    aro: [0, 1, 4, 5, 7, 8, 11, 12],
    avaro: [12, 11, 8, 7, 5, 4, 1, 0],
    compatibleChords: ["", "7", "dim"],
    mood: "Foundational teaching raga; majestic dawn gravity (Bhairav equivalent)",
  }),
  makeCarnatic({
    id: "shankarabharanam",
    name: "Shankarabharanam",
    melakartaNumber: 29,
    melakartaName: "Dheera Shankarabharanam",
    aro: [0, 2, 4, 5, 7, 9, 11, 12],
    avaro: [12, 11, 9, 7, 5, 4, 2, 0],
    compatibleChords: ["", "maj7", "6", "add9"],
    mood: "Bright, regal, auspicious (Western Major / Ionian)",
  }),
  makeCarnatic({
    id: "kalyani",
    name: "Kalyani (Mechakalayani)",
    melakartaNumber: 65,
    melakartaName: "Mechakalyani",
    aro: [0, 2, 4, 6, 7, 9, 11, 12],
    avaro: [12, 11, 9, 7, 6, 4, 2, 0],
    compatibleChords: ["maj7", "", "add9"],
    mood: "Radiant, expansive, devotional (Yaman / Lydian)",
  }),
  makeCarnatic({
    id: "kharaharapriya",
    name: "Kharaharapriya",
    melakartaNumber: 22,
    melakartaName: "Kharaharapriya",
    aro: [0, 2, 3, 5, 7, 9, 10, 12],
    avaro: [12, 10, 9, 7, 5, 3, 2, 0],
    compatibleChords: ["m", "m7", "m9"],
    mood: "Versatile, soulful, deeply melodic (Kafi / Dorian)",
  }),
  makeCarnatic({
    id: "harikambhoji",
    name: "Harikambhoji",
    melakartaNumber: 28,
    melakartaName: "Harikambhoji",
    aro: [0, 2, 4, 5, 7, 9, 10, 12],
    avaro: [12, 10, 9, 7, 5, 4, 2, 0],
    compatibleChords: ["7", "", "9", "sus4"],
    mood: "Warm, joyful, celebratory (Mixolydian)",
  }),
  makeCarnatic({
    id: "natabhairavi",
    name: "Natabhairavi",
    melakartaNumber: 20,
    melakartaName: "Natabhairavi",
    aro: [0, 2, 3, 5, 7, 8, 10, 12],
    avaro: [12, 10, 8, 7, 5, 3, 2, 0],
    compatibleChords: ["m", "m7"],
    mood: "Emotional, tender minor (Natural Minor / Aeolian)",
  }),
  makeCarnatic({
    id: "hanumatodi",
    name: "Hanumatodi (Thodi)",
    melakartaNumber: 8,
    melakartaName: "Hanumatodi",
    aro: [0, 1, 3, 5, 7, 8, 10, 12],
    avaro: [12, 10, 8, 7, 5, 3, 1, 0],
    compatibleChords: ["m", "m7", "sus4"],
    mood: "Deeply expressive pathos (Hindustani Bhairavi / Phrygian)",
  }),
  makeCarnatic({
    id: "keeravani",
    name: "Keeravani",
    melakartaNumber: 21,
    melakartaName: "Keeravani",
    aro: [0, 2, 3, 5, 7, 8, 11, 12],
    avaro: [12, 11, 8, 7, 5, 3, 2, 0],
    compatibleChords: ["m", "mMaj7", "dim7"],
    mood: "Iconic Kollywood/film drama (Harmonic Minor)",
  }),
  makeCarnatic({
    id: "charukesi",
    name: "Charukesi",
    melakartaNumber: 26,
    melakartaName: "Charukesi",
    aro: [0, 2, 4, 5, 7, 8, 10, 12],
    avaro: [12, 10, 8, 7, 5, 4, 2, 0],
    compatibleChords: ["", "7", "m"],
    mood: "Poignant bittersweet tension (Mixolydian b6)",
  }),
  makeCarnatic({
    id: "mohanam",
    name: "Mohanam",
    melakartaNumber: 28,
    melakartaName: "Harikambhoji (Janya)",
    aro: [0, 2, 4, 7, 9, 12],
    avaro: [12, 9, 7, 4, 2, 0],
    compatibleChords: ["", "maj7", "6", "add9"],
    mood: "Auspicious, universal pentatonic joy (Major Pentatonic / Bhupali)",
  }),
  makeCarnatic({
    id: "hamsadhwani",
    name: "Hamsadhwani",
    melakartaNumber: 29,
    melakartaName: "Shankarabharanam (Janya)",
    aro: [0, 2, 4, 7, 11, 12],
    avaro: [12, 11, 7, 4, 2, 0],
    compatibleChords: ["", "maj7", "add9"],
    mood: "Sparkling, energetic concert opener (S R2 G3 P N3 S)",
  }),
  makeCarnatic({
    id: "abheri",
    name: "Abheri (Karnataka Devagandhari)",
    melakartaNumber: 22,
    melakartaName: "Kharaharapriya (Janya)",
    aro: [0, 3, 5, 7, 10, 12],
    avaro: [12, 10, 9, 7, 5, 3, 2, 0],
    compatibleChords: ["m7", "m", "m9"],
    mood: "Luminous, romantic, evergreen film classic (Bhimpalasi cognate)",
  }),
  makeCarnatic({
    id: "hindolam",
    name: "Hindolam",
    melakartaNumber: 20,
    melakartaName: "Natabhairavi (Janya)",
    aro: [0, 3, 5, 8, 10, 12],
    avaro: [12, 10, 8, 5, 3, 0],
    compatibleChords: ["m", "m7"],
    mood: "Deeply serene pentatonic minor (Malkauns cognate)",
  }),
  makeCarnatic({
    id: "kamboji",
    name: "Kamboji",
    melakartaNumber: 28,
    melakartaName: "Harikambhoji (Janya)",
    aro: [0, 2, 4, 5, 7, 9, 12],
    avaro: [12, 10, 9, 7, 5, 4, 2, 0],
    compatibleChords: ["", "7", "9"],
    mood: "Grand, ornate, joyful classic (no N in ascent, N2 in descent)",
  }),
  makeCarnatic({
    id: "revati",
    name: "Revati",
    melakartaNumber: 2,
    melakartaName: "Ratnangi (Janya)",
    aro: [0, 1, 5, 7, 10, 12],
    avaro: [12, 10, 7, 5, 1, 0],
    compatibleChords: ["sus4", "m", ""],
    mood: "Stark, meditative, ancient austerity (Bairagi Bhairav cognate)",
  }),
  makeCarnatic({
    id: "madhyamavati",
    name: "Madhyamavati",
    melakartaNumber: 22,
    melakartaName: "Kharaharapriya (Janya)",
    aro: [0, 2, 5, 7, 10, 12],
    avaro: [12, 10, 7, 5, 2, 0],
    compatibleChords: ["sus4", "sus2", "m7", "7"],
    mood: "Peaceful, auspicious finale raga (S R2 M1 P N2 S)",
  }),
];
