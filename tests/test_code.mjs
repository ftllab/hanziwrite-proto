#!/usr/bin/env node
/* HanziWrite — code-level tests (no dependency).
 * Run: node tests/test_code.mjs
 * Checks the HSK 3.0 corpus files, the pages, the SEO files and the asset dimensions.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const failures = [];

function check(name, cond, detail = '') {
  if (cond) { pass++; } else { fail++; failures.push(name + (detail ? ' — ' + detail : '')); }
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (!cond && detail ? ' — ' + detail : ''));
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const pngSize = (rel) => {
  const b = fs.readFileSync(path.join(ROOT, rel));
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length };
};
const CJK = /[\u4e00-\u9fff]/;
const cjkChars = (s) => Array.from(s).filter((c) => CJK.test(c));

/* ---------- Corpus ---------- */
const sbMeta = { window: {} };
vm.runInNewContext(read('data/hsk/meta.js'), sbMeta);
const META = sbMeta.window.HZ_LEVEL_META || [];
const CHAR_LEVEL = sbMeta.window.HZ_CHAR_LEVEL || {};
check('corpus: 7 level entries in HZ_LEVEL_META', META.length === 7, `got ${META.length}`);
check('corpus: labels HSK 1..6 + HSK 7-9', META.map((m) => m.label).join('|') === 'HSK 1|HSK 2|HSK 3|HSK 4|HSK 5|HSK 6|HSK 7-9', META.map((m) => m.label).join('|'));
check('corpus: 3,000 characters in CHAR_LEVEL', Object.keys(CHAR_LEVEL).length === 3000, String(Object.keys(CHAR_LEVEL).length));

const sb = { window: {} };
for (const m of META) vm.runInNewContext(read(`data/hsk/hsk${m.id}.js`), sb);
const LV = sb.window.HZ_LEVELS || {};
check('corpus: all 7 level scripts load and register', META.every((m) => !!LV[m.id]), META.filter((m) => !LV[m.id]).map((m) => m.id).join(','));

let totalChars = 0, totalSents = 0, bad = [], toneMissing = [], noStrokes = [], sentBad = [];
const seen = new Set();
for (const m of META) {
  const L = LV[m.id];
  if (!L) continue;
  totalChars += L.chars.length;
  totalSents += L.sentences.length;
  if (L.chars.length !== m.chars) bad.push(m.id + ' chars meta ' + m.chars + ' != ' + L.chars.length);
  if (L.sentences.length !== m.sentences) bad.push(m.id + ' sents meta ' + m.sentences + ' != ' + L.sentences.length);
  for (const c of L.chars) {
    if (seen.has(c.c)) bad.push('dup ' + c.c);
    seen.add(c.c);
    if (!c.c || !c.p || !c.m || !(c.t >= 0 && c.t <= 4)) bad.push(m.id + ' bad char ' + JSON.stringify(c));
    if (c.t > 0 && !/[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(c.p)) toneMissing.push(c.c + c.p + '/' + c.t);
    const st = L.strokes[c.c];
    if (!st || !Array.isArray(st.medians) || !Array.isArray(st.strokes) || st.strokes.length !== st.medians.length || st.medians.length < 1) noStrokes.push(c.c);
    else if (st.medians.some((mm) => !Array.isArray(mm) || mm.length < 2)) noStrokes.push(c.c + ' median');
  }
  for (const s of L.sentences) {
    const cs = cjkChars(s.h);
    if (!s.h || !s.p || !s.t || !Array.isArray(s.tn)) { sentBad.push(s.h + ' fields'); continue; }
    if (s.tn.length !== cs.length) sentBad.push(s.h + ' tn len');
    if (cs.some((c) => !CHAR_LEVEL[c])) sentBad.push(s.h + ' char outside corpus');
  }
}
check('corpus: 3,000 characters total', totalChars === 3000, String(totalChars));
check('corpus: 10,708 sentences total', totalSents === 10708, String(totalSents));
check('corpus: per-level counts match meta (300 x6, 1200)', META.every((m) => LV[m.id] && LV[m.id].chars.length === (m.id === '79' ? 1200 : 300) && LV[m.id].sentences.length === m.sentences), bad.slice(0, 5).join('; '));
check('corpus: every character has pinyin, tone 1-4 or 0, gloss', bad.length === 0, bad.slice(0, 5).join('; '));
check('corpus: every character has stroke data (strokes == medians)', noStrokes.length === 0, noStrokes.slice(0, 5).join(','));
check('corpus: every toned pinyin carries a tone mark', toneMissing.length === 0, toneMissing.slice(0, 5).join(','));
check('corpus: every sentence has hanzi, pinyin, translation, tones matching the characters', sentBad.length === 0, sentBad.slice(0, 5).join('; '));
check('corpus: HSK 1 is the free level (300 characters)', LV['1'].chars.length === 300 && LV['1'].sentences.length === 739);
check('corpus: HSK 7-9 has 1,200 characters', LV['79'].chars.length === 1200);
check('corpus: 2,700 characters and 9,969 sentences behind the paywall', 3000 - LV['1'].chars.length === 2700 && 10708 - LV['1'].sentences.length === 9969);

/* ---------- Pages ---------- */
const index = read('index.html');
const about = read('about.html');
const licences = read('licences.html');
const appjs = read('app.js');
const css = read('styles.css');

const titleM = index.match(/<title>([^<]+)<\/title>/);
check('index: title present, 20-70 chars, contains HanziWrite', !!titleM && titleM[1].length >= 20 && titleM[1].length <= 70 && titleM[1].includes('HanziWrite'), titleM && titleM[1]);
const descM = index.match(/<meta name="description" content="([^"]+)"/);
check('index: meta description 80-200 chars, mentions 3,000', !!descM && descM[1].length >= 80 && descM[1].length <= 200 && descM[1].includes('3,000'), descM && String(descM[1].length));
check('index: canonical URL', index.includes('<link rel="canonical" href="https://ftllab.github.io/hanziwrite-proto/">'));
check('index: og:title, og:description, og:image, og:url', ['og:title', 'og:description', 'og:image', 'og:url'].every((p) => index.includes(`property="${p}"`)));
check('index: twitter:card summary_large_image', index.includes('name="twitter:card" content="summary_large_image"'));
let ld = null;
try { ld = JSON.parse((index.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/) || [])[1]); } catch (e) {}
check('index: JSON-LD parses as SoftwareApplication HanziWrite 0.10.0', !!ld && ld['@type'] === 'SoftwareApplication' && ld.name === 'HanziWrite' && ld.version === '0.10.0', ld && ld.version);
check('index: home (level selector) and practice sections both present', index.includes('id="home"') && index.includes('id="levels-grid"') && index.includes('id="practice"'));
check('index: paywall dialog present with unlock button and price', index.includes('id="dlg-paywall"') && index.includes('id="pay-unlock"') && index.includes('€4.99'));
check('index: onboarding, options, about dialogs present', ['id="dlg-onboarding"', 'id="dlg-options"', 'id="dlg-about"'].every((x) => index.includes(x)));
check('index: loads meta.js and not the old 33-char data file', index.includes('data/hsk/meta.js') && !index.includes('data/hanzi-data.js'));
check('index: version 0.10.0 shown in footer', index.includes('HanziWrite 0.10.0'));
check('index: landing text mentions 3,000 characters and 10,708 sentences', index.includes('3,000 HSK 3.0 characters') && index.includes('10,708 example sentences'));
check('app.js: VERSION is 0.10.0', appjs.includes("var VERSION = '0.10.0'"));
check('app.js: four levels easy/normal/strict/expert', ['easy:', 'normal:', 'strict:', 'expert:'].every((k) => appjs.includes(k)));
check('app.js: paywall logic (pro flag, unlock)', appjs.includes("hanziwrite_proto_pro") && appjs.includes("pay-unlock"));
check('styles.css: braces balanced', (css.match(/{/g) || []).length === (css.match(/}/g) || []).length);
check('about.html: title, canonical, 3,000', about.includes('<title>About HanziWrite') && about.includes('canonical') && about.includes('3,000'));
check('licences.html: Arphic, hanzi-writer, CC-CEDICT, Tatoeba, HSK 3.0 present', ['Arphic', 'hanzi-writer', 'CC-CEDICT', 'Tatoeba', 'HSK 3.0'].every((k) => licences.includes(k)));
check('licences.html: 7 Tatoeba attributions with numbers', (licences.match(/Tatoeba #\d+/g) || []).length === 7, String((licences.match(/Tatoeba #\d+/g) || []).length));

const refs = new Set();
for (const html of [index, about, licences]) {
  for (const m of html.matchAll(/(?:src|href)="([^"#:]+)"/g)) {
    const r = m[1].split('?')[0];
    if (r.startsWith('http') || r === './' || r === 'index.html') continue;
    if (!r.startsWith('http')) refs.add(r);
  }
}
const missingRefs = Array.from(refs).filter((r) => !exists(r));
check('pages: every local src/href resolves to a file', missingRefs.length === 0, missingRefs.join(','));

/* ---------- SEO files ---------- */
const robots = read('robots.txt');
check('robots.txt: allows all, points to sitemap', robots.includes('User-agent: *') && robots.includes('Allow: /') && robots.includes('Sitemap: https://ftllab.github.io/hanziwrite-proto/sitemap.xml'));
const sitemap = read('sitemap.xml');
check('sitemap.xml: three URLs, valid lastmod', (sitemap.match(/<loc>/g) || []).length === 3 && sitemap.includes('2026-12-26'));
let man = null;
try { man = JSON.parse(read('manifest.webmanifest')); } catch (e) {}
check('manifest: name, standalone, icons exist', !!man && man.name === 'HanziWrite' && man.display === 'standalone' && man.icons.every((i) => exists(i.src)));

/* ---------- Assets ---------- */
const dims = { 'assets/icon-512.png': [512, 512], 'assets/icon-192.png': [192, 192], 'assets/apple-touch-icon.png': [180, 180], 'assets/favicon-32.png': [32, 32], 'assets/og-image.png': [1200, 630] };
for (const [f, [w, h]] of Object.entries(dims)) {
  if (!exists(f)) { check('asset ' + f, false, 'missing'); continue; }
  const s = pngSize(f);
  check(`asset ${f}: ${w}x${h}`, s.w === w && s.h === h, `${s.w}x${s.h}`);
}
const shots = fs.existsSync(path.join(ROOT, 'assets/screenshots')) ? fs.readdirSync(path.join(ROOT, 'assets/screenshots')).filter((f) => f.endsWith('.png')) : [];
check('screenshots: at least 8 PNG present', shots.length >= 8, `${shots.length}`);
const shotSizes = shots.map((f) => pngSize('assets/screenshots/' + f));
check('screenshots: all 780x1688 (390x844 @2x)', shotSizes.every((s) => s.w === 780 && s.h === 1688), JSON.stringify(shotSizes.map((s) => s.w + 'x' + s.h)));
check('screenshots: all >= 20 KB', shotSizes.every((s) => s.bytes >= 20000));

/* ---------- Vendor ---------- */
check('vendor: hanzi-writer.min.js present and > 20 KB', exists('vendor/hanzi-writer.min.js') && fs.statSync(path.join(ROOT, 'vendor/hanzi-writer.min.js')).size > 20000);
check('vendor: ARPHICPL.TXT present, mentions Arphic', exists('vendor/ARPHICPL.TXT') && read('vendor/ARPHICPL.TXT').includes('Arphic'));
check('vendor: MIT texts present', exists('vendor/HANZI_WRITER_MIT.txt') && exists('vendor/COMPLETE_HSK_VOCABULARY_MIT.txt'));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.log('FAILURES:\n' + failures.map((f) => ' - ' + f).join('\n')); process.exit(1); }
