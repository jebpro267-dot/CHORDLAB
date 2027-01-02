import type { AnalysisResult, ChordEvent } from "./audio-analysis";
import { transposeChord } from "./chords";

export const MIN_INSTRUMENTAL_GAP = 4.0;

export interface SheetChord {
  /** character column in the lyric line (or spaced column for instrumental rows) */
  pos: number;
  label: string;
  time: number;
}

export interface SheetLine {
  chords: SheetChord[];
  lyric: string;
  roman?: string;
  /** true when representing a music-only intro, interlude, or outro row */
  isInstrumental?: boolean;
  instrumentalKind?: string;
}

export interface SheetSection {
  name: string;
  lines: SheetLine[];
}

export interface Sheet {
  sections: SheetSection[];
}

export interface SyncedWord {
  start: number;
  end: number;
  word: string;
}

export interface InstrumentalInterval {
  start: number;
  end: number;
  kind: string;
}

export interface SyncedLyricLine {
  time: number;
  end?: number;
  text: string;
  words?: SyncedWord[];
}

const SECTION_WORDS =
  "intro|verse|pre[- ]?chorus|chorus|hook|bridge|refrain|interlude|solo|outro|coda|charanam|pallavi|anupallavi|mukhda|antara";

const BRACKET_SECTION_RE = /^\s*\[\s*([^\]\n]{1,40})\s*\]\s*:?\s*$/;
const PAREN_SECTION_RE = new RegExp(`^\\s*\\(\\s*(${SECTION_WORDS})\\s*\\d{0,2}\\s*\\)\\s*:?\\s*$`, "i");
const BARE_SECTION_RE = new RegExp(`^\\s*(${SECTION_WORDS})\\s*\\d{0,2}\\s*:?\\s*$`, "i");

function sectionNameOf(line: string): string | null {
  const bracket = BRACKET_SECTION_RE.exec(line);
  if (bracket) return titleCase(bracket[1]!.trim());
  const paren = PAREN_SECTION_RE.exec(line);
  if (paren) return titleCase(paren[1]!.trim());
  const bare = BARE_SECTION_RE.exec(line);
  if (bare) return titleCase(line.replace(/[:]/g, "").trim());
  return null;
}

export function formatOrdinalFret(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

function isSectionLine(line: string): boolean {
  return sectionNameOf(line) !== null;
}

/** Collapse repeated consecutive chords and drop no-chord ("N") regions. */
export function condenseChords(events: ChordEvent[]): ChordEvent[] {
  const out: ChordEvent[] = [];
  for (const e of events) {
    if (e.label === "N") continue;
    const last = out[out.length - 1];
    if (last && last.label === e.label) last.end = e.end;
    else out.push({ ...e });
  }
  return out;
}

function splitBlocks(lyrics: string): { name: string; lines: string[] }[] {
  const blocks: { name: string; lines: string[] }[] = [];
  let current: { name: string; lines: string[] } | null = null;
  let n = 0;

  for (const raw of lyrics.replace(/\r/g, "").split("\n")) {
    const line = raw.trimEnd();
    const sectionName = sectionNameOf(line);
    if (sectionName) {
      current = { name: sectionName, lines: [] };
      blocks.push(current);
      continue;
    }
    if (!line.trim()) {
      current = null;
      continue;
    }
    if (!current) {
      n += 1;
      current = { name: `Part ${n}`, lines: [] };
      blocks.push(current);
    }
    current.lines.push(line);
  }
  return blocks.filter((b) => b.lines.length > 0);
}

function titleCase(s: string) {
  return s.replace(/\w\S*/g, (t) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase());
}

/** Returns starting character indices of every whitespace-delimited token in `line`. */
function wordStartPositions(line: string): number[] {
  const starts: number[] = [];
  let inWord = false;
  for (let i = 0; i < line.length; i++) {
    const ws = /\s/.test(line[i]!);
    if (!ws && !inWord) starts.push(i);
    inWord = !ws;
  }
  return starts;
}

function snapToWord(line: string, col: number): number {
  if (col <= 0) return 0;
  const starts = wordStartPositions(line);
  if (starts.length === 0) return Math.min(col, line.length);
  return starts.reduce((a, b) => (Math.abs(b - col) < Math.abs(a - col) ? b : a), starts[0]!);
}

function normalizeForMatch(s: string) {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function tokenEditSimilarity(a: string, b: string): number {
  const la = a.length;
  const lb = b.length;
  if (!la || !lb) return 0;
  const maxLen = Math.max(la, lb);
  // Bounded Levenshtein distance via rolling row
  let prev = new Uint16Array(lb + 1);
  let cur = new Uint16Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    const ca = a[i - 1];
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
    }
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }
  return 1 - prev[lb]! / maxLen;
}

export function lyricMatchScore(left: string, right: string): number {
  const a = normalizeForMatch(left);
  const b = normalizeForMatch(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.startsWith(b) || b.startsWith(a)) return 0.92;
  const leftTokens = left
    .toLowerCase()
    .split(/\s+/)
    .map(normalizeForMatch)
    .filter(Boolean);
  const rightTokens = right
    .toLowerCase()
    .split(/\s+/)
    .map(normalizeForMatch)
    .filter(Boolean);
  let tokenScore = 0;
  if (leftTokens.length && rightTokens.length) {
    const rightSet = new Set(rightTokens);
    const hits = leftTokens.filter((t) => rightSet.has(t)).length;
    tokenScore = (2 * hits) / (leftTokens.length + rightTokens.length);
  }
  return Math.max(tokenScore, tokenEditSimilarity(a, b));
}

interface MatchedWindow {
  from: number;
  to: number;
  words?: SyncedWord[];
}

/**
 * Matches lyric lines (or their parallel romanized lines when scripts differ)
 * against Whisper/LRCLIB synced lines WITHOUT stretching a line's `to` across
 * instrumental interludes >= 4.0s.
 */
function windowsFromSynced(
  allLines: string[],
  romanLines: string[],
  synced: SyncedLyricLine[],
  songEnd: number,
): MatchedWindow[] | null {
  if (synced.length === 0) return null;

  // Fast path: 1-to-1 line count (typical direct audio transcription output)
  if (synced.length === allLines.length) {
    return synced.map((s, i) => {
      const nextTime = i + 1 < synced.length ? synced[i + 1]!.time : songEnd;
      const estimatedDur = Math.max(2.5, Math.min(8.5, allLines[i]!.trim().length * 0.14));
      const rawEnd =
        typeof s.end === "number" && s.end > s.time + 0.2
          ? Math.min(s.end, nextTime)
          : Math.min(nextTime, s.time + estimatedDur);
      return {
        from: s.time,
        to: Math.max(s.time + 0.2, rawEnd),
        ...(s.words && s.words.length ? { words: s.words } : {}),
      };
    });
  }

  if (synced.length < 2) return null;

  const matchedIdx: (number | null)[] = allLines.map(() => null);
  let si = 0;
  let matched = 0;

  for (let i = 0; i < allLines.length; i++) {
    const rawLine = allLines[i]!;
    const romLine = romanLines[i] ?? "";
    const target = normalizeForMatch(rawLine);
    const romTarget = normalizeForMatch(romLine);
    if (!target && !romTarget) continue;

    let bestProbe = -1;
    let bestScore = 0;
    for (let probe = si; probe < Math.min(synced.length, si + 24); probe++) {
      const syncTxt = synced[probe]!.text;
      const score = Math.max(
        lyricMatchScore(rawLine, syncTxt),
        romTarget ? lyricMatchScore(romLine, syncTxt) : 0,
      );
      if (score > bestScore) {
        bestScore = score;
        bestProbe = probe;
      }
    }
    if (bestProbe >= 0 && bestScore >= 0.55) {
      matchedIdx[i] = bestProbe;
      si = bestProbe + 1;
      matched += 1;
    }
  }

  if (matched < Math.max(2, Math.ceil(allLines.length * 0.5))) return null;

  const starts: (number | null)[] = matchedIdx.map((idx) => (idx !== null ? synced[idx]!.time : null));
  const ends: (number | null)[] = matchedIdx.map((idx) => {
    if (idx === null) return null;
    const s = synced[idx]!;
    return typeof s.end === "number" && s.end > s.time + 0.2 ? s.end : null;
  });

  const first = starts.findIndex((t) => t !== null);
  const last = starts.length - 1 - [...starts].reverse().findIndex((t) => t !== null);
  for (let i = 0; i < first; i++) starts[i] = synced[0]!.time;
  for (let i = last + 1; i < starts.length; i++) starts[i] = starts[last]!;
  for (let i = first; i <= last; i++) {
    if (starts[i] !== null) continue;
    let j = i;
    while (j <= last && starts[j] === null) j += 1;
    const before = starts[i - 1]!;
    const after = starts[j] ?? before;
    const steps = j - i + 1;
    for (let k = i; k < j; k++) starts[k] = before + ((after - before) * (k - i + 1)) / steps;
    i = j - 1;
  }

  return starts.map((t, i) => {
    const startT = t!;
    const nextT = i + 1 < starts.length ? starts[i + 1]! : Math.max(songEnd, startT + 4);
    const estEnd = startT + Math.max(2.5, Math.min(8.5, allLines[i]!.trim().length * 0.14));
    const endT = ends[i] !== null ? Math.min(ends[i]!, Math.max(startT + 0.2, nextT)) : Math.min(nextT, estEnd);
    const idx = matchedIdx[i];
    const words = idx != null ? synced[idx]?.words : undefined;
    return {
      from: startT,
      to: Math.max(startT + 0.2, endT),
      ...(words && words.length ? { words } : {}),
    };
  });
}

/** Merge overlapping or adjacent instrumental intervals >= MIN_INSTRUMENTAL_GAP. */
function mergeInstrumentalIntervals(intervals: InstrumentalInterval[]): InstrumentalInterval[] {
  const valid = intervals
    .filter((iv) => iv.end - iv.start >= MIN_INSTRUMENTAL_GAP)
    .sort((a, b) => a.start - b.start);
  const out: InstrumentalInterval[] = [];
  for (const iv of valid) {
    const last = out[out.length - 1];
    if (last && iv.start <= last.end + 0.5) {
      last.end = Math.max(last.end, iv.end);
    } else {
      out.push({ ...iv });
    }
  }
  return out;
}

/** Build spaced chord tokens for an instrumental `♪` row without clipping. */
function layoutInstrumentalChords(chords: ChordEvent[]): SheetChord[] {
  const placed: SheetChord[] = [];
  let col = 0;
  for (const c of chords) {
    // Collapse consecutive duplicates inside an instrumental bar run
    if (placed.length > 0 && placed[placed.length - 1]!.label === c.label) continue;
    placed.push({ pos: col, label: c.label, time: c.start });
    col += Math.max(c.label.length + 2, 5);
  }
  return placed;
}

/**
 * Resolve exact column position of a chord on a lyric line using Whisper word-level
 * timestamps when available (accurate across Tamil/Hindi/English scripts!).
 */
function chordColumnOnLine(
  chordTime: number,
  win: MatchedWindow,
  lyric: string,
): number {
  const wordStarts = wordStartPositions(lyric);
  if (wordStarts.length === 0) return 0;

  if (win.words && win.words.length > 0) {
    // Find the word covering chordTime, or closest word start
    let bestWi = 0;
    let bestDist = Infinity;
    for (let wi = 0; wi < win.words.length; wi++) {
      const w = win.words[wi]!;
      if (chordTime >= w.start - 0.15 && chordTime <= w.end + 0.15) {
        bestWi = wi;
        bestDist = 0;
        break;
      }
      const d = Math.abs(w.start - chordTime);
      if (d < bestDist) {
        bestDist = d;
        bestWi = wi;
      }
    }
    if (wordStarts.length === win.words.length) {
      return wordStarts[bestWi]!;
    }
    // Proportional word-index mapping (handles script/tokenization differences cleanly)
    const idx = Math.min(
      wordStarts.length - 1,
      Math.max(0, Math.round((bestWi / Math.max(1, win.words.length - 1)) * (wordStarts.length - 1))),
    );
    return wordStarts[idx]!;
  }

  // Fallback: map time fraction across word starts (never inside mid-word Indic glyphs)
  const frac = Math.min(1, Math.max(0, (chordTime - win.from) / Math.max(0.001, win.to - win.from)));
  const idx = Math.round(frac * Math.max(0, wordStarts.length - 1));
  return wordStarts[idx]!;
}

export function buildSheet(
  analysis: AnalysisResult,
  lyrics: string,
  romanized = "",
  synced: SyncedLyricLine[] = [],
  serverInstrumental: InstrumentalInterval[] = [],
): Sheet {
  const chords = condenseChords(analysis.chords);
  const romanLines = romanized
    .replace(/\r/g, "")
    .split("\n")
    .filter((l) => l.trim() && !isSectionLine(l));

  if (!lyrics.trim()) return instrumentalSheet(analysis, chords);

  const blocks = splitBlocks(lyrics);
  const allLines = blocks.flatMap((b) => b.lines);
  if (allLines.length === 0 || chords.length === 0) return instrumentalSheet(analysis, chords);

  const songStart = chords[0]!.start;
  const songEnd = Math.max(analysis.duration || 0, chords[chords.length - 1]!.end);
  const span = Math.max(0.001, songEnd - songStart);

  const syncedWindows = windowsFromSynced(allLines, romanLines, synced, songEnd);
  const usingSynced = syncedWindows !== null;
  const windows: MatchedWindow[] = syncedWindows ?? (() => {
    const weights = allLines.map((l) => Math.max(4, l.trim().length));
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    const out: MatchedWindow[] = [];
    let acc = 0;
    for (const w of weights) {
      const from = songStart + (acc / totalWeight) * span;
      acc += w;
      out.push({ from, to: songStart + (acc / totalWeight) * span });
    }
    return out;
  })();

  // Build list of music-only intervals >= 4.0s (intro, interludes, outro)
  const rawInstrumental: InstrumentalInterval[] = [];
  if (usingSynced) {
    if (serverInstrumental.length > 0) {
      rawInstrumental.push(...serverInstrumental);
    }
    if (windows[0]!.from >= MIN_INSTRUMENTAL_GAP) {
      rawInstrumental.push({ start: 0, end: windows[0]!.from, kind: "intro" });
    }
    for (let i = 0; i < windows.length - 1; i++) {
      const gapStart = windows[i]!.to;
      const gapEnd = windows[i + 1]!.from;
      if (gapEnd - gapStart >= MIN_INSTRUMENTAL_GAP) {
        rawInstrumental.push({ start: gapStart, end: gapEnd, kind: "interlude" });
      }
    }
    const lastEnd = windows[windows.length - 1]!.to;
    if (songEnd - lastEnd >= MIN_INSTRUMENTAL_GAP) {
      rawInstrumental.push({ start: lastEnd, end: songEnd, kind: "outro" });
    }
  }
  const instrumental = mergeInstrumentalIntervals(rawInstrumental);

  // Assign each chord cleanly either to an instrumental interval OR to its lyric line
  const introChords: ChordEvent[] = [];
  const outroChords: ChordEvent[] = [];
  const interludeAfterLine: Map<number, ChordEvent[]> = new Map();
  const perLine: SheetChord[][] = allLines.map(() => []);

  const firstWinStart = windows[0]!.from;
  const lastWinEnd = windows[windows.length - 1]!.to;

  let li = 0;
  for (const c of chords) {
    // 1. Check explicit music-only intro before the first vocal line
    if (usingSynced && firstWinStart >= MIN_INSTRUMENTAL_GAP && c.start < firstWinStart - 0.25) {
      introChords.push(c);
      continue;
    }
    // 2. Check explicit music-only outro after the last vocal line
    if (usingSynced && songEnd - lastWinEnd >= MIN_INSTRUMENTAL_GAP && c.start >= lastWinEnd + 0.15) {
      outroChords.push(c);
      continue;
    }
    // 3. Check explicit interludes between vocal lines
    let placedInGap = false;
    if (usingSynced) {
      for (let gi = 0; gi < windows.length - 1; gi++) {
        const gStart = windows[gi]!.to;
        const gEnd = windows[gi + 1]!.from;
        if (gEnd - gStart >= MIN_INSTRUMENTAL_GAP && c.start >= gStart + 0.1 && c.start < gEnd - 0.2) {
          const arr = interludeAfterLine.get(gi) ?? [];
          arr.push(c);
          interludeAfterLine.set(gi, arr);
          placedInGap = true;
          break;
        }
      }
    }
    if (placedInGap) continue;

    // 4. Advance lyric window pointer & snap chord to exact word column
    while (li < windows.length - 1 && c.start >= windows[li + 1]!.from - 0.15) {
      li += 1;
    }
    const win = windows[li]!;
    const lyric = allLines[li]!;
    const pos = chordColumnOnLine(c.start, win, lyric);
    perLine[li]!.push({ pos, label: c.label, time: c.start });
  }

  // Carry last sounding chord forward onto bare lyric lines (real chord-sheet style)
  let carry: SheetChord | null = null;
  for (let i = 0; i < perLine.length; i++) {
    const list = perLine[i]!;
    if (list.length === 0) {
      if (carry) list.push({ ...carry, pos: 0 });
    } else {
      carry = list[list.length - 1]!;
    }
  }

  // Snap & de-overlap chords on each lyric line without exceeding line legibility
  const laidOut = perLine.map((list, i) => {
    const lyric = allLines[i]!;
    const placed: SheetChord[] = [];
    for (const c of list) {
      let pos = lyric.trim() ? snapToWord(lyric, c.pos) : c.pos;
      const prev = placed[placed.length - 1];
      if (prev) {
        if (prev.label === c.label && pos <= prev.pos + prev.label.length + 1) continue;
        if (pos <= prev.pos + prev.label.length) pos = prev.pos + prev.label.length + 1;
      }
      if (pos > lyric.length + 2 && placed.length > 0) continue;
      placed.push({ ...c, pos });
    }
    return placed;
  });

  // Capture any merged server-detected instrumental intervals (e.g. mid-song solos)
  const serverIntroChords: ChordEvent[] = [];
  const serverInterludeAfterLine: Map<number, ChordEvent[]> = new Map();
  if (usingSynced && instrumental.length > 0) {
    for (const iv of instrumental) {
      if (iv.start < firstWinStart && iv.end <= firstWinStart + 0.5) continue;
      if (iv.start >= lastWinEnd - 0.5) continue;
      const inGap = chords.filter((c) => c.start >= iv.start && c.start < iv.end);
      if (!inGap.length) continue;
      let anchor = -1;
      for (let wi = 0; wi < windows.length; wi++) {
        if (windows[wi]!.to <= iv.start + 0.5) anchor = wi;
      }
      if (anchor >= 0 && !interludeAfterLine.has(anchor)) {
        serverInterludeAfterLine.set(anchor, inGap);
      } else if (anchor < 0 && introChords.length === 0) {
        serverIntroChords.push(...inGap);
      }
    }
  }
  for (const [k, v] of serverInterludeAfterLine.entries()) {
    interludeAfterLine.set(k, v);
  }
  if (introChords.length === 0 && serverIntroChords.length > 0) {
    introChords.push(...serverIntroChords);
  }

  // Build sections with inline `♪` music-only rows for intro, interludes, and outro
  const sections: SheetSection[] = [];
  if (introChords.length > 0) {
    sections.push({
      name: "Intro",
      lines: [
        {
          chords: layoutInstrumentalChords(introChords),
          lyric: "",
          isInstrumental: true,
          instrumentalKind: "intro",
        },
      ],
    });
  }

  let idx = 0;
  let romanIdx = 0;
  for (const block of blocks) {
    const lines: SheetLine[] = [];
    for (const lyric of block.lines) {
      const globalIdx = idx++;
      const placed = laidOut[globalIdx] ?? [];
      const roman = romanLines[romanIdx++];
      const showRoman = Boolean(roman && roman.trim() !== lyric.trim());
      lines.push({ chords: placed, lyric, ...(showRoman ? { roman } : {}) });

      const gapChords = interludeAfterLine.get(globalIdx);
      if (gapChords && gapChords.length > 0) {
        lines.push({
          chords: layoutInstrumentalChords(gapChords),
          lyric: "",
          isInstrumental: true,
          instrumentalKind: "interlude",
        });
      }
    }
    sections.push({ name: block.name, lines });
  }

  if (outroChords.length > 0) {
    sections.push({
      name: "Outro",
      lines: [
        {
          chords: layoutInstrumentalChords(outroChords),
          lyric: "",
          isInstrumental: true,
          instrumentalKind: "outro",
        },
      ],
    });
  }

  return { sections };
}

function instrumentalSheet(analysis: AnalysisResult, chords: ChordEvent[]): Sheet {
  const beat = 60 / (analysis.bpm || 120);
  const barLen = beat * (analysis.timeSignature || 4);

  if (analysis.sections && analysis.sections.length > 0) {
    const sections: SheetSection[] = [];
    for (const sec of analysis.sections) {
      const secChords = chords.filter((c) => c.start >= sec.start - 0.1 && c.start < sec.end);
      if (!secChords.length) continue;
      const bars: ChordEvent[][] = [];
      for (const c of secChords) {
        const barIdx = Math.max(0, Math.floor((c.start - sec.start) / barLen));
        bars[barIdx] = bars[barIdx] ?? [];
        bars[barIdx]!.push(c);
      }
      const lines: SheetLine[] = chunk(bars.filter(Boolean), 4).map((group) => ({
        chords: layoutInstrumentalChords(group.flat()),
        lyric: "",
        isInstrumental: true,
        instrumentalKind: sec.label.toLowerCase(),
      }));
      sections.push({ name: sec.label, lines });
    }
    if (sections.length > 0) return { sections };
  }

  const bars: ChordEvent[][] = [];
  for (const c of chords) {
    const barIdx = Math.floor(c.start / barLen);
    bars[barIdx] = bars[barIdx] ?? [];
    bars[barIdx]!.push(c);
  }
  const filled = bars.filter(Boolean);
  const lines: SheetLine[] = chunk(filled, 4).map((group) => ({
    chords: layoutInstrumentalChords(group.flat()),
    lyric: "",
    isInstrumental: true,
    instrumentalKind: "intro",
  }));
  return { sections: [{ name: "Progression", lines }] };
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export function chordLineToText(chords: SheetChord[], semitones: number, useFlats: boolean) {
  let out = "";
  for (const c of chords) {
    if (c.pos > out.length) out += " ".repeat(c.pos - out.length);
    out += transposeChord(c.label, semitones, useFlats) + " ";
  }
  return out.trimEnd();
}

export interface SheetTextOptions {
  title: string;
  artist: string;
  key: string;
  bpm: number;
  capo: number;
  transpose: number;
  useFlats: boolean;
  showRoman: boolean;
}

export function sheetToText(sheet: Sheet, o: SheetTextOptions): string {
  const effectiveTranspose = (o.transpose ?? 0) - (o.capo ?? 0);
  const soundingKey = transposeChord(o.key, o.transpose ?? 0, o.useFlats);
  const playKey = o.capo ? transposeChord(soundingKey, -o.capo, o.useFlats) : "";
  const head = [
    o.title || "Untitled",
    o.artist ? `by ${o.artist}` : "",
    `Key: ${soundingKey}${o.capo ? ` (Play ${playKey} shapes · Capo: ${formatOrdinalFret(o.capo)} fret)` : " · Capo: none"}   Tempo: ${Math.round(o.bpm)} BPM`,
    "",
  ].filter((l) => l !== null);

  const body: string[] = [];
  for (const section of sheet.sections) {
    body.push(`[${section.name}]`);
    for (const line of section.lines) {
      const cl = chordLineToText(line.chords, effectiveTranspose, o.useFlats);
      if (line.isInstrumental) {
        if (cl) body.push(`♪  ${cl}`);
        continue;
      }
      if (cl) body.push(cl);
      if (line.lyric) body.push(line.lyric);
      if (o.showRoman && line.roman) body.push(line.roman);
    }
    body.push("");
  }
  return [...head, ...body].join("\n");
}

export function uniqueChords(sheet: Sheet, semitones: number, useFlats: boolean): string[] {
  const set = new Set<string>();
  for (const s of sheet.sections)
    for (const l of s.lines)
      for (const c of l.chords) set.add(transposeChord(c.label, semitones, useFlats));
  return [...set];
}
