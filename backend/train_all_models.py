"""Train ALL ChordLab neural models end-to-end and write honest held-out metrics.

Trains:
  1. CQT-ACR Chord Models (English, Hindi, Tamil, Master)
  2. Neural Transliteration BiGRU Seq2Seq Models (Hindi -> Hinglish, Tamil -> Tanglish)
  3. Multilingual Lyrics Generator GRU LMs (English, Hindi, Tamil)
  4. Stem Classifier CNN (retrained with current stem dataset)

Writes results to backend/data/evaluation_metrics.json.
"""
from __future__ import annotations

import json
import os
import time
from pathlib import Path

os.environ["TF_CPP_MIN_LOG_LEVEL"] = "2"

from backend.train_chord_model import train_acr_models
from backend.train_lyrics_model import SUPPORTED_LANGS, train_lyrics_lang
from backend.train_stem_model import train_stem_classifier
from backend.train_translit_model import build_hindi_corpus, train_language

ROOT = Path(__file__).resolve().parent.parent
METRICS_PATH = ROOT / "backend/data/evaluation_metrics.json"


def main() -> None:
    t0 = time.perf_counter()
    data_dir = ROOT / "backend/data"
    metrics: dict = {}
    if METRICS_PATH.is_file():
        try:
            metrics = json.loads(METRICS_PATH.read_text(encoding="utf-8"))
        except Exception:
            metrics = {}

    # 1. Upgraded 24-bin CQT+Bass CRNN+Attention ACR Models (leak-free splits!)
    print("\n" + "=" * 64)
    print("STEP 1/4: Training CRNN+Attention ACR Models (EN, HI, TA, Master)")
    print("=" * 64)
    acr_res = train_acr_models(data_dir, epochs=12, seed=42, language="all", rebuild=False, tracks_per_lang=140)
    metrics["tensorflow_acr"] = acr_res

    # 2. Upgraded BiGRU Attention Transliteration Seq2Seq Models (HI->Hinglish, TA->Tanglish)
    print("\n" + "=" * 64)
    print("STEP 2/4: Training BiGRU Attention Transliteration Models (HI, TA)")
    print("=" * 64)
    hi_pairs = build_hindi_corpus()
    hi_meta = train_language("hindi", hi_pairs, epochs=16, seed=42)
    ta_pairs = json.loads((ROOT / "src/lib/tanglish-lexicon.json").read_text(encoding="utf-8"))
    ta_meta = train_language("tamil", ta_pairs, epochs=16, seed=42)
    metrics["transliteration"] = {
        "hindi_to_hinglish": {
            "architecture": hi_meta.get("architecture", "bigru_attention_seq2seq"),
            "train_pairs": hi_meta["train_pairs"],
            "val_pairs": hi_meta["val_pairs"],
            "val_char_accuracy_pct": hi_meta["val_char_accuracy_pct"],
            "val_exact_word_accuracy_pct": hi_meta["val_exact_word_accuracy_pct"],
            "val_cer_pct": hi_meta.get("val_cer_pct"),
            "val_loss": hi_meta["val_loss"],
        },
        "tamil_to_tanglish": {
            "architecture": ta_meta.get("architecture", "bigru_attention_seq2seq"),
            "train_pairs": ta_meta["train_pairs"],
            "val_pairs": ta_meta["val_pairs"],
            "val_char_accuracy_pct": ta_meta["val_char_accuracy_pct"],
            "val_exact_word_accuracy_pct": ta_meta["val_exact_word_accuracy_pct"],
            "val_cer_pct": ta_meta.get("val_cer_pct"),
            "val_loss": ta_meta["val_loss"],
        },
    }

    # 3. Upgraded Multilingual Lyrics Generator GRU+LayerNorm LMs (EN, HI, TA)
    print("\n" + "=" * 64)
    print("STEP 3/4: Training Multilingual Lyrics Generator Models (EN, HI, TA)")
    print("=" * 64)
    lyrics_metrics = {}
    for lang in SUPPORTED_LANGS:
        lyrics_metrics[lang] = train_lyrics_lang(lang, epochs=35, seq_len=10, seed=42)
    metrics["lyrics_generator"] = lyrics_metrics

    # 4. Upgraded BatchNorm Stem Classifier CNN (leak-free track-level split!)
    print("\n" + "=" * 64)
    print("STEP 4/4: Retraining BatchNorm Neural Stem Classifier (Track-Level Split)")
    print("=" * 64)
    train_stem_classifier(data_dir, epochs=12, seed=42)

    elapsed = round(time.perf_counter() - t0, 1)
    metrics["trained_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
    metrics["total_training_seconds"] = elapsed
    METRICS_PATH.write_text(json.dumps(metrics, indent=2, ensure_ascii=False), encoding="utf-8")

    print("\n" + "=" * 64)
    print(f"ALL MODELS TRAINED in {elapsed}s! Metrics saved to {METRICS_PATH}")
    print("=" * 64)
    print(json.dumps(metrics, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
