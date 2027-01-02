import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ListMusic,
  Play,
  Plus,
  Trash2,
} from "lucide-react";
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
import {
  deleteSetlist,
  listSetlists,
  saveSetlist,
  type Setlist,
  type SetlistItem,
} from "@/lib/setlists";
import { listSongs, newId, type Song } from "@/lib/storage";

export const Route = createFileRoute("/setlists")({
  head: () => ({
    meta: [
      { title: "Gig Setlists — ChordLab" },
      {
        name: "description",
        content: "Build gig setlists with custom song order, per-gig capo/key overrides, and launch Stage Mode.",
      },
    ],
  }),
  component: SetlistsPage,
});

function formatTotalDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m ${s.toString().padStart(2, "0")}s`;
}

function SetlistsPage() {
  const [setlists, setSetlists] = useState<Setlist[]>([]);
  const [songs, setSongs] = useState<Song[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newVenue, setNewVenue] = useState("");
  const [songToAdd, setSongToAdd] = useState("");

  useEffect(() => {
    const sl = listSetlists();
    setSetlists(sl);
    setSongs(listSongs());
    if (sl.length) setSelectedId((cur) => cur ?? sl[0]!.id);
  }, []);

  const songMap = useMemo(() => new Map(songs.map((s) => [s.id, s])), [songs]);
  const active = useMemo(
    () => setlists.find((s) => s.id === selectedId) ?? null,
    [setlists, selectedId],
  );

  function refresh(selectId?: string | null) {
    const all = listSetlists();
    setSetlists(all);
    if (selectId !== undefined) setSelectedId(selectId);
  }

  function handleCreate() {
    const name = newName.trim();
    if (!name) {
      toast.error("Enter a setlist name.");
      return;
    }
    const sl: Setlist = {
      id: newId(),
      name,
      venue: newVenue.trim() || undefined,
      date: new Date().toISOString().slice(0, 10),
      items: [],
      updatedAt: Date.now(),
    };
    saveSetlist(sl);
    setNewName("");
    setNewVenue("");
    refresh(sl.id);
    toast.success(`Created "${sl.name}"`);
  }

  function updateActive(patch: Partial<Setlist>) {
    if (!active) return;
    const next = { ...active, ...patch, updatedAt: Date.now() };
    saveSetlist(next);
    refresh(next.id);
  }

  function addSong() {
    if (!active || !songToAdd) return;
    updateActive({ items: [...active.items, { songId: songToAdd }] });
    setSongToAdd("");
    toast.success("Added to setlist");
  }

  function moveItem(index: number, delta: -1 | 1) {
    if (!active) return;
    const target = index + delta;
    if (target < 0 || target >= active.items.length) return;
    const next = [...active.items];
    const tmp = next[index]!;
    next[index] = next[target]!;
    next[target] = tmp;
    updateActive({ items: next });
  }

  function updateItem(index: number, patch: Partial<SetlistItem>) {
    if (!active) return;
    const next = active.items.map((it, i) => (i === index ? { ...it, ...patch } : it));
    updateActive({ items: next });
  }

  function removeItem(index: number) {
    if (!active) return;
    updateActive({ items: active.items.filter((_, i) => i !== index) });
  }

  const totalSec = useMemo(() => {
    if (!active) return 0;
    return active.items.reduce((sum, it) => sum + (songMap.get(it.songId)?.analysis.duration ?? 0), 0);
  }, [active, songMap]);

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pt-6 pb-12 space-y-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Live Gigging</p>
        <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight">Setlists</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Organize songs in gig order with per-show capo/notes overrides and launch distraction-free Stage Mode.
        </p>
      </header>

      <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
        {/* Sidebar list & creator */}
        <aside className="space-y-4">
          <div className="panel p-4 space-y-3">
            <Label className="text-xs text-muted-foreground">New Setlist</Label>
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Friday Acoustic Set"
            />
            <Input
              value={newVenue}
              onChange={(e) => setNewVenue(e.target.value)}
              placeholder="Venue / Church / Stage (optional)"
            />
            <Button onClick={handleCreate} className="w-full gap-1.5">
              <Plus className="size-4" /> Create Setlist
            </Button>
          </div>

          <div className="space-y-2">
            {setlists.length === 0 ? (
              <div className="panel p-5 text-center text-xs text-muted-foreground">
                No setlists yet. Create one above to plan your next show.
              </div>
            ) : (
              setlists.map((sl) => (
                <button
                  key={sl.id}
                  type="button"
                  onClick={() => setSelectedId(sl.id)}
                  className={`panel flex w-full items-center justify-between p-3.5 text-left transition ${
                    sl.id === selectedId ? "border-primary bg-primary/10" : "hover:border-primary/40"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{sl.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {sl.items.length} song(s){sl.venue ? ` · ${sl.venue}` : ""}
                    </p>
                  </div>
                  <ListMusic className="size-4 shrink-0 text-primary" />
                </button>
              ))
            )}
          </div>
        </aside>

        {/* Active editor */}
        <section className="panel p-5 space-y-4">
          {!active ? (
            <div className="py-12 text-center text-sm text-muted-foreground">
              Select or create a setlist to manage its songs.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-4">
                <div>
                  <h2 className="text-xl font-bold">{active.name}</h2>
                  <p className="text-xs text-muted-foreground">
                    {active.venue || "No venue"} · {active.items.length} song(s) · Est.{" "}
                    {formatTotalDuration(totalSec)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {active.items[0] && (
                    <Button asChild size="sm" className="gap-1.5">
                      <Link
                        to="/perform/$id"
                        params={{ id: active.items[0].songId }}
                        search={{ setlist: active.id }}
                      >
                        <Play className="size-3.5" /> Launch Stage
                      </Link>
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    className="border-red-500/30 text-red-400 hover:bg-red-500/10"
                    onClick={() => {
                      deleteSetlist(active.id);
                      refresh(null);
                      toast.success("Setlist deleted");
                    }}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <Select value={songToAdd} onValueChange={setSongToAdd}>
                  <SelectTrigger className="flex-1">
                    <SelectValue placeholder={songs.length ? "Add a song from library…" : "No songs saved yet"} />
                  </SelectTrigger>
                  <SelectContent>
                    {songs.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.title} ({s.analysis.key})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button onClick={addSong} disabled={!songToAdd} className="gap-1.5 shrink-0">
                  <Plus className="size-4" /> Add Song
                </Button>
              </div>

              {active.items.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  Add songs above to start building this gig order.
                </p>
              ) : (
                <ol className="space-y-3">
                  {active.items.map((it, idx) => {
                    const s = songMap.get(it.songId);
                    return (
                      <li key={`${it.songId}-${idx}`} className="rounded-xl border border-white/10 bg-background/50 p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex items-center gap-2.5">
                            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/20 font-mono text-xs font-bold text-primary">
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold">
                                {s?.title ?? "Missing song"}
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                {s ? `${s.analysis.key} · ${Math.round(s.analysis.bpm)} BPM` : it.songId}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {s && (
                              <Button asChild size="icon" variant="ghost" title="Open in Stage Mode">
                                <Link
                                  to="/perform/$id"
                                  params={{ id: s.id }}
                                  search={{ setlist: active.id }}
                                >
                                  <Play className="size-3.5 text-primary" />
                                </Link>
                              </Button>
                            )}
                            <Button size="icon" variant="ghost" onClick={() => moveItem(idx, -1)} disabled={idx === 0} aria-label="Move up">
                              <ArrowUp className="size-3.5" />
                            </Button>
                            <Button size="icon" variant="ghost" onClick={() => moveItem(idx, 1)} disabled={idx === active.items.length - 1} aria-label="Move down">
                              <ArrowDown className="size-3.5" />
                            </Button>
                            <Button size="icon" variant="ghost" onClick={() => removeItem(idx)} aria-label="Remove song">
                              <Trash2 className="size-3.5 text-red-400" />
                            </Button>
                          </div>
                        </div>

                        <div className="grid gap-2 sm:grid-cols-2">
                          <Input
                            type="number"
                            min={0}
                            max={11}
                            placeholder={`Capo override (${s?.capo ?? 0})`}
                            value={it.capoOverride ?? ""}
                            onChange={(e) =>
                              updateItem(idx, {
                                capoOverride: e.target.value === "" ? undefined : Math.max(0, Math.min(11, Number(e.target.value))),
                              })
                            }
                            className="h-8 text-xs"
                          />
                          <Input
                            placeholder="Stage cue / intro notes…"
                            value={it.notes ?? ""}
                            onChange={(e) => updateItem(idx, { notes: e.target.value })}
                            className="h-8 text-xs"
                          />
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
