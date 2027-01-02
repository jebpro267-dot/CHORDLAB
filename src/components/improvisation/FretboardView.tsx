import { useRef, useState } from "react";
import { pcToNote } from "@/lib/chords";
import { SWARA_NAMES_HINDUSTANI } from "@/lib/theory/ragas/hindustani";

export type FretboardInstrument = "guitar" | "bass" | "ukulele";

const TUNINGS: Record<FretboardInstrument, { labels: string[]; midis: number[] }> = {
  // Ordered top (high string) to bottom (low string) for natural player-view diagram
  guitar: { labels: ["e", "B", "G", "D", "A", "E"], midis: [64, 59, 55, 50, 45, 40] },
  ukulele: { labels: ["A", "E", "C", "G"], midis: [69, 64, 60, 67] },
  bass: { labels: ["G", "D", "A", "E"], midis: [43, 38, 33, 28] },
};

interface FretboardViewProps {
  rootPc: number;
  scalePcs: number[];
  chordTones?: number[];
  guideTones?: number[];
  targetTones?: number[];
  instrument?: FretboardInstrument;
  capo?: number;
  showSwaras?: boolean;
  saPc?: number;
  useFlats?: boolean;
  maxFrets?: number;
}

export function FretboardView({
  rootPc,
  scalePcs,
  chordTones = [],
  guideTones = [],
  targetTones = [],
  instrument = "guitar",
  capo = 0,
  showSwaras = false,
  saPc = rootPc,
  useFlats = false,
  maxFrets = 12,
}: FretboardViewProps) {
  const [leftHanded, setLeftHanded] = useState(false);
  const ctxRef = useRef<AudioContext | null>(null);

  const scaleSet = new Set(scalePcs.map((p) => ((p % 12) + 12) % 12));
  const chordSet = new Set(chordTones.map((p) => ((p % 12) + 12) % 12));
  const guideSet = new Set(guideTones.map((p) => ((p % 12) + 12) % 12));
  const targetSet = new Set(targetTones.map((p) => ((p % 12) + 12) % 12));

  const tuning = TUNINGS[instrument];
  const frets = Array.from({ length: maxFrets + 1 }, (_, i) => i + capo);
  const orderedFrets = leftHanded ? [...frets].reverse() : frets;
  const markers = new Set([3, 5, 7, 9, 12, 15]);

  function playMidi(midi: number) {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!ctxRef.current || ctxRef.current.state === "closed") ctxRef.current = new AudioCtx();
      const ctx = ctxRef.current;
      if (ctx.state === "suspended") void ctx.resume();
      const freq = 440 * Math.pow(2, (midi - 69) / 12);
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.24, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.95);
    } catch {
      // ignore audio init failures
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
        <div className="flex flex-wrap items-center gap-2">
          <LegendDot color="bg-amber-400" label="Root" />
          <LegendDot color="bg-teal-400" label="Guide (3rd/7th)" />
          <LegendDot color="bg-primary" label="Chord tone" />
          <LegendDot color="bg-zinc-600" label="Scale/Raga" />
          {targetTones.length > 0 && <LegendDot color="ring-2 ring-emerald-400 bg-transparent" label="Next target" />}
        </div>
        <button
          type="button"
          onClick={() => setLeftHanded((v) => !v)}
          className="rounded border border-border px-2 py-0.5 text-[10px] font-medium hover:text-foreground"
        >
          {leftHanded ? "Left-handed" : "Right-handed"}
        </button>
      </div>

      <div className="w-full overflow-x-auto rounded-lg border border-border/70 bg-[#14161c] p-2">
        <div className="min-w-[540px]">
          {tuning.midis.map((openMidi, sIdx) => (
            <div key={sIdx} className="grid items-center" style={{ gridTemplateColumns: `repeat(${orderedFrets.length}, minmax(0, 1fr))` }}>
              {orderedFrets.map((fret) => {
                const midi = openMidi + fret;
                const pc = ((midi % 12) + 12) % 12;
                const inScale = scaleSet.has(pc);
                const isRoot = pc === ((rootPc % 12) + 12) % 12;
                const isGuide = guideSet.has(pc);
                const isChord = chordSet.has(pc);
                const isTarget = targetSet.has(pc);
                const relSwara = ((pc - saPc) % 12 + 12) % 12;
                const label = showSwaras ? SWARA_NAMES_HINDUSTANI[relSwara] : pcToNote(pc, useFlats);
                const isNut = fret === capo;

                const dotCls = isRoot
                  ? "bg-amber-400 text-black font-bold"
                  : isGuide
                    ? "bg-teal-400 text-black font-bold"
                    : isChord
                      ? "bg-primary text-primary-foreground font-semibold"
                      : inScale
                        ? "bg-zinc-600 text-zinc-100"
                        : "";

                return (
                  <button
                    key={fret}
                    type="button"
                    onClick={() => playMidi(midi)}
                    aria-label={`${tuning.labels[sIdx]} string fret ${fret} (${label})`}
                    className={`relative flex h-7 items-center justify-center border-r border-zinc-700/70 ${
                      isNut ? "border-r-2 border-zinc-300 bg-zinc-900/60" : ""
                    }`}
                  >
                    <span
                      className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 bg-zinc-500/50"
                      style={{ height: `${1 + sIdx * 0.35}px` }}
                    />
                    {inScale && (
                      <span
                        className={`relative z-10 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[9px] leading-none shadow ${dotCls} ${
                          isTarget ? "ring-2 ring-emerald-400" : ""
                        }`}
                      >
                        {label}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
          <div className="mt-1 grid text-center font-mono text-[9px] text-muted-foreground" style={{ gridTemplateColumns: `repeat(${orderedFrets.length}, minmax(0, 1fr))` }}>
            {orderedFrets.map((fret) => (
              <span key={fret} className={markers.has(fret) ? "font-bold text-zinc-300" : ""}>
                {fret === capo ? "Nut" : fret}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={`size-2 rounded-full ${color}`} />
      <span>{label}</span>
    </span>
  );
}
