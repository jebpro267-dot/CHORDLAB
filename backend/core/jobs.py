from __future__ import annotations

import json
import secrets
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from backend.core.config import JOB_TTL_SECONDS, MAX_JOB_WORKERS


class DiskJobStore:
    """Bounded thread-pool job tracker storing metadata & artifacts on disk with safe TTL pruning.

    Never keeps large ZIP archives resident in RAM and never evicts running jobs.
    """

    def __init__(self, base_dir: Path, max_workers: int = MAX_JOB_WORKERS) -> None:
        self._base_dir = base_dir
        self._base_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._jobs: dict[str, dict[str, Any]] = {}
        self._executor = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="chordlab-job")

    def _meta_path(self, job_id: str) -> Path:
        return self._base_dir / f"{job_id}.json"

    def artifact_path(self, job_id: str, suffix: str = ".zip") -> Path:
        return self._base_dir / f"{job_id}{suffix}"

    def prune(self) -> None:
        now = time.time()
        to_remove: list[str] = []
        with self._lock:
            for jid, rec in self._jobs.items():
                if rec.get("status") == "running":
                    continue
                if now - float(rec.get("updatedAt", now)) > JOB_TTL_SECONDS:
                    to_remove.append(jid)
            for jid in to_remove:
                rec = self._jobs.pop(jid, None) or {}
                for p_str in (str(self._meta_path(jid)), rec.get("artifactPath")):
                    if p_str:
                        try:
                            Path(p_str).unlink(missing_ok=True)
                        except OSError:
                            pass

    def create(self, kind: str, owner_id: str, initial: dict[str, Any]) -> str:
        self.prune()
        job_id = secrets.token_hex(16)  # 128-bit unpredictable token
        now = time.time()
        record = {
            "jobId": job_id,
            "kind": kind,
            "ownerId": owner_id,
            "status": "running",
            "createdAt": now,
            "updatedAt": now,
            **initial,
        }
        with self._lock:
            self._jobs[job_id] = record
            self._persist(job_id, record)
        return job_id

    def _persist(self, job_id: str, record: dict[str, Any]) -> None:
        try:
            tmp = self._meta_path(job_id).with_suffix(".tmp")
            tmp.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self._meta_path(job_id))
        except OSError:
            pass

    def update(self, job_id: str, **fields: Any) -> None:
        with self._lock:
            rec = self._jobs.get(job_id)
            if rec is None:
                return
            rec.update(fields)
            rec["updatedAt"] = time.time()
            self._persist(job_id, rec)

    def get(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            rec = self._jobs.get(job_id)
            if rec is not None:
                return dict(rec)
        # Support reading finished job metadata written by a prior process/restart
        mp = self._meta_path(job_id)
        if mp.is_file():
            try:
                loaded = json.loads(mp.read_text(encoding="utf-8"))
                return loaded if isinstance(loaded, dict) else None
            except Exception:
                return None
        return None

    def public_view(self, job_id: str) -> dict[str, Any] | None:
        rec = self.get(job_id)
        if rec is None:
            return None
        return {k: v for k, v in rec.items() if k not in ("ownerId", "artifactPath")}

    def submit(self, fn: Any, *args: Any) -> None:
        self._executor.submit(fn, *args)

    def clear_for_tests(self) -> None:
        with self._lock:
            self._jobs.clear()
