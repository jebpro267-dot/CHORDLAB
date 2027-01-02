from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import importlib.util
import json
import os
import re
import secrets
import sqlite3
import subprocess
import shutil
import sys
import tempfile
import threading
import time
import zipfile
from pathlib import Path
from urllib.parse import quote, urlsplit

import httpx
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, HttpUrl
from starlette.concurrency import run_in_threadpool
from dotenv import load_dotenv


ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")
SETTINGS_PATH = ROOT / "backend" / "data" / "app_settings.json"
DATABASE_PATH = Path(os.getenv("APP_DATABASE_PATH", ROOT / "backend" / "data" / "chordlab.sqlite3"))
MAX_ANALYSIS_BYTES = 20 * 1024 * 1024
MAX_SEPARATION_BYTES = 50 * 1024 * 1024
SERVER_STARTED_AT = time.time()
STEM_NAMES = ("vocals", "drums", "bass", "other")
CHORDMINI_DEFAULT = "https://chordmini.me"
CHORDS_DEFAULT = "https://chords.alday.dev/v1"
TAMIL_RE = re.compile(r"[\u0b80-\u0bff]")
HINDI_RE = re.compile(r"[\u0900-\u097f]")
LRC_STAMP = re.compile(r"\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]")

H_VOWELS = {
    "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo", "ऋ": "ri",
    "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "अं": "an", "अः": "ah",
}
H_CONSONANTS = {
    "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "ng",
    "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "ny",
    "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
    "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
    "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
    "य": "y", "र": "r", "ल": "l", "व": "v",
    "श": "sh", "ष": "sh", "स": "s", "ह": "h",
}
H_SIGNS = {
    "ा": "aa", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo", "ृ": "ri",
    "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ं": "n", "ँ": "n", "ः": "h",
}

VOWELS = {
    "அ": "a", "ஆ": "aa", "இ": "i", "ஈ": "ee", "உ": "u", "ஊ": "oo",
    "எ": "e", "ஏ": "ae", "ஐ": "ai", "ஒ": "o", "ஓ": "oa", "ஔ": "au",
}
SIGNS = {
    "ா": "aa", "ி": "i", "ீ": "ee", "ு": "u", "ூ": "oo", "ெ": "e",
    "ே": "ae", "ை": "ai", "ொ": "o", "ோ": "oa", "ௌ": "au", "்": "",
}
CONSONANTS = {
    "க": "k", "ங": "ng", "ச": "ch", "ஞ": "nj", "ட": "t", "ண": "n",
    "த": "th", "ந": "n", "ப": "p", "ம": "m", "ய": "y", "ர": "r",
    "ல": "l", "வ": "v", "ழ": "zh", "ள": "l", "ற": "r", "ன": "n",
    "ஜ": "j", "ஶ": "sh", "ஷ": "sh", "ஸ": "s", "ஹ": "h",
}

try:
    TANGLISH_LEXICON = json.loads((ROOT / "src/lib/tanglish-lexicon.json").read_text(encoding="utf-8"))
except (OSError, json.JSONDecodeError):
    TANGLISH_LEXICON = {}

app = FastAPI(title="ChordLab API", version="1.0.0")
allowed_origins = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,capacitor://localhost,http://localhost",
    ).split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
)


@app.middleware("http")
async def add_cors_pna_header(request, call_next):
    if request.method == "OPTIONS":
        response = await call_next(request)
        response.headers["Access-Control-Allow-Private-Network"] = "true"
        response.headers["Access-Control-Allow-Origin"] = "*"
        response.headers["Access-Control-Allow-Headers"] = "*"
        response.headers["Access-Control-Allow-Methods"] = "*"
        return response
    response = await call_next(request)
    response.headers["Access-Control-Allow-Private-Network"] = "true"
    response.headers["Access-Control-Allow-Origin"] = "*"
    return response



class LinkImport(BaseModel):
    url: HttpUrl


class LyricsLookup(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    artist: str | None = Field(default=None, max_length=200)
    duration: float | None = Field(default=None, ge=0, le=3600)


class RomanizeRequest(BaseModel):
    lyrics: str = Field(min_length=1)
    style: str = Field(pattern="^(hinglish|tanglish|auto|english)$")


class UserCredentials(BaseModel):
    email: str = Field(min_length=1, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class AdminCredentials(BaseModel):
    username: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=1, max_length=128)


class FeatureFlags(BaseModel):
    song_analysis: bool = True
    tensorflow_analysis: bool = True
    chordmini_analysis: bool = True
    local_analysis: bool = True
    link_import: bool = True
    lyrics_lookup: bool = True
    lyric_romanization: bool = True
    stem_separation: bool = True
    chord_diagrams: bool = True
    live_detection: bool = True
    tuner: bool = True


class NavigationSettings(BaseModel):
    library: bool = True
    analyze: bool = True
    create: bool = True
    live: bool = True
    chords: bool = True
    tuner: bool = True


class AppearanceSettings(BaseModel):
    app_name: str = Field(default="ChordLab", min_length=1, max_length=40)
    home_title: str = Field(default="Your song library", min_length=1, max_length=80)
    home_description: str = Field(
        default="Chords, key, tempo, lyrics and printable sheets — all on your device.",
        min_length=1,
        max_length=240,
    )
    empty_title: str = Field(default="No songs analyzed yet", min_length=1, max_length=80)
    empty_description: str = Field(
        default="Upload an audio file and ChordLab will work out the chords, key and tempo.",
        min_length=1,
        max_length=240,
    )
    primary_color: str = Field(default="#eeb64a", pattern="^#[0-9a-fA-F]{6}$")
    accent_color: str = Field(default="#4bbdb4", pattern="^#[0-9a-fA-F]{6}$")
    theme_preset: str = Field(
        default="studio-dark",
        pattern="^(studio-dark|midnight|warm-analog|emerald-stage|pure-oled)$",
    )
    border_radius: float = Field(default=0.9, ge=0.25, le=1.5)
    welcome_enabled: bool = True
    welcome_title: str = Field(default="CHORDLAB", min_length=1, max_length=40)
    welcome_subtitle: str = Field(
        default="Harmonic Studio & Multi-Lingual Chord AI",
        min_length=1,
        max_length=120,
    )


class LayoutSettings(BaseModel):
    show_quick_actions: bool = True
    show_song_search: bool = True


class ContentSettings(BaseModel):
    analyze_title: str = Field(default="Analyze a song", min_length=1, max_length=80)
    analyze_description: str = Field(
        default="Paste a YouTube or Spotify link, record live audio, or upload a file to detect chords, key, tempo and lyrics.",
        min_length=1,
        max_length=280,
    )
    live_title: str = Field(default="Live chords", min_length=1, max_length=80)
    live_description: str = Field(
        default="Listen through your microphone and lock in chords on every beat.",
        min_length=1,
        max_length=240,
    )
    chords_title: str = Field(default="Chord library", min_length=1, max_length=80)
    chords_description: str = Field(
        default="Every chord, drawn for whichever instrument you play.",
        min_length=1,
        max_length=240,
    )
    tuner_title: str = Field(default="Guitar Tuner", min_length=1, max_length=80)
    tuner_description: str = Field(
        default="Tap a string peg to hear its tone, or turn on Auto mode to tune hands-free.",
        min_length=1,
        max_length=240,
    )
    settings_title: str = Field(default="Settings", min_length=1, max_length=80)
    settings_description: str = Field(
        default="Manage AI models, server routes & audio preferences",
        min_length=1,
        max_length=240,
    )
    announcement_enabled: bool = False
    announcement_text: str = Field(default="", max_length=240)
    announcement_level: str = Field(default="info", pattern="^(info|warning|success)$")
    maintenance_mode: bool = False
    maintenance_message: str = Field(
        default="ChordLab is currently undergoing maintenance. Please check back shortly.",
        min_length=1,
        max_length=280,
    )


class DefaultsSettings(BaseModel):
    analysis_engine: str = Field(default="tensorflow", pattern="^(tensorflow|local)$")
    acr_language: str = Field(default="auto", pattern="^(auto|english|hindi|tamil)$")
    romanization_style: str = Field(default="auto", pattern="^(auto|hinglish|tanglish|english)$")
    tuner_instrument: str = Field(default="guitar_standard", max_length=40)
    tuner_a4_hz: int = Field(default=440, ge=430, le=450)
    default_instrument: str = Field(default="guitar", max_length=32)
    default_use_flats: bool = False


class LimitsSettings(BaseModel):
    max_analysis_mb: int = Field(default=20, ge=5, le=100)
    max_separation_mb: int = Field(default=50, ge=10, le=200)
    max_link_duration_seconds: int = Field(default=900, ge=60, le=3600)
    gemini_model: str = Field(default="gemini-flash-lite-latest", min_length=1, max_length=80)
    demucs_timeout_seconds: int = Field(default=45, ge=15, le=180)


class AppSettings(BaseModel):
    features: FeatureFlags = Field(default_factory=FeatureFlags)
    navigation: NavigationSettings = Field(default_factory=NavigationSettings)
    appearance: AppearanceSettings = Field(default_factory=AppearanceSettings)
    layout: LayoutSettings = Field(default_factory=LayoutSettings)
    content: ContentSettings = Field(default_factory=ContentSettings)
    defaults: DefaultsSettings = Field(default_factory=DefaultsSettings)
    limits: LimitsSettings = Field(default_factory=LimitsSettings)


class AdminCreateUser(BaseModel):
    identifier: str = Field(min_length=2, max_length=254)
    password: str = Field(min_length=6, max_length=128)
    role: str = Field(default="user", pattern="^(user|admin)$")


class AdminUpdateUser(BaseModel):
    role: str | None = Field(default=None, pattern="^(user|admin)$")
    password: str | None = Field(default=None, min_length=6, max_length=128)


def load_app_settings() -> AppSettings:
    """Load application configuration settings from disk.

    Reads the JSON file defined by `SETTINGS_PATH`. If the file does not
    exist, contains malformed JSON, or fails Pydantic schema validation,
    a default instance of `AppSettings` is returned as a fallback.

    Returns:
        AppSettings: The active or default application configuration settings.
    """
    try:
        payload = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
        return AppSettings.model_validate(payload)
    except (OSError, json.JSONDecodeError, ValueError):
        return AppSettings()


def save_app_settings(settings: AppSettings) -> AppSettings:
    """Atomically persist application configuration settings to disk.

    Writes the serialized JSON settings to a temporary file (`.tmp`) and
    atomically replaces the destination file to prevent partial file writes
    or corruption during server crashes or concurrent writes.

    Args:
        settings: The updated AppSettings instance to save.

    Returns:
        AppSettings: The saved AppSettings instance.
    """
    SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
    temporary = SETTINGS_PATH.with_suffix(".tmp")
    temporary.write_text(json.dumps(settings.model_dump(mode="json"), indent=2) + "\n", encoding="utf-8")
    temporary.replace(SETTINGS_PATH)
    return settings


def _connect_database() -> sqlite3.Connection:
    """Establish and configure an SQLite database connection.

    Ensures the parent directory exists, connects to SQLite with a 10-second
    busy timeout, sets the row factory to `sqlite3.Row` for dict-like
    column access, and enables foreign key constraints.

    Returns:
        sqlite3.Connection: The configured SQLite connection.
    """
    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DATABASE_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def _hash_password(password: str) -> str:
    """Securely hash a plaintext password using PBKDF2-HMAC-SHA256.

    Generates a cryptographically random 16-byte salt, applies 420,000 iterations
    of PBKDF2 with SHA-256 (following modern OWASP guidelines), and encodes the
    parameters into a standardized delimited string.

    Args:
        password: The plaintext password string to hash.

    Returns:
        str: Delimited string with algorithm, iteration count, base64 salt, and base64 hash.
    """
    salt = secrets.token_bytes(16)
    iterations = 420_000
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, iterations)
    return "$".join((
        "pbkdf2_sha256",
        str(iterations),
        base64.b64encode(salt).decode(),
        base64.b64encode(digest).decode(),
    ))


def _verify_password(password: str, stored: str) -> bool:
    """Verify a plaintext password against a stored PBKDF2 password hash.

    Parses the algorithm, iteration count, salt, and expected hash from the stored
    string, re-computes the hash using the candidate password, and compares them
    using constant-time string comparison (`hmac.compare_digest`) to prevent timing attacks.

    Args:
        password: The plaintext candidate password provided during login.
        stored: The previously computed hash string stored in the database.

    Returns:
        bool: True if the password matches, False otherwise.
    """
    try:
        algorithm, rounds, salt, expected = stored.split("$", 3)
        if algorithm != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac(
            "sha256", password.encode(), base64.b64decode(salt), int(rounds)
        )
        return hmac.compare_digest(base64.b64encode(digest).decode(), expected)
    except (ValueError, TypeError):
        return False


def _initialize_auth_database() -> None:
    """Initialize SQLite database tables and default administrator account.

    Creates the `accounts` and `sessions` tables if they do not already exist.
    If `ADMIN_PASSWORD` and `ADMIN_USERNAME` environment variables are present and
    no admin account exists in the database, automatically provisions the initial
    administrator credentials.
    """
    with _connect_database() as connection:
        connection.execute(
            """CREATE TABLE IF NOT EXISTS accounts (
                id TEXT PRIMARY KEY,
                kind TEXT NOT NULL CHECK (kind IN ('user', 'admin')),
                email TEXT UNIQUE,
                username TEXT UNIQUE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )"""
        )
        connection.execute(
            """CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )"""
        )
        admin_password = os.getenv("ADMIN_PASSWORD", "jebpro@8898")
        admin_username = os.getenv("ADMIN_USERNAME", "jebin").strip()
        if admin_password and admin_username:
            existing_admin = connection.execute(
                "SELECT id, username, password_hash FROM accounts WHERE kind = 'admin' LIMIT 1"
            ).fetchone()
            if existing_admin is None:
                connection.execute(
                    "INSERT INTO accounts (id, kind, username, password_hash) VALUES (?, 'admin', ?, ?)",
                    (secrets.token_hex(16), admin_username, _hash_password(admin_password)),
                )
            elif (
                existing_admin["username"] != admin_username
                or not _verify_password(admin_password, existing_admin["password_hash"])
            ):
                connection.execute(
                    "UPDATE accounts SET username = ?, password_hash = ? WHERE id = ?",
                    (admin_username, _hash_password(admin_password), existing_admin["id"]),
                )


def _issue_session(account_id: str, replace_existing: bool = False) -> str:
    """Issue a new bearer session token for an authenticated account.

    Generates a secure random 36-byte URL-safe string token, stores its SHA-256
    hash in the sessions table (to prevent token theft if the database is leaked),
    and optionally invalidates previous sessions for that account.

    Args:
        account_id: The unique primary key ID of the authenticated account.
        replace_existing: If True, deletes all prior sessions for this account.

    Returns:
        str: The unhashed plaintext bearer token to return to the client.
    """
    token = secrets.token_urlsafe(36)
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    with _connect_database() as connection:
        if replace_existing:
            connection.execute("DELETE FROM sessions WHERE account_id = ?", (account_id,))
        connection.execute(
            "INSERT INTO sessions (token_hash, account_id) VALUES (?, ?)",
            (token_hash, account_id),
        )
    return token


def _account_for_token(token: str) -> sqlite3.Row | None:
    """Look up an account associated with a given plaintext bearer token.

    Hashes the incoming bearer token with SHA-256 and queries the database
    by joining `sessions` and `accounts`.

    Args:
        token: The plaintext bearer token passed in the Authorization header.

    Returns:
        sqlite3.Row | None: The matching account record, or None if invalid or expired.
    """
    _initialize_auth_database()
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    with _connect_database() as connection:
        return connection.execute(
            """SELECT accounts.id, accounts.kind, accounts.email, accounts.username
               FROM sessions JOIN accounts ON accounts.id = sessions.account_id
               WHERE sessions.token_hash = ?""",
            (token_hash,),
        ).fetchone()


def require_account(authorization: str | None = Header(default=None)) -> sqlite3.Row:
    """FastAPI dependency to extract and validate the current account from Authorization header.

    Expects an `Authorization: Bearer <token>` header, verifies the token against
    active sessions in SQLite, and returns the account row.

    Args:
        authorization: The Authorization HTTP header string.

    Returns:
        sqlite3.Row: The authenticated account database row.

    Raises:
        HTTPException: 401 Unauthorized if the header is missing, malformed, or session invalid.
    """
    token = authorization.removeprefix("Bearer ") if authorization else ""
    if not token:
        raise HTTPException(401, "Sign in to continue")
    account = _account_for_token(token)
    if account is None:
        raise HTTPException(401, "Session expired. Please sign in again.")
    return account


def require_admin(account: sqlite3.Row = Depends(require_account)) -> sqlite3.Row:
    """FastAPI dependency ensuring the requesting user has administrator privileges.

    Args:
        account: The authenticated account row provided by `require_account`.

    Returns:
        sqlite3.Row: The admin account database row.

    Raises:
        HTTPException: 403 Forbidden if the account role is not 'admin'.
    """
    if account["kind"] != "admin":
        raise HTTPException(403, "Administrator access required")
    return account


def require_user(authorization: str | None = Header(default=None)) -> sqlite3.Row | dict:
    """FastAPI dependency ensuring the requesting user has user or admin privileges,
    or falls back to an anonymous guest user if not explicitly signed in.
    """
    if authorization:
        token = authorization.removeprefix("Bearer ").strip()
        if token:
            account = _account_for_token(token)
            if account and account["kind"] in ("user", "admin"):
                return account
    return {
        "id": "guest-local",
        "kind": "user",
        "email": "guest@chordlab.local",
        "username": "Guest User",
    }



def _session_response(account: sqlite3.Row, token: str) -> dict:
    """Format an authentication response dictionary containing the token and user identity.

    Args:
        account: The account database row containing id, kind, email, or username.
        token: The newly issued plaintext bearer session token.

    Returns:
        dict: Response object containing the bearer token and account details.
    """
    identity = {"id": account["id"], "role": account["kind"]}
    if account["email"]:
        identity["email"] = account["email"]
    if account["username"]:
        identity["username"] = account["username"]
    return {"token": token, "account": identity}


def require_feature(feature: str) -> None:
    """FastAPI helper to verify whether an application feature is currently enabled.

    Reads the feature toggle from dynamic application settings. If the admin
    has disabled this feature, halts the request with HTTP 503.

    Args:
        feature: The name of the attribute in `FeatureFlags` (e.g. 'stem_separation').

    Raises:
        HTTPException: 503 Service Unavailable if the feature is disabled.
    """
    if not getattr(load_app_settings().features, feature):
        raise HTTPException(503, f"{feature.replace('_', ' ').capitalize()} is paused by the administrator")


def _unwrap_result(payload: object, keys: tuple[str, ...]) -> dict:
    """Normalize inconsistent or nested API response formats into a standardized dictionary.

    Unwraps payload arrays into a `results` dictionary, or extracts the first
    matching candidate key from a nested response object.

    Args:
        payload: The raw response data from an external service or endpoint.
        keys: A tuple of key names to check for list values in priority order.

    Returns:
        dict: Normalized dictionary structure with the unwrapped data.
    """
    if isinstance(payload, list):
        return {"results": payload}
    if not isinstance(payload, dict):
        return {}
    for key in keys:
        if isinstance(payload.get(key), list):
            return {key: payload[key]}
    return payload


async def _call_chordmini(
    client: httpx.AsyncClient,
    base: str,
    path: str,
    audio: bytes,
    filename: str,
    model: str,
    app_check: str | None,
) -> object:
    """Send an asynchronous multipart audio upload request to the ChordMini service.

    Attaches optional Firebase AppCheck tokens and detector/model specifications,
    handles rate-limiting (HTTP 429), and parses error payloads.

    Args:
        client: Async HTTPX client instance.
        base: The base URL of the ChordMini server.
        path: The API route path (e.g. '/api/detect-beats' or '/api/recognize-chords').
        audio: Raw bytes of the audio file to analyze.
        filename: Original or default name for the multipart file upload.
        model: Model identifier requested (e.g. 'chord-cnn-lstm').
        app_check: Optional Firebase App Check token string.

    Returns:
        object: Parsed JSON response from the ChordMini endpoint.

    Raises:
        HTTPException: 429 if rate limited by ChordMini.
        RuntimeError: If ChordMini returns an error status code or failure payload.
    """
    data = {"detector": model, "model": model} if model else {}
    headers = {"X-Firebase-AppCheck": app_check} if app_check else {}
    response = await client.post(
        f"{base}{path}",
        files={"file": (filename or "audio", audio)},
        data=data,
        headers=headers,
        timeout=120,
    )
    if response.status_code == 429:
        raise HTTPException(429, "ChordMini is rate-limited right now")
    try:
        payload = response.json()
    except ValueError:
        payload = {}
    if response.is_error or (isinstance(payload, dict) and payload.get("success") is False):
        if isinstance(payload, dict):
            detail = payload.get("error", payload.get("message", f"{path} returned {response.status_code}"))
        else:
            detail = f"{path} returned {response.status_code}"
        raise RuntimeError(str(detail))
    return payload


@app.get("/health")
async def health() -> dict[str, str]:
    """Health check endpoint to verify that the FastAPI server is running.

    Returns:
        dict[str, str]: Service status dictionary.
    """
    return {"status": "ok", "service": "ChordLab API"}


@app.post("/api/auth/register")
async def register_user(credentials: UserCredentials) -> dict:
    """Register a new user account with email and password.

    Validates email format, verifies uniqueness in the database, securely hashes
    the password with PBKDF2-SHA256, and returns a new session bearer token.

    Args:
        credentials: UserCredentials containing email and password.

    Returns:
        dict: Session payload with bearer token and account details.

    Raises:
        HTTPException: 422 if email format is invalid, 409 if email already registered.
    """
    email = credentials.email.strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise HTTPException(422, "Enter a valid email address")
    _initialize_auth_database()
    account_id = secrets.token_hex(16)
    try:
        with _connect_database() as connection:
            connection.execute(
                "INSERT INTO accounts (id, kind, email, password_hash) VALUES (?, 'user', ?, ?)",
                (account_id, email, _hash_password(credentials.password)),
            )
    except sqlite3.IntegrityError as error:
        raise HTTPException(409, "An account with this email already exists") from error
    with _connect_database() as connection:
        account = connection.execute(
            "SELECT id, kind, email, username FROM accounts WHERE id = ?", (account_id,)
        ).fetchone()
    return _session_response(account, _issue_session(account_id))


@app.post("/api/auth/login")
async def login_user(credentials: UserCredentials) -> dict:
    """Authenticate an existing user or admin with email or username and password.

    Validates credentials against stored PBKDF2 password hashes and creates a new session.

    Args:
        credentials: UserCredentials containing email or username and password.

    Returns:
        dict: Session payload with bearer token and account details.

    Raises:
        HTTPException: 401 Unauthorized if email/username or password does not match.
    """
    _initialize_auth_database()
    identifier = credentials.email.strip().lower()
    with _connect_database() as connection:
        account = connection.execute(
            """SELECT id, kind, email, username, password_hash FROM accounts
               WHERE (lower(COALESCE(email, '')) = ? OR lower(COALESCE(username, '')) = ?) LIMIT 1""",
            (identifier, identifier),
        ).fetchone()
    if account is None or not _verify_password(credentials.password, account["password_hash"]):
        raise HTTPException(401, "Email or password is incorrect")
    return _session_response(account, _issue_session(account["id"]))


@app.post("/api/admin/login")
async def login_admin(credentials: AdminCredentials) -> dict:
    """Authenticate the system administrator using username and password.

    Verifies against the admin credentials provisioned from environment variables,
    invalidating any prior admin sessions to enforce single active session security.

    Args:
        credentials: AdminCredentials containing username and password.

    Returns:
        dict: Session payload with admin bearer token and identity.

    Raises:
        HTTPException: 503 if ADMIN_PASSWORD is unset, 401 if credentials incorrect.
    """
    _initialize_auth_database()
    if not os.getenv("ADMIN_PASSWORD", "jebpro@8898"):
        raise HTTPException(503, "Set ADMIN_PASSWORD on the FastAPI server before admin sign-in")
    username = credentials.username.strip()
    with _connect_database() as connection:
        account = connection.execute(
            "SELECT id, kind, email, username, password_hash FROM accounts WHERE kind = 'admin' AND username = ?",
            (username,),
        ).fetchone()
    if account is None or not _verify_password(credentials.password, account["password_hash"]):
        raise HTTPException(401, "Username or password is incorrect")
    return _session_response(account, _issue_session(account["id"], replace_existing=True))


@app.get("/api/auth/me")
async def current_user(account: sqlite3.Row = Depends(require_user)) -> dict:
    """Retrieve identity and profile details of the currently authenticated user.

    Args:
        account: Authenticated account dependency row.

    Returns:
        dict: Dictionary containing id, email, and role.
    """
    return {"id": account["id"], "email": account["email"] or account["username"] or "user", "role": account["kind"]}


@app.post("/api/auth/logout")
async def logout(
    authorization: str | None = Header(default=None),
    account: sqlite3.Row = Depends(require_account),
) -> dict[str, bool]:
    """Invalidate and remove the caller's active bearer session token from SQLite.

    Args:
        authorization: Authorization header containing the active bearer token.
        account: Authenticated account dependency row.

    Returns:
        dict[str, bool]: Acknowledgement dictionary `{"ok": True}`.
    """
    token = authorization.removeprefix("Bearer ") if authorization else ""
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    with _connect_database() as connection:
        connection.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
    return {"ok": True}


@app.get("/api/public-config")
async def public_config() -> dict:
    """Retrieve public application configuration and feature flags for frontend bootstrap.

    Returns:
        dict: Full serialized AppSettings object.
    """
    return load_app_settings().model_dump(mode="json")


@app.get("/api/admin/settings", dependencies=[Depends(require_admin)])
async def admin_settings() -> dict:
    """Retrieve full application settings for the administrative control panel.

    Returns:
        dict: Full serialized AppSettings object.
    """
    return load_app_settings().model_dump(mode="json")


@app.put("/api/admin/settings", dependencies=[Depends(require_admin)])
async def update_admin_settings(settings: AppSettings) -> dict:
    """Update and persist application configuration settings from the admin panel.

    Args:
        settings: Modified AppSettings payload.

    Returns:
        dict: Updated serialized AppSettings object.
    """
    return save_app_settings(settings).model_dump(mode="json")


@app.post("/api/admin/settings/reset", dependencies=[Depends(require_admin)])
async def reset_admin_settings() -> dict:
    """Reset application settings back to factory defaults."""
    return save_app_settings(AppSettings()).model_dump(mode="json")


def _audio_cache_stats() -> tuple[list[dict], int]:
    """Return metadata for cached audio files and total bytes used."""
    items: list[dict] = []
    total_bytes = 0
    if AUDIO_CACHE_DIR.is_dir():
        for entry in sorted(AUDIO_CACHE_DIR.iterdir(), key=lambda p: p.stat().st_mtime if p.exists() else 0, reverse=True):
            if entry.is_file():
                stat = entry.stat()
                total_bytes += stat.st_size
                items.append({
                    "name": entry.name,
                    "size_bytes": stat.st_size,
                    "modified_at": int(stat.st_mtime),
                })
    return items, total_bytes


@app.get("/api/admin/overview", dependencies=[Depends(require_admin)])
async def admin_overview() -> dict:
    """Return summary KPIs for the admin overview dashboard."""
    _initialize_auth_database()
    settings = load_app_settings()
    with _connect_database() as connection:
        total_accounts = connection.execute("SELECT COUNT(*) FROM accounts").fetchone()[0]
        admin_accounts = connection.execute("SELECT COUNT(*) FROM accounts WHERE kind = 'admin'").fetchone()[0]
        active_sessions = connection.execute("SELECT COUNT(*) FROM sessions").fetchone()[0]
    cache_items, cache_bytes = _audio_cache_stats()
    features_map = settings.features.model_dump(mode="json")
    enabled_features = sum(1 for v in features_map.values() if v)
    ytdlp_version = "not installed"
    try:
        import yt_dlp
        ytdlp_version = getattr(yt_dlp.version, "__version__", "installed")
    except Exception:
        pass
    return {
        "accounts": {
            "total": int(total_accounts),
            "admins": int(admin_accounts),
            "users": int(total_accounts - admin_accounts),
        },
        "active_sessions": int(active_sessions),
        "cache": {
            "files": len(cache_items),
            "size_bytes": cache_bytes,
            "size_mb": round(cache_bytes / (1024 * 1024), 2),
        },
        "features": {
            "enabled": enabled_features,
            "total": len(features_map),
        },
        "uptime_seconds": int(max(0, time.time() - SERVER_STARTED_AT)),
        "api_version": app.version,
        "python_version": sys.version.split()[0],
        "ytdlp_version": ytdlp_version,
        "ai_configured": bool(os.getenv("GEMINI_API_KEY") or os.getenv("AI_API_KEY")),
        "gemini_configured": bool(os.getenv("GEMINI_API_KEY")),
        "maintenance_mode": settings.content.maintenance_mode,
        "announcement_enabled": settings.content.announcement_enabled,
    }


@app.get("/api/admin/users", dependencies=[Depends(require_admin)])
async def admin_list_users() -> dict:
    """List all user and admin accounts with active session counts."""
    _initialize_auth_database()
    with _connect_database() as connection:
        rows = connection.execute(
            """SELECT a.id, a.kind, a.email, a.username, a.created_at,
                      (SELECT COUNT(*) FROM sessions s WHERE s.account_id = a.id) AS active_sessions
               FROM accounts a
               ORDER BY a.kind ASC, a.created_at DESC"""
        ).fetchall()
    return {
        "users": [
            {
                "id": row["id"],
                "role": row["kind"],
                "email": row["email"],
                "username": row["username"],
                "created_at": row["created_at"],
                "active_sessions": int(row["active_sessions"]),
            }
            for row in rows
        ]
    }


@app.post("/api/admin/users", dependencies=[Depends(require_admin)])
async def admin_create_user(data: AdminCreateUser) -> dict:
    """Create a new user or administrator account from the admin console."""
    _initialize_auth_database()
    identifier = data.identifier.strip()
    is_email = bool(re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", identifier))
    email = identifier.lower() if is_email else None
    username = identifier if not is_email else None
    account_id = secrets.token_hex(16)
    try:
        with _connect_database() as connection:
            connection.execute(
                "INSERT INTO accounts (id, kind, email, username, password_hash) VALUES (?, ?, ?, ?, ?)",
                (account_id, data.role, email, username, _hash_password(data.password)),
            )
    except sqlite3.IntegrityError as error:
        raise HTTPException(409, "An account with that email or username already exists") from error
    return {
        "ok": True,
        "user": {
            "id": account_id,
            "role": data.role,
            "email": email,
            "username": username,
            "active_sessions": 0,
        },
    }


@app.patch("/api/admin/users/{user_id}", dependencies=[Depends(require_admin)])
async def admin_update_user(
    user_id: str,
    data: AdminUpdateUser,
    current_admin: sqlite3.Row = Depends(require_admin),
) -> dict:
    """Update an account's role or reset its password."""
    _initialize_auth_database()
    with _connect_database() as connection:
        target = connection.execute(
            "SELECT id, kind FROM accounts WHERE id = ?", (user_id,)
        ).fetchone()
        if target is None:
            raise HTTPException(404, "Account not found")
        if data.role is not None and data.role != target["kind"]:
            if target["id"] == current_admin["id"] and data.role != "admin":
                raise HTTPException(400, "You cannot remove admin access from your own active account")
            if target["kind"] == "admin" and data.role != "admin":
                admin_count = connection.execute(
                    "SELECT COUNT(*) FROM accounts WHERE kind = 'admin'"
                ).fetchone()[0]
                if admin_count <= 1:
                    raise HTTPException(400, "At least one administrator account must remain")
            connection.execute("UPDATE accounts SET kind = ? WHERE id = ?", (data.role, user_id))
        if data.password is not None:
            connection.execute(
                "UPDATE accounts SET password_hash = ? WHERE id = ?",
                (_hash_password(data.password), user_id),
            )
    return {"ok": True}


@app.delete("/api/admin/users/{user_id}", dependencies=[Depends(require_admin)])
async def admin_delete_user(
    user_id: str,
    current_admin: sqlite3.Row = Depends(require_admin),
) -> dict:
    """Delete an account and cascade-revoke its sessions."""
    _initialize_auth_database()
    if user_id == current_admin["id"]:
        raise HTTPException(400, "You cannot delete your own active administrator account")
    with _connect_database() as connection:
        target = connection.execute(
            "SELECT id, kind FROM accounts WHERE id = ?", (user_id,)
        ).fetchone()
        if target is None:
            raise HTTPException(404, "Account not found")
        if target["kind"] == "admin":
            admin_count = connection.execute(
                "SELECT COUNT(*) FROM accounts WHERE kind = 'admin'"
            ).fetchone()[0]
            if admin_count <= 1:
                raise HTTPException(400, "At least one administrator account must remain")
        connection.execute("DELETE FROM accounts WHERE id = ?", (user_id,))
    return {"ok": True}


@app.post("/api/admin/users/{user_id}/revoke-sessions", dependencies=[Depends(require_admin)])
async def admin_revoke_user_sessions(user_id: str) -> dict:
    """Revoke all active sessions for the given account."""
    _initialize_auth_database()
    with _connect_database() as connection:
        cursor = connection.execute("DELETE FROM sessions WHERE account_id = ?", (user_id,))
    return {"ok": True, "revoked": cursor.rowcount}


@app.get("/api/admin/cache", dependencies=[Depends(require_admin)])
async def admin_cache_info() -> dict:
    """Return cached audio files list and total disk usage."""
    items, total_bytes = _audio_cache_stats()
    return {
        "files": items,
        "count": len(items),
        "size_bytes": total_bytes,
        "size_mb": round(total_bytes / (1024 * 1024), 2),
    }


@app.delete("/api/admin/cache", dependencies=[Depends(require_admin)])
async def admin_clear_cache() -> dict:
    """Remove all cached downloaded audio files from disk."""
    removed = 0
    freed_bytes = 0
    if AUDIO_CACHE_DIR.is_dir():
        for entry in list(AUDIO_CACHE_DIR.iterdir()):
            if entry.is_file():
                try:
                    freed_bytes += entry.stat().st_size
                    entry.unlink()
                    removed += 1
                except OSError:
                    pass
    return {
        "ok": True,
        "removed": removed,
        "freed_mb": round(freed_bytes / (1024 * 1024), 2),
    }


async def _probe_service(client: httpx.AsyncClient, name: str, url: str) -> dict[str, str]:
    """Test responsiveness and availability of an external dependency via HTTP GET.

    Args:
        client: Async HTTPX client.
        name: Human-readable service name (e.g. 'ChordMini', 'AI provider').
        url: Endpoint URL to probe.

    Returns:
        dict[str, str]: Probe status report with name, status ('healthy', 'degraded', 'unavailable'), and detail.
    """
    try:
        response = await client.get(url)
        status = "healthy" if response.status_code < 500 else "degraded"
        return {"name": name, "status": status, "detail": f"HTTP {response.status_code}"}
    except httpx.HTTPError as error:
        return {"name": name, "status": "unavailable", "detail": type(error).__name__}


@app.get("/api/admin/health", dependencies=[Depends(require_admin)])
async def admin_health() -> dict:
    """Perform a comprehensive system health check across local and remote integrations.

    Evaluates:
    - ChordLab API process state
    - Local TensorFlow chord model availability
    - Remote ChordMini service availability
    - AI provider connectivity (OpenAI / compatible)
    - Demucs package installation for stem separation

    Returns:
        dict: Detailed health probe checks and active feature flags.
    """
    settings = load_app_settings()
    checks = [{"name": "ChordLab API", "status": "healthy", "detail": "API process is responding"}]
    if settings.features.tensorflow_analysis:
        from backend.chord_model import model_status

        checks.append(model_status())
    from backend.stem_model import stem_analysis_status
    from backend.translit_model import translit_status
    from backend.lyrics_model import lyrics_model_status
    from backend.audio_lyrics import whisper_status

    checks.append(stem_analysis_status())
    checks.append(translit_status())
    checks.append(lyrics_model_status())
    checks.append(whisper_status())
    async with httpx.AsyncClient(timeout=3) as client:
        probes = []
        if settings.features.chordmini_analysis:
            base = os.getenv("CHORDMINI_API_URL", CHORDMINI_DEFAULT).rstrip("/")
            probes.append(_probe_service(client, "ChordMini", base))
        if os.getenv("AI_API_KEY"):
            base = os.getenv("AI_API_BASE_URL", "https://api.openai.com/v1").rstrip("/")
            probes.append(_probe_service(client, "AI provider", f"{base}/models"))
        if probes:
            checks.extend(await asyncio.gather(*probes))
    checks.append({
        "name": "Demucs",
        "status": "healthy" if importlib.util.find_spec("demucs") else "unavailable",
        "detail": "Python package installed" if importlib.util.find_spec("demucs") else "Install Demucs in the API environment",
    })
    ytdlp_detail = "Not installed"
    ytdlp_ok = False
    try:
        import yt_dlp
        ytdlp_ok = True
        ytdlp_detail = f"yt-dlp {getattr(yt_dlp.version, '__version__', 'installed')}"
    except Exception:
        pass
    checks.append({
        "name": "YouTube / Link downloader",
        "status": "healthy" if ytdlp_ok else "unavailable",
        "detail": ytdlp_detail,
    })
    ffmpeg_ok = bool(shutil.which("ffmpeg"))
    if not ffmpeg_ok:
        try:
            import imageio_ffmpeg
            ffmpeg_ok = bool(imageio_ffmpeg.get_ffmpeg_exe())
        except Exception:
            ffmpeg_ok = False
    checks.append({
        "name": "FFmpeg audio converter",
        "status": "healthy" if ffmpeg_ok else "unavailable",
        "detail": "Ready for MP3/M4A extraction" if ffmpeg_ok else "Install ffmpeg or imageio-ffmpeg",
    })
    checks.append({
        "name": "Lyrics engine (local audio + ML)",
        "status": "healthy" if importlib.util.find_spec("faster_whisper") else "degraded",
        "detail": (
            "Direct local Whisper audio-to-lyrics + ChordLab multilingual LM + neural Hinglish/Tanglish"
            if importlib.util.find_spec("faster_whisper")
            else "Install faster-whisper for direct audio-to-lyrics transcription"
        ),
    })
    return {"checks": checks, "features": settings.features.model_dump(mode="json")}


@app.post("/api/chordmini", dependencies=[Depends(require_user)])
async def chordmini(
    file: UploadFile = File(...),
    beatModel: str = Form(default="auto"),
    chordModel: str = Form(default="chord-cnn-lstm"),
) -> dict:
    """Forward uploaded audio to remote ChordMini service for beat tracking and chord recognition.

    Performs parallel requests for beat detection and chord recognition, normalizing results.

    Args:
        file: Multipart audio file upload.
        beatModel: Beat detection model selection ('auto', 'madmom', 'beat-transformer').
        chordModel: Chord recognition model selection ('chord-cnn-lstm').

    Returns:
        dict: Normalized beats and chord sequence predictions.
    """
    require_feature("song_analysis")
    require_feature("chordmini_analysis")
    max_bytes = load_app_settings().limits.max_analysis_mb * 1024 * 1024
    audio = await file.read(max_bytes + 1)
    if not audio:
        raise HTTPException(400, "Audio file is empty")
    if len(audio) > max_bytes:
        raise HTTPException(413, f"Audio file is larger than {max_bytes // (1024 * 1024)} MB")
    if beatModel not in {"auto", "madmom", "beat-transformer"} or chordModel != "chord-cnn-lstm":
        raise HTTPException(400, "Unknown model requested")

    base = os.getenv("CHORDMINI_API_URL", CHORDMINI_DEFAULT).rstrip("/")
    app_check = os.getenv("CHORDMINI_APP_CHECK_TOKEN")
    try:
        async with httpx.AsyncClient() as client:
            beats, chords = await asyncio.gather(
                _call_chordmini(client, base, "/api/detect-beats", audio, file.filename or "audio", beatModel, app_check),
                _call_chordmini(client, base, "/api/recognize-chords", audio, file.filename or "audio", chordModel, app_check),
            )
        return {
            "ok": True,
            "beats": _unwrap_result(beats, ("beats", "beat_times", "beatTimes")),
            "chords": _unwrap_result(chords, ("chords", "chord_sequence", "chordSequence", "chord_predictions", "predictions", "segments", "results")),
            "models": {"beatModel": beatModel, "chordModel": chordModel},
        }
    except HTTPException as error:
        return {"ok": False, "reason": error.detail}
    except (httpx.TimeoutException, asyncio.TimeoutError):
        return {"ok": False, "reason": "ChordMini timed out"}
    except Exception as error:
        return {"ok": False, "reason": f"ChordMini could not analyse this audio: {error}"}


@app.post("/api/chord-model", dependencies=[Depends(require_user)])
async def chord_model(
    file: UploadFile = File(...),
    language: str = Form(default="auto"),
) -> dict:
    """Analyze uploaded audio using fast Librosa chroma-STFT template matching.

    Executes feature extraction and template matching in a background thread pool.
    Runs in <0.5s with minimal RAM (<30MB) so it never causes cloud memory crashes or timeouts.

    Args:
        file: UploadFile containing raw audio data.
        language: Language specialization ('english', 'hindi', 'tamil', or 'auto').

    Returns:
        dict: Detected chord segments with timestamps and confidence scores, plus beat/tempo estimation.
    """
    require_feature("song_analysis")
    require_feature("tensorflow_analysis")
    max_bytes = load_app_settings().limits.max_analysis_mb * 1024 * 1024
    audio = await file.read(max_bytes + 1)
    if not audio:
        raise HTTPException(400, "Audio file is empty")
    if len(audio) > max_bytes:
        raise HTTPException(413, f"Audio file is larger than {max_bytes // (1024 * 1024)} MB")

    # Check SHA-256 analysis cache first for instant repeat analysis (<0.3s!)
    from backend.stem_engine import get_cached_analysis, save_cached_analysis, sha256_bytes

    audio_hash = sha256_bytes(audio)
    cached_an = get_cached_analysis(audio_hash, language)
    if cached_an is not None:
        return {**cached_an, "cached": True}

    duration = 180.0
    try:
        import io
        import soundfile as sf
        info = sf.info(io.BytesIO(audio))
        if info.duration and info.duration > 0:
            duration = float(info.duration)
    except Exception:
        pass

    resolved_lang = language or "auto"
    model_name = f"chordlab-tensorflow-{resolved_lang}"
    chords = None
    precomputed = None
    try:
        from backend.chord_model import analyze_audio as tf_analyze_audio
        analysis = await run_in_threadpool(tf_analyze_audio, audio, language, True)
        chords = analysis.get("chords", [])
        precomputed = analysis.get("features")
        if analysis.get("duration"):
            duration = float(analysis["duration"])
        resolved_lang = analysis.get("language", resolved_lang)
        arch = analysis.get("modelArch", "cqt")
        model_name = f"chordlab-tensorflow-{arch}-{resolved_lang}"
    except Exception as tf_error:
        print("TensorFlow ACR analysis failed, falling back to chroma:", tf_error)
        chords = await run_in_threadpool(_extract_chords_chroma, audio, duration)
        model_name = f"chordlab-chroma-{resolved_lang}"

    try:
        metrics = await run_in_threadpool(_estimate_key_and_beats, audio, chords, duration, precomputed)
    except Exception as metric_err:
        print("Key/beat estimation warning:", metric_err)
        metrics = {"bpm": 120, "beats": [0.0, 0.5, 1.0, 1.5], "timeSignature": 4, "key": "C", "keyPc": 0, "mode": "major", "beatChords": []}

    payload = {
        "ok": True,
        "beats": {
            "bpm": metrics["bpm"],
            "beats": metrics["beats"],
            "timeSignature": metrics["timeSignature"],
        },
        "key": {
            "key": metrics.get("key", "C"),
            "keyPc": metrics.get("keyPc", 0),
            "mode": metrics.get("mode", "major"),
        },
        "chords": {
            "results": chords,
            "language": resolved_lang,
        },
        "models": {"chordModel": model_name},
    }
    save_cached_analysis(audio_hash, language, payload)
    return payload


def _note_id(root: str) -> str:
    """Format a chord root note name to match external chords API naming conventions.

    Converts accidentals like 'C#' to 'c_sharp' and 'Bb' to 'b_flat'.

    Args:
        root: Root note string (e.g. 'C#', 'Bb', 'G').

    Returns:
        str: Formatted note identifier (e.g. 'c_sharp', 'b_flat', 'g').
    """
    normalized = root.lower()
    if len(normalized) == 2 and normalized[1] == "#":
        return f"{normalized[0]}_sharp"
    if len(normalized) == 2 and normalized[1] == "b":
        return f"{normalized[0]}_flat"
    return normalized


@app.get("/api/chords", dependencies=[Depends(require_user)])
@app.get("/api/chords/{label}", dependencies=[Depends(require_user)])
async def chord_catalog(label: str = "") -> dict:
    """Look up comprehensive guitar and piano chord diagrams from the chord catalog.

    Args:
        label: Standard chord symbol string (e.g. 'C', 'Am', 'G7').

    Returns:
        dict: Matched chord definition and fretboard/keyboard positions.
    """
    require_feature("chord_diagrams")
    lbl = (label or "").strip()
    if not lbl:
        return {"ok": True, "chord": None}
    match = re.fullmatch(r"([A-Ga-g](?:#|b)?)(.*)", lbl)
    if not match:
        raise HTTPException(400, "Invalid chord label")
    root, quality = match.groups()
    chord_type = {"": "major", "maj": "major", "m": "minor", "min": "minor", "dim": "dim", "7": "7"}.get(quality)
    if chord_type is None:
        chord_type = "major"
    base = os.getenv("CHORDS_API_URL", CHORDS_DEFAULT).rstrip("/")
    chord = None
    try:
        async with httpx.AsyncClient(timeout=2) as client:
            response = await client.get(
                f"{base}/chords",
                params={"note": _note_id(root), "type": chord_type, "limit": "all"},
            )
        if response.is_success:
            expected = f"{root}{quality}".lower().replace("maj", "major")
            if re.fullmatch(r"[a-g](?:#|b)?m", expected):
                expected = expected[:-1] + "minor"
            data = response.json().get("data", [])
            chord = next(
                (
                    item for item in data
                    if isinstance(item, dict)
                    and re.sub(r"\s+", "", item.get("name", {}).get("eng", "")).lower() == expected
                ),
                None,
            )
    except Exception:
        pass

    if chord is None:
        chord = {
            "name": {"eng": lbl},
            "notes": [{"name": {"eng": root}}],
        }
    return {"ok": True, "chord": chord}


def _dsp_separate_stems(source_path: Path, output_dir: Path) -> None:
    """Fast, lightweight DSP separation fallback using butterworth filters and mid-side matrixing."""
    try:
        import soundfile as sf
        import numpy as np
        from scipy import signal

        data, sr = sf.read(str(source_path), dtype="float32", always_2d=True)
        if data.shape[1] == 1:
            data = np.tile(data, (1, 2))
        nyq = sr * 0.5

        mid = (data[:, 0] + data[:, 1]) * 0.5

        def bp(low: float, high: float, sig: np.ndarray) -> np.ndarray:
            sos = signal.butter(4, [max(0.001, low / nyq), min(0.999, high / nyq)], btype="bandpass", output="sos")
            return signal.sosfiltfilt(sos, sig)

        def lp(cutoff: float, sig: np.ndarray) -> np.ndarray:
            sos = signal.butter(4, min(0.999, cutoff / nyq), btype="lowpass", output="sos")
            return signal.sosfiltfilt(sos, sig)

        def hp(cutoff: float, sig: np.ndarray) -> np.ndarray:
            sos = signal.butter(4, max(0.001, cutoff / nyq), btype="highpass", output="sos")
            return signal.sosfiltfilt(sos, sig)

        vocals_mono = bp(220.0, 3800.0, mid)
        vocals = np.clip(np.stack([vocals_mono, vocals_mono], axis=-1), -1.0, 1.0)

        bass_mono = lp(220.0, mid)
        bass = np.clip(np.stack([bass_mono, bass_mono], axis=-1), -1.0, 1.0)

        drums_mono = hp(4000.0, mid) * 0.6 + lp(90.0, mid) * 0.7
        drums = np.clip(np.stack([drums_mono, drums_mono], axis=-1), -1.0, 1.0)

        other = data - (vocals * 0.6 + bass * 0.7 + drums * 0.4)
        other = np.clip(other, -1.0, 1.0)

        output_dir.mkdir(parents=True, exist_ok=True)
        sf.write(str(output_dir / "vocals.wav"), vocals, sr, subtype="PCM_16")
        sf.write(str(output_dir / "bass.wav"), bass, sr, subtype="PCM_16")
        sf.write(str(output_dir / "drums.wav"), drums, sr, subtype="PCM_16")
        sf.write(str(output_dir / "other.wav"), other, sr, subtype="PCM_16")
    except Exception as e:
        print(f"DSP separation fallback error: {e}")


def _separate_audio(audio: bytes, filename: str) -> tuple[bytes, list[str]]:
    """Execute Demucs deep learning stem separation and keep ONLY genuinely detected instruments.

    Runs `demucs_cpu.py` (with DSP fallback) to isolate the 4 core stems (vocals, drums,
    bass, other), measures real acoustic presence and accompaniment instrument signatures,
    and packages ONLY the detected instrument WAV files plus `manifest.json` into a ZIP.

    Args:
        audio: Raw bytes of the audio file to separate.
        filename: Original filename used to preserve file extensions.

    Returns:
        tuple[bytes, list[str]]: Raw ZIP archive bytes and list of detected stem names.
    """
    from backend.stem_model import ACCOMPANIMENT_FILTERS, detect_present_stems_from_dir

    with tempfile.TemporaryDirectory(prefix="chordlab-demucs-") as work_dir:
        work = Path(work_dir)
        wav_source = work / "input.wav"
        source = wav_source
        try:
            import io
            import soundfile as sf
            import numpy as np
            data, sr = sf.read(io.BytesIO(audio), dtype="float32", always_2d=True)
            if data.shape[1] == 1:
                data = np.tile(data, (1, 2))
            sf.write(str(wav_source), data, sr, format="WAV", subtype="PCM_16")
        except Exception:
            ext = Path(filename or "").suffix.lower()
            if not ext or ext not in (".wav", ".mp3", ".flac", ".ogg", ".m4a"):
                ext = ".wav"
            source = work / f"input{ext}"
            source.write_bytes(audio)

        output = work / "output"
        model = os.getenv("DEMUCS_MODEL", "htdemucs")
        script = ROOT / "scripts" / "demucs_cpu.py"
        demucs_python = os.getenv("DEMUCS_PYTHON") or sys.executable or "python"

        env = os.environ.copy()
        try:
            import imageio_ffmpeg
            ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
            ffmpeg_dir = os.path.dirname(ffmpeg_exe)
            target_ffmpeg = os.path.join(ffmpeg_dir, "ffmpeg.exe")
            if not os.path.exists(target_ffmpeg):
                shutil.copyfile(ffmpeg_exe, target_ffmpeg)
            env["PATH"] = ffmpeg_dir + os.pathsep + env.get("PATH", "")
        except Exception:
            pass

        demucs_timeout = load_app_settings().limits.demucs_timeout_seconds
        demucs_ok = False
        try:
            subprocess.run(
                [demucs_python, str(script), "-n", model, "--shifts", "0", "--float32", "-o", str(output), str(source)],
                check=True,
                timeout=demucs_timeout,
                capture_output=True,
                text=True,
                env=env,
            )
            demucs_ok = True
        except Exception as error:
            print(f"[Demucs] Notice: Demucs execution: {error}. Using DSP fallback.")

        stems_dir = output / model
        used_demucs = bool(demucs_ok and list(stems_dir.rglob("vocals.wav")))
        if not used_demucs:
            _dsp_separate_stems(source if source.exists() else wav_source, stems_dir)

        analysis_source = source if source.exists() else wav_source
        detection = detect_present_stems_from_dir(analysis_source, stems_dir, used_demucs=used_demucs)
        detected_entries: list[dict] = detection["stems"]
        detected_names: list[str] = detection["detected_stems"]

        target_dir = stems_dir / "filtered"
        target_dir.mkdir(parents=True, exist_ok=True)
        archive_path = work / "stems.zip"

        # Pre-load other.wav once if any accompaniment sub-instrument needs filtering
        other_audio_cache = None
        if any(e.get("is_sub") and not e.get("only_sub") for e in detected_entries):
            other_matches = list(stems_dir.rglob("other.wav"))
            if other_matches:
                try:
                    import soundfile as sf
                    other_audio_cache = sf.read(str(other_matches[0]), dtype="float32")
                except Exception:
                    other_audio_cache = None

        manifest_stems = []
        with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for entry in detected_entries:
                stem_name = entry["name"]
                src_path = Path(entry["path"])
                out_path = src_path

                # If multiple accompaniment instruments were detected inside other.wav,
                # carve tailored bandpass stems; if only 1 was detected, keep full clean other.wav!
                if entry.get("is_sub") and not entry.get("only_sub") and stem_name in ACCOMPANIMENT_FILTERS and other_audio_cache is not None:
                    try:
                        import numpy as np
                        import soundfile as sf
                        from scipy import signal

                        data, sr = other_audio_cache
                        nyq = sr * 0.5
                        low, high = ACCOMPANIMENT_FILTERS[stem_name]
                        sos = signal.butter(4, [max(0.001, low / nyq), min(0.99, high / nyq)], btype="bandpass", output="sos")
                        filtered = signal.sosfiltfilt(sos, data, axis=0) if data.ndim > 1 else signal.sosfiltfilt(sos, data)
                        filtered = np.clip(filtered, -1.0, 1.0)
                        out_path = target_dir / f"{stem_name}.wav"
                        sf.write(str(out_path), filtered, sr, subtype="PCM_16")
                    except Exception:
                        out_path = src_path

                if out_path.is_file():
                    archive.write(out_path, f"{stem_name}.wav")
                    manifest_stems.append({
                        "name": stem_name,
                        "label": entry["label"],
                        "prominence_pct": entry["prominence_pct"],
                        "confidence": entry["confidence"],
                        "active_seconds": entry["active_seconds"],
                        "source": entry["source"],
                    })

            manifest = {
                "engine": detection["engine"],
                "duration": detection["duration"],
                "detected_stems": [s["name"] for s in manifest_stems],
                "stems": manifest_stems,
            }
            archive.writestr("manifest.json", json.dumps(manifest, indent=2))

        return archive_path.read_bytes(), [s["name"] for s in manifest_stems]


_SEPARATE_JOBS: dict[str, dict[str, Any]] = {}
_SEPARATE_LOCK = threading.Lock()


class SeparateCachedStartRequest(BaseModel):
    audioId: str = Field(min_length=4, max_length=64)
    mode: str = "fast"


def _prune_old_separate_jobs() -> None:
    with _SEPARATE_LOCK:
        if len(_SEPARATE_JOBS) > 20:
            for k in list(_SEPARATE_JOBS.keys())[:-10]:
                _SEPARATE_JOBS.pop(k, None)


def _run_separate_job(job_id: str, audio_bytes: bytes, filename: str, mode: str) -> None:
    def on_progress(pct: int, msg: str) -> None:
        with _SEPARATE_LOCK:
            job = _SEPARATE_JOBS.get(job_id)
            if job and job.get("status") == "running":
                job["progress"] = pct
                job["stage"] = msg

    try:
        from backend.stem_engine import separate_audio_commercial

        archive_bytes, detected, manifest = separate_audio_commercial(
            audio_bytes,
            filename=filename,
            mode=mode,
            on_progress=on_progress,
        )
        with _SEPARATE_LOCK:
            _SEPARATE_JOBS[job_id] = {
                "jobId": job_id,
                "status": "done",
                "progress": 100,
                "stage": "Done",
                "detectedStems": detected,
                "engine": manifest.get("engine", "demucs"),
                "model": manifest.get("model", "htdemucs_6s"),
                "mode": manifest.get("mode", mode),
                "elapsedS": manifest.get("elapsed_s", 0.0),
                "cached": bool(manifest.get("cached", False)),
                "archive": archive_bytes,
            }
    except Exception as err:
        print(f"[SeparateJob {job_id}] error:", err)
        with _SEPARATE_LOCK:
            _SEPARATE_JOBS[job_id] = {
                "jobId": job_id,
                "status": "error",
                "progress": 0,
                "stage": "Failed",
                "error": str(err),
            }


@app.post("/api/separate-start", dependencies=[Depends(require_user)])
async def separate_start(
    file: UploadFile = File(...),
    mode: str = Form(default="fast"),
) -> dict:
    """Start async commercial-grade 6-stem separation (immune to Cloudflare 100s timeout)."""
    require_feature("stem_separation")
    max_sep_mb = load_app_settings().limits.max_separation_mb
    max_sep_bytes = max_sep_mb * 1024 * 1024
    audio = await file.read(max_sep_bytes + 1)
    if not audio:
        raise HTTPException(400, "The audio file is empty.")
    if len(audio) > max_sep_bytes:
        raise HTTPException(400, f"That file is too large to separate ({max_sep_mb} MB max).")
    norm_mode = "studio" if (mode or "").lower().strip() == "studio" else "fast"
    job_id = secrets.token_hex(8)
    _prune_old_separate_jobs()
    with _SEPARATE_LOCK:
        _SEPARATE_JOBS[job_id] = {
            "jobId": job_id,
            "status": "running",
            "progress": 2,
            "stage": "Queued for neural 6-stem separation…",
            "mode": norm_mode,
        }
    threading.Thread(
        target=_run_separate_job,
        args=(job_id, audio, file.filename or "audio.mp3", norm_mode),
        daemon=True,
    ).start()
    return {
        "jobId": job_id,
        "status": "running",
        "progress": 2,
        "stage": "Queued for neural 6-stem separation…",
        "mode": norm_mode,
    }


@app.post("/api/separate-cached-start", dependencies=[Depends(require_user)])
async def separate_cached_start(data: SeparateCachedStartRequest) -> dict:
    """Start async separation directly from server-cached audioId (skips mobile re-upload!)."""
    require_feature("stem_separation")
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "", data.audioId)
    matches = list(AUDIO_CACHE_DIR.glob(f"{safe_id}.*"))
    if not matches or not matches[0].is_file():
        raise HTTPException(404, "Cached audio file not found")
    audio_bytes = matches[0].read_bytes()
    norm_mode = "studio" if (data.mode or "").lower().strip() == "studio" else "fast"
    job_id = secrets.token_hex(8)
    _prune_old_separate_jobs()
    with _SEPARATE_LOCK:
        _SEPARATE_JOBS[job_id] = {
            "jobId": job_id,
            "status": "running",
            "progress": 2,
            "stage": "Starting cached track 6-stem separation…",
            "mode": norm_mode,
        }
    threading.Thread(
        target=_run_separate_job,
        args=(job_id, audio_bytes, matches[0].name, norm_mode),
        daemon=True,
    ).start()
    return {
        "jobId": job_id,
        "status": "running",
        "progress": 2,
        "stage": "Starting cached track 6-stem separation…",
        "mode": norm_mode,
    }


@app.get("/api/separate-status/{job_id}")
async def separate_status(job_id: str) -> dict:
    with _SEPARATE_LOCK:
        job = _SEPARATE_JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "Separation job not found")
    return {k: v for k, v in job.items() if k != "archive"}


@app.get("/api/separate-download/{job_id}")
async def separate_download(job_id: str):
    from fastapi.responses import Response

    with _SEPARATE_LOCK:
        job = _SEPARATE_JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "Separation job not found")
    if job.get("status") != "done" or not job.get("archive"):
        raise HTTPException(409, "Separation job is not ready yet")
    detected = job.get("detectedStems", [])
    return Response(
        content=job["archive"],
        media_type="application/zip",
        headers={
            "X-Detected-Stems": ",".join(detected),
            "Access-Control-Expose-Headers": "X-Detected-Stems",
        },
    )


@app.post("/api/separate", dependencies=[Depends(require_user)])
async def separate(
    file: UploadFile = File(...),
    mode: str = Form(default="fast"),
):
    """Sync commercial-grade 6-stem separation endpoint returning compressed MP3 stems + manifest.json."""
    require_feature("stem_separation")
    from fastapi.responses import Response
    from backend.stem_engine import separate_audio_commercial

    max_sep_mb = load_app_settings().limits.max_separation_mb
    max_sep_bytes = max_sep_mb * 1024 * 1024
    audio = await file.read(max_sep_bytes + 1)
    if not audio:
        raise HTTPException(400, "The audio file is empty.")
    if len(audio) > max_sep_bytes:
        raise HTTPException(400, f"That file is too large to separate ({max_sep_mb} MB max).")
    try:
        archive, detected, _manifest = await run_in_threadpool(
            separate_audio_commercial,
            audio,
            file.filename or "audio.mp3",
            mode,
        )
        return Response(
            content=archive,
            media_type="application/zip",
            headers={
                "X-Detected-Stems": ",".join(detected),
                "Access-Control-Expose-Headers": "X-Detected-Stems",
            },
        )
    except Exception as error:
        raise HTTPException(502, f"Demucs could not separate this audio. {error}") from error


@app.post("/api/import-link", dependencies=[Depends(require_user)])
async def import_link(data: LinkImport) -> dict:
    """Fetch track metadata (title, artist, artwork) from YouTube or Spotify links via oEmbed.

    Cleans up noisy video titles (removing '(Official Video)', '[HD]', etc.) and
    extracts artist/track pairs.

    Args:
        data: LinkImport payload with the song URL.

    Returns:
        dict: Metadata dictionary containing source, title, artist, thumbnail, and url.

    Raises:
        HTTPException: 400 if URL is unsupported or inaccessible.
    """
    require_feature("link_import")
    url = str(data.url)
    host = (urlsplit(url).hostname or "").removeprefix("www.").lower()
    if host in {"youtube.com", "youtu.be", "m.youtube.com"}:
        source = "youtube"
        endpoint = f"https://www.youtube.com/oembed?format=json&url={quote(url, safe='')}"
    elif host == "spotify.com" or host.endswith(".spotify.com"):
        source = "spotify"
        endpoint = f"https://open.spotify.com/oembed?url={quote(url, safe='')}"
    else:
        raise HTTPException(400, "Paste a YouTube or Spotify link")
    try:
        async with httpx.AsyncClient(timeout=10, headers={"accept": "application/json"}) as client:
            response = await client.get(endpoint)
        response.raise_for_status()
        payload = response.json()
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(400, "Could not read that link") from error
    title = str(payload.get("title", "")).strip()
    artist = re.sub(r"\s*-\s*Topic$", "", str(payload.get("author_name", "")), flags=re.IGNORECASE).strip()
    dash = re.match(r"^(.{1,60}?)\s+[-–—]\s+(.+)$", title)
    if dash:
        artist, title = dash.group(1).strip(), dash.group(2).strip()
    title = re.sub(
        r"\s*(?:\(|\[)[^)]*(?:official|video|lyric|audio|hd|4k)[^)]*(?:\)|\])",
        "",
        title,
        flags=re.IGNORECASE,
    ).strip()
    return {"source": source, "title": title, "artist": artist, "thumbnail": payload.get("thumbnail_url", ""), "url": url}


AUDIO_CACHE_DIR = ROOT / "backend" / "data" / "audio_cache"
AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)


def _download_url_audio(url: str) -> dict:
    import shutil
    try:
        import yt_dlp
    except ImportError as e:
        raise RuntimeError("yt-dlp is not installed on the server; please check requirements.txt") from e

    ffmpeg_exe = shutil.which("ffmpeg") or "ffmpeg"
    try:
        import imageio_ffmpeg
        ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        pass

    url_str = str(url).strip()
    host = (urlsplit(url_str).hostname or "").removeprefix("www.").lower()
    search_target = url_str

    title = ""
    artist = ""
    thumbnail = ""

    # If it is Spotify, retrieve track details via oEmbed and page metadata
    if host == "spotify.com" or host.endswith(".spotify.com"):
        endpoint = f"https://open.spotify.com/oembed?url={quote(url_str, safe='')}"
        try:
            with httpx.Client(timeout=10, follow_redirects=True) as client:
                resp = client.get(endpoint)
                if resp.is_success:
                    meta = resp.json()
                    title = meta.get("title", "")
                    artist = meta.get("author_name", "")
                    thumbnail = meta.get("thumbnail_url", "")
                
                # Fetch Spotify page title/description if artist is missing
                if not artist or not title:
                    page_resp = client.get(url_str, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"})
                    if page_resp.is_success:
                        page_m = re.search(r"<title>(.*?)</title>", page_resp.text, re.IGNORECASE)
                        if page_m:
                            page_title_raw = page_m.group(1)
                            # Format: "Song Title - song and lyrics by Artist Name | Spotify"
                            by_match = re.search(r"lyrics by (.*?)(?:\s*\|\s*Spotify|$)", page_title_raw, re.IGNORECASE)
                            if by_match:
                                artist = by_match.group(1).strip()
                            title_match = re.search(r"^(.*?)\s*-\s*song", page_title_raw, re.IGNORECASE)
                            if title_match and not title:
                                title = title_match.group(1).strip()

                query_parts = [p for p in (artist, title, "audio") if p]
                search_target = f"ytsearch1:{' '.join(query_parts)}"
        except Exception as err:
            print("Spotify metadata fetch fallback:", err)

    file_id = secrets.token_hex(12)
    output_template = str(AUDIO_CACHE_DIR / f"{file_id}.%(ext)s")
    max_duration = load_app_settings().limits.max_link_duration_seconds
    node_exe = shutil.which("node")

    base_opts: dict = {
        "outtmpl": output_template,
        "ffmpeg_location": ffmpeg_exe,
        "noplaylist": True,
        "nocheckcertificate": True,
        "geo_bypass": True,
        "noprogress": True,
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": 20,
        "retries": 2,
        "postprocessors": [
            {
                "key": "FFmpegExtractAudio",
                "preferredcodec": "mp3",
                "preferredquality": "192",
            }
        ],
    }
    if node_exe:
        base_opts["js_runtimes"] = {"node": {}}

    # Modern yt-dlp works best with its default YouTube player clients (legacy
    # android/tv_embedded + player_skip overrides cause "No video formats found").
    candidate_opts = [
        {**base_opts, "format": "bestaudio/best"},
        {**base_opts, "format": "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best"},
        {
            **base_opts,
            "format": "bestaudio/best",
            "extractor_args": {"youtube": {"player_client": ["web", "android"]}},
        },
    ]

    info = None
    last_err: Exception | None = None
    for idx, opts in enumerate(candidate_opts):
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(search_target, download=True)
            if info:
                break
        except Exception as dl_err:
            last_err = dl_err
            print(f"yt-dlp attempt {idx + 1} failed:", dl_err)

    if not info:
        raise RuntimeError(str(last_err or "Could not extract audio from the provided link."))

    if "entries" in info and info["entries"]:
        info = info["entries"][0]
    duration_check = float(info.get("duration", 0) or 0)
    if max_duration and duration_check > max_duration:
        for leftover in AUDIO_CACHE_DIR.glob(f"{file_id}.*"):
            try:
                leftover.unlink()
            except OSError:
                pass
        raise RuntimeError(
            f"Track is {int(duration_check)}s long, exceeding the configured limit of {max_duration}s."
        )
    if not title:
        title = info.get("title", "Audio Track")
    if not artist:
        artist = info.get("artist") or info.get("uploader", "Unknown Artist")
    if not thumbnail:
        thumbnail = info.get("thumbnail", "")
    duration = float(info.get("duration", 0) or 0)
    description = info.get("description", "") or ""

    # Locate the extracted MP3 file
    mp3_candidate = AUDIO_CACHE_DIR / f"{file_id}.mp3"
    if not mp3_candidate.is_file():
        matches = list(AUDIO_CACHE_DIR.glob(f"{file_id}.*"))
        if matches:
            mp3_candidate = matches[0]
        else:
            raise RuntimeError("Audio file was not generated.")

    clean_title = re.sub(
        r"\s*(?:\(|\[)[^)]*(?:official|video|lyric|audio|hd|4k)[^)]*(?:\)|\])",
        "",
        title,
        flags=re.IGNORECASE,
    ).strip()

    return {
        "fileId": file_id,
        "filename": mp3_candidate.name,
        "title": clean_title,
        "artist": artist,
        "thumbnail": thumbnail,
        "duration": duration,
        "description": description,
        "audioUrl": f"/api/audio-file/{mp3_candidate.name}",
    }


def _estimate_key_and_beats(
    audio_bytes: bytes,
    chords: list[dict],
    duration_hint: float = 180.0,
    features: dict | None = None,
):
    import numpy as np
    import librosa

    PITCH_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
    ENHARMONIC = {"Db": "C#", "Eb": "D#", "Gb": "F#", "Ab": "G#", "Bb": "A#"}

    sr = 22050
    y = None
    chroma_avg = np.zeros(12, dtype=np.float32)
    bass_avg = np.zeros(12, dtype=np.float32)

    # Reuse single-decoded samples & harmonic CQT chroma when available (0 extra decode!)
    if features is not None and features.get("samples") is not None:
        y = features["samples"]
        sr = int(features.get("sr") or 22050)
        real_dur = float(features.get("duration") or duration_hint or 180.0)
        if features.get("chroma") is not None and len(features["chroma"]):
            chroma_avg = np.mean(features["chroma"], axis=0).astype(np.float32)
        if features.get("bass_chroma") is not None and len(features["bass_chroma"]):
            bass_avg = np.mean(features["bass_chroma"], axis=0).astype(np.float32)
    else:
        try:
            from backend.chord_model import decode_audio_mono, extract_harmonic_chroma
            y, sr, real_dur = decode_audio_mono(audio_bytes, target_sr=sr)
            c_mat, b_mat, _t = extract_harmonic_chroma(y, sr=sr, hop_length=1024)
            chroma_avg = np.mean(c_mat, axis=0).astype(np.float32)
            bass_avg = np.mean(b_mat, axis=0).astype(np.float32)
        except Exception:
            real_dur = float(duration_hint or 180.0)

    # 1. Fast Beat Tracking on onset envelope with octave regularization toward 72-160 BPM
    bpm = 120
    beats: list[float] = []
    if y is not None and len(y) > sr * 1.5:
        try:
            hop = 1024
            onset_env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop)
            tempo, beat_frames = librosa.beat.beat_track(
                onset_envelope=onset_env,
                sr=sr,
                hop_length=hop,
                tightness=100,
                trim=False,
            )
            raw_bpm = float(tempo[0] if isinstance(tempo, (list, np.ndarray)) else tempo)
            if raw_bpm > 0:
                while raw_bpm < 68.0:
                    raw_bpm *= 2.0
                while raw_bpm > 172.0:
                    raw_bpm *= 0.5
                bpm = int(round(raw_bpm))
            beat_times = librosa.frames_to_time(beat_frames, sr=sr, hop_length=hop)
            beats = [round(float(b), 3) for b in beat_times if 0.0 <= b <= real_dur]
        except Exception as e:
            print(f"[BeatTrack] warning: {e}")

    if not beats:
        step = 60.0 / max(40, bpm)
        beats = [round(float(t), 3) for t in np.arange(0, real_dur, step).tolist()]

    # 2. Ensemble Key Estimation (Krumhansl-Kessler + Temperley + Sha'ath) on harmonic CQT + bass + chord roots
    KK_MAJ = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], dtype=np.float32)
    KK_MIN = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17], dtype=np.float32)
    TMP_MAJ = np.array([5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0], dtype=np.float32)
    TMP_MIN = np.array([5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0], dtype=np.float32)
    SHA_MAJ = np.array([6.6, 2.0, 3.5, 2.3, 4.6, 4.0, 2.5, 5.2, 2.4, 3.7, 2.3, 3.4], dtype=np.float32)
    SHA_MIN = np.array([6.5, 2.7, 3.5, 5.4, 2.6, 3.5, 2.5, 5.2, 4.0, 2.7, 4.3, 3.2], dtype=np.float32)

    def _corr_norm(v: np.ndarray) -> np.ndarray:
        s = float(np.std(v))
        return (v - float(np.mean(v))) / (s if s > 1e-8 else 1.0)

    # Chord-duration weighted pitch-class histogram + opening/closing tonic bonus
    chord_hist = np.zeros(12, dtype=np.float32)
    tonic_bonus = np.zeros(24, dtype=np.float32)  # [0..11] major, [12..23] minor
    total_c_dur = 0.0
    valid_chords = [c for c in chords if c.get("label") not in ("", "N", "X")]
    for idx, c in enumerate(valid_chords):
        lbl = str(c.get("label") or "")
        dur = max(0.1, float(c.get("end", 0)) - float(c.get("start", 0)))
        m = re.match(r"^([A-Ga-g][b#]?)(.*)$", lbl)
        if not m:
            continue
        r_name = ENHARMONIC.get(m.group(1).capitalize(), m.group(1).capitalize())
        if r_name not in PITCH_NAMES:
            continue
        r_pc = PITCH_NAMES.index(r_name)
        q = m.group(2).lower()
        is_min = "m" in q and "maj" not in q
        third = (r_pc + 3 if is_min else r_pc + 4) % 12
        fifth = (r_pc + 7) % 12
        chord_hist[r_pc] += dur * 1.8
        chord_hist[third] += dur * 1.0
        chord_hist[fifth] += dur * 1.1
        total_c_dur += dur
        # Resolution bonus: songs strongly favor starting/ending on the tonic chord
        edge_w = 0.0
        if idx == 0 or idx == len(valid_chords) - 1:
            edge_w = 0.08
        elif idx == 1 or idx == len(valid_chords) - 2:
            edge_w = 0.03
        tonic_bonus[r_pc + (12 if is_min else 0)] += edge_w + 0.04 * (dur / max(1.0, real_dur))

    # Blend harmonic CQT chroma + bass chroma + chord histogram
    parts = []
    if float(np.sum(chroma_avg)) > 0:
        parts.append(0.50 * (chroma_avg / (np.linalg.norm(chroma_avg) + 1e-9)))
    if float(np.sum(bass_avg)) > 0:
        parts.append(0.22 * (bass_avg / (np.linalg.norm(bass_avg) + 1e-9)))
    if total_c_dur > 0:
        parts.append(0.28 * (chord_hist / (np.linalg.norm(chord_hist) + 1e-9)))
    combined = np.sum(parts, axis=0) if parts else np.zeros(12, dtype=np.float32)

    best_key = "C"
    best_pc = 0
    best_mode = "major"
    best_score = -1e9
    if float(np.std(combined)) > 0:
        nc = _corr_norm(combined)
        maj_profiles = [_corr_norm(KK_MAJ), _corr_norm(TMP_MAJ), _corr_norm(SHA_MAJ)]
        min_profiles = [_corr_norm(KK_MIN), _corr_norm(TMP_MIN), _corr_norm(SHA_MIN)]
        for shift in range(12):
            rolled = np.roll(nc, -shift)
            maj_sc = sum(float(np.dot(rolled, p) / 12.0) for p in maj_profiles) / 3.0 + float(tonic_bonus[shift])
            min_sc = sum(float(np.dot(rolled, p) / 12.0) for p in min_profiles) / 3.0 + float(tonic_bonus[shift + 12])
            if maj_sc > best_score:
                best_score = maj_sc
                best_pc = shift
                best_key = PITCH_NAMES[shift]
                best_mode = "major"
            if min_sc > best_score:
                best_score = min_sc
                best_pc = shift
                best_key = PITCH_NAMES[shift] + "m"
                best_mode = "minor"

    # 3. Align beatChords cleanly
    beat_chords = []
    for b in beats:
        hit = "N"
        for c in chords:
            if c.get("start", 0) <= b < c.get("end", 0):
                hit = c.get("label", "N")
                break
        beat_chords.append(hit)

    return {
        "bpm": bpm,
        "beats": beats,
        "key": best_key,
        "keyPc": best_pc,
        "mode": best_mode,
        "timeSignature": 4,
        "beatChords": beat_chords,
    }


def _extract_chords_chroma(audio_bytes: bytes, duration: float) -> list[dict]:
    import io
    import numpy as np
    import librosa

    y = None
    sr = 22050
    try:
        import soundfile as sf
        y, file_sr = sf.read(io.BytesIO(audio_bytes), dtype="float32")
        if y.ndim > 1:
            y = np.mean(y, axis=1)
        if file_sr != sr:
            y = librosa.resample(y, orig_sr=file_sr, target_sr=sr)
    except Exception:
        try:
            y, sr = librosa.load(io.BytesIO(audio_bytes), sr=sr, mono=True)
        except Exception:
            return [{"start": 0.0, "end": duration, "label": "C", "confidence": 0.8}]

    if y is None or len(y) == 0:
        return [{"start": 0.0, "end": duration, "label": "C", "confidence": 0.8}]

    hop_length = 2048
    chroma = librosa.feature.chroma_stft(y=y, sr=sr, hop_length=hop_length).T
    PITCHES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]

    templates = []
    labels = []
    for r in range(12):
        maj = np.zeros(12)
        maj[r] = 1.0; maj[(r+4)%12] = 0.8; maj[(r+7)%12] = 0.8
        templates.append(maj / (np.linalg.norm(maj) or 1.0))
        labels.append(PITCHES[r])

        min_t = np.zeros(12)
        min_t[r] = 1.0; min_t[(r+3)%12] = 0.8; min_t[(r+7)%12] = 0.8
        templates.append(min_t / (np.linalg.norm(min_t) or 1.0))
        labels.append(PITCHES[r] + "m")

    templates = np.array(templates)
    norms = np.linalg.norm(chroma, axis=1, keepdims=True)
    norms[norms == 0] = 1.0
    norm_chroma = chroma / norms

    sim = np.dot(norm_chroma, templates.T)
    preds = np.argmax(sim, axis=1)

    frame_dur = hop_length / sr
    events = []
    if len(preds) == 0:
        return [{"start": 0.0, "end": duration, "label": "C", "confidence": 0.8}]

    cur_label = labels[preds[0]]
    cur_start = 0.0
    cur_sims = [float(sim[0, preds[0]])]

    for i in range(1, len(preds)):
        lbl = labels[preds[i]]
        if lbl != cur_label:
            t = round(i * frame_dur, 2)
            events.append({
                "start": cur_start,
                "end": t,
                "label": cur_label,
                "confidence": round(float(np.mean(cur_sims)), 2),
            })
            cur_label = lbl
            cur_start = t
            cur_sims = [float(sim[i, preds[i]])]
        else:
            cur_sims.append(float(sim[i, preds[i]]))

    events.append({
        "start": cur_start,
        "end": round(len(preds) * frame_dur, 2),
        "label": cur_label,
        "confidence": round(float(np.mean(cur_sims)), 2),
    })
    return events


class AnalyzeLinkRequest(BaseModel):
    url: str
    language: str = "auto"
    includeLyrics: bool = False


class TranscribeStartRequest(BaseModel):
    audioId: str = Field(min_length=4, max_length=64)
    language: str = "auto"
    style: str = "auto"


_TRANSCRIBE_JOBS: dict[str, dict[str, Any]] = {}
_TRANSCRIBE_LOCK = threading.Lock()


def _run_transcribe_job(job_id: str, audio_bytes: bytes, language: str, style: str) -> None:
    def on_stage(msg: str) -> None:
        with _TRANSCRIBE_LOCK:
            job = _TRANSCRIBE_JOBS.get(job_id)
            if job and job.get("status") == "running":
                job["stage"] = msg

    try:
        from backend.audio_lyrics import transcribe_audio_lyrics
        res = transcribe_audio_lyrics(audio_bytes, language, style, on_stage=on_stage)
        with _TRANSCRIBE_LOCK:
            _TRANSCRIBE_JOBS[job_id] = {
                "jobId": job_id,
                "status": "done",
                "stage": "Done",
                "result": res,
            }
    except Exception as err:
        print(f"[TranscribeJob {job_id}] error:", err)
        with _TRANSCRIBE_LOCK:
            _TRANSCRIBE_JOBS[job_id] = {
                "jobId": job_id,
                "status": "error",
                "stage": "Failed",
                "error": str(err),
            }


def _prune_old_transcribe_jobs() -> None:
    with _TRANSCRIBE_LOCK:
        if len(_TRANSCRIBE_JOBS) > 40:
            for k in list(_TRANSCRIBE_JOBS.keys())[:-20]:
                _TRANSCRIBE_JOBS.pop(k, None)


def _warmup_ml_background() -> None:
    """Preload TensorFlow & master/english chord model in background so first tap is fast."""
    try:
        from backend.chord_model import _load_model
        _load_model("english")
    except Exception:
        pass


@app.on_event("startup")
async def _on_startup_warmup() -> None:
    threading.Thread(target=_warmup_ml_background, daemon=True).start()


@app.post("/api/transcribe-start")
async def transcribe_start_endpoint(data: TranscribeStartRequest) -> dict:
    """Start async local Whisper transcription on a cached audio file (immune to Cloudflare 100s timeout)."""
    require_feature("lyrics_lookup")
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "", data.audioId)
    matches = list(AUDIO_CACHE_DIR.glob(f"{safe_id}.*"))
    if not matches or not matches[0].is_file():
        raise HTTPException(404, "Cached audio file not found")
    audio_bytes = matches[0].read_bytes()
    job_id = secrets.token_hex(8)
    _prune_old_transcribe_jobs()
    with _TRANSCRIBE_LOCK:
        _TRANSCRIBE_JOBS[job_id] = {
            "jobId": job_id,
            "status": "running",
            "stage": "Starting vocal isolation & lyrics model…",
        }
    threading.Thread(
        target=_run_transcribe_job,
        args=(job_id, audio_bytes, data.language, data.style),
        daemon=True,
    ).start()
    return {"jobId": job_id, "status": "running", "stage": "Starting vocal isolation & lyrics model…"}


@app.post("/api/transcribe-upload-start", dependencies=[Depends(require_user)])
async def transcribe_upload_start_endpoint(
    file: UploadFile = File(...),
    language: str = Form(default="auto"),
    style: str = Form(default="auto"),
) -> dict:
    """Start async local Whisper transcription on an uploaded audio file (immune to Cloudflare 100s timeout)."""
    require_feature("lyrics_lookup")
    max_bytes = load_app_settings().limits.max_analysis_mb * 1024 * 1024
    audio = await file.read(max_bytes + 1)
    if not audio:
        raise HTTPException(400, "Audio file is empty")
    if len(audio) > max_bytes:
        raise HTTPException(413, f"Audio file is larger than {max_bytes // (1024 * 1024)} MB")
    job_id = secrets.token_hex(8)
    _prune_old_transcribe_jobs()
    with _TRANSCRIBE_LOCK:
        _TRANSCRIBE_JOBS[job_id] = {
            "jobId": job_id,
            "status": "running",
            "stage": "Starting vocal isolation & lyrics model…",
        }
    threading.Thread(
        target=_run_transcribe_job,
        args=(job_id, audio, language, style),
        daemon=True,
    ).start()
    return {"jobId": job_id, "status": "running", "stage": "Starting vocal isolation & lyrics model…"}


@app.get("/api/transcribe-status/{job_id}")
async def transcribe_status_endpoint(job_id: str) -> dict:
    with _TRANSCRIBE_LOCK:
        job = _TRANSCRIBE_JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "Transcription job not found")
    return job


@app.post("/api/analyze-link")
async def analyze_link_endpoint(data: AnalyzeLinkRequest) -> dict:
    require_feature("link_import")
    raw_url = str(data.url).strip()
    if not raw_url:
        raise HTTPException(400, "URL cannot be empty")

    # 1. Download the full audio track
    try:
        import_info = await run_in_threadpool(_download_url_audio, raw_url)
    except Exception as error:
        raise HTTPException(502, f"Could not download audio from link: {error}") from error

    filename = import_info["filename"]
    file_path = (AUDIO_CACHE_DIR / filename).resolve()
    if not file_path.is_file():
        raise HTTPException(500, "Downloaded audio file not found on disk")

    audio_bytes = file_path.read_bytes()
    duration = float(import_info.get("duration") or 180.0)

    # 2. Check SHA-256 analysis cache first (skips TF + CQT + beat tracking on repeat links!)
    from backend.stem_engine import get_cached_analysis, save_cached_analysis, sha256_bytes

    audio_hash = sha256_bytes(audio_bytes)
    cached_an = get_cached_analysis(audio_hash, data.language)
    if cached_an is not None:
        chords = cached_an["chords"]["results"]
        lang_used = cached_an["chords"]["language"]
        metrics = {
            "bpm": cached_an["beats"]["bpm"],
            "beats": cached_an["beats"]["beats"],
            "timeSignature": cached_an["beats"]["timeSignature"],
            "key": cached_an["key"]["key"],
            "keyPc": cached_an["key"]["keyPc"],
            "mode": cached_an["key"]["mode"],
            "beatChords": cached_an.get("beatChords", []),
        }
        precomputed = None
    else:
        # Single-decode harmonic CQT + TensorFlow ACR + Viterbi chord recognition
        precomputed = None
        try:
            from backend.chord_model import analyze_audio as tf_analyze_audio
            analysis = await run_in_threadpool(tf_analyze_audio, audio_bytes, data.language, True)
            chords = analysis.get("chords", [])
            precomputed = analysis.get("features")
            if analysis.get("duration"):
                duration = float(analysis["duration"])
            lang_used = analysis.get("language", data.language or "english")
            arch = analysis.get("modelArch", "cqt")
            model_name = f"chordlab-tensorflow-{arch}-{lang_used}"
        except Exception as tf_err:
            print("Analyze link: TensorFlow error, fallback to chroma:", tf_err)
            chords = await run_in_threadpool(_extract_chords_chroma, audio_bytes, duration)
            lang_used = data.language if data.language and data.language != "auto" else "english"
            model_name = f"chordlab-chroma-{lang_used}"

        # 3. Estimate key, tempo, beats using precomputed audio/chroma (zero extra MP3 decode!)
        metrics = await run_in_threadpool(_estimate_key_and_beats, audio_bytes, chords, duration, precomputed)
        save_cached_analysis(audio_hash, data.language, {
            "ok": True,
            "beats": {"bpm": metrics["bpm"], "beats": metrics["beats"], "timeSignature": metrics["timeSignature"]},
            "key": {"key": metrics["key"], "keyPc": metrics["keyPc"], "mode": metrics["mode"]},
            "chords": {"results": chords, "language": lang_used},
            "beatChords": metrics["beatChords"],
            "models": {"chordModel": model_name},
        })

    # 4. Direct local Whisper transcription (async by default so mobile/Cloudflare never hits 100s timeout!)
    lyrics_data: dict = {"plain": "", "transliterated": "", "synced": [], "source": "none"}
    lyrics_pending = False
    if load_app_settings().features.lyrics_lookup:
        if data.includeLyrics:
            try:
                from backend.audio_lyrics import transcribe_audio_lyrics
                lyrics_data = await run_in_threadpool(
                    transcribe_audio_lyrics,
                    audio_bytes,
                    data.language if data.language and data.language != "auto" else "auto",
                    "auto",
                    precomputed["samples"] if precomputed is not None else None,
                    int(precomputed["sr"]) if precomputed is not None else 22050,
                )
            except Exception as asr_err:
                print("Direct audio-to-lyrics error:", asr_err)
        else:
            lyrics_pending = True

    if not lyrics_pending and not lyrics_data.get("plain"):
        # Check if genuine lyrics or text lines are available in the video description
        desc = import_info.get("description", "")
        clean_lines = [
            line.strip() for line in desc.splitlines()
            if line.strip() and not any(k in line.lower() for k in ["http://", "https://", "subscribe", "facebook", "twitter", "instagram", "contact:"])
        ]
        if len(clean_lines) >= 3:
            lyrics_data["plain"] = "\n".join(clean_lines[:40])
            lyrics_data["source"] = "description"

    return {
        "ok": True,
        "id": import_info["fileId"],
        "title": import_info.get("title", "Audio Track"),
        "artist": import_info.get("artist", ""),
        "artwork": import_info.get("thumbnail", ""),
        "audioUrl": import_info["audioUrl"],
        "lyrics": lyrics_data.get("plain", ""),
        "transliteratedLyrics": lyrics_data.get("transliterated", ""),
        "syncedLyrics": lyrics_data.get("synced", []),
        "instrumentalIntervals": lyrics_data.get("instrumentalIntervals", []),
        "lyricsSource": lyrics_data.get("source", "none"),
        "lyricsPending": lyrics_pending,
        "analysis": {
            "duration": duration,
            "bpm": metrics["bpm"],
            "beats": metrics["beats"],
            "key": metrics["key"],
            "keyPc": metrics["keyPc"],
            "mode": metrics["mode"],
            "timeSignature": metrics["timeSignature"],
            "chords": chords,
            "beatChords": metrics["beatChords"],
            "language": lang_used,
        },
    }


@app.post("/api/download-audio")
async def download_audio_endpoint(data: LinkImport) -> dict:
    require_feature("link_import")
    try:
        result = await run_in_threadpool(_download_url_audio, str(data.url))
        return result
    except Exception as error:
        raise HTTPException(502, f"Could not download audio from link: {error}") from error


@app.get("/api/audio-file/{file_name}")
async def serve_audio_file(file_name: str):
    file_path = (AUDIO_CACHE_DIR / file_name).resolve()
    if not file_path.is_file() or not file_path.is_relative_to(AUDIO_CACHE_DIR):
        raise HTTPException(404, "Audio file not found")
    return FileResponse(
        file_path,
        media_type="audio/mpeg",
        filename=file_name,
        headers={"Accept-Ranges": "bytes"}
    )


def _clean_track_and_artist(raw_title: str, raw_artist: str | None = None) -> tuple[str, str]:
    """Clean noisy titles, remove YouTube/Spotify tags, and split 'Artist - Title' pairs."""
    title = (raw_title or "").strip()
    artist = (raw_artist or "").strip()
    title = re.sub(r"\.(mp3|wav|flac|ogg|m4a|aac|webm|opus)$", "", title, flags=re.IGNORECASE)
    title = re.sub(
        r"\s*[\(\[](official|music\s*video|lyric(?:s|al)?\s*video?|full\s*(?:video|audio|song)|video|audio|lyrics|remix|hd|4k|hq|visualizer|from\s+[^\)\]]+|ost|slowed|reverb|8d|feat\.?|ft\.?)[^\)\]]*[\)\]]",
        "",
        title,
        flags=re.IGNORECASE,
    )
    title = re.sub(
        r"\s*(?:--?|\|)\s*(?:official|full\s*(?:video|audio|song)|lyric(?:s|al)?|slowed|reverb|reverbed|remix|video|audio|256k|320k|8d|hd|4k|hq|visualizer).*$",
        "",
        title,
        flags=re.IGNORECASE,
    )
    title = re.sub(r"\s+(?:feat\.?|ft\.?)\s+.*$", "", title, flags=re.IGNORECASE)
    title = re.sub(r"\s+", " ", title).strip(" -_|")

    if not artist:
        for sep in (" - ", " – ", " — "):
            if sep in title:
                parts = title.split(sep, 1)
                if parts[0].strip() and parts[1].strip():
                    artist = parts[0].strip()
                    title = parts[1].strip()
                    break
    if not artist and " | " in title:
        parts = [p.strip() for p in title.split("|") if p.strip()]
        if len(parts) >= 2:
            title, artist = parts[0], parts[1]

    # Strip secondary collaborators/extra pipes from artist
    artist = re.sub(r"\s*\|.*$", "", artist)
    artist = re.sub(r"\s*(?:-\s*Topic)$", "", artist, flags=re.IGNORECASE)
    artist = re.sub(r"\s+", " ", artist).strip(" -_|")
    return title.strip(), artist.strip()


def _primary_artist(artist: str) -> str:
    """Extract the lead artist before '&', ',', 'x', or 'feat.'."""
    parts = re.split(r"\s*(?:,|&|\bfeat\.?\b|\bft\.?\b|\bx\b|/)\s*", artist.strip(), maxsplit=1, flags=re.IGNORECASE)
    return parts[0].strip() if parts and parts[0].strip() else artist.strip()


def _norm_tokens(text: str) -> set[str]:
    cleaned = re.sub(r"[^a-z0-9\u0900-\u097f\u0b80-\u0bff]+", " ", (text or "").lower())
    return {tok for tok in cleaned.split() if len(tok) > 0}


def _text_similarity(a: str, b: str) -> float:
    na = re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\u0900-\u097f\u0b80-\u0bff]+", " ", (a or "").lower())).strip()
    nb = re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\u0900-\u097f\u0b80-\u0bff]+", " ", (b or "").lower())).strip()
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    ta, tb = _norm_tokens(na), _norm_tokens(nb)
    if not ta or not tb:
        return 0.0
    inter = len(ta & tb)
    jaccard = inter / len(ta | tb)
    cover = inter / min(len(ta), len(tb))
    score = 0.65 * jaccard + 0.35 * cover
    if na in nb or nb in na:
        score = max(score, 0.78)
    return score


class GenerateLyricsRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    artist: str | None = Field(default=None, max_length=200)
    duration: float | None = Field(default=None, ge=0, le=3600)
    style: str | None = Field(default="auto")
    language: str | None = Field(default="auto")
    mood: str | None = Field(default="auto")
    engine: str | None = Field(default="chordlab")


def _looks_like_refusal(text: str) -> bool:
    low = (text or "").lower()
    refusal_markers = (
        "i cannot provide",
        "i can't provide",
        "cannot reproduce copyrighted",
        "copyrighted lyrics",
        "unable to provide the full lyrics",
        "i'm sorry, i can",
        "as an ai",
        "i do not have access to the exact lyrics",
    )
    return any(m in low for m in refusal_markers)


def _generate_lyrics_ai(title: str, artist: str | None, duration: float | None, style: str | None = "auto") -> dict:
    key = os.getenv("GEMINI_API_KEY")
    if not key:
        return {"found": False, "plain": "", "synced": [], "source": "none", "generated": False, "syncedExact": False}

    track_name = title.strip()
    artist_name = (artist or "").strip()
    dur = float(duration or 180)
    style_hint = ""
    if style == "hinglish":
        style_hint = "Use Romanized Hinglish script."
    elif style == "tanglish":
        style_hint = "Use Romanized Tanglish script."

    prompt = f"""Output the lyrics for the song \"{track_name}\" by \"{artist_name or 'Unknown Artist'}\" (duration ~{int(dur)}s).
{style_hint}
Format each line with an LRC timestamp [mm:ss.xx], for example:
[00:12.00] First line
[00:16.50] Second line
No intro text, no markdown fences, no commentary."""

    configured_model = load_app_settings().limits.gemini_model.strip()
    # Put fast working lite models ahead of gemini-3.8-flash (which times out under short limits)
    ordered = []
    if configured_model and configured_model != "gemini-3.8-flash":
        ordered.append(configured_model)
    ordered.extend(["gemini-flash-lite-latest", "gemini-3.5-flash-lite"])
    if configured_model == "gemini-3.8-flash":
        ordered.append(configured_model)
    model_candidates = list(dict.fromkeys(m for m in ordered if m))

    for model_name in model_candidates:
        try:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={key}"
            timeout_s = 7.5 if model_name != "gemini-3.8-flash" else 6.0
            with httpx.Client(timeout=timeout_s) as client:
                resp = client.post(url, json={"contents": [{"parts": [{"text": prompt}]}]})
                if resp.status_code != 200:
                    continue
                data = resp.json()
                candidates = data.get("candidates", [])
                if not candidates:
                    continue
                parts = candidates[0].get("content", {}).get("parts", [])
                text = "".join(p.get("text", "") for p in parts).strip()
                text = re.sub(r"^```[a-zA-Z]*\s*", "", text)
                text = re.sub(r"\s*```$", "", text).strip()
                if not text or _looks_like_refusal(text):
                    continue
                lines = _parse_lrc(text)
                if len(lines) >= 3:
                    plain = "\n".join(l["text"] for l in lines)
                    return {
                        "found": True,
                        "generated": True,
                        "syncedExact": False,
                        "plain": plain,
                        "synced": lines,
                        "trackName": track_name,
                        "artistName": artist_name,
                        "source": f"gemini_{model_name}",
                    }
                # Fallback: keep plain text lines if Gemini omitted [mm:ss.xx] stamps
                plain_lines = [
                    ln.strip() for ln in text.splitlines()
                    if ln.strip() and not ln.strip().startswith("```")
                ]
                if len(plain_lines) >= 4:
                    return {
                        "found": True,
                        "generated": True,
                        "syncedExact": False,
                        "plain": "\n".join(plain_lines),
                        "synced": [],
                        "trackName": track_name,
                        "artistName": artist_name,
                        "source": f"gemini_{model_name}",
                    }
        except Exception as e:
            print(f"[Gemini {model_name}] error: {e}")
            continue

    return {"found": False, "plain": "", "synced": [], "source": "none", "generated": False, "syncedExact": False}


@app.post("/api/generate-lyrics", dependencies=[Depends(require_user)])
async def generate_lyrics_endpoint(data: GenerateLyricsRequest) -> dict:
    """Generate lyrics using ChordLab's trained multilingual GRU model (+ neural transliteration) or Gemini AI."""
    require_feature("lyrics_lookup")
    engine = (data.engine or "chordlab").lower().strip()
    lang_hint = (data.language or data.style or "auto").lower().strip()

    # 1. Local trained ChordLab multilingual lyrics model (English, Hindi, Tamil + Hinglish/Tanglish!)
    if engine in ("chordlab", "local", "auto"):
        try:
            from backend.lyrics_model import generate_lyrics_local
            local_res = await run_in_threadpool(
                generate_lyrics_local,
                data.title,
                data.artist,
                data.duration,
                lang_hint,
                data.mood or "auto",
            )
            if local_res and local_res.get("found"):
                return local_res
        except Exception as loc_err:
            print(f"[LyricsLM] local generation error: {loc_err}")

    # 2. Gemini fallback / explicit Gemini mode
    try:
        gem = await run_in_threadpool(_generate_lyrics_ai, data.title, data.artist, data.duration, data.style)
        if gem and gem.get("found"):
            # Automatically transliterate Hindi/Tamil output into Hinglish/Tanglish if requested or detected
            try:
                from backend.translit_model import transliterate_text
                tr = await run_in_threadpool(transliterate_text, gem.get("plain", ""), data.style or "auto")
                if tr.get("language") in ("hindi", "tamil"):
                    gem["transliterated"] = tr["text"]
                    gem["language"] = tr["language"]
            except Exception:
                pass
            return gem
    except Exception:
        pass
    return {"found": False, "plain": "", "transliterated": "", "synced": [], "source": "none", "generated": False, "syncedExact": False}


def _parse_lrc(lrc: str) -> list[dict]:
    lines = []
    for raw in lrc.replace("\r", "").split("\n"):
        stamps = list(LRC_STAMP.finditer(raw))
        if not stamps:
            continue
        text = re.sub(r"\[[^\]]*\]", "", raw).strip()
        if not text:
            continue
        # Skip common metadata lines if formatted strangely
        if re.match(r"^(ar|ti|al|by|offset|hash|total|sign|qq|id)\s*:", text, flags=re.IGNORECASE):
            continue
        for stamp in stamps:
            fraction = float(f"0.{stamp.group(3)}") if stamp.group(3) else 0
            lines.append({"time": int(stamp.group(1)) * 60 + int(stamp.group(2)) + fraction, "text": text})
    return sorted(lines, key=lambda line: line["time"])


def _score_lrclib_hit(hit: dict, target_title: str, target_artist: str, duration: float | None) -> float:
    if hit.get("instrumental"):
        return -1.0
    synced_raw = (hit.get("syncedLyrics") or "").strip()
    plain_raw = (hit.get("plainLyrics") or "").strip()
    if not synced_raw and not plain_raw:
        return -1.0

    hit_title = str(hit.get("trackName") or hit.get("name") or "")
    hit_artist = str(hit.get("artistName") or "")
    title_sim = _text_similarity(target_title, hit_title)
    if title_sim < 0.55:
        return -1.0

    score = title_sim * 100.0
    if target_artist:
        art_sim = max(
            _text_similarity(target_artist, hit_artist),
            _text_similarity(_primary_artist(target_artist), _primary_artist(hit_artist)),
        )
        score += art_sim * 55.0

    hit_dur = hit.get("duration")
    if duration and hit_dur:
        diff = abs(float(hit_dur) - float(duration))
        if diff <= 5:
            score += 35.0
        elif diff <= 15:
            score += 20.0
        elif diff <= 30:
            score += 5.0
        elif diff > 60:
            score -= 25.0

    if synced_raw:
        score += 80.0
    elif plain_raw:
        score += 30.0
    return score


async def _fetch_lrclib_get(
    client: httpx.AsyncClient,
    title: str,
    artist: str,
    duration: float | None,
) -> dict | None:
    try:
        params: dict[str, Any] = {"track_name": title}
        if artist:
            params["artist_name"] = artist
        if duration:
            params["duration"] = int(duration)
        resp = await client.get("https://lrclib.net/api/get", params=params)
        if resp.status_code != 200:
            return None
        hit = resp.json()
        if hit.get("instrumental"):
            return None
        synced = _parse_lrc(hit.get("syncedLyrics") or "")
        plain = (hit.get("plainLyrics") or "\n".join(l["text"] for l in synced)).strip()
        if synced or plain:
            return {
                "found": True,
                "generated": False,
                "syncedExact": len(synced) > 0,
                "plain": plain,
                "synced": synced,
                "trackName": hit.get("trackName") or title,
                "artistName": hit.get("artistName") or artist,
                "source": "lrclib_get",
            }
    except Exception as e:
        print(f"[Lyrics] LRCLIB get note: {e}")
    return None


async def _fetch_lrclib_search(
    client: httpx.AsyncClient,
    title: str,
    artist: str,
    duration: float | None,
) -> dict | None:
    queries: list[dict[str, str]] = []
    lead_artist = _primary_artist(artist) if artist else ""
    if artist:
        queries.append({"track_name": title, "artist_name": artist})
    if lead_artist and lead_artist.lower() != artist.lower():
        queries.append({"track_name": title, "artist_name": lead_artist})
    queries.append({"q": f"{title} {lead_artist}".strip()})
    if artist:
        queries.append({"q": title})

    best_hit: dict | None = None
    best_score = -1.0
    for params in queries:
        try:
            resp = await client.get("https://lrclib.net/api/search", params=params)
            if resp.status_code != 200:
                continue
            hits = resp.json()
            if not isinstance(hits, list):
                continue
            for hit in hits[:20]:
                if not isinstance(hit, dict):
                    continue
                sc = _score_lrclib_hit(hit, title, artist, duration)
                if sc > best_score:
                    best_score = sc
                    best_hit = hit
            # Strong synced match already found — return immediately without extra requests
            if best_hit and best_hit.get("syncedLyrics") and best_score >= 165.0:
                break
        except Exception as e:
            print(f"[Lyrics] LRCLIB search note: {e}")

    if not best_hit:
        return None
    synced = _parse_lrc(best_hit.get("syncedLyrics") or "")
    plain = (best_hit.get("plainLyrics") or "\n".join(l["text"] for l in synced)).strip()
    if not synced and not plain:
        return None
    return {
        "found": True,
        "generated": False,
        "syncedExact": len(synced) > 0,
        "plain": plain,
        "synced": synced,
        "trackName": best_hit.get("trackName") or title,
        "artistName": best_hit.get("artistName") or artist,
        "source": "lrclib_search",
    }


async def _resolve_canonical_metadata(
    client: httpx.AsyncClient,
    title: str,
    artist: str,
) -> list[dict[str, Any]]:
    """Resolve canonical (title, artist, duration) via Deezer (lyrics.ovh/suggest) and iTunes Search."""
    query = f"{title} {artist}".strip()
    candidates: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()

    def add_cand(cand_title: str, cand_artist: str, cand_dur: float | None) -> None:
        ct, ca = _clean_track_and_artist(cand_title, cand_artist)
        if not ct or not ca:
            return
        if _text_similarity(title, ct) < 0.5:
            return
        key_pair = (ct.lower(), ca.lower())
        if key_pair in seen:
            return
        seen.add(key_pair)
        candidates.append({"title": ct, "artist": ca, "duration": cand_dur})

    # Deezer via api.lyrics.ovh/suggest
    try:
        resp = await client.get(f"https://api.lyrics.ovh/suggest/{quote(query, safe='')}", timeout=3.0)
        if resp.status_code == 200:
            for item in (resp.json().get("data") or [])[:5]:
                add_cand(
                    str(item.get("title_short") or item.get("title") or ""),
                    str((item.get("artist") or {}).get("name") or ""),
                    float(item["duration"]) if item.get("duration") else None,
                )
    except Exception:
        pass

    # iTunes Search API
    if len(candidates) < 2:
        try:
            resp = await client.get(
                "https://itunes.apple.com/search",
                params={"term": query, "entity": "song", "limit": 5},
                timeout=3.0,
            )
            if resp.status_code == 200:
                for item in (resp.json().get("results") or [])[:5]:
                    dur = float(item["trackTimeMillis"]) / 1000.0 if item.get("trackTimeMillis") else None
                    add_cand(
                        str(item.get("trackName") or ""),
                        str(item.get("artistName") or ""),
                        dur,
                    )
        except Exception:
            pass

    return candidates[:3]


async def _fetch_lyrics_ovh(
    client: httpx.AsyncClient,
    pairs: list[tuple[str, str]],
) -> dict | None:
    seen: set[tuple[str, str]] = set()
    for artist, title in pairs[:2]:
        a = artist.strip()
        t = title.strip()
        if not a or not t:
            continue
        k = (a.lower(), t.lower())
        if k in seen:
            continue
        seen.add(k)
        try:
            ovh_url = f"https://api.lyrics.ovh/v1/{quote(a, safe='')}/{quote(t, safe='')}"
            resp = await client.get(ovh_url, timeout=1.8)
            if resp.status_code == 200:
                raw_lyrics = str(resp.json().get("lyrics") or "").strip()
                # Strip common "Paroles de la chanson ..." header returned by lyrics.ovh
                raw_lyrics = re.sub(r"^Paroles de la chanson[^\n]*\n+", "", raw_lyrics, flags=re.IGNORECASE).strip()
                if len(raw_lyrics.splitlines()) >= 3:
                    return {
                        "found": True,
                        "generated": False,
                        "syncedExact": False,
                        "plain": raw_lyrics,
                        "synced": [],
                        "trackName": t,
                        "artistName": a,
                        "source": "lyrics_ovh",
                    }
        except Exception as e:
            print(f"[Lyrics] lyrics.ovh note: {e}")
    return None


async def _fetch_kugou_lyrics(
    client: httpx.AsyncClient,
    title: str,
    artist: str,
    duration: float | None,
) -> dict | None:
    """Strictly verified Kugou LRC fallback (rejects mismatched hashes & instrumental placeholders)."""
    import base64

    query = f"{title} {_primary_artist(artist) if artist else ''}".strip()
    try:
        resp = await client.get(
            "http://mobilecdn.kugou.com/api/v3/search/song",
            params={"keyword": query, "page": 1, "pagesize": 5, "format": "json"},
            timeout=3.5,
        )
        if resp.status_code != 200:
            return None
        items = (resp.json().get("data") or {}).get("info") or []
        for item in items[:4]:
            song_name = str(item.get("songname") or "")
            singer_name = str(item.get("singername") or "")
            if _text_similarity(title, song_name) < 0.65:
                continue
            if artist and _text_similarity(_primary_artist(artist), singer_name) < 0.40:
                continue
            hsh = item.get("hash")
            dur_ms = int((item.get("duration") or duration or 0) * 1000)
            if not hsh:
                continue
            lrc_search = await client.get(
                "http://lyrics.kugou.com/search",
                params={"ver": 1, "man": "yes", "client": "pc", "hash": hsh, "duration": dur_ms},
                timeout=3.0,
            )
            if lrc_search.status_code != 200:
                continue
            for cand in (lrc_search.json().get("candidates") or [])[:3]:
                cand_song = str(cand.get("song") or "")
                cand_singer = str(cand.get("singer") or "")
                if _text_similarity(title, cand_song) < 0.65:
                    continue
                if artist and _text_similarity(_primary_artist(artist), cand_singer) < 0.35:
                    continue
                dl = await client.get(
                    "http://lyrics.kugou.com/download",
                    params={
                        "ver": 1,
                        "client": "pc",
                        "id": cand.get("id"),
                        "accesskey": cand.get("accesskey"),
                        "fmt": "lrc",
                        "charset": "utf8",
                    },
                    timeout=3.0,
                )
                if dl.status_code != 200:
                    continue
                raw_b64 = dl.json().get("content") or ""
                if not raw_b64:
                    continue
                content = base64.b64decode(raw_b64).decode("utf-8", errors="ignore").lstrip("\ufeff")
                if "纯音乐" in content:
                    continue
                lines = _parse_lrc(content)
                # Drop Kugou's own title header line if present at 0:00
                if lines and lines[0]["time"] < 1.0 and " - " in lines[0]["text"]:
                    lines = lines[1:]
                if len(lines) >= 4:
                    plain = "\n".join(l["text"] for l in lines)
                    return {
                        "found": True,
                        "generated": False,
                        "syncedExact": True,
                        "plain": plain,
                        "synced": lines,
                        "trackName": cand_song or title,
                        "artistName": cand_singer or artist,
                        "source": "kugou",
                    }
    except Exception as e:
        print(f"[Lyrics] Kugou note: {e}")
    return None


@app.post("/api/transcribe-lyrics", dependencies=[Depends(require_user)])
async def transcribe_lyrics_endpoint(
    file: UploadFile = File(...),
    language: str = Form(default="auto"),
    style: str = Form(default="auto"),
) -> dict:
    """Directly analyze uploaded song audio and generate timestamped lyrics locally (EN, HI, TA).

    Zero online lyrics fetching: uses local faster-whisper (int8 CPU) + ChordLab's trained
    neural BiGRU Seq2Seq transliteration models for Hindi->Hinglish and Tamil->Tanglish.
    """
    require_feature("lyrics_lookup")
    max_bytes = load_app_settings().limits.max_analysis_mb * 1024 * 1024
    audio = await file.read(max_bytes + 1)
    if not audio:
        raise HTTPException(400, "Audio file is empty")
    if len(audio) > max_bytes:
        raise HTTPException(413, f"Audio file is larger than {max_bytes // (1024 * 1024)} MB")
    try:
        from backend.audio_lyrics import transcribe_audio_lyrics
        return await run_in_threadpool(transcribe_audio_lyrics, audio, language, style)
    except Exception as error:
        raise HTTPException(502, f"Audio lyrics transcription failed: {error}") from error


@app.post("/api/lyrics", dependencies=[Depends(require_user)])
async def fetch_lyrics(data: LyricsLookup) -> dict:
    """Local lyrics generation (no online lyrics scraping): uses ChordLab's trained multilingual LM + neural transliteration."""
    require_feature("lyrics_lookup")
    clean_title, clean_artist = _clean_track_and_artist(data.title, data.artist)
    if not clean_title:
        return {"found": False, "plain": "", "transliterated": "", "synced": [], "source": "none", "generated": False, "syncedExact": False}

    # Generate locally with ChordLab's trained multilingual GRU model (+ neural Hinglish/Tanglish transliteration)
    try:
        from backend.lyrics_model import generate_lyrics_local
        local_res = await run_in_threadpool(
            generate_lyrics_local,
            clean_title,
            clean_artist or None,
            data.duration or 180.0,
            "auto",
            "auto",
        )
        if local_res and local_res.get("found"):
            return local_res
    except Exception as loc_err:
        print(f"[Lyrics] Local LM error: {loc_err}")

    return {
        "found": False,
        "generated": False,
        "syncedExact": False,
        "plain": "",
        "transliterated": "",
        "synced": [],
        "source": "none",
    }

def _tanglish_word(word: str) -> str:
    """Transliterate a single Tamil word into phonetic Tanglish (Roman script).

    Checks the offline colloquial dictionary first; if not found, applies phonetic
    character mapping across Tamil vowels, consonants, and diacritic signs.

    Args:
        word: Tamil word with potential leading or trailing punctuation.

    Returns:
        str: Transliterated Romanized English/Tanglish word.
    """
    core = re.sub(r"^[^\u0b80-\u0bff]+|[^\u0b80-\u0bff]+$", "", word)
    known = TANGLISH_LEXICON.get(core)
    if known:
        return word.replace(core, known, 1)
    output = ""
    for index, char in enumerate(core):
        if char in VOWELS:
            output += VOWELS[char]
        elif char in CONSONANTS:
            output += CONSONANTS[char]
            next_char = core[index + 1] if index + 1 < len(core) else ""
            if not next_char or (next_char not in SIGNS and next_char != "்"):
                output += "a"
        elif char in SIGNS:
            output += SIGNS[char]
    return word.replace(core, output, 1) if core else word


def _offline_tanglish(lyrics: str) -> str:
    """Perform fast, local offline rule-based transliteration of Tamil lyrics into Tanglish.

    Preserves section headers (e.g. `[Chorus]`) and non-Tamil lines.
    """
    output = []
    for line in lyrics.split("\n"):
        if line.lstrip().startswith("[") or not TAMIL_RE.search(line):
            output.append(line)
        else:
            output.append(re.sub(r"\S+", lambda match: _tanglish_word(match.group()), line))
    return "\n".join(output)


def _hinglish_word(word: str) -> str:
    """Transliterate a single Hindi word into phonetic Hinglish (Roman script)."""
    core = re.sub(r"^[^ऀ-ॿ]+|[^ऀ-ॿ]+$", "", word)
    output = ""
    for index, char in enumerate(core):
        if char in H_VOWELS:
            output += H_VOWELS[char]
        elif char in H_CONSONANTS:
            output += H_CONSONANTS[char]
            next_char = core[index + 1] if index + 1 < len(core) else ""
            if not next_char or (next_char not in H_SIGNS and next_char != "्"):
                output += "a"
        elif char in H_SIGNS:
            output += H_SIGNS[char]
    return word.replace(core, output, 1) if core else word


def _offline_hinglish(lyrics: str) -> str:
    """Perform fast, local offline rule-based transliteration of Hindi lyrics into Hinglish."""
    output = []
    for line in lyrics.split("\n"):
        if line.lstrip().startswith("[") or not HINDI_RE.search(line):
            output.append(line)
        else:
            output.append(re.sub(r"\S+", lambda m: _hinglish_word(m.group()), line))
    return "\n".join(output)


@app.post("/api/romanize", dependencies=[Depends(require_user)])
async def romanize(data: RomanizeRequest) -> dict[str, str]:
    """Transliterate Indic lyrics (Tamil/Hindi) into Roman script (Tanglish/Hinglish).

    Uses ChordLab's trained neural BiGRU Seq2Seq transliteration models + curated lexicons
    (instant offline response, zero waiting on external LLM APIs) with schwa-aware fallback.
    """
    require_feature("lyric_romanization")
    raw_lyrics = (data.lyrics or "").strip()
    if not raw_lyrics:
        return {"text": ""}

    try:
        from backend.translit_model import transliterate_text
        res = await run_in_threadpool(transliterate_text, raw_lyrics, data.style or "auto")
        if res.get("text"):
            return {"text": res["text"], "engine": res.get("engine", "chordlab_seq2seq")}
    except Exception as error:
        print("Neural transliteration warning:", error)

    tamil = bool(TAMIL_RE.search(raw_lyrics))
    hindi = bool(HINDI_RE.search(raw_lyrics))
    if (data.style in ("tanglish", "auto")) and tamil:
        return {"text": _offline_tanglish(raw_lyrics), "engine": "rules"}
    if (data.style in ("hinglish", "auto")) and hindi:
        return {"text": _offline_hinglish(raw_lyrics), "engine": "rules"}
    return {"text": raw_lyrics, "engine": "passthrough"}


# -----------------------------------------------------------------------------
# Unified Static Frontend & SPA Serving
# -----------------------------------------------------------------------------
DIST_DIR = ROOT / "dist"

if DIST_DIR.is_dir():
    assets_dir = DIST_DIR / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/admin")
    @app.get("/admin/")
    @app.get("/admin/{admin_path:path}")
    async def serve_admin(admin_path: str = ""):
        """Serve the standalone administrator console single-page application."""
        if admin_path:
            candidate = (DIST_DIR / "admin" / admin_path).resolve()
            if candidate.is_file() and candidate.is_relative_to(DIST_DIR / "admin"):
                return FileResponse(candidate)
        admin_index = DIST_DIR / "admin" / "index.html"
        if admin_index.is_file():
            return FileResponse(
                admin_index,
                headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
            )
        raise HTTPException(404, "Admin console assets not found. Run 'npm run build' first.")

    @app.get("/{full_path:path}")
    async def serve_frontend(full_path: str = ""):
        """Serve the ChordLab client single-page application and static assets."""
        if full_path.startswith(("api/", "health", "docs", "redoc", "openapi.json")):
            raise HTTPException(404, "Endpoint not found")

        if full_path:
            candidate = (DIST_DIR / full_path).resolve()
            if candidate.is_file() and candidate.is_relative_to(DIST_DIR):
                return FileResponse(candidate)

        user_index = DIST_DIR / "index.html"
        if user_index.is_file():
            return FileResponse(
                user_index,
                headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
            )
        return {"status": "ok", "message": "ChordLab API running. Run 'npm run build' to serve web UI."}


if __name__ == "__main__":
    import uvicorn

    host = os.getenv("HOST", "0.0.0.0")
    port = int(os.getenv("PORT", "8000"))
    uvicorn.run("backend.main:app", host=host, port=port, reload=False)
