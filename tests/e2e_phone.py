#!/usr/bin/env python3
"""HanziWrite 0.10.0 — end-to-end suite with phone emulation and touch gestures.

Run:  python3 tests/e2e_phone.py
      HZ_BASE=https://ftllab.github.io/hanziwrite-proto/ python3 tests/e2e_phone.py   (live site)
Needs: playwright (python) + chromium. Starts its own local HTTP server on port 8773.

Covers: onboarding, home level selector (HSK 1 free, 2-9 locked), paywall + unlock, character mode
(touch strokes: full, wrong, backwards, half at Easy vs Expert), stroke order, hint, sentences
(complete sentence by touch), options (level, tone colours, reset, tour), reload persistence,
rotation, about / licences pages, console errors.
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8773
BASE = os.environ.get("HZ_BASE") or f"http://127.0.0.1:{PORT}/"
LIVE = bool(os.environ.get("HZ_BASE"))

RESULTS = []


def norm(t):
    return re.sub(r"\s+", "", t or "")


def check(name, cond, detail=""):
    ok = bool(cond)
    RESULTS.append({"name": name, "pass": ok, "detail": "" if ok else str(detail)[:400]})
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else " — " + str(detail)[:400]))
    return ok


HELPERS = r"""
window.__tp = (function () {
  function resample(pts, n) {
    var d = function (a, b) { return Math.hypot(a[0]-b[0], a[1]-b[1]); };
    var seg = [], L = 0;
    for (var i = 0; i < pts.length - 1; i++) { var l = d(pts[i], pts[i+1]); seg.push(l); L += l; }
    var out = [];
    for (var k = 0; k < n; k++) {
      var t = L * k / (n - 1), acc = 0, idx = 0;
      while (idx < seg.length && acc + seg[idx] < t) { acc += seg[idx]; idx++; }
      if (idx >= seg.length) { out.push(pts[pts.length-1]); continue; }
      var u = seg[idx] ? (t - acc) / seg[idx] : 0;
      out.push([pts[idx][0] + u*(pts[idx+1][0]-pts[idx][0]), pts[idx][1] + u*(pts[idx+1][1]-pts[idx][1])]);
    }
    return out;
  }
  function toScreen(pts) {
    var svg = document.querySelector('#writer svg');
    if (!svg) { return []; }
    var r = svg.getBoundingClientRect();
    var s = (r.width - 28) / 1024;
    return pts.map(function (p) {
      return [Math.round(r.left + 14 + p[0]*s), Math.round(r.top + r.height - 14 - 124*s - p[1]*s)];
    });
  }
  return {
    stroke: function (medians, si, frac, rev) {
      var med = medians[si];
      var n = 40;
      var pts = resample(med, n);
      if (frac && frac < 1) { pts = pts.slice(0, Math.max(2, Math.round(n * frac))); }
      if (rev) { pts = pts.slice().reverse(); }
      return toScreen(pts);
    },
    random: function () {
      var svg = document.querySelector('#writer svg');
      var r = svg.getBoundingClientRect();
      return [[r.left + r.width*0.15, r.top + r.height*0.2], [r.left + r.width*0.5, r.top + r.height*0.5], [r.left + r.width*0.85, r.top + r.height*0.8]];
    }
  };
})();
"""


def touch_draw(cdp, pts):
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": pts[0][0], "y": pts[0][1], "id": 1, "radiusX": 2, "radiusY": 2, "force": 1}]})
    for p in pts[1:]:
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": p[0], "y": p[1], "id": 1, "radiusX": 2, "radiusY": 2, "force": 1}]})
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})


class App:
    def __init__(self, page, cdp):
        self.page = page
        self.cdp = cdp
        self.errors = []
        page.on("pageerror", lambda e: self.errors.append("pageerror: " + str(e)))
        page.on("console", lambda m: self.errors.append("console: " + m.text) if m.type == "error" else None)

    def load(self, clear=True):
        self.page.goto(BASE, wait_until="load")
        if clear:
            self.page.evaluate("localStorage.clear()")
            self.page.reload(wait_until="load")
        self.page.evaluate(HELPERS)

    def state(self):
        return self.page.evaluate("window.HanziWrite ? window.HanziWrite.getState() : null")

    def msg(self):
        return self.page.inner_text("#message")

    def tap(self, sel):
        self.page.tap(sel)

    def medians(self, ch):
        return self.page.evaluate("(ch) => { for (const id in window.HZ_LEVELS) { const s = window.HZ_LEVELS[id].strokes; if (s && s[ch]) return s[ch].medians; } return null; }", ch)

    def stroke(self, ch, si, frac=1.0, rev=False, settle=0.12):
        meds = self.medians(ch)
        pts = self.page.evaluate("(a) => window.__tp.stroke(a[0], a[1], a[2], a[3])", [meds, si, frac, rev])
        touch_draw(self.cdp, pts)
        time.sleep(settle)

    def draw_char(self, ch, settle=0.12):
        meds = self.medians(ch)
        for si in range(len(meds)):
            self.stroke(ch, si, settle=settle)

    def wait_msg(self, needle, timeout=4.0):
        t0 = time.time()
        while time.time() - t0 < timeout:
            if needle in self.msg():
                return True
            time.sleep(0.1)
        return False

    def wait_state(self, pred, timeout=10.0):
        t0 = time.time()
        while time.time() - t0 < timeout:
            s = self.state()
            if s and pred(s):
                return True
            time.sleep(0.15)
        return False


def http_code(path):
    try:
        with urllib.request.urlopen(BASE + path, timeout=8) as r:
            return r.status, r.read()
    except Exception as e:
        return getattr(e, "code", 0), b""


def main():
    srv = None
    if not LIVE:
        srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(0.8)
    try:
        with sync_playwright() as pw:
            chrome = os.environ.get("HZ_CHROME") or "/Users/macmini/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
            browser = pw.chromium.launch(executable_path=chrome if os.path.exists(chrome) else None)
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="en-US")
            page = ctx.new_page()
            cdp = ctx.new_cdp_session(page)
            app = App(page, cdp)

            # ---------- static files ----------
            for p in ["", "index.html", "about.html", "licences.html", "robots.txt", "sitemap.xml", "manifest.webmanifest",
                      "assets/og-image.png", "assets/icon-192.png", "assets/icon-512.png", "assets/apple-touch-icon.png",
                      "assets/favicon.svg", "assets/favicon-32.png", "data/hsk/meta.js", "data/hsk/hsk1.js", "data/hsk/hsk79.js"]:
                code, _ = http_code(p)
                check(f"http 200: /{p}", code == 200, code)
            code, body = http_code("robots.txt")
            check("robots.txt references sitemap", b"Sitemap:" in body and b"Allow: /" in body)
            code, body = http_code("sitemap.xml")
            check("sitemap.xml has 3 urls", body.count(b"<loc>") == 3, body.count(b"<loc>"))
            code, body = http_code("manifest.webmanifest")
            try:
                man = json.loads(body)
                check("manifest parses, standalone, 2+ icons", man.get("display") == "standalone" and len(man.get("icons", [])) >= 2)
            except Exception as e:
                check("manifest parses", False, e)

            # ---------- fresh visit ----------
            app.load()
            check("page title", "HanziWrite" in page.title(), page.title())
            check("no horizontal overflow on 390x844", page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"), page.evaluate("[document.documentElement.scrollWidth, window.innerWidth]"))
            check("onboarding opens on fresh visit", page.evaluate("document.getElementById('dlg-onboarding').open"))
            check("onboarding step 1 visible, step 2 hidden", page.evaluate("!document.querySelector('.ob-step[data-step=\"1\"]').hidden && document.querySelector('.ob-step[data-step=\"2\"]').hidden"))

            # ---------- onboarding ----------
            app.tap("#ob-next")
            time.sleep(0.25)
            check("onboarding next -> step 2", page.evaluate("!document.querySelector('.ob-step[data-step=\"2\"]').hidden"))
            app.tap("#ob-next")
            time.sleep(0.25)
            check("onboarding next -> step 3, button says Start writing", page.evaluate("!document.querySelector('.ob-step[data-step=\"3\"]').hidden") and page.inner_text("#ob-next").strip() == "Start writing", page.inner_text("#ob-next"))
            app.tap(".ob-level[data-ob-level=expert]")
            time.sleep(0.2)
            check("onboarding level pick sets Expert", app.state()["level"] == "expert", app.state()["level"])
            app.tap("#ob-next")
            time.sleep(0.4)
            check("onboarding closes, flag saved", not page.evaluate("document.getElementById('dlg-onboarding').open") and page.evaluate("localStorage.getItem('hanziwrite_proto_onboarded')") == "1")
            check("level persisted to localStorage", page.evaluate("localStorage.getItem('hanziwrite_proto_level')") == "expert")

            # ---------- home: level selector ----------
            s = app.state()
            check("after onboarding: home screen, no level loaded", s["screen"] == "home" and s["lvl"] is None, s)
            check("home shows 7 level cards", page.evaluate("document.querySelectorAll('#levels-grid .lvl-card').length") == 7)
            check("HSK 1 is unlocked, HSK 2-9 are locked", page.evaluate("document.querySelectorAll('#levels-grid .lvl-card.locked').length") == 6 and not page.evaluate("document.querySelector('.lvl-card[data-lvl=\"1\"]').classList.contains('locked')"))
            check("home note sells the unlock", "HSK 1 is free" in page.inner_text("#home-note"))

            # ---------- locked level -> paywall ----------
            app.tap('.lvl-card[data-lvl="2"]')
            time.sleep(0.4)
            check("tapping a locked level opens the paywall", page.evaluate("document.getElementById('dlg-paywall').open"))
            check("paywall names the level and the price", "HSK 2" in page.inner_text("#pw-lead") and "€4.99" in page.inner_text("#dlg-paywall"))
            page.evaluate("document.querySelector('[data-close=dlg-paywall]').click()")
            time.sleep(0.3)
            check("closing the paywall stays on home", app.state()["screen"] == "home")

            # ---------- open HSK 1 ----------
            app.tap('.lvl-card[data-lvl="1"]')
            time.sleep(1.8)
            s = app.state()
            check("HSK 1 opens: 300 characters", s["screen"] == "practice" and s["lvl"] == "1" and page.evaluate("document.querySelectorAll('#chips .chip').length") == 300, s)
            check("first character is 爱 with pinyin, gloss, tone", page.inner_text("#char") == "爱" and "ài" in page.inner_text("#pinyin") and "love" in page.inner_text("#meaning") and "4th tone" in page.inner_text("#tonebadge"))
            check("level label and progress shown", page.inner_text("#lvl-label") == "HSK 1" and "0 / 300" in page.inner_text("#lvl-progress"))

            # ---------- draw 爱 by touch ----------
            app.draw_char("爱", settle=0.14)
            time.sleep(0.4)
            s = app.state()
            check("touch: 爱 completed", s["done"] is True and "Done" in app.msg(), (s, app.msg()))
            check("Next character button visible", page.evaluate("!document.getElementById('btn-next').hidden"))
            check("progress 1 / 300 written", "1 / 300" in page.inner_text("#lvl-progress"), page.inner_text("#lvl-progress"))
            check("done flag saved", "爱" in page.evaluate("localStorage.getItem('hanziwrite_proto_done')"))
            app.tap("#btn-next")
            time.sleep(0.5)
            check("Next moves to the second character (八)", app.state()["cIdx"] == 1 and page.inner_text("#char") == "八", page.inner_text("#char"))

            # ---------- wrong stroke, hint, animation, backwards ----------
            pts = page.evaluate("window.__tp.random()")
            touch_draw(cdp, pts)
            time.sleep(0.4)
            check("wrong stroke refused with message", "Not this one" in app.msg(), app.msg())
            check("wrong stroke leaves the quiz at stroke 0", app.state()["currentStroke"] == 0, app.state()["currentStroke"])
            app.tap("#btn-hint")
            time.sleep(0.2)
            check("Hint button message", app.msg() == "Hint: watch the next stroke.", app.msg())
            app.tap("#btn-animate")
            time.sleep(0.3)
            check("Stroke order animation starts", app.msg() == "Watch the stroke order.", app.msg())
            check("animation returns to the quiz", app.wait_msg("Your turn", 6.0), app.msg())
            app.stroke("八", 0, rev=True)
            time.sleep(0.3)
            check("backwards stroke refused with its own message", "wrong direction" in app.msg(), app.msg())

            # ---------- half stroke: Easy accepts, Expert refuses (八, first stroke) ----------
            app.tap("#levels .lvl[data-level=easy]")
            time.sleep(0.4)
            app.stroke("八", 0, frac=0.5)
            time.sleep(0.3)
            check("Easy accepts a half stroke", app.state()["currentStroke"] == 1, (app.state(), app.msg()))
            app.tap("#levels .lvl[data-level=expert]")
            time.sleep(0.4)
            app.stroke("八", 0, frac=0.5)
            time.sleep(0.3)
            check("Expert refuses a half stroke", app.state()["currentStroke"] == 0 and "Not this one" in app.msg(), (app.state(), app.msg()))
            app.tap("#levels .lvl[data-level=normal]")
            time.sleep(0.4)

            # ---------- options ----------
            app.tap("#btn-options")
            time.sleep(0.3)
            check("options dialog opens", page.evaluate("document.getElementById('dlg-options').open"))
            check("options radio reflects the current level", page.evaluate("document.querySelector('input[name=opt-level]:checked').value") == "normal")
            app.tap(".switch")
            time.sleep(0.3)
            check("tone colours off -> body.mono", page.evaluate("document.body.classList.contains('mono')") is True)
            check("toneColor() returns ink when off", page.evaluate("HanziWrite.toneColor(1)") == "#23292f")
            check("tone setting saved", page.evaluate("localStorage.getItem('hanziwrite_proto_tone')") == "0")
            page.evaluate("document.querySelector('[data-close=dlg-options]').click()")
            time.sleep(0.3)

            # ---------- reload persistence ----------
            page.reload(wait_until="load")
            page.evaluate(HELPERS)
            time.sleep(0.6)
            s = app.state()
            check("after reload: no onboarding, home screen", not page.evaluate("document.getElementById('dlg-onboarding').open") and s["screen"] == "home", s)
            check("after reload: level and tone persisted", s["level"] == "normal" and s["toneOn"] is False and s["onboarded"] is True, s)
            check("after reload: mono class restored", page.evaluate("document.body.classList.contains('mono')") is True)
            check("after reload: progress kept (1 / 300)", "1 / 300" in page.inner_text("#levels-grid .lvl-card[data-lvl=\"1\"] .lvl-prog"), page.inner_text("#levels-grid .lvl-card[data-lvl=\"1\"]"))
            app.tap("#btn-options")
            time.sleep(0.3)
            app.tap(".switch")
            time.sleep(0.3)
            check("tone colours back on", page.evaluate("document.body.classList.contains('mono')") is False and page.evaluate("HanziWrite.toneColor(1)") == "#D32F2F")
            page.evaluate("document.querySelector('[data-close=dlg-options]').click()")
            time.sleep(0.2)

            # ---------- sentences in HSK 1 ----------
            app.tap('.lvl-card[data-lvl="1"]')
            time.sleep(1.4)
            app.tap("#tab-sentences")
            time.sleep(0.8)
            check("Sentences tab: 739 sentences, first one 我爱我的家人。", page.evaluate("document.querySelectorAll('#chips .chip.sentence').length") == 739 and norm(page.inner_text("#sent-hanzi")) == "我爱我的家人。", norm(page.inner_text("#sent-hanzi")))
            check("sentence first message", "Trace 我" in app.msg(), app.msg())
            check("sentence keeps every character visible (no masking)", page.evaluate("document.querySelectorAll('#sent-hanzi .s-char').length") == 6)
            sent = page.evaluate("() => window.HZ_LEVELS['1'].sentences[0]")
            for i, ch in enumerate([c for c in sent["h"] if "\u4e00" <= c <= "\u9fff"]):
                app.draw_char(ch, settle=0.12)
                time.sleep(1.0)
            time.sleep(0.5)
            check("sentence completed by touch", "Sentence complete" in app.msg(), app.msg())
            check("sentence saved", sent["h"] in page.evaluate("localStorage.getItem('hanziwrite_proto_sentences')"))
            check("Next sentence button visible", page.evaluate("!document.getElementById('btn-next').hidden"))
            app.tap("#btn-next")
            time.sleep(0.6)
            check("Next sentence moves on", app.state()["sIdx"] == 1, app.state()["sIdx"])

            # ---------- rotation ----------
            page.set_viewport_size({"width": 844, "height": 390})
            time.sleep(0.6)
            page.set_viewport_size({"width": 390, "height": 844})
            time.sleep(0.6)
            check("rotation keeps the mode and no JS error", app.state()["mode"] == "sentences" and not app.errors, app.errors[:2])

            # ---------- reset progress ----------
            page.once("dialog", lambda d: d.accept())
            app.tap("#btn-options")
            time.sleep(0.3)
            app.tap("#opt-reset")
            time.sleep(0.4)
            check("reset progress clears storage", page.evaluate("localStorage.getItem('hanziwrite_proto_done')") == "[]" and page.evaluate("localStorage.getItem('hanziwrite_proto_sentences')") == "[]")
            page.evaluate("document.querySelector('[data-close=dlg-options]').click()")
            time.sleep(0.2)

            # ---------- replay tour ----------
            app.tap("#btn-options")
            time.sleep(0.3)
            app.tap("#opt-tour")
            time.sleep(0.4)
            check("Replay the tour reopens onboarding at step 1", page.evaluate("document.getElementById('dlg-onboarding').open") and page.evaluate("!document.querySelector('.ob-step[data-step=\"1\"]').hidden"))
            app.tap("#ob-skip")
            time.sleep(0.3)
            check("Skip closes onboarding", not page.evaluate("document.getElementById('dlg-onboarding').open"))

            # ---------- about dialog ----------
            app.tap("#btn-about")
            time.sleep(0.3)
            about_text = page.inner_text("#dlg-about")
            check("about dialog opens with licence text", page.evaluate("document.getElementById('dlg-about').open") and "hanzi-writer-data" in about_text and "HSK 3.0" in about_text)
            check("about dialog links to licences page", page.evaluate("!!document.querySelector('#dlg-about a[href=\"licences.html\"]')"))
            page.evaluate("document.querySelector('[data-close=dlg-about]').click()")
            time.sleep(0.2)

            # ---------- paywall: unlock everything ----------
            app.tap("#btn-back")
            time.sleep(0.5)
            check("back to home", app.state()["screen"] == "home")
            app.tap('.lvl-card[data-lvl="3"]')
            time.sleep(0.4)
            check("HSK 3 locked -> paywall", page.evaluate("document.getElementById('dlg-paywall').open"))
            app.tap("#pay-unlock")
            check("unlock sets pro and opens HSK 3", app.wait_state(lambda s: s["pro"] is True and s["screen"] == "practice" and s["lvl"] == "3", 8.0), app.state())
            check("HSK 3 has 300 characters after unlock", page.evaluate("document.querySelectorAll('#chips .chip').length") == 300)
            check("pro flag saved", page.evaluate("localStorage.getItem('hanziwrite_proto_pro')") == "1")
            app.tap("#btn-back")
            time.sleep(0.5)
            check("home: all levels unlocked", page.evaluate("document.querySelectorAll('#levels-grid .lvl-card.locked').length") == 0)
            check("home note thanks the purchase", "unlocked" in page.inner_text("#home-note").lower())

            # ---------- HSK 7-9 loads (1,200 characters) ----------
            app.tap('.lvl-card[data-lvl="79"]')
            ok79 = app.wait_state(lambda s: s["screen"] == "practice" and s["lvl"] == "79", 15.0)
            check("HSK 7-9 opens with 1,200 characters", ok79 and page.evaluate("document.querySelectorAll('#chips .chip').length") == 1200, app.state())
            check("HSK 7-9 label", page.inner_text("#lvl-label") == "HSK 7-9")

            # ---------- reload: pro persists, locked level opens directly ----------
            page.reload(wait_until="load")
            page.evaluate(HELPERS)
            time.sleep(0.8)
            s = app.state()
            check("reload: pro persisted, home shows unlocked", s["pro"] is True and page.evaluate("document.querySelectorAll('#levels-grid .lvl-card.locked').length") == 0)
            app.tap('.lvl-card[data-lvl="2"]')
            check("reload: HSK 2 opens without paywall", app.wait_state(lambda s: s["screen"] == "practice" and s["lvl"] == "2", 8.0) and not page.evaluate("document.getElementById('dlg-paywall').open"))

            # ---------- accessibility ----------
            unnamed = page.evaluate("Array.from(document.querySelectorAll('button')).filter(b => !(b.innerText.trim() || b.getAttribute('aria-label'))).length")
            check("every button has a visible name or aria-label", unnamed == 0, unnamed)

            # ---------- licences and about pages ----------
            page.goto(BASE + "licences.html", wait_until="load")
            time.sleep(0.8)
            check("licences page: title", "licences" in page.title().lower())
            check("licences page: Arphic text loaded from file", "arphic public license" in page.inner_text("#apl")[:6000].lower(), page.inner_text("#apl")[:80])
            check("licences page: 7 Tatoeba attributions", page.evaluate("Array.from(document.querySelectorAll('li')).filter(li => li.textContent.includes('Tatoeba #')).length") == 7)
            check("licences page: documents the HSK 3.0 list", "HSK 3.0" in page.inner_text("body"))
            page.goto(BASE + "about.html", wait_until="load")
            check("about page: h1 and content", page.inner_text("h1").strip() == "About HanziWrite" and "How the stroke check works" in page.inner_text("main"))

            # ---------- console errors ----------
            check("no JS errors or console errors during the whole run", len(app.errors) == 0, app.errors[:5])

            browser.close()
    finally:
        if srv:
            srv.terminate()

    passed = sum(1 for r in RESULTS if r["pass"])
    failed = len(RESULTS) - passed
    with open(os.path.join(ROOT, "tests", "e2e_report.json"), "w") as f:
        json.dump({"total": len(RESULTS), "passed": passed, "failed": failed, "results": RESULTS, "when": time.strftime("%Y-%m-%d %H:%M:%S")}, f, ensure_ascii=False, indent=2)
    print(f"\n{passed} passed, {failed} failed")
    if failed:
        print("FAILURES:")
        for r in RESULTS:
            if not r["pass"]:
                print(" -", r["name"], "—", r["detail"])
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
