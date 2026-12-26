#!/usr/bin/env node
/* HanziWrite — code-level tests (no dependency).
 * Run: node tests/test_code.mjs
 * Checks the data files, the pages, the SEO files and the asset dimensions.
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

/* ---------- Data ---------- */
const sandbox = { window: {} };
vm.runInNewContext(read('data/hanzi-data.js'), sandbox);
const DATA = sandbox.window.HANZI_DATA || {};
const META = sandbox.window.HANZI_META || [];
const SENTS = sandbox.window.HANZI_SENTENCES || [];

check('data: 33 characters in HANZI_DATA', Object.keys(DATA).length === 33, `got ${Object.keys(DATA).length}`);
check('data: 12 characters in HANZI_META', META.length === 12, `got ${META.length}`);
check('data: 10 sentences in HANZI_SENTENCES', SENTS.length === 10, `got ${SENTS.length}`);

let badMedians = [];
let outOfBox = [];
for (const [ch, d] of Object.entries(DATA)) {
  if (!Array.isArray(d.strokes) || !Array.isArray(d.medians) || d.strokes.length !== d.medians.length) { badMedians.push(ch); continue; }
  for (const m of d.medians) {
    if (!Array.isArray(m) || m.length < 2) { badMedians.push(ch); continue; }
    for (const [x, y] of m) {
      if (!(x >= 0 && x <= 1024 && y >= -200 && y <= 1024)) { outOfBox.push(ch); break; }
    }
  }
}
check('data: every entry has strokes == medians, medians >= 2 points', badMedians.length === 0, badMedians.join(','));
check('data: all median points inside 1024 x 1024 (y may be slightly negative)', outOfBox.length === 0, outOfBox.join(','));
check('data: total strokes > 100', Object.values(DATA).reduce((a, d) => a + d.medians.length, 0) > 100);
check('data: medians start and end differ for every stroke', Object.values(DATA).every((d) => d.medians.every((m) => m[0][0] !== m[m.length - 1][0] || m[0][1] !== m[m.length - 1][1])));

const metaBad = META.filter((m) => !m.char || !m.pinyin || !m.meaning || !(m.tone >= 1 && m.tone <= 4) || !DATA[m.char] || DATA[m.char].medians.length !== m.strokes);
check('meta: each of the 12 has char, pinyin, meaning, tone 1-4 and matching stroke count', metaBad.length === 0, metaBad.map((m) => m.char).join(','));
check('meta: no duplicate character', new Set(META.map((m) => m.char)).size === META.length);
check('meta: pinyin carries a tone mark', META.every((m) => /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(m.pinyin)));

let sentBad = [];
for (const s of SENTS) {
  if (!s.hanzi || !s.pinyin || !s.translation || !Array.isArray(s.chars)) { sentBad.push(s.hanzi); continue; }
  const cs = cjkChars(s.hanzi);
  if (cs.length !== s.chars.length) sentBad.push(s.hanzi + ' count');
  s.chars.forEach((c, i) => {
    if (!DATA[c.c]) sentBad.push(s.hanzi + ' missing ' + c.c);
    if (!(c.tone >= 1 && c.tone <= 4)) sentBad.push(s.hanzi + ' tone');
    if (cs[i] !== c.c) sentBad.push(s.hanzi + ' order ' + i);
  });
  if (!s.hanzi.endsWith('。')) sentBad.push(s.hanzi + ' punct');
}
check('sentences: fields complete, chars match hanzi order, all in DATA, tones 1-4', sentBad.length === 0, sentBad.slice(0, 5).join(','));
const sentChars = new Set(SENTS.flatMap((s) => s.chars.map((c) => c.c)));
const metaChars = new Set(META.map((m) => m.char));
check('sentences: every character has stroke data', Array.from(sentChars).every((c) => DATA[c]), Array.from(sentChars).filter((c) => !DATA[c]).join(''));
console.log(`INFO sentence characters: ${sentChars.size} distinct, ${Array.from(sentChars).filter((c) => !metaChars.has(c)).length} outside the 12 character cards`);

/* ---------- Pages ---------- */
const index = read('index.html');
const about = read('about.html');
const licences = read('licences.html');
const appjs = read('app.js');
const css = read('styles.css');

const titleM = index.match(/<title>([^<]+)<\/title>/);
check('index: title present, 20-70 chars, contains HanziWrite', !!titleM && titleM[1].length >= 20 && titleM[1].length <= 70 && titleM[1].includes('HanziWrite'), titleM && titleM[1]);
const descM = index.match(/<meta name="description" content="([^"]+)"/);
check('index: meta description 80-200 chars', !!descM && descM[1].length >= 80 && descM[1].length <= 200, descM && String(descM[1].length));
check('index: canonical URL', index.includes('<link rel="canonical" href="https://ftllab.github.io/hanziwrite-proto/">'));
check('index: og:title, og:description, og:image, og:url', ['og:title', 'og:description', 'og:image', 'og:url'].every((p) => index.includes(`property="${p}"`)));
check('index: twitter:card summary_large_image', index.includes('name="twitter:card" content="summary_large_image"'));
check('index: og:image file exists', exists('assets/og-image.png') && index.includes('assets/og-image.png'));
let ld = null;
try { ld = JSON.parse((index.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/) || [])[1]); } catch (e) {}
check('index: JSON-LD parses as SoftwareApplication HanziWrite', !!ld && ld['@type'] === 'SoftwareApplication' && ld.name === 'HanziWrite');
check('index: no leftover "prototype" in title', !(titleM && /prototype/i.test(titleM[1])));
check('index: dialogs present — onboarding, options, about', ['id="dlg-onboarding"', 'id="dlg-options"', 'id="dlg-about"'].every((x) => index.includes(x)));
check('index: version 0.9.0 shown in footer', index.includes('HanziWrite 0.9.0'));
check('index: landing text for search engines', index.includes('class="landing"') && index.includes('<h2 id="landing-title"'));
check('app.js: VERSION is 0.9.0', appjs.includes("var VERSION = '0.9.0'"));
check('app.js: four levels easy/normal/strict/expert', ['easy:', 'normal:', 'strict:', 'expert:'].every((k) => appjs.includes(k)));
check('styles.css: no syntax hazard (braces balanced)', (css.match(/{/g) || []).length === (css.match(/}/g) || []).length);
check('about.html: title and canonical', about.includes('<title>About HanziWrite') && about.includes('canonical'));
check('licences.html: Arphic, hanzi-writer, CC-CEDICT, Tatoeba present', ['Arphic', 'hanzi-writer', 'CC-CEDICT', 'Tatoeba'].every((k) => licences.includes(k)));
check('licences.html: 7 Tatoeba attributions with numbers', (licences.match(/Tatoeba #\d+/g) || []).length === 7, String((licences.match(/Tatoeba #\d+/g) || []).length));

/* every local src/href referenced by the pages exists */
const refs = new Set();
for (const html of [index, about, licences]) {
  for (const m of html.matchAll(/(?:src|href)="([^"#:]+)"/g)) {
    const r = m[1].split('?')[0];
    if (r.startsWith('http') || r.startsWith('./')) { if (r !== './') continue; if (r === './') continue; }
    if (r === './' || r === 'index.html') continue;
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
check('screenshots: all >= 20 KB', shotSizes.every((s) => s.bytes >= 20000), JSON.stringify(shotSizes.map((s) => s.bytes)));

/* ---------- Vendor ---------- */
check('vendor: hanzi-writer.min.js present and > 20 KB', exists('vendor/hanzi-writer.min.js') && fs.statSync(path.join(ROOT, 'vendor/hanzi-writer.min.js')).size > 20000);
check('vendor: ARPHICPL.TXT present, mentions Arphic', exists('vendor/ARPHICPL.TXT') && read('vendor/ARPHICPL.TXT').includes('Arphic'));
check('vendor: MIT texts present', exists('vendor/HANZI_WRITER_MIT.txt') && exists('vendor/COMPLETE_HSK_VOCABULARY_MIT.txt'));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.log('FAILURES:\n' + failures.map((f) => ' - ' + f).join('\n')); process.exit(1); }
