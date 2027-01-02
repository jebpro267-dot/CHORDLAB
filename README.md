# ChordLab

ChordLab turns recordings, audio files, and YouTube/Spotify links into chord sheets. It detects chords, beats, key, and tempo; transcribes sung lyrics **directly from the audio locally** using `faster-whisper` (English, Hindi, and Tamil) with neural Hinglish/Tanglish transliteration; separates **only the instruments actually detected in the song**; provides a GuitarTuna-style chromatic tuner; includes a multi-track Music Studio DAW; and exports chord sheets as PDF or images.

The user application is a mobile-friendly React and TypeScript SPA built with Vite and Capacitor. The standalone administrator console lives at `/admin/` with 9 management pages. Both frontends talk to the single Python FastAPI backend (`backend/main.py`). User accounts, sessions, and dynamic admin settings are stored in SQLite / `backend/data/app_settings.json` (gitignored); songs and audio blobs stay on-device in browser IndexedDB / `localStorage`.

## How It Works

1. **Audio Upload / Recording / Song Link (`/analyze`)**:
   - Paste a YouTube/Spotify link (`/api/analyze-link` via `yt-dlp` using modern default player clients), pick an audio file (`.mp3`, `.wav`, `.m4a`, `.aac`, `.flac`, `.ogg`, `.webm` — with automatic `imageio-ffmpeg` conversion fallback for mobile formats), or record from the microphone.
   - Audio is decoded **once** (`decode_audio_mono`), analyzed with tuning-corrected **24-bin stacked harmonic CQT + low-register bass CQT chroma**, classified by the language-specialized **Conv2D + BatchNorm + BiGRU CRNN** (`crnn_24bin_cqt_bass`, falling back cleanly to 12-bin CNNs when present), fused with CQT acoustic templates, smoothed with **musical HMM Viterbi decoding** (circle-of-fifths, relative major/minor, diatonic neighbors, and tritone penalties) + minimum-duration merging (`0.70s`), and scored with an ensemble **Krumhansl-Kessler + Temperley + Sha'ath** key estimator.
   - Analysis results are cached on disk by SHA-256 hash (`backend/data/analysis_cache/`) for near-instant repeat analysis.
2. **Direct Local Audio-to-Lyrics Transcription & Word-Level Alignment (no online lyrics scraping)**:
   - `/api/transcribe-start`, `/api/transcribe-upload-start`, and `/api/transcribe-status/{job_id}` run asynchronously (immune to Cloudflare's 100s HTTP timeout) with live stage progress. `/analyze` awaits completion before opening `/song/$id`.
   - Uses **`faster-whisper` (`small`, `int8` CPU)** directly on isolated vocals (reusing cached `vocals16k` WAVs from stem separation when available, otherwise running in-process `htdemucs_6s` or DSP bandpass fallback), `word_timestamps=True`, `repetition_penalty=1.15`, `no_repeat_ngram_size=3`, script-leak filtering for Indic songs, and a calibrated vocal-energy + formant gate to eliminate hallucinated words during instrumental intros/interludes/outros.
   - Hindi and Tamil transcripts are automatically transliterated into **Hinglish** and **Tanglish** via ChordLab's trained neural BiGRU Seq2Seq attention models (`/api/romanize`), caching unique words while preserving word timestamps.
   - `src/lib/sheet.ts` and `ChordSheetView.tsx` snap chords to exact word timestamps (preventing mid-word Indic glyph drift) and display every music-only interval `>= 4.0s` (intro, interlude, outro) as a dedicated **`♪` instrumental row** containing all chords in exact order.
   - Transcription results are cached by SHA-256 hash (`backend/data/lyrics_cache/`).
   - An optional **AI** button invokes ChordLab's trained local multilingual GRU lyrics models (`backend/lyrics_model.py`, `/api/generate-lyrics`) for creative original lyrics when you do not have audio.
3. **In-Process 6-Stem & Studio HD Instrument Separation (`backend/stem_engine.py`)**:
   - Runs Demucs **in-process** with a warm singleton model cache (zero subprocess cold start, up to 8 CPU threads, direct `soundfile`/FFmpeg decoding bypassing TorchCodec):
     - **Fast 6-Stem (`mode="fast"`, default)**: native 6-stem **`htdemucs_6s`** (`vocals`, `drums`, `bass`, `guitar`, `piano`, `other`), classifying neural guitar stems as `acoustic_guitar`, `electric_guitar`, or `guitar` cleanly.
     - **Studio HD (`mode="studio"`)**: 2-pass dual-model ensemble combining **`htdemucs_6s`** (`guitar`, `piano`, `other`) + 4-model fine-tuned **`htdemucs_ft`** (`vocals`, `drums`, `bass`) with sub-28 Hz rumble filtering, soft inter-stem bleed gating, and `-1.0 dBFS` true-peak safety limiting.
   - Packages only genuinely detected stems as **192 kbps stereo MP3** inside a `ZIP_STORED` archive (~7.3× smaller than raw WAV) alongside `manifest.json` and `X-Detected-Stems`.
   - Async job routes (`/api/separate-start`, `/api/separate-cached-start`, `/api/separate-status/{job_id}`, `/api/separate-download/{job_id}`) stream smooth chunk-by-chunk progress (including `BagOfModels` progress across all 4 `htdemucs_ft` sub-models) and skip re-uploading audio for link-imported songs. Legacy sync `/api/separate` remains supported.
   - Shares `stem_cache/` and `stem_cache/vocals16k/` by SHA-256 hash so repeat separations return in milliseconds and Whisper skips duplicate Demucs runs.
   - `StudioPanel` includes a **Fast 6-Stem / Studio HD** toggle, live `<Progress />` bar, `% mix` badges, engine/cache badges (`6-Stem`, `Studio HD`, `DSP`, `Cached`), solo/mute/volume controls, and one-tap **Re-separate**.
4. **GuitarTuna-Style Chromatic Tuner (`/tuner`)**:
   - Uses YIN/CMNDF pitch detection (`detectPitchDetailed` in `src/lib/audio-analysis.ts`) with parabolic interpolation, 8 tuning presets, `AUTO` mode, hold-to-lock confirmation chime, interactive SVG headstock, plucked reference tones, and `A4` calibration (`430–450 Hz`).
5. **9-Page Admin Console (`/admin/`)**:
   - Hash-routed console (`#/overview`, `#/features`, `#/navigation`, `#/appearance`, `#/content`, `#/defaults`, `#/models`, `#/users`, `#/advanced`) controlling feature toggles, navigation visibility, theme presets/colors, app text, analysis defaults/limits, user management, cache cleanup, and live service/ML model health checks.
6. **Music Studio DAW (`/create`), Song Editor, Improvisation Studio (`/improv`), Learning Hub (`/learn`), Compose (`/compose`), Setlists (`/setlists`) & Stage Mode (`/perform/$id`)**:
   - **Song Editor**: undo/redo (`Ctrl+Z`), chord/timing/lyrics/tap-to-sync editing, locked Original AI baseline snapshots, and diff summaries.
   - **Improvisation Studio**: 18 scales, guide-tone voice-leading, 10 Bhatkhande thaats / 15 Hindustani ragas, Venkatamakhin 72-Melakarta formula / 16 Carnatic janya ragas, synced fretboard & piano, 16 transposable licks, tala/Tanpura backing tracks, and solo pitch/timing feedback.
   - **Learning Hub**: Web Audio ear training drills, 4 structured lesson tracks, SM-2 spaced repetition flashcards, daily/weekly goals, and 14-day Recharts progress graphs.
   - **Compose Lab**: voice-leading reharmonization suggestions, 8-genre progression generator (Pop/Rock/Jazz/Gospel/Bollywood/Kollywood/Neo-Soul/Blues), and Web MIDI input.
   - **Formats, Live Stage & Sync**: MIDI (`.mid`), MusicXML 3.1 (`.musicxml`), ChordPro (`.cho`), Unicode Indic PDF/PNG/TXT export, full offline `.chordlab.zip` backup/restore, self-hosted SQLite sync (`/api/sync/state` with `ETag`/`If-Match`), revocable read-only share links (`/share/$token`), Wake Lock Stage Mode with pedal navigation, offline PWA manifest/SW, and responsive mobile/tablet/desktop layouts (sidebar rail on `lg+`, `BottomNav` on `<lg`).
   - **Music Studio DAW**: multi-track arranger with FluidR3_GM instrument soundfonts, Smart Chord strips, 8-pad MPC drum machine, 16-step sequencer, microphone recording, real audio analysis on save, and master WAV bounce.

## Trained ML Models & Benchmarks

Run the full training pipeline end-to-end:

```sh
python -m backend.train_all_models
```

Or train individual model families:

```sh
python -m backend.train_chord_model --language all --tracks-per-lang 140 --epochs 14 --rebuild
python -m backend.train_translit_model --language all --epochs 16
python -m backend.train_lyrics_model --language all --epochs 85
python -m backend.train_stem_model --epochs 10
```

Latest held-out metrics saved locally in `backend/data/evaluation_metrics.json`:

- **24-bin CQT+Bass CRNN Chord Models** (`crnn_24bin_cqt_bass`, 420 diverse multi-timbre tracks with inversions, percussion grooves, passing melody tones, multi-tap room reverb, soft compression, EQ tilt, ±32-cent tuning jitter, noise, gain jitter, SpecAugment-lite masking, and independent mod-12 augmentation on harmonic + bass bands):
  - English: **96.23%** chord / **96.91%** root (`val_loss=0.1184`, up from 92.94% / 0.2467)
  - Hindi: **86.20%** chord / **92.74%** root (`val_loss=0.5710`, up from 82.45% / 0.7105)
  - Tamil: **80.31%** chord / **86.05%** root (`val_loss=0.8531`, vs 80.46% on older easier corpus)
  - Master (Unified): **92.39%** chord / **95.26%** root (`val_loss=0.2545`, up from 89.73% / 0.3310)
- **Neural Transliteration (BiGRU Seq2Seq with Attention)**:
  - Hindi → Hinglish (`3,080` schwa-deletion-aware pairs): **95.00%** exact-word accuracy (`val_loss=0.0473`)
  - Tamil → Tanglish (`5,546` pairs from `src/lib/tanglish-lexicon.json`): **73.33%** exact-word accuracy (`val_loss=0.0560`)
- **Multilingual Lyrics Generator LMs** (original 7-mood poetic corpora, small 259–361 word vocab per language):
  - Generates stylized original `[Verse]` / `[Chorus]` / `[Bridge]` lines (`tr_acc 92.7–97.7%`, held-out random-transition `val_acc 6.25–11.0%`). For real sung lyrics from an actual track, use **Analyze lyrics** (`faster-whisper`).
- **Stem Classifier CNN**: retrained on synthetic 9-instrument corpus; conditional stem separation in `backend/stem_model.py` uses calibrated acoustic/envelope presence gates rather than raw softmax probabilities to prevent phantom instruments.

## Local Development

Requirements: Node.js 20+, npm, and Python 3.10+ (tested on Python 3.13).

```sh
npm install
cp .env.example .env
python -m venv .venv
# Activate venv, then:
pip install -r backend/requirements.txt
pip install -r backend/requirements-ml.txt
```

Start the services in separate terminals (or double-click `start.bat` on Windows):

```sh
# 1. FastAPI API backend
python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000

# 2. User web app (http://localhost:5173/)
npm run dev

# 3. Admin console (http://localhost:5174/)
npm run dev:admin
```

FastAPI interactive OpenAPI docs are available at `http://localhost:8000/docs`.

## API Overview

- **Auth**: `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`
- **Analysis**: `/api/chord-model`, `/api/analyze-link`, `/api/chordmini`, `/api/chords`, `/api/chords/{label}`
- **Lyrics & Transliteration**: `/api/transcribe-start`, `/api/transcribe-upload-start`, `/api/transcribe-status/{job_id}`, `/api/transcribe-lyrics`, `/api/lyrics`, `/api/generate-lyrics`, `/api/romanize`
- **Audio & Stems**: `/api/separate-start`, `/api/separate-cached-start`, `/api/separate-status/{job_id}`, `/api/separate-download/{job_id}`, `/api/separate`, `/api/import-link`, `/api/download-audio`, `/api/audio-file/{file_name}`
- **Sync & Sharing**: `/api/sync/state` (`GET`/`PUT` with `ETag` / `If-Match`), `/api/share` (`POST`), `/api/share/mine` (`GET`), `/api/share/{token}` (`GET` public read-only), `/api/share/{token_or_id}` (`DELETE` revoke)
- **Config & Admin**: `/api/public-config`, `/api/admin/login`, `/api/admin/overview`, `/api/admin/health`, `/api/admin/settings`, `/api/admin/settings/reset`, `/api/admin/users`, `/api/admin/cache`

## Environment Configuration

Copy `.env.example` to `.env` (never commit `.env` or secrets):

| Variable | Purpose |
| --- | --- |
| `VITE_BACKEND_URL` | Optional API origin embedded into native builds; leave unset for web/same-origin deployments. |
| `CAPACITOR_SERVER_URL` | Optional hosted web URL for Capacitor shell. |
| `CORS_ORIGINS` | Comma-separated allowed web and Capacitor origins. |
| `ADMIN_USERNAME` | Initial seeded admin username (required alongside `ADMIN_PASSWORD` when seeding the first admin account). |
| `ADMIN_PASSWORD` | Password used to seed the initial administrator account hash in SQLite. |
| `WHISPER_MODEL` | Local `faster-whisper` model size (`tiny`, `base`, `small`, `medium`; defaults to `small`). |
| `WHISPER_DEMUCS_TIMEOUT` | Optional timeout (seconds) for Demucs subprocess fallback during vocal isolation (defaults to `180`). |
| `DEMUCS_MODEL` | Demucs model override for subprocess fallback (in-process engine uses `htdemucs_6s` and `htdemucs_ft`). |
| `DEMUCS_PYTHON` | Python executable with Demucs installed. |
| `GEMINI_API_KEY` | Optional server-side Gemini API key (only used if explicitly invoking `engine: "gemini"`). |
| `CHORD_MODEL_PATH` | Optional override path for master `.keras` chord model. |
| `PORT` / `HOST` | Uvicorn bind port and host (defaults `8000` / `0.0.0.0`). |

## Permanent Production Server Deployment

`ChordLab` uses a unified single-port Docker server (`Dockerfile`) that builds both SPAs (`/` and `/admin/`) and runs FastAPI, TensorFlow CQT-ACR, `faster-whisper`, Demucs, and SQLite from one container (`$PORT`, default `8000`).

> **Note:** Previous quick tunnels (`*.trycloudflare.com`) are temporary and change URL on restart, and `chordlab-backend-7myv.onrender.com` currently returns `404`. To get a **permanent HTTPS URL**, deploy this repo using one of the options below.

### Option 1: Hugging Face Spaces (Docker — Free 16 GB RAM, Recommended for ML)
Best free option for TensorFlow + `faster-whisper` + Demucs (won't OOM like 512 MB free tiers):
1. Create a new Space on Hugging Face → SDK: **Docker** (Blank).
2. Connect/push this repository (`app_port: 8000` in Space README metadata or set `PORT=7860`).
3. Add Secrets in Space Settings: `ADMIN_USERNAME`, `ADMIN_PASSWORD`, optional `GEMINI_API_KEY`, `WHISPER_MODEL=base`.
4. Your permanent HTTPS URL will be `https://<your-user>-<space-name>.hf.space`.

### Option 2: Render Blueprint (`render.yaml`)
1. Go to [Render Dashboard](https://dashboard.render.com/) → **New** → **Blueprint** → select `jebpro267-dot/CHORDLAB`.
2. Render automatically reads [`render.yaml`](render.yaml) and builds [`Dockerfile`](Dockerfile).
3. Set `ADMIN_PASSWORD` (and optional `GEMINI_API_KEY`) when prompted. Choose a plan with **>= 2 GB RAM** if running TensorFlow + Whisper + Demucs together.

### Option 3: Docker Compose on any VPS (Oracle Cloud Always-Free, DigitalOcean, Hetzner, etc.)
```sh
cp .env.example .env
# Edit .env with strong ADMIN_PASSWORD
docker compose up -d --build
```
Mount `./backend/data` (configured in `docker-compose.yml`) so SQLite users, settings, trained `.keras` models, and cached Whisper weights persist across restarts. Put Caddy or Nginx in front for automatic HTTPS.

### Option 4: Named Cloudflare Tunnel (Permanent URL hosted from your own PC)
Unlike temporary quick tunnels (`trycloudflare.com`), a **named tunnel** requires a free Cloudflare account + domain:
```sh
cloudflared tunnel login
cloudflared tunnel create chordlab
cloudflared tunnel route dns chordlab api.yourdomain.com
cloudflared tunnel run --url http://127.0.0.1:8000 chordlab
```

## Native Android Build (Capacitor)

```sh
npm run build
npm run build:admin
npx cap copy android
cd android && ./gradlew assembleDebug
# Copy android/app/build/outputs/apk/debug/app-debug.apk -> ChordLab.apk
```

After deploying a permanent HTTPS server, set `VITE_BACKEND_URL` at build time or switch to it at runtime via **Server: (Change)** on the sign-in screen or in `/settings` (release builds require HTTPS for remote hosts).
