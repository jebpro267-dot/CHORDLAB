from __future__ import annotations

import json
from pathlib import Path
import numpy as np

from backend.analysis.structure import detect_meter_and_downbeats, segment_sections
from backend.benchmarks.importer import parse_jams_file, parse_lab_file
from backend.benchmarks.metrics import (
    bpm_accuracy,
    evaluate_chord_sequence,
    event_f1,
    key_weighted_score,
    score_chord_pair,
)
from backend.benchmarks.splits import build_or_load_split


def test_deterministic_split_has_zero_leakage(tmp_path: Path, monkeypatch) -> None:
    import backend.benchmarks.splits as sp
    monkeypatch.setattr(sp, "SPLITS_DIR", tmp_path)

    tracks = [f"song_{i:03d}" for i in range(50)]
    m1 = build_or_load_split("demo", tracks, test_ratio=0.2, val_ratio=0.1, seed=7)
    m2 = build_or_load_split("demo", list(reversed(tracks)), test_ratio=0.2, val_ratio=0.1, seed=99)

    # Existing manifest reused deterministically regardless of input order
    assert m1 == m2
    train, val, test = set(m1["train"]), set(m1["val"]), set(m1["test"])
    assert train.isdisjoint(val)
    assert train.isdisjoint(test)
    assert val.isdisjoint(test)
    assert train | val | test == set(tracks)


def test_mirex_chord_key_beat_and_bpm_metrics() -> None:
    assert score_chord_pair("A:min7/b3", "Am7")["sevenths"] is True
    assert score_chord_pair("Cmaj7", "C")["majmin"] is True
    assert score_chord_pair("Cmaj7", "C")["sevenths"] is False
    assert score_chord_pair("C", "Cm")["root"] is True
    assert score_chord_pair("C", "Cm")["majmin"] is False
    assert score_chord_pair("N", "N")["mirex"] is True

    seq = evaluate_chord_sequence(
        [{"start": 0.0, "end": 2.0, "label": "C"}, {"start": 2.0, "end": 4.0, "label": "Am"}],
        [{"start": 0.0, "end": 2.0, "chord": "C"}, {"start": 2.0, "end": 4.0, "chord": "Am7"}],
    )
    assert seq["majmin_pct"] == 100.0
    assert seq["sevenths_pct"] < 100.0

    assert key_weighted_score("C", "C:maj") == 1.0
    assert key_weighted_score("G", "C") == 0.5
    assert key_weighted_score("Am", "C") == 0.3
    assert key_weighted_score("Cm", "C") == 0.2
    assert key_weighted_score("F#", "C") == 0.0

    assert event_f1([1.0, 2.02, 3.0], [1.01, 2.0, 3.05], tolerance=0.07) == 1.0
    assert event_f1([1.0, 5.0], [1.0, 2.0], tolerance=0.07) == 0.5
    assert bpm_accuracy(120, 121) == (True, True)
    assert bpm_accuracy(60, 120) == (False, True)
    assert bpm_accuracy(95, 120) == (False, False)


def test_lab_and_jams_parsers(tmp_path: Path) -> None:
    lab = tmp_path / "song.lab"
    lab.write_text("# comment\n0.0\t2.5\tC:maj\n2.5 5.0 A:min\n", encoding="utf-8")
    events = parse_lab_file(lab)
    assert len(events) == 2
    assert events[0]["chord"] == "C:maj"

    jams = tmp_path / "song.jams"
    jams.write_text(
        json.dumps({
            "annotations": [
                {"namespace": "chord", "data": [{"time": 0.0, "duration": 2.0, "value": "G:7"}]},
                {"namespace": "beat", "data": [{"time": 0.5}, {"time": 1.0}]},
                {"namespace": "beat_position", "data": [{"time": 0.5, "value": {"position": 1}}]},
                {"namespace": "segment_open", "data": [{"time": 0.0, "duration": 8.0, "value": "verse"}]},
                {"namespace": "key_mode", "data": [{"time": 0.0, "value": "G:maj"}]},
            ]
        }),
        encoding="utf-8",
    )
    parsed = parse_jams_file(jams)
    assert parsed["events"][0]["chord"] == "G:7"
    assert parsed["downbeats"] == [0.5]
    assert parsed["key"] == "G:maj"
    assert parsed["sections"][0]["label"] == "verse"


def test_meter_downbeats_and_section_segmentation() -> None:
    # 3/4 waltz pattern: chord changes every 3 beats
    beats_3 = [i * 0.5 for i in range(24)]
    chords_3 = [
        {"start": i * 1.5, "end": (i + 1) * 1.5, "label": ["C", "G", "Am", "F"][i % 4]}
        for i in range(8)
    ]
    bpb3, db3, phase3 = detect_meter_and_downbeats(beats_3, chords_3)
    assert bpb3 == 3
    assert phase3 == 0
    assert len(db3) == 8

    # Clear A-B-A chroma blocks (~22s each at 10 Hz)
    sr = 22050
    hop = 2205  # 10 fps
    block_a = np.zeros((220, 12), dtype=np.float32)
    block_a[:, [0, 4, 7]] = 1.0  # C major
    block_b = np.zeros((220, 12), dtype=np.float32)
    block_b[:, [2, 5, 9]] = 1.0  # D minor / distinct
    chroma = np.concatenate([block_a, block_b, block_a], axis=0)
    sections = segment_sections(chroma, duration=66.0, hop_length=hop, sr=sr, min_section_sec=10.0)
    assert len(sections) >= 2
    assert any(abs(s["start"] - 22.0) <= 3.0 for s in sections)
