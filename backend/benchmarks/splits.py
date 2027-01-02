"""Deterministic song-level train/val/test splits persisted as JSON manifests.

Guarantees zero track or window leakage between training and evaluation runs.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent.parent
SPLITS_DIR = ROOT / "backend/benchmarks/splits"


def _stable_sort_key(track_id: str, seed: int) -> str:
    return hashlib.sha256(f"{seed}:{track_id}".encode("utf-8")).hexdigest()


def build_or_load_split(
    name: str,
    track_ids: list[str],
    test_ratio: float = 0.2,
    val_ratio: float = 0.0,
    seed: int = 42,
    force_rebuild: bool = False,
) -> dict[str, Any]:
    """Return a deterministic track-level split manifest for ``name``.

    Persists the split under ``backend/benchmarks/splits/{name}.json``. If the
    manifest already exists and contains the exact same track set (and
    ``force_rebuild`` is False), it is reused untouched so repeated runs remain
    strictly comparable.
    """
    SPLITS_DIR.mkdir(parents=True, exist_ok=True)
    manifest_path = SPLITS_DIR / f"{name}.json"
    unique_ids = sorted(set(track_ids))

    if manifest_path.is_file() and not force_rebuild:
        try:
            existing = json.loads(manifest_path.read_text(encoding="utf-8"))
            all_existing = set(
                existing.get("train", [])
                + existing.get("val", [])
                + existing.get("test", [])
            )
            if all_existing == set(unique_ids) and len(unique_ids) > 0:
                return existing
        except (OSError, json.JSONDecodeError):
            pass

    ordered = sorted(unique_ids, key=lambda tid: _stable_sort_key(tid, seed))
    n = len(ordered)
    n_test = max(1, int(round(n * test_ratio))) if n >= 2 else 0
    n_val = max(1, int(round(n * val_ratio))) if (val_ratio > 0 and n >= 3) else 0
    # Ensure train is non-empty when we have >= 2 tracks
    while n_test + n_val >= n and n_test > 1:
        n_test -= 1
    while n_test + n_val >= n and n_val > 0:
        n_val -= 1

    test_ids = sorted(ordered[:n_test])
    val_ids = sorted(ordered[n_test : n_test + n_val])
    train_ids = sorted(ordered[n_test + n_val :])

    manifest = {
        "name": name,
        "seed": seed,
        "total_tracks": n,
        "test_ratio": test_ratio,
        "val_ratio": val_ratio,
        "train": train_ids,
        "val": val_ids,
        "test": test_ids,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest
