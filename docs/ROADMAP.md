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

## Phase 1 — Security, Stability, Test Foundation & Dead-Code Cleanup *(Complete — Awaiting Approval)*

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

## Phase 2 — Accuracy, Benchmark Suite & Interactive Editing

**Goal:** Measure ChordLab honestly on real labeled songs, fix every DSP/ML accuracy flaw, improve downbeat/section detection, and give musicians a complete editor with undo/redo and version history.

### 2.1 Honest Real-World Benchmark Harness (`backend/benchmarks/`)
- Fix train/test leakage in `backend/evaluate_accuracy.py` (shared deterministic song-level split manifests saved under `backend/benchmarks/splits/`) and `backend/train_stem_model.py` (split by track, never by overlapping window).
- Fix `evaluate_accuracy.py` Master model bug (`chord_model.keras` directly) and metrics-file clobbering (atomic merge per section).
- Curate a legally clean, versioned evaluation set of **real audio + ground-truth annotations** (chord, root, key, BPM, downbeat, section boundaries, lyrics WER/CER) — e.g., user-supplied personal recordings, openly licensed Creative Commons tracks, or public datasets (retry GuitarSet/Isophonics/McGill Billboard only via sanctioned accessible mirrors; never bypass blocks). Report **MIREX metrics**: Root, MajMin, Mirex, Thirds, Triads, Sevenths, CSR, Key weighted score, Beat F1 / CMLt, Downbeat F1, Section boundary F1.
- Track regression baselines in CI (fail on >1% drop against synthetic + small licensed fixtures).

### 2.2 Chord, Key, Tempo, Downbeat & Section Detection Upgrades
- **Frontend `src/lib/audio-analysis.ts`**:
  - Resample input to 22.05 kHz before FFT (fixes 48 kHz bass resolution).
  - Re-enable & tune `recurrenceSmooth()` + `temporalSmooth()` (or replace with beat-synchronous CQT + self-similarity matrix smoothing).
  - Fix L2-normalized silence gate (measure pre-normalized RMS dB energy).
  - Replace dot-product key estimators (`keyFromChords`, `chordmini.ts`) with Pearson correlation / KS+Temperley+Sha'ath ensemble; fix `.includes("m")` transition bug; fix `mMaj7`, `dim`, `aug`, `sus`, slash-bass preservation.
  - Optimize JS HPSS and eliminate hot-loop `Set` allocations (consider Web Worker offload so UI never blocks!).
- **Backend `backend/chord_model.py` & `main.py`**:
  - Fix `dim`/`aug`/`sus` triad mapping in `_estimate_key_and_beats` and eliminate hardcoded `timeSignature: 4` (add 3/4, 4/4, 6/8 meter & **downbeat phase tracking** using bass/kick accent periodicity).
  - Add **structural song-section segmentation** (novelty curve on beat-synchronous MFCC + chroma self-similarity matrix → auto-labels `[Intro]`, `[Verse]`, `[Chorus]`, `[Bridge]`, `[Interlude]`, `[Outro]`).
  - Add real-time adaptive `MIN_CHORD_DURATION` scaled by detected BPM (stop swallowing fast half-bar passing chords!).
  - Replace flat-vs-sharp mismatch in fallback chroma analyzer; add Viterbi smoothing there too.
  - Fix `_load_model` cache key (resolved path, not alias); remove redundant `win_chroma` computation.
  - Improve `chord_model` training: support fine-tuning on real annotated recordings alongside augmented corpus; add slash-chord / bass-inversion output (`C/E`, `G/B`) and `m7b5`/`add9`/`6`/`9` qualities where supported by real data.
  - Fix `audio_lyrics.py`: optional `beam_size` quality preset (`fast` vs `accurate`), allow legitimate bilingual English tokens inside Hindi/Tamil lyrics, preserve legitimate repeated chorus lines, chunk long tracks (>6 min) instead of silently truncating.
  - Upgrade `sheet.ts`: actually consume `serverInstrumental`, fix `BRACKET_SECTION_RE`, anchor `romanLines` per line object, replace char-set `lyricMatchScore` with token edit-distance/LCS, fix `"1st/2nd/3rd fret"`, embed Unicode Indic font (e.g. Noto Sans Tamil/Devanagari) in `export.ts` PDF and switch `ChordSheetView` to **CSS Grid / word-anchored flex layout** so Indic scripts align perfectly!
  - Fix `lyrics_model.py` / `train_lyrics_model.py` or clearly replace with validated corpus + real early stopping (or mark creative generator beta).

### 2.3 Interactive Song Editor with Undo/Redo & Version History
- Build `src/features/editor/` with full immutable command stack (`Undo` / `Redo`, keyboard `Ctrl+Z` / `Ctrl+Shift+Z`, multi-step grouping):
  - **Chord Editor**: tap any chord to change root/quality/bass, add/split/delete chord segments on a beat-snapped timeline, nudge boundaries ±1 beat / ±50 ms, bulk transpose/simplify/capo re-spell, copy-paste bar progressions.
  - **Timing & Structure Editor**: tap-to-set BPM/downbeat, nudge beat grid offset, edit time signature, rename/merge/split song sections (`Intro`/`Verse`/`Chorus`/`Bridge`/`Outro`), mark instrumental gaps.
  - **Lyrics & Transliteration Editor**: inline edit original + romanized lines side-by-side, tap-to-sync timestamps while audio plays, word-level drag adjustment, split/merge lines.
  - **Version History**: snapshot checkpoints (`original AI output` locked read-only + auto-saved milestones + named user snapshots), diff viewer showing chord/lyric changes, one-tap restore (never destroys current draft — creates a new snapshot!).
  - Persist edits + history cleanly in versioned IndexedDB/schema (`SongRevision` table).

### Affected Files (Phase 2)
- `backend/benchmarks/*` (new), `backend/evaluate_accuracy.py`, `backend/train_chord_model.py`, `backend/train_stem_model.py`, `backend/chord_model.py`, `backend/audio_lyrics.py`, `backend/lyrics_model.py`, `backend/analysis/` (downbeat + section segmenter modules, new).
- `src/lib/{audio-analysis,audio-worker,chordmini,chords,instruments,sheet,export,storage}.ts`
- `src/features/editor/*` (new), `src/components/ChordSheetView.tsx`, `src/routes/song.$id.tsx`, `src/routes/analyze.tsx`.

### Verification (Phase 2)
- Run benchmark suite and record honest before/after MIREX table in `docs/BENCHMARKS.md` (zero leaked splits!).
- Unit tests for meter/downbeat/section detector, Indic word alignment, Unicode PDF generation (render sample Tamil + Hindi PDF and inspect text extraction/pixels), editor command stack (undo/redo/snapshot/restore invariants).
- Android emulator/device check: edit chords, nudge timing, tap-sync lyrics, undo/redo, close & reopen app, confirm edits + original AI revision persist safely.

---

## Phase 3 — Improvisation Studio

**Goal:** Transform ChordLab from a passive chord reader into an interactive improvisation coach for Western, Hindustani, and Carnatic musicians.

### 3.1 Music Theory Engine (`src/lib/theory/`)
- Comprehensive chord-to-scale & chord-scale compatibility engine (Ionian, Dorian, Phrygian, Lydian, Mixolydian, Aeolian, Locrian, Melodic/Harmonic minor modes, Diminished, Whole-Tone, Pentatonic, Blues, Bebop).
- Functional analysis in major & minor keys (Roman numerals fixed for minor keys, secondary dominants, tritone subs, borrowed chords, modulation detection).
- **Guide tones (3rds & 7ths)** and **chord tones / tension notes / avoid notes** computed dynamically for every chord change, showing smooth half-step voice-leading resolutions between consecutive chords.
- **Arpeggio patterns** (root-3-5-7, inversions, enclosures, 1-octave & 2-octave shapes).
- **Verified Hindustani & Carnatic Raga Knowledge Base (`src/lib/theory/ragas/`)**:
  - Cross-checked against authoritative published references (Bhatkhande *Hindustani Sangeet Paddhati* / *Swarlipi* for 10 Thaats & core ragas like Yaman, Bhairav, Bhairavi, Kafi, Khamaj, Bilawal, Asavari, Todi, Marwa, Poorvi, Bageshri, Desh, Malkauns, Darbari Kanada, Bhimpalasi; Venkatamakhin / Subbarama Dikshitar 72-Melakarta schema & core janya ragas like Mayamalavagowla, Shankarabharanam, Kalyani, Kharaharapriya, Harikambhoji, Natabhairavi, Todi, Keeravani, Mohanam, Hamsadhwani, Kamboji, Abheri, Hindolam, Charukesi).
  - Each raga entry includes: `aro` (ascent), `avaro` (descent), `thaat` / `melakarta`, `vadi` / `samvadi` (or `jiva`/`nyasa` swaras), `pakad`/characteristic phrases, time-of-day (`prahar`), Western pitch-class mapping & compatible chord families, **plus citation notes and automated unit tests verifying every aro/avaro/interval against its source definition**.

### 3.2 Playback-Synced Visualizers (Fretboard & Piano)
- New `src/components/improvisation/` interactive **Guitar/Bass/Ukulele Fretboard** and **2-Octave Piano** synced to `StudioPlayer` (and song playback!) via `requestAnimationFrame` + ref-driven CSS/Canvas updates (zero 60 FPS full-React-tree re-renders!):
  - Color-coded scale tones, root, chord tones, guide tones (3rd/7th), target notes resolving to the **next** chord, and optional raga swara labels (`Sa Re Ga Ma Pa Dha Ni`).
  - Left-handed toggle, CAGED / 3-notes-per-string / position selector, capo offset, tap-to-audition notes.

### 3.3 Lick Library, Call-and-Response & Backing Tracks
- Curated, playable **Lick Library** (blues, rock, jazz ii-V-I, neo-soul, pop, Carnatic/Hindustani swara phrases) stored as structured MIDI/tab/degree JSON — **transposes automatically to any key/chord**, renders on fretboard/piano/TAB, plays via clean safe Web Audio/soundfont engine, filterable by style, difficulty, chord quality, and raga.
- **Call-and-Response Practice**: app plays a short phrase over a looped chord vamp/drone (Tanpura / Shruti box option for raga practice!), records user's response via mic, displays pitch contour vs target notes, advances difficulty adaptively.
- **Backing Track Looper**: generate instant practice loops (drums + bass + comping chords or tanpura drone + tabla/mridangam tala cycles like Teental/Adi/Rupak/Jhaptal) with adjustable BPM, swing, key, transpose, count-in, and tempo-ramp trainer ("auto +5 BPM every 4 bars").

### 3.4 Solo Recording & Pitch/Timing Feedback
- Record an audio solo directly synced to the song/backing loop (sample-accurate latency calibration wizard for Bluetooth/mic delay!).
- Analyze recorded solo using YIN pitch tracking + onset detection (`src/lib/audio-analysis.ts` / Web Worker):
  - **Pitch accuracy**: % in-scale, % landing on chord/guide tones on strong beats, average cent deviation (intonation graph), out-of-key note highlights.
  - **Timing accuracy**: onset offset histogram (early / in-pocket / late in ms), groove consistency, subdivision breakdown.
  - **Actionable musical feedback** (e.g., "Target E♭ on bar 3 beat 1 to nail the Cm7 chord change", "Rushing beat 3 by +28 ms on average").
  - Save solo takes per song for A/B replay comparison.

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
