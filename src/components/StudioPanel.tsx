import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Flag,
  Gauge,
  Headphones,
  Loader2,
  Music2,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  SlidersHorizontal,
  Timer,
  Volume2,
  VolumeX,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/lib/auth";
import { deleteAudio, getAudio, putAudio } from "@/lib/audio-store";
import {
  startCachedSeparation,
  startSeparation,
  type SeparationMode,
  type StemManifest,
} from "@/lib/separate";
import { STEMS, STEM_LABELS, StudioPlayer, type StemName, type TrackName } from "@/lib/studio";
import type { Song } from "@/lib/storage";

export interface Marker {
  time: number;
  label: string;
}

const SUB_STEMS: StemName[] = [
  "piano",
  "guitar",
  "acoustic_guitar",
  "electric_guitar",
  "flute",
  "violin",
  "ukulele",
];

function stemMetaKey(songId: string): string {
  return `chordlab.stems.meta.${songId}`;
}

function readStemMeta(songId: string): StemManifest | null {
  try {
    const raw = localStorage.getItem(stemMetaKey(songId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StemManifest;
    return parsed && Array.isArray(parsed.stems) ? parsed : null;
  } catch {
    return null;
  }
}

function saveStemMeta(songId: string, manifest: StemManifest | undefined): void {
  try {
    if (manifest) {
      localStorage.setItem(stemMetaKey(songId), JSON.stringify(manifest));
    } else {
      localStorage.removeItem(stemMetaKey(songId));
    }
  } catch {
    /* ignore */
  }
}

/**
 * Interactive practice studio panel component.
 * Provides multi-track audio playback, conditional per-instrument stem mixing,
 * real-time tempo stretching, pitch shifting, beat-synchronized metronome,
 * A-B section looping, and on-demand AI stem separation.
 */
export function StudioPanel({
  song,
  onPositionChange,
}: {
  song: Song;
  onPositionChange?: (position: number, playing: boolean) => void;
}) {
  const auth = useAuth();
  const playerRef = useRef<StudioPlayer | null>(null);
  const onPositionChangeRef = useRef(onPositionChange);
  onPositionChangeRef.current = onPositionChange;
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [speed, setSpeed] = useState(100);
  const [pitch, setPitch] = useState(0);
  const [metronome, setMetronome] = useState(false);
  const [countIn, setCountIn] = useState(true);
  const [loop, setLoop] = useState<{ start: number; end: number } | null>(null);
  const [loopA, setLoopA] = useState<number | null>(null);
  const [tracks, setTracks] = useState<TrackName[]>([]);
  const [mix, setMix] = useState<Record<string, { volume: number; muted: boolean }>>({});
  const [stemMeta, setStemMeta] = useState<StemManifest | null>(null);
  const [separating, setSeparating] = useState(false);
  const [sepMode, setSepMode] = useState<SeparationMode>("fast");
  const [sepProgress, setSepProgress] = useState(0);
  const [sepStage, setSepStage] = useState("");

  const duration = song.analysis.duration || 1;

  const markers = useMemo<Marker[]>(() => {
    const out: Marker[] = [];
    for (const line of song.syncedLyrics ?? []) {
      const m = /^\s*\[([^\]]+)\]/.exec(line.text);
      if (m) out.push({ time: line.time, label: m[1]! });
    }
    if (out.length === 0) {
      const beats = song.analysis.beats;
      const bar = song.analysis.timeSignature || 4;
      for (let i = 0; i < beats.length; i += bar * 8) {
        out.push({ time: beats[i]!, label: `Bar ${Math.floor(i / bar) + 1}` });
      }
    }
    return out.slice(0, 24);
  }, [song]);

  const prominenceByName = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of stemMeta?.stems ?? []) {
      map.set(s.name, s.prominence_pct);
    }
    return map;
  }, [stemMeta]);

  useEffect(() => {
    let cancelled = false;
    const player = new StudioPlayer();
    playerRef.current = player;
    player.beats = song.analysis.beats;
    player.beatsPerBar = song.analysis.timeSignature || 4;
    player.metronome = metronome;
    player.countIn = countIn;
    player.onTick = (p) => {
      setPosition(p);
      setPlaying(player.playing);
      onPositionChangeRef.current?.(p, player.playing);
    };

    const handlePauseStudio = () => {
      if (player.playing) {
        player.pause();
        setPlaying(false);
      }
    };
    window.addEventListener("chordlab:pause-studio", handlePauseStudio);

    void (async () => {
      const savedMeta = readStemMeta(song.id);
      const loaded: TrackName[] = [];
      const full = await getAudio(song.id);
      if (full) {
        await player.load("full", full);
        loaded.push("full");
      }

      // Discover stored stems
      const availableStems = new Map<StemName, Blob>();
      for (const stem of STEMS) {
        const blob = await getAudio(`${song.id}::${stem}`);
        if (blob) {
          availableStems.set(stem, blob);
        }
      }

      // Only apply legacy duplicate suppression when an old pre-manifest run saved
      // both bass + bass_guitar or other + sub-stems simultaneously.
      const hasSubStems = SUB_STEMS.some((s) => availableStems.has(s));
      const hasBothBass = availableStems.has("bass") && availableStems.has("bass_guitar");

      const orderedNames: StemName[] = savedMeta?.detected_stems?.length
        ? [
            ...savedMeta.detected_stems.filter((s) => availableStems.has(s)),
            ...[...availableStems.keys()].filter((s) => !savedMeta.detected_stems.includes(s)),
          ]
        : [...availableStems.keys()];

      for (const stem of orderedNames) {
        const blob = availableStems.get(stem);
        if (!blob) continue;
        if (hasSubStems && stem === "other") continue;
        if (hasBothBass && stem === "bass" && hasSubStems) continue;
        if (hasBothBass && stem === "bass_guitar" && !hasSubStems) continue;
        await player.load(stem, blob);
        loaded.push(stem);
      }

      if (cancelled) return;
      if (loaded.length > 1) {
        player.setMuted("full", true);
      }
      setStemMeta(savedMeta);
      setTracks(loaded);
      setMix(
        Object.fromEntries(
          loaded.map((n) => [n, { volume: 1, muted: n === "full" && loaded.length > 1 }]),
        ),
      );
      setReady(loaded.length > 0);
    })();

    return () => {
      cancelled = true;
      window.removeEventListener("chordlab:pause-studio", handlePauseStudio);
      player.destroy();
      playerRef.current = null;
    };
  }, [song.id, song.analysis.beats, song.analysis.timeSignature]);

  function toggle() {
    const p = playerRef.current;
    if (!p) return;
    if (p.playing) {
      p.pause();
      setPlaying(false);
    } else {
      window.dispatchEvent(new CustomEvent("chordlab:pause-main-audio"));
      void p.play();
      setPlaying(true);
    }
  }

  function seek(t: number) {
    playerRef.current?.seek(t);
    setPosition(t);
  }

  async function separate() {
    if (auth.isOfflineGuest) {
      toast.error("Sign in to run server stem separation.");
      return;
    }
    const blob = await getAudio(song.id);
    if (!blob && !song.audioUrl) {
      toast.error("The audio for this song isn't saved on this device");
      return;
    }
    const player = playerRef.current;
    if (player?.playing) {
      player.pause();
      setPlaying(false);
    }
    setSeparating(true);
    setSepProgress(2);
    setSepStage(
      sepMode === "studio"
        ? "Starting Studio HD ensemble (htdemucs_ft + htdemucs_6s)…"
        : "Starting fast native 6-stem separation (htdemucs_6s)…",
    );
    const onProgress = (pct: number, stage: string) => {
      setSepProgress(pct);
      setSepStage(stage);
    };
    try {
      let result;
      if (song.audioUrl) {
        try {
          result = await startCachedSeparation(song.id, sepMode, onProgress);
        } catch {
          if (!blob) throw new Error("Server cache expired — save audio locally to separate.");
          result = await startSeparation(blob, sepMode, onProgress);
        }
      } else if (blob) {
        result = await startSeparation(blob, sepMode, onProgress);
      } else {
        throw new Error("Audio is unavailable for separation.");
      }

      const { stems: separated, manifest } = result;

      // Remove any previously saved stems so re-separating never keeps stale ghost tracks
      await Promise.all(STEMS.map((s) => deleteAudio(`${song.id}::${s}`)));
      player?.clearStems();

      const loaded: TrackName[] = [];
      const fullBlob = await getAudio(song.id);
      if (fullBlob) loaded.push("full");

      for (const { name, blob: stemBlob } of separated) {
        await putAudio(`${song.id}::${name}`, stemBlob);
        await player?.load(name, stemBlob);
        loaded.push(name);
      }

      saveStemMeta(song.id, manifest);
      setStemMeta(manifest ?? null);

      if (separated.length > 0) {
        player?.setMuted("full", true);
      } else {
        player?.setMuted("full", false);
      }
      setTracks(loaded);
      setMix(
        Object.fromEntries(
          loaded.map((n) => [n, { volume: 1, muted: n === "full" && separated.length > 0 }]),
        ),
      );
      if (separated.length > 0) {
        const names = separated.map((s) => STEM_LABELS[s.name]).join(", ");
        const speedNote = manifest?.cached
          ? " (instant cache)"
          : manifest?.elapsed_s
            ? ` in ${manifest.elapsed_s.toFixed(1)}s`
            : "";
        toast.success(`Detected ${separated.length} instrument${separated.length !== 1 ? "s" : ""}${speedNote}: ${names}`);
      } else {
        toast.info("No distinct active instruments detected above the silence floor.");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Separation failed");
    } finally {
      setSeparating(false);
      setSepProgress(0);
      setSepStage("");
    }
  }

  const detectedStemCount = tracks.filter((t) => t !== "full").length;
  const hasStems = detectedStemCount > 0;

  return (
    <div className="panel mt-4 space-y-5 p-4">
      <div className="flex items-center gap-2">
        <SlidersHorizontal className="size-4 text-primary" />
        <h2 className="text-sm font-semibold">Practice studio</h2>
      </div>

      {!ready && (
        <p className="text-xs text-muted-foreground">
          The audio for this song isn't available on this device.
        </p>
      )}

      {ready && (
        <>
          {/* Transport */}
          <div className="flex items-center gap-3">
            <Button size="icon" onClick={toggle}>
              {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
            </Button>
            <Slider
              className="flex-1"
              min={0}
              max={Math.round(duration)}
              step={1}
              value={[Math.min(position, duration)]}
              onValueChange={([v]) => seek(v ?? 0)}
            />
            <span className="font-mono text-xs text-muted-foreground">
              {fmt(position)} / {fmt(duration)}
            </span>
          </div>

          {/* Speed & pitch */}
          <div className="space-y-3">
            <Row
              icon={<Gauge className="size-4 text-muted-foreground" />}
              label="Speed"
              value={`${speed}%`}
            >
              <Slider
                className="w-40"
                min={40}
                max={150}
                step={5}
                value={[speed]}
                onValueChange={([v]) => {
                  const next = v ?? 100;
                  setSpeed(next);
                  playerRef.current?.setTempo(next / 100);
                }}
              />
            </Row>
            <Row
              icon={<Music2 className="size-4 text-muted-foreground" />}
              label="Pitch"
              value={`${pitch > 0 ? "+" : ""}${pitch}`}
            >
              <Slider
                className="w-40"
                min={-6}
                max={6}
                step={1}
                value={[pitch]}
                onValueChange={([v]) => {
                  const next = v ?? 0;
                  setPitch(next);
                  playerRef.current?.setPitch(next);
                }}
              />
            </Row>
          </div>

          {/* Metronome */}
          <div className="space-y-3">
            <Row icon={<Timer className="size-4 text-muted-foreground" />} label="Metronome">
              <Switch
                checked={metronome}
                onCheckedChange={(v) => {
                  setMetronome(v);
                  if (playerRef.current) playerRef.current.metronome = v;
                }}
              />
            </Row>
            <Row icon={<Timer className="size-4 text-muted-foreground" />} label="One bar count-in">
              <Switch
                checked={countIn}
                onCheckedChange={(v) => {
                  setCountIn(v);
                  if (playerRef.current) playerRef.current.countIn = v;
                }}
              />
            </Row>
          </div>

          {/* Loop */}
          <div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-sm">
                <Repeat className="size-4 text-muted-foreground" /> Loop section
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant={loopA !== null ? "default" : "secondary"}
                  onClick={() => {
                    if (loopA === null) {
                      setLoopA(position);
                      toast.success(`Loop start at ${fmt(position)}`);
                    } else if (position > loopA + 1) {
                      const region = { start: loopA, end: position };
                      setLoop(region);
                      setLoopA(null);
                      if (playerRef.current) playerRef.current.loop = region;
                      toast.success(`Looping ${fmt(region.start)} – ${fmt(region.end)}`);
                    } else {
                      toast.error("Play a little further before setting the end");
                    }
                  }}
                >
                  {loopA === null ? "Set A" : "Set B"}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setLoop(null);
                    setLoopA(null);
                    if (playerRef.current) playerRef.current.loop = null;
                  }}
                >
                  Clear
                </Button>
              </div>
            </div>
            {loop && (
              <p className="mt-1 text-xs text-primary">
                Looping {fmt(loop.start)} – {fmt(loop.end)}
              </p>
            )}
          </div>

          {/* Markers */}
          {markers.length > 0 && (
            <div>
              <span className="flex items-center gap-2 text-sm">
                <Flag className="size-4 text-muted-foreground" /> Sections
              </span>
              <div className="mt-2 flex flex-wrap gap-2">
                {markers.map((m, i) => (
                  <button
                    key={`${m.time}-${i}`}
                    type="button"
                    onClick={() => seek(m.time)}
                    className="rounded-full border border-border bg-surface-2 px-3 py-1 text-xs transition-colors hover:border-primary/60"
                  >
                    {m.label} · {fmt(m.time)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Mixer */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-sm">
                <Headphones className="size-4 text-muted-foreground" /> Tracks
              </span>
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-md border border-border bg-surface-2/60 p-0.5 text-[11px]">
                  <button
                    type="button"
                    disabled={separating}
                    onClick={() => setSepMode("fast")}
                    className={`rounded px-2 py-1 font-medium transition-colors ${
                      sepMode === "fast"
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                    title="Fast native 6-stem htdemucs_6s (vocals, drums, bass, guitar, piano, other)"
                  >
                    Fast 6-Stem
                  </button>
                  <button
                    type="button"
                    disabled={separating}
                    onClick={() => setSepMode("studio")}
                    className={`rounded px-2 py-1 font-medium transition-colors ${
                      sepMode === "studio"
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                    title="Dual-model HD ensemble (slower, max quality): htdemucs_ft (vocals/drums/bass) + htdemucs_6s (guitar/piano) + bleed gate"
                  >
                    Studio HD
                  </button>
                </div>
                <Button
                  size="sm"
                  variant={hasStems ? "outline" : "secondary"}
                  disabled={separating}
                  onClick={() => void separate()}
                >
                  {separating ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : hasStems ? (
                    <RefreshCw className="size-3.5" />
                  ) : null}
                  {separating
                    ? `${sepProgress}%`
                    : hasStems
                      ? "Re-separate"
                      : "Separate stems"}
                </Button>
              </div>
            </div>
            {separating && (
              <div className="mt-2.5 space-y-1.5">
                <p className="text-xs text-muted-foreground">{sepStage}</p>
                <Progress value={sepProgress} />
              </div>
            )}
            <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="flex flex-wrap items-center gap-1.5">
                {hasStems
                  ? `${detectedStemCount} instrument${detectedStemCount !== 1 ? "s" : ""} detected`
                  : "Original track only"}
                {hasStems && stemMeta?.engine && (
                  <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide">
                    {stemMeta.engine === "demucs_studio"
                      ? "Studio HD"
                      : stemMeta.engine === "demucs"
                        ? "6-Stem"
                        : "DSP"}
                  </span>
                )}
                {hasStems && stemMeta?.cached && (
                  <span className="rounded bg-primary/15 px-1.5 py-0.5 font-mono text-[10px] text-primary">
                    Cached
                  </span>
                )}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="rounded px-2 py-0.5 hover:bg-surface-2 hover:text-foreground"
                  onClick={() => {
                    const p = playerRef.current;
                    for (const name of tracks) {
                      p?.setMuted(name, false);
                    }
                    setMix((m) =>
                      Object.fromEntries(
                        tracks.map((name) => [name, { volume: m[name]?.volume ?? 1, muted: false }]),
                      ),
                    );
                  }}
                >
                  Unmute all
                </button>
                <button
                  type="button"
                  className="rounded px-2 py-0.5 hover:bg-surface-2 hover:text-foreground"
                  onClick={() => {
                    const p = playerRef.current;
                    for (const name of tracks) {
                      p?.setMuted(name, true);
                    }
                    setMix((m) =>
                      Object.fromEntries(
                        tracks.map((name) => [name, { volume: m[name]?.volume ?? 1, muted: true }]),
                      ),
                    );
                  }}
                >
                  Mute all
                </button>
              </div>
            </div>
            <div className="mt-3 space-y-2.5">
              {tracks.map((name) => {
                const state = mix[name] ?? { volume: 1, muted: false };
                const isSolo =
                  !state.muted &&
                  tracks.filter((t) => t !== name).every((t) => mix[t]?.muted === true);
                const promPct = name === "full" ? undefined : prominenceByName.get(name);

                return (
                  <div
                    key={name}
                    className={`flex items-center gap-3 rounded-lg border border-border/40 bg-surface-1 px-3 py-2 transition-all ${
                      state.muted ? "opacity-50" : "opacity-100"
                    }`}
                  >
                    <button
                      type="button"
                      className={`flex size-7 items-center justify-center rounded-md border text-xs font-semibold transition-colors ${
                        state.muted
                          ? "border-destructive/40 bg-destructive/10 text-destructive"
                          : "border-border text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                      }`}
                      aria-label={`${state.muted ? "Unmute" : "Mute"} ${STEM_LABELS[name]}`}
                      title={state.muted ? "Unmute track" : "Mute track"}
                      onClick={() => {
                        const muted = !state.muted;
                        playerRef.current?.setMuted(name, muted);
                        setMix((m) => ({ ...m, [name]: { ...state, muted } }));
                      }}
                    >
                      {state.muted ? (
                        <VolumeX className="size-3.5" />
                      ) : (
                        <Volume2 className="size-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      className={`flex size-7 items-center justify-center rounded-md border text-xs font-bold transition-colors ${
                        isSolo
                          ? "border-amber-500 bg-amber-500/20 text-amber-400"
                          : "border-border text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                      }`}
                      aria-label={`Solo ${STEM_LABELS[name]}`}
                      title="Solo this instrument"
                      onClick={() => {
                        const p = playerRef.current;
                        if (isSolo) {
                          for (const t of tracks) p?.setMuted(t, false);
                          setMix((m) =>
                            Object.fromEntries(
                              tracks.map((t) => [t, { volume: m[t]?.volume ?? 1, muted: false }]),
                            ),
                          );
                        } else {
                          for (const t of tracks) p?.setMuted(t, t !== name);
                          setMix((m) =>
                            Object.fromEntries(
                              tracks.map((t) => [t, { volume: m[t]?.volume ?? 1, muted: t !== name }]),
                            ),
                          );
                        }
                      }}
                    >
                      S
                    </button>

                    <div className="flex w-28 min-w-0 flex-col">
                      <span className="truncate text-xs font-medium">{STEM_LABELS[name]}</span>
                      {promPct !== undefined && (
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {Math.round(promPct)}% mix
                        </span>
                      )}
                    </div>

                    <Slider
                      className="flex-1"
                      min={0}
                      max={100}
                      step={5}
                      value={[state.muted ? 0 : Math.round(state.volume * 100)]}
                      onValueChange={([v]) => {
                        const volume = (v ?? 100) / 100;
                        playerRef.current?.setVolume(name, volume);
                        if (state.muted && volume > 0) {
                          playerRef.current?.setMuted(name, false);
                          setMix((m) => ({ ...m, [name]: { volume, muted: false } }));
                        } else {
                          setMix((m) => ({ ...m, [name]: { ...state, volume } }));
                        }
                      }}
                    />

                    <span className="w-8 text-right font-mono text-[11px] text-muted-foreground">
                      {state.muted ? "0%" : `${Math.round(state.volume * 100)}%`}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Row({
  icon,
  label,
  value,
  children,
}: {
  icon: ReactNode;
  label: string;
  value?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="flex items-center gap-2 text-sm">
        {icon} {label}
        {value && <span className="font-mono text-xs text-muted-foreground">{value}</span>}
      </span>
      {children}
    </div>
  );
}

function fmt(s: number) {
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${r.toString().padStart(2, "0")}`;
}

export { Label };
