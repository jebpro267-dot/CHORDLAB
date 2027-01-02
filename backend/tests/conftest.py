from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Provide an isolated FastAPI TestClient using temp SQLite, settings, jobs, and caches."""
    monkeypatch.setenv("DISABLE_STARTUP_WARMUP", "1")
    monkeypatch.setenv("ADMIN_USERNAME", "testadmin")
    monkeypatch.setenv("ADMIN_PASSWORD", "StrongAdminPass!99")
    monkeypatch.setenv("CORS_ORIGINS", "https://app.chordlab.example")

    import backend.main as main_mod
    from backend.core.jobs import DiskJobStore
    from backend.core.rate_limit import rate_limiter

    monkeypatch.setattr(main_mod, "DATABASE_PATH", tmp_path / "test.sqlite3")
    monkeypatch.setattr(main_mod, "SETTINGS_PATH", tmp_path / "app_settings.json")
    monkeypatch.setattr(main_mod, "AUDIO_CACHE_DIR", tmp_path / "audio_cache")
    monkeypatch.setattr(main_mod, "JOBS_DIR", tmp_path / "jobs")
    (tmp_path / "audio_cache").mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(main_mod, "_JOB_STORE", DiskJobStore(tmp_path / "jobs", max_workers=1))
    rate_limiter.reset()

    with TestClient(main_mod.app) as c:
        yield c, main_mod
