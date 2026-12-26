#!/usr/bin/env python3
"""Génère data/hanzi-data.js (caractères + phrases) pour le prototype HanziWrite.

Sources :
  - ordre des traits : chanind/hanzi-writer-data (Arphic Public License) — JSON copiés tels quels
  - pinyin / gloses / tons / phrases : lexique HSK 1 du projet chinese-teacher
Usage :
  python3 tools/build_data.py                 # télécharge les caractères unitaires depuis GitHub
  python3 tools/build_data.py --all all.json  # lit un all.json déjà téléchargé (hors ligne)
"""
import argparse
import json
import os
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'data', 'hanzi-data.js')
HSK = '/Volumes/Cascade/projects/active/chinese-teacher/mobile/assets/lessons/hsk_level_1.json'
RAW_URL = 'https://raw.githubusercontent.com/chanind/hanzi-writer-data/master/data/%s.json'

BASE_CHARS = ['一', '二', '三', '人', '大', '小', '不', '好', '你', '我', '写', '学']
SENTENCES = ['你好。', '请坐。', '早上好。', '明天见。', '我不知道。',
             '我爱中国。', '我去学校。', '他在写字。', '请喝茶。', '请开门。']


def is_cjk(ch):
    return '\u4e00' <= ch <= '\u9fff'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--all', dest='all_json', default=None, help='chemin vers un all.json local')
    args = ap.parse_args()

    allj = json.load(open(args.all_json)) if args.all_json and os.path.exists(args.all_json) else None
    hsk = json.load(open(HSK))
    singles = {w['hanzi']: w for w in hsk if len(w['hanzi']) == 1}
    examples = {}
    for w in hsk:
        ex = w.get('example') or {}
        if ex.get('hanzi') and ex['hanzi'] not in examples:
            examples[ex['hanzi']] = ex

    chars = {}
    meta = []
    sentences = []

    for c in BASE_CHARS:
        w = singles[c]
        meta.append({'char': c, 'pinyin': w['pinyin_marked'], 'meaning': w['translation'].strip(),
                     'strokes': None, 'tone': (w.get('tones') or [0])[0]})
        chars[c] = None
    for s in SENTENCES:
        ex = examples[s]
        clist = []
        i = 0
        for ch in s:
            if not is_cjk(ch):
                continue
            tone = ex['tones'][i] if i < len(ex.get('tones', [])) else 0
            clist.append({'c': ch, 'tone': tone})
            chars[ch] = None
            i += 1
        sentences.append({'hanzi': s, 'pinyin': ex.get('pinyin', '').strip(),
                          'translation': ex.get('translation', '').strip(), 'chars': clist})

    # données de tracé : locales (all.json) ou téléchargées une par une
    for c in list(chars):
        if allj is not None and c in allj:
            chars[c] = allj[c]
        else:
            url = RAW_URL % urllib.parse.quote(c)
            with urllib.request.urlopen(url) as r:
                chars[c] = json.loads(r.read().decode('utf-8'))

    for m in meta:
        m['strokes'] = len(chars[m['char']]['medians'])

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write('/* Données : chanind/hanzi-writer-data (ARPHICPL.TXT, licence Arphic) — JSON non modifiés.\n')
        f.write('   Gloses, pinyin, tons et phrases : lexique HSK 1 du projet. */\n')
        f.write('window.HANZI_DATA = ' + json.dumps(chars, ensure_ascii=False, separators=(',', ':')) + ';\n')
        f.write('window.HANZI_META = ' + json.dumps(meta, ensure_ascii=False) + ';\n')
        f.write('window.HANZI_SENTENCES = ' + json.dumps(sentences, ensure_ascii=False) + ';\n')
    print('écrit', os.path.abspath(OUT))
    print('caractères:', len(chars), '| phrases:', len(sentences))


if __name__ == '__main__':
    main()
