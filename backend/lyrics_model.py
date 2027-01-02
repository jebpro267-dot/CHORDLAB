from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

from backend.translit_model import HINDI_RE, TAMIL_RE, transliterate_text

ROOT = Path(__file__).resolve().parent.parent
SUPPORTED_LANGS = ("english", "hindi", "tamil")
MOODS = ("love", "heartbreak", "hope", "night", "dance", "peace", "friendship")

MOOD_KEYWORDS: dict[str, tuple[str, ...]] = {
    "love": ("love", "heart", "pyaar", "ishq", "dil", "mohabbat", "kadhal", "kaadhal", "anbe", "uyire", "baby", "kiss", "forever", "yours", "munbe", "enakkul", "tum hi ho", "perfect"),
    "heartbreak": ("alone", "cry", "broken", "tear", "goodbye", "miss", "dard", "tanhai", "juda", "bewafa", "aansu", "pirivu", "sogam", "kanneer", "yaad", "fade", "lost"),
    "hope": ("rise", "shine", "dream", "light", "sky", "tomorrow", "umeed", "roshni", "sapna", "manzil", "nambikkai", "kanavu", "vidiyal", "fly", "believe", "new day"),
    "night": ("night", "moon", "star", "dark", "raat", "chaand", "taare", "iravu", "nilavu", "natchathiram", "midnight", "shadow", "sleep", "neon"),
    "dance": ("dance", "party", "groove", "beat", "body", "naach", "jhoom", "dhoom", "aattam", "kuthu", "vibe", "move", "floor", "rhythm"),
    "peace": ("rain", "calm", "river", "breeze", "quiet", "baarish", "hawa", "sukoon", "saagar", "mazhai", "kaatru", "amaidhi", "breeze", "soul"),
    "friendship": ("friend", "together", "road", "home", "dost", "yaar", "saath", "nanban", "thozhan", "brother", "ride", "stay"),
}


def detect_lyrics_language(title: str = "", artist: str = "", hint: str = "auto") -> str:
    h = (hint or "auto").lower().strip()
    if h in ("english", "en"):
        return "english"
    if h in ("hindi", "hi", "hinglish"):
        return "hindi"
    if h in ("tamil", "ta", "tanglish"):
        return "tamil"

    combined = f"{title} {artist}"
    if TAMIL_RE.search(combined):
        return "tamil"
    if HINDI_RE.search(combined):
        return "hindi"

    low = combined.lower()
    tamil_markers = ("anirudh", "ilaiyaraaja", "harris", "yuvan", "pradeep", "sid sriram", "munbe", "kanmani", "uyire", "kadhal", "enakkul", "thalaiva", "kollywood", "tamil")
    hindi_markers = ("arijit", "pritam", "shreya", "sonu", "atif", "kishore", "lata", "tum hi", "dil ", "pyaar", "ishq", "raat", "chaand", "zindagi", "bollywood", "hindi")
    if any(m in low for m in tamil_markers):
        return "tamil"
    if any(m in low for m in hindi_markers):
        return "hindi"
    return "english"


def detect_mood(title: str = "", artist: str = "", explicit_mood: str = "auto") -> str:
    m = (explicit_mood or "auto").lower().strip()
    if m in MOODS:
        return m
    low = f"{title} {artist}".lower()
    best_mood = "love"
    best_hits = 0
    for mood, keys in MOOD_KEYWORDS.items():
        hits = sum(1 for k in keys if k in low)
        if hits > best_hits:
            best_hits = hits
            best_mood = mood
    return best_mood


@lru_cache(maxsize=6)
def _load_lyrics_model(lang: str) -> dict[str, Any] | None:
    import tensorflow as tf

    base = ROOT / "backend/data"
    model_path = base / f"lyrics_model_{lang}.keras"
    meta_path = base / f"lyrics_model_{lang}.meta.json"
    if not (model_path.is_file() and meta_path.is_file()):
        return None
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    model = tf.keras.models.load_model(model_path)
    return {
        "model": model,
        "meta": meta,
        "stoi": meta["stoi"],
        "itos": {int(k): v for k, v in meta["itos"].items()},
    }


def lyrics_model_status() -> dict[str, str]:
    ready = [
        lang.capitalize()
        for lang in SUPPORTED_LANGS
        if (ROOT / f"backend/data/lyrics_model_{lang}.keras").is_file()
    ]
    return {
        "name": "Multilingual lyrics generator",
        "status": "healthy" if len(ready) == 3 else ("degraded" if ready else "unavailable"),
        "detail": (
            f"GRU LM ready: {', '.join(ready)} (+ neural Hinglish/Tanglish transliteration)"
            if ready
            else "Train with python -m backend.train_lyrics_model"
        ),
    }


def _sample_next(
    probs: Any,
    temperature: float = 0.85,
    top_k: int = 8,
    top_p: float = 0.90,
    banned_ids: set[int] | None = None,
    rng: Any = None,
) -> int:
    import numpy as np

    p = np.asarray(probs, dtype=np.float64).copy()
    if banned_ids:
        for bid in banned_ids:
            if 0 <= bid < len(p):
                p[bid] = 0.0
    if p.sum() <= 0:
        return int(np.argmax(probs))

    temp = max(0.25, float(temperature))
    logits = np.log(np.maximum(p, 1e-12)) / temp
    logits -= np.max(logits)
    exp_p = np.exp(logits)
    if top_k > 0 and top_k < len(exp_p):
        top_idx = np.argpartition(exp_p, -top_k)[-top_k:]
        mask = np.zeros_like(exp_p, dtype=bool)
        mask[top_idx] = True
        exp_p = np.where(mask, exp_p, 0.0)
    exp_p /= exp_p.sum() + 1e-12
    # Nucleus (top-p) pruning keeps phrasing coherent without collapsing variety
    if 0.0 < top_p < 1.0:
        order = np.argsort(exp_p)[::-1]
        cumsum = np.cumsum(exp_p[order])
        keep_n = max(1, int(np.searchsorted(cumsum, top_p) + 1))
        nucleus = np.zeros_like(exp_p)
        nucleus[order[:keep_n]] = exp_p[order[:keep_n]]
        exp_p = nucleus / (nucleus.sum() + 1e-12)
    if rng is not None:
        return int(rng.choice(len(exp_p), p=exp_p))
    return int(np.random.choice(len(exp_p), p=exp_p))


def _generate_lines_for_section(
    bundle: dict[str, Any],
    mood_tok: str,
    seed_tokens: list[str],
    num_lines: int,
    temperature: float,
    rng: Any,
    recent_lines: set[str],
) -> list[str]:
    import numpy as np

    model = bundle["model"]
    meta = bundle["meta"]
    seq_len = int(meta["seq_len"])
    stoi = bundle["stoi"]
    itos = bundle["itos"]
    pad_id = stoi.get("<PAD>", 0)
    unk_id = stoi.get("<UNK>", 1)
    eol_id = stoi.get("<EOL>", -1)
    eod_id = stoi.get("<EOD>", -1)
    banned = {pad_id, unk_id, eod_id}
    for tok, tid in stoi.items():
        if tok.startswith("<MOOD:") or tok.startswith("<SEC:"):
            banned.add(tid)

    context = [stoi.get(mood_tok, pad_id)] + [stoi.get(t, pad_id) for t in seed_tokens]
    context = [c for c in context if c != pad_id]
    lines: list[str] = []

    for _ in range(num_lines):
        generated_words: list[str] = []
        used_in_line: set[str] = set()
        for step in range(14):
            win = context[-seq_len:]
            if len(win) < seq_len:
                win = [pad_id] * (seq_len - len(win)) + win
            x = np.asarray([win], dtype=np.int32)
            probs = model(x, training=False).numpy()[0]
            # Encourage line ending cleanly after 5-9 words & suppress repetitive stuttering
            step_banned = set(banned)
            if step < 4 and eol_id >= 0:
                step_banned.add(eol_id)
            for uw in used_in_line:
                uid = stoi.get(uw)
                if uid is not None:
                    step_banned.add(uid)
            nid = _sample_next(probs, temperature=temperature, top_k=4, banned_ids=step_banned, rng=rng)
            if nid == eol_id:
                break
            word = itos.get(nid, "")
            if not word or word.startswith("<"):
                break
            generated_words.append(word)
            used_in_line.add(word)
            context.append(nid)
            if len(generated_words) >= 9:
                break

        line = " ".join(generated_words).strip()
        if line and line not in recent_lines:
            recent_lines.add(line)
            lines.append(line[0].upper() + line[1:] if line[0].isascii() else line)
        if eol_id >= 0:
            context.append(eol_id)
    return lines


def generate_lyrics_local(
    title: str,
    artist: str | None = None,
    duration: float | None = 180.0,
    language: str = "auto",
    mood: str = "auto",
    temperature: float = 0.80,
) -> dict[str, Any]:
    """Generate original structured lyrics in English, Hindi, or Tamil with neural transliteration."""
    import hashlib
    import numpy as np

    lang = detect_lyrics_language(title, artist or "", language)
    resolved_mood = detect_mood(title, artist or "", mood)
    bundle = _load_lyrics_model(lang)
    if bundle is None:
        return {
            "found": False,
            "generated": False,
            "syncedExact": False,
            "plain": "",
            "transliterated": "",
            "synced": [],
            "language": lang,
            "mood": resolved_mood,
            "source": "none",
        }

    # Seed deterministically from title+mood so regenerating same title is musical & coherent
    seed_hash = int(hashlib.md5(f"{title}|{artist or ''}|{lang}|{resolved_mood}".encode("utf-8")).hexdigest()[:8], 16)
    rng = np.random.default_rng(seed_hash)
    mood_tok = f"<MOOD:{resolved_mood}>"

    recent: set[str] = set()
    v1_lines = _generate_lines_for_section(bundle, mood_tok, ["<SEC:VERSE>"], 4, temperature, rng, recent)
    ch_lines = _generate_lines_for_section(bundle, mood_tok, ["<SEC:CHORUS>"], 4, max(0.65, temperature - 0.1), rng, recent)
    v2_lines = _generate_lines_for_section(bundle, mood_tok, ["<SEC:VERSE>"], 4, temperature, rng, recent)
    br_lines = _generate_lines_for_section(bundle, mood_tok, ["<SEC:BRIDGE>"], 2, temperature, rng, recent)

    # Assemble clean structured song lyrics (Chorus repeats memorably like a real song!)
    sections: list[tuple[str, list[str]]] = [
        ("[Verse 1]", v1_lines),
        ("[Chorus]", ch_lines),
        ("[Verse 2]", v2_lines),
        ("[Bridge]", br_lines),
        ("[Chorus]", ch_lines),
    ]

    plain_blocks: list[str] = []
    lyric_only_lines: list[str] = []
    for header, s_lines in sections:
        valid = [ln for ln in s_lines if ln.strip()]
        if not valid:
            continue
        plain_blocks.append(header + "\n" + "\n".join(valid))
        lyric_only_lines.extend(valid)

    plain = "\n\n".join(plain_blocks).strip()
    if not lyric_only_lines:
        return {
            "found": False,
            "generated": False,
            "syncedExact": False,
            "plain": "",
            "transliterated": "",
            "synced": [],
            "language": lang,
            "mood": resolved_mood,
            "source": "none",
        }

    # Build realistic evenly spaced timestamps across song duration
    dur = float(duration or 180.0)
    usable = max(18.0, dur - 12.0)
    step = usable / max(1, len(lyric_only_lines))
    synced = [
        {"time": round(6.0 + idx * step, 2), "text": line}
        for idx, line in enumerate(lyric_only_lines)
    ]

    # Transliterate Hindi -> Hinglish or Tamil -> Tanglish using our trained BiGRU Seq2Seq model!
    transliterated = ""
    if lang in ("hindi", "tamil"):
        tr = transliterate_text(plain, style="hinglish" if lang == "hindi" else "tanglish")
        transliterated = tr["text"]
        tr_lines = [ln for ln in transliterated.splitlines() if ln.strip() and not ln.lstrip().startswith("[")]
        if len(tr_lines) == len(synced) and language.lower().strip() in ("hinglish", "tanglish"):
            synced = [{"time": s["time"], "text": tr_lines[i]} for i, s in enumerate(synced)]

    return {
        "found": True,
        "generated": True,
        "syncedExact": False,
        "plain": plain,
        "transliterated": transliterated,
        "synced": synced,
        "trackName": title,
        "artistName": artist or "",
        "language": lang,
        "mood": resolved_mood,
        "source": f"chordlab_lm_{lang}",
    }
