/**
 * Zero-paid-API Web Audio backing track & Tanpura/Shruti drone generator.
 * Supports Western grooves AND Indian classical tala cycles (Teental, Adi, Rupak, Jhaptal)
 * plus automatic tempo-ramp practice training (+BPM every N bars).
 */

export type BackingStyle = "pop" | "rock" | "jazz" | "blues" | "teental" | "adi" | "rupak" | "jhaptal";

export interface TalaPattern {
  id: BackingStyle;
  name: string;
  beatsPerCycle: number;
  samIndex: number; // main downbeat
  tali: number[]; // clap accents
  khali: number[]; // wave/soft beats
  description: string;
}

export const TALA_PATTERNS: Record<"teental" | "adi" | "rupak" | "jhaptal", TalaPattern> = {
  teental: {
    id: "teental",
    name: "Teental (16 beats)",
    beatsPerCycle: 16,
    samIndex: 0,
    tali: [0, 4, 12],
    khali: [8],
    description: "4+4+4+4 Hindustani classic cycle (Sam on 1, Tali 5/13, Khali 9).",
  },
  adi: {
    id: "adi",
    name: "Adi Tala (8 beats)",
    beatsPerCycle: 8,
    samIndex: 0,
    tali: [0, 4, 6],
    khali: [],
    description: "4+2+2 foundational Carnatic cycle (Chatusra Jati Triputa).",
  },
  rupak: {
    id: "rupak",
    name: "Rupak (7 beats)",
    beatsPerCycle: 7,
    samIndex: 0,
    tali: [3, 5],
    khali: [0],
    description: "3+2+2 graceful asymmetric Hindustani cycle (Khali on beat 1).",
  },
  jhaptal: {
    id: "jhaptal",
    name: "Jhaptal (10 beats)",
    beatsPerCycle: 10,
    samIndex: 0,
    tali: [0, 2, 7],
    khali: [5],
    description: "2+3+2+3 classic Hindustani 10-beat cycle.",
  },
};

export interface BackingConfig {
  style: BackingStyle;
  bpm: number;
  rootPc: number; // 0..11 (Sa or key root)
  droneEnabled: boolean;
  droneFifth: "pa" | "ma"; // Pa (7 st) or Ma (5 st) Tanpura string
  swing: number; // 0..0.35
  rampBpmStep: number; // 0 = off, else +BPM every rampEveryBars
  rampEveryBars: number;
}

export class BackingEngine {
  private ctx: AudioContext | null = null;
  private timer: number | null = null;
  private droneGain: GainNode | null = null;
  private droneOscs: OscillatorNode[] = [];
  private beatIndex = 0;
  private barCount = 0;
  private currentBpm = 100;
  private config: BackingConfig;
  private running = false;
  onBeat?: (beatInCycle: number, cycleLength: number, bpm: number) => void;

  constructor(initial: BackingConfig) {
    this.config = { ...initial };
    this.currentBpm = initial.bpm;
  }

  private ensureCtx(): AudioContext {
    if (!this.ctx || this.ctx.state === "closed") {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  updateConfig(patch: Partial<BackingConfig>) {
    const prevDrone = this.config.droneEnabled;
    const prevRoot = this.config.rootPc;
    const prevFifth = this.config.droneFifth;
    this.config = { ...this.config, ...patch };
    if (patch.bpm !== undefined) this.currentBpm = patch.bpm;

    if (this.running) {
      if (
        prevDrone !== this.config.droneEnabled ||
        prevRoot !== this.config.rootPc ||
        prevFifth !== this.config.droneFifth
      ) {
        this.stopDrone();
        if (this.config.droneEnabled) this.startDrone();
      }
    }
  }

  private startDrone() {
    const ctx = this.ensureCtx();
    this.stopDrone();
    const rootMidi = 48 + (((this.config.rootPc % 12) + 12) % 12); // C3..B3 Sa
    const saHz = 440 * Math.pow(2, (rootMidi - 69) / 12);
    const fifthIv = this.config.droneFifth === "ma" ? 5 : 7;
    const fifthHz = saHz * Math.pow(2, fifthIv / 12) * 0.5; // lower Pa/Ma string
    const lowSaHz = saHz * 0.5;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.11, ctx.currentTime + 0.6);

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(1400, ctx.currentTime);
    filter.Q.setValueAtTime(2.5, ctx.currentTime);

    gain.connect(filter);
    filter.connect(ctx.destination);
    this.droneGain = gain;

    const partials: [number, OscillatorType, number][] = [
      [lowSaHz, "sawtooth", 0.35],
      [fifthHz, "triangle", 0.25],
      [saHz, "sawtooth", 0.28],
      [saHz * 1.003, "triangle", 0.14], // subtle Tanpura jawari shimmer
    ];
    for (const [freq, type, vol] of partials) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      g.gain.setValueAtTime(vol, ctx.currentTime);
      osc.connect(g);
      g.connect(gain);
      osc.start();
      this.droneOscs.push(osc);
    }
  }

  private stopDrone() {
    for (const osc of this.droneOscs) {
      try {
        osc.stop();
      } catch {
        // already stopped
      }
    }
    this.droneOscs = [];
    this.droneGain?.disconnect();
    this.droneGain = null;
  }

  private triggerDrum(type: "kick" | "snare" | "hat" | "bayan" | "dayan", when: number, gainVal: number) {
    const ctx = this.ensureCtx();
    if (type === "kick" || type === "bayan") {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      const f0 = type === "bayan" ? 115 : 140;
      const f1 = type === "bayan" ? 68 : 42;
      osc.frequency.setValueAtTime(f0, when);
      osc.frequency.exponentialRampToValueAtTime(f1, when + 0.09);
      g.gain.setValueAtTime(gainVal, when);
      g.gain.exponentialRampToValueAtTime(0.0001, when + (type === "bayan" ? 0.36 : 0.24));
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(when);
      osc.stop(when + 0.4);
    } else if (type === "dayan") {
      // Tuned tabla / mridangam treble stroke matched to Sa root
      const rootMidi = 48 + (((this.config.rootPc % 12) + 12) % 12);
      const hz = 440 * Math.pow(2, (rootMidi - 69) / 12) * 2;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(hz, when);
      osc.frequency.exponentialRampToValueAtTime(hz * 0.96, when + 0.14);
      g.gain.setValueAtTime(gainVal * 0.6, when);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 0.18);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(when);
      osc.stop(when + 0.2);
    } else {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type === "hat" ? "square" : "triangle";
      osc.frequency.setValueAtTime(type === "hat" ? 4200 : 210, when);
      g.gain.setValueAtTime(gainVal * (type === "hat" ? 0.14 : 0.32), when);
      g.gain.exponentialRampToValueAtTime(0.0001, when + (type === "hat" ? 0.04 : 0.12));
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(when);
      osc.stop(when + 0.14);
    }
  }

  private scheduleBeat() {
    if (!this.running) return;
    const ctx = this.ensureCtx();
    const when = ctx.currentTime + 0.02;
    const st = this.config.style;
    const isTala = st === "teental" || st === "adi" || st === "rupak" || st === "jhaptal";
    const cycleLen = isTala ? TALA_PATTERNS[st].beatsPerCycle : 4;
    const beatInCycle = this.beatIndex % cycleLen;

    if (isTala) {
      const tala = TALA_PATTERNS[st];
      if (beatInCycle === tala.samIndex) {
        this.triggerDrum("bayan", when, 0.45);
        this.triggerDrum("dayan", when, 0.38);
      } else if (tala.tali.includes(beatInCycle)) {
        this.triggerDrum("dayan", when, 0.32);
      } else if (tala.khali.includes(beatInCycle)) {
        this.triggerDrum("hat", when, 0.35);
      } else {
        this.triggerDrum("dayan", when, 0.16);
      }
    } else if (st === "rock" || st === "pop") {
      if (beatInCycle === 0 || beatInCycle === 2) this.triggerDrum("kick", when, 0.42);
      if (beatInCycle === 1 || beatInCycle === 3) this.triggerDrum("snare", when, 0.35);
      this.triggerDrum("hat", when, 0.25);
    } else {
      // jazz / blues walking pulse
      this.triggerDrum("hat", when, beatInCycle % 2 === 1 ? 0.35 : 0.2);
      if (beatInCycle === 0) this.triggerDrum("kick", when, 0.3);
      if (beatInCycle === 2 && st === "blues") this.triggerDrum("snare", when, 0.22);
    }

    this.onBeat?.(beatInCycle, cycleLen, this.currentBpm);
    this.beatIndex += 1;

    if (beatInCycle === cycleLen - 1) {
      this.barCount += 1;
      if (this.config.rampBpmStep > 0 && this.barCount % Math.max(1, this.config.rampEveryBars) === 0) {
        this.currentBpm = Math.min(200, this.currentBpm + this.config.rampBpmStep);
      }
    }

    const baseMs = (60 / Math.max(40, this.currentBpm)) * 1000;
    const swingFactor = beatInCycle % 2 === 0 ? 1 + this.config.swing * 0.4 : 1 - this.config.swing * 0.4;
    this.timer = window.setTimeout(() => this.scheduleBeat(), Math.max(150, baseMs * swingFactor));
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.beatIndex = 0;
    this.barCount = 0;
    this.currentBpm = this.config.bpm;
    if (this.config.droneEnabled) this.startDrone();
    this.scheduleBeat();
  }

  stop() {
    this.running = false;
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.stopDrone();
  }

  destroy() {
    this.stop();
    if (this.ctx && this.ctx.state !== "closed") {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
