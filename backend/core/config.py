from __future__ import annotations

import os
import re
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent.parent

DEFAULT_CORS_ORIGINS = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5174",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    "capacitor://localhost",
    "https://localhost",
    "http://localhost",
)

ALLOWED_MEDIA_HOSTS = frozenset({
    "youtube.com",
    "youtu.be",
    "m.youtube.com",
    "music.youtube.com",
    "www.youtube.com",
    "spotify.com",
    "open.spotify.com",
})

SESSION_TTL_SECONDS = max(300, int(os.getenv("SESSION_TTL_SECONDS", str(7 * 24 * 3600))))
ADMIN_SESSION_TTL_SECONDS = max(300, int(os.getenv("ADMIN_SESSION_TTL_SECONDS", str(12 * 3600))))
MAX_SEPARATION_DURATION_SECONDS = max(60, int(os.getenv("MAX_SEPARATION_DURATION_SECONDS", "900")))
AUDIO_CACHE_MAX_MB = max(50, int(os.getenv("AUDIO_CACHE_MAX_MB", "500")))
AUDIO_CACHE_MAX_AGE_SECONDS = max(3600, int(os.getenv("AUDIO_CACHE_MAX_AGE_SECONDS", str(7 * 24 * 3600))))
MAX_JOB_WORKERS = max(1, min(4, int(os.getenv("MAX_JOB_WORKERS", "2"))))
JOB_TTL_SECONDS = max(300, int(os.getenv("JOB_TTL_SECONDS", "3600")))
MAX_LYRICS_CHARS = 50_000


def parse_cors_origins() -> list[str]:
    raw = os.getenv("CORS_ORIGINS", "")
    if raw.strip():
        origins = [o.strip().rstrip("/") for o in raw.split(",") if o.strip() and o.strip() != "*"]
        if origins:
            return origins
    return list(DEFAULT_CORS_ORIGINS)


def is_allowed_media_url(raw_url: str) -> tuple[bool, str]:
    """Validate that a user-supplied media URL uses http(s) and an allowed YouTube/Spotify host."""
    try:
        parts = urlsplit(str(raw_url).strip())
    except ValueError:
        return False, "Invalid URL"
    if parts.scheme.lower() not in ("http", "https"):
        return False, "Only http and https links are allowed"
    host = (parts.hostname or "").lower().removeprefix("www.")
    if not host or host not in {h.removeprefix("www.") for h in ALLOWED_MEDIA_HOSTS}:
        return False, "Only YouTube and Spotify links are supported"
    return True, host


def validate_audio_magic(data: bytes, filename: str = "") -> bool:
    """Best-effort magic-byte validation rejecting clearly non-audio uploads (HTML/PDF/EXE/ZIP/JSON)."""
    if not data or len(data) < 12:
        return False
    head = data[:16]
    # Reject obvious dangerous / text / web payloads immediately
    if head.startswith((b"<!DOC", b"<html", b"<HTML", b"<?xml", b"MZ", b"\x7fELF", b"%PDF", b'{"')):
        return False
    # WAV (RIFF....WAVE), AIFF (FORM....AIFF), OGG (OggS), FLAC (fLaC), WebM/MKV (EBML),
    # MP3 (ID3 or MPEG frame sync 0xFFEx/0xFFFx), MP4/M4A (ftyp at offset 4), AAC ADTS
    if head[:4] == b"RIFF" and data[8:12] == b"WAVE":
        return True
    if head[:4] == b"FORM" and data[8:12] in (b"AIFF", b"AIFC"):
        return True
    if head[:4] == b"OggS" or head[:4] == b"fLaC":
        return True
    if head[:4] == b"\x1a\x45\xdf\xa3":
        return True
    if head[:3] == b"ID3":
        return True
    if head[0] == 0xFF and (head[1] & 0xE0) == 0xE0:
        return True
    if data[4:8] == b"ftyp":
        return True
    # Allow raw/unusual audio extensions only if non-printable binary
    ext = Path(filename or "").suffix.lower()
    if ext in (".wav", ".mp3", ".m4a", ".aac", ".ogg", ".flac", ".opus", ".webm", ".weba", ".caf"):
        try:
            data[:256].decode("ascii")
            return False
        except UnicodeDecodeError:
            return True
    return False


_SAFE_ID_RE = re.compile(r"[^a-zA-Z0-9_-]")


def sanitize_identifier(raw: str) -> str:
    return _SAFE_ID_RE.sub("", raw or "")
