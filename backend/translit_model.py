from __future__ import annotations

import json
import os
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
TAMIL_RE = re.compile(r"[\u0b80-\u0bff]")
HINDI_RE = re.compile(r"[\u0900-\u097f]")

PAD_TOK = "<PAD>"
BOS_TOK = "<BOS>"
EOS_TOK = "<EOS>"
UNK_TOK = "<UNK>"

H_VOWELS = {
    "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo", "ऋ": "ri",
    "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "अं": "an", "अः": "ah", "ऑ": "o", "ऍ": "e",
}
H_CONSONANTS = {
    "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "ng",
    "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "ny",
    "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
    "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
    "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
    "य": "y", "र": "r", "ल": "l", "व": "v",
    "श": "sh", "ष": "sh", "स": "s", "ह": "h",
    "क़": "q", "ख़": "kh", "ग़": "gh", "ज़": "z", "ड़": "d", "ढ़": "dh", "फ़": "f",
}
H_NUKTA_MAP = {"क": "q", "ख": "kh", "ग": "gh", "ज": "z", "ड": "d", "ढ": "dh", "फ": "f"}
H_SIGNS = {
    "ा": "aa", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo", "ृ": "ri",
    "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ं": "n", "ँ": "n", "ः": "h", "ॉ": "o", "ॅ": "e",
}

T_VOWELS = {
    "அ": "a", "ஆ": "aa", "இ": "i", "ஈ": "ee", "உ": "u", "ஊ": "oo",
    "எ": "e", "ஏ": "ae", "ஐ": "ai", "ஒ": "o", "ஓ": "oa", "ஔ": "au",
}
T_SIGNS = {
    "ா": "aa", "ி": "i", "ீ": "ee", "ு": "u", "ூ": "oo", "ெ": "e",
    "ே": "ae", "ை": "ai", "ொ": "o", "ோ": "oa", "ௌ": "au", "்": "",
}
T_CONSONANTS = {
    "க": "k", "ங": "ng", "ச": "ch", "ஞ": "nj", "ட": "t", "ண": "n",
    "த": "th", "ந": "n", "ப": "p", "ம": "m", "ய": "y", "ர": "r",
    "ல": "l", "வ": "v", "ழ": "zh", "ள": "l", "ற": "r", "ன": "n",
    "ஜ": "j", "ஶ": "sh", "ஷ": "sh", "ஸ": "s", "ஹ": "h",
}

HINDI_COMMON_LEXICON: dict[str, str] = {
    "हम": "hum", "तुम": "tum", "मैं": "main", "मेरा": "mera", "मेरी": "meri", "मेरे": "mere",
    "तेरा": "tera", "तेरी": "teri", "तेरे": "tere", "अपना": "apna", "अपनी": "apni", "अपने": "apne",
    "दिल": "dil", "प्यार": "pyaar", "इश्क़": "ishq", "इश्क": "ishq", "मोहब्बत": "mohabbat",
    "ज़िन्दगी": "zindagi", "जिंदगी": "zindagi", "ज़िंदगी": "zindagi", "ज़माना": "zamana", "जमाना": "zamana",
    "ख़ुशी": "khushi", "खुशी": "khushi", "ग़म": "gham", "गम": "gam", "दर्द": "dard", "आँसू": "aansu",
    "चाँद": "chaand", "चांद": "chaand", "सूरज": "sooraj", "तारे": "taare", "आसमान": "aasmaan",
    "रात": "raat", "दिन": "din", "सुबह": "subah", "शाम": "shaam", "वक्त": "waqt", "वक़्त": "waqt",
    "पल": "pal", "लम्हा": "lamha", "लम्हे": "lamhe", "याद": "yaad", "यादें": "yaadein",
    "सपना": "sapna", "सपने": "sapne", "ख़्वाब": "khwaab", "ख्वाब": "khwaab", "नींद": "neend",
    "नहीं": "nahi", "नही": "nahi", "है": "hai", "हैं": "hain", "था": "tha", "थी": "thi", "थे": "the",
    "हूँ": "hoon", "हूं": "hoon", "हो": "ho", "होगा": "hoga", "होगी": "hogi", "कर": "kar",
    "करो": "karo", "करना": "karna", "करते": "karte", "किया": "kiya", "गया": "gaya", "गई": "gayi",
    "अब": "ab", "कब": "kab", "सब": "sab", "जब": "jab", "तब": "tab", "भी": "bhi", "ही": "hi",
    "की": "ki", "का": "ka", "के": "ke", "को": "ko", "से": "se", "में": "mein", "पर": "par",
    "और": "aur", "या": "ya", "तो": "toh", "जो": "jo", "वो": "woh", "ये": "yeh", "यह": "yeh",
    "इस": "is", "उस": "us", "एक": "ek", "दो": "do", "फिर": "phir", "बस": "bas", "यहाँ": "yahaan",
    "वहाँ": "wahaan", "जहाँ": "jahaan", "कहाँ": "kahaan", "यूं": "yoon", "यूँ": "yoon", "क्यों": "kyun",
    "क्या": "kya", "कैसे": "kaise", "जैसे": "jaise", "वैसे": "waise", "तेरे": "tere", "बिना": "bina",
    "बिन": "bin", "साथ": "saath", "पास": "paas", "दूर": "door", "खो": "kho", "मिल": "mil",
    "मिला": "mila", "मिले": "mile", "रहा": "raha", "रही": "rahi", "रहे": "rahe", "रहना": "rehna",
    "सकता": "sakta", "सकती": "sakti", "सकते": "sakte", "आना": "aana", "जाना": "jana", "गाना": "gaana",
    "धड़कन": "dhadkan", "साँस": "saans", "सांस": "saans", "धूप": "dhoop", "छांव": "chhaon",
    "बारिश": "baarish", "हवा": "hawa", "बहार": "bahaar", "फूल": "phool", "खुशबू": "khushboo",
    "रास्ता": "raasta", "रास्ते": "raaste", "मंज़िल": "manzil", "मंजिल": "manzil", "सफर": "safar",
    "सफ़र": "safar", "कदम": "kadam", "हाथ": "haath", "आँखें": "aankhein", "आंखें": "aankhein",
    "चेहरा": "chehra", "मुस्कान": "muskaan", "हँसी": "hansi", "हंसी": "hansi", "गीत": "geet",
    "संगीत": "sangeet", "सुर": "sur", "ताल": "taal", "धुन": "dhun", "आवाज़": "aawaaz",
    "आवाज": "aawaaz", "बात": "baat", "बातें": "baatein", "नाम": "naam", "काम": "kaam",
    "जान": "jaan", "जहाँ": "jahaan", "दुनिया": "duniya", "आस": "aas", "विश्वास": "vishwaas",
    "उम्मीद": "umeed", "रोशनी": "roshni", "अंधेरा": "andhera", "सवेरा": "savera", "कहानी": "kahaani",
    "तन्हाई": "tanhai", "जुदा": "juda", "वफ़ा": "wafa", "बेवफ़ा": "bewafa", "दुआ": "dua",
    "रब": "rab", "ख़ुदा": "khuda", "खुदा": "khuda", "मन": "mann", "तन": "tann", "रंग": "rang",
    "उड़": "ud", "चल": "chal", "रुक": "ruk", "थाम": "thaam", "बुन": "bun", "सुन": "sun",
    "बोल": "bol", "खोल": "khol", "छोड़": "chhod", "तोड़": "tod", "जोड़": "jod", "रो": "ro",
    "हँस": "hans", "हंस": "hans", "गा": "gaa", "जी": "jee", "देख": "dekh", "लिख": "likh",
    "पढ़": "padh", "सोच": "soch", "भूल": "bhool", "झूल": "jhool", "छू": "chhoo", "लू": "loo",
    "तू": "tu", "तुझ": "tujh", "तुझे": "tujhe", "मुझे": "mujhe", "मुझ": "mujh", "हमें": "humein",
    "तुम्हें": "tumhein", "उनके": "unke", "इनके": "inke", "खुद": "khud", "ख़ुद": "khud",
    "सदा": "sada", "कभी": "kabhi", "सभी": "sabhi", "अकेला": "akela", "अकेली": "akeli",
    "सच्चा": "sachcha", "सच्ची": "sachchi", "अच्छा": "achcha", "अच्छी": "achchi", "प्यारा": "pyaara",
    "प्यारी": "pyaari", "मीठा": "meetha", "मीठी": "meethi", "नया": "naya", "नयी": "nayi",
    "नई": "nayi", "पुराना": "puraana", "सवेरे": "savere", "अंधेरे": "andhere", "बसेरा": "basera",
    "चमकता": "chamakta", "चमकते": "chamakte", "बहता": "behta", "बहती": "behti", "लहर": "lehar",
    "सागर": "saagar", "नदी": "nadi", "बादल": "baadal", "बूंदें": "boondein", "सूर": "sur",
    "झिलमिल": "jhilmil", "खामोश": "khaamosh", "ख़ामोश": "khaamosh", "शोर": "shor", "मौन": "maun",
    "सुकून": "sukoon", "जूनून": "junoon", "जुनून": "junoon", "पागल": "paagal", "दीवाना": "deewana",
    "दीवानी": "deewani", "यारा": "yaara", "यार": "yaar", "दोस्त": "dost", "दोस्ती": "dosti",
    "नाचे": "naache", "नाच": "naach", "झूमे": "jhoome", "झूम": "jhoom", "उजाला": "ujaala",
    "परछाई": "parchhaai", "साया": "saaya", "काया": "kaaya", "मोती": "moti", "सितारा": "sitaara",
    "सितारे": "sitaare", "गगन": "gagan", "पवन": "pawan", "धरती": "dharti", "वतन": "watan",
    "प्रीत": "preet", "रीत": "reet", "जीत": "jeet", "हार": "haar", "इंतज़ार": "intezaar",
    "इंतजार": "intezaar", "करूँ": "karoon", "रहूँ": "rahoon", "जीऊँ": "jiyoon", "मरूँ": "maroon",
}


def rule_hindi_to_hinglish(word: str) -> str:
    """Schwa-deletion-aware Hindi (Devanagari) -> Hinglish transliteration fallback."""
    core = re.sub(r"^[^\u0900-\u097f]+|[^\u0900-\u097f]+$", "", word)
    if not core:
        return word
    known = HINDI_COMMON_LEXICON.get(core)
    if known:
        return word.replace(core, known, 1)

    # Collapse nukta sequences (e.g. ज + ़ -> z)
    tokens: list[tuple[str, str]] = []
    i = 0
    while i < len(core):
        ch = core[i]
        nxt = core[i + 1] if i + 1 < len(core) else ""
        if nxt == "़" and ch in H_NUKTA_MAP:
            tokens.append(("C", H_NUKTA_MAP[ch]))
            i += 2
            continue
        if ch in H_VOWELS:
            tokens.append(("V", H_VOWELS[ch]))
        elif ch in H_CONSONANTS:
            tokens.append(("C", H_CONSONANTS[ch]))
        elif ch in H_SIGNS:
            tokens.append(("S", H_SIGNS[ch]))
        elif ch == "्":
            tokens.append(("H", ""))
        i += 1

    out: list[str] = []
    n = len(tokens)
    for idx, (kind, val) in enumerate(tokens):
        if kind != "C":
            if val:
                out.append(val)
            continue
        out.append(val)
        nxt_kind = tokens[idx + 1][0] if idx + 1 < n else ""
        if nxt_kind in ("S", "H"):
            continue
        # Hindi schwa deletion rule:
        # 1. Word-final single consonant drops inherent 'a' (e.g. दिल -> dil, प्यार -> pyaar, कर -> kar)
        if idx == n - 1 and n >= 2:
            continue
        # 2. Medial consonant followed by CV where preceding unit had a vowel sign often drops schwa
        #    (e.g. सपना -> sapna, धड़कन -> dhadkan)
        if (
            idx >= 1
            and idx + 1 < n - 1
            and nxt_kind == "C"
            and tokens[idx - 1][0] in ("V", "S", "C")
            and tokens[idx + 2][0] == "S"
            and n >= 4
        ):
            continue
        out.append("a")

    return word.replace(core, "".join(out), 1)


def rule_tamil_to_tanglish(word: str) -> str:
    """Rule + lexicon fallback for Tamil -> Tanglish."""
    core = re.sub(r"^[^\u0b80-\u0bff]+|[^\u0b80-\u0bff]+$", "", word)
    if not core:
        return word
    known = _load_tamil_lexicon().get(core)
    if known:
        return word.replace(core, known, 1)
    out = ""
    for idx, ch in enumerate(core):
        if ch in T_VOWELS:
            out += T_VOWELS[ch]
        elif ch in T_CONSONANTS:
            out += T_CONSONANTS[ch]
            nxt = core[idx + 1] if idx + 1 < len(core) else ""
            if not nxt or (nxt not in T_SIGNS and nxt != "்"):
                out += "a"
        elif ch in T_SIGNS:
            out += T_SIGNS[ch]
    return word.replace(core, out, 1)


@lru_cache(maxsize=1)
def _load_tamil_lexicon() -> dict[str, str]:
    p = ROOT / "src/lib/tanglish-lexicon.json"
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return {}


@lru_cache(maxsize=1)
def _load_hindi_lexicon() -> dict[str, str]:
    merged = dict(HINDI_COMMON_LEXICON)
    p = ROOT / "backend/data/translit_corpus/hindi_hinglish.json"
    if p.is_file():
        try:
            merged.update(json.loads(p.read_text(encoding="utf-8")))
        except Exception:
            pass
    return merged


@lru_cache(maxsize=4)
def _load_seq2seq_bundle(lang: str) -> dict[str, Any] | None:
    """Load trained TensorFlow character-level Seq2Seq transliteration model + vocabs."""
    import tensorflow as tf

    base = ROOT / "backend/data"
    enc_path = base / f"translit_{lang}_enc.keras"
    dec_path = base / f"translit_{lang}_dec.keras"
    meta_path = base / f"translit_{lang}.meta.json"
    if not (enc_path.is_file() and dec_path.is_file() and meta_path.is_file()):
        return None
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    enc = tf.keras.models.load_model(enc_path)
    dec = tf.keras.models.load_model(dec_path)
    return {
        "enc": enc,
        "dec": dec,
        "meta": meta,
        "src_stoi": meta["src_stoi"],
        "tgt_stoi": meta["tgt_stoi"],
        "tgt_itos": {int(k): v for k, v in meta["tgt_itos"].items()},
    }


def translit_status() -> dict[str, str]:
    hi_ok = (ROOT / "backend/data/translit_hindi_enc.keras").is_file()
    ta_ok = (ROOT / "backend/data/translit_tamil_enc.keras").is_file()
    ready = [n for n, ok in (("Hindi→Hinglish", hi_ok), ("Tamil→Tanglish", ta_ok)) if ok]
    return {
        "name": "Neural transliteration models",
        "status": "healthy" if len(ready) == 2 else ("degraded" if ready else "unavailable"),
        "detail": (
            f"BiGRU Seq2Seq ready: {', '.join(ready)}"
            if ready
            else "Train with python -m backend.train_translit_model"
        ),
    }


def _neural_decode_word(word: str, lang: str) -> str | None:
    """Run trained character-level Seq2Seq inference on a single word."""
    import numpy as np
    import tensorflow as tf

    bundle = _load_seq2seq_bundle(lang)
    if bundle is None:
        return None
    meta = bundle["meta"]
    max_src = int(meta["max_src_len"])
    max_tgt = int(meta["max_tgt_len"])
    src_stoi = bundle["src_stoi"]
    tgt_stoi = bundle["tgt_stoi"]
    tgt_itos = bundle["tgt_itos"]

    if len(word) > max_src:
        return None
    ids = [src_stoi.get(ch, src_stoi[UNK_TOK]) for ch in word]
    ids = ids + [src_stoi[PAD_TOK]] * (max_src - len(ids))
    enc_in = tf.constant([ids], dtype=tf.int32)
    enc_outs, h_state = bundle["enc"](enc_in, training=False)

    cur_tok = tf.constant([[tgt_stoi[BOS_TOK]]], dtype=tf.int32)
    state = h_state
    out_chars: list[str] = []
    eos_id = tgt_stoi[EOS_TOK]
    pad_id = tgt_stoi[PAD_TOK]
    for _ in range(max_tgt):
        probs, state = bundle["dec"]([cur_tok, state, enc_outs], training=False)
        next_id = int(np.argmax(probs.numpy()[0, 0]))
        if next_id in (eos_id, pad_id):
            break
        ch = tgt_itos.get(next_id, "")
        if ch and ch not in (PAD_TOK, BOS_TOK, EOS_TOK, UNK_TOK):
            out_chars.append(ch)
        cur_tok = tf.constant([[next_id]], dtype=tf.int32)

    result = "".join(out_chars).strip()
    return result if result else None


def transliterate_word(word: str, lang: str) -> str:
    """Transliterate a single word using lexicon exact match -> trained BiGRU Seq2Seq -> rule fallback."""
    if lang == "tamil":
        core = re.sub(r"^[^\u0b80-\u0bff]+|[^\u0b80-\u0bff]+$", "", word)
        if not core:
            return word
        lex = _load_tamil_lexicon().get(core)
        if lex:
            return word.replace(core, lex, 1)
        pred = _neural_decode_word(core, "tamil")
        if pred:
            return word.replace(core, pred, 1)
        return rule_tamil_to_tanglish(word)
    if lang == "hindi":
        core = re.sub(r"^[^\u0900-\u097f]+|[^\u0900-\u097f]+$", "", word)
        if not core:
            return word
        lex = _load_hindi_lexicon().get(core)
        if lex:
            return word.replace(core, lex, 1)
        pred = _neural_decode_word(core, "hindi")
        if pred:
            return word.replace(core, pred, 1)
        return rule_hindi_to_hinglish(word)
    return word


def transliterate_text(text: str, style: str = "auto") -> dict[str, str]:
    """Transliterate multi-line Indic lyrics into Roman script (Hinglish / Tanglish)."""
    if not text or not text.strip():
        return {"text": "", "engine": "none", "language": "english"}

    has_ta = bool(TAMIL_RE.search(text))
    has_hi = bool(HINDI_RE.search(text))

    target: str | None = None
    if style == "tanglish" and has_ta:
        target = "tamil"
    elif style == "hinglish" and has_hi:
        target = "hindi"
    elif style == "auto":
        if has_ta:
            target = "tamil"
        elif has_hi:
            target = "hindi"

    if not target:
        return {"text": text, "engine": "passthrough", "language": "english"}

    pattern = TAMIL_RE if target == "tamil" else HINDI_RE
    used_neural = _load_seq2seq_bundle(target) is not None
    lines_out: list[str] = []
    for line in text.split("\n"):
        if line.lstrip().startswith("[") or not pattern.search(line):
            lines_out.append(line)
        else:
            lines_out.append(re.sub(r"\S+", lambda m: transliterate_word(m.group(), target), line))
    return {
        "text": "\n".join(lines_out),
        "engine": "chordlab_seq2seq" if used_neural else "rules",
        "language": target,
    }
