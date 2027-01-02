import { useRef } from "react";
import { pcToNote } from "@/lib/chords";
import { SWARA_NAMES_HINDUSTANI } from "@/lib/theory/ragas/hindustani";

interface PianoRollViewProps {
  rootPc: number;
  scalePcs: number[];
  chordTones?: number[];
  guideTones?: number[];
  targetTones?: number[];
  showSwaras?: boolean;
  saPc?: number;
  useFlats?: boolean;
  baseOctave?: number;
}

const WHITE_PCS = [0, 2, 4, 5, 7, 9, 11];
const BLACK_AFTER: Record<number, number> = { 0: 1, 2: 3, 5: 6, 7: 8, 9: 10 };

export function PianoRollView({
  rootPc,
  scalePcs,
  chordTones = [],
  guideTones = [],
  targetTones = [],
  showSwaras = false,
  saPc = rootPc,
  useFlats = false,
  baseOctave = 4,
}: PianoRollViewProps) {
  const ctxRef = useRef<AudioContext | null>(null);
  const scaleSet = new Set(scalePcs.map((p) => ((p % 12) + 12) % 12));
  const chordSet = new Set(chordTones.map((p) => ((p % 12) + 12) % 12));
  const guideSet = new Set(guideTones.map((p) => ((p % 12) + 12) % 12));
  const targetSet = new Set(targetTones.map((p) => ((p % 12) + 12) % 12));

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
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.9);
    } catch {
      // ignore
    }
  }

  function badgeColor(pc: number): string {
    if (pc === ((rootPc % 12) + 12) % 12) return "bg-amber-400 text-black";
    if (guideSet.has(pc)) return "bg-teal-400 text-black";
    if (chordSet.has(pc)) return "bg-primary text-primary-foreground";
    if (scaleSet.has(pc)) return "bg-zinc-600 text-zinc-100";
    return "";
  }

  const octaves = [baseOctave, baseOctave + 1];

  return (
    <div className="w-full overflow-x-auto rounded-lg border border-border/70 bg-[#14161c] p-2">
      <div className="relative flex h-28 min-w-[420px]">
        {octaves.flatMap((oct) =>
          WHITE_PCS.map((pc) => {
            const midi = (oct + 1) * 12 + pc;
            const blackPc = BLACK_AFTER[pc];
            const inScale = scaleSet.has(pc);
            const relSwara = ((pc - saPc) % 12 + 12) % 12;
            const lbl = showSwaras ? SWARA_NAMES_HINDUSTANI[relSwara] : pcToNote(pc, useFlats);
            const bInScale = blackPc !== undefined && scaleSet.has(blackPc);
            const bRel = blackPc !== undefined ? ((blackPc - saPc) % 12 + 12) % 12 : 0;
            const bLbl =
              blackPc !== undefined
                ? showSwaras
                  ? SWARA_NAMES_HINDUSTANI[bRel]
                  : pcToNote(blackPc, useFlats)
                : "";

            return (
              <div key={`${oct}-${pc}`} className="relative flex-1">
                <button
                  type="button"
                  onClick={() => playMidi(midi)}
                  aria-label={`Piano key ${lbl}${oct}`}
                  className="flex h-full w-full flex-col items-center justify-end rounded-b border border-zinc-400/50 bg-zinc-100 pb-1.5 text-zinc-900 active:bg-zinc-300"
                >
                  {inScale && (
                    <span
                      className={`rounded-full px-1 py-0.5 text-[8px] font-bold leading-none ${badgeColor(pc)} ${
                        targetSet.has(pc) ? "ring-2 ring-emerald-500" : ""
                      }`}
                    >
                      {lbl}
                    </span>
                  )}
                </button>
                {blackPc !== undefined && (
                  <button
                    type="button"
                    onClick={() => playMidi((oct + 1) * 12 + blackPc)}
                    aria-label={`Piano key ${bLbl}${oct}`}
                    className="absolute top-0 -right-[34%] z-10 flex h-[60%] w-[68%] flex-col items-center justify-end rounded-b border border-zinc-700 bg-zinc-900 pb-1 text-white shadow-md active:bg-zinc-700"
                  >
                    {bInScale && (
                      <span
                        className={`rounded-full px-0.5 py-0.5 text-[7px] font-bold leading-none ${badgeColor(blackPc)} ${
                          targetSet.has(blackPc) ? "ring-2 ring-emerald-400" : ""
                        }`}
                      >
                        {bLbl}
                      </span>
                    )}
                  </button>
                )}
              </div>
            );
          }),
        )}
      </div>
    </div>
  );
}
