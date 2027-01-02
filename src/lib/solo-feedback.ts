import { detectPitchDetailed } from "./audio-analysis";
import { pcToNote } from "./chords";
import { parseChordSymbol } from "./theory/scales";

export interface DetectedNoteEvent {
  time: number;
  midi: number;
  pc: number;
  noteName: string;
  centsOff: number;
  inScale: boolean;
  onChordTone: boolean;
}

export interface SoloFeedbackReport {
  durationSec: number;
  noteCount: number;
  inScalePct: number;
  chordTonePct: number;
  avgAbsCents: number;
  avgTimingOffsetMs: number; // negative = rushing/early, positive = dragging/late
  pocketPct: number; // % of onsets within ±45 ms of nearest beat/sub-beat
  coachingTips: string[];
  notes: DetectedNoteEvent[];
}

export function getLatencyOffsetMs(): number {
  if (typeof window === "undefined") return 0;
  const raw = Number(localStorage.getItem("chordlab_mic_latency_ms") ?? "0");
  return Number.isFinite(raw) ? Math.max(-250, Math.min(250, raw)) : 0;
}

export function setLatencyOffsetMs(ms: number): void {
  if (typeof window === "undefined") return;
  localStorage.setItem("chordlab_mic_latency_ms", String(Math.round(Math.max(-250, Math.min(250, ms)))));
}

/**
 * Analyzes a recorded solo signal against a target scale & BPM grid using
 * real YIN autocorrelation pitch tracking and RMS onset detection.
 */
export function analyzeSoloBuffer(
  samples: Float32Array,
  sampleRate: number,
  options: {
    scalePcs: number[];
    chordLabel: string;
    bpm: number;
    latencyOffsetMs?: number;
    a4Hz?: number;
  },
): SoloFeedbackReport {
  const { scalePcs, chordLabel, bpm, latencyOffsetMs = 0, a4Hz = 440 } = options;
  const scaleSet = new Set(scalePcs.map((p) => ((p % 12) + 12) % 12));
  const parsed = parseChordSymbol(chordLabel);
  const chordToneSet = new Set<number>();
  if (parsed) {
    const isMinor = parsed.quality.toLowerCase().startsWith("m") && !parsed.quality.toLowerCase().startsWith("maj");
    chordToneSet.add(parsed.rootPc);
    chordToneSet.add((parsed.rootPc + (isMinor ? 3 : 4)) % 12);
    chordToneSet.add((parsed.rootPc + 7) % 12);
    if (parsed.quality.includes("7")) {
      chordToneSet.add((parsed.rootPc + (parsed.quality.toLowerCase().includes("maj7") ? 11 : 10)) % 12);
    }
  }

  const winSize = 2048;
  const hop = 512;
  const notes: DetectedNoteEvent[] = [];
  const onsetOffsetsMs: number[] = [];
  const subBeatSec = 60 / Math.max(40, bpm) / 2; // eighth-note grid
  const latencySec = latencyOffsetMs / 1000;

  let prevRms = 0;
  let lastNoteTime = -1;

  for (let start = 0; start + winSize <= samples.length; start += hop) {
    const frame = samples.subarray(start, start + winSize);
    let sq = 0;
    for (let i = 0; i < frame.length; i++) sq += frame[i]! * frame[i]!;
    const rms = Math.sqrt(sq / frame.length);
    const t = start / sampleRate - latencySec;

    // Onset trigger on rising energy envelope
    const isOnset = rms > 0.018 && rms > prevRms * 1.45 && t - lastNoteTime >= 0.14;
    prevRms = rms;

    if (!isOnset || t < 0) continue;

    const pitch = detectPitchDetailed(frame, sampleRate, 70, 1200);
    if (!pitch || pitch.clarity < 0.65) continue;

    const midiFloat = 69 + 12 * Math.log2(pitch.frequency / a4Hz);
    const midi = Math.round(midiFloat);
    const centsOff = Math.round((midiFloat - midi) * 100);
    const pc = ((midi % 12) + 12) % 12;
    const oct = Math.floor(midi / 12) - 1;
    const inScale = scaleSet.size === 0 || scaleSet.has(pc);
    const onChordTone = chordToneSet.size === 0 || chordToneSet.has(pc);

    notes.push({
      time: Number(t.toFixed(3)),
      midi,
      pc,
      noteName: `${pcToNote(pc)}${oct}`,
      centsOff,
      inScale,
      onChordTone,
    });

    // Nearest eighth-note subdivision offset
    const nearest = Math.round(t / subBeatSec) * subBeatSec;
    onsetOffsetsMs.push((t - nearest) * 1000);
    lastNoteTime = t;
  }

  const durationSec = Number((samples.length / sampleRate).toFixed(2));
  if (notes.length === 0) {
    return {
      durationSec,
      noteCount: 0,
      inScalePct: 0,
      chordTonePct: 0,
      avgAbsCents: 0,
      avgTimingOffsetMs: 0,
      pocketPct: 0,
      coachingTips: ["No clear pitched notes detected — play closer to the mic or raise input level."],
      notes: [],
    };
  }

  const inScalePct = Math.round((notes.filter((n) => n.inScale).length / notes.length) * 100);
  const chordTonePct = Math.round((notes.filter((n) => n.onChordTone).length / notes.length) * 100);
  const avgAbsCents = Math.round(notes.reduce((a, n) => a + Math.abs(n.centsOff), 0) / notes.length);
  const avgTimingOffsetMs = Math.round(
    onsetOffsetsMs.reduce((a, b) => a + b, 0) / Math.max(1, onsetOffsetsMs.length),
  );
  const pocketPct = Math.round(
    (onsetOffsetsMs.filter((ms) => Math.abs(ms) <= 45).length / Math.max(1, onsetOffsetsMs.length)) * 100,
  );

  const tips: string[] = [];
  if (inScalePct >= 90) tips.push("Great pitch discipline — almost every note stayed inside the target scale.");
  else tips.push(`${100 - inScalePct}% of detected notes landed outside the target scale — try focusing on chord tones first.`);

  if (chordTonePct < 45 && chordLabel && chordLabel !== "N") {
    const targetNames = [...chordToneSet].map((pc) => pcToNote(pc)).join(" / ");
    tips.push(`Land more phrases on ${chordLabel} chord tones (${targetNames}) on strong beats.`);
  }
  if (avgAbsCents > 18) {
    tips.push(`Average intonation drift is ±${avgAbsCents} cents — check bending accuracy or tuning.`);
  }
  if (avgTimingOffsetMs < -25) {
    tips.push(`Rushing slightly (${avgTimingOffsetMs} ms early) — breathe and lock into the kick/sam.`);
  } else if (avgTimingOffsetMs > 25) {
    tips.push(`Slightly behind the grid (+${avgTimingOffsetMs} ms late) — tighten subdivisions with the metronome.`);
  } else {
    tips.push(`Solid pocket timing (${pocketPct}% within ±45 ms of the grid).`);
  }

  return {
    durationSec,
    noteCount: notes.length,
    inScalePct,
    chordTonePct,
    avgAbsCents,
    avgTimingOffsetMs,
    pocketPct,
    coachingTips: tips,
    notes,
  };
}
