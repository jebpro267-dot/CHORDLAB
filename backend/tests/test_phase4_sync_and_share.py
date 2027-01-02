from __future__ import annotations

import time


def _register(client, email: str, password: str = "StrongUser!123") -> str:
    r = client.post("/api/auth/register", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return r.json()["token"]


def _sample_song(title: str = "Vaseegara") -> dict:
    return {
        "id": "song-1",
        "title": title,
        "artist": "Harris Jayaraj",
        "createdAt": 1700000000000,
        "lyrics": "Vaseegara en nenjinikka",
        "romanized": "Vaseegara en nenjinikka",
        "romanizationStyle": "tanglish",
        "capo": 0,
        "transpose": 0,
        "notes": "",
        "analysis": {
            "duration": 120,
            "bpm": 92,
            "beats": [0, 0.65, 1.3],
            "beatChords": ["Bm", "Bm", "G"],
            "timeSignature": 4,
            "key": "Bm",
            "keyPc": 11,
            "mode": "minor",
            "chords": [
                {"label": "Bm", "start": 0.0, "end": 4.0},
                {"label": "G", "start": 4.0, "end": 8.0},
            ],
        },
    }


def test_sync_requires_auth_and_enforces_etag_concurrency(client):
    c, _ = client
    assert c.get("/api/sync/state").status_code == 401
    assert c.put("/api/sync/state", json={"baseRevision": 0, "payload": {}}).status_code == 401

    tok_a = _register(c, "a@example.com")
    tok_b = _register(c, "b@example.com")
    ha = {"Authorization": f"Bearer {tok_a}"}
    hb = {"Authorization": f"Bearer {tok_b}"}

    # Initial empty state
    g0 = c.get("/api/sync/state", headers=ha)
    assert g0.status_code == 200
    assert g0.json()["revision"] == 0
    assert g0.headers["ETag"] == '"rev-0"'

    # Bad initial revision conflicts
    bad = c.put("/api/sync/state", headers=ha, json={"baseRevision": 2, "payload": {"songs": []}})
    assert bad.status_code == 409
    assert bad.json()["serverRevision"] == 0

    # Valid initial push -> rev 1
    p1 = c.put(
        "/api/sync/state",
        headers={**ha, "If-Match": '"rev-0"'},
        json={"baseRevision": 0, "payload": {"songs": [_sample_song("Track A")]}},
    )
    assert p1.status_code == 200
    assert p1.json()["revision"] == 1
    assert p1.headers["ETag"] == '"rev-1"'

    # Stale write with rev 0 must fail with 409
    stale = c.put(
        "/api/sync/state",
        headers={**ha, "If-Match": '"rev-0"'},
        json={"baseRevision": 0, "payload": {"songs": []}},
    )
    assert stale.status_code == 409
    assert stale.json()["serverRevision"] == 1

    # Cross-user isolation: user B still sees revision 0 and empty payload
    gb = c.get("/api/sync/state", headers=hb)
    assert gb.status_code == 200
    assert gb.json()["revision"] == 0
    assert gb.json()["payload"] is None

    # Valid update -> rev 2
    p2 = c.put(
        "/api/sync/state",
        headers={**ha, "If-Match": '"rev-1"'},
        json={"baseRevision": 1, "payload": {"songs": [_sample_song("Track A2")]}},
    )
    assert p2.status_code == 200
    assert p2.json()["revision"] == 2
    ga = c.get("/api/sync/state", headers=ha)
    assert ga.json()["payload"]["songs"][0]["title"] == "Track A2"


def test_share_links_create_public_read_isolation_expiry_and_revoke(client):
    c, main_mod = client
    tok_owner = _register(c, "owner@example.com")
    tok_other = _register(c, "other@example.com")
    ho = {"Authorization": f"Bearer {tok_owner}"}
    hx = {"Authorization": f"Bearer {tok_other}"}

    song = _sample_song("Munbe Vaa")
    # Blob URLs should be stripped server-side
    song["audioUrl"] = "blob:http://localhost/private-local"

    cr = c.post("/api/share", headers=ho, json={"songId": "song-1", "song": song, "expiresInDays": 7})
    assert cr.status_code == 200, cr.text
    token = cr.json()["token"]
    share_id = cr.json()["shareId"]

    # Public read-only fetch requires NO auth header
    pub = c.get(f"/api/share/{token}")
    assert pub.status_code == 200
    assert pub.json()["song"]["title"] == "Munbe Vaa"
    assert "audioUrl" not in pub.json()["song"]

    # List caller's own shares never leaks raw token
    mine = c.get("/api/share/mine", headers=ho)
    assert mine.status_code == 200
    assert len(mine.json()["shares"]) == 1
    assert "token" not in mine.json()["shares"][0]

    # Other user cannot revoke owner's share link
    assert c.delete(f"/api/share/{share_id}", headers=hx).status_code == 403

    # Owner can revoke by shareId
    rev = c.delete(f"/api/share/{share_id}", headers=ho)
    assert rev.status_code == 200
    assert c.get(f"/api/share/{token}").status_code == 410

    # Expired link returns 410 Gone
    cr2 = c.post("/api/share", headers=ho, json={"songId": "song-1", "song": song, "expiresInDays": 1})
    tok2 = cr2.json()["token"]
    sid2 = cr2.json()["shareId"]
    with main_mod._db() as conn:
        conn.execute("UPDATE share_links SET expires_at = ? WHERE share_id = ?", (int(time.time()) - 10, sid2))
    assert c.get(f"/api/share/{tok2}").status_code == 410
    assert c.get("/api/share/does-not-exist").status_code == 404
