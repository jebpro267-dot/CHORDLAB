/**
 * Verified Hindustani Classical Thaat & Raga knowledge base.
 *
 * Pitch classes use Sa = 0:
 *   S=0, r=1 (komal Re), R=2 (shuddha Re), g=3 (komal Ga), G=4 (shuddha Ga),
 *   m=5 (shuddha Ma), M=6 (tivra Ma), P=7, d=8 (komal Dha), D=9 (shuddha Dha),
 *   n=10 (komal Ni), N=11 (shuddha Ni).
 *
 * Primary reference: Pt. Vishnu Narayan Bhatkhande,
 * "Hindustani Sangeet Paddhati" & "Kramik Pustak Malika".
 */

export interface HindustaniRaga {
  id: string;
  name: string;
  tradition: "hindustani";
  thaat: string;
  /** Arohana (ascending scale intervals relative to Sa=0; 12 denotes upper Sa) */
  aro: number[];
  /** Avarohana (descending scale intervals relative to Sa=0) */
  avaro: number[];
  /** Union of unique pitch classes mod 12 used by the raga */
  pitchClasses: number[];
  swaraLabels: string[];
  vadi: string;
  samvadi: string;
  prahar: string;
  pakad: string;
  compatibleChords: string[];
  mood: string;
  source: string;
}

export const SWARA_NAMES_HINDUSTANI: Record<number, string> = {
  0: "Sa",
  1: "re",
  2: "Re",
  3: "ga",
  4: "Ga",
  5: "ma",
  6: "Ma",
  7: "Pa",
  8: "dha",
  9: "Dha",
  10: "ni",
  11: "Ni",
  12: "Sa'",
};

export interface ThaatDef {
  id: string;
  name: string;
  intervals: number[];
}

/** The 10 canonical Bhatkhande Thaats (exact heptatonic parent scales). */
export const HINDUSTANI_THAATS: ThaatDef[] = [
  { id: "bilawal", name: "Bilawal", intervals: [0, 2, 4, 5, 7, 9, 11] },
  { id: "kalyan", name: "Kalyan", intervals: [0, 2, 4, 6, 7, 9, 11] },
  { id: "khamaj", name: "Khamaj", intervals: [0, 2, 4, 5, 7, 9, 10] },
  { id: "bhairav", name: "Bhairav", intervals: [0, 1, 4, 5, 7, 8, 11] },
  { id: "poorvi", name: "Poorvi", intervals: [0, 1, 4, 6, 7, 8, 11] },
  { id: "marwa", name: "Marwa", intervals: [0, 1, 4, 6, 7, 9, 11] },
  { id: "kafi", name: "Kafi", intervals: [0, 2, 3, 5, 7, 9, 10] },
  { id: "asavari", name: "Asavari", intervals: [0, 2, 3, 5, 7, 8, 10] },
  { id: "bhairavi", name: "Bhairavi", intervals: [0, 1, 3, 5, 7, 8, 10] },
  { id: "todi", name: "Todi", intervals: [0, 1, 3, 6, 7, 8, 11] },
];

const SRC_BHATKHANDE = "Pt. V.N. Bhatkhande — Hindustani Sangeet Paddhati / Kramik Pustak Malika";

function makeRaga(
  r: Omit<HindustaniRaga, "tradition" | "pitchClasses" | "swaraLabels" | "source">,
): HindustaniRaga {
  const pcs = Array.from(new Set([...r.aro, ...r.avaro].map((x) => x % 12))).sort((a, b) => a - b);
  return {
    ...r,
    tradition: "hindustani",
    pitchClasses: pcs,
    swaraLabels: pcs.map((pc) => SWARA_NAMES_HINDUSTANI[pc]!),
    source: SRC_BHATKHANDE,
  };
}

export const HINDUSTANI_RAGAS: HindustaniRaga[] = [
  makeRaga({
    id: "yaman",
    name: "Yaman (Kalyan)",
    thaat: "Kalyan",
    aro: [0, 2, 4, 6, 7, 9, 11, 12],
    avaro: [12, 11, 9, 7, 6, 4, 2, 0],
    vadi: "Ga",
    samvadi: "Ni",
    prahar: "Evening (6 PM – 9 PM)",
    pakad: "Ni Re Ga, Ma Pa, Dha Pa Ma Ga, Re Sa",
    compatibleChords: ["maj7", "", "6", "add9"],
    mood: "Serene, devotional, radiant (Lydian equivalent)",
  }),
  makeRaga({
    id: "bilawal",
    name: "Bilawal (Alhaiya Bilawal)",
    thaat: "Bilawal",
    aro: [0, 2, 4, 5, 7, 9, 11, 12],
    avaro: [12, 11, 9, 7, 5, 4, 2, 0],
    vadi: "Dha",
    samvadi: "Ga",
    prahar: "Morning (6 AM – 9 AM)",
    pakad: "Ga Re, Ga Pa, Dha Ni Sa'",
    compatibleChords: ["", "maj7", "6", "sus4"],
    mood: "Bright, dignified morning calm (Ionian equivalent)",
  }),
  makeRaga({
    id: "khamaj",
    name: "Khamaj",
    thaat: "Khamaj",
    aro: [0, 4, 5, 7, 9, 11, 12],
    avaro: [12, 10, 9, 7, 5, 4, 2, 0],
    vadi: "Ga",
    samvadi: "Ni",
    prahar: "Night (9 PM – 12 AM)",
    pakad: "Ga ma Pa Dha, ni Dha Pa, ma Ga Re Sa",
    compatibleChords: ["7", "", "9", "sus4"],
    mood: "Romantic, playful, light-classical (Mixolydian color)",
  }),
  makeRaga({
    id: "bhairav",
    name: "Bhairav",
    thaat: "Bhairav",
    aro: [0, 1, 4, 5, 7, 8, 11, 12],
    avaro: [12, 11, 8, 7, 5, 4, 1, 0],
    vadi: "dha",
    samvadi: "re",
    prahar: "Dawn (4 AM – 7 AM)",
    pakad: "Ga ma dha Pa, Ga ma re Sa",
    compatibleChords: ["", "7", "dim"],
    mood: "Majestic, meditative, solemn dawn raga",
  }),
  makeRaga({
    id: "bhairavi",
    name: "Bhairavi",
    thaat: "Bhairavi",
    aro: [0, 1, 3, 5, 7, 8, 10, 12],
    avaro: [12, 10, 8, 7, 5, 3, 1, 0],
    vadi: "ma",
    samvadi: "Sa",
    prahar: "Early morning / Finale",
    pakad: "ga ma dha Pa, ma ga re Sa",
    compatibleChords: ["m", "m7", "sus4"],
    mood: "Compassionate, bittersweet, deeply soulful (Phrygian equivalent)",
  }),
  makeRaga({
    id: "kafi",
    name: "Kafi",
    thaat: "Kafi",
    aro: [0, 2, 3, 5, 7, 9, 10, 12],
    avaro: [12, 10, 9, 7, 5, 3, 2, 0],
    vadi: "Pa",
    samvadi: "Sa",
    prahar: "Night / Holi season",
    pakad: "Sa Re ga ma Pa, ma ga Re",
    compatibleChords: ["m", "m7", "m9"],
    mood: "Warm, festive, expressive (Dorian equivalent)",
  }),
  makeRaga({
    id: "asavari",
    name: "Asavari",
    thaat: "Asavari",
    aro: [0, 2, 5, 7, 8, 12],
    avaro: [12, 10, 8, 7, 5, 3, 2, 0],
    vadi: "dha",
    samvadi: "ga",
    prahar: "Late morning (9 AM – 12 PM)",
    pakad: "Re ma Pa dha, Pa, ma ga Re Sa",
    compatibleChords: ["m", "m7", "sus2"],
    mood: "Pathos, longing, introspection (Aeolian equivalent)",
  }),
  makeRaga({
    id: "todi",
    name: "Miyan ki Todi",
    thaat: "Todi",
    aro: [0, 1, 3, 6, 7, 8, 11, 12],
    avaro: [12, 11, 8, 7, 6, 3, 1, 0],
    vadi: "dha",
    samvadi: "ga",
    prahar: "Late morning (9 AM – 12 PM)",
    pakad: "dha, Ni Sa re ga, re Sa, Ma ga re ga",
    compatibleChords: ["m", "dim"],
    mood: "Profound, yearning, intensely devotional",
  }),
  makeRaga({
    id: "marwa",
    name: "Marwa",
    thaat: "Marwa",
    aro: [0, 1, 4, 6, 9, 11, 12],
    avaro: [12, 11, 9, 6, 4, 1, 0],
    vadi: "re",
    samvadi: "Dha",
    prahar: "Sunset (5 PM – 7 PM)",
    pakad: "Dha Ma Ga re, re Ga Ma Dha",
    compatibleChords: ["maj7", ""],
    mood: "Restless, haunting twilight (Pa omitted)",
  }),
  makeRaga({
    id: "poorvi",
    name: "Poorvi",
    thaat: "Poorvi",
    aro: [0, 1, 4, 6, 7, 8, 11, 12],
    avaro: [12, 11, 8, 7, 6, 4, 1, 0],
    vadi: "Ga",
    samvadi: "Ni",
    prahar: "Dusk (4 PM – 7 PM)",
    pakad: "Ni re Ga, Ma dha Pa, Ma Ga ma Ga re Sa",
    compatibleChords: ["", "maj7", "7"],
    mood: "Mystic, serious evening twilight",
  }),
  makeRaga({
    id: "bageshri",
    name: "Bageshri",
    thaat: "Kafi",
    aro: [0, 3, 5, 9, 10, 12],
    avaro: [12, 10, 9, 5, 7, 5, 3, 2, 0],
    vadi: "ma",
    samvadi: "Sa",
    prahar: "Late night (9 PM – 12 AM)",
    pakad: "Sa ni Dha Sa, ma ga, ma Dha ni Dha, ma ga Re Sa",
    compatibleChords: ["m7", "m", "m6"],
    mood: "Tender, yearning late-night romance",
  }),
  makeRaga({
    id: "desh",
    name: "Desh",
    thaat: "Khamaj",
    aro: [0, 2, 5, 7, 11, 12],
    avaro: [12, 10, 9, 7, 5, 4, 2, 0],
    vadi: "Re",
    samvadi: "Pa",
    prahar: "Night / Monsoon",
    pakad: "Re ma Pa ni Dha Pa, ma Ga Re, Ga Ni Sa",
    compatibleChords: ["", "7", "sus4", "add9"],
    mood: "Nostalgic, patriotic, breezy monsoon",
  }),
  makeRaga({
    id: "malkauns",
    name: "Malkauns",
    thaat: "Bhairavi",
    aro: [0, 3, 5, 8, 10, 12],
    avaro: [12, 10, 8, 5, 3, 0],
    vadi: "ma",
    samvadi: "Sa",
    prahar: "Deep midnight (12 AM – 3 AM)",
    pakad: "ga ma dha ni dha ma, ga ma ga Sa",
    compatibleChords: ["m", "m7"],
    mood: "Hypnotic pentatonic gravity (no Re or Pa)",
  }),
  makeRaga({
    id: "darbari_kanada",
    name: "Darbari Kanada",
    thaat: "Asavari",
    aro: [0, 2, 3, 5, 7, 8, 10, 12],
    avaro: [12, 10, 8, 7, 5, 3, 2, 0],
    vadi: "Re",
    samvadi: "Pa",
    prahar: "Midnight (12 AM – 3 AM)",
    pakad: "ga~ ma Re Sa, Dha ni Sa Re",
    compatibleChords: ["m", "m7", "m9"],
    mood: "Regal, majestic, deeply contemplative (heavy ga and dha oscillations)",
  }),
  makeRaga({
    id: "bhimpalasi",
    name: "Bhimpalasi",
    thaat: "Kafi",
    aro: [0, 3, 5, 7, 10, 12],
    avaro: [12, 10, 9, 7, 5, 3, 2, 0],
    vadi: "ma",
    samvadi: "Sa",
    prahar: "Afternoon (1 PM – 4 PM)",
    pakad: "ni Sa ma, ma Pa ga ma, ga Re Sa",
    compatibleChords: ["m7", "m", "m11"],
    mood: "Poignant, expressive afternoon ballad",
  }),
];
