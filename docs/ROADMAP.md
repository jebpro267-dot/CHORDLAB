# ChordLab — Master Product Roadmap

**Date:** 2027-01-02  
**Baseline:** `57ecfdc` (~30.3k real source lines; see [`docs/AUDIT.md`](AUDIT.md))  
**Target:** Commercial-grade musician workstation (~100k+ lines organically via real features, verified theory/raga databases, benchmarks, and comprehensive test suites — zero padding or duplication).

> **Execution Rule:** Stop for explicit user approval after each phase. Build every feature end-to-end with error states and tests; back up and migrate existing user data safely (never silently reset); verify on an Android emulator or device after each feature, commit, and update this roadmap.

---

## Phase 0 — Audit & Architecture Plan *(Complete — Approved)*
- **Deliverables:** [`docs/AUDIT.md`](AUDIT.md), [`docs/ROADMAP.md`](ROADMAP.md)
- **Code changes:** None (strictly read-only).
- **Exit gate:** Approved by user — Phase 1 executed below.

---

## Phase 1 — Security, Stability, Test Foundation & Dead-Code Cleanup *(Complete — Committed `0028d62`)*

**Goal:** Eliminate every critical/high security vulnerability, fix severe playback/audio bugs, lock in existing behavior with automated tests, and prepare clean modular boundaries before adding major new features.

### 1.1 Secrets, Credentials & Authentication Overhaul
- [x] Remove all hardcoded passwords/usernames (`"jebin"` / default password) from `backend/main.py`, `backend/test_all_endpoints.py`, `src/components/AuthScreen.tsx`, `src/admin.tsx`, and `src/routes/settings.tsx`.
- [x] Stop storing plaintext passwords in `localStorage`; scrub legacy `chordlab-saved-password`, `chordlab_admin_password`, and `chordlab_admin_username` keys on boot without touching user songs/audio.
- [x] Fix `backend/main.py` `_account_for_token()` so `_initialize_auth_database()` runs **once at startup (`lifespan`)**, fixing both the **420k-iteration PBKDF2 DoS per request** and the **admin password-revert bug**.
- [x] Add **expiring, revocable sessions** (`sessions.expires_at`, 7d user / 12h admin TTL), revoke sessions on password/role change, unify case-insensitive username lookup & single-session policy for admins across `/api/auth/login` and `/api/admin/login`, require strict `Authorization: Bearer <token>` prefix, and enforce consistent `min_length=8` password policy.
- [x] Mitigate login timing enumeration (dummy PBKDF2 when account missing).
- [x] Remove guest bypass from `require_user` (`401` on protected routes) and provide explicit client-side **Offline Mode** (`continueOffline()`) without fabricating a server-authenticated account.
- [x] Enforce `require_admin` on **every** `/api/admin/*` route (verified by automated matrix test) and gate `/api/separate*`, `/api/transcribe*`, `/api/analyze-link`, `/api/download-audio`, and `/api/audio-file/*` with authenticated ownership checks (`owner_id`) + 128-bit job IDs (`secrets.token_hex(16)`).
- [x] Keep API keys strictly server-side; move Gemini key from URL query `?key=` to `x-goog-api-key` header; sanitize HTTP error responses.

### 1.2 Transport, Environment, CORS, Android & Docker Hardening
- [x] Replace hardcoded `trycloudflare.com` and LAN IP defaults in `src/lib/backend.ts` and `src/admin.tsx` with `VITE_BACKEND_URL` / validated runtime override (`validateBackendUrl`); remove `"onrender.com"` from `DEAD_LEGACY_HOSTS`.
- [x] **Require `https://` in release builds** (loopback allowed for local dev); remove blind cross-host Bearer-token fallback retries.
- [x] Enforce `CORS_ORIGINS` allowlist in `backend/main.py`; remove wildcard `allow_origins=["*"]` and unconditional `Access-Control-Allow-Private-Network: true`.
- [x] Android hardening:
  - [x] Set `android:usesCleartextTraffic="false"` in `AndroidManifest.xml` (debug-only `src/debug/res/xml/network_security_config.xml` + `src/debug/AndroidManifest.xml` allow cleartext for `localhost`/`127.0.0.1`/`10.0.2.2` only in debug builds).
  - [x] Set `android:allowBackup="false"` and drop deprecated `requestLegacyExternalStorage="true"`.
  - [x] Fix `MainActivity.java` `onPermissionRequest` to validate origin AND grant `RESOURCE_AUDIO_CAPTURE` only; request `RECORD_AUDIO` just-in-time on mic tap; drop `MODIFY_AUDIO_SETTINGS` from runtime request; narrow `file_paths.xml`.
  - [x] Configure release ProGuard (`proguard-android-optimize.txt`, `minifyEnabled true`, Capacitor keep rules in `proguard-rules.pro`, signing env var docs).
- [x] Docker & web hardening:
  - [x] Update `.dockerignore` (exclude `.env*`, `*.apk`, `scripts/cloudflared.exe`, `backend/data/*.sqlite3*`, caches, models, backups, tests, docs).
  - [x] Add non-root `USER chordlab` in `Dockerfile`, bound `torch`/`torchaudio` (`>=2.2,<3`), fix Linux `ffmpeg.exe` copy bug across `audio_lyrics.py` and `scripts/demucs_cpu.py`.
  - [x] Replace `new Function()` in `src/lib/real-instruments.ts` with safe regex extraction; validate CSS hex colors/radius/app name in `app-settings.tsx`; add CSP `<meta>` in `index.html` and `admin/index.html`; disallow `/admin/` in `public/robots.txt`; set `start-server.sh` default `WORKERS:-1`.

### 1.3 Rate Limiting, File Validation, Job Queue & Stability
- [x] Add sliding-window rate limiter (`backend/core/rate_limit.py`) for login/register/admin-login, analysis, stem separation, link import, and transcription (`429` + `Retry-After`).
- [x] Add SSRF protection on `/api/analyze-link` & `/api/download-audio` (`HttpUrl`, strict YouTube/Spotify allowlist, remove `"nocheckcertificate": True`, pre-probe duration before downloading).
- [x] Add magic-byte audio validation + `max_length` caps + max duration guard on `stem_engine._decode_stereo_44k` (`MAX_SEPARATION_DURATION_SECONDS=900`).
- [x] Move job tracking & ZIP artifacts to disk-backed `DiskJobStore` (`backend/core/jobs.py`) with bounded `ThreadPoolExecutor(max_workers=2)` and safe TTL pruning.
- [x] Add automatic size/age pruning for `AUDIO_CACHE_DIR`; enable SQLite WAL mode + `_db()` context manager; move blocking `read_bytes()` off the event loop via `run_in_threadpool`.

### 1.4 Serious Bug Fixes & Data-Safe Storage Layer
- [x] Fix flat-note `.toUpperCase()` → `C` bug in `src/lib/real-instruments.ts` (`normalizeFlatNoteName`) & `src/lib/daw-audio.ts` (`noteToFrequency`).
- [x] Fix `StudioPanel.tsx` / `studio.ts` count-in initialization, cancelable `countInTimer`, `gain` disconnect on reload, `recomputeDuration()`, and playback position sync with `song.$id.tsx`.
- [x] Fix `ChordSheetView.tsx` `playKey` (respects `transpose` + `useFlats`), transposed active chord readout in `song.$id.tsx`, and stale `audioUrl` reset on song `id` change.
- [x] Fix `tuner.tsx` shared `AudioContext` + unmount mic guards in `tuner.tsx`, `live.tsx`, and `analyze.tsx`.
- [x] Fix `create.tsx` Stop/Pause silencing scheduled notes, Rewind stale closure, VU meter closure (`isRecordingRef`), mic track release on Stop, multi-bar WAV drum export loop, and replaced hardcoded `C-G-Am-F` Save Song stub with real `analyzeAudioBuffer` analysis.
- [x] Fix `settings.tsx` (removed cleartext admin creds, gated Open Admin card strictly to authenticated admins, validated backup JSON imports, replaced fake static System Info with live `/health` probe, removed dead `samplerate` pref, wired `chime`/`engine`/`language`/`romanize`).
- [x] Fix `audio-store.ts` (cached singleton IDB connection + explicit error propagation) and `storage.ts` (`v2` envelope with non-destructive `v1` backup snapshot at `chordlab.songs.backup.v1`, runtime validation, `QuotaExceededError` handling, `crypto.randomUUID()`, cross-tab `subscribeSongs()`).
- [x] Fix `chordmini.ts` (`duration` → `start + duration`, `res.ok` check), `export.ts` (wrapped-line page-overflow check), `audio_lyrics.py` (preserve bilingual English words, allow 2 repeated chorus lines), `lyrics_model.py` (dedup fix), `chord_model.py` (`@lru_cache` keyed by resolved path).
- [x] Remove dead `_dsp_separate_stems` & `_separate_audio` from `backend/main.py` (187 lines) and 204 unreachable lines from `src/lib/daw-audio.ts`.
- [x] Standardize tooling: `pytest` backend suite (`17/17` passed), `vitest` + `@testing-library/react` frontend suite (`20/20` passed), fixed `ExampleInstrumentedTest.java`, fixed `eslint.config.js` ignores & unused-vars, added `vitest.config.ts`, `package.json` scripts (`test`, `typecheck`, `format:check`), and `.github/workflows/ci.yml`.
- [ ] *Deferred cleanly to avoid risk before Phase 2:* Full router extraction of remaining `backend/main.py` endpoints into `backend/routers/*` (core modules `backend/core/{config,security,rate_limit,jobs}.py` are extracted cleanly), moving `src/lib/tanglish-lexicon.json` into `backend/data/`, and pruning 37 unused shadcn `src/components/ui/*` wrappers / unused npm packages (`recharts` retained for Phase 4).

### Affected Files (Phase 1)
- **Backend:** `backend/main.py` → split into `backend/core/*`, `backend/routers/*`; `backend/stem_engine.py`, `backend/audio_lyrics.py`, `backend/chord_model.py`, `backend/stem_model.py`, `backend/lyrics_model.py`, `backend/translit_model.py`, `backend/test_all_endpoints.py`, `backend/requirements*.txt`, `scripts/demucs_cpu.py`, `backend/tests/*` (new).
- **Frontend:** `src/lib/{auth,backend,app-settings,storage,audio-store,prefs,real-instruments,daw-audio,studio,chordmini,sheet,export,separate,lyrics-fetch.functions}.ts(x)`, `src/components/{AuthScreen,StudioPanel,ChordSheetView,WelcomeScreen}.tsx`, `src/routes/{__root,analyze,create,live,settings,song.$id,tuner}.tsx`, `src/admin.tsx`, `src/**/__tests__/*` (new).
- **Native / Infra:** `android/app/src/main/AndroidManifest.xml`, `android/app/src/main/java/app/chordlab/mobile/MainActivity.java`, `android/app/src/main/res/xml/{network_security_config,file_paths}.xml`, `android/app/build.gradle`, `android/app/proguard-rules.pro`, `android/app/src/androidTest/.../ExampleInstrumentedTest.java`, `Dockerfile`, `.dockerignore`, `docker-compose.yml`, `render.yaml`, `.env.example`, `public/robots.txt`, `index.html`, `eslint.config.js`, `tsconfig.json`, `package.json`, `.github/workflows/ci.yml` (new).

### Risks & Mitigations
- *Risk:* Tightening auth breaks existing signed-in mobile sessions / guest offline usage.  
  *Mitigation:* Support explicit **Local Offline Mode** (on-device analysis + local library without server account) separate from authenticated API calls; show clear re-login prompt on `401` while keeping **100% of local songs/audio untouched**.
- *Risk:* Splitting `backend/main.py` introduces route regressions.  
  *Mitigation:* Write contract tests against current route paths *before* splitting, then run identical suite after each router extraction.
- *Risk:* Android `usesCleartextTraffic="false"` breaks local Wi-Fi dev testing.  
  *Mitigation:* Keep cleartext allowed **only** in debug buildType via `src/debug/res/xml/network_security_config.xml`; enforce HTTPS strictly in release builds.

### Verification (Phase 1)
- `pytest` covering auth, expiring/revoked tokens, PBKDF2-once startup, admin RBAC matrix (401/403 for unauth/user on every `/api/admin/*`), rate limiting (`429`), SSRF rejection, magic-byte upload rejection, duration-bomb rejection, job ownership, and cache hits.
- `vitest` covering `storage` migration + backup safety, `backend` URL validation + no cross-host Bearer retry, `chords`/`instruments`/`chordmini`/`sheet`, `real-instruments`/`daw-audio` flat-note parsing, and `AuthScreen`/`admin` never writing passwords to `localStorage`.
- `npx tsc --noEmit`, `npm run lint`, `npm run build`, Docker image build (`whoami` ≠ `root`, no `.sqlite3`/`cloudflared.exe` in image).
- Android emulator/device smoke test: install debug + release-configured APK, verify login, offline mode, mic permission prompt timing, song load/migration preserving existing library data.

---

## Phase 2 — Accuracy, Benchmark Suite & Interactive Editing *(Complete — Committed `c736fe1`)*

**Goal:** Measure ChordLab honestly on real labeled songs, fix every DSP/ML accuracy flaw, improve downbeat/section detection, and give musicians a complete editor with undo/redo and version history.

### 2.1 Honest Real-World Benchmark Harness (`backend/benchmarks/`)
- [x] Fixed train/test leakage via persisted deterministic song-level split manifests (`backend/benchmarks/splits/*.json`) and track-level splitting in `backend/train_stem_model.py`.
- [x] Fixed `evaluate_accuracy.py` Master model evaluation (`language="master"` direct) and atomic merge in `backend/data/evaluation_metrics.json`.
- [x] Built full MIREX metrics suite (`backend/benchmarks/metrics.py`: Root, MajMin/CSR, Thirds, Triads, Sevenths, MIREX, Key weighted, Beat/Downbeat/Section F1, BPM exact & octave-tolerant) + CLI importer (`backend/benchmarks/importer.py`) for user-supplied `.lab`, `.jams`, and `.json` real recordings (recorded separately in `real_world_custom_mirex`).
- [x] Published honest leak-free baseline report in [`docs/BENCHMARKS.md`](BENCHMARKS.md).

### 2.2 Chord, Key, Tempo, Downbeat & Section Detection Upgrades
- [x] **Frontend `src/lib/audio-analysis.ts`**: precomputed 12-bit pitch-class masks (no hot-loop `Set` allocations), Pearson correlation in `keyFromChords`, fixed `.includes("m")` minor-quality bug in `buildTransitionMatrix`, replaced unit-norm silence gate with true pre-normalized RMS dB gate, re-enabled recurrence-plot + temporal smoothing, and emitted `downbeats`.
- [x] **Backend `backend/analysis/structure.py`, `chord_model.py`, `main.py`**: fixed `dim`/`aug`/`sus` triad mapping in `_estimate_key_and_beats`, added 3/4 · 4/4 · 6/8 meter + downbeat phase tracking, added Foote checkerboard novelty song-section segmentation (`Intro`/`Verse`/`Chorus`/`Bridge`/`Outro`), added BPM-adaptive `MIN_CHORD_DURATION`, and propagated `downbeats`/`sections` through `chordmini.ts` and analysis cache.
- [x] **Sheet alignment & offline Indic PDF**: fixed `serverInstrumental` consumption, restricted `(...)` section regex to known section words, replaced char-set `lyricMatchScore` with token Dice + Levenshtein similarity, fixed ordinal fret labels (`1st/2nd/3rd`), used `analysis.sections` in instrumental sheets, switched `ChordSheetView` to **word-anchored CSS `inline-grid`** for Tamil/Devanagari lines, and bundled SIL-OFL `NotoSansTamil-Regular.ttf` & `NotoSansDevanagari-Regular.ttf` into `public/fonts/` for offline Unicode jsPDF export (`src/lib/export.ts`).

### 2.3 Interactive Song Editor with Undo/Redo & Version History
- [x] Built immutable undo/redo command stack (`src/features/editor/history.ts`, `Ctrl/Cmd+Z` + `Ctrl/Cmd+Shift+Z`, 50-step cap).
- [x] Built version history manager (`src/lib/revisions.ts`) with locked read-only **Original AI analysis** baseline, named snapshots, automatic pre-restore backups, deletion guard, and structured `diffSongs()` summaries.
- [x] Built integrated **Edit Sheet** drawer inside `/song/$id` (`src/features/editor/SongEditor.tsx`) with 4 tabs: **Chords** (root/quality/slash bass, nudge ±0.1s, split, delete, add @ playhead, bulk transpose, click-to-seek), **Timing** (BPM + Tap Tempo, 3/4·4/4·6/8 meter, key/mode, beat-grid offset ±10/50ms, sections editor), **Lyrics** (raw + romanized, quick section tags, live Tap-to-Sync timestamping), and **History** (locked baseline, snapshots, diffs, safe restore).

### Affected Files (Phase 2)
- `backend/benchmarks/*` (new), `backend/evaluate_accuracy.py`, `backend/train_chord_model.py`, `backend/train_stem_model.py`, `backend/chord_model.py`, `backend/audio_lyrics.py`, `backend/lyrics_model.py`, `backend/analysis/` (downbeat + section segmenter modules, new).
- `src/lib/{audio-analysis,audio-worker,chordmini,chords,instruments,sheet,export,storage}.ts`
- `src/features/editor/*` (new), `src/components/ChordSheetView.tsx`, `src/routes/song.$id.tsx`, `src/routes/analyze.tsx`.

### Verification (Phase 2)
- Run benchmark suite and record honest before/after MIREX table in `docs/BENCHMARKS.md` (zero leaked splits!).
- Unit tests for meter/downbeat/section detector, Indic word alignment, Unicode PDF generation (render sample Tamil + Hindi PDF and inspect text extraction/pixels), editor command stack (undo/redo/snapshot/restore invariants).
- Android emulator/device check: edit chords, nudge timing, tap-sync lyrics, undo/redo, close & reopen app, confirm edits + original AI revision persist safely.

---

## Phase 3 — Improvisation Studio & A–Z Model Upgrades *(Code Complete — CPU Retrain Running, Awaiting Approval)*

**Goal:** Transform ChordLab into an interactive improvisation coach for Western, Hindustani, and Carnatic musicians, and upgrade every ML training/inference pipeline A–Z.

### 3.1 Music Theory Engine (`src/lib/theory/`)
- [x] `scales.ts`: 18 chord-scale types (diatonic modes, melodic/harmonic minor, pentatonics, blues, symmetric, bebop), chord-to-scale matcher, and arpeggio builder.
- [x] `guide-tones.ts`: chord roles (root/3rd/5th/7th/tensions/avoid), smooth guide-tone voice-leading resolver (`G7 → C` / `Cmaj7`), and major/minor functional Roman numeral analyzer.
- [x] `ragas/hindustani.ts`: 10 canonical Bhatkhande thaats + 15 core Hindustani ragas (`aro`, `avaro`, `thaat`, `vadi`/`samvadi`, `prahar`, `pakad`, compatible chords, Bhatkhande citation).
- [x] `ragas/carnatic.ts`: verified 72-Melakarta Venkatamakhin generator (`melakartaIntervals(1..72)`) + 16 core Carnatic janya ragas (citations to Venkatamakhin / Subbarama Dikshitar).
- [x] `ragas/index.ts`: unified chord/key-to-raga matcher across both traditions.

### 3.2 Playback-Synced Visualizers & UI
- [x] `src/components/improvisation/FretboardView.tsx`: interactive Guitar/Bass/Ukulele fretboard (right/left-handed, capo offset, root/guide/chord/scale/next-target color coding, swara labels, tap-to-audition).
- [x] `src/components/improvisation/PianoRollView.tsx`: 2-octave interactive piano with matching color coding, swara labels & tap-to-play.
- [x] `src/components/improvisation/ImprovisationStudio.tsx`, `src/routes/improv.tsx`, `src/components/BottomNav.tsx`, and synced integration inside `src/routes/song.$id.tsx`.

### 3.3 Lick Library, Backing Tracks & Solo Feedback
- [x] `src/lib/theory/licks.ts`: 16 curated transposable licks (Blues, Rock, Jazz ii–V–I, Neo-Soul, Pop, Hindustani & Carnatic swara phrases) with Web Audio call playback.
- [x] `src/lib/theory/backing.ts`: zero-paid-API backing looper (Pop, Rock, Jazz, Blues, **Teental 16**, **Adi 8**, **Rupak 7**, **Jhaptal 10**), Tanpura/Shruti drone (`Pa`/`Ma`), swing, and tempo-ramp trainer.
- [x] `src/lib/solo-feedback.ts`: YIN pitch + RMS onset solo analyzer (`% in-scale`, `% chord tones`, `±cents`, `ms pocket timing`, coaching tips), latency offset slider (`-150..+150 ms`), and IndexedDB solo take persistence.

### 3.4 A–Z Model Pipeline Upgrades
- [x] **ACR (`backend/train_chord_model.py`)**: 24-bin CQT+Bass CRNN + `SpatialDropout2D` + **Multi-Head Self-Attention** + `LayerNormalization`, leak-free persisted split manifests (`acr_{lang,master}_v1.json`), atomic `.tmp.keras` save.
- [x] **Stem Classifier (`backend/train_stem_model.py`)**: leak-free track-level split (`stems_v1.json`) + `BatchNormalization` + `SpatialDropout2D` + SpecAugment-lite noise + atomic save.
- [x] **Transliteration (`backend/train_translit_model.py`)**: upgraded encoder to **Bidirectional GRU + Attention Seq2Seq**, 150-word exact + CER evaluation, atomic save.
- [x] **Lyrics LM (`backend/train_lyrics_model.py`, `backend/lyrics_model.py`)**: `LayerNormalization` + `EarlyStopping(val_loss)` + LR decay + **top-p nucleus sampling** + atomic save.
- [x] **Whisper STT (`backend/audio_lyrics.py`)**: overlapping 240s chunk transcription up to 15 min (no more 6-min truncation) + configurable `WHISPER_BEAM_SIZE` (default `2`).
- [x] **Orchestrator (`backend/train_all_models.py`)**: full end-to-end training & metrics runner (CPU retrain running in background).

### Affected Files (Phase 3)
- `src/lib/theory/*` (scales, arpeggios, guide-tones, functional-harmony, ragas/hindustani, ragas/carnatic, licks, backing-gen — new).
- `src/lib/solo-feedback.ts`, `src/lib/latency-cal.ts` (new).
- `src/components/improvisation/{FretboardView,PianoRollView,RagaExplorer,LickBrowser,CallResponse,SoloAnalyzer,BackingControls}.tsx` (new).
- `src/routes/improv.tsx` (new) + integrated tab inside `src/routes/song.$id.tsx` + `BottomNav.tsx` update.

### Verification (Phase 3)
- Unit tests verifying **every** scale formula, chord-scale match, guide-tone resolution, lick transposition, and **every single Hindustani/Carnatic raga's aro/avaro/swaras/parent scale** against documented references.
- Unit tests for solo pitch/timing scorer using synthetic slightly-sharp/slightly-late audio fixtures (exact deterministic cent/ms error assertions).
- Android emulator/device check: verify 60 FPS smooth fretboard/piano sync alongside stem playback, audio-mic latency calibration, and Tanpura/backing loop stability without buffer underruns.

---

## Phase 4 — Learning, Creation, MIDI/MusicXML, Cloud Sync & Polish

**Goal:** Deliver a complete musician ecosystem — structured learning, advanced songwriting tools, DAW completion, industry-standard formats, multi-device sync, full accessibility, and tablet/desktop layouts.

### 4.1 Learning Hub (`src/features/learn/`)
- **Ear Training**: interactive drills for intervals, chord qualities (maj/min/dim/aug/sus/7ths), inversions, chord progressions (I-IV-V-vi, ii-V-I, modal cadences), key/mode identification, raga recognition, rhythm dictation, and pitch matching.
- **Structured Lessons**: progressive tracks (Beginner Guitar/Keys, Intermediate Harmony, Indian Classical Chords & Ragas, Improvisation Foundations) with embedded interactive diagrams & audio quizzes.
- **Spaced Repetition (SM-2)**: flashcard queue scheduling weak intervals, chords, licks, and ragas automatically based on accuracy & response speed.
- **Practice Plans & Progress Charts**: weekly goals, streak tracking, BPM mastery logs, timed practice sessions, interactive charts (re-enable `recharts` when used here — zero dead deps!).

### 4.2 Harmony & Composition Tools + DAW Upgrade
- **Reharmonization Engine**: suggest diatonic substitutions, tritone subs, secondary dominants, modal interchange/borrowed chords, passing diminished chords, pedal points, and line clichés — preview A/B live with smooth **voice-leading cost scoring** (minimizes total semitone motion across piano/guitar voices).
- **Progression Generator**: generate customizable chord progressions by genre (Pop, Rock, Jazz, Gospel, Worship, Bollywood, Kollywood, Neo-Soul, Blues), key, mode/raga, mood, tension curve, and length; send directly to Song Editor or Create Music DAW.
- **Create Music Studio DAW Completion** (`src/routes/create.tsx` split into `src/features/daw/*`):
  - Full project persistence in IndexedDB + undo/redo + multiple song projects.
  - Real working Metronome/Count-In, per-track Pan, live `BiquadFilterNode` EQ + `ConvolverNode` reverb, clip drag/trim/split/delete, real multi-pitch piano roll editor, dynamic Smart Chord key selector, working MPC hotkeys (`1–4, Q–R`), real chords saved on "Save Song", full multi-bar WAV export, responsive mobile layout (collapsible track drawer).

### 4.3 MIDI, MusicXML, Setlists & Performance Mode
- **MIDI Support**: Web MIDI API input (play chords/scales/DAW/ear-training drills from hardware keyboards, with fallback message on unsupported browsers/WebViews) + **Standard MIDI File (`.mid`) export** (chords, melody, drums, tempo/key/time-sig meta events).
- **MusicXML & ChordPro Export**: standards-compliant `.musicxml` (importable in MuseScore/Finale/Dorico/Sibelius) and `.cho` / ChordPro export alongside fixed Unicode PDF/PNG/TXT exports.
- **Setlists & Live Performance Mode** (`src/routes/setlists.tsx`, `src/routes/perform.$id.tsx`):
  - Build gig setlists with custom per-gig key/capo/notes, reorder drag-and-drop, total duration calculator, print gig pack PDF.
  - Full-screen distraction-free stage mode: high-contrast dark theme, keep-screen-awake (Wake Lock API), big legible chords, auto-scroll synced to song BPM or foot-pedal Bluetooth PageUp/Down / Arrow keys, quick transpose, seamless next-song transition.

### 4.4 Cloud Sync, Offline PWA, Accessibility & Tablet/Desktop Layouts
- **Cloud Sync & Backup**: opt-in encrypted/authenticated sync endpoints (`/api/sync/*` with conflict resolution, cursor pagination, ETag/revision numbers) + full **export/import archive (`.chordlab.zip`)** containing validated songs JSON, edit history, practice stats, setlists, **AND audio blobs/stems**. *(Ask user before choosing any paid object-storage service like S3/R2!)*
- **Sharing**: read-only share links (token-scoped, revocable, expiring — never exposes full library or editable state) + QR code handoff.
- **Offline Support / PWA**: `vite-plugin-pwa` / Service Worker caching app shell, fonts, and chord DB; self-host fonts & safe JSON soundfont subset (no external CDN requirement!). Clear online/offline indicator and queued upload/sync retry.
- **Accessibility (WCAG 2.1 AA)**: re-enable pinch-zoom (`index.html`, `__root.tsx`), full `aria-label`/landmark/modal focus-trap coverage, ≥44×44px touch targets everywhere, keyboard-navigable chord diagrams/fretboards/DAW, screen-reader chord announcements, verified color contrast, `prefers-reduced-motion` support.
- **Tablet & Desktop Adaptive Layouts**: remove narrow `max-w-lg` lock across routes — add responsive 2-column/3-column layouts (`md:`/`lg:`/`xl:`), persistent sidebar rail on desktop, split chord-sheet + fretboard/piano view on tablets, collapsible DAW inspector.

### Affected Files (Phase 4)
- `src/features/{learn,compose,daw,sync,setlists}/*` (new), `src/lib/{midi,musicxml,chordpro,sm2,reharmonize,sync-client}.ts` (new).
- `src/routes/{learn,compose,setlists,perform.$id,song.$id,create,settings,__root}.tsx`, `src/components/*`.
- `backend/routers/{sync,share}.py` + SQLite schema migrations (`alembic` or versioned migration runner — new).
- `vite.config.ts` (PWA plugin + self-hosted assets), `public/manifest.webmanifest`.

### Verification (Phase 4)
- Unit tests for SM-2 scheduler, ear-training generators, voice-leading scorer, MIDI binary round-trip validator, MusicXML XSD/schema validation, ChordPro parser/emitter, sync conflict resolution, `.chordlab.zip` backup/restore migration.
- Playwright E2E tests across mobile (`375×812`), tablet (`768×1024`), and desktop (`1440×900`) viewports + axe-core WCAG 2.1 AA automated audit.
- Android emulator/device verification: offline airplane-mode launch + playback, Wake Lock in Performance Mode, hardware Bluetooth pedal / key navigation, full backup → wipe → restore round-trip preserving 100% of songs/audio/history.

---

## Global Principles & Non-Negotiables
- **Zero paid services or framework swaps** without asking the user first.
- **Zero placeholders, fake metrics, or dead buttons** — every visible control works end-to-end with error states and tests.
- **Data safety first**: every storage/SQLite schema change ships with a reversible backup + tested migration.
- **Honest metrics**: never train/eval on overlapping windows or random splits; always report synthetic vs real-world scores separately.
- **Git hygiene**: commit & verify cleanly after each feature; never commit `.env`, secrets, `backend/data/`, or `*.apk`.
