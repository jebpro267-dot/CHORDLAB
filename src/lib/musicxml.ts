/**
 * Standards-compliant MusicXML 3.1 (.musicxml) & ChordPro (.cho) exporters.
 */

import { transposeChord } from "./chords";
import type { Sheet } from "./sheet";
import type { Song } from "./storage";

function escXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function qualityToMusicXmlKind(q: string): string {
  const ql = q.toLowerCase();
  if (ql === "maj7") return "major-seventh";
  if (ql === "m7") return "minor-seventh";
  if (ql === "7") return "dominant";
  if (ql === "m7b5" || ql === "hdim7") return "half-diminished";
  if (ql === "dim7") return "diminished-seventh";
  if (ql === "dim") return "diminished";
  if (ql === "aug") return "augmented";
  if (ql === "sus2") return "suspended-second";
  if (ql === "sus4" || ql === "sus") return "suspended-fourth";
  if (ql === "m") return "minor";
  return "major";
}

function parseRootForXml(label: string): { step: string; alter: number; kind: string } | null {
  const core = label.split("/")[0] ?? "";
  const m = /^([A-G])(#|b)?(.*)$/.exec(core);
  if (!m) return null;
  return {
    step: m[1]!,
    alter: m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0,
    kind: qualityToMusicXmlKind(m[3] ?? ""),
  };
}

export function exportSongToMusicXml(song: Song, transpose = 0, useFlats = false): string {
  const bpm = Math.max(40, Math.round(song.analysis.bpm || 120));
  const beats = Math.max(2, song.analysis.timeSignature || 4);
  const barSec = (60 / bpm) * beats;
  const chords = song.analysis.chords.filter((c) => c.label && c.label !== "N");
  const totalBars = Math.max(1, Math.ceil((song.analysis.duration || barSec) / barSec));

  const measures: string[] = [];
  for (let m = 0; m < totalBars; m++) {
    const mStart = m * barSec;
    const mEnd = (m + 1) * barSec;
    const inBar = chords.filter((c) => c.start >= mStart - 0.05 && c.start < mEnd - 0.05);
    const harmonies = inBar
      .map((c) => {
        const lbl = transposeChord(c.label, transpose, useFlats);
        const p = parseRootForXml(lbl);
        if (!p) return "";
        return `      <harmony><root><root-step>${p.step}</root-step>${
          p.alter ? `<root-alter>${p.alter}</root-alter>` : ""
        }</root><kind>${p.kind}</kind></harmony>`;
      })
      .filter(Boolean)
      .join("\n");

    const attrs =
      m === 0
        ? `      <attributes><divisions>1</divisions><time><beats>${beats}</beats><beat-type>4</beat-type></time></attributes>\n      <direction><sound tempo="${bpm}"/></direction>\n`
        : "";
    measures.push(
      `    <measure number="${m + 1}">\n${attrs}${harmonies ? harmonies + "\n" : ""}      <note><rest measure="yes"/><duration>${beats}</duration></note>\n    </measure>`,
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">
  <work><work-title>${escXml(song.title || "Untitled")}</work-title></work>
  <identification><creator type="composer">${escXml(song.artist || "ChordLab")}</creator></identification>
  <part-list>
    <score-part id="P1"><part-name>Lead Sheet</part-name></score-part>
  </part-list>
  <part id="P1">
${measures.join("\n")}
  </part>
</score-partwise>
`;
}

export function exportSheetToChordPro(
  sheet: Sheet,
  meta: { title: string; artist: string; key: string; bpm: number; capo: number; transpose: number; useFlats: boolean },
): string {
  const effectiveTranspose = meta.transpose - meta.capo;
  const lines: string[] = [
    `{title: ${meta.title || "Untitled"}}`,
    ...(meta.artist ? [`{artist: ${meta.artist}}`] : []),
    `{key: ${transposeChord(meta.key, meta.transpose, meta.useFlats)}}`,
    `{tempo: ${Math.round(meta.bpm)}}`,
    ...(meta.capo ? [`{capo: ${meta.capo}}`] : []),
    "",
  ];

  for (const sec of sheet.sections) {
    lines.push(`{comment: ${sec.name}}`);
    for (const ln of sec.lines) {
      if (ln.isInstrumental) {
        const ch = ln.chords.map((c) => `[${transposeChord(c.label, effectiveTranspose, meta.useFlats)}]`).join(" ");
        if (ch) lines.push(ch);
        continue;
      }
      // Insert [Chord] markers cleanly at character positions from right to left
      let merged = ln.lyric;
      const sorted = [...ln.chords].sort((a, b) => b.pos - a.pos);
      for (const c of sorted) {
        const lbl = `[${transposeChord(c.label, effectiveTranspose, meta.useFlats)}]`;
        const idx = Math.max(0, Math.min(merged.length, c.pos));
        merged = `${merged.slice(0, idx)}${lbl}${merged.slice(idx)}`;
      }
      lines.push(merged);
    }
    lines.push("");
  }
  return lines.join("\n");
}

export function downloadFileText(content: string, filename: string, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
