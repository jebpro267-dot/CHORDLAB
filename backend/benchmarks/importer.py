"""CLI importer for user-supplied labeled audio + LAB / JAMS / JSON annotations.

Usage:
    python -m backend.benchmarks.importer --audio track.wav --annotations track.lab --id my_song_01
    python -m backend.benchmarks.importer --audio track.wav --annotations track.jams --id my_song_02 --key "D:maj" --bpm 112
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent.parent
CUSTOM_DIR = ROOT / "backend/data/benchmarks/custom"


def parse_lab_file(path: Path) -> list[dict[str, Any]]:
    """Parse standard MIREX/Harte ``.lab`` file (whitespace/tab: start end label)."""
    events: list[dict[str, Any]] = []
    for raw in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split()
        if len(parts) < 3:
            continue
        try:
            start = float(parts[0])
            end = float(parts[1])
        except ValueError:
            continue
        if end > start:
            events.append({"start": round(start, 4), "end": round(end, 4), "chord": parts[2]})
    return events


def parse_jams_file(path: Path) -> dict[str, Any]:
    """Extract chord, beat, downbeat, key, and section annotations from a JAMS file."""
    data = json.loads(path.read_text(encoding="utf-8"))
    out: dict[str, Any] = {"events": [], "beats": [], "downbeats": [], "sections": [], "key": ""}
    for ann in data.get("annotations", []):
        ns = str(ann.get("namespace", "")).lower()
        entries = ann.get("data", [])
        if "chord" in ns and not out["events"]:
            for e in entries:
                t = float(e.get("time", 0.0))
                d = float(e.get("duration", 0.0))
                if d > 0:
                    out["events"].append({"start": round(t, 4), "end": round(t + d, 4), "chord": str(e.get("value", "N"))})
        elif ns == "beat" and not out["beats"]:
            out["beats"] = [round(float(e.get("time", 0.0)), 4) for e in entries]
        elif ns == "beat_position" and not out["downbeats"]:
            for e in entries:
                val = e.get("value")
                pos = val.get("position") if isinstance(val, dict) else val
                if pos == 1:
                    out["downbeats"].append(round(float(e.get("time", 0.0)), 4))
        elif "segment" in ns and not out["sections"]:
            for e in entries:
                t = float(e.get("time", 0.0))
                d = float(e.get("duration", 0.0))
                out["sections"].append({"start": round(t, 4), "end": round(t + d, 4), "label": str(e.get("value", "section"))})
        elif "key" in ns and not out["key"] and entries:
            out["key"] = str(entries[0].get("value", ""))
    return out


def import_track(
    audio_path: Path,
    annotations_path: Path,
    track_id: str,
    language: str = "english",
    key: str = "",
    bpm: float = 0.0,
) -> Path:
    """Copy a user-supplied track + normalized annotation JSON into ``custom/``."""
    if not audio_path.is_file():
        raise FileNotFoundError(f"Audio file not found: {audio_path}")
    if not annotations_path.is_file():
        raise FileNotFoundError(f"Annotation file not found: {annotations_path}")

    safe_id = "".join(ch for ch in track_id if ch.isalnum() or ch in ("_", "-")).strip()
    if not safe_id:
        raise ValueError("track_id must contain alphanumeric characters")

    audio_dir = CUSTOM_DIR / "audio"
    ann_dir = CUSTOM_DIR / "annotations"
    audio_dir.mkdir(parents=True, exist_ok=True)
    ann_dir.mkdir(parents=True, exist_ok=True)

    ext = annotations_path.suffix.lower()
    if ext == ".lab":
        parsed: dict[str, Any] = {"events": parse_lab_file(annotations_path)}
    elif ext == ".jams":
        parsed = parse_jams_file(annotations_path)
    elif ext == ".json":
        parsed = json.loads(annotations_path.read_text(encoding="utf-8"))
        if "events" not in parsed and "chords" in parsed:
            parsed["events"] = parsed["chords"]
    else:
        raise ValueError(f"Unsupported annotation format: {ext} (expected .lab, .jams, or .json)")

    events = parsed.get("events", [])
    if not events:
        raise ValueError("No valid chord events found in annotation file")

    duration = max(float(e.get("end", 0.0)) for e in events)
    dst_audio = audio_dir / f"{safe_id}{audio_path.suffix.lower() or '.wav'}"
    shutil.copy2(audio_path, dst_audio)

    record = {
        "track_id": safe_id,
        "language": language,
        "audio_file": dst_audio.name,
        "duration": round(duration, 4),
        "key": key or parsed.get("key", ""),
        "bpm": bpm or float(parsed.get("bpm", 0.0) or 0.0),
        "beats": parsed.get("beats", []),
        "downbeats": parsed.get("downbeats", []),
        "sections": parsed.get("sections", []),
        "events": events,
    }
    dst_ann = ann_dir / f"{safe_id}.json"
    dst_ann.write_text(json.dumps(record, indent=2), encoding="utf-8")
    return dst_ann


def main() -> None:
    parser = argparse.ArgumentParser(description="Import labeled audio into ChordLab custom benchmark set")
    parser.add_argument("--audio", required=True, type=Path)
    parser.add_argument("--annotations", required=True, type=Path)
    parser.add_argument("--id", required=True, dest="track_id")
    parser.add_argument("--language", default="english", choices=("english", "hindi", "tamil"))
    parser.add_argument("--key", default="")
    parser.add_argument("--bpm", default=0.0, type=float)
    args = parser.parse_args()

    out = import_track(args.audio, args.annotations, args.track_id, args.language, args.key, args.bpm)
    print(f"Imported benchmark track to {out}")


if __name__ == "__main__":
    main()
