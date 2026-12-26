#!/usr/bin/env python3
"""HanziWrite — end-to-end suite with phone emulation and touch gestures.

Run:  python3 tests/e2e_phone.py
Needs: playwright (python) + chromium. Starts its own local HTTP server on port 8773.

Covers: fresh visit, onboarding, character mode (touch strokes: full, wrong, backwards, half),
animation + hint, sentence mode (all strokes by touch), options (level, tone colours, reset, tour),
about, reload persistence, rotation, icons/SEO files, licences and about pages, console errors.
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
    stroke: function (ch, si, frac, rev) {
      var med = window.HANZI_DATA[ch].medians[si];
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

    def load(self):
        self.page.goto(BASE, wait_until="load")
        self.page.evaluate(HELPERS)

    def state(self):
        return self.page.evaluate("window.HanziWrite ? window.HanziWrite.getState() : null")

    def msg(self):
        return self.page.inner_text("#message")

    def tap(self, sel):
        self.page.tap(sel)

    def stroke(self, ch, si, frac=1.0, rev=False, settle=0.12):
        pts = self.page.evaluate("(a) => window.__tp.stroke(a[0], a[1], a[2], a[3])", [ch, si, frac, rev])
        touch_draw(self.cdp, pts)
        time.sleep(settle)

    def draw_char(self, ch, settle=0.12):
        meds = self.page.evaluate("(c) => window.HANZI_DATA[c].medians.length", ch)
        for si in range(meds):
            self.stroke(ch, si, settle=settle)

    def wait_msg(self, needle, timeout=4.0):
        t0 = time.time()
        while time.time() - t0 < timeout:
            if needle in self.msg():
                return True
            time.sleep(0.1)
        return False


def http_code(path):
    try:
        with urllib.request.urlopen(BASE + path, timeout=5) as r:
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
            for p in ["", "index.html", "about.html", "licences.html", "robots.txt", "sitemap.xml", "manifest.webmanifest", "assets/og-image.png", "assets/icon-192.png", "assets/icon-512.png", "assets/apple-touch-icon.png", "assets/favicon.svg", "assets/favicon-32.png"]:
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
            s = app.state()
            check("fresh state: 一, normal level, not onboarded", s["char"] == "一" and s["level"] == "normal" and s["onboarded"] is False, s)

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
            check("dialog closed after onboarding, quiz ready", app.msg().startswith("Write the character") or app.msg().startswith("Your turn"), app.msg())

            # ---------- quick level buttons ----------
            app.tap("#levels .lvl[data-level=normal]")
            time.sleep(0.3)
            check("quick level button sets Normal", app.state()["level"] == "normal" and page.evaluate("document.querySelector('#levels .lvl[data-level=normal]').classList.contains('active')"))
            check("aria-pressed reflects level", page.evaluate("document.querySelector('#levels .lvl[data-level=normal]').getAttribute('aria-pressed')") == "true")

            # ---------- character 一, touch gesture ----------
            app.stroke("一", 0)
            time.sleep(0.3)
            s = app.state()
            check("touch stroke 一 accepted, char done", s["done"] is True, s)
            check("message after 一", "Done" in app.msg(), app.msg())
            check("bar at 100%", page.evaluate("document.getElementById('bar').style.width") == "100%")
            check("Next button visible", page.evaluate("!document.getElementById('btn-next').hidden"))
            check("done flag saved", "一" in page.evaluate("localStorage.getItem('hanziwrite_proto_done')"))
            app.tap("#btn-next")
            time.sleep(0.5)
            check("Next moves to 二", app.state()["char"] == "二", app.state()["char"])

            # ---------- wrong stroke, backwards, hint, animation ----------
            pts = page.evaluate("window.__tp.random()")
            touch_draw(cdp, pts)
            time.sleep(0.4)
            check("wrong stroke refused, message", "Not this one" in app.msg(), app.msg())
            check("wrong stroke leaves quiz at stroke 0", app.state()["currentStroke"] == 0, app.state()["currentStroke"])
            app.tap("#btn-hint")
            time.sleep(0.2)
            check("Hint button message", app.msg() == "Hint: watch the next stroke.", app.msg())

            app.tap("#btn-animate")
            time.sleep(0.3)
            check("Stroke order animation starts", app.msg() == "Watch the stroke order.", app.msg())
            check("animation returns to quiz", app.wait_msg("Your turn", 6.0), app.msg())

            # backwards stroke on 一
            app.tap("#chips .chip:nth-child(1)")
            time.sleep(0.5)
            app.stroke("一", 0, rev=True)
            time.sleep(0.3)
            check("backwards stroke refused with its own message", "wrong direction" in app.msg(), app.msg())

            # ---------- half stroke: Easy accepts, Expert refuses (二, first stroke) ----------
            app.tap("#chips .chip:nth-child(2)")
            time.sleep(0.5)
            app.tap("#levels .lvl[data-level=easy]")
            time.sleep(0.4)
            app.stroke("二", 0, frac=0.5)
            time.sleep(0.3)
            check("Easy accepts half stroke", app.state()["currentStroke"] == 1, (app.state(), app.msg()))
            app.tap("#levels .lvl[data-level=expert]")
            time.sleep(0.4)
            app.stroke("二", 0, frac=0.5)
            time.sleep(0.3)
            check("Expert refuses half stroke", app.state()["currentStroke"] == 0 and "Not this one" in app.msg(), (app.state(), app.msg()))
            app.tap("#levels .lvl[data-level=normal]")
            time.sleep(0.4)

            # ---------- options: open, tone colours ----------
            app.tap("#btn-options")
            time.sleep(0.3)
            check("options dialog opens", page.evaluate("document.getElementById('dlg-options').open"))
            check("options radio reflects current level", page.evaluate("document.querySelector('input[name=opt-level]:checked').value") == "normal")
            check("tone checkbox checked by default", page.evaluate("document.getElementById('opt-tone').checked") is True)
            app.tap(".switch")
            time.sleep(0.3)
            check("tone colours off -> body.mono", page.evaluate("document.body.classList.contains('mono')") is True)
            check("toneColor() returns ink when off", page.evaluate("HanziWrite.toneColor(1)") == "#23292f")
            check("tone setting saved", page.evaluate("localStorage.getItem('hanziwrite_proto_tone')") == "0")
            app.tap("#btn-options ~ *") if False else None
            page.evaluate("document.querySelector('[data-close=dlg-options]').click()")
            time.sleep(0.3)

            # ---------- reload persistence ----------
            page.reload(wait_until="load")
            page.evaluate(HELPERS)
            time.sleep(0.6)
            s = app.state()
            check("after reload: no onboarding", not page.evaluate("document.getElementById('dlg-onboarding').open"))
            check("after reload: level and tone persisted", s["level"] == "normal" and s["toneOn"] is False and s["onboarded"] is True, s)
            check("after reload: mono class restored", page.evaluate("document.body.classList.contains('mono')") is True)
            check("after reload: done set kept", "一" in page.evaluate("localStorage.getItem('hanziwrite_proto_done')"))

            app.tap("#btn-options")
            time.sleep(0.3)
            app.tap(".switch")
            time.sleep(0.3)
            check("tone colours back on", page.evaluate("document.body.classList.contains('mono')") is False and page.evaluate("HanziWrite.toneColor(1)") == "#D32F2F")
            page.evaluate("document.querySelector('[data-close=dlg-options]').click()")
            time.sleep(0.2)

            # ---------- reset progress ----------
            page.once("dialog", lambda d: d.accept())
            app.tap("#btn-options")
            time.sleep(0.3)
            app.tap("#opt-reset")
            time.sleep(0.4)
            check("reset progress clears storage", page.evaluate("localStorage.getItem('hanziwrite_proto_done')") == "[]" and page.evaluate("localStorage.getItem('hanziwrite_proto_sentences')") == "[]", page.evaluate("localStorage.getItem('hanziwrite_proto_done')"))
            check("reset leaves no done dot", page.evaluate("document.querySelectorAll('#chips .chip.done').length") == 0)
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
            check("about dialog opens with data/licence text", page.evaluate("document.getElementById('dlg-about').open") and "hanzi-writer-data" in about_text and "CC-CEDICT" in about_text)
            check("about dialog links to licences page", page.evaluate("!!document.querySelector('#dlg-about a[href=\"licences.html\"]')"))
            page.evaluate("document.querySelector('[data-close=dlg-about]').click()")
            time.sleep(0.2)

            # ---------- sentences (touch, all strokes) ----------
            app.tap("#tab-sentences")
            time.sleep(0.6)
            check("Sentences tab: sentence 你好。", norm(page.inner_text("#sent-hanzi")) == "你好。" and app.state()["mode"] == "sentences", page.inner_text("#sent-hanzi"))
            check("sentence first message", "Trace 你" in app.msg(), app.msg())
            check("sentence keeps both characters visible (no masking)", page.evaluate("document.querySelectorAll('#sent-hanzi .s-char').length") == 2 and norm(page.inner_text("#sent-hanzi")).startswith("你好"), page.inner_text("#sent-hanzi"))
            app.draw_char("你", settle=0.14)
            time.sleep(1.1)
            check("sentence advances to 好", app.state()["pos"] == 1 and "Trace 好" in app.msg(), (app.state(), app.msg()))
            app.draw_char("好", settle=0.14)
            time.sleep(0.6)
            check("sentence complete message", "Sentence complete" in app.msg(), app.msg())
            check("sentence done saved", "你好。" in page.evaluate("localStorage.getItem('hanziwrite_proto_sentences')"), page.evaluate("localStorage.getItem('hanziwrite_proto_sentences')")[:80])
            check("Next sentence button visible", page.evaluate("!document.getElementById('btn-next').hidden"))
            app.tap("#btn-next")
            time.sleep(0.6)
            check("Next sentence -> 请坐。", norm(page.inner_text("#sent-hanzi")) == "请坐。", page.inner_text("#sent-hanzi"))

            # ---------- rotation ----------
            page.set_viewport_size({"width": 844, "height": 390})
            time.sleep(0.6)
            page.set_viewport_size({"width": 390, "height": 844})
            time.sleep(0.6)
            check("rotation keeps sentence and no JS error", norm(page.inner_text("#sent-hanzi")) == "请坐。" and not app.errors, (norm(page.inner_text("#sent-hanzi")), app.errors[:2]))

            # ---------- accessibility basics ----------
            unnamed = page.evaluate("Array.from(document.querySelectorAll('button')).filter(b => !(b.innerText.trim() || b.getAttribute('aria-label'))).length")
            check("every button has a visible name or aria-label", unnamed == 0, unnamed)

            # ---------- licences and about pages ----------
            page.goto(BASE + "licences.html", wait_until="load")
            time.sleep(0.8)
            check("licences page: title", "licences" in page.title().lower())
            check("licences page: Arphic text loaded from file", "arphic public license" in page.inner_text("#apl")[:6000].lower(), page.inner_text("#apl")[:80])
            check("licences page: 7 Tatoeba attributions", page.evaluate("Array.from(document.querySelectorAll('li')).filter(li => li.textContent.includes('Tatoeba #')).length") == 7)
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
