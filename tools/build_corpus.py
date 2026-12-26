#!/usr/bin/env python3
"""Build the HSK 3.0 corpus files for the HanziWrite web app.

Sources:
  - HSK 3.0 character list  : elkmovie/hsk30 charlist.txt (MIT, (c) 2021 Pleco Inc.)
  - stroke data             : hanzi-writer-data all.json (Arphic Public License) — all 3,000 covered
  - pinyin + gloss          : chinese-teacher lexicon when the character is a one-character word,
                              otherwise CC-CEDICT (CC BY-SA 4.0)
  - example sentences       : chinese-teacher lexicon (10,765 unique), graded by highest character level

Output: data/hsk/hsk1.js ... hsk6.js, hsk79.js  (window.HZ_LEVELS[level] = {id,label,chars,strokes,sentences})
Run: python3 tools/build_corpus.py
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, "data", "hsk")

CHARLIST = os.environ.get("HZ_CHARLIST", "/Users/macmini/.hermes/cache/scratch/hw_check/corpus/charlist.txt")
ALLJSON = os.environ.get("HZ_ALLJSON", "/Users/macmini/.hermes/cache/scratch/hw_check/all.json")
CT = "/Volumes/Cascade/projects/active/chinese-teacher/mobile"
CEDICT = os.path.join(CT, "tool", "cedict.txt")
LESSONS = os.path.join(CT, "assets", "lessons")

LEVEL_NAMES = ["一级汉字表", "二级汉字表", "三级汉字表", "四级汉字表", "五级汉字表", "六级汉字表", "七一九级汉字表"]
IDS = ["1", "2", "3", "4", "5", "6", "79"]
LABELS = ["HSK 1", "HSK 2", "HSK 3", "HSK 4", "HSK 5", "HSK 6", "HSK 7-9"]

TONE_MARKS = {
    "a": ["ā", "á", "ǎ", "à"], "o": ["ō", "ó", "ǒ", "ò"], "e": ["ē", "é", "ě", "è"],
    "i": ["ī", "í", "ǐ", "ì"], "u": ["ū", "ú", "ǔ", "ù"], "ü": ["ǖ", "ǘ", "ǚ", "ǜ"],
}


def numbered_to_marked(py):
    """ 'ni3 hao3' -> 'nǐ hǎo' ; 'de5' -> 'de' ; 'nv3' / 'nu:3' -> 'nǚ' """
    out = []
    for syl in py.replace("u:", "ü").replace("v", "ü").split():
        m = re.match(r"^([a-zA-Zü]+)([0-5])$", syl)
        if not m:
            out.append(syl)
            continue
        body, num = m.group(1), int(m.group(2))
        if num == 5 or num == 0:
            out.append(body)
            continue
        # rule: mark on a > o > e > (u after iu) > last vowel
        target = None
        if "a" in body:
            target = body.index("a")
        elif "o" in body:
            target = body.index("o")
        elif "e" in body:
            target = body.index("e")
        elif "iu" in body:
            target = body.index("iu") + 1
        else:
            for i in range(len(body) - 1, -1, -1):
                if body[i] in "iuü":
                    target = i
                    break
        if target is None:
            out.append(body)
            continue
        ch = body[target]
        out.append(body[:target] + TONE_MARKS[ch][num - 1] + body[target + 1:])
    return " ".join(out)


def tone_of_marked(py):
    for ch in py:
        for marks in TONE_MARKS.values():
            if ch in marks:
                return marks.index(ch) + 1
    return 0


def clean_gloss(defs, maxlen=42):
    """ Pick a short readable gloss from a CC-CEDICT definition list. """
    items = [d.strip() for d in defs.split("/") if d.strip()]
    if not items:
        return ""
    # skip 'variant of', 'used in', 'surname'
    for it in items:
        low = it.lower()
        if low.startswith("variant of") or low.startswith("used in") or low.startswith("surname "):
            continue
        it = re.sub(r"\(.*?\)", "", it).strip()
        it = it.split(";")[0].strip()
        if it:
            return it[:maxlen]
    it = re.sub(r"\(.*?\)", "", items[0]).strip()
    it = (it.split(";")[0] or it).strip()
    if not it:
        it = items[0]
    return it[:maxlen]


def main():
    # 1. character list by level
    secs, cur = {}, None
    for raw in open(CHARLIST, encoding="utf-8"):
        l = raw.strip()
        if not l or l.startswith("#"):
            continue
        if "\t" not in l and l.endswith("表"):
            cur = l
            secs[cur] = []
            continue
        if "\t" in l and cur:
            secs[cur].append(l.split("\t")[1].strip())
    for n in LEVEL_NAMES:
        assert len(secs.get(n, [])) > 0, n
    level_of = {}
    for i, n in enumerate(LEVEL_NAMES):
        for c in secs[n]:
            level_of[c] = i + 1

    # 2. stroke data
    allj = json.load(open(ALLJSON, encoding="utf-8"))

    # 3. lexicon single characters
    lex_single = {}
    for fn in ["hsk_level_1.json", "hsk_level_2.json", "hsk_level_3.json", "hsk_level_4.json", "hsk_level_5.json", "hsk_level_6.json", "hsk_level_7_9.json"]:
        for w in json.load(open(os.path.join(LESSONS, fn), encoding="utf-8")):
            if len(w["hanzi"]) == 1 and w["hanzi"] not in lex_single:
                lex_single[w["hanzi"]] = w

    # 4. CC-CEDICT
    ced = {}
    for line in open(CEDICT, encoding="utf-8"):
        if line.startswith("#"):
            continue
        m = re.match(r"(\S+)\s+(\S+)\s+\[([^\]]+)\]\s+/(.*)/", line)
        if not m:
            continue
        trad, simp, py, defs = m.groups()
        if simp not in ced:
            ced[simp] = (py, defs)

    # 5. sentences
    seen = set()
    sents = []
    for fn in ["hsk_level_1.json", "hsk_level_2.json", "hsk_level_3.json", "hsk_level_4.json", "hsk_level_5.json", "hsk_level_6.json", "hsk_level_7_9.json"]:
        for w in json.load(open(os.path.join(LESSONS, fn), encoding="utf-8")):
            ex = w.get("example")
            if not ex:
                continue
            h = ex["hanzi"]
            if h in seen:
                continue
            seen.add(h)
            cs = [c for c in h if "\u4e00" <= c <= "\u9fff"]
            if not cs or not all(c in level_of for c in cs):
                continue
            lv = max(level_of[c] for c in cs)
            py = re.sub(r"\s*([。？！，、；：])\s*", "", ex.get("pinyin", "")).strip()
            tr = (ex.get("translation") or "").strip()
            if not py or not tr:
                continue
            sents.append({"l": lv, "h": h, "p": py, "t": tr})

    os.makedirs(OUT, exist_ok=True)

    # tones for every character of the 3,000 (used for sentence colouring)
    tone_by_char = {}
    all_chars = {}
    for idx, (lid, label) in enumerate(zip(IDS, LABELS)):
        for c in secs[LEVEL_NAMES[idx]]:
            w = lex_single.get(c)
            if w:
                py = w.get("pinyin_marked") or numbered_to_marked(ced.get(c, ("", ""))[0])
                tones = w.get("tones") or []
                tone = tones[0] if tones else tone_of_marked(py)
                gloss = (w.get("translation") or "").strip()[:42]
            else:
                cp, cdefs = ced.get(c, ("", ""))
                py = numbered_to_marked(cp)
                tone = tone_of_marked(py)
                gloss = clean_gloss(cdefs)
            tone_by_char[c] = tone
            all_chars[c] = {"c": c, "p": py, "t": tone, "m": gloss, "l": lid}

    summary = {}
    for idx, (lid, label) in enumerate(zip(IDS, LABELS)):
        lv = idx + 1
        chars = []
        strokes = {}
        for c in secs[LEVEL_NAMES[idx]]:
            d = allj[c]
            strokes[c] = {"strokes": d["strokes"], "medians": d["medians"]}
            cc = all_chars[c]
            chars.append({"c": cc["c"], "p": cc["p"], "t": cc["t"], "m": cc["m"]})
        ls = [s for s in sents if s["l"] == lv]
        sents_out = []
        for s in ls:
            tn = []
            for c in s["h"]:
                if "\u4e00" <= c <= "\u9fff":
                    tn.append(tone_by_char.get(c, 0))
            sents_out.append({"h": s["h"], "p": s["p"], "t": s["t"], "tn": tn})
        payload = {"id": lid, "label": label, "chars": chars, "strokes": strokes, "sentences": sents_out}
        fn = os.path.join(OUT, f"hsk{lid}.js")
        with open(fn, "w", encoding="utf-8") as f:
            f.write("window.HZ_LEVELS = window.HZ_LEVELS || {};\n")
            f.write("window.HZ_LEVELS[%s] = " % json.dumps(lid))
            json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
            f.write(";\n")
        summary[lid] = {"chars": len(chars), "sentences": len(ls), "bytes": os.path.getsize(fn)}

    meta = [{"id": lid, "label": label, "chars": summary[lid]["chars"], "sentences": summary[lid]["sentences"]} for lid, label in zip(IDS, LABELS)]
    char_level = {c: v["l"] for c, v in all_chars.items()}
    with open(os.path.join(OUT, "meta.js"), "w", encoding="utf-8") as f:
        f.write("window.HZ_LEVEL_META = " + json.dumps(meta, ensure_ascii=False) + ";\n")
        f.write("window.HZ_CHAR_LEVEL = " + json.dumps(char_level, ensure_ascii=False, separators=(",", ":")) + ";\n")

    print(json.dumps(summary, indent=1))
    tot = sum(v["bytes"] for v in summary.values())
    print("total bytes", tot, "| chars", sum(v["chars"] for v in summary.values()), "| sentences", sum(v["sentences"] for v in summary.values()))


if __name__ == "__main__":
    main()
