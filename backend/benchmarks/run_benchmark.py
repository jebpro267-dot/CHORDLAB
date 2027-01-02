"""Leak-free ChordLab benchmark runner reporting full MIREX metrics.

Fixes previous issues in backend/evaluate_accuracy.py:
- Uses persisted deterministic song-level split manifests (zero track/window leakage).
- Evaluates the Master model explicitly instead of falling back to language-specific routing.
- Merges sections atomically into backend/data/evaluation_metrics.json (never clobbers).
- Supports user-imported real tracks in backend/data/benchmarks/custom/.
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import time
from pathlib import Path
from typing import Any

import numpy as np

os.environ["TF_CPP_MIN_LOG_LEVEL"] = "3"

ROOT = Path(__file__).resolve().parent.parent.parent
METRICS_PATH = ROOT / "backend/data/evaluation_metrics.json"
CUSTOM_DIR = ROOT / "backend/data/benchmarks/custom"

from backend.benchmarks.metrics import (
    aggregate_metrics,
    bpm_accuracy,
    evaluate_chord_sequence,
    event_f1,
    key_weighted_score,
)
from backend.benchmarks.splits import build_or_load_split


def _resolve_audio(ann_path: Path, ann: dict[str, Any]) -> Path | None:
    audio_dir = ann_path.parent.parent / "audio"
    if ann.get("audio_file"):
        cand = audio_dir / str(ann["audio_file"])
        if cand.is_file():
            return cand
    for ext in (".wav", ".mp3", ".flac", ".m4a", ".ogg"):
        cand = audio_dir / (ann_path.stem + ext)
        if cand.is_file():
            return cand
    return None


def _eval_track_set(
    ann_paths: list[Path],
    language: str,
    use_master_direct: bool = False,
) -> dict[str, Any]:
    from backend.chord_model import analyze_audio

    rows: list[dict[str, float]] = []
    key_scores: list[float] = []
    beat_f1s: list[float] = []
    downbeat_f1s: list[float] = []
    section_f1s: list[float] = []
    bpm_exact_hits = 0
    bpm_oct_hits = 0
    bpm_total = 0

    for ann_path in ann_paths:
        ann = json.loads(ann_path.read_text(encoding="utf-8"))
        audio_path = _resolve_audio(ann_path, ann)
        if not audio_path:
            continue
        audio_bytes = audio_path.read_bytes()
        lang_arg = "master" if use_master_direct else language
        pred = analyze_audio(audio_bytes, language=lang_arg, return_features=False)
        gt_events = ann.get("events", [])
        metrics = evaluate_chord_sequence(
            pred.get("chords", []),
            gt_events,
            duration=min(float(pred.get("duration", 0.0)), float(ann.get("duration", 0.0))) or None,
        )
        if metrics:
            rows.append(metrics)

        if ann.get("key") and pred.get("key"):
            key_scores.append(key_weighted_score(str(pred["key"]), str(ann["key"])))
        if ann.get("beats") and pred.get("beats"):
            beat_f1s.append(event_f1(list(pred["beats"]), list(ann["beats"]), tolerance=0.07))
        if ann.get("downbeats") and pred.get("downbeats"):
            downbeat_f1s.append(event_f1(list(pred["downbeats"]), list(ann["downbeats"]), tolerance=0.07))
        if ann.get("sections") and pred.get("sections"):
            ref_bounds = [float(s["start"]) for s in ann["sections"] if float(s.get("start", 0)) > 0.5]
            pred_bounds = [float(s["start"]) for s in pred["sections"] if float(s.get("start", 0)) > 0.5]
            section_f1s.append(event_f1(pred_bounds, ref_bounds, tolerance=3.0))
        if ann.get("bpm") and pred.get("bpm"):
            ex, oc = bpm_accuracy(float(pred["bpm"]), float(ann["bpm"]))
            bpm_total += 1
            if ex:
                bpm_exact_hits += 1
            if oc:
                bpm_oct_hits += 1

    agg = aggregate_metrics(rows)
    out: dict[str, Any] = {
        "test_tracks": len(rows),
        "chord_accuracy_pct": agg.get("majmin_pct", 0.0),
        "root_accuracy_pct": agg.get("root_pct", 0.0),
        "mirex": agg,
    }
    if key_scores:
        out["key_weighted_pct"] = round((sum(key_scores) / len(key_scores)) * 100.0, 2)
    if beat_f1s:
        out["beat_f1_pct"] = round((sum(beat_f1s) / len(beat_f1s)) * 100.0, 2)
    if downbeat_f1s:
        out["downbeat_f1_pct"] = round((sum(downbeat_f1s) / len(downbeat_f1s)) * 100.0, 2)
    if section_f1s:
        out["section_boundary_f1_pct"] = round((sum(section_f1s) / len(section_f1s)) * 100.0, 2)
    if bpm_total:
        out["bpm_exact_pct"] = round((bpm_exact_hits / bpm_total) * 100.0, 2)
        out["bpm_octave_pct"] = round((bpm_oct_hits / bpm_total) * 100.0, 2)
    return out


def evaluate_stem_classifier_track_level() -> dict[str, Any]:
    """Evaluate stem classifier using a strict track-level split (zero window leakage)."""
    import tensorflow as tf
    from backend.stem_model import STEM_LABELS_PATH, STEM_MODEL_PATH
    from backend.train_stem_model import extract_mel_windows

    stem_files = [Path(p) for p in sorted(glob.glob(str(ROOT / "backend/data/stems/*/*.wav")))]
    if not stem_files or not STEM_MODEL_PATH.is_file() or not STEM_LABELS_PATH.is_file():
        return {}

    labels = json.loads(STEM_LABELS_PATH.read_text(encoding="utf-8"))
    model = tf.keras.models.load_model(STEM_MODEL_PATH)

    track_ids = [f"{p.parent.name}/{p.name}" for p in stem_files]
    split = build_or_load_split("stems_v1", track_ids, test_ratio=0.2, seed=42)
    test_set = set(split["test"])
    test_files = [p for p in stem_files if f"{p.parent.name}/{p.name}" in test_set]

    correct_by_stem = {s: 0 for s in labels}
    total_by_stem = {s: 0 for s in labels}

    for wav_path in test_files:
        true_stem = wav_path.parent.name
        if true_stem not in labels:
            continue
        windows = extract_mel_windows(wav_path)
        if len(windows) == 0:
            continue
        probs = model.predict(windows, verbose=0)
        pred_stem = labels[int(np.argmax(np.mean(probs, axis=0)))]
        total_by_stem[true_stem] += 1
        if pred_stem == true_stem:
            correct_by_stem[true_stem] += 1

    total_samples = sum(total_by_stem.values())
    total_correct = sum(correct_by_stem.values())
    overall_acc = (total_correct / total_samples * 100.0) if total_samples > 0 else 0.0
    per_stem = {
        s: {
            "correct": correct_by_stem[s],
            "total": total_by_stem[s],
            "accuracy_pct": round((correct_by_stem[s] / total_by_stem[s] * 100.0) if total_by_stem[s] else 0.0, 2),
        }
        for s in labels
    }
    return {
        "split_manifest": "backend/benchmarks/splits/stems_v1.json",
        "test_tracks": total_samples,
        "overall_accuracy_pct": round(overall_acc, 2),
        "per_stem": per_stem,
    }


def _atomic_merge_metrics(section_updates: dict[str, Any]) -> dict[str, Any]:
    existing: dict[str, Any] = {}
    if METRICS_PATH.is_file():
        try:
            existing = json.loads(METRICS_PATH.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            existing = {}
    existing.update(section_updates)
    existing["updated_at_epoch"] = int(time.time())
    METRICS_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = METRICS_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(existing, indent=2), encoding="utf-8")
    tmp.replace(METRICS_PATH)
    return existing


def run_benchmark(include_stems: bool = True, max_per_lang: int = 0) -> dict[str, Any]:
    tf_results: dict[str, Any] = {}
    all_test_paths: list[Path] = []

    for lang in ("english", "hindi", "tamil"):
        ann_dir = ROOT / "backend/data/datasets" / lang / "annotations"
        ann_files = sorted(ann_dir.glob("*.json"))
        if not ann_files:
            continue
        split = build_or_load_split(f"acr_{lang}_v1", [p.stem for p in ann_files], test_ratio=0.2, seed=42)
        test_ids = set(split["test"])
        test_paths = [p for p in ann_files if p.stem in test_ids]
        if max_per_lang > 0:
            test_paths = test_paths[:max_per_lang]
        all_test_paths.extend(test_paths)
        print(f"Evaluating synthetic [{lang}] ({len(test_paths)} held-out tracks)...")
        tf_results[lang] = _eval_track_set(test_paths, language=lang)

    if all_test_paths:
        print(f"Evaluating [master] directly on {len(all_test_paths)} combined held-out tracks...")
        tf_results["master"] = _eval_track_set(all_test_paths, language="master", use_master_direct=True)

    updates: dict[str, Any] = {"tensorflow_acr_mirex": tf_results, "synthetic_disclaimer": True}

    custom_ann_dir = CUSTOM_DIR / "annotations"
    if custom_ann_dir.is_dir():
        custom_files = sorted(custom_ann_dir.glob("*.json"))
        if custom_files:
            print(f"Evaluating real-world custom set ({len(custom_files)} tracks)...")
            updates["real_world_custom_mirex"] = _eval_track_set(custom_files, language="auto")

    if include_stems:
        print("Evaluating stem classifier on leak-free track-level split...")
        updates["stem_classifier_track_split"] = evaluate_stem_classifier_track_level()

    return _atomic_merge_metrics(updates)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run leak-free ChordLab MIREX benchmarks")
    parser.add_argument("--skip-stems", action="store_true")
    parser.add_argument("--max-per-lang", type=int, default=0)
    args = parser.parse_args()
    merged = run_benchmark(include_stems=not args.skip_stems, max_per_lang=args.max_per_lang)
    print(json.dumps(merged.get("tensorflow_acr_mirex", {}), indent=2))
    print(f"Saved merged metrics atomically to {METRICS_PATH}")


if __name__ == "__main__":
    main()
