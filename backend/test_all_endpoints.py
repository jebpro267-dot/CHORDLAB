"""Manual live-server smoke script (non-destructive if run against a disposable DB).

Usage:
    CHORDLAB_ADMIN_USER=... CHORDLAB_ADMIN_PASS=... python backend/test_all_endpoints.py
"""
from __future__ import annotations

import json
import os
import urllib.request

BASE_URL = os.getenv("CHORDLAB_API_URL", "http://127.0.0.1:8000").rstrip("/")


def main() -> None:
    print("1. Checking /health...")
    with urllib.request.urlopen(f"{BASE_URL}/health", timeout=10) as r:
        assert r.status == 200, f"Unexpected status {r.status}"
        print("   [OK]", json.loads(r.read()))

    print("2. Checking /api/public-config...")
    with urllib.request.urlopen(f"{BASE_URL}/api/public-config", timeout=10) as r:
        cfg = json.loads(r.read())
        print("   [OK] app_name:", cfg["appearance"]["app_name"])

    admin_user = os.getenv("CHORDLAB_ADMIN_USER", "").strip()
    admin_pass = os.getenv("CHORDLAB_ADMIN_PASS", "")
    if not admin_user or not admin_pass:
        print("3. Skipping admin checks (set CHORDLAB_ADMIN_USER and CHORDLAB_ADMIN_PASS to run).")
        return

    body = json.dumps({"username": admin_user, "password": admin_pass}).encode("utf-8")
    req = urllib.request.Request(
        f"{BASE_URL}/api/admin/login",
        data=body,
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=10) as r:
        token = json.loads(r.read())["token"]
    req = urllib.request.Request(
        f"{BASE_URL}/api/admin/health",
        headers={"Authorization": f"Bearer {token}"},
    )
    with urllib.request.urlopen(req, timeout=15) as r:
        health = json.loads(r.read())
        print(f"   [OK] Health checks ({len(health.get('checks', []))} services)")


if __name__ == "__main__":
    main()
