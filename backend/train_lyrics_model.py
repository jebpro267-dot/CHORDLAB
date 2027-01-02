from __future__ import annotations

import argparse
import json
import math
import random
from pathlib import Path
from typing import Any

from backend.lyrics_model import ROOT, SUPPORTED_LANGS

# Original, non-copyrighted, richly rhymed multilingual lyrics corpora spanning 7 moods
# (love, heartbreak, hope, night, dance, peace, friendship) for English, Hindi, and Tamil.
CORPORA: dict[str, list[tuple[str, str, list[str]]]] = {
    "english": [
        ("love", "VERSE", [
            "warm light falls across the quiet floor",
            "every heartbeat calls you back once more",
            "soft winds whisper through the open door",
            "i found peace i never knew before",
        ]),
        ("love", "CHORUS", [
            "hold my hand until the morning glows",
            "you are every melody my spirit knows",
            "through the changing tides our promise grows",
            "keep me close wherever summer goes",
        ]),
        ("love", "BRIDGE", [
            "no golden sky could ever shine this bright",
            "your gentle voice turns every storm to light",
        ]),
        ("love", "VERSE", [
            "paper lanterns drifting past the stream",
            "your quiet laughter softens every dream",
            "silver shadows dancing on the wall",
            "catch my breath before the seasons fall",
        ]),
        ("love", "CHORUS", [
            "stay with me beneath the amber sky",
            "we can let the busy hours pass by",
            "every chord rings steady true and high",
            "nothing fades when love is standing nigh",
        ]),
        ("heartbreak", "VERSE", [
            "empty coffee cups beside the sill",
            "the evening street has fallen cold and still",
            "old postcards sitting quietly in gray",
            "memories drift like autumn leaves away",
        ]),
        ("heartbreak", "CHORUS", [
            "i still hear your echo in the rain",
            "playing softly through the window pane",
            "every mile remembers what we gave",
            "learning how to let the silence save",
        ]),
        ("heartbreak", "BRIDGE", [
            "time may heal the ache inside my chest",
            "folding yesterday away to rest",
        ]),
        ("heartbreak", "VERSE", [
            "faded ribbons tied around a note",
            "half a song i never really wrote",
            "streetlights flicker slowly down the lane",
            "calling out a promise left in vain",
        ]),
        ("hope", "VERSE", [
            "early sparrows wake the sleeping town",
            "morning paints the hills in gold and brown",
            "tired footsteps find a steadier pace",
            "fresh horizons meet the open space",
        ]),
        ("hope", "CHORUS", [
            "rise again and chase the breaking dawn",
            "every heavy shadow now is gone",
            "lift your eyes and let the music soar",
            "brighter roads are waiting just before",
        ]),
        ("hope", "BRIDGE", [
            "even smallest sparks can light the night",
            "carry courage forward into sight",
        ]),
        ("night", "VERSE", [
            "midnight traffic hums along the bridge",
            "crescent moonlight rests upon the ridge",
            "window reflections shimmer blue and deep",
            "while the quiet neighborhoods asleep",
        ]),
        ("night", "CHORUS", [
            "drive away beneath the silver stars",
            "counting wishes passing distant cars",
            "radio plays a gentle velvet tune",
            "floating slow beneath the quiet moon",
        ]),
        ("night", "BRIDGE", [
            "cool night air can calm a racing mind",
            "leaving noisy worries far behind",
        ]),
        ("dance", "VERSE", [
            "clap your hands and feel the steady drum",
            "everybody knows the beat has come",
            "neon colors ripple on the ground",
            "lose your worries in the rising sound",
        ]),
        ("dance", "CHORUS", [
            "move together till the morning light",
            "turn the rhythm up and feel alive tonight",
            "spin around and let the chorus fly",
            "hands up high beneath the open sky",
        ]),
        ("dance", "BRIDGE", [
            "feel the bassline shaking every floor",
            "sing it louder come on ask for more",
        ]),
        ("peace", "VERSE", [
            "gentle rain upon the garden leaves",
            "quiet breeze across the golden sheaves",
            "river water glides without a sound",
            "soft reflections settle all around",
        ]),
        ("peace", "CHORUS", [
            "breathe it slow and let the tension fade",
            "resting calm beneath the cedar shade",
            "quiet hearts can hear the earth rejoice",
            "finding stillness in a softer voice",
        ]),
        ("peace", "BRIDGE", [
            "simple moments hold the truest grace",
            "every breath restores a quiet space",
        ]),
        ("friendship", "VERSE", [
            "dusty sneakers walking side by side",
            "sharing stories on a long highway ride",
            "loudest laughter echoing till late",
            "always waiting by the corner gate",
        ]),
        ("friendship", "CHORUS", [
            "years roll onward still we stay the same",
            "every season knows our loyal name",
            "when the road gets winding steep and wide",
            "you are always standing by my side",
        ]),
        ("friendship", "BRIDGE", [
            "miles apart can never break the thread",
            "every honest word that we have said",
        ]),
    ],
    "hindi": [
        ("love", "VERSE", [
            "सुबह की धूप में तेरा चेहरा मुस्काए",
            "हर धड़कन अब बस तेरा ही गीत सुनाए",
            "धीमी हवा में खुशबू तेरी घुल जाए",
            "मेरा दिल अब तेरे पास ही ठहर जाए",
        ]),
        ("love", "CHORUS", [
            "हाथ थाम ले मेरा इस सफर के साथ",
            "प्यार की रोशनी है अब हमारे पास",
            "चाँद और तारे भी देखें ये बात",
            "रहे सदा यूँ ही तेरा मेरा साथ",
        ]),
        ("love", "BRIDGE", [
            "तेरी हँसी से सारा जहाँ सँवर जाए",
            "हर ख़्वाब मेरा सच बनकर निखर जाए",
        ]),
        ("love", "VERSE", [
            "बारिश की बूंदें छूकर गाएँ मीठा गीत",
            "दिल में बसी है बस तेरी सच्ची प्रीत",
            "खामोश रातों में चमके प्यारा नाम",
            "तुझसे जुड़ी है मेरी हर सुबह शाम",
        ]),
        ("love", "CHORUS", [
            "दिल की धुन पे नाचे मन मेरा आज",
            "तेरे प्यार में छुपा है जीवन का राज़",
            "हर लम्हा तू ही रहे नज़रों के पास",
            "तू ही मेरी मंज़िल तू ही मेरी आस",
        ]),
        ("heartbreak", "VERSE", [
            "सूने रास्ते पर यादें साथ चलीं",
            "भीगी आँखों में पुरानी बातें खिलीं",
            "शाम ढली और खामोशी गहराई",
            "दिल में उतर आई हल्की तन्हाई",
        ]),
        ("heartbreak", "CHORUS", [
            "दूर कहीं अब भी तेरा साया रहता है",
            "खामोश दिल बस तेरा नाम कहता है",
            "गुज़रे लम्हों का ये कैसा असर है",
            "अब भी आँखों में वही पुराना सफर है",
        ]),
        ("heartbreak", "BRIDGE", [
            "वक़्त के साथ हर दर्द पिघल जाएगा",
            "टूटा मन फिर से थोड़ा संभल जाएगा",
        ]),
        ("hope", "VERSE", [
            "नए सवेरे की किरणें फिर मुस्काईं",
            "बादलों के पीछे से रोशनी आईं",
            "थके क़दमों में नया जोश जगा है",
            "आसमान ने फिर नया रंग रंगा है",
        ]),
        ("hope", "CHORUS", [
            "चल आगे बढ़ कर नया गीत गुनगुना",
            "सपनों के पंख लगा और आकाश छू आ",
            "अंधेरा चाहे कितना भी गहरा हो",
            "हर रात के बाद सवेरा सुनहरा हो",
        ]),
        ("hope", "BRIDGE", [
            "हिम्मत रख तो हर रास्ता खुल जाता है",
            "मेहनत का फूल सदा खिल जाता है",
        ]),
        ("night", "VERSE", [
            "नीले गगन में चाँद धीरे से चमके",
            "हल्के सुरों में रात के सितारे दमके",
            "शहर सो गया बस मीठी हवा बहे",
            "खामोश लहरें कुछ कहानी सी कहें",
        ]),
        ("night", "CHORUS", [
            "तारों के नीचे हम धीरे से चलें",
            "ठंडी हवा के साथ लम्हे ये ढलें",
            "दिल में सुकून और गीतों की धुन हो",
            "चाँदनी रात में हर ख़्वाब गुन हो",
        ]),
        ("night", "BRIDGE", [
            "धीमे उजाले में सब शांत हो गया",
            "हर शोर धीरे से आज सो गया",
        ]),
        ("dance", "VERSE", [
            "ढोल की ताल पे सारा जहाँ झूम उठे",
            "खुशियों के रंग अब हवा में घुल उठे",
            "हाथ उठा के सब मिलकर गीत गाएँ",
            "हर कदम पे नई उमंग जगाएँ",
        ]),
        ("dance", "CHORUS", [
            "नाच ले झूम ले आज की इस रात में",
            "दिल की हर धुन है दोस्तों के साथ में",
            "सुर और ताल से गूँजे ये शहर",
            "खुशियों की बहती है रंगीन लहर",
        ]),
        ("dance", "BRIDGE", [
            "ताल पे चल के ग़म सारा भूल जा",
            "हँसी और मस्ती में आज तू झूल जा",
        ]),
        ("peace", "VERSE", [
            "मीठी बारिश में भीगी हरी धरती",
            "ठंडी पवन मन को शांत है करती",
            "बहती नदी पर चाँद की परछाई",
            "भीतर से आती है गहरी गहराई",
        ]),
        ("peace", "CHORUS", [
            "साँस ले धीमी और मन को शांत कर",
            "हर पल की ख़ुशी को दिल में आबाद कर",
            "शांति की धुन से जीवन सँवरता है",
            "हर एक दिन नया रंग भरता है",
        ]),
        ("friendship", "VERSE", [
            "पुराने रास्तों पर हँसते साथ चले",
            "सच्चे दोस्तों से हर पल खिल उठे",
            "साल बीत गए पर दोस्ती नई रही",
            "हर याद मन में यूँ ही सजी रही",
        ]),
        ("friendship", "CHORUS", [
            "यारा तेरी यारी सबसे प्यारी बात है",
            "हर मुश्किल में बस तू मेरे साथ है",
            "हँसते गाते गुज़रे सारा ये सफर",
            "सदा बना रहे दोस्ती का ये घर",
        ]),
    ],
    "tamil": [
        ("love", "VERSE", [
            "காலை வெயில் போல உன் சிரிப்பு மலர்ந்தது",
            "என் இதயம் மெதுவாக உன்னைத் தேடியது",
            "இளங்காற்று வீசும் இந்த அழகிய மாலை",
            "என் மனதில் பூத்ததே இனிமையான காதல்",
        ]),
        ("love", "CHORUS", [
            "கையைப் பிடித்து என்னோடு நடந்து வா",
            "என் வாழ்வின் இசையாய் என்றும் இருந்து வா",
            "நிலாவும் விண்மீனும் சாட்சியாய் நிற்கும்",
            "நம் அன்பு என்றும் உயிரோடு இருக்கும்",
        ]),
        ("love", "BRIDGE", [
            "உன் குரல் கேட்டால் கவலை மறைந்திடும்",
            "இருண்ட வானம் கூட ஒளியாய் மாறிடும்",
        ]),
        ("love", "VERSE", [
            "மழைத் துளிகள் இலைகளில் பாட்டுப் பாடும்",
            "உன் நினைவு என் நெஞ்சில் மெல்ல ஆடும்",
            "வெண்ணிலவு மேகத்தின் பின்னே சிரிக்கும்",
            "நம் காதல் காலத்தைத் தாண்டி நிற்கும்",
        ]),
        ("love", "CHORUS", [
            "அன்பே நீ தான் என் முதல் கனவு",
            "உன்னோடு சேரும் இந்த இனிய இரவு",
            "இசை போல நீ என் நெஞ்சில் ஓடு",
            "எப்போதும் என்னோடு இணைந்து பாடு",
        ]),
        ("heartbreak", "VERSE", [
            "வெறுமையான வீதியில் நினைவுகள் நடக்கும்",
            "மழை விழும் நேரத்தில் மனம் மெல்ல வலிக்கும்",
            "பழைய கடிதங்கள் அமைதியாய் கிடக்கும்",
            "கடந்த நாட்கள் மீண்டும் கண்முன்னே வரும்",
        ]),
        ("heartbreak", "CHORUS", [
            "தூரத்தில் கேட்டாலும் உன் குரல் மாறாது",
            "இதயத்தில் பதிந்த நினைவுகள் தீராது",
            "மௌனமாய் கடந்து போகும் இந்த நாட்கள்",
            "காலம் ஆற்றிடும் அந்தப் பழைய காயங்கள்",
        ]),
        ("heartbreak", "BRIDGE", [
            "காலத்தின் ஓட்டத்தில் இருள் விலகிடும்",
            "புதிய விடியல் மீண்டும் சிரித்திடும்",
        ]),
        ("hope", "VERSE", [
            "புதிய காலை ஒளி மலையில் இறங்கியது",
            "சிறு பறவை வானில் பாட்டுப் பாடியது",
            "கனவுகள் நிறைந்த பாதை திறந்தது",
            "மனதிற்குள் மீண்டும் நம்பிக்கை பிறந்தது",
        ]),
        ("hope", "CHORUS", [
            "எழுந்து நடந்திடு புதிய உலகம் காத்திருக்கு",
            "வானம் முழுவதும் ஒளி வெள்ளம் பூத்திருக்கு",
            "தைரியம் இருந்தால் பாதை தெரியும்",
            "ஒவ்வொரு இருட்டும் விடியலில் மறையும்",
        ]),
        ("hope", "BRIDGE", [
            "சிறு தீப்பொறி போதும் இருளை மாற்ற",
            "நம்பிக்கை போதும் வாழ்வை ஏற்ற",
        ]),
        ("night", "VERSE", [
            "நீல வானத்தில் வெண்ணிலா மெல்ல உதிக்கும்",
            "அமைதியான இரவில் காற்று இனிமையாய் வீசும்",
            "விண்மீன்கள் கதை சொல்லும் இந்த நேரத்தில்",
            "மனம் அமைதியாகும் இனிய இசையில்",
        ]),
        ("night", "CHORUS", [
            "நிலா ஒளியில் மெல்ல நடந்து போவோம்",
            "நட்சத்திரம் எண்ணிப் பாட்டுப் பாடுவோம்",
            "இரவின் அமைதி நெஞ்சை அரவணைக்கும்",
            "இனிய கனவுகள் தூக்கத்தில் மலரும்",
        ]),
        ("peace", "VERSE", [
            "மெல்லிய மழைச் சத்தம் ஜன்னலில் கேட்கும்",
            "பசுமையான காடு அமைதியைத் தரும்",
            "ஆற்று நீரில் நிலவின் நிழல் ஆடும்",
            "மனதின் அழுத்தம் மெல்ல ஓடிப் போகும்",
        ]),
        ("peace", "CHORUS", [
            "மெதுவாக மூச்சு விட்டு அமைதியை உணர்",
            "இந்த நொடியின் அழகை மனதில் சேர்",
            "இயற்கையின் இசையில் கவலை கரைந்து விடும்",
            "உள்ளம் என்றும் நிம்மதியாய் இருக்கும்",
        ]),
        ("dance", "VERSE", [
            "தாளத்தின் ஓசையில் கால்கள் ஆடும்",
            "நண்பர்கள் சேர்ந்து பாடல் பாடும்",
            "வண்ண விளக்குகள் மேடையில் மின்னும்",
            "சந்தோஷம் மனதில் இன்னும் பொங்கும்",
        ]),
        ("dance", "CHORUS", [
            "ஆடு ஆடு இன்று இரவு முழுவதும்",
            "இசையோடு சேரும் இன்பம் எங்கும்",
            "கைகளை உயர்த்தி ஒன்றாய் பாடு",
            "கவலையை மறந்து சந்தோஷமாய் ஆடு",
        ]),
        ("friendship", "VERSE", [
            "பழைய பாதையில் சிரித்து நடந்தோம்",
            "நல்ல நண்பர்களாய் என்றும் இணைந்தோம்",
            "வருடங்கள் கடந்தாலும் நட்பு மாறாது",
            "சேர்ந்த நினைவுகள் என்றும் மறையாது",
        ]),
        ("friendship", "CHORUS", [
            "நண்பா உன் நட்பு என் பெரும் பலம்",
            "எந்த நேரத்திலும் துணை நிற்கும் மனம்",
            "சேர்ந்து பாடிடுவோம் இந்தப் பயணத்தில்",
            "நட்பு மலர்ந்திடும் என்றும் இதயத்தில்",
        ]),
    ],
}


def build_training_sequences(lang: str, seq_len: int = 10) -> tuple[list[list[int]], list[int], dict[str, int], dict[str, str]]:
    corpus_dir = ROOT / "backend/data/lyrics_corpus"
    corpus_dir.mkdir(parents=True, exist_ok=True)
    # Persist readable training corpus for transparency
    lines_dump = []
    for mood, sec, s_lines in CORPORA[lang]:
        lines_dump.append(f"<MOOD:{mood}> <SEC:{sec}>")
        lines_dump.extend(s_lines)
        lines_dump.append("")
    (corpus_dir / f"{lang}.txt").write_text("\n".join(lines_dump), encoding="utf-8")

    # Build token stream
    tokens: list[str] = ["<PAD>", "<UNK>", "<EOL>", "<EOD>"]
    specials: set[str] = set(tokens)
    vocab_words: set[str] = set()
    docs: list[list[str]] = []

    for mood, sec, s_lines in CORPORA[lang]:
        m_tok = f"<MOOD:{mood}>"
        s_tok = f"<SEC:{sec}>"
        specials.add(m_tok)
        specials.add(s_tok)
        doc: list[str] = [m_tok, s_tok]
        for ln in s_lines:
            words = [w.strip().lower() for w in ln.split() if w.strip()]
            vocab_words.update(words)
            doc.extend(words)
            doc.append("<EOL>")
        doc.append("<EOD>")
        docs.append(doc)

    vocab_list = ["<PAD>", "<UNK>", "<EOL>", "<EOD>"] + sorted(specials - {"<PAD>", "<UNK>", "<EOL>", "<EOD>"}) + sorted(vocab_words)
    stoi = {w: i for i, w in enumerate(vocab_list)}
    itos = {str(i): w for i, w in enumerate(vocab_list)}

    xs: list[list[int]] = []
    ys: list[int] = []
    for doc in docs:
        ids = [stoi[t] for t in doc]
        # Repeat doc transitions with varied window starts for clean conditioning on mood & section
        for i in range(1, len(ids)):
            start = max(0, i - seq_len)
            ctx = ids[start:i]
            if len(ctx) < seq_len:
                ctx = [0] * (seq_len - len(ctx)) + ctx
            xs.append(ctx)
            ys.append(ids[i])

    return xs, ys, stoi, itos


def train_lyrics_lang(lang: str, epochs: int = 85, seq_len: int = 10, seed: int = 42) -> dict[str, Any]:
    import numpy as np
    import tensorflow as tf

    random.seed(seed)
    np.random.seed(seed)
    tf.keras.utils.set_random_seed(seed)

    xs, ys, stoi, itos = build_training_sequences(lang, seq_len=seq_len)
    X = np.asarray(xs, dtype=np.int32)
    y = np.asarray(ys, dtype=np.int32)

    idx = np.arange(len(X))
    np.random.shuffle(idx)
    X_sh, y_sh = X[idx], y[idx]

    val_n = max(8, int(len(X_sh) * 0.15))
    X_val, y_val = X_sh[:val_n], y_sh[:val_n]
    X_tr, y_tr = X_sh[val_n:], y_sh[val_n:]

    vocab_size = len(stoi)
    print(f"\n=== Training {lang.capitalize()} Lyrics Generator LM (vocab={vocab_size}, total={len(X)}) ===")

    def make_lm() -> Any:
        inputs = tf.keras.Input(shape=(seq_len,), dtype="int32")
        x = tf.keras.layers.Embedding(vocab_size, 64, mask_zero=True)(inputs)
        x = tf.keras.layers.GRU(128, return_sequences=True)(x)
        x = tf.keras.layers.LayerNormalization()(x)
        x = tf.keras.layers.Dropout(0.18)(x)
        x = tf.keras.layers.GRU(96)(x)
        x = tf.keras.layers.LayerNormalization()(x)
        x = tf.keras.layers.Dense(96, activation="relu")(x)
        x = tf.keras.layers.Dropout(0.15)(x)
        outputs = tf.keras.layers.Dense(vocab_size, activation="softmax")(x)
        m = tf.keras.Model(inputs, outputs, name=f"chordlab_lyrics_{lang}_v2")
        m.compile(
            optimizer=tf.keras.optimizers.Adam(learning_rate=0.006),
            loss=tf.keras.losses.SparseCategoricalCrossentropy(),
            metrics=[tf.keras.metrics.SparseCategoricalAccuracy(name="accuracy")],
        )
        return m

    # 1. Honest held-out validation run with EarlyStopping on val_loss
    early = tf.keras.callbacks.EarlyStopping(monitor="val_loss", patience=5, restore_best_weights=True)
    val_model = make_lm()
    val_model.fit(X_tr, y_tr, validation_data=(X_val, y_val), epochs=40, batch_size=32, callbacks=[early], verbose=0)
    val_loss, val_acc = val_model.evaluate(X_val, y_val, verbose=0)
    perplexity = round(float(math.exp(min(20.0, val_loss))), 2)

    # 2. Final inference model trained on full curated corpus with LR decay
    lr_cb = tf.keras.callbacks.ReduceLROnPlateau(monitor="loss", factor=0.6, patience=4, min_lr=0.0005)
    model = make_lm()
    model.fit(X, y, epochs=epochs, batch_size=32, callbacks=[lr_cb], verbose=0)
    tr_loss, tr_acc = model.evaluate(X, y, verbose=0)

    out_dir = ROOT / "backend/data"
    out_dir.mkdir(parents=True, exist_ok=True)
    model_path = out_dir / f"lyrics_model_{lang}.keras"
    meta_path = out_dir / f"lyrics_model_{lang}.meta.json"
    tmp_model = model_path.with_suffix(".tmp.keras")
    model.save(tmp_model)
    tmp_model.replace(model_path)
    meta = {
        "architecture": "gru_layernorm_lm_v2",
        "language": lang,
        "seq_len": seq_len,
        "vocab_size": vocab_size,
        "train_samples": int(len(X_tr)),
        "val_samples": int(len(X_val)),
        "train_loss": round(float(tr_loss), 4),
        "val_loss": round(float(val_loss), 4),
        "val_accuracy_pct": round(float(val_acc) * 100.0, 2),
        "val_perplexity": perplexity,
        "stoi": stoi,
        "itos": itos,
    }
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"  [OK] {lang}: tr_acc={tr_acc*100:.2f}%, val_acc={val_acc*100:.2f}%, val_ppl={perplexity} -> {model_path.name}")
    return {
        "vocab_size": vocab_size,
        "train_samples": int(len(X_tr)),
        "val_samples": int(len(X_val)),
        "val_accuracy_pct": round(float(val_acc) * 100.0, 2),
        "val_loss": round(float(val_loss), 4),
        "val_perplexity": perplexity,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Train ChordLab's Multilingual Lyrics Generator Models")
    parser.add_argument("--language", choices=["english", "hindi", "tamil", "all"], default="all")
    parser.add_argument("--epochs", type=int, default=35)
    args = parser.parse_args()

    results = {}
    for lang in SUPPORTED_LANGS:
        if args.language in (lang, "all"):
            results[lang] = train_lyrics_lang(lang, epochs=args.epochs)
    print("\nSummary:", json.dumps(results, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
