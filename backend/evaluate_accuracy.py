"""ChordLab accuracy evaluator — delegates to the leak-free MIREX benchmark harness."""
from __future__ import annotations

import json
from backend.benchmarks.run_benchmark import METRICS_PATH, run_benchmark


def main() -> None:
    merged = run_benchmark(include_stems=True)
    print(json.dumps(merged.get("tensorflow_acr_mirex", {}), indent=2))
    print(f"Saved merged metrics atomically to {METRICS_PATH}")


if __name__ == "__main__":
    main()
