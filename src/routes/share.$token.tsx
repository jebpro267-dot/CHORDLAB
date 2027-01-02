import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Copy, FileText, Minus, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ChordSheetView } from "@/components/ChordSheetView";
import { downloadSheetPdf } from "@/lib/export";
import { buildSheet, sheetToText } from "@/lib/sheet";
import { newId, saveSong, type Song } from "@/lib/storage";
import { fetchSharedSong } from "@/lib/sync-client";

export const Route = createFileRoute("/share/$token")({
  head: () => ({
    meta: [{ title: "Shared Chord Sheet — ChordLab" }],
  }),
  component: SharedSongPage,
});

function SharedSongPage() {
  const { token } = Route.useParams();
  const navigate = useNavigate();
  const [song, setSong] = useState<Song | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [transpose, setTranspose] = useState(0);
  const [capo, setCapo] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void fetchSharedSong(token)
      .then((res) => {
        if (!active) return;
        setSong(res.song);
        setTranspose(res.song.transpose ?? 0);
        setCapo(res.song.capo ?? 0);
      })
      .catch((err: Error) => {
        if (active) setError(err.message || "Shared sheet unavailable.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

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

  if (loading) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-20 text-center text-sm text-muted-foreground">
        Loading shared chord sheet…
      </div>
    );
  }

  if (error || !song || !sheet) {
    return (
      <div className="mx-auto max-w-md px-4 py-20 text-center space-y-4">
        <h1 className="text-xl font-bold">Shared sheet unavailable</h1>
        <p className="text-sm text-muted-foreground">{error || "Link may have expired or been revoked."}</p>
        <Button asChild>
          <Link to="/">Go to ChordLab</Link>
        </Button>
      </div>
    );
  }

  const slug = (song.title || "chord-sheet").toLowerCase().replace(/[^a-z0-9]+/g, "-");

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pt-6 pb-12 space-y-4">
      <div className="panel flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <span className="rounded bg-primary/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
            Read-Only Share
          </span>
          <h1 className="mt-1 text-xl font-bold">{song.title}</h1>
          <p className="text-xs text-muted-foreground">{song.artist || "ChordLab Sheet"}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-surface-2 px-2 py-1 text-xs font-mono">
            <button type="button" onClick={() => setTranspose((v) => Math.max(-11, v - 1))}>
              <Minus className="size-3.5" />
            </button>
            <span className="px-1">Key {transpose > 0 ? `+${transpose}` : transpose}</span>
            <button type="button" onClick={() => setTranspose((v) => Math.min(11, v + 1))}>
              <Plus className="size-3.5" />
            </button>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              void downloadSheetPdf(
                sheetToText(sheet, {
                  title: song.title,
                  artist: song.artist,
                  key: song.analysis.key,
                  bpm: song.analysis.bpm,
                  capo,
                  transpose,
                  useFlats: false,
                  showRoman: true,
                }),
                slug,
              )
            }
            className="gap-1.5"
          >
            <FileText className="size-4" /> PDF
          </Button>
          <Button
            size="sm"
            onClick={() => {
              const id = newId();
              saveSong({ ...song, id, createdAt: Date.now() });
              toast.success("Saved a copy to your library!");
              void navigate({ to: "/song/$id", params: { id } });
            }}
            className="gap-1.5"
          >
            <Copy className="size-4" /> Save Copy
          </Button>
        </div>
      </div>

      <div className="panel p-3 overflow-hidden">
        <ChordSheetView
          sheet={sheet}
          title={song.title}
          artist={song.artist}
          keyLabel={song.analysis.key}
          bpm={song.analysis.bpm}
          capo={capo}
          transpose={transpose}
          useFlats={false}
          showRoman
          fontSize={14}
        />
      </div>
    </div>
  );
}
