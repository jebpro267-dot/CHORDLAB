# ChordLab — Phase 0 Engineering Audit

**Audit Date:** 2027-01-02  
**Commit Audited:** `57ecfdc` (`main`)  
**Mode:** Strictly read-only (no application code or config was modified; `.env` was not read).

---

## 1. Executive Summary

ChordLab has a strong, working functional foundation: multi-page React 19 + TanStack Router + Tailwind v4 SPA, standalone 9-page Admin Console, Capacitor Android shell, FastAPI backend with SQLite auth, 24-bin CQT+Bass CRNN chord recognition, local `faster-whisper` (`small`) transcription with neural Hinglish/Tanglish transliteration, in-process 6-stem (`htdemucs_6s`) + Studio HD (`htdemucs_ft`) separation with MP3 delivery and SHA-256 caching, GuitarTuna-style tuner, chord diagrams, and a Create Music DAW prototype.

However, the audit uncovered **severe security vulnerabilities**, **multiple data-integrity / accuracy bugs**, **misleading ML evaluation metrics caused by train/test leakage**, **prototype/dead controls (especially in `/create` and `/settings`)**, and **zero automated tests or CI/CD**.

### True Codebase Size (Honest Baseline)

| Area | Files | Lines | Notes |
| --- | ---: | ---: | --- |
| `backend/` | 17 | 8,636 | `main.py` alone is 3,248 lines (monolith) |
| `scripts/` | 2 | 112 | `demucs_cpu.py`, `check_modules.py` (`cloudflared.exe` gitignored) |
| `src/lib/` | 23 | 6,192 | Includes 224 KB unused `tanglish-lexicon.json` (1 line) |
| `src/routes/` | 10 | 5,815 | `create.tsx` is 2,454 lines; 3 files have blank double-spacing |
| `src/core+admin` | 7 | 2,611 | `admin.tsx` alone is 2,101 lines |
| `src/components/` | 7 | 1,691 | Custom app components |
| `src/components/ui/` | 46 | 3,899 | **37 of 46 files unused** |
| `android/` | — | 658 | Excludes `build/`, `.gradle/`, `assets/public/` |
| Root configs/docs | — | ~712 | Excludes `package-lock.json` (7,891 lines) & `bun.lock` (633 lines) |
| **Total real source** | **~158** | **~30,326** | **~26,427** excluding unused/shadcn UI wrappers |

*Note on line count:* Earlier estimates mentioned ~45k lines; excluding lockfiles and generated `android/app/src/main/assets/public/` bundles, authored source is **~30.3k lines**. Reaching **100k+ lines** must come strictly from real features (accuracy benchmarks, editing/history, improvisation studio, ragas, ear training, MIDI/MusicXML, cloud sync, accessibility, tablet layouts) and thorough automated tests — **after** pruning dead code in Phase 1.

---

## 2. Architecture Overview

```mermaid
flowchart LR
    UserApp["User SPA (React 19 + TanStack Router)\nCapacitor Android / Vite :5173"]
    AdminApp["Admin Console SPA (hash-routed)\nVite :5174 / /admin/"]
    IDB["Browser Storage\nlocalStorage (songs, auth, prefs)\nIndexedDB (audio blobs & stems)"]
    API["FastAPI Monolith (backend/main.py)\nUvicorn :8000 (1 worker)"]
    DB["SQLite (accounts, sessions)\napp_settings.json"]
    ML["In-Process ML/DSP\nTF 24-bin CRNN | Demucs 6s+ft\nfaster-whisper small | BiGRU Seq2Seq"]
    Cache["Disk Caches (backend/data/)\naudio / stem / vocals16k / analysis / lyrics"]
    Ext["External Services\nYouTube/Spotify (yt-dlp)\nGemini REST | Chords API | ChordMini"]

    UserApp <--> IDB
    UserApp -->|HTTPS/HTTP + Bearer| API
    AdminApp -->|HTTPS/HTTP + Bearer| API
    API <--> DB
    API <--> ML
    API <--> Cache
    API <--> Ext
```

### Key Architectural Strengths
- Single-origin production deployment (`Dockerfile`) builds both SPAs into `dist/` and serves them from FastAPI with `/api/*`.
- Async polling endpoints for long ML jobs (`/api/separate-start`, `/api/transcribe-start`) prevent Cloudflare 100s timeouts.
- SHA-256 cross-pipeline caches (`stem_engine.py`) allow Whisper to reuse isolated `vocals16k` WAVs and avoid duplicate Demucs/TF/Whisper work.
- All SQLite queries use parameterized `?` placeholders (zero SQL injection found).
- All 5 `subprocess.run` calls pass argument lists (`shell=False`, zero command injection found).
- `jspdf`, `html-to-image`, and `soundtouchjs` are dynamically imported.

### Key Architectural Weaknesses
- **God files**: `backend/main.py` (3,248 lines), `src/routes/create.tsx` (2,454 lines), `src/admin.tsx` (2,101 lines), `src/lib/audio-analysis.ts` (1,644 lines).
- **Split-brain worker state**: `_SEPARATE_JOBS` and `_TRANSCRIBE_JOBS` live in Python process memory, yet `start-server.sh:31` defaults to `WORKERS:-2` (breaks polling across workers).
- **No schema versioning or migrations** for `localStorage`, IndexedDB, or SQLite.
- **No real test suite, no CI/CD**, and duplicated logic across `main.py`, `stem_model.py`, `stem_engine.py`, `translit_model.py`, `chordmini.ts`, and `audio-analysis.ts`.

---

## 3. Feature Inventory: Working vs Flawed vs Dead

| Feature | Location | Status | Key Gaps |
| --- | --- | --- | --- |
| Song Library & Search | `src/routes/index.tsx` | Working | No sorting/tags/setlists/pagination; narrow `max-w-lg` |
| Upload / Link / Mic Analysis | `src/routes/analyze.tsx`, `backend/main.py` | Working | No `AbortController`; uncleaned `MediaRecorder` on unmount; SSRF on `/api/analyze-link` |
| Chord/Key/Beat Recognition | `backend/chord_model.py`, `src/lib/audio-analysis.ts` | Working (flawed) | Synthetic-only ML training; hardcoded 4/4; dot-product minor bias; bypassed smoothing |
| Lyrics Transcription & Translit | `backend/audio_lyrics.py`, `backend/translit_model.py` | Working (flawed) | `beam_size=1`; drops code-switched English words; drops repeated chorus lines; 6-min cap |
| Local AI Lyrics Generator | `backend/lyrics_model.py` | Weak | Tiny corpus (19–24 stanzas), `val_loss=17.9–23.0`, broken dedup, MD5-seeded output |
| Song Sheet / Transposition / Capo | `src/routes/song.$id.tsx`, `src/lib/sheet.ts`, `ChordSheetView.tsx` | Working (flawed) | Read-only (no edit/undo); dual-player desync; `playKey` bug; Indic glyph drift; PDF breaks Unicode |
| Practice Studio & Stem Separation | `src/components/StudioPanel.tsx`, `backend/stem_engine.py` | Working (flawed) | Count-in default bug; no duration bomb cap; ZIPs kept in RAM; `soundtouchjs` per stem |
| Chord Library & Diagrams | `src/routes/chords.tsx`, `ChordDiagram.tsx`, `instruments.ts` | Working (basic) | No audio preview, fingerings, barres, capo view; `mMaj7` bug; `startsWith`-only search |
| Live Mic Chord Detection | `src/routes/live.tsx` | Basic | Blind timer grid; caps at 64 cells; no confidence/key/save; unmount mic leak |
| Chromatic Tuner | `src/routes/tuner.tsx` | Working (flawed) | New `AudioContext` per tap; unmount leak; 7 `setState`/frame; limited presets |
| Create Music Studio DAW | `src/routes/create.tsx`, `daw-audio.ts`, `real-instruments.ts` | **Prototype** | Dead metronome, count-in, autoplay, EQ/reverb, pan, `isArmed`, MPC hotkeys; flat-note→C bug; Stop doesn't stop notes; hardcoded `C-G-Am-F` on Save Song; no persistence |
| Accounts & Admin Console | `AuthScreen.tsx`, `src/admin.tsx`, `backend/main.py` | **Insecure** | Hardcoded credentials, plaintext passwords in `localStorage`, guest fallback auth, PBKDF2 DoS/password-revert bug |
| Settings & Backup | `src/routes/settings.tsx` | **Half-dead** | All 5 `chordlab_pref_*` keys never read elsewhere; static fake system info; backup omits audio blobs & lacks validation |
| Welcome Splash | `src/components/WelcomeScreen.tsx` | Cosmetic | Fake 2.4s timer delays startup; uncancelled timeouts; ignores chime pref |
| Export (PDF/PNG/TXT) | `src/lib/export.ts` | Flawed | `jsPDF` `courier` breaks Tamil/Devanagari/`♪`; wrapped-line page overflow bug |

---

## 4. Security Findings (Prioritized)

### CRITICAL
1. **Hardcoded admin credentials in backend, frontend, UI, and smoke script**
   - `backend/main.py:414,415,746` (fallback `<redacted>` makes the 503 guard unreachable)
   - `backend/test_all_endpoints.py:28`
   - `src/components/AuthScreen.tsx:24-34` (pre-fills login form)
   - `src/admin.tsx:116-117,279-290` (pre-fills admin login form)
   - `src/routes/settings.tsx:432` (**prints admin username and password in cleartext to every user, including guests**)
2. **Plaintext passwords stored in `localStorage` (on every keystroke in admin)**
   - `src/components/AuthScreen.tsx:55-56` (`chordlab-saved-email`, `chordlab-saved-password`)
   - `src/admin.tsx:280,287,428-429,704,723` (`chordlab_admin_username`, `chordlab_admin_password`)
3. **Arbitrary remote JavaScript execution via `new Function()`**
   - `src/lib/real-instruments.ts:81-87` fetches external CDN JS (`gleitz.github.io`) without SRI/CSP and executes it with `new Function(...)`, despite a safe regex parser already existing right below (`lines 91-99`). Combined with passwords/tokens in `localStorage`, any CDN compromise exposes all credentials.
4. **Auth bypass via `require_user` guest fallback & unauthenticated compute/download endpoints**
   - `backend/main.py:525-541`: missing/invalid Bearer tokens silently return a synthetic `guest-local` dict instead of `401`.
   - Zero auth dependency at all on `/api/analyze-link` (`2331`), `/api/download-audio` (`2459`), `/api/audio-file/{file_name}` (`2469`), `/api/transcribe-start` (`2267`), `/api/transcribe-status/{job_id}` (`2322`), `/api/separate-status/{job_id}` (`1682`), `/api/separate-download/{job_id}` (`1691`).
   - `src/components/AuthScreen.tsx:276-283` lets anyone click Guest to write `chordlab-user-account` directly into `localStorage`; `src/routes/__root.tsx:169-170,227-235` trusts `localStorage` `role === "admin"` for maintenance bypass and showing the Admin badge.
5. **Admin password revert bug + 420k-iteration PBKDF2 DoS on every authenticated request**
   - `backend/main.py:473` calls `_initialize_auth_database()` inside `_account_for_token()`.
   - Inside `main.py:417-432`, every API call runs `CREATE TABLE IF NOT EXISTS`, executes **420,000 PBKDF2 iterations**, and **silently overwrites** any admin password/username change made via `PATCH /api/admin/users/{user_id}` back to `ADMIN_PASSWORD` / hardcoded fallback!
6. **Blind Android WebView `PermissionRequest.grant()`**
   - `android/app/src/main/java/app/chordlab/mobile/MainActivity.java:43-47` grants **all** requested resources (mic, camera, MIDI, protected media) to **any** origin without checking `request.getOrigin()` or filtering to `RESOURCE_AUDIO_CAPTURE`.

### HIGH
7. **Wildcard CORS + unused `CORS_ORIGINS` + unconditional Private Network Access header**
   - `backend/main.py:86-93` parses `CORS_ORIGINS` into `allowed_origins` (never used); `lines 94-116` force `allow_origins=["*"]` and `Access-Control-Allow-Private-Network: true` on every response.
8. **Global cleartext HTTP on Android & no `network_security_config.xml`**
   - `android/app/src/main/AndroidManifest.xml:10` sets `android:usesCleartextTraffic="true"` (contradicts `capacitor.config.ts:9,11`), and `res/xml/config.xml:3` has `<access origin="*" />`.
9. **Ephemeral tunnel & cleartext LAN IP defaults + cross-host Bearer token leakage**
   - `src/lib/backend.ts:11-12` hardcodes `trycloudflare.com` and `http://192.168.0.101:8000`.
   - `src/lib/backend.ts:97-120` retries failed requests (including non-idempotent `POST`/`DELETE`) against the fallback host **while keeping `Authorization: Bearer <token>`**, leaking tokens over plaintext HTTP on untrusted Wi-Fi and persisting that fallback in `localStorage`.
   - `src/lib/backend.ts:15` puts `"onrender.com"` in `DEAD_LEGACY_HOSTS`, breaking legitimate Render deployments (`render.yaml`).
10. **Sessions never expire & password resets don't revoke sessions**
    - `sessions` table (`backend/main.py:407-413`) has no `expires_at`, idle timeout, or cleanup.
    - `PATCH /api/admin/users/{user_id}` (`main.py:973-977`) changes `password_hash` without revoking tokens.
    - `/api/auth/login` (`main.py:719-725`) lets admin accounts log in case-insensitively with `replace_existing=False`, bypassing `/api/admin/login`'s single-session policy.
11. **SSRF & disabled TLS verification in `yt-dlp` pipeline**
    - `AnalyzeLinkRequest.url` (`main.py:2202-2205`) is plain `str`; `/api/analyze-link` and `/api/download-audio` lack host allowlists (unlike `/api/import-link:1766-1774`).
    - `main.py:1863` sets `"nocheckcertificate": True` (MITM risk).
    - `max_duration` (`main.py:1898,1908`) is checked **after** downloading and transcoding the entire track.
    - Spotify metadata scrape (`main.py:1833-1848`) follows redirects unvalidated and injects raw `<title>` text into `ytsearch1:`.
12. **No rate limiting anywhere**
    - Zero brute-force or abuse throttling on login, register, uploads, stem separation, link download, or transcription.
13. **File upload validation & decompression bomb risk**
    - No magic-byte or MIME verification on any upload route.
    - `backend/stem_engine.py:206` (`_decode_stereo_44k`) has **no duration limit** — a tiny compressed silent file can decompress into GBs of PCM (OOM).
    - Unbounded `RomanizeRequest.lyrics` (`main.py:130-132`).
14. **Docker image runs as `root` & incomplete `.dockerignore`**
    - `Dockerfile:25-75`: no `USER` directive; `git`/`build-essential` remain in production stage; `torch`/`torchaudio` unpinned.
    - `.dockerignore:1-21` omits `.env*`, `*.apk`, `scripts/cloudflared.exe`, `backend/data/*.sqlite3`, caches, and models — `COPY backend ./backend` and `COPY scripts ./scripts` bake local SQLite DBs and Windows `cloudflared.exe` into Linux images!
15. **Android backup, broad `FileProvider`, and unsigned/unminified release build**
    - `AndroidManifest.xml:5` (`allowBackup="true"` exposes WebView tokens/songs), `FileProvider` exposes root `.` external/cache paths (`file_paths.xml:3-4`).
    - `android/app/build.gradle:19-24`: `minifyEnabled false`, no `signingConfig`, deprecated `proguard-android.txt`, empty `proguard-rules.pro`.

### MEDIUM / LOW
- **Tokens in Web Storage** (`auth.tsx:5`, `admin.tsx:109`) — XSS-readable.
- **Unvalidated backend URLs** (`backend.ts:45-75`, `settings.tsx:226-246`, `admin.tsx:761-776`) — accepts any scheme/host and sends Bearer tokens there.
- **Gemini API key in URL query string** (`main.py:2610`, `?key=...`) instead of `x-goog-api-key` header.
- **Raw exception strings returned in HTTP responses** (`main.py:1196,1605,1745,2243,2342,2466,3058`).
- **Timing-based user enumeration** on login (`main.py:723,753` skip PBKDF2 when account missing).
- **Bearer header parsing** (`main.py:499,529,787`) uses `removeprefix("Bearer ")` without requiring `"Bearer "` prefix.
- **Password policy mismatch**: self-reg `min_length=1` backend (`main.py:137`), `minLength={8}` frontend (`AuthScreen.tsx:153`), `min=6` admin (`main.py:275,281`, `admin.tsx:570`).
- **Unvalidated CSS colors/radius/title** from `/api/public-config` (`app-settings.tsx:298-313`); no CSP header/meta.
- **Admin UI destructive actions** (clear cache, reset settings, revoke sessions, delete user) execute with no confirmation dialog; `settings.tsx:419-424` shows Open Admin card to guests.
- **`public/robots.txt`** allows crawling `/admin/`.
- **64-bit job IDs** (`secrets.token_hex(8)`) on unauthenticated job endpoints.
- **Dev servers bind `0.0.0.0`** (`vite.config.ts:39`, `vite.admin.config.ts:22`).

---

## 5. Bugs, Memory Leaks & Stability Issues

### Backend & Platform Bugs
- **Linux/Docker `ffmpeg.exe` copy bug**: `main.py:1455`, `audio_lyrics.py:98`, `scripts/demucs_cpu.py:17` blindly copy `ffmpeg.exe` (wrong filename on Linux, fails on read-only dirs).
- **SQLite connections not closed** (`with _connect_database() as conn:` only commits, doesn't close); WAL mode not enabled.
- **Blocking `read_bytes()` inside `async def` routes** (`main.py:1656,2275,2349`).
- **In-memory job eviction drops still-running jobs** (`_prune_old_separate_jobs`, `_prune_old_transcribe_jobs`); `_SEPARATE_JOBS` holds up to 20 full ZIP archives in RAM; unbounded daemon threads with no queue cap.
- **`AUDIO_CACHE_DIR` grows forever** (no automatic pruning/quota).
- **Missing `from typing import Any`** in `backend/main.py` (masked by `from __future__ import annotations`).
- **Deprecated `@app.on_event("startup")`** (`main.py:2262`); `51` bare `except Exception:` blocks swallowing errors.
- **`_estimate_key_and_beats` (`main.py:2051,2115`)**: `dim`/`aug`/`sus` mapped to wrong triads; `timeSignature` hardcoded to `4`; fallback returns fake `120 BPM` / `C`.
- **`_extract_chords_chroma` (`main.py:2120-2189`)**: STFT only, flat vs sharp naming mismatch vs `chord_model.py`, zero smoothing/Viterbi, fake `C` on failure.
- **`audio_lyrics.py:434-443,486`**: drops code-switched English words in Hindi/Tamil songs; removes legitimate consecutive repeated chorus lines; `max_seconds=360.0` silently truncates long tracks; potential double Demucs run when in-process returns `None`.
- **`lyrics_model.py:187-191`**: dedup `if/elif` executes identical append.
- **`chord_model.py:99,550`**: `@lru_cache` keys on raw language alias (duplicate Keras loads); dead `np.mean` overwritten by `tensordot`.
- **`serve_frontend` (`main.py:3226`)**: checks `startswith("api/")` not exact `"api"`.

### Frontend & Music-Engine Bugs
- **ALL flat notes silently become `C` in DAW!**
  - `src/lib/real-instruments.ts:35` and `src/lib/daw-audio.ts:194` call `match[1]?.toUpperCase()` before matching mixed-case `["Db","Eb","Gb","Ab","Bb"]`, turning every flat note into `0` (`C`).
- **`src/lib/audio-analysis.ts`**:
  - `recurrenceSmooth()` (`812`) & `temporalSmooth()` (`847`) are bypassed at `line 1295`.
  - L2-normalized silence gate `< 0.35` (`1329`) can never trigger on quiet noise (unit vector L1 ≥ 1.0).
  - `keyFromChords` (`709-747`) & `chordmini.ts:256-286` use uncentered dot products (+5.7% to +10.2% minor-key bias!).
  - Transition bug (`line 1000`): `.includes("m")` matches `maj7` and `dim`.
  - Assumes 22.05 kHz hop even on 44.1/48 kHz buffers (`513,1191-1203`).
  - `detectPitch` (`1534-1536`) trim loops discard outer signal.
- **`src/lib/chordmini.ts:199,435`**: treats `duration` as `end` timestamp; strips slash bass & parenthetical extensions; skips `res.ok` check before `res.json()`.
- **`src/lib/instruments.ts:157` & `chords.ts:172,237`**: `mMaj7` falls back to minor triad; `romanNumeral` always uses major degrees; `shapeFor` drops slash bass and collapses `sus`/`dim` to major; `simplifyChord` collapses `dim`/`ø` to `m`.
- **`src/lib/sheet.ts:53,391,470,489,580,582`**: `serverInstrumental` discarded (`void instrumental;`); `BRACKET_SECTION_RE` matches `[Verse)` and `(ooh yeah)`; `romanLines` drifts on blank/parenthetical lines; `"1th fret"` / `"2th fret"` / `"3th fret"`; empty artist blank line retained; char-set-only `lyricMatchScore`.
- **`src/routes/create.tsx`**: Stop doesn't stop scheduled notes/drums; Rewind stale closure; VU meter dies after 1 frame (stale closure); mic stays live on Stop; audio clip loop broken past bar 1; offline WAV drum export truncates to 1 bar; live volume/mute/solo ignored by ringing notes; black piano keys misalign at `sm:`+; piano roll positions by index not pitch; Save Song hardcodes `C, G, Am, F`.
- **`src/components/StudioPanel.tsx` & `src/lib/studio.ts`**: count-in UI defaults `true` while `player.countIn` stays `false` and requires `metronome`; count-in uses uncancelled `setTimeout` (double `PitchShifter` race); `load()` leaks `existing.gain`; `duration` never shrinks; `song.$id.tsx` active chord ignores transpose/capo/flats and never syncs with `StudioPanel`.
- **`src/routes/tuner.tsx`, `live.tsx`, `analyze.tsx`**: unmount races leak open microphone streams; `tuner.tsx` creates a new `AudioContext` on every tap/chime.
- **`src/lib/audio-store.ts` & `src/lib/storage.ts`**: IDB connection never closed, errors swallowed; `saveSong` uncaught `QuotaExceededError`; `settings.tsx` backup import accepts malformed songs lacking `analysis`.
- **`src/admin.tsx:356`**: sets token optimistically before server verification; no unsaved-changes guard.
- **`src/components/ChordSheetView.tsx:46-47`**: `playKey` ignores `transpose` and `useFlats`.
- **`src/lib/export.ts:18,22-26`**: `jsPDF` `courier` breaks Tamil/Devanagari/`♪`; wrapped-line page overflow bug.
- **`src/lib/app-settings.tsx:260,305`**: `ready` starts `true` (contradicts default); `border_radius: 0` treated as falsy.

---

## 6. ML Evaluation Honesty & Data Hygiene

| Model | Reported Metric | Reality Check |
| --- | --- | --- |
| **TF 24-bin CRNN** (`chord_model*.keras`) | EN 96.23%, HI 86.2%, TA 80.31%, Master 92.39% | **100% synthetic audio**; `evaluate_accuracy.py:83,264` uses last-20% split vs `train_chord_model.py:254` random shuffle (~80% leakage in evaluator!); Master eval calls `language="auto"` instead of `chord_model.keras` |
| **Stem Classifier CNN** (`stem_classifier.keras`) | 100.0% across 9 stems | **Invalid**: `train_stem_model.py:148-154` shuffles 66%-overlapping windows before splitting, and `evaluate_accuracy.py:178` evaluates on the full training set; model is unused in production |
| **Transliteration Seq2Seq** | HI 95.0% exact word, TA 73.33% exact word | Hindi mixes lexicon/rules (self-distillation); `val_char_acc` vs 60-sample `exact_word_acc` mismatch |
| **Lyrics Generator LM** | EN 11%, HI 10.4%, TA 6.25% val acc | Severe overfitting (`val_loss = 17.9–23.0`); final saved model trains on 100% of 19–24 stanzas with no validation |

*Note on local data & hygiene:*
- `backend/data/app_settings.json` (gitignored, not committed) currently contains placeholder test strings and an enabled announcement banner with inappropriate test text — clean/reset before any demo or deployment.
- Both `package-lock.json` and `bun.lock` are tracked (risk of dependency drift; Docker uses `npm ci`).
- `backend/requirements.txt` lists unused `google-genai`; omits direct imports `scipy`, `torch`, `pydantic`, `starlette`.
- `backend/data/stems/{bass,other}` contain leftover 4-stem clips; `whisper_cache/` keeps both `base` and `small`.

---

## 7. Performance, Accessibility & Layout Gaps

### Performance
- **Unused bloat**: **37/46** `src/components/ui/*` files unused; **35 npm packages** removable right away (incl. `@ai-sdk/openai-compatible`, `@elevenlabs/elevenlabs-js`, `ai`, `recharts`, `embla-carousel-react`, `react-day-picker`, `vaul`, `cmdk`, `input-otp`, `react-hook-form`, `react-resizable-panels`, 20 unused `@radix-ui/*` packages); **`src/lib/tanglish-lexicon.json` (224 KB)** has zero JS importers (Python-only).
- **60 FPS full-tree re-renders**: `tuner.tsx` (7 `setState`/frame), `create.tsx` (`setCurrentBeat` re-renders 2,454-line DAW every frame), `live.tsx` (unthrottled detector callback).
- **CPU/IO bottlenecks**: `audio-analysis.ts` O(T·F·W log W) JS HPSS + 132 `Set` allocations/beat; `analyze.tsx` decodes full PCM even for server TF analysis; `daw-audio.ts` spawns 15 oscillators/note on piano fallback; `StudioPanel.tsx` loads stems serially opening a new IDB connection each time; `storage.ts` re-parses JSON on every read; `separate.ts` runs synchronous `unzipSync` on main thread; `create.tsx` eagerly fetches 4 external soundfonts on mount.
- **Unreachable dead code**: `daw-audio.ts:832-1038` (~204 lines), dead LRCLIB/lyrics.ovh/Kugou scrapers in `main.py`, dead `_separate_audio`/`_dsp_separate_stems`/duplicate translit tables in `main.py`, `stem_model.py:analyze_stem_audio`.

### Accessibility & Responsive Layouts
- **Pinch-zoom disabled** (`index.html:4`, `__root.tsx:82`: `maximum-scale=1, user-scalable=no`) — WCAG 1.4.4 violation.
- **Missing `aria-label`s** on icon-only buttons (`song.$id.tsx`, `live.tsx`, `create.tsx`, `admin.tsx`), missing `<nav aria-label>`, missing modal dialog semantics/focus trap (`create.tsx`), raw unlabeled checkbox (`settings.tsx:898`).
- **Small touch targets (<44×44px)**: `create.tsx` Mute/Solo (`20×20px`), `tuner.tsx`/`StudioPanel.tsx` (`28×28px`).
- **Hardcoded narrow `max-w-lg` (512px)** on nearly every page — poor tablet/desktop utilization.
- **`create.tsx` overflows narrow phones** (fixed `w-64` track header leaves ~119px timeline on 375px screens).
- **No PWA manifest / service worker**; Google Fonts & soundfonts require external network.

---

## 8. Missing Tests, CI/CD & Tooling Gaps

- **Backend**: Zero `pytest` / `unittest` tests (`backend/test_all_endpoints.py` is a destructive live smoke script with hardcoded admin password and no assertions).
- **Frontend**: Zero unit/component/E2E tests (no Vitest, Playwright, or Testing Library installed).
- **Android**: Only template tests; `ExampleInstrumentedTest.java:24` fails (`com.getcapacitor.app` ≠ `app.chordlab.mobile`).
- **CI/CD**: No `.github/workflows/` directory.
- **Static checks**: `tsconfig.json` has `noUnusedLocals: false`, `noUnusedParameters: false`, omits `vite.admin.config.ts`/`capacitor.config.ts`; `eslint.config.js` disables `@typescript-eslint/no-unused-vars`, omits `admin-dist`/`android`/`routeTree.gen.ts` from ignores; `package.json` lacks `typecheck`, `test`, `format:check`, `cap:sync`.
