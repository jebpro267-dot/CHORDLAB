"""Standard MIREX evaluation metrics for chords, keys, beats, downbeats, and sections."""
from __future__ import annotations

import math
from typing import Any

PITCH_MAP: dict[str, int] = {
    "C": 0, "B#": 0,
    "C#": 1, "Db": 1,
    "D": 2,
    "D#": 3, "Eb": 3,
    "E": 4, "Fb": 4,
    "F": 5, "E#": 5,
    "F#": 6, "Gb": 6,
    "G": 7,
    "G#": 8, "Ab": 8,
    "A": 9,
    "A#": 10, "Bb": 10,
    "B": 11, "Cb": 11,
}

# Canonical interval sets relative to chord root (0..11)
QUALITY_INTERVALS: dict[str, tuple[int, ...]] = {
    "maj": (0, 4, 7),
    "min": (0, 3, 7),
    "dim": (0, 3, 6),
    "aug": (0, 4, 8),
    "sus2": (0, 2, 7),
    "sus4": (0, 5, 7),
    "7": (0, 4, 7, 10),
    "maj7": (0, 4, 7, 11),
    "min7": (0, 3, 7, 10),
    "minmaj7": (0, 3, 7, 11),
    "dim7": (0, 3, 6, 9),
    "hdim7": (0, 3, 6, 10),
    "6": (0, 4, 7, 9),
    "min6": (0, 3, 7, 9),
}


def parse_chord_label(raw: str) -> tuple[int | None, str, frozenset[int]]:
    """Parse Harte (`A:min7/b3`) or lead-sheet (`Am7`, `N`) into ``(root_pc, quality, pcs)``."""
    token = (raw or "").strip().split("/", 1)[0]
    if not token or token.upper() in ("N", "X", "NC", "N.C."):
        return None, "N", frozenset()

    if ":" in token:
        root_str, q_str = token.split(":", 1)
    else:
        root_str = ""
        q_str = ""
        for cand in sorted(PITCH_MAP.keys(), key=len, reverse=True):
            if token.startswith(cand):
                root_str = cand
                q_str = token[len(cand):]
                break
    root_pc = PITCH_MAP.get(root_str)
    if root_pc is None:
        return None, "N", frozenset()

    ql = q_str.strip().lower().replace("(", "").replace(")", "")
    if ql in ("", "maj", "major"):
        qual = "maj"
    elif ql in ("minmaj7", "mmaj7"):
        qual = "minmaj7"
    elif ql.startswith("hdim") or "m7b5" in ql:
        qual = "hdim7"
    elif ql.startswith("dim7"):
        qual = "dim7"
    elif ql.startswith("dim"):
        qual = "dim"
    elif ql.startswith("aug"):
        qual = "aug"
    elif ql.startswith("sus2"):
        qual = "sus2"
    elif ql.startswith("sus4") or ql == "sus":
        qual = "sus4"
    elif ql.startswith("maj7"):
        qual = "maj7"
    elif ql.startswith("min7") or ql.startswith("m7"):
        qual = "min7"
    elif ql.startswith("min6") or ql.startswith("m6"):
        qual = "min6"
    elif ql.startswith("maj6") or ql == "6":
        qual = "6"
    elif ql.startswith("7") or ql.startswith("dom7") or ql.startswith("9") or ql.startswith("13"):
        qual = "7"
    elif ql.startswith("min") or ql.startswith("m"):
        qual = "min"
    else:
        qual = "maj"

    ivs = QUALITY_INTERVALS[qual]
    pcs = frozenset((root_pc + iv) % 12 for iv in ivs)
    return root_pc, qual, pcs


def _third_interval(qual: str) -> int | None:
    if qual in ("min", "min7", "minmaj7", "dim", "dim7", "hdim7", "min6"):
        return 3
    if qual in ("maj", "maj7", "7", "aug", "6"):
        return 4
    return None


def _fifth_interval(qual: str) -> int | None:
    if qual in ("dim", "dim7", "hdim7"):
        return 6
    if qual == "aug":
        return 8
    return 7


def _seventh_interval(qual: str) -> int | None:
    if qual in ("maj7", "minmaj7"):
        return 11
    if qual in ("7", "min7", "hdim7"):
        return 10
    if qual == "dim7":
        return 9
    return None


def score_chord_pair(pred: str, ref: str) -> dict[str, bool]:
    """Evaluate a single ``(pred, ref)`` chord pair across standard MIREX levels."""
    pr, pq, ppcs = parse_chord_label(pred)
    rr, rq, rpcs = parse_chord_label(ref)

    if pr is None or rr is None:
        exact_n = pr is None and rr is None
        return {
            "root": exact_n,
            "majmin": exact_n,
            "thirds": exact_n,
            "triads": exact_n,
            "sevenths": exact_n,
            "mirex": exact_n,
        }

    root_ok = pr == rr
    thirds_ok = root_ok and (_third_interval(pq) == _third_interval(rq))
    triads_ok = thirds_ok and (_fifth_interval(pq) == _fifth_interval(rq))
    sevenths_ok = triads_ok and (_seventh_interval(pq) == _seventh_interval(rq))

    p_mm = "min" if pq in ("min", "min7", "min6") else ("maj" if pq in ("maj", "maj7", "7", "6") else pq)
    r_mm = "min" if rq in ("min", "min7", "min6") else ("maj" if rq in ("maj", "maj7", "7", "6") else rq)
    majmin_ok = root_ok and (p_mm == r_mm)

    # MIREX standard: at least 3 pitch classes in common (or exact match for <3-note chords)
    shared = len(ppcs & rpcs)
    mirex_ok = shared >= min(3, len(rpcs)) if rpcs else False

    return {
        "root": root_ok,
        "majmin": majmin_ok,
        "thirds": thirds_ok,
        "triads": triads_ok,
        "sevenths": sevenths_ok,
        "mirex": mirex_ok,
    }


def evaluate_chord_sequence(
    pred_events: list[dict[str, Any]],
    ref_events: list[dict[str, Any]],
    duration: float | None = None,
    step: float = 0.1,
) -> dict[str, float]:
    """Compute duration-weighted MIREX chord metrics sampled at ``1/step`` Hz."""
    if not ref_events:
        return {}
    ref_end = max(float(e.get("end", 0.0)) for e in ref_events)
    pred_end = max((float(e.get("end", 0.0)) for e in pred_events), default=0.0)
    span = min(duration, ref_end) if duration else (min(pred_end, ref_end) if pred_end > 0 else ref_end)
    if span <= 0:
        return {}

    keys = ("root", "majmin", "thirds", "triads", "sevenths", "mirex")
    totals = {k: 0.0 for k in keys}
    elapsed = 0.0

    t = 0.0
    while t < span:
        ref_lbl = next(
            (str(e.get("chord") or e.get("label") or "N") for e in ref_events if float(e.get("start", 0)) <= t < float(e.get("end", 0))),
            "N",
        )
        pred_lbl = next(
            (str(e.get("label") or e.get("chord") or "N") for e in pred_events if float(e.get("start", 0)) <= t < float(e.get("end", 0))),
            "N",
        )
        res = score_chord_pair(pred_lbl, ref_lbl)
        for k in keys:
            if res[k]:
                totals[k] += step
        elapsed += step
        t += step

    if elapsed <= 0:
        return {}
    out = {f"{k}_pct": round((totals[k] / elapsed) * 100.0, 2) for k in keys}
    out["csr_pct"] = out["majmin_pct"]
    out["evaluated_seconds"] = round(elapsed, 2)
    return out


def parse_key_label(raw: str) -> tuple[int | None, str]:
    token = (raw or "").strip()
    if not token:
        return None, "major"
    if ":" in token:
        root_s, mode_s = token.split(":", 1)
        pc = PITCH_MAP.get(root_s.strip())
        mode = "minor" if "min" in mode_s.lower() else "major"
        return pc, mode
    for cand in sorted(PITCH_MAP.keys(), key=len, reverse=True):
        if token.startswith(cand):
            rest = token[len(cand):].strip().lower()
            mode = "minor" if rest.startswith("m") and not rest.startswith("maj") else "major"
            return PITCH_MAP[cand], mode
    return None, "major"


def key_weighted_score(pred_key: str, ref_key: str) -> float:
    """MIREX weighted key score: exact=1.0, fifth=0.5, relative=0.3, parallel=0.2."""
    p_pc, p_mode = parse_key_label(pred_key)
    r_pc, r_mode = parse_key_label(ref_key)
    if p_pc is None or r_pc is None:
        return 0.0
    if p_pc == r_pc and p_mode == r_mode:
        return 1.0
    if p_mode == r_mode and (p_pc - r_pc) % 12 in (5, 7):
        return 0.5
    if r_mode == "major" and p_mode == "minor" and p_pc == (r_pc + 9) % 12:
        return 0.3
    if r_mode == "minor" and p_mode == "major" and p_pc == (r_pc + 3) % 12:
        return 0.3
    if p_pc == r_pc and p_mode != r_mode:
        return 0.2
    return 0.0


def event_f1(pred_times: list[float], ref_times: list[float], tolerance: float = 0.07) -> float:
    """One-to-one greedy event F1 (used for beats, downbeats, and section boundaries)."""
    if not pred_times and not ref_times:
        return 1.0
    if not pred_times or not ref_times:
        return 0.0
    preds = sorted(pred_times)
    refs = sorted(ref_times)
    used_ref: set[int] = set()
    matches = 0
    for pt in preds:
        best_ri = -1
        best_d = tolerance + 1e-9
        for ri, rt in enumerate(refs):
            if ri in used_ref:
                continue
            d = abs(pt - rt)
            if d < best_d:
                best_d = d
                best_ri = ri
        if best_ri >= 0:
            used_ref.add(best_ri)
            matches += 1
    if matches == 0:
        return 0.0
    precision = matches / len(preds)
    recall = matches / len(refs)
    return round(2.0 * precision * recall / (precision + recall), 4)


def bpm_accuracy(pred_bpm: float, ref_bpm: float, tolerance_pct: float = 0.04) -> tuple[bool, bool]:
    """Return ``(exact_bpm_ok, octave_tolerant_ok)`` within ±4%."""
    if pred_bpm <= 0 or ref_bpm <= 0:
        return False, False
    exact = abs(pred_bpm - ref_bpm) / ref_bpm <= tolerance_pct
    if exact:
        return True, True
    for factor in (0.5, 2.0, 1.0 / 3.0, 3.0):
        if abs(pred_bpm * factor - ref_bpm) / ref_bpm <= tolerance_pct:
            return False, True
    return False, False


def aggregate_metrics(rows: list[dict[str, float]]) -> dict[str, float]:
    """Arithmetic mean across per-track metric dicts."""
    if not rows:
        return {}
    keys = sorted({k for r in rows for k in r.keys()})
    out: dict[str, float] = {}
    for k in keys:
        vals = [r[k] for r in rows if k in r and math.isfinite(r[k])]
        if vals:
            out[k] = round(sum(vals) / len(vals), 2)
    return out
