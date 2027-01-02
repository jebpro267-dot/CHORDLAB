import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Music2, Piano, Play, Save, Shuffle, Sparkles, Square, Volume2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { pcToNote, SHARP_NOTES } from "@/lib/chords";
import { connectWebMidiInput } from "@/lib/midi";
import {
  generateProgression,
  suggestReharmonizations,
  voiceLeadingCost,
  type ProgressionGenre,
} from "@/lib/reharmonize";
import { newId, saveSong, type Song } from "@/lib/storage";
import { buildArpeggio } from "@/lib/theory/scales";

export const Route = createFileRoute("/compose")({
  head: () => ({
    meta: [
      { title: "Compose & Reharmonize — ChordLab" },
      {
        name: "description",
        content:
          "Voice-leading reharmonizer, tritone substitutions, secondary dominants, Web MIDI input, and 8-genre progression generator.",
      },
    ],
  }),
  component: ComposePage,
});

const GENRES: { id: ProgressionGenre; label: string }[] = [
  { id: "pop", label: "Pop" },
  { id: "rock", label: "Rock" },
  { id: "jazz", label: "Jazz" },
  { id: "gospel", label: "Gospel" },
  { id: "bollywood", label: "Bollywood" },
  { id: "kollywood", label: "Kollywood" },
  { id: "neosoul", label: "Neo-Soul" },
  { id: "blues", label: "Blues" },
];

const TECHNIQUE_LABELS: Record<string, string> = {
  tritone_sub: "Tritone Sub",
  relative_sub: "Relative Sub",
  secondary_dom: "Secondary Dom",
  borrowed: "Borrowed Modal",
  seventh_color: "Color Extension",
  passing_dim: "Passing Dim7",
};

function midiToHz(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

function ComposePage() {
  const navigate = useNavigate();
  const audioRef = useRef<AudioContext | null>(null);
  const stopLoopRef = useRef<(() => void) | null>(null);

  // Reharmonizer state
  const [chord, setChord] = useState("G7");
  const [nextChord, setNextChord] = useState("Cmaj7");
  const [useFlats, setUseFlats] = useState(false);

  // Generator state
  const [genre, setGenre] = useState<ProgressionGenre>("kollywood");
  const [keyPc, setKeyPc] = useState(0);
  const [variant, setVariant] = useState(0);
  const [bpm, setBpm] = useState(96);
  const [playingLoop, setPlayingLoop] = useState(false);
  const [saveTitle, setSaveTitle] = useState("");

  // Web MIDI live input status
  const [midiState, setMidiState] = useState<{ active: boolean; info: string; lastNote: string }>({
    active: false,
    info: "Not connected",
    lastNote: "—",
  });
  const midiDisconnectRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      stopLoopRef.current?.();
      midiDisconnectRef.current?.();
      if (audioRef.current) {
        void audioRef.current.close().catch(() => {});
        audioRef.current = null;
      }
    };
  }, []);

  function getCtx(): AudioContext | null {
    if (typeof window === "undefined") return null;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!audioRef.current) audioRef.current = new Ctor();
    if (audioRef.current.state === "suspended") void audioRef.current.resume();
    return audioRef.current;
  }

  function playChordVoicing(symbol: string, durSec = 1.2) {
    const ctx = getCtx();
    if (!ctx) return;
    const arp = buildArpeggio(symbol);
    if (!arp.length) return;
    const now = ctx.currentTime + 0.02;
    arp.forEach((n, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 ? "triangle" : "sine";
      const midi = (idx === 0 ? 48 : 60) + n.pc;
      osc.frequency.value = midiToHz(midi);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(idx === 0 ? 0.16 : 0.1, now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + durSec + 0.05);
    });
  }

  const suggestions = useMemo(
    () => suggestReharmonizations(chord.trim(), nextChord.trim() || undefined, useFlats),
    [chord, nextChord, useFlats],
  );
  const baseCost = useMemo(
    () => (chord.trim() && nextChord.trim() ? voiceLeadingCost(chord.trim(), nextChord.trim()) : 0),
    [chord, nextChord],
  );

  const generated = useMemo(
    () => generateProgression(genre, keyPc, useFlats, variant),
    [genre, keyPc, useFlats, variant],
  );

  function togglePlayProgression() {
    if (playingLoop) {
      stopLoopRef.current?.();
      setPlayingLoop(false);
      return;
    }
    const ctx = getCtx();
    if (!ctx) {
      toast.error("Web Audio is unavailable on this browser.");
      return;
    }
    setPlayingLoop(true);
    let idx = 0;
    let timer = 0;
    const tick = () => {
      const cur = generated.chords[idx % generated.chords.length]!;
      const ms = (60 / Math.max(40, Math.min(220, bpm))) * cur.beats * 1000;
      playChordVoicing(cur.label, Math.max(0.5, ms / 1000 - 0.06));
      idx++;
      timer = window.setTimeout(tick, ms);
    };
    tick();
    stopLoopRef.current = () => {
      window.clearTimeout(timer);
      stopLoopRef.current = null;
    };
  }

  function handleSaveToLibrary() {
    const safeBpm = Math.max(40, Math.min(240, bpm || 96));
    const secPerBeat = 60 / safeBpm;
    let t = 0;
    const chords = generated.chords.map((c) => {
      const start = t;
      const end = t + c.beats * secPerBeat;
      t = end;
      return { label: c.label, start, end, confidence: 1 };
    });
    const beats: number[] = [];
    const beatChords: string[] = [];
    generated.chords.forEach((c) => {
      for (let b = 0; b < c.beats; b++) {
        beats.push(beats.length * secPerBeat);
        beatChords.push(c.label);
      }
    });
    const id = newId();
    const keyName = pcToNote(keyPc, useFlats);
    const title = saveTitle.trim() || `${GENRES.find((g) => g.id === genre)?.label} Idea in ${keyName}`;
    const song: Song = {
      id,
      title,
      artist: "Composed in ChordLab",
      createdAt: Date.now(),
      lyrics: "",
      romanized: "",
      romanizationStyle: "auto",
      capo: 0,
      transpose: 0,
      notes: `${generated.label} generated in ${keyName} at ${safeBpm} BPM.`,
      engine: "local",
      analysis: {
        duration: t,
        bpm: safeBpm,
        beats,
        beatChords,
        timeSignature: 4,
        key: keyName,
        keyPc,
        mode: genre === "bollywood" || generated.chords[0]?.label.endsWith("m") ? "minor" : "major",
        chords,
        sections: [{ label: "Verse", start: 0, end: t }],
      },
    };
    saveSong(song);
    toast.success(`Saved "${title}" to your library!`);
    void navigate({ to: "/song/$id", params: { id } });
  }

  async function toggleWebMidi() {
    if (midiState.active) {
      midiDisconnectRef.current?.();
      midiDisconnectRef.current = null;
      setMidiState({ active: false, info: "Disconnected", lastNote: "—" });
      return;
    }
    try {
      const res = await connectWebMidiInput((midi) => {
        const noteName = `${pcToNote(midi % 12, useFlats)}${Math.floor(midi / 12) - 1}`;
        setMidiState((s) => ({ ...s, lastNote: noteName }));
        const ctx = getCtx();
        if (ctx) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "triangle";
          osc.frequency.value = midiToHz(midi);
          gain.gain.setValueAtTime(0.0001, ctx.currentTime);
          gain.gain.linearRampToValueAtTime(0.18, ctx.currentTime + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.45);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.5);
        }
      });
      if (!res.supported) {
        setMidiState({ active: false, info: "Web MIDI not supported in this browser", lastNote: "—" });
        toast.error("Web MIDI is not available here (try desktop Chrome/Edge).");
        return;
      }
      midiDisconnectRef.current = res.disconnect;
      setMidiState({
        active: true,
        info: res.inputs.length ? res.inputs.join(", ") : "Listening (plug in MIDI keyboard)",
        lastNote: "—",
      });
      toast.success(res.inputs.length ? `Connected: ${res.inputs[0]}` : "MIDI listener ready");
    } catch {
      toast.error("Could not access MIDI devices.");
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pt-6 pb-12 space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
            Composition Lab
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight">
            Reharmonize &amp; Build Progressions
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Compare substitutions by voice-leading smoothness, generate Western/Bollywood/Kollywood loops, and save straight to your library.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted-foreground">Flats (♭)</span>
            <Switch checked={useFlats} onCheckedChange={setUseFlats} />
          </div>
          <Button variant={midiState.active ? "default" : "outline"} size="sm" onClick={() => void toggleWebMidi()} className="gap-1.5">
            <Piano className="size-4" />
            {midiState.active ? `MIDI: ${midiState.lastNote}` : "Web MIDI Input"}
          </Button>
        </div>
      </header>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Reharmonization Studio */}
        <section className="panel p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" />
            <h2 className="text-lg font-semibold">Reharmonization &amp; Voice Leading</h2>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs text-muted-foreground">Current Chord</Label>
              <Input
                value={chord}
                onChange={(e) => setChord(e.target.value)}
                placeholder="e.g. G7"
                className="mt-1 font-mono"
              />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">Next Chord (Target)</Label>
              <Input
                value={nextChord}
                onChange={(e) => setNextChord(e.target.value)}
                placeholder="e.g. Cmaj7"
                className="mt-1 font-mono"
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl bg-surface-2 px-3.5 py-2.5 text-xs">
            <span>
              Original <span className="chord-token">{chord || "—"}</span> →{" "}
              <span className="chord-token">{nextChord || "—"}</span>
            </span>
            <div className="flex items-center gap-3">
              <span className="font-mono text-muted-foreground">VL cost: {baseCost} st</span>
              <Button size="sm" variant="ghost" onClick={() => playChordVoicing(chord)}>
                <Volume2 className="size-4" />
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            {suggestions.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">
                Enter a valid chord symbol (like G7, Dm7, C, F#m) to inspect substitutions.
              </p>
            ) : (
              suggestions.map((s) => (
                <div
                  key={`${s.technique}-${s.label}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-background/50 p-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="chord-token text-base">{s.label}</span>
                      <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                        {TECHNIQUE_LABELS[s.technique] ?? s.technique}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        cost {s.voiceLeadingCost} st
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{s.reason}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      playChordVoicing(s.label, 0.9);
                      setTimeout(() => {
                        if (nextChord.trim()) playChordVoicing(nextChord.trim(), 0.9);
                      }, 850);
                    }}
                    className="shrink-0 gap-1"
                  >
                    <Play className="size-3.5" /> Hear
                  </Button>
                </div>
              ))
            )}
          </div>
          {midiState.active && (
            <p className="text-[11px] font-mono text-muted-foreground">
              MIDI status: {midiState.info} · Last note: {midiState.lastNote}
            </p>
          )}
        </section>

        {/* Progression Generator */}
        <section className="panel p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Music2 className="size-4 text-primary" />
            <h2 className="text-lg font-semibold">Progression Generator</h2>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label className="text-xs text-muted-foreground">Style / Genre</Label>
              <Select
                value={genre}
                onValueChange={(v) => {
                  setGenre(v as ProgressionGenre);
                  setVariant(0);
                }}
              >
                <SelectTrigger className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {GENRES.map((g) => (
                    <SelectItem key={g.id} value={g.id}>
                      {g.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">Key</Label>
              <Select value={String(keyPc)} onValueChange={(v) => setKeyPc(Number(v))}>
                <SelectTrigger className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SHARP_NOTES.map((_, i) => (
                    <SelectItem key={i} value={String(i)}>
                      {pcToNote(i, useFlats)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">Tempo (BPM)</Label>
              <Input
                type="number"
                min={40}
                max={220}
                value={bpm}
                onChange={(e) => setBpm(Number(e.target.value) || 96)}
                className="mt-1 font-mono"
              />
            </div>
          </div>

          <div className="rounded-xl bg-surface-2 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-primary">{generated.label}</p>
              <Button size="sm" variant="ghost" onClick={() => setVariant((v) => v + 1)} className="gap-1.5 text-xs">
                <Shuffle className="size-3.5" /> Variation
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {generated.chords.map((c, idx) => (
                <button
                  key={`${c.label}-${idx}`}
                  type="button"
                  onClick={() => playChordVoicing(c.label)}
                  className="rounded-xl border border-white/10 bg-background/70 p-3 text-center transition hover:border-primary/60"
                >
                  <p className="chord-token text-lg">{c.label}</p>
                  <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                    {c.beats} beats
                  </p>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button onClick={togglePlayProgression} className="gap-2 flex-1">
              {playingLoop ? <Square className="size-4" /> : <Play className="size-4" />}
              {playingLoop ? "Stop Loop" : "Play Loop"}
            </Button>
          </div>

          <div className="border-t border-white/10 pt-4 space-y-2">
            <Label className="text-xs text-muted-foreground">Save progression as a Song</Label>
            <div className="flex gap-2">
              <Input
                value={saveTitle}
                onChange={(e) => setSaveTitle(e.target.value)}
                placeholder={`${GENRES.find((g) => g.id === genre)?.label} Idea in ${pcToNote(keyPc, useFlats)}`}
              />
              <Button variant="secondary" onClick={handleSaveToLibrary} className="gap-1.5 shrink-0">
                <Save className="size-4" /> Save
              </Button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
