/**
 * SM-2 Spaced Repetition scheduler & local practice progress store.
 */

export interface Sm2Card {
  id: string;
  deck: "intervals" | "chords" | "ragas" | "progressions";
  prompt: string;
  answer: string;
  hint?: string;
  repetitions: number;
  intervalDays: number;
  easeFactor: number; // >= 1.3
  dueAt: number; // epoch ms
  lastReviewedAt?: number;
}

export interface PracticeLogEntry {
  date: string; // YYYY-MM-DD
  minutes: number;
  drillsCompleted: number;
  accuracyPct: number;
}

export interface PracticeGoal {
  dailyMinutes: number;
  weeklyDays: number;
}

const CARDS_KEY = "chordlab.sm2.cards.v1";
const LOG_KEY = "chordlab.practice.log.v1";
const GOAL_KEY = "chordlab.practice.goal.v1";
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Pure SM-2 update step.
 * @param quality 0 (complete blackout) .. 5 (perfect instant recall)
 */
export function reviewSm2Card(card: Sm2Card, quality: 0 | 1 | 2 | 3 | 4 | 5, now = Date.now()): Sm2Card {
  const q = Math.max(0, Math.min(5, quality));
  let repetitions = card.repetitions;
  let intervalDays = card.intervalDays;
  let easeFactor = card.easeFactor;

  if (q < 3) {
    repetitions = 0;
    intervalDays = 1;
  } else {
    if (repetitions === 0) intervalDays = 1;
    else if (repetitions === 1) intervalDays = 6;
    else intervalDays = Math.max(1, Math.round(intervalDays * easeFactor));
    repetitions += 1;
  }

  easeFactor = Number(
    Math.max(1.3, easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))).toFixed(2),
  );

  return {
    ...card,
    repetitions,
    intervalDays,
    easeFactor,
    dueAt: now + intervalDays * DAY_MS,
    lastReviewedAt: now,
  };
}

export const DEFAULT_SM2_CARDS: Sm2Card[] = [
  { id: "iv-p5", deck: "intervals", prompt: "7 semitones above root", answer: "Perfect 5th (P5)", repetitions: 0, intervalDays: 1, easeFactor: 2.5, dueAt: 0 },
  { id: "iv-m3", deck: "intervals", prompt: "3 semitones above root", answer: "Minor 3rd (m3)", repetitions: 0, intervalDays: 1, easeFactor: 2.5, dueAt: 0 },
  { id: "iv-M3", deck: "intervals", prompt: "4 semitones above root", answer: "Major 3rd (M3)", repetitions: 0, intervalDays: 1, easeFactor: 2.5, dueAt: 0 },
  { id: "iv-tt", deck: "intervals", prompt: "6 semitones above root", answer: "Tritone (#4 / b5)", repetitions: 0, intervalDays: 1, easeFactor: 2.5, dueAt: 0 },
  { id: "iv-m7", deck: "intervals", prompt: "10 semitones above root", answer: "Minor 7th (m7)", repetitions: 0, intervalDays: 1, easeFactor: 2.5, dueAt: 0 },
  { id: "ch-dom7", deck: "chords", prompt: "1 – 3 – 5 – b7", answer: "Dominant 7th (7)", repetitions: 0, intervalDays: 1, easeFactor: 2.5, dueAt: 0 },
  { id: "ch-hdim", deck: "chords", prompt: "1 – b3 – b5 – b7", answer: "Half-diminished (m7b5)", repetitions: 0, intervalDays: 1, easeFactor: 2.5, dueAt: 0 },
  { id: "ch-maj7", deck: "chords", prompt: "1 – 3 – 5 – 7", answer: "Major 7th (maj7)", repetitions: 0, intervalDays: 1, easeFactor: 2.5, dueAt: 0 },
  { id: "rg-yaman", deck: "ragas", prompt: "S R G M# P D N (Kalyan thaat)", answer: "Raga Yaman / Mechakalyani", repetitions: 0, intervalDays: 1, easeFactor: 2.5, dueAt: 0 },
  { id: "rg-bhairav", deck: "ragas", prompt: "S r G m P d N (dawn raga)", answer: "Raga Bhairav / Mayamalavagowla", repetitions: 0, intervalDays: 1, easeFactor: 2.5, dueAt: 0 },
  { id: "rg-mohanam", deck: "ragas", prompt: "S R2 G3 P D2 S (pentatonic)", answer: "Raga Mohanam / Bhupali", repetitions: 0, intervalDays: 1, easeFactor: 2.5, dueAt: 0 },
  { id: "pr-251", deck: "progressions", prompt: "Dm7 → G7 → Cmaj7 (in C)", answer: "ii7 – V7 – Imaj7", repetitions: 0, intervalDays: 1, easeFactor: 2.5, dueAt: 0 },
];

export function loadSm2Cards(): Sm2Card[] {
  if (typeof window === "undefined") return DEFAULT_SM2_CARDS;
  try {
    const raw = localStorage.getItem(CARDS_KEY);
    if (!raw) return DEFAULT_SM2_CARDS;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length ? (parsed as Sm2Card[]) : DEFAULT_SM2_CARDS;
  } catch {
    return DEFAULT_SM2_CARDS;
  }
}

export function saveSm2Cards(cards: Sm2Card[]): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(CARDS_KEY, JSON.stringify(cards));
}

export function loadPracticeLog(): PracticeLogEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(LOG_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as PracticeLogEntry[]) : [];
  } catch {
    return [];
  }
}

export function savePracticeLog(entries: PracticeLogEntry[]): void {
  if (typeof window === "undefined") return;
  const trimmed = [...entries].sort((a, b) => a.date.localeCompare(b.date)).slice(-90);
  localStorage.setItem(LOG_KEY, JSON.stringify(trimmed));
}

export function recordPracticeSession(minutes: number, drillsCompleted: number, accuracyPct: number): PracticeLogEntry[] {
  const today = new Date().toISOString().slice(0, 10);
  const log = loadPracticeLog();
  const idx = log.findIndex((e) => e.date === today);
  if (idx >= 0) {
    const cur = log[idx]!;
    const totalDrills = cur.drillsCompleted + drillsCompleted;
    const weightedAcc = totalDrills > 0
      ? Math.round((cur.accuracyPct * cur.drillsCompleted + accuracyPct * drillsCompleted) / totalDrills)
      : Math.round(accuracyPct);
    log[idx] = {
      date: today,
      minutes: Math.round((cur.minutes + minutes) * 10) / 10,
      drillsCompleted: totalDrills,
      accuracyPct: weightedAcc,
    };
  } else {
    log.push({ date: today, minutes: Math.round(minutes * 10) / 10, drillsCompleted, accuracyPct: Math.round(accuracyPct) });
  }
  const trimmed = log.sort((a, b) => a.date.localeCompare(b.date)).slice(-90);
  if (typeof window !== "undefined") localStorage.setItem(LOG_KEY, JSON.stringify(trimmed));
  return trimmed;
}

export function loadPracticeGoal(): PracticeGoal {
  if (typeof window === "undefined") return { dailyMinutes: 20, weeklyDays: 5 };
  try {
    const raw = localStorage.getItem(GOAL_KEY);
    if (!raw) return { dailyMinutes: 20, weeklyDays: 5 };
    const p = JSON.parse(raw) as Partial<PracticeGoal>;
    return {
      dailyMinutes: typeof p.dailyMinutes === "number" ? Math.max(5, Math.min(180, p.dailyMinutes)) : 20,
      weeklyDays: typeof p.weeklyDays === "number" ? Math.max(1, Math.min(7, p.weeklyDays)) : 5,
    };
  } catch {
    return { dailyMinutes: 20, weeklyDays: 5 };
  }
}

export function savePracticeGoal(goal: PracticeGoal): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(GOAL_KEY, JSON.stringify(goal));
}
