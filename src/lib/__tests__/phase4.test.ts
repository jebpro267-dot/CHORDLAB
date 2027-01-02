import { beforeEach, describe, expect, it } from "vitest";

import { createBackupZipBytes, restoreBackupZipBytes } from "../backup-zip";
import { exportSongToMidiBytes } from "../midi";
import { exportSheetToChordPro, exportSongToMusicXml } from "../musicxml";
import {
  generateProgression,
  suggestReharmonizations,
  voiceLeadingCost,
  type ProgressionGenre,
} from "../reharmonize";
import { deleteSetlist, listSetlists, saveSetlist } from "../setlists";
import { buildSheet } from "../sheet";
import {
  DEFAULT_SM2_CARDS,
  loadPracticeLog,
  loadSm2Cards,
  recordPracticeSession,
  reviewSm2Card,
  saveSm2Cards,
} from "../sm2";
import { listSongs, saveSong, type Song } from "../storage";

function sampleSong(overrides: Partial<Song> = {}): Song {
  return {
    id: "p4-song-1",
    title: "Enna Solla & More <Live>",
    artist: "A.R. Rahman",
    createdAt: 1700000000000,
    lyrics: "Enna solla pogirai\nChinna poove",
    romanized: "Enna solla pogirai\nChinna poove",
    romanizationStyle: "tanglish",
    capo: 2,
    transpose: 0,
    notes: "",
    analysis: {
      duration: 8,
      bpm: 120,
      beats: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5],
      beatChords: ["C", "C", "Am", "Am", "F", "F", "G7", "G7"],
      timeSignature: 4,
      key: "C",
      keyPc: 0,
      mode: "major",
      chords: [
        { label: "C", start: 0, end: 2, confidence: 1 },
        { label: "Am", start: 2, end: 4, confidence: 1 },
        { label: "F", start: 4, end: 6, confidence: 1 },
        { label: "G7", start: 6, end: 8, confidence: 1 },
      ],
      sections: [{ label: "Verse", start: 0, end: 8 }],
    },
    ...overrides,
  };
}

describe("Phase 4 core features", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("schedules SM-2 cards properly and enforces easeFactor >= 1.3", () => {
    const base = { ...DEFAULT_SM2_CARDS[0]!, repetitions: 0, intervalDays: 1, easeFactor: 2.5, dueAt: 0 };
    const r1 = reviewSm2Card(base, 4, 1_000_000);
    expect(r1.repetitions).toBe(1);
    expect(r1.intervalDays).toBe(1);

    const r2 = reviewSm2Card(r1, 4, 2_000_000);
    expect(r2.repetitions).toBe(2);
    expect(r2.intervalDays).toBe(6);

    const r3 = reviewSm2Card(r2, 5, 3_000_000);
    expect(r3.repetitions).toBe(3);
    expect(r3.intervalDays).toBeGreaterThan(6);

    // Repeated blackouts reset reps/interval and clamp easeFactor at 1.3
    let lapsed = r3;
    for (let i = 0; i < 8; i++) lapsed = reviewSm2Card(lapsed, 0, 4_000_000 + i);
    expect(lapsed.repetitions).toBe(0);
    expect(lapsed.intervalDays).toBe(1);
    expect(lapsed.easeFactor).toBeGreaterThanOrEqual(1.3);
  });

  it("ranks reharmonizations by voice-leading cost and includes tritone sub for G7", () => {
    const subs = suggestReharmonizations("G7", "Cmaj7");
    expect(subs.length).toBeGreaterThanOrEqual(3);
    expect(subs.some((s) => s.label === "Db7" && s.technique === "tritone_sub")).toBe(true);
    for (let i = 1; i < subs.length; i++) {
      expect(subs[i]!.voiceLeadingCost).toBeGreaterThanOrEqual(subs[i - 1]!.voiceLeadingCost);
    }
    expect(voiceLeadingCost("C", "C")).toBe(0);
    expect(voiceLeadingCost("G7", "C")).toBeLessThanOrEqual(voiceLeadingCost("F#m", "C"));
  });

  it("generates chord progressions for all 8 genres including Bollywood & Kollywood", () => {
    const genres: ProgressionGenre[] = [
      "pop",
      "rock",
      "jazz",
      "gospel",
      "bollywood",
      "kollywood",
      "neosoul",
      "blues",
    ];
    const expectedFirstPrefix: Record<ProgressionGenre, string> = {
      pop: "D",
      rock: "D",
      jazz: "Em7", // ii–V–I–vi in D
      gospel: "D",
      bollywood: "Dm",
      kollywood: "D",
      neosoul: "Gmaj7", // IVmaj7–iii7–ii7–Imaj7 in D
      blues: "D7",
    };
    for (const g of genres) {
      const p = generateProgression(g, 2, false, 0); // Key of D
      expect(p.chords.length).toBeGreaterThanOrEqual(4);
      expect(p.chords[0]!.label.startsWith(expectedFirstPrefix[g])).toBe(true);
    }
  });

  it("exports valid SMF Format 0 MIDI binary bytes with MThd, MTrk, tempo, and EOT", () => {
    const bytes = exportSongToMidiBytes(sampleSong());
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("MThd");
    expect(bytes[9]).toBe(0); // Format 0
    expect(bytes[11]).toBe(1); // 1 track
    expect(String.fromCharCode(...bytes.slice(14, 18))).toBe("MTrk");
    // Contains tempo meta FF 51 03
    let hasTempo = false;
    for (let i = 18; i < bytes.length - 3; i++) {
      if (bytes[i] === 0xff && bytes[i + 1] === 0x51 && bytes[i + 2] === 0x03) hasTempo = true;
    }
    expect(hasTempo).toBe(true);
    // Ends with End of Track FF 2F 00
    expect(Array.from(bytes.slice(-3))).toEqual([0xff, 0x2f, 0x00]);
  });

  it("exports escaped MusicXML 3.1 and inline ChordPro sheets", () => {
    const song = sampleSong();
    const xml = exportSongToMusicXml(song, 0, false);
    expect(xml).toContain("<score-partwise version=\"3.1\">");
    expect(xml).toContain("Enna Solla &amp; More &lt;Live&gt;");
    expect(xml).toContain("<harmony><root><root-step>G</root-step></root><kind>dominant</kind></harmony>");

    const sheet = buildSheet(song.analysis, song.lyrics, song.romanized);
    const cho = exportSheetToChordPro(sheet, {
      title: song.title,
      artist: song.artist,
      key: song.analysis.key,
      bpm: song.analysis.bpm,
      capo: song.capo,
      transpose: 0,
      useFlats: false,
    });
    expect(cho).toContain("{title: Enna Solla & More <Live>}");
    expect(cho).toContain("{capo: 2}");
    expect(cho).toMatch(/\[[A-G]/);
  });

  it("manages setlists CRUD and round-trips full .chordlab.zip backups", () => {
    const song = sampleSong();
    saveSong(song);
    saveSetlist({
      id: "sl-1",
      name: "Sunday Morning",
      venue: "Main Hall",
      items: [{ songId: song.id, capoOverride: 3, notes: "Soft intro" }],
      updatedAt: Date.now(),
    });
    expect(listSetlists()).toHaveLength(1);

    const customCards = loadSm2Cards().map((c, idx) => (idx === 0 ? { ...c, repetitions: 4 } : c));
    saveSm2Cards(customCards);
    recordPracticeSession(12.5, 4, 88);

    const zipBytes = createBackupZipBytes();
    expect(zipBytes[0]).toBe(0x50); // 'P'
    expect(zipBytes[1]).toBe(0x4b); // 'K'

    // Wipe storage and restore
    localStorage.clear();
    expect(listSongs()).toHaveLength(0);
    expect(listSetlists()).toHaveLength(0);

    const stats = restoreBackupZipBytes(zipBytes);
    expect(stats.songsRestored).toBe(1);
    expect(stats.setlistsRestored).toBe(1);
    expect(stats.cardsRestored).toBe(customCards.length);
    expect(stats.logsRestored).toBe(1);

    expect(listSongs()[0]!.title).toBe(song.title);
    expect(listSetlists()[0]!.items[0]!.capoOverride).toBe(3);
    expect(loadSm2Cards()[0]!.repetitions).toBe(4);
    expect(loadPracticeLog()[0]!.minutes).toBe(12.5);

    deleteSetlist("sl-1");
    expect(listSetlists()).toHaveLength(0);
  });
});
