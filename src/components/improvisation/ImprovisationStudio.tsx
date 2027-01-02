import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  BookOpen,
  Compass,
  Mic,
  Music2,
  Pause,
  Play,
  Radio,
  Sparkles,
  Square,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { getAudio, putAudio } from "@/lib/audio-store";
import { pcToNote, SHARP_NOTES } from "@/lib/chords";
import { getMicrophoneStream } from "@/lib/microphone";
import {
  analyzeSoloBuffer,
  getLatencyOffsetMs,
  setLatencyOffsetMs,
  type SoloFeedbackReport,
} from "@/lib/solo-feedback";
import {
  BackingEngine,
  TALA_PATTERNS,
  type BackingStyle,
} from "@/lib/theory/backing";
import { analyzeChordRoles, resolveGuideTones, romanNumeralOf } from "@/lib/theory/guide-tones";
import {
  LICK_LIBRARY,
  playLickAudio,
  transposeLickNotes,
  type LickStyle,
} from "@/lib/theory/licks";
import {
  CARNATIC_RAGAS,
  HINDUSTANI_RAGAS,
  suggestRagasForChord,
  type AnyRaga,
} from "@/lib/theory/ragas";
import {
  buildArpeggio,
  getScaleNotes,
  getScalePitchClasses,
  parseChordSymbol,
  SCALES,
  suggestScalesForChord,
} from "@/lib/theory/scales";
import { FretboardView, type FretboardInstrument } from "./FretboardView";
import { PianoRollView } from "./PianoRollView";

type ImprovTab = "scales" | "ragas" | "licks" | "backing" | "solo";

interface ImprovisationStudioProps {
  songId?: string;
  activeChord?: string;
  nextChord?: string;
  songKeyPc?: number;
  songMode?: "major" | "minor";
  bpm?: number;
  capo?: number;
  useFlats?: boolean;
}

export function ImprovisationStudio({
  songId,
  activeChord = "C",
  nextChord = "G",
  songKeyPc = 0,
  songMode = "major",
  bpm = 100,
  capo = 0,
  useFlats = false,
}: ImprovisationStudioProps) {
  const [tab, setTab] = useState<ImprovTab>("scales");
  const [instrument, setInstrument] = useState<FretboardInstrument | "piano">("guitar");
  const [manualChord, setManualChord] = useState(activeChord && activeChord !== "N" ? activeChord : "C");
  const [manualKeyPc, setManualKeyPc] = useState(songKeyPc);
  const [selectedScaleId, setSelectedScaleId] = useState<string>("");
  const [ragaTradition, setRagaTradition] = useState<"hindustani" | "carnatic">("hindustani");
  const [selectedRagaId, setSelectedRagaId] = useState<string>("yaman");
  const [showSwaras, setShowSwaras] = useState(false);

  // Licks
  const [lickFilter, setLickFilter] = useState<LickStyle | "all">("all");
  const stopLickRef = useRef<(() => void) | null>(null);

  // Backing / Drone
  const backingRef = useRef<BackingEngine | null>(null);
  const [backingRunning, setBackingRunning] = useState(false);
  const [backingStyle, setBackingStyle] = useState<BackingStyle>("pop");
  const [backingBpm, setBackingBpm] = useState(bpm);
  const [droneOn, setDroneOn] = useState(false);
  const [droneFifth, setDroneFifth] = useState<"pa" | "ma">("pa");
  const [swing, setSwing] = useState(0);
  const [rampStep, setRampStep] = useState(0);
  const [liveBeat, setLiveBeat] = useState<{ beat: number; total: number; bpm: number }>({
    beat: 0,
    total: 4,
    bpm,
  });

  // Solo Recording & Feedback
  const [recording, setRecording] = useState(false);
  const [latencyMs, setLatencyMs] = useState(() => getLatencyOffsetMs());
  const [soloReport, setSoloReport] = useState<SoloFeedbackReport | null>(null);
  const [savedSoloUrl, setSavedSoloUrl] = useState<string | null>(null);
  const recStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<BlobPart[]>([]);
  const mountedRef = useRef(true);

  useEffect(() => {
    if (activeChord && activeChord !== "N") setManualChord(activeChord);
  }, [activeChord]);

  useEffect(() => {
    setManualKeyPc(songKeyPc);
  }, [songKeyPc]);

  useEffect(() => {
    mountedRef.current = true;
    if (songId) {
      void getAudio(`${songId}::solo-take`).then((blob) => {
        if (blob && mountedRef.current) setSavedSoloUrl(URL.createObjectURL(blob));
      });
    }
    return () => {
      mountedRef.current = false;
      stopLickRef.current?.();
      backingRef.current?.destroy();
      backingRef.current = null;
      recStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      }
    };
  }, [songId]);

  const parsedChord = useMemo(() => parseChordSymbol(manualChord), [manualChord]);
  const rootPc = parsedChord?.rootPc ?? manualKeyPc;

  const suggestedScales = useMemo(
    () => suggestScalesForChord(manualChord, manualKeyPc, songMode),
    [manualChord, manualKeyPc, songMode],
  );
  const activeScale = useMemo(() => {
    if (selectedScaleId) {
      return SCALES.find((s) => s.id === selectedScaleId) ?? suggestedScales[0] ?? SCALES[0]!;
    }
    return suggestedScales[0] ?? SCALES[0]!;
  }, [selectedScaleId, suggestedScales]);

  const roles = useMemo(() => analyzeChordRoles(manualChord), [manualChord]);
  const arpeggio = useMemo(() => buildArpeggio(manualChord, useFlats), [manualChord, useFlats]);
  const moves = useMemo(
    () => resolveGuideTones(manualChord, nextChord && nextChord !== "N" ? nextChord : "", useFlats),
    [manualChord, nextChord, useFlats],
  );
  const targetTones = useMemo(() => moves.map((m) => m.toPc), [moves]);

  const suggestedRagas = useMemo(
    () => suggestRagasForChord(manualChord, manualKeyPc, ragaTradition),
    [manualChord, manualKeyPc, ragaTradition],
  );
  const allRagasForTab: AnyRaga[] =
    ragaTradition === "hindustani" ? HINDUSTANI_RAGAS : CARNATIC_RAGAS;
  const activeRaga =
    allRagasForTab.find((r) => r.id === selectedRagaId) ??
    suggestedRagas[0] ??
    allRagasForTab[0]!;

  const scalePcs =
    tab === "ragas"
      ? activeRaga.pitchClasses.map((p) => (manualKeyPc + p) % 12)
      : getScalePitchClasses(rootPc, activeScale.intervals);

  const roman = romanNumeralOf(manualChord, manualKeyPc, songMode);

  function toggleBacking() {
    if (backingRunning) {
      backingRef.current?.stop();
      setBackingRunning(false);
      return;
    }
    if (!backingRef.current) {
      backingRef.current = new BackingEngine({
        style: backingStyle,
        bpm: backingBpm,
        rootPc: manualKeyPc,
        droneEnabled: droneOn,
        droneFifth,
        swing,
        rampBpmStep: rampStep,
        rampEveryBars: 4,
      });
      backingRef.current.onBeat = (beat, total, curBpm) => {
        setLiveBeat({ beat, total, bpm: curBpm });
      };
    } else {
      backingRef.current.updateConfig({
        style: backingStyle,
        bpm: backingBpm,
        rootPc: manualKeyPc,
        droneEnabled: droneOn,
        droneFifth,
        swing,
        rampBpmStep: rampStep,
      });
    }
    backingRef.current.start();
    setBackingRunning(true);
  }

  useEffect(() => {
    backingRef.current?.updateConfig({
      style: backingStyle,
      bpm: backingBpm,
      rootPc: manualKeyPc,
      droneEnabled: droneOn,
      droneFifth,
      swing,
      rampBpmStep: rampStep,
    });
  }, [backingStyle, backingBpm, manualKeyPc, droneOn, droneFifth, swing, rampStep]);

  async function toggleSoloRecord() {
    if (recording) {
      recorderRef.current?.stop();
      return;
    }
    try {
      const stream = await getMicrophoneStream();
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      recStreamRef.current = stream;
      recChunksRef.current = [];
      const rec = new MediaRecorder(stream);
      recorderRef.current = rec;
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) recChunksRef.current.push(e.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        recStreamRef.current = null;
        setRecording(false);
        const blob = new Blob(recChunksRef.current, { type: rec.mimeType || "audio/webm" });
        if (songId) {
          try {
            await putAudio(`${songId}::solo-take`, blob);
          } catch {
            // best-effort persistence
          }
        }
        setSavedSoloUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(blob);
        });
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          const ctx = new AudioCtx();
          const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
          const mono = buf.getChannelData(0);
          const report = analyzeSoloBuffer(mono, buf.sampleRate, {
            scalePcs,
            chordLabel: manualChord,
            bpm: backingBpm,
            latencyOffsetMs: latencyMs,
          });
          setSoloReport(report);
          void ctx.close().catch(() => {});
          toast.success(`Analyzed ${report.noteCount} notes from your solo!`);
        } catch {
          toast.error("Could not decode recorded solo audio.");
        }
      };
      rec.start();
      setRecording(true);
      toast.info("Recording solo — play along and tap Stop for pitch & timing feedback.");
    } catch {
      toast.error("Microphone permission denied.");
    }
  }

  const filteredLicks =
    lickFilter === "all" ? LICK_LIBRARY : LICK_LIBRARY.filter((l) => l.style === lickFilter);

  return (
    <section className="panel space-y-4 p-4" aria-label="Improvisation Studio">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-primary" />
          <div>
            <h2 className="text-sm font-semibold">Improvisation Studio</h2>
            <p className="text-[11px] text-muted-foreground">
              Chord: <span className="font-mono font-bold text-foreground">{manualChord}</span>
              {roman && <span className="ml-1 font-mono text-primary">({roman})</span>}
              {nextChord && nextChord !== "N" && (
                <span>
                  {" "}
                  → Next: <span className="font-mono text-foreground">{nextChord}</span>
                </span>
              )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <select
            aria-label="Visualizer instrument"
            value={instrument}
            onChange={(e) => setInstrument(e.target.value as FretboardInstrument | "piano")}
            className="rounded border border-border bg-background px-2 py-1 text-xs"
          >
            <option value="guitar">Guitar</option>
            <option value="piano">Piano</option>
            <option value="ukulele">Ukulele</option>
            <option value="bass">Bass</option>
          </select>
          <select
            aria-label="Active chord selector"
            value={manualChord}
            onChange={(e) => {
              setManualChord(e.target.value);
              setSelectedScaleId("");
            }}
            className="rounded border border-border bg-background px-2 py-1 font-mono text-xs"
          >
            {SHARP_NOTES.flatMap((n) => [n, `${n}m`, `${n}7`, `${n}maj7`, `${n}m7`]).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-5 gap-1 rounded-lg bg-surface-2 p-1 text-[11px]">
        {(
          [
            { id: "scales", label: "Scales", Icon: Compass },
            { id: "ragas", label: "Ragas", Icon: Music2 },
            { id: "licks", label: "Licks", Icon: BookOpen },
            { id: "backing", label: "Backing", Icon: Radio },
            { id: "solo", label: "Solo", Icon: Activity },
          ] as const
        ).map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex items-center justify-center gap-1 rounded-md py-1.5 font-medium transition ${
              tab === id ? "bg-background text-foreground shadow" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icon className="size-3.5 shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>

      {/* Synced Fretboard / Piano Visualizer (shown on Scales, Ragas, and Solo tabs) */}
      {(tab === "scales" || tab === "ragas" || tab === "solo") && (
        <div className="space-y-2">
          {instrument === "piano" ? (
            <PianoRollView
              rootPc={tab === "ragas" ? manualKeyPc : rootPc}
              scalePcs={scalePcs}
              chordTones={roles?.chordTones ?? []}
              guideTones={roles?.guideTones ?? []}
              targetTones={tab === "scales" ? targetTones : []}
              showSwaras={showSwaras || tab === "ragas"}
              saPc={manualKeyPc}
              useFlats={useFlats}
            />
          ) : (
            <FretboardView
              rootPc={tab === "ragas" ? manualKeyPc : rootPc}
              scalePcs={scalePcs}
              chordTones={roles?.chordTones ?? []}
              guideTones={roles?.guideTones ?? []}
              targetTones={tab === "scales" ? targetTones : []}
              instrument={instrument}
              capo={capo}
              showSwaras={showSwaras || tab === "ragas"}
              saPc={manualKeyPc}
              useFlats={useFlats}
            />
          )}
        </div>
      )}

      {/* SCALES & GUIDE TONES */}
      {tab === "scales" && (
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap gap-1.5">
            {suggestedScales.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSelectedScaleId(s.id)}
                className={`rounded-full border px-2.5 py-1 font-medium transition ${
                  activeScale.id === s.id
                    ? "border-primary bg-primary/20 text-primary"
                    : "border-border bg-surface-2 text-muted-foreground hover:text-foreground"
                }`}
              >
                {pcToNote(rootPc, useFlats)} {s.name}
              </button>
            ))}
          </div>
          <div className="rounded-lg bg-surface-2/60 p-3 space-y-1.5">
            <p className="font-semibold">
              {pcToNote(rootPc, useFlats)} {activeScale.name}
            </p>
            <p className="text-muted-foreground">{activeScale.description}</p>
            <p className="font-mono text-[11px]">
              Notes: {getScaleNotes(rootPc, activeScale.intervals, useFlats).join(" – ")}
            </p>
            <p className="font-mono text-[11px] text-primary">
              Arpeggio: {arpeggio.map((n) => `${n.note} (${n.degree})`).join(" · ")}
            </p>
          </div>
          {moves.length > 0 && (
            <div className="rounded-lg border border-teal-500/30 bg-teal-500/10 p-3">
              <p className="text-[11px] font-semibold text-teal-300">
                Guide-Tone Voice Leading ({manualChord} → {nextChord})
              </p>
              <div className="mt-1 flex flex-wrap gap-2 font-mono text-[11px]">
                {moves.map((m, i) => (
                  <span key={i} className="rounded bg-background/60 px-2 py-0.5">
                    {m.description}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* HINDUSTANI & CARNATIC RAGAS */}
      {tab === "ragas" && (
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg bg-surface-2 p-0.5">
              <button
                type="button"
                onClick={() => {
                  setRagaTradition("hindustani");
                  setSelectedRagaId("yaman");
                }}
                className={`rounded px-3 py-1 font-medium ${
                  ragaTradition === "hindustani" ? "bg-background text-foreground shadow" : "text-muted-foreground"
                }`}
              >
                Hindustani
              </button>
              <button
                type="button"
                onClick={() => {
                  setRagaTradition("carnatic");
                  setSelectedRagaId("kalyani");
                }}
                className={`rounded px-3 py-1 font-medium ${
                  ragaTradition === "carnatic" ? "bg-background text-foreground shadow" : "text-muted-foreground"
                }`}
              >
                Carnatic
              </button>
            </div>
            <div className="flex items-center gap-2">
              <Label className="text-[11px] text-muted-foreground">Sa (Tonic)</Label>
              <select
                value={manualKeyPc}
                onChange={(e) => setManualKeyPc(Number(e.target.value))}
                className="rounded border border-border bg-background px-2 py-1 font-mono text-xs"
              >
                {SHARP_NOTES.map((n, pc) => (
                  <option key={n} value={pc}>
                    {n}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1 text-[11px]">
                <Switch checked={showSwaras} onCheckedChange={setShowSwaras} /> Swaras
              </label>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {allRagasForTab.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelectedRagaId(r.id)}
                className={`rounded-full border px-2.5 py-1 transition ${
                  activeRaga.id === r.id
                    ? "border-primary bg-primary/20 text-primary font-medium"
                    : "border-border bg-surface-2 text-muted-foreground hover:text-foreground"
                }`}
              >
                {r.name}
              </button>
            ))}
          </div>

          <div className="rounded-lg bg-surface-2/60 p-3 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold">{activeRaga.name}</p>
              <span className="rounded bg-primary/15 px-2 py-0.5 font-mono text-[10px] text-primary">
                {activeRaga.tradition === "hindustani"
                  ? `Thaat: ${activeRaga.thaat}`
                  : `Melakarta #${activeRaga.melakartaNumber} (${activeRaga.melakartaName})`}
              </span>
            </div>
            <p className="text-muted-foreground">{activeRaga.mood}</p>
            <p className="font-mono text-[11px]">
              Swaras (Sa = {pcToNote(manualKeyPc, useFlats)}): {activeRaga.swaraLabels.join(" · ")}
            </p>
            {activeRaga.tradition === "hindustani" && (
              <>
                <p className="text-[11px]">
                  <span className="font-semibold">Vadi/Samvadi:</span> {activeRaga.vadi} / {activeRaga.samvadi} ·{" "}
                  <span className="font-semibold">Prahar:</span> {activeRaga.prahar}
                </p>
                <p className="font-mono text-[11px] text-amber-300">Pakad: {activeRaga.pakad}</p>
              </>
            )}
            <p className="text-[10px] text-muted-foreground/80">Ref: {activeRaga.source}</p>
          </div>
        </div>
      )}

      {/* LICKS & CALL-AND-RESPONSE */}
      {tab === "licks" && (
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap gap-1.5">
            {(["all", "blues", "rock", "jazz", "neo_soul", "pop", "hindustani", "carnatic"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setLickFilter(st)}
                className={`rounded-full border px-2.5 py-0.5 capitalize ${
                  lickFilter === st
                    ? "border-primary bg-primary/20 text-primary"
                    : "border-border bg-surface-2 text-muted-foreground"
                }`}
              >
                {st.replace("_", " ")}
              </button>
            ))}
          </div>
          <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
            {filteredLicks.map((lick) => {
              const transposed = transposeLickNotes(lick, rootPc, 4, useFlats);
              return (
                <div
                  key={lick.id}
                  className="rounded-lg border border-border/60 bg-surface-2/60 p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold">{lick.title}</p>
                      <p className="text-[10px] capitalize text-muted-foreground">
                        {lick.style.replace("_", " ")} · {lick.difficulty} · Key of {pcToNote(rootPc, useFlats)}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        stopLickRef.current?.();
                        stopLickRef.current = playLickAudio(lick, rootPc, backingBpm);
                      }}
                      className="h-7 gap-1 px-2.5 text-[11px]"
                    >
                      <Play className="size-3" /> Call
                    </Button>
                  </div>
                  <p className="font-mono text-[11px] text-primary">
                    {transposed.map((n) => `${n.noteName}(${n.degree ?? ""})`).join(" → ")}
                  </p>
                  <p className="text-[11px] text-muted-foreground">{lick.tip}</p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* BACKING TRACKS & TANPURA DRONE */}
      {tab === "backing" && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(["pop", "rock", "jazz", "blues", "teental", "adi", "rupak", "jhaptal"] as BackingStyle[]).map(
              (st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setBackingStyle(st)}
                  className={`rounded-lg border px-2 py-2 text-center capitalize transition ${
                    backingStyle === st
                      ? "border-primary bg-primary/20 text-primary font-semibold"
                      : "border-border bg-surface-2 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {st}
                </button>
              ),
            )}
          </div>
          {(backingStyle === "teental" ||
            backingStyle === "adi" ||
            backingStyle === "rupak" ||
            backingStyle === "jhaptal") && (
            <p className="text-[11px] text-muted-foreground">{TALA_PATTERNS[backingStyle].description}</p>
          )}

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-medium">Tempo: {liveBeat.bpm} BPM</span>
              <Slider
                className="w-40"
                min={50}
                max={180}
                step={2}
                value={[backingBpm]}
                onValueChange={([v]) => setBackingBpm(v ?? 100)}
              />
            </div>
            <div className="flex items-center justify-between">
              <span className="font-medium">Swing: {Math.round(swing * 100)}%</span>
              <Slider
                className="w-40"
                min={0}
                max={35}
                step={5}
                value={[Math.round(swing * 100)]}
                onValueChange={([v]) => setSwing((v ?? 0) / 100)}
              />
            </div>
            <div className="flex items-center justify-between">
              <span>Tempo Ramp (+BPM every 4 cycles)</span>
              <select
                value={rampStep}
                onChange={(e) => setRampStep(Number(e.target.value))}
                className="rounded border border-border bg-background px-2 py-1 font-mono"
              >
                <option value={0}>Off</option>
                <option value={2}>+2 BPM</option>
                <option value={5}>+5 BPM</option>
                <option value={10}>+10 BPM</option>
              </select>
            </div>
            <div className="flex items-center justify-between rounded-lg bg-surface-2/60 p-2.5">
              <span>Tanpura / Shruti Drone (Sa = {pcToNote(manualKeyPc, useFlats)})</span>
              <div className="flex items-center gap-2">
                <select
                  value={droneFifth}
                  onChange={(e) => setDroneFifth(e.target.value as "pa" | "ma")}
                  className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[11px]"
                >
                  <option value="pa">Pa</option>
                  <option value="ma">Ma</option>
                </select>
                <Switch checked={droneOn} onCheckedChange={setDroneOn} />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-1 justify-center">
            {Array.from({ length: liveBeat.total }).map((_, idx) => (
              <span
                key={idx}
                className={`flex size-6 items-center justify-center rounded-full font-mono text-[10px] ${
                  backingRunning && liveBeat.beat === idx
                    ? idx === 0
                      ? "bg-amber-400 text-black font-bold"
                      : "bg-primary text-primary-foreground font-bold"
                    : "bg-surface-2 text-muted-foreground"
                }`}
              >
                {idx + 1}
              </span>
            ))}
          </div>

          <Button className="w-full gap-2" onClick={toggleBacking}>
            {backingRunning ? <Pause className="size-4" /> : <Play className="size-4" />}
            {backingRunning ? "Stop Backing Loop" : "Start Backing Loop"}
          </Button>
        </div>
      )}

      {/* SOLO RECORDING & FEEDBACK */}
      {tab === "solo" && (
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-2/60 p-2.5">
            <span>Mic Latency Offset: {latencyMs} ms</span>
            <Slider
              className="w-36"
              min={-150}
              max={150}
              step={5}
              value={[latencyMs]}
              onValueChange={([v]) => {
                const next = v ?? 0;
                setLatencyMs(next);
                setLatencyOffsetMs(next);
              }}
            />
          </div>

          <Button
            variant={recording ? "destructive" : "default"}
            className="w-full gap-2"
            onClick={() => void toggleSoloRecord()}
          >
            {recording ? <Square className="size-4" /> : <Mic className="size-4" />}
            {recording ? "Stop & Analyze Solo" : `Record Solo over ${manualChord}`}
          </Button>

          {savedSoloUrl && (
            <div className="rounded-lg bg-surface-2/60 p-2.5 space-y-1">
              <p className="text-[11px] font-medium">Latest Saved Solo Take</p>
              <audio src={savedSoloUrl} controls className="w-full h-8" />
            </div>
          )}

          {soloReport && (
            <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/10 p-3">
              <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
                <StatBox label="In-Scale" value={`${soloReport.inScalePct}%`} />
                <StatBox label="Chord Tones" value={`${soloReport.chordTonePct}%`} />
                <StatBox label="Intonation" value={`±${soloReport.avgAbsCents}c`} />
                <StatBox label="In-Pocket" value={`${soloReport.pocketPct}%`} />
              </div>
              <ul className="space-y-1 pt-1 text-[11px]">
                {soloReport.coachingTips.map((tip, i) => (
                  <li key={i}>• {tip}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function StatBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded bg-background/60 p-2">
      <p className="text-[10px] text-muted-foreground">{label}</p>
      <p className="font-mono text-sm font-bold">{value}</p>
    </div>
  );
}
