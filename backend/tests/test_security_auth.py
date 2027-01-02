from __future__ import annotations

import time


def _register_and_token(client, email: str = "musician@example.com", password: str = "StrongUser!123") -> str:
    r = client.post("/api/auth/register", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return r.json()["token"]


def _admin_token(client) -> str:
    r = client.post("/api/admin/login", json={"username": "testadmin", "password": "StrongAdminPass!99"})
    assert r.status_code == 200, r.text
    return r.json()["token"]


def test_health_and_public_config_are_accessible(client):
    c, _ = client
    assert c.get("/health").status_code == 200
    assert c.get("/api/public-config").status_code == 200


def test_no_hardcoded_default_admin_credentials(client):
    c, _ = client
    r = c.post("/api/admin/login", json={"username": "jebin", "password": "wrong-password-1"})
    assert r.status_code == 401


def test_password_min_length_and_strict_bearer_scheme(client):
    c, _ = client
    assert c.post("/api/auth/register", json={"email": "short@example.com", "password": "abc"}).status_code == 422

    token = _register_and_token(c)
    # Raw token without "Bearer " prefix MUST be rejected
    assert c.get("/api/auth/me", headers={"Authorization": token}).status_code == 401
    assert c.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 200


def test_protected_routes_reject_unauthenticated_requests(client):
    c, _ = client
    # Guest bypass was removed: every compute/job/link route requires auth
    assert c.get("/api/auth/me").status_code == 401
    assert c.post("/api/analyze-link", json={"url": "https://youtu.be/dQw4w9WgXcQ"}).status_code == 401
    assert c.post("/api/download-audio", json={"url": "https://youtu.be/dQw4w9WgXcQ"}).status_code == 401
    assert c.post("/api/transcribe-start", json={"audioId": "deadbeef1234"}).status_code == 401
    assert c.get("/api/transcribe-status/nonexistent").status_code == 401
    assert c.get("/api/separate-status/nonexistent").status_code == 401
    assert c.get("/api/separate-download/nonexistent").status_code == 401
    assert c.get("/api/audio-file/sample.mp3").status_code == 401


def test_admin_endpoints_enforce_admin_rbac(client):
    c, _ = client
    user_token = _register_and_token(c)
    user_headers = {"Authorization": f"Bearer {user_token}"}
    admin_headers = {"Authorization": f"Bearer {_admin_token(c)}"}

    admin_calls = [
        ("GET", "/api/admin/settings"),
        ("POST", "/api/admin/settings/reset"),
        ("GET", "/api/admin/overview"),
        ("GET", "/api/admin/users"),
        ("GET", "/api/admin/cache"),
        ("DELETE", "/api/admin/cache"),
        ("GET", "/api/admin/health"),
    ]
    for method, path in admin_calls:
        assert c.request(method, path).status_code == 401, f"Unauth allowed on {method} {path}"
        assert c.request(method, path, headers=user_headers).status_code == 403, f"User allowed on {method} {path}"

    # Admin succeeds on settings & overview & users & cache
    assert c.get("/api/admin/settings", headers=admin_headers).status_code == 200
    assert c.get("/api/admin/overview", headers=admin_headers).status_code == 200
    assert c.get("/api/admin/users", headers=admin_headers).status_code == 200
    assert c.get("/api/admin/cache", headers=admin_headers).status_code == 200


def test_admin_password_change_is_not_reverted_and_revokes_sessions(client):
    c, main_mod = client
    old_token = _admin_token(c)
    headers = {"Authorization": f"Bearer {old_token}"}
    users = c.get("/api/admin/users", headers=headers).json()["users"]
    admin_row = next(u for u in users if u["role"] == "admin")

    # Change admin password
    res = c.patch(
        f"/api/admin/users/{admin_row['id']}",
        json={"password": "NewAdminPassword!42"},
        headers=headers,
    )
    assert res.status_code == 200

    # Old session MUST be revoked immediately
    assert c.get("/api/admin/overview", headers=headers).status_code == 401

    # Re-running _initialize_auth_database MUST NOT revert the changed password!
    main_mod._initialize_auth_database()
    assert c.post("/api/admin/login", json={"username": "testadmin", "password": "StrongAdminPass!99"}).status_code == 401
    r_new = c.post("/api/admin/login", json={"username": "TESTADMIN", "password": "NewAdminPassword!42"})
    assert r_new.status_code == 200


def test_expired_session_is_rejected(client):
    c, main_mod = client
    token = _register_and_token(c, "exp@example.com")
    with main_mod._db() as conn:
        conn.execute("UPDATE sessions SET expires_at = ?", (int(time.time()) - 10,))
    assert c.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_rate_limiting_blocks_brute_force_logins(client):
    c, _ = client
    for _ in range(15):
        r = c.post("/api/auth/login", json={"email": "nobody@example.com", "password": "wrong"})
        assert r.status_code == 401
    blocked = c.post("/api/auth/login", json={"email": "nobody@example.com", "password": "wrong"})
    assert blocked.status_code == 429
    assert "Retry-After" in blocked.headers


def test_cors_does_not_allow_wildcard_or_unconditional_pna(client):
    c, _ = client
    res = c.get("/health", headers={"Origin": "https://evil.example"})
    assert res.headers.get("access-control-allow-origin") != "*"
    assert res.headers.get("access-control-allow-private-network") is None

    ok = c.get("/health", headers={"Origin": "https://app.chordlab.example"})
    assert ok.headers.get("access-control-allow-origin") == "https://app.chordlab.example"
