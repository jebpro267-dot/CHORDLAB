/**
 * Standard MIDI File (SMF Format 0) binary exporter + Web MIDI API live input helper.
 */

import type { Song } from "./storage";
import { buildArpeggio } from "./theory/scales";

const PPQ = 480;

function writeVarLen(val: number): number[] {
  let v = Math.max(0, Math.floor(val));
  const bytes = [v & 0x7f];
  while ((v >>= 7) > 0) bytes.unshift((v & 0x7f) | 0x80);
  return bytes;
}

function uint32BE(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function uint16BE(n: number): number[] {
  return [(n >>> 8) & 0xff, n & 0xff];
}

/**
 * Encodes a ChordLab song's tempo, time signature, and chord track into a valid SMF `.mid` byte array.
 */
export function exportSongToMidiBytes(song: Song): Uint8Array {
  const bpm = Math.max(40, Math.min(240, Math.round(song.analysis.bpm || 120)));
  const usPerQuarter = Math.round(60_000_000 / bpm);
  const tsNum = Math.max(2, Math.min(12, song.analysis.timeSignature || 4));
  const ticksPerSec = (PPQ * bpm) / 60;

  const events: number[] = [];
  // Meta: Tempo (FF 51 03 tt tt tt)
  events.push(0x00, 0xff, 0x51, 0x03, (usPerQuarter >>> 16) & 0xff, (usPerQuarter >>> 8) & 0xff, usPerQuarter & 0xff);
  // Meta: Time Signature (FF 58 04 nn dd cc bb)
  events.push(0x00, 0xff, 0x58, 0x04, tsNum, 2, 24, 8);
  // Program Change: Acoustic Grand Piano (0) on Channel 0
  events.push(0x00, 0xc0, 0x00);

  let lastTick = 0;
  for (const chord of song.analysis.chords) {
    if (!chord.label || chord.label === "N") continue;
    const arp = buildArpeggio(chord.label);
    if (!arp.length) continue;

    const startTick = Math.max(lastTick, Math.round(chord.start * ticksPerSec));
    const endTick = Math.max(startTick + Math.round(PPQ * 0.25), Math.round(chord.end * ticksPerSec));
    const midis = arp.map((n, idx) => 48 + n.pc + (idx >= 3 ? 12 : 0));

    // Note On events
    midis.forEach((m, i) => {
      events.push(...writeVarLen(i === 0 ? startTick - lastTick : 0), 0x90, m & 0x7f, 0x58);
    });
    // Note Off events
    midis.forEach((m, i) => {
      events.push(...writeVarLen(i === 0 ? endTick - startTick : 0), 0x80, m & 0x7f, 0x00);
    });
    lastTick = endTick;
  }

  // Meta: End of Track
  events.push(0x00, 0xff, 0x2f, 0x00);

  const header = [
    0x4d, 0x54, 0x68, 0x64, // "MThd"
    ...uint32BE(6),
    ...uint16BE(0), // Format 0
    ...uint16BE(1), // 1 track
    ...uint16BE(PPQ),
  ];
  const track = [
    0x4d, 0x54, 0x72, 0x6b, // "MTrk"
    ...uint32BE(events.length),
    ...events,
  ];
  return new Uint8Array([...header, ...track]);
}

export function downloadMidi(song: Song, filename: string) {
  const bytes = exportSongToMidiBytes(song);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "audio/midi" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".mid") ? filename : `${filename}.mid`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Checks Web MIDI API availability and attaches note-on listener cleanly.
 */
export async function connectWebMidiInput(
  onNoteOn: (midi: number, velocity: number) => void,
): Promise<{ supported: boolean; inputs: string[]; disconnect: () => void }> {
  if (typeof navigator === "undefined" || typeof (navigator as Navigator & { requestMIDIAccess?: () => Promise<MIDIAccess> }).requestMIDIAccess !== "function") {
    return { supported: false, inputs: [], disconnect: () => {} };
  }
  const access = await (navigator as Navigator & { requestMIDIAccess: () => Promise<MIDIAccess> }).requestMIDIAccess();
  const names: string[] = [];
  const handlers: Array<{ input: MIDIInput; fn: (e: MIDIMessageEvent) => void }> = [];

  access.inputs.forEach((input) => {
    names.push(input.name || input.id);
    const fn = (e: MIDIMessageEvent) => {
      if (!e.data || e.data.length < 3) return;
      const status = e.data[0]! & 0xf0;
      const note = e.data[1]!;
      const vel = e.data[2]!;
      if (status === 0x90 && vel > 0) onNoteOn(note, vel);
    };
    input.addEventListener("midimessage", fn as EventListener);
    handlers.push({ input, fn });
  });

  return {
    supported: true,
    inputs: names,
    disconnect: () => {
      handlers.forEach(({ input, fn }) => input.removeEventListener("midimessage", fn as EventListener));
    },
  };
}
