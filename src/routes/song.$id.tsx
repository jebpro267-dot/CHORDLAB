import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";

import { useEffect, useMemo, useRef, useState } from "react";

import {

  ArrowLeft,

  FileImage,

  FileText,

  Languages,

  Maximize2,

  Minus,

  Music,

  Pause,

  Pencil,

  Play,

  Plus,

  Share2,

  Trash2,

  Type,

} from "lucide-react";

import { toast } from "sonner";



import { Button } from "@/components/ui/button";

import { Switch } from "@/components/ui/switch";

import { Slider } from "@/components/ui/slider";

import { ChordDiagram } from "@/components/ChordDiagram";

import { ChordSheetView } from "@/components/ChordSheetView";

import { InstrumentPicker } from "@/components/InstrumentPicker";

import { StudioPanel } from "@/components/StudioPanel";
import { ImprovisationStudio } from "@/components/improvisation/ImprovisationStudio";
import { SongEditor } from "@/features/editor/SongEditor";

import { getAudio, deleteAudio } from "@/lib/audio-store";
import { STEMS } from "@/lib/studio";

import { downloadSheetImage, downloadSheetPdf, downloadText } from "@/lib/export";
import { downloadMidi } from "@/lib/midi";
import { downloadFileText, exportSheetToChordPro, exportSongToMusicXml } from "@/lib/musicxml";
import { createShareLink } from "@/lib/sync-client";
import { useAuth } from "@/lib/auth";

import { useInstrument } from "@/lib/prefs";
import { useAppSettings } from "@/lib/app-settings";

import { buildSheet, sheetToText, uniqueChords } from "@/lib/sheet";

import { deleteSong, getSong, saveSong, type Song } from "@/lib/storage";

import { backendUrl } from "@/lib/backend";
import { transposeChord } from "@/lib/chords";





export const Route = createFileRoute("/song/$id")({

  head: () => ({

    meta: [

      { title: "Chord Sheet — ChordLab" },

      {

        name: "description",

        content:

          "Your detected chord sheet with transposition, capo, autoscroll and PDF or image export.",

      },

      { property: "og:title", content: "Chord Sheet — ChordLab" },

      {

        property: "og:description",

        content: "Chords, lyrics and transliteration in one printable sheet.",

      },

      { property: "og:type", content: "article" },

      { name: "twitter:card", content: "summary_large_image" },

    ],

  }),

  component: SongPage,

});



function SongPage() {

  const { id } = Route.useParams();

  const navigate = useNavigate();
  const { settings } = useAppSettings();
  const auth = useAuth();
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  const [song, setSong] = useState<Song | null>(null);

  const [loaded, setLoaded] = useState(false);

  const [instrument, setInstrument] = useInstrument();

  const [fontSize, setFontSize] = useState(13);



  const [showRoman, setShowRoman] = useState(true);

  const [useFlats, setUseFlats] = useState(settings.defaults.default_use_flats);

  const [scrollSpeed, setScrollSpeed] = useState(0);

  const [audioUrl, setAudioUrl] = useState<string | null>(null);

  const [playing, setPlaying] = useState(false);

  const [time, setTime] = useState(0);
  const [editing, setEditing] = useState(false);

  const sheetRef = useRef<HTMLDivElement>(null);

  const audioRef = useRef<HTMLAudioElement>(null);



  useEffect(() => {

    setSong(getSong(id) ?? null);

    setLoaded(true);

    const onUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ id?: string }>).detail;
      if (detail?.id === id) {
        setSong(getSong(id) ?? null);
      }
    };
    window.addEventListener("chordlab:song-updated", onUpdated);
    return () => window.removeEventListener("chordlab:song-updated", onUpdated);

  }, [id]);



  useEffect(() => {
    let active = true;
    let url: string | null = null;
    setAudioUrl(null);
    setPlaying(false);
    setTime(0);

    void getAudio(id).then((blob) => {
      if (!active) return;
      if (blob) {
        url = URL.createObjectURL(blob);
        setAudioUrl(url);
      } else if (song?.audioUrl) {
        setAudioUrl(backendUrl(song.audioUrl));
      }
    });

    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };

  }, [id, song?.audioUrl]);



  useEffect(() => {
    if (!scrollSpeed) return;
    let rafId = 0;
    let lastTs = performance.now();
    let carry = 0;
    const pxPerSecond = scrollSpeed * 22;

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      carry += pxPerSecond * dt;
      if (carry >= 1) {
        const step = Math.floor(carry);
        carry -= step;
        const maxY = Math.max(
          0,
          document.documentElement.scrollHeight - window.innerHeight,
        );
        if (window.scrollY >= maxY - 1) {
          setScrollSpeed(0);
          return;
        }
        window.scrollBy({ top: step, left: 0, behavior: "instant" });
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [scrollSpeed]);



  useEffect(() => {

    const handlePause = () => {

      const a = audioRef.current;

      if (a && !a.paused) {

        a.pause();

        setPlaying(false);

      }

    };

    window.addEventListener("chordlab:pause-main-audio", handlePause);

    return () => window.removeEventListener("chordlab:pause-main-audio", handlePause);

  }, []);



  const sheet = useMemo(

    () =>

      song

        ? buildSheet(
            song.analysis,
            song.lyrics,
            song.romanized,
            song.syncedLyrics ?? [],
            song.instrumentalIntervals ?? [],
          )

        : null,

    [song],

  );



  const activeChord = useMemo(() => {

    if (!song) return null;

    return song.analysis.chords.find((c) => time >= c.start && time < c.end) ?? null;

  }, [song, time]);

  const nextChord = useMemo(() => {
    if (!song || !activeChord) return null;
    const idx = song.analysis.chords.indexOf(activeChord);
    return idx >= 0 && idx + 1 < song.analysis.chords.length
      ? song.analysis.chords[idx + 1]!
      : null;
  }, [song, activeChord]);



  const effectiveTranspose = (song?.transpose ?? 0) - (song?.capo ?? 0);



  const chordList = useMemo(

    () => (sheet ? uniqueChords(sheet, effectiveTranspose, useFlats) : []),

    [sheet, effectiveTranspose, useFlats],

  );



  if (!loaded) return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;

  if (!song || !sheet)

    return (

      <div className="mx-auto max-w-lg p-6 text-center">

        <p className="text-sm text-muted-foreground">That song is no longer in your library.</p>

        <Button asChild className="mt-4">

          <Link to="/">Back to library</Link>

        </Button>

      </div>

    );



  function update(patch: Partial<Song>) {

    if (!song) return;

    const next = { ...song, ...patch };

    setSong(next);

    saveSong(next);

  }



  const textOptions = {

    title: song.title,

    artist: song.artist,

    key: song.analysis.key,

    bpm: song.analysis.bpm,

    capo: song.capo,

    transpose: song.transpose,

    useFlats,

    showRoman,

  };



  const slug = (song.title || "chord-sheet").toLowerCase().replace(/[^a-z0-9]+/g, "-");



  return (

    <div className="mx-auto w-full max-w-5xl px-4 pt-[max(1rem,env(safe-area-inset-top,0px))] ">

      <div className="flex items-center justify-between">

        <Button variant="ghost" size="sm" asChild>

          <Link to="/">

            <ArrowLeft className="size-4" /> Library

          </Link>

        </Button>

        <div className="flex items-center gap-1.5">
          <Button variant="outline" size="sm" asChild className="gap-1.5">
            <Link to="/perform/$id" params={{ id: song.id }} search={{}}>
              <Maximize2 className="size-3.5" /> Stage
            </Link>
          </Button>
          <Button
            variant={editing ? "default" : "secondary"}
            size="sm"
            onClick={() => setEditing((v) => !v)}
            className="gap-1.5"
          >
            <Pencil className="size-3.5" /> {editing ? "Done Editing" : "Edit Sheet"}
          </Button>
          <Button

          variant="ghost"

          size="sm"

          onClick={() => {

            deleteSong(song.id);

            void deleteAudio(song.id);
            for (const s of STEMS) {
              void deleteAudio(`${song.id}::${s}`);
            }
            try {
              localStorage.removeItem(`chordlab.stems.meta.${song.id}`);
              localStorage.removeItem(`chordlab.revisions.v1.${song.id}`);
            } catch {
              /* ignore */
            }

            toast.success("Deleted");

            void navigate({ to: "/" });

          }}

        >

          <Trash2 className="size-4" />

        </Button>
        </div>

      </div>



      {/* Controls */}

      <div className="panel mt-2 space-y-4 p-4">

        <div className="grid grid-cols-2 gap-3">

          <Stepper

            label="Transpose"

            value={song.transpose}

            display={`${song.transpose > 0 ? "+" : ""}${song.transpose}`}

            onChange={(v) => update({ transpose: Math.max(-11, Math.min(11, v)) })}

          />

          <Stepper

            label="Capo"

            value={song.capo}

            display={song.capo ? `Fret ${song.capo}` : "None"}

            onChange={(v) => update({ capo: Math.max(0, Math.min(11, v)) })}

          />

        </div>



        <div className="flex items-center justify-between gap-4">

          <span className="flex items-center gap-2 text-sm">

            <Type className="size-4 text-muted-foreground" /> Text size

          </span>

          <Slider

            className="w-36"

            min={10}

            max={22}

            step={1}

            value={[fontSize]}

            onValueChange={([v]) => setFontSize(v ?? 13)}

          />

        </div>



        <div className="flex items-center justify-between">

          <span className="flex items-center gap-2 text-sm">

            <Languages className="size-4 text-muted-foreground" /> Show transliteration

          </span>

          <Switch checked={showRoman} onCheckedChange={setShowRoman} />

        </div>



        <div className="flex items-center justify-between">

          <span className="text-sm">Use flats (♭)</span>

          <Switch checked={useFlats} onCheckedChange={setUseFlats} />

        </div>



        <div className="flex items-center justify-between gap-4">
          <span className="text-sm">
            Autoscroll{" "}
            <span className="font-mono text-xs text-muted-foreground">
              {scrollSpeed ? `(${scrollSpeed}x)` : "(Off)"}
            </span>
          </span>
          <Slider
            className="w-36"
            min={0}
            max={6}
            step={1}
            value={[scrollSpeed]}
            onValueChange={([v]) => setScrollSpeed(v ?? 0)}
          />
        </div>

      </div>



      {/* Player */}

      {audioUrl && (

        <div className="panel mt-4 p-4">

          <div className="flex items-center gap-3">

            <Button

              size="icon"

              onClick={() => {

                const a = audioRef.current;

                if (!a) return;

                if (a.paused) {

                  window.dispatchEvent(new CustomEvent("chordlab:pause-studio"));

                  void a.play();

                  setPlaying(true);

                } else {

                  a.pause();

                  setPlaying(false);

                }

              }}

            >

              {playing ? <Pause className="size-4" /> : <Play className="size-4" />}

            </Button>

            <div className="flex-1">

              <div className="chord-token text-2xl leading-none">

                {activeChord && activeChord.label !== "N"
                  ? transposeChord(activeChord.label, effectiveTranspose, useFlats)
                  : "—"}

              </div>

              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-2">

                <div

                  className="h-full bg-primary"

                  style={{ width: `${(time / (song.analysis.duration || 1)) * 100}%` }}

                />

              </div>

            </div>

            <span className="font-mono text-xs text-muted-foreground">

              {fmt(time)} / {fmt(song.analysis.duration)}

            </span>

          </div>

          <audio

            ref={audioRef}

            src={audioUrl}

            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}

            onEnded={() => setPlaying(false)}

            className="hidden"

          />

        </div>

      )}



      {editing && (
        <SongEditor
          song={song}
          currentTime={time}
          onSeek={(sec) => {
            setTime(sec);
            if (audioRef.current) audioRef.current.currentTime = sec;
          }}
          onSave={(updated) => {
            setSong(updated);
            saveSong(updated);
          }}
          onClose={() => setEditing(false)}
        />
      )}

      <StudioPanel
        song={song}
        onPositionChange={(pos, studioPlaying) => {
          if (studioPlaying || !playing) {
            setTime(pos);
          }
        }}
      />

      {/* Playback-Synced Improvisation Studio */}
      <div className="mt-4">
        <ImprovisationStudio
          songId={song.id}
          activeChord={
            activeChord && activeChord.label !== "N"
              ? transposeChord(activeChord.label, effectiveTranspose, useFlats)
              : transposeChord(song.analysis.chords.find((c) => c.label !== "N")?.label ?? song.analysis.key, effectiveTranspose, useFlats)
          }
          nextChord={
            nextChord && nextChord.label !== "N"
              ? transposeChord(nextChord.label, effectiveTranspose, useFlats)
              : ""
          }
          songKeyPc={((song.analysis.keyPc + effectiveTranspose) % 12 + 12) % 12}
          songMode={song.analysis.mode}
          bpm={song.analysis.bpm}
          capo={song.capo}
          useFlats={useFlats}
        />
      </div>



      {/* Chord shapes */}

      <div className="panel mt-4 p-4">

        <h2 className="text-sm font-semibold">Chords used</h2>

        <InstrumentPicker className="mt-3" value={instrument} onChange={setInstrument} />

        <div className="mt-3 flex flex-wrap gap-3">

          {chordList.map((c) => (

            <ChordDiagram key={c} chord={c} instrument={instrument} />

          ))}

        </div>

      </div>





      {/* Sheet */}

      <div className="panel mt-4 p-2 overflow-hidden">

        <ChordSheetView

          ref={sheetRef}

          sheet={sheet}

          title={song.title}

          artist={song.artist}

          keyLabel={song.analysis.key}

          bpm={song.analysis.bpm}

          capo={song.capo}

          transpose={song.transpose}

          useFlats={useFlats}

          showRoman={showRoman}

          fontSize={fontSize}

          activeChordTime={activeChord?.start ?? null}

        />

      </div>



      {/* Export & Share */}

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">

        <Button

          variant="secondary"

          onClick={() => void downloadSheetPdf(sheetToText(sheet, textOptions), slug)}

        >

          <FileText className="size-4" /> PDF

        </Button>

        <Button

          variant="secondary"

          onClick={async () => {

            if (!sheetRef.current) return;

            try {

              await downloadSheetImage(sheetRef.current, slug);

            } catch {

              toast.error("Image export failed");

            }

          }}

        >

          <FileImage className="size-4" /> Image

        </Button>

        <Button

          variant="secondary"

          onClick={() => downloadText(sheetToText(sheet, textOptions), slug)}

        >

          <Type className="size-4" /> Text

        </Button>

        <Button
          variant="secondary"
          onClick={() => {
            downloadMidi(song, `${slug}.mid`);
            toast.success("Exported MIDI (.mid)");
          }}
        >
          <Music className="size-4" /> MIDI
        </Button>

        <Button
          variant="secondary"
          onClick={() => {
            downloadFileText(
              exportSongToMusicXml(song, song.transpose, useFlats),
              `${slug}.musicxml`,
              "application/vnd.recordare.musicxml+xml",
            );
            toast.success("Exported MusicXML");
          }}
        >
          <FileText className="size-4" /> MusicXML
        </Button>

        <Button
          variant="secondary"
          onClick={() => {
            downloadFileText(
              exportSheetToChordPro(sheet, textOptions),
              `${slug}.cho`,
              "text/plain;charset=utf-8",
            );
            toast.success("Exported ChordPro (.cho)");
          }}
        >
          <Type className="size-4" /> ChordPro
        </Button>

        <Button
          variant="outline"
          disabled={sharing || auth.isOfflineGuest}
          className="col-span-2 gap-1.5"
          onClick={async () => {
            if (auth.isOfflineGuest) {
              toast.error("Sign in to create a shareable link.");
              return;
            }
            setSharing(true);
            try {
              const res = await createShareLink(song, 30);
              const full = `${window.location.origin}${res.path}`;
              setShareUrl(full);
              try {
                await navigator.clipboard.writeText(full);
                toast.success("Read-only share link copied (expires in 30 days)!");
              } catch {
                toast.success("Share link created below!");
              }
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not create share link.");
            } finally {
              setSharing(false);
            }
          }}
        >
          <Share2 className="size-4" /> {sharing ? "Creating link…" : "Share Read-Only Link"}
        </Button>

      </div>

      {shareUrl && (
        <div className="panel mt-3 flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
          <span className="truncate font-mono text-primary">{shareUrl}</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              void navigator.clipboard?.writeText(shareUrl);
              toast.success("Copied share URL");
            }}
          >
            Copy
          </Button>
        </div>
      )}

    </div>

  );

}



function Stepper({

  label,

  value,

  display,

  onChange,

}: {

  label: string;

  value: number;

  display: string;

  onChange: (v: number) => void;

}) {

  return (

    <div className="rounded-lg bg-surface-2 p-2">

      <p className="text-center text-[11px] uppercase tracking-wide text-muted-foreground">

        {label}

      </p>

      <div className="mt-1 flex items-center justify-between">

        <Button variant="ghost" size="icon" onClick={() => onChange(value - 1)}>

          <Minus className="size-4" />

        </Button>

        <span className="font-mono text-sm">{display}</span>

        <Button variant="ghost" size="icon" onClick={() => onChange(value + 1)}>

          <Plus className="size-4" />

        </Button>

      </div>

    </div>

  );

}



function fmt(s: number) {

  const m = Math.floor(s / 60);

  const r = Math.floor(s % 60);

  return `${m}:${r.toString().padStart(2, "0")}`;

}

