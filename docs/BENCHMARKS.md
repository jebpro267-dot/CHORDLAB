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
