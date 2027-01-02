import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Award,
  BookOpen,
  CheckCircle2,
  Circle,
  Ear,
  Flame,
  GraduationCap,
  Play,
  RotateCcw,
  Target,
  TrendingUp,
  Volume2,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  loadPracticeGoal,
  loadPracticeLog,
  loadSm2Cards,
  recordPracticeSession,
  reviewSm2Card,
  savePracticeGoal,
  saveSm2Cards,
  type PracticeGoal,
  type PracticeLogEntry,
  type Sm2Card,
} from "@/lib/sm2";

export const Route = createFileRoute("/learn")({
  head: () => ({
    meta: [
      { title: "Learning Hub — Ear Training, Lessons & SM-2 — ChordLab" },
      {
        name: "description",
        content:
          "Interactive ear training, structured guitar/keys/Indian classical lessons, SM-2 spaced repetition flashcards, and practice progress charts.",
      },
    ],
  }),
  component: LearnPage,
});

type Tab = "ear" | "lessons" | "srs" | "progress";
type DrillMode = "intervals" | "chords" | "progressions" | "ragas";

interface DrillItem {
  id: string;
  label: string;
  hint: string;
  notes: number[]; // MIDI sequence or simultaneous chord
  simultaneous?: boolean;
}

const INTERVAL_DRILLS: DrillItem[] = [
  { id: "m2", label: "Minor 2nd", hint: "Jaws tension (1 st)", notes: [60, 61] },
  { id: "M2", label: "Major 2nd", hint: "Happy Birthday start (2 st)", notes: [60, 62] },
  { id: "m3", label: "Minor 3rd", hint: "Sad/blues step (3 st)", notes: [60, 63] },
  { id: "M3", label: "Major 3rd", hint: "Bright triad third (4 st)", notes: [60, 64] },
  { id: "P4", label: "Perfect 4th", hint: "Here Comes the Bride (5 st)", notes: [60, 65] },
  { id: "TT", label: "Tritone", hint: "Simpsons / b5 pull (6 st)", notes: [60, 66] },
  { id: "P5", label: "Perfect 5th", hint: "Star Wars power (7 st)", notes: [60, 67] },
  { id: "m6", label: "Minor 6th", hint: "Romantic leap (8 st)", notes: [60, 68] },
  { id: "M6", label: "Major 6th", hint: "My Bonnie (9 st)", notes: [60, 69] },
  { id: "m7", label: "Minor 7th", hint: "Dominant tension (10 st)", notes: [60, 70] },
  { id: "M7", label: "Major 7th", hint: "Leading tone lift (11 st)", notes: [60, 71] },
  { id: "P8", label: "Octave", hint: "Somewhere Over the Rainbow (12 st)", notes: [60, 72] },
];

const CHORD_DRILLS: DrillItem[] = [
  { id: "maj", label: "Major", hint: "1 – 3 – 5", notes: [60, 64, 67], simultaneous: true },
  { id: "min", label: "Minor", hint: "1 – b3 – 5", notes: [60, 63, 67], simultaneous: true },
  { id: "dim", label: "Diminished", hint: "1 – b3 – b5", notes: [60, 63, 66], simultaneous: true },
  { id: "aug", label: "Augmented", hint: "1 – 3 – #5", notes: [60, 64, 68], simultaneous: true },
  { id: "sus4", label: "Sus4", hint: "1 – 4 – 5", notes: [60, 65, 67], simultaneous: true },
  { id: "maj7", label: "Major 7th", hint: "1 – 3 – 5 – 7", notes: [60, 64, 67, 71], simultaneous: true },
  { id: "dom7", label: "Dominant 7th", hint: "1 – 3 – 5 – b7", notes: [60, 64, 67, 70], simultaneous: true },
  { id: "m7", label: "Minor 7th", hint: "1 – b3 – 5 – b7", notes: [60, 63, 67, 70], simultaneous: true },
];

const PROG_DRILLS: DrillItem[] = [
  { id: "1451", label: "I – IV – V – I", hint: "Classic cadence", notes: [60, 65, 67, 60] },
  { id: "1564", label: "I – V – vi – IV", hint: "Modern pop loop", notes: [60, 67, 69, 65] },
  { id: "251", label: "ii – V – I", hint: "Jazz turnaround", notes: [62, 67, 60] },
  { id: "1645", label: "I – vi – IV – V", hint: "50s ballad / romantic", notes: [60, 69, 65, 67] },
];

const RAGA_DRILLS: DrillItem[] = [
  { id: "yaman", label: "Yaman / Mechakalyani", hint: "Lydian #4 (S R G M# P D N)", notes: [60, 62, 64, 66, 67, 69, 71, 72] },
  { id: "mohanam", label: "Mohanam / Bhupali", hint: "Major pentatonic (S R G P D)", notes: [60, 62, 64, 67, 69, 72] },
  { id: "bhairav", label: "Bhairav / Mayamalavagowla", hint: "Dawn b2, b6 (S r G m P d N)", notes: [60, 61, 64, 65, 67, 68, 71, 72] },
  { id: "kafi", label: "Kafi / Kharaharapriya", hint: "Dorian feel (S R g m P D n)", notes: [60, 62, 63, 65, 67, 69, 70, 72] },
];

const DRILL_SETS: Record<DrillMode, DrillItem[]> = {
  intervals: INTERVAL_DRILLS,
  chords: CHORD_DRILLS,
  progressions: PROG_DRILLS,
  ragas: RAGA_DRILLS,
};

interface LessonTrack {
  id: string;
  title: string;
  level: string;
  description: string;
  lessons: { id: string; title: string; summary: string; drill: string }[];
}

const LESSON_TRACKS: LessonTrack[] = [
  {
    id: "beginner",
    title: "Beginner Guitar & Keys",
    level: "Foundation",
    description: "Open triads, clean strumming, root movement, and locking to the downbeat.",
    lessons: [
      { id: "b1", title: "Open Major & Minor Shapes", summary: "Memorize C, G, D, E, A, Em, Am, Dm and pivot fingers for smooth changes.", drill: "Change between G–D–Em–C at 72 BPM for 2 minutes." },
      { id: "b2", title: "Capo & Transposition Thinking", summary: "Match any singer's vocal range without re-learning barre shapes.", drill: "Play a song in Eb using Capo 3 C-shapes." },
      { id: "b3", title: "Meter & Downbeats (3/4, 4/4, 6/8)", summary: "Hear beat 1 gravity before layering syncopated strums.", drill: "Tap along with metronome accents in Song Studio." },
    ],
  },
  {
    id: "harmony",
    title: "Intermediate Harmony",
    level: "Chords",
    description: "7th extensions, guide-tone voice leading, and functional substitutions.",
    lessons: [
      { id: "h1", title: "Guide Tones (3rd & 7th)", summary: "Every ii–V–I hinges on moving a single half-step between 7ths and 3rds.", drill: "Play only 3rd + 7th of Dm7–G7–Cmaj7 in Compose." },
      { id: "h2", title: "Secondary Dominants", summary: "Drop V7/target before any diatonic chord for instant forward lift.", drill: "Insert E7 before Am in a C major ballad." },
      { id: "h3", title: "Tritone Substitutions", summary: "Replace G7 with Db7 — identical B/F tritone, chromatic bass resolution.", drill: "Compare G7→C vs Db7→C inside Reharmonize." },
    ],
  },
  {
    id: "indian",
    title: "Indian Classical Chords & Ragas",
    level: "Cross-Tradition",
    description: "Bridge Bhatkhande thaats and Venkatamakhin Melakartas with modern chord voicings.",
    lessons: [
      { id: "i1", title: "Yaman / Kalyani Harmony", summary: "Build Lydian maj7#11 beds over Tanpura drone Sa–Pa.", drill: "Improvise over C–D/C–Bm7–Em with #4 emphasis." },
      { id: "i2", title: "Mayamalavagowla / Bhairav", summary: "Harmonize b2 and b6 gamakas with pedal-bass major & minor triads.", drill: "Hold Sa pedal and alternate I and bII major triads." },
      { id: "i3", title: "Kollywood & Bollywood Mediant Shifts", summary: "Why I–bIII–IV and i–bVII–bVI–V hit so cinematically.", drill: "Generate Bollywood & Kollywood progressions in Compose." },
    ],
  },
  {
    id: "improv",
    title: "Improvisation Foundations",
    level: "Lead",
    description: "Target chord tones on strong beats, phrase with space, and resolve motifs.",
    lessons: [
      { id: "im1", title: "Chord-Tone Landing", summary: "Start or finish each phrase on root, 3rd, 5th, or 7th of the bar.", drill: "Open Improv Studio and trace highlighted guide tones." },
      { id: "im2", title: "Call & Response Phrasing", summary: "Keep motifs 2–4 notes short, breathe for a full bar, then answer.", drill: "Practice 2-bar phrases against the Teental/Adi groove." },
      { id: "im3", title: "Timing & Pitch Review", summary: "Record short takes and inspect cent error and beat offset honestly.", drill: "Use Improv Solo Recorder to hit >80% in-scale accuracy." },
    ],
  },
];

const LESSONS_KEY = "chordlab.lessons.done.v1";

function loadCompletedLessons(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(LESSONS_KEY);
    const p: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(p) ? (p as string[]) : [];
  } catch {
    return [];
  }
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function LearnPage() {
  const [tab, setTab] = useState<Tab>("ear");
  const audioCtxRef = useRef<AudioContext | null>(null);

  // Ear training state
  const [drillMode, setDrillMode] = useState<DrillMode>("intervals");
  const [rootOffset, setRootOffset] = useState(0);
  const [question, setQuestion] = useState<DrillItem>(() => INTERVAL_DRILLS[6]!);
  const [picked, setPicked] = useState<string | null>(null);
  const [streak, setStreak] = useState(0);
  const [sessionStats, setSessionStats] = useState({ right: 0, total: 0 });

  // Lessons state
  const [completed, setCompleted] = useState<string[]>(() => loadCompletedLessons());

  // SM-2 state
  const [cards, setCards] = useState<Sm2Card[]>(() => loadSm2Cards());
  const [showAnswer, setShowAnswer] = useState(false);

  // Progress state
  const [log, setLog] = useState<PracticeLogEntry[]>(() => loadPracticeLog());
  const [goal, setGoal] = useState<PracticeGoal>(() => loadPracticeGoal());

  useEffect(() => {
    setCards(loadSm2Cards());
    setLog(loadPracticeLog());
    setGoal(loadPracticeGoal());
    setCompleted(loadCompletedLessons());
  }, []);

  useEffect(() => {
    return () => {
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  function ensureAudio(): AudioContext | null {
    if (typeof window === "undefined") return null;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!audioCtxRef.current) audioCtxRef.current = new Ctor();
    if (audioCtxRef.current.state === "suspended") void audioCtxRef.current.resume();
    return audioCtxRef.current;
  }

  function playDrill(item: DrillItem, transpose = rootOffset) {
    const ctx = ensureAudio();
    if (!ctx) {
      toast.error("Web Audio is unavailable on this browser.");
      return;
    }
    const now = ctx.currentTime + 0.03;
    const step = item.simultaneous ? 0 : 0.34;
    const dur = item.simultaneous ? 1.25 : 0.55;

    item.notes.forEach((m, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = midiToHz(m + transpose);
      const t0 = now + idx * step;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(item.simultaneous ? 0.14 : 0.2, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.04);
    });
  }

  function nextQuestion(mode = drillMode) {
    const pool = DRILL_SETS[mode];
    const nextItem = pool[Math.floor(Math.random() * pool.length)]!;
    const randShift = Math.floor(Math.random() * 8) - 3; // vary root slightly for real ear training
    setRootOffset(randShift);
    setQuestion(nextItem);
    setPicked(null);
    playDrill(nextItem, randShift);
  }

  function handleAnswer(option: DrillItem) {
    if (picked) return;
    setPicked(option.id);
    const ok = option.id === question.id;
    const total = sessionStats.total + 1;
    const right = sessionStats.right + (ok ? 1 : 0);
    setSessionStats({ right, total });
    setStreak(ok ? streak + 1 : 0);
    const updated = recordPracticeSession(0.5, 1, ok ? 100 : 0);
    setLog(updated);
    if (ok) toast.success(`Correct! ${question.label}`);
    else toast.error(`That was ${question.label} (${question.hint})`);
  }

  function toggleLesson(id: string) {
    const next = completed.includes(id)
      ? completed.filter((x) => x !== id)
      : [...completed, id];
    setCompleted(next);
    try {
      localStorage.setItem(LESSONS_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
    if (!completed.includes(id)) {
      setLog(recordPracticeSession(5, 1, 100));
      toast.success("Lesson marked complete (+5m logged)");
    }
  }

  const dueCards = useMemo(() => {
    const now = Date.now();
    return [...cards].sort((a, b) => a.dueAt - b.dueAt).filter((c) => c.dueAt <= now);
  }, [cards]);

  const activeCard = dueCards[0] ?? null;

  function gradeCard(quality: 1 | 3 | 4 | 5) {
    if (!activeCard) return;
    const updatedCard = reviewSm2Card(activeCard, quality);
    const nextCards = cards.map((c) => (c.id === updatedCard.id ? updatedCard : c));
    setCards(nextCards);
    saveSm2Cards(nextCards);
    setShowAnswer(false);
    setLog(recordPracticeSession(0.5, 1, quality >= 3 ? 100 : 0));
    toast.success(`Next review in ${updatedCard.intervalDays} day(s)`);
  }

  function resetAllCards() {
    const reset = cards.map((c) => ({ ...c, repetitions: 0, intervalDays: 1, easeFactor: 2.5, dueAt: 0 }));
    setCards(reset);
    saveSm2Cards(reset);
    setShowAnswer(false);
    toast.success("All flashcards queued for review.");
  }

  const chartData = useMemo(() => {
    const byDate = new Map(log.map((e) => [e.date, e]));
    const days: { day: string; minutes: number; accuracy: number; drills: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86_400_000);
      const iso = d.toISOString().slice(0, 10);
      const entry = byDate.get(iso);
      days.push({
        day: iso.slice(5),
        minutes: entry?.minutes ?? 0,
        accuracy: entry?.accuracyPct ?? 0,
        drills: entry?.drillsCompleted ?? 0,
      });
    }
    return days;
  }, [log]);

  const totalMinutes = useMemo(() => Math.round(log.reduce((s, e) => s + e.minutes, 0)), [log]);
  const totalDrills = useMemo(() => log.reduce((s, e) => s + e.drillsCompleted, 0), [log]);
  const activeDaysLast7 = useMemo(
    () => chartData.slice(-7).filter((d) => d.minutes > 0 || d.drills > 0).length,
    [chartData],
  );
  const todayMinutes = chartData[chartData.length - 1]?.minutes ?? 0;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pt-6 pb-12 space-y-6">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
            Learning Hub
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight">
            Train Your Ear, Theory &amp; Recall
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Real Web Audio drills, structured Western &amp; Indian lessons, SM-2 flashcards, and progress analytics.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs font-mono">
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-3 py-1 text-primary">
            <Flame className="size-3.5" /> {streak} streak
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-3 py-1 text-muted-foreground">
            <Award className="size-3.5" /> {dueCards.length} due
          </span>
        </div>
      </header>

      {/* Tabs */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {([
          { id: "ear", label: "Ear Training", Icon: Ear },
          { id: "lessons", label: "Lessons", Icon: BookOpen },
          { id: "srs", label: "SM-2 Deck", Icon: GraduationCap },
          { id: "progress", label: "Progress", Icon: TrendingUp },
        ] as const).map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium transition ${
              tab === id
                ? "border-primary bg-primary/15 text-primary"
                : "border-white/10 bg-card/60 text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icon className="size-4" />
            {label}
          </button>
        ))}
      </div>

      {tab === "ear" && (
        <section className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
          <div className="panel p-5 space-y-5">
            <div className="flex flex-wrap gap-2">
              {(["intervals", "chords", "progressions", "ragas"] as const).map((m) => (
                <Button
                  key={m}
                  size="sm"
                  variant={drillMode === m ? "default" : "secondary"}
                  onClick={() => {
                    setDrillMode(m);
                    nextQuestion(m);
                  }}
                >
                  {m[0]!.toUpperCase() + m.slice(1)}
                </Button>
              ))}
            </div>

            <div className="rounded-xl bg-surface-2 p-5 text-center space-y-4">
              <p className="text-xs uppercase tracking-widest text-muted-foreground">
                Listen carefully and identify the {drillMode.slice(0, -1)}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <Button onClick={() => playDrill(question)} className="gap-2">
                  <Volume2 className="size-4" /> Replay Sound
                </Button>
                <Button variant="outline" onClick={() => nextQuestion()} className="gap-2">
                  <Play className="size-4" /> Next Question
                </Button>
              </div>
              {picked && (
                <p
                  className={`text-sm font-semibold ${
                    picked === question.id ? "text-emerald-400" : "text-red-400"
                  }`}
                >
                  {picked === question.id ? "Spot on!" : `Answer: ${question.label}`} —{" "}
                  <span className="font-normal text-muted-foreground">{question.hint}</span>
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {DRILL_SETS[drillMode].map((opt) => {
                const isCorrect = picked && opt.id === question.id;
                const isWrong = picked === opt.id && opt.id !== question.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={Boolean(picked)}
                    onClick={() => handleAnswer(opt)}
                    className={`rounded-xl border px-3 py-3 text-left text-sm transition ${
                      isCorrect
                        ? "border-emerald-500 bg-emerald-500/20 text-emerald-200"
                        : isWrong
                          ? "border-red-500 bg-red-500/20 text-red-200"
                          : "border-white/10 bg-background/60 hover:border-primary/60"
                    }`}
                  >
                    <p className="font-semibold">{opt.label}</p>
                    {picked && <p className="mt-0.5 text-[11px] text-muted-foreground">{opt.hint}</p>}
                  </button>
                );
              })}
            </div>
          </div>

          <aside className="panel p-5 space-y-4">
            <h2 className="text-sm font-semibold">Session Scorecard</h2>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-surface-2 p-3">
                <p className="font-mono text-2xl font-bold text-primary">
                  {sessionStats.total
                    ? `${Math.round((sessionStats.right / sessionStats.total) * 100)}%`
                    : "—"}
                </p>
                <p className="text-[11px] text-muted-foreground">Accuracy</p>
              </div>
              <div className="rounded-lg bg-surface-2 p-3">
                <p className="font-mono text-2xl font-bold">{sessionStats.total}</p>
                <p className="text-[11px] text-muted-foreground">Answered</p>
              </div>
              <div className="rounded-lg bg-surface-2 p-3">
                <p className="font-mono text-2xl font-bold text-emerald-400">{streak}</p>
                <p className="text-[11px] text-muted-foreground">Streak</p>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Each round randomizes the starting pitch slightly so you train relative interval and
              chord color recognition rather than memorizing a single fixed key.
            </p>
          </aside>
        </section>
      )}

      {tab === "lessons" && (
        <section className="grid gap-4 md:grid-cols-2">
          {LESSON_TRACKS.map((track) => {
            const doneCount = track.lessons.filter((l) => completed.includes(l.id)).length;
            return (
              <div key={track.id} className="panel p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="rounded bg-primary/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
                      {track.level}
                    </span>
                    <h2 className="mt-2 text-lg font-semibold">{track.title}</h2>
                    <p className="mt-1 text-xs text-muted-foreground">{track.description}</p>
                  </div>
                  <span className="font-mono text-xs text-muted-foreground">
                    {doneCount}/{track.lessons.length}
                  </span>
                </div>
                <div className="space-y-2">
                  {track.lessons.map((l) => {
                    const done = completed.includes(l.id);
                    return (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => toggleLesson(l.id)}
                        className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition ${
                          done
                            ? "border-emerald-500/40 bg-emerald-500/10"
                            : "border-white/10 bg-background/50 hover:border-primary/40"
                        }`}
                      >
                        {done ? (
                          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-400" />
                        ) : (
                          <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{l.title}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">{l.summary}</p>
                          <p className="mt-1 font-mono text-[11px] text-primary">
                            Drill: {l.drill}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {tab === "srs" && (
        <section className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
          <div className="panel p-6 space-y-5">
            {activeCard ? (
              <>
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="rounded bg-surface-2 px-2 py-0.5 uppercase tracking-wider">
                    {activeCard.deck}
                  </span>
                  <span className="font-mono">
                    {dueCards.length} card(s) due · EF {activeCard.easeFactor.toFixed(2)}
                  </span>
                </div>
                <div className="rounded-xl bg-surface-2 p-8 text-center space-y-3">
                  <p className="text-xs uppercase tracking-widest text-muted-foreground">Prompt</p>
                  <p className="text-xl sm:text-2xl font-semibold">{activeCard.prompt}</p>
                  {showAnswer && (
                    <div className="border-t border-white/10 pt-4">
                      <p className="text-xs uppercase tracking-widest text-primary">Answer</p>
                      <p className="mt-1 text-lg font-bold text-primary">{activeCard.answer}</p>
                    </div>
                  )}
                </div>
                {!showAnswer ? (
                  <Button className="w-full" onClick={() => setShowAnswer(true)}>
                    Show Answer
                  </Button>
                ) : (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <Button variant="outline" className="border-red-500/40 text-red-400" onClick={() => gradeCard(1)}>
                      Again (1d)
                    </Button>
                    <Button variant="outline" className="border-amber-500/40 text-amber-300" onClick={() => gradeCard(3)}>
                      Hard
                    </Button>
                    <Button variant="secondary" onClick={() => gradeCard(4)}>
                      Good
                    </Button>
                    <Button onClick={() => gradeCard(5)}>
                      Easy
                    </Button>
                  </div>
                )}
              </>
            ) : (
              <div className="py-10 text-center space-y-3">
                <CheckCircle2 className="mx-auto size-10 text-emerald-400" />
                <h2 className="text-lg font-semibold">All caught up for today!</h2>
                <p className="text-sm text-muted-foreground">
                  SM-2 has scheduled every card based on your recall ease factor.
                </p>
                <Button variant="outline" onClick={resetAllCards} className="gap-2">
                  <RotateCcw className="size-4" /> Review All Again
                </Button>
              </div>
            )}
          </div>

          <aside className="panel p-5 space-y-3">
            <h2 className="text-sm font-semibold">Deck Overview ({cards.length} cards)</h2>
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {cards.map((c) => (
                <div key={c.id} className="flex items-center justify-between rounded-lg bg-surface-2 px-3 py-2 text-xs">
                  <span className="truncate pr-2">{c.prompt}</span>
                  <span className="shrink-0 font-mono text-muted-foreground">
                    {c.dueAt <= Date.now() ? "DUE" : `${c.intervalDays}d`}
                  </span>
                </div>
              ))}
            </div>
          </aside>
        </section>
      )}

      {tab === "progress" && (
        <section className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="panel p-4">
              <p className="text-xs text-muted-foreground">Today</p>
              <p className="mt-1 font-mono text-2xl font-bold text-primary">
                {todayMinutes.toFixed(1)}m
              </p>
              <p className="text-[11px] text-muted-foreground">Goal: {goal.dailyMinutes}m</p>
            </div>
            <div className="panel p-4">
              <p className="text-xs text-muted-foreground">Weekly Days</p>
              <p className="mt-1 font-mono text-2xl font-bold">
                {activeDaysLast7}/{goal.weeklyDays}
              </p>
              <p className="text-[11px] text-muted-foreground">Last 7 days</p>
            </div>
            <div className="panel p-4">
              <p className="text-xs text-muted-foreground">Total Logged</p>
              <p className="mt-1 font-mono text-2xl font-bold">{totalMinutes}m</p>
              <p className="text-[11px] text-muted-foreground">All time</p>
            </div>
            <div className="panel p-4">
              <p className="text-xs text-muted-foreground">Drills Completed</p>
              <p className="mt-1 font-mono text-2xl font-bold text-emerald-400">{totalDrills}</p>
              <p className="text-[11px] text-muted-foreground">Ear + SRS + Lessons</p>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="panel p-5 space-y-3">
              <h2 className="text-sm font-semibold">Practice Minutes (Last 14 Days)</h2>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                    <XAxis dataKey="day" tick={{ fontSize: 11, fill: "#9ca3af" }} />
                    <YAxis tick={{ fontSize: 11, fill: "#9ca3af" }} />
                    <Tooltip
                      contentStyle={{ background: "#1b1e26", border: "1px solid #333845", borderRadius: 8 }}
                    />
                    <Bar dataKey="minutes" fill="#eeb64a" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="panel p-5 space-y-3">
              <h2 className="text-sm font-semibold">Accuracy Trend (%)</h2>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                    <XAxis dataKey="day" tick={{ fontSize: 11, fill: "#9ca3af" }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: "#9ca3af" }} />
                    <Tooltip
                      contentStyle={{ background: "#1b1e26", border: "1px solid #333845", borderRadius: 8 }}
                    />
                    <Line type="monotone" dataKey="accuracy" stroke="#4bbdb4" strokeWidth={2.5} dot={{ r: 3 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="panel p-5">
            <div className="flex items-center gap-2 text-sm font-semibold mb-3">
              <Target className="size-4 text-primary" /> Practice Plan Targets
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label className="text-xs text-muted-foreground">Daily Minutes</Label>
                <Input
                  type="number"
                  min={5}
                  max={180}
                  value={goal.dailyMinutes}
                  onChange={(e) => setGoal((g) => ({ ...g, dailyMinutes: Number(e.target.value) || 20 }))}
                  className="mt-1"
                />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">Weekly Days</Label>
                <Input
                  type="number"
                  min={1}
                  max={7}
                  value={goal.weeklyDays}
                  onChange={(e) => setGoal((g) => ({ ...g, weeklyDays: Number(e.target.value) || 5 }))}
                  className="mt-1"
                />
              </div>
              <div className="flex items-end">
                <Button
                  className="w-full"
                  onClick={() => {
                    savePracticeGoal(goal);
                    toast.success("Practice targets saved");
                  }}
                >
                  Save Targets
                </Button>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
