import { pcToNote } from "../chords";

export type LickStyle = "blues" | "rock" | "jazz" | "neo_soul" | "pop" | "hindustani" | "carnatic";
export type LickDifficulty = "beginner" | "intermediate" | "advanced";

export interface LickNote {
  /** Semitone offset relative to key/chord root (0 = root, 12 = octave up) */
  offset: number;
  /** Beat start position inside the lick (0-indexed) */
  beat: number;
  /** Duration in beats */
  duration: number;
  /** Optional swara / scale degree label */
  degree?: string;
}

export interface LickDefinition {
  id: string;
  title: string;
  style: LickStyle;
  difficulty: LickDifficulty;
  chordQuality: string; // "", "m7", "7", "maj7", "ii-V-I", etc.
  durationBeats: number;
  bpmHint: number;
  notes: LickNote[];
  tip: string;
}

export const LICK_LIBRARY: LickDefinition[] = [
  {
    id: "blues_box_turn",
    title: "Classic Minor Blues Call",
    style: "blues",
    difficulty: "beginner",
    chordQuality: "7",
    durationBeats: 4,
    bpmHint: 92,
    notes: [
      { offset: 0, beat: 0, duration: 0.5, degree: "1" },
      { offset: 3, beat: 0.5, duration: 0.5, degree: "b3" },
      { offset: 5, beat: 1, duration: 0.5, degree: "4" },
      { offset: 6, beat: 1.5, duration: 0.5, degree: "b5" },
      { offset: 7, beat: 2, duration: 1, degree: "5" },
      { offset: 3, beat: 3, duration: 0.5, degree: "b3" },
      { offset: 0, beat: 3.5, duration: 0.5, degree: "1" },
    ],
    tip: "Lean briefly on the b5 blue note before releasing up to the 5th.",
  },
  {
    id: "blues_bb_box",
    title: "Sweet Major-3rd Snap",
    style: "blues",
    difficulty: "intermediate",
    chordQuality: "7",
    durationBeats: 4,
    bpmHint: 88,
    notes: [
      { offset: 10, beat: 0, duration: 0.5, degree: "b7" },
      { offset: 12, beat: 0.5, duration: 1, degree: "1'" },
      { offset: 15, beat: 1.5, duration: 0.5, degree: "b3'" },
      { offset: 16, beat: 2, duration: 1, degree: "3'" },
      { offset: 12, beat: 3, duration: 1, degree: "1'" },
    ],
    tip: "Slide or quarter-bend b3 directly into the major 3rd on beat 3.",
  },
  {
    id: "rock_pent_climb",
    title: "Driving Pentatonic Ascent",
    style: "rock",
    difficulty: "beginner",
    chordQuality: "m",
    durationBeats: 4,
    bpmHint: 118,
    notes: [
      { offset: 0, beat: 0, duration: 0.5, degree: "1" },
      { offset: 3, beat: 0.5, duration: 0.5, degree: "b3" },
      { offset: 5, beat: 1, duration: 0.5, degree: "4" },
      { offset: 7, beat: 1.5, duration: 0.5, degree: "5" },
      { offset: 10, beat: 2, duration: 0.5, degree: "b7" },
      { offset: 12, beat: 2.5, duration: 1.5, degree: "1'" },
    ],
    tip: "Accent beat 1 and beat 3.5 for tight rock phrasing.",
  },
  {
    id: "rock_pedal_riff",
    title: "Mixolydian Pedal Hook",
    style: "rock",
    difficulty: "intermediate",
    chordQuality: "7",
    durationBeats: 4,
    bpmHint: 124,
    notes: [
      { offset: 12, beat: 0, duration: 0.5, degree: "1'" },
      { offset: 10, beat: 0.5, duration: 0.5, degree: "b7" },
      { offset: 12, beat: 1, duration: 0.5, degree: "1'" },
      { offset: 9, beat: 1.5, duration: 0.5, degree: "6" },
      { offset: 12, beat: 2, duration: 0.5, degree: "1'" },
      { offset: 7, beat: 2.5, duration: 0.5, degree: "5" },
      { offset: 10, beat: 3, duration: 0.5, degree: "b7" },
      { offset: 7, beat: 3.5, duration: 0.5, degree: "5" },
    ],
    tip: "Keep the upper tonic ringing softly like a drone pedal.",
  },
  {
    id: "jazz_ii_v_i",
    title: "Bebop Guide-Tone Resolution",
    style: "jazz",
    difficulty: "intermediate",
    chordQuality: "ii-V-I",
    durationBeats: 4,
    bpmHint: 112,
    notes: [
      { offset: 5, beat: 0, duration: 0.5, degree: "4" },
      { offset: 9, beat: 0.5, duration: 0.5, degree: "6" },
      { offset: 12, beat: 1, duration: 0.5, degree: "1'" },
      { offset: 11, beat: 1.5, duration: 0.5, degree: "7" },
      { offset: 10, beat: 2, duration: 0.5, degree: "b7" },
      { offset: 7, beat: 2.5, duration: 0.5, degree: "5" },
      { offset: 5, beat: 3, duration: 0.5, degree: "4" },
      { offset: 4, beat: 3.5, duration: 0.5, degree: "3" },
    ],
    tip: "Listen to the chromatic line 1 → 7 → b7 resolving onto the 3rd.",
  },
  {
    id: "jazz_enclosure",
    title: "Chromatic Target Enclosure",
    style: "jazz",
    difficulty: "advanced",
    chordQuality: "maj7",
    durationBeats: 4,
    bpmHint: 108,
    notes: [
      { offset: 6, beat: 0, duration: 0.5, degree: "#4" },
      { offset: 3, beat: 0.5, duration: 0.5, degree: "b3" },
      { offset: 4, beat: 1, duration: 1, degree: "3" },
      { offset: 7, beat: 2, duration: 0.5, degree: "5" },
      { offset: 11, beat: 2.5, duration: 1.5, degree: "7" },
    ],
    tip: "Surround the major 3rd from above and below before landing cleanly.",
  },
  {
    id: "neosoul_dorian_9",
    title: "Dorian 9th & 11th Float",
    style: "neo_soul",
    difficulty: "intermediate",
    chordQuality: "m7",
    durationBeats: 4,
    bpmHint: 84,
    notes: [
      { offset: 14, beat: 0, duration: 0.75, degree: "9" },
      { offset: 10, beat: 0.75, duration: 0.25, degree: "b7" },
      { offset: 7, beat: 1, duration: 0.5, degree: "5" },
      { offset: 9, beat: 1.5, duration: 0.5, degree: "6" },
      { offset: 5, beat: 2, duration: 0.5, degree: "4" },
      { offset: 3, beat: 2.5, duration: 0.5, degree: "b3" },
      { offset: 2, beat: 3, duration: 1, degree: "2" },
    ],
    tip: "Laid-back swing behind the beat creates a silky neo-soul pocket.",
  },
  {
    id: "neosoul_maj_hammer",
    title: "Double-Stop Major Glow",
    style: "neo_soul",
    difficulty: "beginner",
    chordQuality: "maj7",
    durationBeats: 4,
    bpmHint: 82,
    notes: [
      { offset: 2, beat: 0, duration: 0.5, degree: "2" },
      { offset: 4, beat: 0.5, duration: 1, degree: "3" },
      { offset: 7, beat: 1.5, duration: 0.5, degree: "5" },
      { offset: 11, beat: 2, duration: 1, degree: "7" },
      { offset: 9, beat: 3, duration: 1, degree: "6" },
    ],
    tip: "Hammer gently from 2 into 3 on beat 1.5.",
  },
  {
    id: "pop_hook_singable",
    title: "Singable 1-2-3-5 Motif",
    style: "pop",
    difficulty: "beginner",
    chordQuality: "",
    durationBeats: 4,
    bpmHint: 110,
    notes: [
      { offset: 0, beat: 0, duration: 0.75, degree: "1" },
      { offset: 2, beat: 0.75, duration: 0.75, degree: "2" },
      { offset: 4, beat: 1.5, duration: 0.5, degree: "3" },
      { offset: 7, beat: 2, duration: 1, degree: "5" },
      { offset: 4, beat: 3, duration: 1, degree: "3" },
    ],
    tip: "Repeat with rhythmic variation across IV and vi chords.",
  },
  {
    id: "pop_minor_anthem",
    title: "Anthemic Minor Echo",
    style: "pop",
    difficulty: "beginner",
    chordQuality: "m",
    durationBeats: 4,
    bpmHint: 100,
    notes: [
      { offset: 7, beat: 0, duration: 0.75, degree: "5" },
      { offset: 5, beat: 0.75, duration: 0.75, degree: "4" },
      { offset: 3, beat: 1.5, duration: 0.5, degree: "b3" },
      { offset: 2, beat: 2, duration: 1, degree: "2" },
      { offset: 0, beat: 3, duration: 1, degree: "1" },
    ],
    tip: "Leave breathing space on beat 4 for call-and-response phrasing.",
  },
  {
    id: "hind_yaman_pakad",
    title: "Raga Yaman Evening Pakad",
    style: "hindustani",
    difficulty: "beginner",
    chordQuality: "maj7",
    durationBeats: 4,
    bpmHint: 76,
    notes: [
      { offset: -1, beat: 0, duration: 0.5, degree: "Ni" },
      { offset: 2, beat: 0.5, duration: 0.5, degree: "Re" },
      { offset: 4, beat: 1, duration: 0.75, degree: "Ga" },
      { offset: 6, beat: 1.75, duration: 0.5, degree: "Ma" },
      { offset: 7, beat: 2.25, duration: 0.5, degree: "Pa" },
      { offset: 6, beat: 2.75, duration: 0.5, degree: "Ma" },
      { offset: 4, beat: 3.25, duration: 0.35, degree: "Ga" },
      { offset: 2, beat: 3.6, duration: 0.4, degree: "Re" },
    ],
    tip: "Approach tivra Ma (#4) gently and rest on vadi Ga (major 3rd).",
  },
  {
    id: "hind_bhairavi_phrase",
    title: "Raga Bhairavi Soulful Phrase",
    style: "hindustani",
    difficulty: "intermediate",
    chordQuality: "m",
    durationBeats: 4,
    bpmHint: 72,
    notes: [
      { offset: 3, beat: 0, duration: 0.75, degree: "ga" },
      { offset: 5, beat: 0.75, duration: 0.75, degree: "ma" },
      { offset: 8, beat: 1.5, duration: 0.75, degree: "dha" },
      { offset: 7, beat: 2.25, duration: 0.5, degree: "Pa" },
      { offset: 5, beat: 2.75, duration: 0.5, degree: "ma" },
      { offset: 3, beat: 3.25, duration: 0.35, degree: "ga" },
      { offset: 1, beat: 3.6, duration: 0.4, degree: "re" },
    ],
    tip: "Use delicate meend (slide) from ma to ga down into komal re.",
  },
  {
    id: "hind_malkauns_midnight",
    title: "Raga Malkauns Meditative Motif",
    style: "hindustani",
    difficulty: "intermediate",
    chordQuality: "m7",
    durationBeats: 4,
    bpmHint: 66,
    notes: [
      { offset: 0, beat: 0, duration: 0.75, degree: "Sa" },
      { offset: 3, beat: 0.75, duration: 0.5, degree: "ga" },
      { offset: 5, beat: 1.25, duration: 0.75, degree: "ma" },
      { offset: 8, beat: 2, duration: 0.5, degree: "dha" },
      { offset: 10, beat: 2.5, duration: 0.5, degree: "ni" },
      { offset: 8, beat: 3, duration: 0.5, degree: "dha" },
      { offset: 5, beat: 3.5, duration: 0.5, degree: "ma" },
    ],
    tip: "Pure pentatonic gravity — never touch Re or Pa.",
  },
  {
    id: "carn_mohanam_tana",
    title: "Raga Mohanam Bright Sanchara",
    style: "carnatic",
    difficulty: "beginner",
    chordQuality: "",
    durationBeats: 4,
    bpmHint: 96,
    notes: [
      { offset: 0, beat: 0, duration: 0.5, degree: "S" },
      { offset: 2, beat: 0.5, duration: 0.5, degree: "R2" },
      { offset: 4, beat: 1, duration: 0.5, degree: "G3" },
      { offset: 7, beat: 1.5, duration: 0.5, degree: "P" },
      { offset: 9, beat: 2, duration: 0.5, degree: "D2" },
      { offset: 7, beat: 2.5, duration: 0.5, degree: "P" },
      { offset: 4, beat: 3, duration: 0.5, degree: "G3" },
      { offset: 2, beat: 3.5, duration: 0.5, degree: "R2" },
    ],
    tip: "Play briskly over any I major or Mohanam drone.",
  },
  {
    id: "carn_hamsadhwani_spark",
    title: "Raga Hamsadhwani Opener",
    style: "carnatic",
    difficulty: "intermediate",
    chordQuality: "maj7",
    durationBeats: 4,
    bpmHint: 104,
    notes: [
      { offset: 0, beat: 0, duration: 0.5, degree: "S" },
      { offset: 2, beat: 0.5, duration: 0.5, degree: "R2" },
      { offset: 4, beat: 1, duration: 0.5, degree: "G3" },
      { offset: 7, beat: 1.5, duration: 0.5, degree: "P" },
      { offset: 11, beat: 2, duration: 0.75, degree: "N3" },
      { offset: 12, beat: 2.75, duration: 0.75, degree: "S'" },
      { offset: 7, beat: 3.5, duration: 0.5, degree: "P" },
    ],
    tip: "Emphasize the sparkling N3–S' leap with crisp articulation.",
  },
  {
    id: "carn_keeravani_drama",
    title: "Raga Keeravani Film Motif",
    style: "carnatic",
    difficulty: "advanced",
    chordQuality: "m",
    durationBeats: 4,
    bpmHint: 88,
    notes: [
      { offset: 0, beat: 0, duration: 0.5, degree: "S" },
      { offset: 2, beat: 0.5, duration: 0.5, degree: "R2" },
      { offset: 3, beat: 1, duration: 0.5, degree: "G2" },
      { offset: 5, beat: 1.5, duration: 0.5, degree: "M1" },
      { offset: 7, beat: 2, duration: 0.5, degree: "P" },
      { offset: 8, beat: 2.5, duration: 0.5, degree: "D1" },
      { offset: 11, beat: 3, duration: 0.5, degree: "N3" },
      { offset: 12, beat: 3.5, duration: 0.5, degree: "S'" },
    ],
    tip: "Highlight the expressive augmented 2nd leap from D1 to N3.",
  },
];

export function transposeLickNotes(
  lick: LickDefinition,
  rootPc: number,
  baseOctave = 4,
  useFlats = false,
): { midi: number; noteName: string; beat: number; duration: number; degree?: string }[] {
  const baseMidi = (baseOctave + 1) * 12 + (((rootPc % 12) + 12) % 12);
  return lick.notes.map((n) => {
    const midi = baseMidi + n.offset;
    const pc = ((midi % 12) + 12) % 12;
    const oct = Math.floor(midi / 12) - 1;
    return {
      midi,
      noteName: `${pcToNote(pc, useFlats)}${oct}`,
      beat: n.beat,
      duration: n.duration,
      ...(n.degree ? { degree: n.degree } : {}),
    };
  });
}

export function playLickAudio(
  lick: LickDefinition,
  rootPc: number,
  bpm = lick.bpmHint,
  ctx?: AudioContext,
): () => void {
  const ownCtx = !ctx;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audio = ctx ?? new AudioCtx();
  if (audio.state === "suspended") void audio.resume();

  const secPerBeat = 60 / Math.max(40, Math.min(220, bpm));
  const now = audio.currentTime + 0.05;
  const nodes: OscillatorNode[] = [];
  const notes = transposeLickNotes(lick, rootPc, 4);

  for (const n of notes) {
    const start = now + n.beat * secPerBeat;
    const end = start + Math.max(0.12, n.duration * secPerBeat * 0.92);
    const freq = 440 * Math.pow(2, (n.midi - 69) / 12);

    const osc = audio.createOscillator();
    const filter = audio.createBiquadFilter();
    const gain = audio.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, start);
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(Math.min(4000, freq * 5), start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(0.24, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(audio.destination);
    osc.start(start);
    osc.stop(end + 0.03);
    nodes.push(osc);
  }

  return () => {
    for (const o of nodes) {
      try {
        o.stop();
      } catch {
        // already stopped
      }
    }
    if (ownCtx && audio.state !== "closed") {
      void audio.close().catch(() => {});
    }
  };
}
