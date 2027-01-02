"""Meter (3/4, 4/4, 6/8), downbeat phase tracking, and structural section segmentation."""
from __future__ import annotations

from typing import Any


def detect_meter_and_downbeats(
    beats: list[float],
    chords: list[dict[str, Any]],
    samples: Any = None,
    sr: int = 22050,
    hop_length: int = 1024,
) -> tuple[int, list[float], int]:
    """Estimate time signature (3, 4, or 6), downbeat timestamps, and phase offset.

    Combines harmonic change alignment (chords strongly prefer changing on beat 1)
    with low-frequency kick/bass onset accent energy when samples are provided.
    """
    import numpy as np

    if len(beats) < 4:
        return 4, [beats[0]] if beats else [], 0

    beat_arr = np.asarray(beats, dtype=np.float32)
    n_beats = len(beat_arr)

    # Harmonic change indicator on each beat (1.0 when chord changes at beat i)
    chord_changes = np.zeros(n_beats, dtype=np.float32)
    prev_lbl = None
    for i, bt in enumerate(beat_arr):
        lbl = next(
            (str(c.get("label", "N")) for c in chords if float(c.get("start", 0)) <= bt < float(c.get("end", 0))),
            "N",
        )
        if prev_lbl is not None and lbl != prev_lbl and lbl != "N":
            chord_changes[i] = 1.0
        prev_lbl = lbl

    # Accent strength per beat from low-frequency RMS energy envelope
    accent = np.zeros(n_beats, dtype=np.float32)
    if samples is not None and len(samples) > sr:
        try:
            win = max(1, int(sr * 0.08))
            for i, bt in enumerate(beat_arr):
                s0 = max(0, int(bt * sr))
                s1 = min(len(samples), s0 + win)
                if s1 > s0:
                    seg = samples[s0:s1]
                    accent[i] = float(np.sqrt(np.mean(seg * seg)))
            peak = float(np.max(accent))
            if peak > 1e-6:
                accent /= peak
        except Exception:
            pass

    best_score = -1e9
    best_bpb = 4
    best_phase = 0

    for bpb, prior in ((4, 1.08), (3, 1.0), (6, 0.90)):
        if n_beats < bpb * 2:
            continue
        for phase in range(bpb):
            mask = (np.arange(n_beats) - phase) % bpb == 0
            down_mean = float(np.mean(chord_changes[mask] + 0.55 * accent[mask]))
            off_mean = float(np.mean(chord_changes[~mask] + 0.55 * accent[~mask]))
            score = (down_mean - 0.5 * off_mean) * prior
            if score > best_score:
                best_score = score
                best_bpb = bpb
                best_phase = phase

    downbeats = [round(float(beat_arr[i]), 3) for i in range(best_phase, n_beats, best_bpb)]
    return best_bpb, downbeats, best_phase


def segment_sections(
    chroma: Any,
    duration: float,
    hop_length: int = 1024,
    sr: int = 22050,
    min_section_sec: float = 10.0,
    max_sections: int = 12,
) -> list[dict[str, Any]]:
    """Detect structural song sections via checkerboard novelty on chroma self-similarity.

    Labels repeated high-energy blocks conservatively as ``Chorus`` / ``Verse`` /
    ``Bridge``, with ``Intro`` / ``Outro`` at song boundaries.
    """
    import numpy as np

    if chroma is None or len(chroma) < 20 or duration < 20.0:
        return [{"start": 0.0, "end": round(float(duration), 3), "label": "Verse"}]

    frame_sec = hop_length / float(sr)
    # Pool chroma into ~1-second blocks for fast, robust self-similarity
    pool = max(1, int(round(1.0 / frame_sec)))
    n_blocks = max(1, len(chroma) // pool)
    if n_blocks < 16:
        return [{"start": 0.0, "end": round(float(duration), 3), "label": "Verse"}]

    blocks = np.stack([
        np.mean(chroma[i * pool : (i + 1) * pool], axis=0) for i in range(n_blocks)
    ]).astype(np.float32)
    norms = np.linalg.norm(blocks, axis=1, keepdims=True)
    norms[norms == 0] = 1.0
    blocks_n = blocks / norms
    ssm = blocks_n @ blocks_n.T  # (n_blocks, n_blocks) in [0, 1]

    # Gaussian-tapered Foote checkerboard kernel (half-width K = 6s)
    k = min(6, n_blocks // 4)
    if k < 2:
        return [{"start": 0.0, "end": round(float(duration), 3), "label": "Verse"}]

    size = 2 * k
    coords = np.linspace(-1.0, 1.0, size, dtype=np.float32)
    gx, gy = np.meshgrid(coords, coords)
    gauss = np.exp(-2.0 * (gx * gx + gy * gy))
    signs = np.ones((size, size), dtype=np.float32)
    signs[:k, k:] = -1.0
    signs[k:, :k] = -1.0
    kernel = signs * gauss

    novelty = np.zeros(n_blocks, dtype=np.float32)
    for i in range(k, n_blocks - k):
        patch = ssm[i - k : i + k, i - k : i + k]
        novelty[i] = max(0.0, float(np.sum(patch * kernel)))

    peak_nov = float(np.max(novelty))
    if peak_nov <= 1e-6:
        return [{"start": 0.0, "end": round(float(duration), 3), "label": "Verse"}]
    novelty /= peak_nov

    # Pick well-separated novelty peaks above threshold
    min_gap = max(4, int(round(min_section_sec / (pool * frame_sec))))
    threshold = 0.42
    candidates = [
        (i, float(novelty[i]))
        for i in range(k, n_blocks - k)
        if novelty[i] >= threshold
        and novelty[i] >= novelty[i - 1]
        and novelty[i] >= novelty[i + 1]
    ]
    candidates.sort(key=lambda pair: pair[1], reverse=True)

    boundaries = [0, n_blocks]
    chosen: list[int] = []
    for idx, _score in candidates:
        if len(chosen) >= max_sections - 1:
            break
        if all(abs(idx - b) >= min_gap for b in boundaries + chosen):
            chosen.append(idx)
    boundaries = sorted([0, *chosen, n_blocks])

    # Cluster sections by mean chroma similarity to distinguish Chorus / Verse / Bridge
    raw_sections: list[dict[str, Any]] = []
    vecs: list[np.ndarray] = []
    for s_idx in range(len(boundaries) - 1):
        b0, b1 = boundaries[s_idx], boundaries[s_idx + 1]
        v = np.mean(blocks_n[b0:b1], axis=0)
        vn = float(np.linalg.norm(v)) or 1.0
        vecs.append(v / vn)
        raw_sections.append({
            "start": round(float(b0 * pool * frame_sec), 3),
            "end": round(min(float(duration), float(b1 * pool * frame_sec)), 3),
            "label": "Verse",
        })

    # Assign cluster IDs (cosine >= 0.88 -> same repeating musical section)
    clusters: list[int] = []
    cluster_reps: list[np.ndarray] = []
    for v in vecs:
        assigned = -1
        for ci, rep in enumerate(cluster_reps):
            if float(np.dot(v, rep)) >= 0.88:
                assigned = ci
                break
        if assigned < 0:
            assigned = len(cluster_reps)
            cluster_reps.append(v)
        clusters.append(assigned)

    counts = {c: clusters.count(c) for c in set(clusters)}
    most_common = max(counts.items(), key=lambda item: item[1])[0] if counts else 0

    for i, sec in enumerate(raw_sections):
        dur = sec["end"] - sec["start"]
        if i == 0 and dur <= 22.0 and counts.get(clusters[i], 0) == 1:
            sec["label"] = "Intro"
        elif i == len(raw_sections) - 1 and dur <= 26.0 and counts.get(clusters[i], 0) == 1:
            sec["label"] = "Outro"
        elif counts.get(clusters[i], 0) >= 2 and clusters[i] == most_common:
            sec["label"] = "Chorus"
        elif counts.get(clusters[i], 0) == 1 and 0 < i < len(raw_sections) - 1:
            sec["label"] = "Bridge"
        else:
            sec["label"] = "Verse"

    return raw_sections
