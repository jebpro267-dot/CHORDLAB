import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteSong, getSong, listSongs, saveSong, subscribeSongs, type Song } from "../storage";

function makeSong(overrides: Partial<Song> = {}): Song {
  return {
    id: overrides.id ?? "song-1",
    title: overrides.title ?? "Test Song",
    artist: overrides.artist ?? "Test Artist",
    createdAt: overrides.createdAt ?? 1700000000000,
    lyrics: "",
    romanized: "",
    romanizationStyle: "auto",
    capo: 0,
    transpose: 0,
    notes: "",
    analysis: {
      duration: 60,
      bpm: 120,
      beats: [0, 0.5, 1, 1.5],
      key: "C",
      keyPc: 0,
      mode: "major",
      timeSignature: 4,
      chords: [{ start: 0, end: 2, label: "C", confidence: 0.9 }],
      beatChords: ["C", "C", "C", "C"],
    },
    ...overrides,
  };
}

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("storage v2 & migration", () => {
  it("migrates legacy chordlab.songs.v1 to v2 non-destructively and writes backup snapshot", () => {
    const legacy = [makeSong({ id: "legacy-1", title: "Old Track" })];
    const rawV1 = JSON.stringify(legacy);
    localStorage.setItem("chordlab.songs.v1", rawV1);

    const songs = listSongs();
    expect(songs).toHaveLength(1);
    expect(songs[0]!.id).toBe("legacy-1");
    expect(localStorage.getItem("chordlab.songs.backup.v1")).toBe(rawV1);
    expect(localStorage.getItem("chordlab.songs.v1")).toBe(rawV1);

    const v2 = JSON.parse(localStorage.getItem("chordlab.songs.v2")!) as {
      version: number;
      songs: Song[];
    };
    expect(v2.version).toBe(2);
    expect(v2.songs).toHaveLength(1);
  });

  it("filters malformed entries without throwing", () => {
    localStorage.setItem(
      "chordlab.songs.v2",
      JSON.stringify({
        version: 2,
        songs: [null, { id: "broken", title: "No analysis" }, makeSong({ id: "good" })],
      }),
    );
    const songs = listSongs();
    expect(songs.map((s) => s.id)).toEqual(["good"]);
  });

  it("supports upsert, lookup, delete, and change subscription", () => {
    const listener = vi.fn();
    const unsub = subscribeSongs(listener);

    saveSong(makeSong({ id: "a", title: "First" }));
    expect(getSong("a")?.title).toBe("First");
    saveSong(makeSong({ id: "a", title: "Updated" }));
    expect(getSong("a")?.title).toBe("Updated");
    deleteSong("a");
    expect(getSong("a")).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(3);

    unsub();
  });

  it("turns QuotaExceededError into a helpful user message", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(() => saveSong(makeSong())).toThrow(/storage is full/i);
  });
});
