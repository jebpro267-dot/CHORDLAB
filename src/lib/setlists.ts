/**
 * Local gig Setlist storage & manager (supports per-gig key/capo/notes override).
 */

export interface SetlistItem {
  songId: string;
  keyOverride?: string | undefined;
  capoOverride?: number | undefined;
  notes?: string | undefined;
}

export interface Setlist {
  id: string;
  name: string;
  venue?: string | undefined;
  date?: string | undefined;
  items: SetlistItem[];
  updatedAt: number;
}

const KEY = "chordlab.setlists.v1";

function read(): Setlist[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as Setlist[]) : [];
  } catch {
    return [];
  }
}

function write(list: Setlist[]): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function listSetlists(): Setlist[] {
  return read().sort((a, b) => b.updatedAt - a.updatedAt);
}

export function saveSetlist(setlist: Setlist): void {
  const all = read();
  const next = { ...setlist, updatedAt: Date.now() };
  const idx = all.findIndex((s) => s.id === next.id);
  if (idx >= 0) all[idx] = next;
  else all.push(next);
  write(all);
}

export function deleteSetlist(id: string): void {
  write(read().filter((s) => s.id !== id));
}
