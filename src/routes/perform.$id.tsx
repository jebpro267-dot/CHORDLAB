import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Minus,
  Pause,
  Play,
  Plus,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { ChordSheetView } from "@/components/ChordSheetView";
import { listSetlists } from "@/lib/setlists";
import { buildSheet } from "@/lib/sheet";
import { getSong, type Song } from "@/lib/storage";

export const Route = createFileRoute("/perform/$id")({
  validateSearch: (search: Record<string, unknown>): { setlist?: string | undefined } =>
    typeof search["setlist"] === "string" ? { setlist: search["setlist"] } : {},
  head: () => ({
    meta: [{ title: "Stage Mode — ChordLab" }],
  }),
  component: StageModePage,
});

function StageModePage() {
  const { id } = Route.useParams();
  const { setlist: setlistId } = Route.useSearch();
  const navigate = useNavigate();

  const [song, setSong] = useState<Song | null>(null);
  const [transpose, setTranspose] = useState(0);
  const [capo, setCapo] = useState(0);
  const [fontSize, setFontSize] = useState(19);
  const [scrollSpeed, setScrollSpeed] = useState(0);
  const [wakeLocked, setWakeLocked] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const setlistObj = useMemo(
    () => (setlistId ? listSetlists().find((s) => s.id === setlistId) ?? null : null),
    [setlistId],
  );
  const setlistIndex = useMemo(
    () => (setlistObj ? setlistObj.items.findIndex((it) => it.songId === id) : -1),
    [setlistObj, id],
  );
  const prevItem = setlistObj && setlistIndex > 0 ? setlistObj.items[setlistIndex - 1] : null;
  const nextItem =
    setlistObj && setlistIndex >= 0 && setlistIndex + 1 < setlistObj.items.length
      ? setlistObj.items[setlistIndex + 1]
      : null;

  useEffect(() => {
    const loaded = getSong(id) ?? null;
    setSong(loaded);
    if (loaded) {
      setTranspose(loaded.transpose ?? 0);
      const override = setlistObj?.items.find((it) => it.songId === id)?.capoOverride;
      setCapo(override ?? loaded.capo ?? 0);
    }
    scrollContainerRef.current?.scrollTo({ top: 0 });
  }, [id, setlistObj]);

  // Keep screen awake during gigs via Screen Wake Lock API (with safe fallback)
  useEffect(() => {
    let sentinel: { release: () => Promise<void> } | null = null;
    let active = true;
    async function lock() {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
      };
      if (!nav.wakeLock) return;
      try {
        const s = await nav.wakeLock.request("screen");
        if (!active) {
          void s.release();
          return;
        }
        sentinel = s;
        setWakeLocked(true);
      } catch {
        setWakeLocked(false);
      }
    }
    void lock();
    return () => {
      active = false;
      if (sentinel) void sentinel.release().catch(() => {});
    };
  }, []);

  // Auto-scroll loop
  useEffect(() => {
    if (!scrollSpeed) return;
    let raf = 0;
    let last = performance.now();
    let carry = 0;
    const stepFrame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      carry += scrollSpeed * 26 * dt;
      if (carry >= 1) {
        const px = Math.floor(carry);
        carry -= px;
        scrollContainerRef.current?.scrollBy({ top: px, behavior: "instant" });
      }
      raf = requestAnimationFrame(stepFrame);
    };
    raf = requestAnimationFrame(stepFrame);
    return () => cancelAnimationFrame(raf);
  }, [scrollSpeed]);

  // Bluetooth page-turner pedal & keyboard navigation
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const sc = scrollContainerRef.current;
      if (!sc) return;
      if (e.key === "ArrowDown" || e.key === "PageDown") {
        e.preventDefault();
        sc.scrollBy({ top: Math.round(window.innerHeight * 0.7), behavior: "smooth" });
      } else if (e.key === "ArrowUp" || e.key === "PageUp") {
        e.preventDefault();
        sc.scrollBy({ top: -Math.round(window.innerHeight * 0.7), behavior: "smooth" });
      } else if (e.key === " ") {
        e.preventDefault();
        setScrollSpeed((s) => (s > 0 ? 0 : 2));
      } else if (e.key === "ArrowRight" && nextItem) {
        void navigate({ to: "/perform/$id", params: { id: nextItem.songId }, search: { setlist: setlistId } });
      } else if (e.key === "ArrowLeft" && prevItem) {
        void navigate({ to: "/perform/$id", params: { id: prevItem.songId }, search: { setlist: setlistId } });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, nextItem, prevItem, setlistId]);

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

  if (!song || !sheet) {
    return (
      <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-black text-white p-6 gap-4">
        <p className="text-sm text-neutral-400">Song not found for Stage Mode.</p>
        <Button asChild>
          <Link to="/setlists">Back to Setlists</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-black text-white">
      {/* Compact high-contrast stage bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/15 bg-neutral-950 px-4 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top,0px))]">
        <div className="flex items-center gap-2 min-w-0">
          {setlistId ? (
            <Button asChild variant="ghost" size="icon" className="text-white hover:bg-white/10" aria-label="Exit stage mode">
              <Link to="/setlists">
                <X className="size-5" />
              </Link>
            </Button>
          ) : (
            <Button asChild variant="ghost" size="icon" className="text-white hover:bg-white/10" aria-label="Exit stage mode">
              <Link to="/song/$id" params={{ id: song.id }}>
                <X className="size-5" />
              </Link>
            </Button>
          )}
          <div className="min-w-0">
            <h1 className="truncate text-sm font-bold">{song.title}</h1>
            <p className="text-[11px] font-mono text-amber-300">
              {song.analysis.key} · {Math.round(song.analysis.bpm)} BPM
              {wakeLocked ? " · Awake" : ""}
              {setlistObj ? ` · ${setlistIndex + 1}/${setlistObj.items.length}` : ""}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden sm:flex items-center gap-1 rounded-lg border border-white/15 px-2 py-1 text-xs font-mono">
            <button type="button" onClick={() => setTranspose((v) => Math.max(-11, v - 1))} aria-label="Transpose down">
              <Minus className="size-3.5" />
            </button>
            <span className="px-1">Key {transpose > 0 ? `+${transpose}` : transpose}</span>
            <button type="button" onClick={() => setTranspose((v) => Math.min(11, v + 1))} aria-label="Transpose up">
              <Plus className="size-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-white/15 px-2 py-1 text-xs font-mono">
            <button type="button" onClick={() => setFontSize((v) => Math.max(12, v - 2))} aria-label="Smaller text">
              A-
            </button>
            <button type="button" onClick={() => setFontSize((v) => Math.min(30, v + 2))} aria-label="Larger text">
              A+
            </button>
          </div>

          <Button
            size="sm"
            variant={scrollSpeed ? "default" : "outline"}
            onClick={() => setScrollSpeed((s) => (s > 0 ? 0 : 2))}
            className="gap-1"
          >
            {scrollSpeed ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
            {scrollSpeed ? `${scrollSpeed}x` : "Scroll"}
          </Button>
        </div>
      </div>

      {/* Scrollable Stage Sheet */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto px-4 py-6 sm:px-8"
      >
        <div className="mx-auto max-w-4xl">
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
            fontSize={fontSize}
          />
        </div>
      </div>

      {/* Bottom stage bar (pedal hint + speed + setlist nav) */}
      <div className="flex items-center justify-between gap-3 border-t border-white/15 bg-neutral-950 px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom,0px))]">
        <div className="flex items-center gap-2">
          {prevItem && (
            <Button asChild size="sm" variant="outline">
              <Link to="/perform/$id" params={{ id: prevItem.songId }} search={{ setlist: setlistId }}>
                <ChevronLeft className="size-4" /> Prev
              </Link>
            </Button>
          )}
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden md:inline text-[11px] font-mono text-neutral-400">
            Space=Scroll · Arrows/PageUp/PageDown=Turn
          </span>
          <Slider
            className="w-28"
            min={0}
            max={6}
            step={1}
            value={[scrollSpeed]}
            onValueChange={([v]) => setScrollSpeed(v ?? 0)}
          />
        </div>

        <div className="flex items-center gap-2">
          {nextItem && (
            <Button asChild size="sm" variant="default">
              <Link to="/perform/$id" params={{ id: nextItem.songId }} search={{ setlist: setlistId }}>
                Next <ChevronRight className="size-4" />
              </Link>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
