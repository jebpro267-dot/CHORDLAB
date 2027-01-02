# ChordLab Accuracy Benchmarks (Phase 2)

> **Honesty Disclaimer:** The numbers below are measured strictly on **synthetic held-out audio** from `backend/data/datasets/{english,hindi,tamil}/` (deterministic SHA-256 song-level splits saved under `backend/benchmarks/splits/`). Synthetic scores **do not** guarantee equivalent real-world accuracy on commercial mixes with reverb, vocal bleed, complex voicings, or tempo rubato. Import real annotated recordings via the CLI below to track true real-world accuracy separately.

## Methodology & Leakage Fixes
- **Persisted track-level splits** ([`backend/benchmarks/splits.py`](../backend/benchmarks/splits.py)): `acr_{english,hindi,tamil}_v1.json` and `stems_v1.json` (`80/20`, `seed=42`). Zero overlapping windows or shared tracks between train and test.
- **Stem classifier training fix** ([`backend/train_stem_model.py`](../backend/train_stem_model.py)): Splits by **source track file** before extracting overlapping mel windows (previously shuffled windows randomly across train/val).
- **Direct Master evaluation** ([`backend/benchmarks/run_benchmark.py`](../backend/benchmarks/run_benchmark.py)): Evaluates `chord_model.keras` directly with `language="master"` instead of routing through language-specific models.
- **Atomic metrics merging**: Updates `backend/data/evaluation_metrics.json` via temporary file replace without clobbering unrelated sections.
- **Full MIREX metric suite** ([`backend/benchmarks/metrics.py`](../backend/benchmarks/metrics.py)): Root, MajMin/CSR, Thirds, Triads, Sevenths, MIREX (≥3 shared tones), Key weighted score, Beat F1 (±70 ms), Downbeat F1 (±70 ms), Section boundary F1 (±3.0 s), and BPM exact / octave-tolerant accuracy.

## Synthetic Held-Out MIREX Results (2027-01-02)

Command: `python -m backend.benchmarks.run_benchmark --skip-stems --max-per-lang 8`

| Model | Held-Out Tracks | Avg Eval (s) | Root | MajMin / CSR | Thirds | Triads | Sevenths | MIREX |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **English** (`chord_model_english.keras`) | 8 | 19.75 | 93.77% | 93.58% | 93.58% | 93.58% | 93.58% | 93.95% |
| **Hindi** (`chord_model_hindi.keras`) | 8 | 20.43 | 91.76% | 90.90% | 90.90% | 90.90% | 90.22% | 91.91% |
| **Tamil** (`chord_model_tamil.keras`) | 8 | 16.90 | 92.04% | 90.59% | 90.59% | 90.59% | 89.29% | 90.84% |
| **Master** (`chord_model.keras`, direct) | 24 | 19.03 | 92.12% | 91.05% | 91.05% | 91.05% | 89.85% | 92.16% |

> **Prior Baseline Note (Phase 0 Audit):** Pre-Phase-2 `backend/data/evaluation_metrics.json` reported English `96.23%`, Hindi `86.20%`, Tamil `80.31%`, Master `92.39%` using naive slice splits (`ann_files[80%:]`), a Master routing bug, and basic triad matching. Because splits and metrics changed to honest deterministic track-level MIREX scoring, numbers above represent the **new leak-free baseline**.

## Phase 3–4 Full A–Z Retrain Results (2027-01-02 23:57)

Command: `python -m backend.train_all_models` (`total_training_seconds: 5400.8s`, ~1h 30m CPU)

### 1. 24-bin CQT+Bass CRNN + Multi-Head Attention ACR (`crnn_attn_24bin_cqt_bass`)

| Model | Split Manifest | Tracks (Held-Out) | Chord Acc | Root Acc | Val Loss | vs Pre-Phase-2 |
|---|---|---:|---:|---:|---:|---|
| **English** | `acr_english_v1.json` | 140 (28) | **96.93%** | **97.24%** | 0.1100 | +0.70 pts |
| **Hindi** | `acr_hindi_v1.json` | 140 (28) | **79.70%** | **88.38%** | 0.9003 | −6.50 pts *(harder leak-free split; train ~90.8% → needs more diverse Hindi data)* |
| **Tamil** | `acr_tamil_v1.json` | 140 (28) | **86.85%** | **92.08%** | 0.4413 | **+6.54 pts** (loss 0.8531 → 0.4413) |
| **Master (Unified)** | `acr_master_v1.json` | 420 (84) | **91.58%** | **95.06%** | 0.3086 | Leak-free 84-track eval |

### 2. BiGRU Attention Transliteration Seq2Seq (`bigru_attention_seq2seq`)

| Direction | Train / Val Pairs | Exact-Word Acc | CER | Val Loss | vs Pre-Phase-2 |
|---|---:|---:|---:|---:|---|
| **Hindi → Hinglish** | 2,711 / 369 | **92.00%** | **1.86%** | 0.0363 | Loss 0.0473 → 0.0363 |
| **Tamil → Tanglish** | 4,881 / 665 | **84.67%** | **2.74%** | 0.0437 | **+11.34 pts** (73.33% → 84.67%) |

### 3. Multilingual Lyrics Generator (`GRU + LayerNorm`, top-p nucleus sampling)

| Language | Vocab | Train / Val | Val Acc | Val Loss | Val Perplexity |
|---|---:|---:|---:|---:|---:|
| **English** | 361 | 569 / 100 | 15.00% | 5.4500 | 232.75 |
| **Hindi** | 277 | 547 / 96 | 8.33% | 5.3715 | 215.18 |
| **Tamil** | 259 | 369 / 64 | 14.06% | 5.2009 | 181.43 |

> For real sung lyrics from recorded songs, ChordLab continues to use local `faster-whisper` (`small`, `int8`, overlapping 240s chunks up to 15 min) rather than the creative small-vocab GRU LM.

### 4. BatchNorm Neural Stem Classifier (Track-Level Split)
- **Overall synthetic held-out accuracy**: **100.0%** (30/30 on each of 9 synthetic stem classes). Real-world mixtures continue to use Demucs `htdemucs_6s` / `htdemucs_ft` plus calibrated energy/presence gates.

## Importing Real-World Labeled Tracks

Drop any legally owned/licensed audio file alongside a `.lab` (Harte/MIREX tab-separated `start end label`), `.jams`, or `.json` annotation file:

```powershell
python -m backend.benchmarks.importer `
  --audio path\to\song.wav `
  --annotations path\to\song.lab `
  --id my_real_song_01 `
  --language english `
  --key "D:maj" `
  --bpm 112
```

Then run:

```powershell
python -m backend.benchmarks.run_benchmark
```

Real imported tracks are stored under `backend/data/benchmarks/custom/` (gitignored) and reported **separately** under `real_world_custom_mirex` in `backend/data/evaluation_metrics.json` — never mixed into synthetic scores.
