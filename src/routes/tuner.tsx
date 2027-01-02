import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Mic,
  Minus,
  Plus,
  RotateCcw,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { detectPitchDetailed } from "@/lib/audio-analysis";
import { useAppSettings } from "@/lib/app-settings";
import { pcToNote } from "@/lib/chords";
import { getMicrophoneStream } from "@/lib/microphone";

export const Route = createFileRoute("/tuner")({
  head: () => ({
    meta: [
      { title: "Guitar Tuner — ChordLab" },
      {
        name: "description",
        content:
          "GuitarTuna-style instrument tuner with interactive headstock, reference tones, auto mode, and cent-level accuracy.",
      },
      { property: "og:title", content: "Guitar Tuner — ChordLab" },
      { property: "og:description", content: "Intuitive GuitarTuna-style headstock tuner." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: TunerPage,
});

interface TuningString {
  id: string;
  label: string;
  note: string;
  midi: number;
  thickness: number; // visual string stroke width in px
  side: "left" | "right";
  row: number; // 0 = top peg, 1 = mid, 2 = bottom
}

interface TuningPreset {
  id: string;
  name: string;
  subtitle: string;
  isChromatic?: boolean;
  strings: TuningString[];
}

const TUNING_PRESETS: TuningPreset[] = [
  {
    id: "guitar_standard",
    name: "Guitar · Standard",
    subtitle: "E A D G B E",
    strings: [
      { id: "s1", label: "E2", note: "E", midi: 40, thickness: 3.2, side: "left", row: 2 },
      { id: "s2", label: "A2", note: "A", midi: 45, thickness: 2.7, side: "left", row: 1 },
      { id: "s3", label: "D3", note: "D", midi: 50, thickness: 2.2, side: "left", row: 0 },
      { id: "s4", label: "G3", note: "G", midi: 55, thickness: 1.8, side: "right", row: 0 },
      { id: "s5", label: "B3", note: "B", midi: 59, thickness: 1.4, side: "right", row: 1 },
      { id: "s6", label: "E4", note: "E", midi: 64, thickness: 1.1, side: "right", row: 2 },
    ],
  },
  {
    id: "guitar_drop_d",
    name: "Guitar · Drop D",
    subtitle: "D A D G B E",
    strings: [
      { id: "s1", label: "D2", note: "D", midi: 38, thickness: 3.4, side: "left", row: 2 },
      { id: "s2", label: "A2", note: "A", midi: 45, thickness: 2.7, side: "left", row: 1 },
      { id: "s3", label: "D3", note: "D", midi: 50, thickness: 2.2, side: "left", row: 0 },
      { id: "s4", label: "G3", note: "G", midi: 55, thickness: 1.8, side: "right", row: 0 },
      { id: "s5", label: "B3", note: "B", midi: 59, thickness: 1.4, side: "right", row: 1 },
      { id: "s6", label: "E4", note: "E", midi: 64, thickness: 1.1, side: "right", row: 2 },
    ],
  },
  {
    id: "guitar_eb",
    name: "Guitar · Half-Step Down",
    subtitle: "D# G# C# F# A# D#",
    strings: [
      { id: "s1", label: "D#2", note: "D#", midi: 39, thickness: 3.2, side: "left", row: 2 },
      { id: "s2", label: "G#2", note: "G#", midi: 44, thickness: 2.7, side: "left", row: 1 },
      { id: "s3", label: "C#3", note: "C#", midi: 49, thickness: 2.2, side: "left", row: 0 },
      { id: "s4", label: "F#3", note: "F#", midi: 54, thickness: 1.8, side: "right", row: 0 },
      { id: "s5", label: "A#3", note: "A#", midi: 58, thickness: 1.4, side: "right", row: 1 },
      { id: "s6", label: "D#4", note: "D#", midi: 63, thickness: 1.1, side: "right", row: 2 },
    ],
  },
  {
    id: "guitar_open_g",
    name: "Guitar · Open G",
    subtitle: "D G D G B D",
    strings: [
      { id: "s1", label: "D2", note: "D", midi: 38, thickness: 3.3, side: "left", row: 2 },
      { id: "s2", label: "G2", note: "G", midi: 43, thickness: 2.8, side: "left", row: 1 },
      { id: "s3", label: "D3", note: "D", midi: 50, thickness: 2.2, side: "left", row: 0 },
      { id: "s4", label: "G3", note: "G", midi: 55, thickness: 1.8, side: "right", row: 0 },
      { id: "s5", label: "B3", note: "B", midi: 59, thickness: 1.4, side: "right", row: 1 },
      { id: "s6", label: "D4", note: "D", midi: 62, thickness: 1.2, side: "right", row: 2 },
    ],
  },
  {
    id: "ukulele_standard",
    name: "Ukulele · Standard",
    subtitle: "G C E A",
    strings: [
      { id: "u1", label: "G4", note: "G", midi: 67, thickness: 1.6, side: "left", row: 1 },
      { id: "u2", label: "C4", note: "C", midi: 60, thickness: 2.5, side: "left", row: 0 },
      { id: "u3", label: "E4", note: "E", midi: 64, thickness: 2.0, side: "right", row: 0 },
      { id: "u4", label: "A4", note: "A", midi: 69, thickness: 1.4, side: "right", row: 1 },
    ],
  },
  {
    id: "bass_4",
    name: "Bass · 4-String",
    subtitle: "E A D G",
    strings: [
      { id: "b1", label: "E1", note: "E", midi: 28, thickness: 4.0, side: "left", row: 1 },
      { id: "b2", label: "A1", note: "A", midi: 33, thickness: 3.4, side: "left", row: 0 },
      { id: "b3", label: "D2", note: "D", midi: 38, thickness: 2.8, side: "right", row: 0 },
      { id: "b4", label: "G2", note: "G", midi: 43, thickness: 2.2, side: "right", row: 1 },
    ],
  },
  {
    id: "violin",
    name: "Violin / Mandolin",
    subtitle: "G D A E",
    strings: [
      { id: "v1", label: "G3", note: "G", midi: 55, thickness: 2.6, side: "left", row: 1 },
      { id: "v2", label: "D4", note: "D", midi: 62, thickness: 2.1, side: "left", row: 0 },
      { id: "v3", label: "A4", note: "A", midi: 69, thickness: 1.7, side: "right", row: 0 },
      { id: "v4", label: "E5", note: "E", midi: 76, thickness: 1.2, side: "right", row: 1 },
    ],
  },
  {
    id: "chromatic",
    name: "Chromatic · Any Instrument",
    subtitle: "Detects all 12 notes",
    isChromatic: true,
    strings: [],
  },
];

function midiToFreq(midi: number, a4Hz: number): number {
  return a4Hz * Math.pow(2, (midi - 69) / 12);
}

function playPluckedTone(ctx: AudioContext, frequency: number, muted: boolean) {
  if (muted) return;
  try {
    if (ctx.state === "suspended") void ctx.resume();
    const now = ctx.currentTime;

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(0.28, now + 0.012);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 1.8);

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(Math.min(4800, frequency * 7), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(400, frequency * 2), now + 1.4);

    // Blend fundamental + warm 2nd harmonic for an acoustic plucked-string tone
    const osc1 = ctx.createOscillator();
    osc1.type = "triangle";
    osc1.frequency.setValueAtTime(frequency, now);

    const osc2 = ctx.createOscillator();
    osc2.type = "sawtooth";
    osc2.frequency.setValueAtTime(frequency, now);

    const osc2Gain = ctx.createGain();
    osc2Gain.gain.setValueAtTime(0.22, now);

    osc1.connect(filter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);
    filter.connect(master);
    master.connect(ctx.destination);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 1.9);
    osc2.stop(now + 1.9);
  } catch {
    // Audio playback may be blocked
  }
}

function playLockChime(ctx: AudioContext, muted: boolean) {
  if (muted) return;
  try {
    if (ctx.state === "suspended") void ctx.resume();
    const now = ctx.currentTime;
    [880, 1318.5].forEach((hz, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(hz, now + i * 0.06);
      gain.gain.setValueAtTime(0.0001, now + i * 0.06);
      gain.gain.linearRampToValueAtTime(0.11, now + i * 0.06 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.06 + 0.38);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.06);
      osc.stop(now + i * 0.06 + 0.4);
    });
  } catch {
    // ignore
  }
}

function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function TunerPage() {
  const { settings } = useAppSettings();
  const [tuningId, setTuningId] = useState(
    () =>
      TUNING_PRESETS.some((t) => t.id === settings.defaults.tuner_instrument)
        ? settings.defaults.tuner_instrument
        : "guitar_standard",
  );
  const [a4Hz, setA4Hz] = useState(() => settings.defaults.tuner_a4_hz || 440);
  const [autoMode, setAutoMode] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [running, setRunning] = useState(false);

  const [selectedStringId, setSelectedStringId] = useState<string | null>(null);
  const [detectedStringId, setDetectedStringId] = useState<string | null>(null);
  const [tunedStrings, setTunedStrings] = useState<Record<string, boolean>>({});

  const [noteLabel, setNoteLabel] = useState("—");
  const [freq, setFreq] = useState(0);
  const [targetFreq, setTargetFreq] = useState(0);
  const [cents, setCents] = useState(0);
  const [hasSignal, setHasSignal] = useState(false);
  const [lockProgress, setLockProgress] = useState(0); // 0..1 while holding in tune

  const preset = useMemo(
    () => TUNING_PRESETS.find((t) => t.id === tuningId) ?? TUNING_PRESETS[0]!,
    [tuningId],
  );

  // Sync refs for animation loop without restarting mic stream
  const presetRef = useRef(preset);
  const a4Ref = useRef(a4Hz);
  const autoRef = useRef(autoMode);
  const selectedRef = useRef(selectedStringId);
  const soundRef = useRef(soundEnabled);
  const tunedRef = useRef(tunedStrings);
  const recentFreqsRef = useRef<number[]>([]);
  const smoothCentsRef = useRef(0);
  const lastSignalTsRef = useRef(0);
  const lockStartRef = useRef<number | null>(null);
  const lockKeyRef = useRef<string | null>(null);
  const lockChimedRef = useRef<string | null>(null);

  const ctxRef = useRef<AudioContext | null>(null);
  const toneCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef(0);
  const mountedRef = useRef(true);

  function getToneContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (toneCtxRef.current && toneCtxRef.current.state !== "closed") return toneCtxRef.current;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    toneCtxRef.current = new AudioCtx();
    return toneCtxRef.current;
  }

  presetRef.current = preset;
  a4Ref.current = a4Hz;
  autoRef.current = autoMode;
  selectedRef.current = selectedStringId;
  soundRef.current = soundEnabled;
  tunedRef.current = tunedStrings;

  useEffect(() => {
    setTunedStrings({});
    setSelectedStringId(preset.strings[0]?.id ?? null);
    setDetectedStringId(null);
    lockStartRef.current = null;
    lockChimedRef.current = null;
    setLockProgress(0);
    if (preset.isChromatic) setAutoMode(true);
  }, [preset]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cleanup();
      if (toneCtxRef.current && toneCtxRef.current.state !== "closed") {
        void toneCtxRef.current.close().catch(() => {});
        toneCtxRef.current = null;
      }
    };
  }, []);

  function cleanup() {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    void ctxRef.current?.close();
    ctxRef.current = null;
    streamRef.current = null;
  }

  async function start() {
    try {
      const stream = await getMicrophoneStream();
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      if (ctx.state === "suspended") await ctx.resume();

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 4096;
      analyser.smoothingTimeConstant = 0;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      recentFreqsRef.current = [];
      smoothCentsRef.current = 0;
      lastSignalTsRef.current = 0;

      const loop = () => {
        analyser.getFloatTimeDomainData(buf);
        const now = performance.now();
        const curPreset = presetRef.current;
        const minF = curPreset.id === "bass_4" ? 32 : 60;
        const result = detectPitchDetailed(buf, ctx.sampleRate, minF, 1200);

        if (result && result.clarity >= 0.72) {
          lastSignalTsRef.current = now;
          const hist = recentFreqsRef.current;
          hist.push(result.frequency);
          if (hist.length > 5) hist.shift();
          const stableFreq = medianOf(hist);
          const curA4 = a4Ref.current;

          const midi = 69 + 12 * Math.log2(stableFreq / curA4);
          let targetMidi = Math.round(midi);
          let displayNote =
            pcToNote(((targetMidi % 12) + 12) % 12) + (Math.floor(targetMidi / 12) - 1);
          let matchedString: TuningString | null = null;

          if (!curPreset.isChromatic && curPreset.strings.length > 0) {
            if (!autoRef.current && selectedRef.current) {
              matchedString =
                curPreset.strings.find((s) => s.id === selectedRef.current) ?? curPreset.strings[0]!;
            } else {
              // Pick nearest string in semitone space
              let bestDist = Infinity;
              for (const s of curPreset.strings) {
                const dist = Math.abs(midi - s.midi);
                if (dist < bestDist) {
                  bestDist = dist;
                  matchedString = s;
                }
              }
            }
            if (matchedString) {
              targetMidi = matchedString.midi;
              displayNote = matchedString.label;
              setDetectedStringId(matchedString.id);
            }
          } else {
            setDetectedStringId(null);
          }

          const rawCents = Math.max(-50, Math.min(50, (midi - targetMidi) * 100));
          smoothCentsRef.current = smoothCentsRef.current * 0.72 + rawCents * 0.28;
          const shownCents = Math.round(smoothCentsRef.current);

          setHasSignal(true);
          setFreq(Math.round(stableFreq * 10) / 10);
          setTargetFreq(Math.round(midiToFreq(targetMidi, curA4) * 10) / 10);
          setCents(shownCents);
          setNoteLabel(displayNote);

          const lockId = matchedString?.id ?? displayNote;
          if (Math.abs(rawCents) <= 3.5) {
            if (lockKeyRef.current !== lockId || lockStartRef.current === null) {
              lockKeyRef.current = lockId;
              lockStartRef.current = now;
            }
            const pct = Math.min(1, (now - lockStartRef.current) / 380);
            setLockProgress(pct);
            if (pct >= 1) {
              if (matchedString && !tunedRef.current[matchedString.id]) {
                setTunedStrings((prev) => ({ ...prev, [matchedString!.id]: true }));
              }
              if (lockChimedRef.current !== lockId) {
                lockChimedRef.current = lockId;
                const tCtx = getToneContext();
                if (tCtx) playLockChime(tCtx, !soundRef.current);
              }
            }
          } else {
            lockStartRef.current = null;
            if (Math.abs(rawCents) > 9) lockChimedRef.current = null;
            setLockProgress(0);
          }
        } else if (now - lastSignalTsRef.current > 900) {
          recentFreqsRef.current = [];
          setHasSignal(false);
          setLockProgress(0);
          lockStartRef.current = null;
        }

        rafRef.current = requestAnimationFrame(loop);
      };

      loop();
      setRunning(true);
    } catch {
      toast.error("Microphone access was blocked. Allow microphone permission and try again.");
    }
  }

  function stop() {
    cleanup();
    setRunning(false);
    setHasSignal(false);
    setNoteLabel("—");
    setFreq(0);
    setTargetFreq(0);
    setCents(0);
    setLockProgress(0);
    setDetectedStringId(null);
  }

  function handlePegClick(s: TuningString) {
    setAutoMode(false);
    setSelectedStringId(s.id);
    setDetectedStringId(s.id);
    const hz = midiToFreq(s.midi, a4Hz);
    setTargetFreq(Math.round(hz * 10) / 10);
    setNoteLabel(s.label);
    const tCtx = getToneContext();
    if (tCtx) playPluckedTone(tCtx, hz, !soundEnabled);
  }

  const activeStringId = autoMode ? detectedStringId : selectedStringId;
  const inTune = hasSignal && Math.abs(cents) <= 3.5;
  const almostTune = hasSignal && !inTune && Math.abs(cents) <= 10;
  const tooLow = hasSignal && !inTune && cents < 0;
  const tooHigh = hasSignal && !inTune && cents > 0;

  // Map cents (-50..+50) across the gauge track (6%..94%)
  const needlePct = 50 + (Math.max(-50, Math.min(50, cents)) / 50) * 44;

  const bubbleColor = inTune
    ? "bg-emerald-500 text-black shadow-[0_0_28px_rgba(16,185,129,0.65)] ring-emerald-300"
    : almostTune
      ? "bg-amber-400 text-black shadow-[0_0_22px_rgba(251,191,36,0.5)] ring-amber-200"
      : hasSignal
        ? "bg-rose-500 text-white shadow-[0_0_22px_rgba(244,63,94,0.5)] ring-rose-300"
        : "bg-surface-2 text-muted-foreground ring-border";

  const statusText = !running
    ? "Tap Start to tune"
    : !hasSignal
      ? activeStringId
        ? `Pluck ${preset.strings.find((s) => s.id === activeStringId)?.label ?? "a string"}`
        : "Play any string"
      : inTune
        ? "In Tune!"
        : tooLow
          ? "Tune up (tighten peg)"
          : "Tune down (loosen peg)";

  const tunedCount = preset.strings.filter((s) => tunedStrings[s.id]).length;
  const allTuned = preset.strings.length > 0 && tunedCount === preset.strings.length;

  const leftStrings = preset.strings
    .filter((s) => s.side === "left")
    .sort((a, b) => a.row - b.row);
  const rightStrings = preset.strings
    .filter((s) => s.side === "right")
    .sort((a, b) => a.row - b.row);

  return (
    <div className="mx-auto w-full max-w-2xl px-4 pt-5 pb-10">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{settings.content.tuner_title}</h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {settings.content.tuner_description}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSoundEnabled((v) => !v)}
          title={soundEnabled ? "Mute reference tones & chime" : "Enable reference tones & chime"}
          aria-label="Toggle tuner sound"
          className={`flex size-9 shrink-0 items-center justify-center rounded-xl border transition-colors ${
            soundEnabled
              ? "border-primary/40 bg-primary/15 text-primary"
              : "border-border bg-surface-2 text-muted-foreground"
          }`}
        >
          {soundEnabled ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
        </button>
      </div>

      {/* Tuning Preset + AUTO Control Bar */}
      <div className="panel mt-4 flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="min-w-0 flex-1">
          <Select value={tuningId} onValueChange={setTuningId}>
            <SelectTrigger className="h-9 w-full bg-background/60 text-xs font-semibold">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TUNING_PRESETS.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  <span className="font-medium">{t.name}</span>{" "}
                  <span className="font-mono text-[11px] text-muted-foreground">({t.subtitle})</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {!preset.isChromatic && (
          <label className="flex shrink-0 cursor-pointer items-center gap-2 rounded-lg bg-background/50 px-2.5 py-1.5 text-xs font-semibold">
            <span className={autoMode ? "text-primary" : "text-muted-foreground"}>AUTO</span>
            <Switch checked={autoMode} onCheckedChange={setAutoMode} />
          </label>
        )}
      </div>

      {/* GuitarTuna Precision Gauge Card */}
      <div className="panel mt-3 overflow-hidden p-4">
        {/* Instruction Banner */}
        <div className="flex items-center justify-center">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-bold tracking-wide transition-colors ${
              inTune
                ? "bg-emerald-500/20 text-emerald-400"
                : almostTune
                  ? "bg-amber-400/15 text-amber-300"
                  : hasSignal
                    ? "bg-rose-500/15 text-rose-400"
                    : "bg-surface-2 text-muted-foreground"
            }`}
          >
            {inTune ? (
              <Check className="size-3.5" strokeWidth={3} />
            ) : tooLow ? (
              <ChevronUp className="size-3.5" strokeWidth={3} />
            ) : tooHigh ? (
              <ChevronDown className="size-3.5" strokeWidth={3} />
            ) : null}
            {statusText}
          </span>
        </div>

        {/* GuitarTuna Sliding Meter */}
        <div className="relative mt-5 h-28 w-full select-none rounded-2xl border border-white/5 bg-background/70 px-3 pt-2">
          {/* Scale labels */}
          <div className="flex justify-between font-mono text-[10px] font-medium text-muted-foreground/70">
            <span>-50</span>
            <span>-25</span>
            <span className={inTune ? "font-bold text-emerald-400" : "text-foreground/80"}>0¢</span>
            <span>+25</span>
            <span>+50</span>
          </div>

          {/* Tick marks */}
          <div className="relative mt-2 flex h-12 items-center justify-between">
            {Array.from({ length: 21 }).map((_, idx) => {
              const offset = idx - 10;
              const isCenter = offset === 0;
              const isMajor = offset % 5 === 0;
              return (
                <div
                  key={idx}
                  className={
                    isCenter
                      ? `h-14 w-0.5 rounded-full transition-colors ${
                          inTune ? "bg-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.9)]" : "bg-white/60"
                        }`
                      : isMajor
                        ? "h-7 w-0.5 rounded-full bg-white/25"
                        : "h-4 w-px rounded-full bg-white/15"
                  }
                />
              );
            })}

            {/* Green in-tune zone highlight */}
            <div
              className={`pointer-events-none absolute inset-y-[-6px] left-1/2 w-[7%] -translate-x-1/2 rounded-full transition-opacity duration-200 ${
                inTune ? "bg-emerald-500/20 opacity-100" : "bg-emerald-500/10 opacity-40"
              }`}
            />

            {/* Floating GuitarTuna Bubble Indicator */}
            <div
              className={`absolute top-1/2 flex size-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full ring-2 transition-[left,background-color,box-shadow] duration-100 ease-out ${bubbleColor}`}
              style={{ left: `${hasSignal ? needlePct : 50}%` }}
            >
              {inTune ? (
                <Check className="size-7" strokeWidth={3} />
              ) : (
                <span className="font-mono text-lg font-extrabold leading-none">
                  {noteLabel === "—" ? "•" : noteLabel.replace(/\d+$/, "")}
                </span>
              )}
            </div>
          </div>

          {/* Lock-in confirmation bar */}
          <div className="mt-4 h-1 w-full overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full rounded-full bg-emerald-400 transition-all duration-75"
              style={{ width: `${Math.round(lockProgress * 100)}%` }}
            />
          </div>
        </div>

        {/* Readout Stats Row */}
        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-surface-2/60 p-2">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Detected</p>
            <p className="mt-0.5 font-mono text-sm font-bold text-foreground">
              {hasSignal && freq ? `${freq.toFixed(1)} Hz` : "—"}
            </p>
          </div>
          <div className="rounded-xl bg-surface-2/60 p-2">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Offset</p>
            <p
              className={`mt-0.5 font-mono text-sm font-bold ${
                inTune
                  ? "text-emerald-400"
                  : almostTune
                    ? "text-amber-300"
                    : hasSignal
                      ? "text-rose-400"
                      : "text-muted-foreground"
              }`}
            >
              {hasSignal ? `${cents > 0 ? "+" : ""}${cents} ¢` : "0 ¢"}
            </p>
          </div>
          <div className="rounded-xl bg-surface-2/60 p-2">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Target</p>
            <p className="mt-0.5 font-mono text-sm font-bold text-primary">
              {targetFreq ? `${targetFreq.toFixed(1)} Hz` : "—"}
            </p>
          </div>
        </div>

        {/* Start / Stop Button */}
        <Button
          size="lg"
          className="mt-4 w-full font-semibold"
          variant={running ? "destructive" : "default"}
          onClick={running ? stop : start}
        >
          {running ? <Square className="size-4" /> : <Mic className="size-4" />}
          {running ? "Stop Tuner" : "Start Listening"}
        </Button>
      </div>

      {/* Interactive GuitarTuna Headstock */}
      {!preset.isChromatic && (
        <div className="panel mt-4 p-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold">{preset.name} Headstock</h2>
              <p className="text-[11px] text-muted-foreground">
                Tap a peg to hear its reference tone &amp; tune manually
              </p>
            </div>
            <div className="flex items-center gap-2">
              {allTuned ? (
                <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[10px] font-bold text-emerald-400">
                  All tuned ✓
                </span>
              ) : (
                <span className="font-mono text-[11px] text-muted-foreground">
                  {tunedCount}/{preset.strings.length}
                </span>
              )}
              <button
                type="button"
                onClick={() => setTunedStrings({})}
                title="Reset tuned checkmarks"
                className="flex size-7 items-center justify-center rounded-lg border border-border bg-surface-2 text-muted-foreground hover:text-foreground"
              >
                <RotateCcw className="size-3.5" />
              </button>
            </div>
          </div>

          {/* 3-Column Headstock Layout: Left Pegs | SVG Wood Headstock + Aligned Strings | Right Pegs */}
          <div className="mt-3 grid grid-cols-[1fr_144px_1fr] items-center gap-1">
            {/* Left Pegs (top -> bottom) */}
            <div className="flex h-[196px] flex-col justify-between py-4">
              {leftStrings.map((s) => (
                <PegButton
                  key={s.id}
                  string={s}
                  align="left"
                  active={activeStringId === s.id}
                  tuned={Boolean(tunedStrings[s.id])}
                  inTuneNow={inTune && activeStringId === s.id}
                  onClick={() => handlePegClick(s)}
                />
              ))}
            </div>

            {/* Precision SVG Headstock matching exact peg Y-coordinates */}
            <svg viewBox="0 0 144 196" className="h-[196px] w-[144px] drop-shadow-lg" aria-hidden="true">
              <defs>
                <linearGradient id="headstockWood" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#33251c" />
                  <stop offset="55%" stopColor="#221914" />
                  <stop offset="100%" stopColor="#16110e" />
                </linearGradient>
              </defs>
              {/* Headstock body silhouette */}
              <path
                d="M22,18 Q72,4 122,18 L114,174 Q108,184 96,184 L48,184 Q36,184 30,174 Z"
                fill="url(#headstockWood)"
                stroke="rgba(180,120,70,0.42)"
                strokeWidth="2"
              />
              {/* Brand inlay */}
              <text
                x="72"
                y="26"
                textAnchor="middle"
                fill="rgba(253,230,138,0.45)"
                fontSize="8"
                fontWeight="700"
                letterSpacing="2.4"
                fontFamily="monospace"
              >
                CHORDLAB
              </text>
              {/* Strings running straight down from each exact peg post to the nut */}
              {preset.strings.map((s) => {
                const is6 = preset.strings.length === 6;
                const rowYs = is6 ? [44, 98, 152] : [62, 134];
                const postY = rowYs[s.row] ?? 98;
                const leftPostXs = is6 ? [48, 40, 32] : [48, 36];
                const rightPostXs = is6 ? [96, 104, 112] : [96, 108];
                const postX = s.side === "left" ? (leftPostXs[s.row] ?? 40) : (rightPostXs[s.row] ?? 104);
                const nutSlotMap: Record<string, number> = is6
                  ? { s1: 42, s2: 54, s3: 66, s4: 78, s5: 90, s6: 102 }
                  : {
                      u1: 51, u2: 65, u3: 79, u4: 93,
                      b1: 51, b2: 65, b3: 79, b4: 93,
                      v1: 51, v2: 65, v3: 79, v4: 93,
                    };
                const nutX = nutSlotMap[s.id] ?? 72;
                const isActive = activeStringId === s.id;
                const isDone = Boolean(tunedStrings[s.id]);
                const strokeColor = isDone
                  ? "#34d399"
                  : isActive
                    ? "#fbbf24"
                    : "rgba(212,212,216,0.45)";
                return (
                  <g key={s.id}>
                    {/* Connector line out to peg */}
                    <line
                      x1={s.side === "left" ? 0 : 144}
                      y1={postY}
                      x2={postX}
                      y2={postY}
                      stroke={isActive ? "#fbbf24" : isDone ? "#34d399" : "rgba(161,161,170,0.35)"}
                      strokeWidth="3"
                    />
                    {/* String straight down to nut */}
                    <line
                      x1={postX}
                      y1={postY}
                      x2={nutX}
                      y2={182}
                      stroke={strokeColor}
                      strokeWidth={s.thickness}
                      strokeLinecap="round"
                    />
                    {/* Tuning post */}
                    <circle
                      cx={postX}
                      cy={postY}
                      r={isActive ? 7.5 : 6}
                      fill={isDone ? "#10b981" : isActive ? "#fbbf24" : "#52525b"}
                      stroke={isDone ? "#a7f3d0" : isActive ? "#fef08a" : "#a1a1aa"}
                      strokeWidth="1.5"
                    />
                  </g>
                );
              })}
              {/* Nut */}
              <rect x="34" y="180" width="76" height="8" rx="2" fill="#e7dcc8" opacity="0.9" />
            </svg>

            {/* Right Pegs (top -> bottom) */}
            <div className="flex h-[196px] flex-col justify-between py-4">
              {rightStrings.map((s) => (
                <PegButton
                  key={s.id}
                  string={s}
                  align="right"
                  active={activeStringId === s.id}
                  tuned={Boolean(tunedStrings[s.id])}
                  inTuneNow={inTune && activeStringId === s.id}
                  onClick={() => handlePegClick(s)}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* A4 Calibration Control */}
      <div className="panel mt-4 flex items-center justify-between px-4 py-3">
        <div>
          <p className="text-xs font-semibold">Reference Pitch (A4)</p>
          <p className="text-[11px] text-muted-foreground">Standard concert tuning is 440 Hz</p>
        </div>
        <div className="flex items-center gap-2 rounded-lg bg-surface-2 p-1">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => setA4Hz((v) => Math.max(430, v - 1))}
            aria-label="Decrease A4 calibration"
          >
            <Minus className="size-3.5" />
          </Button>
          <span className="min-w-[54px] text-center font-mono text-xs font-bold">
            {a4Hz} Hz
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => setA4Hz((v) => Math.min(450, v + 1))}
            aria-label="Increase A4 calibration"
          >
            <Plus className="size-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}

function PegButton({
  string,
  align,
  active,
  tuned,
  inTuneNow,
  onClick,
}: {
  string: TuningString;
  align: "left" | "right";
  active: boolean;
  tuned: boolean;
  inTuneNow: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group flex items-center gap-1.5 ${align === "left" ? "justify-end" : "flex-row-reverse justify-end"}`}
    >
      <div
        className={`relative flex size-11 items-center justify-center rounded-full border-2 font-mono text-xs font-extrabold transition-all active:scale-95 ${
          inTuneNow || (tuned && active)
            ? "border-emerald-300 bg-emerald-500 text-black shadow-[0_0_16px_rgba(16,185,129,0.55)]"
            : tuned
              ? "border-emerald-500/60 bg-emerald-500/20 text-emerald-300"
              : active
                ? "border-primary bg-primary text-primary-foreground shadow-[0_0_16px_rgba(238,182,74,0.45)]"
                : "border-white/15 bg-surface-2 text-foreground hover:border-primary/50"
        }`}
      >
        <span>{string.label}</span>
        {tuned && (
          <span className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-emerald-400 text-black shadow">
            <Check className="size-2.5" strokeWidth={3.5} />
          </span>
        )}
      </div>
    </button>
  );
}
