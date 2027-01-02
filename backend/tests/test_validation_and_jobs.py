from __future__ import annotations

import io
import wave

from backend.core.config import is_allowed_media_url, validate_audio_magic
from backend.lyrics_model import generate_lyrics_local


def _tiny_wav_bytes() -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(22050)
        wf.writeframes(b"\x00\x00" * 2205)
    return buf.getvalue()


def _user_headers(client, email: str = "u1@example.com") -> dict[str, str]:
    r = client.post("/api/auth/register", json={"email": email, "password": "StrongUser!123"})
    return {"Authorization": f"Bearer {r.json()['token']}"}


def test_media_url_allowlist_blocks_ssrf():
    assert is_allowed_media_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ")[0]
    assert is_allowed_media_url("https://youtu.be/dQw4w9WgXcQ")[0]
    assert is_allowed_media_url("https://open.spotify.com/track/123")[0]
    assert not is_allowed_media_url("http://127.0.0.1:8000/health")[0]
    assert not is_allowed_media_url("http://169.254.169.254/latest/meta-data/")[0]
    assert not is_allowed_media_url("file:///etc/passwd")[0]
    assert not is_allowed_media_url("https://evil.example/video.mp4")[0]


def test_audio_magic_validation_rejects_non_audio():
    assert validate_audio_magic(_tiny_wav_bytes(), "ok.wav")
    assert validate_audio_magic(b"ID3\x03\x00\x00\x00\x00\x00\x00\x00\x00\x00", "ok.mp3")
    assert not validate_audio_magic(b"<html><body>hi</body></html>", "evil.mp3")
    assert not validate_audio_magic(b"MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00", "bad.wav")
    assert not validate_audio_magic(b'{"json": true}', "fake.mp3")


def test_analyze_link_rejects_non_media_url(client):
    c, _ = client
    headers = _user_headers(c)
    r = c.post("/api/analyze-link", json={"url": "http://127.0.0.1:8000/admin"}, headers=headers)
    assert r.status_code == 400


def test_upload_rejects_fake_audio_file(client):
    c, _ = client
    headers = _user_headers(c)
    r = c.post(
        "/api/separate-start",
        files={"file": ("not_audio.mp3", b"<html>not audio</html>", "audio/mpeg")},
        headers=headers,
    )
    assert r.status_code == 415


def test_job_ownership_prevents_cross_user_access(client):
    c, main_mod = client
    h1 = _user_headers(c, "owner@example.com")
    h2 = _user_headers(c, "other@example.com")
    me1 = c.get("/api/auth/me", headers=h1).json()["id"]

    job_id = main_mod._JOB_STORE.create("separate", me1, {"progress": 50, "stage": "Working"})
    assert c.get(f"/api/separate-status/{job_id}", headers=h1).status_code == 200
    assert c.get(f"/api/separate-status/{job_id}", headers=h2).status_code == 403


def test_audio_file_ownership_enforced(client):
    c, main_mod = client
    h1 = _user_headers(c, "a1@example.com")
    h2 = _user_headers(c, "a2@example.com")
    me1 = c.get("/api/auth/me", headers=h1).json()["id"]

    sample = main_mod.AUDIO_CACHE_DIR / "owned.mp3"
    sample.write_bytes(b"ID3\x03\x00\x00\x00\x00\x00\x00\x00\x00\x00")
    main_mod._record_audio_owner("owned.mp3", me1)

    assert c.get("/api/audio-file/owned.mp3", headers=h1).status_code == 200
    assert c.get("/api/audio-file/owned.mp3", headers=h2).status_code == 403


def test_romanize_respects_max_length_and_api_exact_404(client):
    c, _ = client
    headers = _user_headers(c)
    assert c.post("/api/romanize", json={"lyrics": "a" * 60_000, "style": "auto"}, headers=headers).status_code == 422
    assert c.get("/api").status_code == 404


def test_lyrics_generator_import_smoke():
    assert callable(generate_lyrics_local)
