from __future__ import annotations

import argparse
import json
import random
from pathlib import Path
from typing import Any

from backend.translit_model import (
    BOS_TOK,
    EOS_TOK,
    HINDI_COMMON_LEXICON,
    PAD_TOK,
    ROOT,
    UNK_TOK,
    rule_hindi_to_hinglish,
)


def build_hindi_corpus() -> dict[str, str]:
    """Build a rich, schwa-deletion-accurate Hindi Devanagari -> Hinglish parallel corpus."""
    pairs = dict(HINDI_COMMON_LEXICON)

    # Generate clean morphological forms from core Hindi roots with accurate Hinglish spellings
    verb_stems = [
        ("कर", "kar"), ("चल", "chal"), ("मिल", "mil"), ("बोल", "bol"), ("सुन", "sun"),
        ("देख", "dekh"), ("लिख", "likh"), ("सोच", "soch"), ("भूल", "bhool"), ("रख", "rakh"),
        ("पकड़", "pakad"), ("छोड़", "chhod"), ("तोड़", "tod"), ("जोड़", "jod"), ("बना", "bana"),
        ("सजा", "saja"), ("जगा", "jaga"), ("बचा", "bacha"), ("हँसा", "hansa"), ("रुला", "rula"),
        ("बुला", "bula"), ("सुला", "sula"), ("भुला", "bhula"), ("चला", "chala"), ("दिला", "dila"),
        ("मिला", "mila"), ("खिला", "khila"), ("उठा", "utha"), ("बिठा", "bitha"), ("दिखा", "dikha"),
        ("सिखा", "sikha"), ("लिखा", "likha"), ("पढ़", "padh"), ("बढ़", "badh"), ("चढ़", "chadh"),
        ("डर", "dar"), ("मर", "mar"), ("भर", "bhar"), ("उतर", "utar"), ("ठहर", "thehar"),
        ("बदल", "badal"), ("संभल", "sambhal"), ("निकल", "nikal"), ("फिसल", "phisal"), ("पिघल", "pighal"),
        ("चमक", "chamak"), ("महक", "mahak"), ("बहक", "behak"), ("चहक", "chehak"), ("धड़क", "dhadak"),
        ("झलक", "jhalak"), ("तड़प", "tadap"), ("बरस", "baras"), ("तरस", "taras"), ("समझ", "samajh"),
        ("पहुँच", "pahunch"), ("गुज़र", "guzar"), ("बिखर", "bikhar"), ("निखर", "nikhar"), ("सुधर", "sudhar"),
        ("लग", "lag"), ("जग", "jag"), ("मग", "mag"), ("रंग", "rang"), ("संग", "sang"),
        ("हार", "haar"), ("मार", "maar"), ("तार", "taar"), ("वार", "waar"), ("पुकार", "pukaar"),
        ("मान", "maan"), ("जान", "jaan"), ("छान", "chhaan"), ("पहचान", "pehchaan"), ("तान", "taan"),
        ("खेल", "khel"), ("मेल", "mel"), ("झेल", "jhel"), ("थाम", "thaam"), ("नाम", "naam"),
        ("रोक", "rok"), ("टोक", "tok"), ("झोंक", "jhonk"), ("माँग", "maang"), ("जाग", "jaag"),
        ("भाग", "bhaag"), ("नाच", "naach"), ("बाँच", "baanch"), ("खींच", "kheench"), ("सींच", "seench"),
        ("झूम", "jhoom"), ("घूम", "ghoom"), ("चूम", "choom"), ("खोज", "khoj"), ("रोज़", "roz"),
    ]
    suffixes = [
        ("ना", "na"), ("ता", "ta"), ("ती", "ti"), ("ते", "te"),
        ("कर", "kar"), ("के", "ke"), ("ने", "ne"), ("या", "ya"),
        ("ओ", "o"), ("े", "e"), ("ें", "ein"), ("ूँ", "oon"),
    ]
    for hi_stem, ro_stem in verb_stems:
        pairs[hi_stem] = ro_stem
        for hi_suf, ro_suf in suffixes:
            if hi_suf == "या" and not hi_stem.endswith(("ा", "ी", "ू", "े", "ो")):
                continue
            if hi_suf == "ूँ" and ro_stem.endswith("a"):
                continue
            word = hi_stem + hi_suf
            pairs[word] = ro_stem + ro_suf

    # Common nouns & poetic modifiers
    nouns = [
        ("आकाश", "aakaash"), ("धरती", "dharti"), ("समुंदर", "samundar"), ("किनारा", "kinaara"),
        ("किनारे", "kinaare"), ("लहरें", "lehrein"), ("हवाएँ", "hawayein"), ("घटा", "ghata"),
        ("बिजली", "bijli"), ("तूफ़ान", "toofaan"), ("मौसम", "mausam"), ("बहारें", "bahaarein"),
        ("ख़याल", "khayaal"), ("खयाल", "khayaal"), ("इरादा", "iraada"), ("वादा", "waada"),
        ("रिश्ता", "rishta"), ("रिश्ते", "rishte"), ("एहसास", "ehsaas"), ("अरमान", "armaan"),
        ("तमन्ना", "tamanna"), ("दुआएँ", "duayein"), ("सलाम", "salaam"), ("नज़्म", "nazm"),
        ("नग़मा", "nagma"), ("ग़ज़ल", "ghazal"), ("तस्वीर", "tasveer"), ("तक़दीर", "taqdeer"),
        ("तकदीर", "taqdeer"), ("किस्मत", "kismat"), ("क़िस्मत", "kismat"), ("हिम्मत", "himmat"),
        ("मेहनत", "mehnat"), ("चाहत", "chaahat"), ("राहत", "raahat"), ("इबादत", "ibaadat"),
        ("क़यामत", "qayamat"), ("शरारत", "sharaarat"), ("नफ़रत", "nafrat"), ("मुलाक़ात", "mulaqaat"),
        ("मुलाकात", "mulaqaat"), ("जज़्बात", "jazbaat"), ("हालात", "haalaat"), ("ख्याल", "khayaal"),
        ("पनाह", "panaah"), ("निगाह", "nigaah"), ("निगाहें", "nigaahein"), ("राह", "raah"),
        ("राहें", "raahein"), ("मंज़र", "manzar"), ("खंजर", "khanjar"), ("समंदर", "samandar"),
        ("अंदर", "andar"), ("बाहर", "baahar"), ("शहर", "shehar"), ("दोपहर", "dopahar"),
        ("नज़र", "nazar"), ("नज़रें", "nazrein"), ("ख़बर", "khabar"), ("असर", "asar"),
        ("क़दर", "qadar"), ("उम्र", "umr"), ("ज़िक्र", "zikr"), ("फ़िक्र", "fikr"),
        ("शुक्र", "shukr"), ("सबर", "sabar"), ("सब्र", "sabr"), ("कमर", "kamar"),
        ("पंख", "pankh"), ("रंगीन", "rangeen"), ("हसीन", "haseen"), ("नाज़ुक", "naazuk"),
        ("बेचैन", "bechain"), ("बेकरार", "beqaraar"), ("खूबसूरत", "khoobsurat"), ("ख़ूबसूरत", "khoobsurat"),
        ("ज़्यादा", "zyada"), ("थोड़ा", "thoda"), ("थोड़ी", "thodi"), ("थोड़े", "thode"),
        ("बहुत", "bahut"), ("ज़रूर", "zaroor"), ("जरूर", "zaroor"), ("मगर", "magar"),
        ("अगर", "agar"), ("लेकिन", "lekin"), ("क्योंकि", "kyunki"), ("ताकि", "taaki"),
        ("शायद", "shayad"), ("हमेशा", "hamesha"), ("बरसों", "barson"), ("सदियों", "sadiyon"),
        ("आख़िरी", "aakhiri"), ("पहला", "pehla"), ("पहली", "pehli"), ("दूसरा", "doosra"),
        ("आधा", "aadha"), ("आधी", "aadhi"), ("पूरा", "poora"), ("पूरी", "poori"),
        ("सारा", "saara"), ("सारी", "saari"), ("सारे", "saare"), ("छोटा", "chhota"),
        ("बड़ा", "bada"), ("बड़ी", "badi"), ("बड़े", "bade"), ("ऊँचा", "ooncha"),
        ("नीला", "neela"), ("पीला", "peela"), ("हरा", "hara"), ("लाल", "laal"),
        ("सफ़ेद", "safed"), ("काला", "kaala"), ("सुनहरा", "sunehra"), ("गहरा", "gehra"),
        ("गहरी", "gehri"), ("लम्बा", "lamba"), ("लम्बी", "lambi"), ("पत्थर", "patthar"),
        ("शीशा", "sheesha"), ("आइना", "aaina"), ("आईना", "aaina"), ("दीया", "diya"),
        ("चिराग़", "chiraag"), ("आग", "aag"), ("पानी", "paani"), ("बर्फ़", "barf"),
        ("झील", "jheel"), ("पहाड़", "pahaad"), ("वादा", "waada"), ("खेत", "khet"),
        ("पेड़", "ped"), ("पत्ता", "patta"), ("पत्ते", "patte"), ("काँटा", "kaanta"),
        ("खुला", "khula"), ("खुली", "khuli"), ("बंद", "band"), ("आज़मा", "aazma"),
        ("आज़ाद", "aazaad"), ("गुलाम", "gulaam"), ("सपनों", "sapnon"), ("यादों", "yaadon"),
        ("बातों", "baaton"), ("रातों", "raaton"), ("आँखों", "aankhon"), ("साँसों", "saanson"),
        ("दिलों", "dilon"), ("हाथों", "haathon"), ("क़दमों", "qadmon"), ("तारों", "taaron"),
        ("फूलों", "phoolon"), ("रंगों", "rangon"), ("गीतों", "geeton"), ("धुनों", "dhunon"),
        ("ख़्वाबों", "khwaabon"), ("ज़ख़्मों", "zakhmon"), ("लम्हों", "lamhon"), ("रास्तों", "raaston"),
    ]
    for hi, ro in nouns:
        pairs[hi] = ro

    # Add consonant-vowel syllable combinations so unseen Hindi words generalize accurately
    base_cons = ["क", "ख", "ग", "च", "ज", "ट", "ड", "त", "द", "न", "प", "ब", "भ", "म", "य", "र", "ल", "व", "श", "स", "ह"]
    matras = ["", "ा", "ि", "ी", "ु", "ू", "े", "ै", "ो", "ौ"]
    for c1 in base_cons[::2]:
        for m1 in matras[::2]:
            for c2 in base_cons[1::3]:
                for m2 in ("", "ा", "ी", "े"):
                    w = c1 + m1 + c2 + m2
                    if w not in pairs:
                        pairs[w] = rule_hindi_to_hinglish(w)

    out_path = ROOT / "backend/data/translit_corpus/hindi_hinglish.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(pairs, ensure_ascii=False, indent=2), encoding="utf-8")
    return pairs


def build_seq2seq_models(src_vocab: int, tgt_vocab: int, max_src: int, max_tgt: int, embed_dim: int = 64, units: int = 64) -> tuple[Any, Any, Any]:
    """Upgraded character-level BiGRU Encoder + GRU Decoder with cross-attention."""
    import tensorflow as tf

    dec_units = units * 2
    enc_inputs = tf.keras.Input(shape=(max_src,), dtype="int32", name="enc_in")
    enc_emb_layer = tf.keras.layers.Embedding(src_vocab, embed_dim, mask_zero=False, name="enc_emb")
    enc_bigru = tf.keras.layers.Bidirectional(
        tf.keras.layers.GRU(units, return_sequences=True, return_state=True, dropout=0.10),
        name="enc_bigru",
    )
    state_concat = tf.keras.layers.Concatenate(axis=-1, name="state_concat")

    enc_emb = enc_emb_layer(enc_inputs)
    enc_outputs, fw_state, bw_state = enc_bigru(enc_emb)
    enc_state = state_concat([fw_state, bw_state])

    dec_inputs = tf.keras.Input(shape=(None,), dtype="int32", name="dec_in")
    dec_emb_layer = tf.keras.layers.Embedding(tgt_vocab, embed_dim, mask_zero=False, name="dec_emb")
    dec_gru = tf.keras.layers.GRU(dec_units, return_sequences=True, return_state=True, dropout=0.10, name="dec_gru")
    attn_layer = tf.keras.layers.Attention(name="cross_attn")
    concat_layer = tf.keras.layers.Concatenate(axis=-1, name="ctx_concat")
    dense_out = tf.keras.layers.Dense(tgt_vocab, activation="softmax", name="out_proj")

    dec_emb = dec_emb_layer(dec_inputs)
    dec_outputs, _ = dec_gru(dec_emb, initial_state=enc_state)
    context = attn_layer([dec_outputs, enc_outputs])
    merged = concat_layer([dec_outputs, context])
    logits = dense_out(merged)

    train_model = tf.keras.Model([enc_inputs, dec_inputs], logits, name="translit_bigru_train")
    train_model.compile(
        optimizer=tf.keras.optimizers.Adam(learning_rate=0.0035),
        loss=tf.keras.losses.SparseCategoricalCrossentropy(),
        metrics=[tf.keras.metrics.SparseCategoricalAccuracy(name="char_acc")],
    )

    enc_model = tf.keras.Model(enc_inputs, [enc_outputs, enc_state], name="translit_enc")

    step_dec_in = tf.keras.Input(shape=(1,), dtype="int32", name="step_in")
    step_state_in = tf.keras.Input(shape=(dec_units,), dtype="float32", name="step_state")
    step_enc_out_in = tf.keras.Input(shape=(max_src, dec_units), dtype="float32", name="step_enc_out")

    s_emb = dec_emb_layer(step_dec_in)
    s_out, s_next_state = dec_gru(s_emb, initial_state=step_state_in)
    s_ctx = attn_layer([s_out, step_enc_out_in])
    s_merged = concat_layer([s_out, s_ctx])
    s_probs = dense_out(s_merged)

    dec_model = tf.keras.Model(
        [step_dec_in, step_state_in, step_enc_out_in],
        [s_probs, s_next_state],
        name="translit_dec",
    )
    return train_model, enc_model, dec_model


def train_language(lang: str, pairs: dict[str, str], epochs: int = 18, seed: int = 42) -> dict[str, Any]:
    import numpy as np
    import tensorflow as tf

    random.seed(seed)
    np.random.seed(seed)
    tf.keras.utils.set_random_seed(seed)

    # Filter reasonable character lengths
    clean_pairs = [
        (src.strip(), tgt.strip().lower())
        for src, tgt in pairs.items()
        if src.strip() and tgt.strip() and 1 <= len(src.strip()) <= 20 and 1 <= len(tgt.strip()) <= 26
    ]
    random.Random(seed).shuffle(clean_pairs)

    src_chars = sorted({ch for s, _ in clean_pairs for ch in s})
    tgt_chars = sorted({ch for _, t in clean_pairs for ch in t})

    src_vocab_list = [PAD_TOK, UNK_TOK] + src_chars
    tgt_vocab_list = [PAD_TOK, BOS_TOK, EOS_TOK, UNK_TOK] + tgt_chars
    src_stoi = {c: i for i, c in enumerate(src_vocab_list)}
    tgt_stoi = {c: i for i, c in enumerate(tgt_vocab_list)}
    tgt_itos = {str(i): c for i, c in enumerate(tgt_vocab_list)}

    max_src = max(len(s) for s, _ in clean_pairs)
    max_tgt = max(len(t) for _, t in clean_pairs) + 1  # +EOS

    X_enc = np.zeros((len(clean_pairs), max_src), dtype=np.int32)
    X_dec = np.zeros((len(clean_pairs), max_tgt), dtype=np.int32)
    Y_dec = np.zeros((len(clean_pairs), max_tgt), dtype=np.int32)

    bos_id = tgt_stoi[BOS_TOK]
    eos_id = tgt_stoi[EOS_TOK]
    for i, (s, t) in enumerate(clean_pairs):
        for j, ch in enumerate(s):
            X_enc[i, j] = src_stoi[ch]
        t_ids = [tgt_stoi[ch] for ch in t]
        dec_in = [bos_id] + t_ids
        dec_out = t_ids + [eos_id]
        X_dec[i, : len(dec_in)] = dec_in
        Y_dec[i, : len(dec_out)] = dec_out

    split = max(1, int(len(clean_pairs) * 0.12))
    val_pairs = clean_pairs[:split]
    val_enc, val_dec_in, val_y = X_enc[:split], X_dec[:split], Y_dec[:split]
    tr_enc, tr_dec_in, tr_y = X_enc[split:], X_dec[split:], Y_dec[split:]

    print(f"\n=== Training {lang.capitalize()} Neural Transliteration Model ({len(tr_enc)} train / {len(val_enc)} val) ===")
    train_model, enc_model, dec_model = build_seq2seq_models(
        src_vocab=len(src_vocab_list),
        tgt_vocab=len(tgt_vocab_list),
        max_src=max_src,
        max_tgt=max_tgt,
    )
    # Weight non-pad target positions properly
    sw_tr = (tr_y != 0).astype(np.float32)
    sw_val = (val_y != 0).astype(np.float32)

    callbacks = [
        tf.keras.callbacks.EarlyStopping(monitor="val_loss", patience=4, restore_best_weights=True),
        tf.keras.callbacks.ReduceLROnPlateau(monitor="val_loss", factor=0.5, patience=2, min_lr=0.0005),
    ]
    train_model.fit(
        [tr_enc, tr_dec_in],
        tr_y,
        sample_weight=sw_tr,
        validation_data=([val_enc, val_dec_in], val_y, sw_val),
        epochs=epochs,
        batch_size=64,
        callbacks=callbacks,
        verbose=2,
    )

    val_loss, val_char_acc = train_model.evaluate([val_enc, val_dec_in], val_y, sample_weight=sw_val, verbose=0)

    # Atomic save encoder/decoder + metadata
    out_dir = ROOT / "backend/data"
    out_dir.mkdir(parents=True, exist_ok=True)
    tmp_enc = out_dir / f"translit_{lang}_enc.tmp.keras"
    tmp_dec = out_dir / f"translit_{lang}_dec.tmp.keras"
    enc_model.save(tmp_enc)
    dec_model.save(tmp_dec)
    tmp_enc.replace(out_dir / f"translit_{lang}_enc.keras")
    tmp_dec.replace(out_dir / f"translit_{lang}_dec.keras")
    meta = {
        "architecture": "bigru_attention_seq2seq",
        "language": lang,
        "max_src_len": max_src,
        "max_tgt_len": max_tgt,
        "src_stoi": src_stoi,
        "tgt_stoi": tgt_stoi,
        "tgt_itos": tgt_itos,
        "train_pairs": len(tr_enc),
        "val_pairs": len(val_enc),
        "val_char_accuracy_pct": round(float(val_char_acc) * 100.0, 2),
        "val_loss": round(float(val_loss), 4),
    }
    (out_dir / f"translit_{lang}.meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    # Compute greedy exact-word accuracy & CER on up to 150 held-out words
    def _edit_dist(a: str, b: str) -> int:
        prev = list(range(len(b) + 1))
        for i, ca in enumerate(a, 1):
            cur = [i] + [0] * len(b)
            for j, cb in enumerate(b, 1):
                cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (0 if ca == cb else 1))
            prev = cur
        return prev[-1]

    sample_val = val_pairs[: min(150, len(val_pairs))]
    exact_hits = 0
    total_edits = 0
    total_chars = 0
    for src_w, tgt_w in sample_val:
        ids = [src_stoi.get(ch, src_stoi[UNK_TOK]) for ch in src_w]
        ids += [0] * (max_src - len(ids))
        eo, hs = enc_model.predict(np.asarray([ids], dtype=np.int32), verbose=0)
        cur = np.asarray([[bos_id]], dtype=np.int32)
        st = hs
        out_c = []
        for _ in range(max_tgt):
            pr, st = dec_model.predict([cur, st, eo], verbose=0)
            nid = int(np.argmax(pr[0, 0]))
            if nid in (0, eos_id):
                break
            out_c.append(tgt_itos[str(nid)])
            cur = np.asarray([[nid]], dtype=np.int32)
        pred_w = "".join(out_c)
        if pred_w == tgt_w:
            exact_hits += 1
        total_edits += _edit_dist(pred_w, tgt_w)
        total_chars += max(1, len(tgt_w))

    exact_pct = round(100.0 * exact_hits / max(1, len(sample_val)), 2)
    cer_pct = round(100.0 * total_edits / max(1, total_chars), 2)
    meta["val_exact_word_accuracy_pct"] = exact_pct
    meta["val_cer_pct"] = cer_pct
    (out_dir / f"translit_{lang}.meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"  [OK] {lang} BiGRU: char_acc={val_char_acc*100:.2f}%, exact_word_acc={exact_pct:.2f}%, CER={cer_pct:.2f}% ({exact_hits}/{len(sample_val)}), loss={val_loss:.4f}")
    return meta


def main() -> None:
    parser = argparse.ArgumentParser(description="Train ChordLab's Neural Transliteration Models (Hindi & Tamil)")
    parser.add_argument("--language", choices=["hindi", "tamil", "all"], default="all")
    parser.add_argument("--epochs", type=int, default=18)
    args = parser.parse_args()

    results = {}
    if args.language in ("hindi", "all"):
        hi_pairs = build_hindi_corpus()
        print(f"Built Hindi->Hinglish corpus: {len(hi_pairs)} pairs")
        results["hindi_to_hinglish"] = train_language("hindi", hi_pairs, epochs=args.epochs)
    if args.language in ("tamil", "all"):
        ta_path = ROOT / "src/lib/tanglish-lexicon.json"
        ta_pairs = json.loads(ta_path.read_text(encoding="utf-8"))
        print(f"Loaded Tamil->Tanglish lexicon: {len(ta_pairs)} pairs")
        results["tamil_to_tanglish"] = train_language("tamil", ta_pairs, epochs=args.epochs)

    print("\nSummary:", json.dumps(results, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
