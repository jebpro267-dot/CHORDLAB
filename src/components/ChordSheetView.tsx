import { forwardRef, type ReactNode } from "react";
import { Music } from "lucide-react";

import { transposeChord } from "@/lib/chords";
import { formatOrdinalFret, type Sheet, type SheetChord } from "@/lib/sheet";

const INDIC_RE = /[\u0900-\u0D7F]/;

interface Props {
  sheet: Sheet;
  title: string;
  artist: string;
  keyLabel: string;
  bpm: number;
  capo: number;
  transpose: number;
  useFlats: boolean;
  showRoman: boolean;
  fontSize: number;
  activeChordTime?: number | null;
}

/**
 * Renders chord sheets using:
 * - Monospace pre-formatted rows for pure Latin/ASCII lyrics
 * - Word-anchored CSS flex/grid token columns for Indic scripts (Tamil/Devanagari)
 *   so chords stay pinned strictly above their target syllable/word.
 */
export const ChordSheetView = forwardRef<HTMLDivElement, Props>(function ChordSheetView(
  {
    sheet,
    title,
    artist,
    keyLabel,
    bpm,
    capo,
    transpose,
    useFlats,
    showRoman,
    fontSize,
    activeChordTime,
  },
  ref,
) {
  const effectiveTranspose = (transpose || 0) - (capo || 0);
  const soundingKey = transposeChord(keyLabel, transpose || 0, useFlats);
  const playKey = capo ? transposeChord(soundingKey, -capo, useFlats) : "";

  return (
    <div ref={ref} className="w-full max-w-full overflow-hidden rounded-xl bg-sheet p-4 text-sheet-foreground">
      <header className="mb-4 border-b border-border pb-3">
        <h2 className="text-lg font-semibold leading-tight">{title || "Untitled"}</h2>
        {artist && <p className="text-sm text-muted-foreground">{artist}</p>}
        <p className="mt-2 font-mono text-[11px] text-muted-foreground">
          Key {soundingKey}
          {capo ? ` (Play ${playKey} shapes · Capo ${formatOrdinalFret(capo)} fret)` : " · Capo: none"}
          {transpose ? ` · Transposed ${transpose > 0 ? "+" : ""}${transpose}` : ""}
          {` · ${Math.round(bpm)} BPM`}
        </p>
      </header>

      <div className="w-full overflow-x-auto overscroll-y-auto touch-pan-x touch-pan-y pb-2">
        <div
          style={{ fontSize: `${fontSize}px`, lineHeight: 1.55 }}
          className="min-w-full font-mono tracking-normal select-text"
        >
          {sheet.sections.map((section, si) => (
            <section key={si} className="mb-5">
              <h3 className="mb-1 font-sans text-xs font-bold uppercase tracking-widest text-accent">
                [{section.name}]
              </h3>
              {section.lines.map((line, li) =>
                line.isInstrumental ? (
                  <div
                    key={li}
                    className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-surface-2/60 px-2.5 py-1.5 font-mono"
                  >
                    <Music
                      className="size-3.5 shrink-0 text-accent"
                      aria-label={line.instrumentalKind || "Instrumental"}
                    />
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      {line.chords.map((c, ci) => {
                        const label = transposeChord(c.label, effectiveTranspose, useFlats);
                        const active = activeChordTime != null && Math.abs(activeChordTime - c.time) < 0.001;
                        return (
                          <span
                            key={ci}
                            className={
                              active
                                ? "chord-token rounded-xs bg-primary/30 px-1 ring-1 ring-primary/80 text-primary-foreground font-bold"
                                : "chord-token font-bold"
                            }
                          >
                            {label}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                ) : INDIC_RE.test(line.lyric) ? (
                  <div key={li} className="mb-2.5">
                    {renderIndicAnchoredLine(
                      line.lyric,
                      line.chords,
                      effectiveTranspose,
                      useFlats,
                      activeChordTime,
                    )}
                    {showRoman && line.roman && (
                      <div className="mt-0.5 font-mono text-[0.9em] text-muted-foreground select-text">
                        {line.roman}
                      </div>
                    )}
                  </div>
                ) : (
                  <div key={li} className="mb-1.5 font-mono tracking-normal">
                    {line.chords.length > 0 && (
                      <pre className="whitespace-pre font-mono tracking-normal select-text">
                        {renderChordLine(line.chords, effectiveTranspose, useFlats, activeChordTime)}
                      </pre>
                    )}
                    {line.lyric && (
                      <pre className="whitespace-pre font-mono tracking-normal text-sheet-foreground select-text">
                        {line.lyric}
                      </pre>
                    )}
                    {showRoman && line.roman && (
                      <pre className="whitespace-pre font-mono tracking-normal text-muted-foreground select-text">
                        {line.roman}
                      </pre>
                    )}
                  </div>
                ),
              )}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
});

/**
 * Word-anchored flex/grid layout for Tamil/Devanagari/Indic scripts so chords
 * never drift horizontally due to variable glyph widths or combining vowel signs.
 */
function renderIndicAnchoredLine(
  lyric: string,
  chords: SheetChord[],
  transpose: number,
  useFlats: boolean,
  activeTime?: number | null,
): ReactNode {
  const words: { word: string; start: number; end: number }[] = [];
  const re = /\S+/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(lyric)) !== null) {
    words.push({ word: match[0], start: match.index, end: match.index + match[0].length });
  }
  if (words.length === 0) {
    return (
      <div className="flex flex-wrap gap-2 font-mono">
        {chords.map((c, i) => (
          <span key={i} className="chord-token font-bold">
            {transposeChord(c.label, transpose, useFlats)}
          </span>
        ))}
      </div>
    );
  }

  const chordsPerWord: SheetChord[][] = words.map(() => []);
  for (const c of chords) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let wi = 0; wi < words.length; wi++) {
      const w = words[wi]!;
      const dist = c.pos >= w.start && c.pos <= w.end ? 0 : Math.abs(w.start - c.pos);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = wi;
      }
    }
    chordsPerWord[bestIdx]!.push(c);
  }

  return (
    <div className="flex flex-wrap items-end gap-x-2 gap-y-1.5 font-sans">
      {words.map((w, wi) => {
        const wChords = chordsPerWord[wi] ?? [];
        return (
          <span key={wi} className="inline-grid grid-rows-[minmax(1.15em,auto)_auto] items-end">
            <span className="flex flex-wrap gap-1 font-mono text-[0.88em] leading-none">
              {wChords.length > 0 ? (
                wChords.map((c, ci) => {
                  const label = transposeChord(c.label, transpose, useFlats);
                  const active = activeTime != null && Math.abs(activeTime - c.time) < 0.001;
                  return (
                    <span
                      key={ci}
                      className={
                        active
                          ? "chord-token rounded-xs bg-primary/30 px-0.5 ring-1 ring-primary/80 text-primary-foreground font-bold"
                          : "chord-token font-bold"
                      }
                    >
                      {label}
                    </span>
                  );
                })
              ) : (
                <span aria-hidden="true">&nbsp;</span>
              )}
            </span>
            <span className="text-sheet-foreground leading-snug select-text">{w.word}</span>
          </span>
        );
      })}
    </div>
  );
}

function renderChordLine(
  chords: SheetChord[],
  transpose: number,
  useFlats: boolean,
  activeTime?: number | null,
) {
  const out: ReactNode[] = [];
  let col = 0;
  chords.forEach((c, i) => {
    if (c.pos > col) {
      out.push(" ".repeat(c.pos - col));
      col = c.pos;
    }
    const label = transposeChord(c.label, transpose, useFlats);
    const active = activeTime != null && Math.abs(activeTime - c.time) < 0.001;
    out.push(
      <span
        key={i}
        className={
          active
            ? "chord-token rounded-xs bg-primary/30 ring-1 ring-primary/80 text-primary-foreground font-bold"
            : "chord-token font-bold"
        }
      >
        {label}
      </span>,
    );
    col += label.length;
    if (chords[i + 1] && chords[i + 1]!.pos <= col) {
      out.push(" ");
      col += 1;
    }
  });
  return out;
}
