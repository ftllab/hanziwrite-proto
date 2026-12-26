# HanziWrite tests

## Code tests (Node, no dependency)

    node tests/test_code.mjs

48 checks: HSK 3.0 corpus (7 levels, 3,000 characters, 10,708 sentences, stroke data for every
character, pinyin/tone/gloss, thresholds of the free level), pages and SEO tags, robots / sitemap /
manifest, PNG asset dimensions, licences page, vendor files. Exit code 1 on failure.

## Phone end-to-end (Playwright, touch gestures)

    python3 tests/e2e_phone.py
    HZ_BASE=https://ftllab.github.io/hanziwrite-proto/ python3 tests/e2e_phone.py   # against the live site

92 checks at 390x844, device scale 2, touch enabled. Strokes are sent as real touch events through
CDP (Input.dispatchTouchEvent) built from the character medians (resampled to 40 points).
Covers: fresh visit, onboarding (3 steps, Skip, level pick), home level selector (HSK 1 free,
HSK 2-9 locked), paywall (locked level -> paywall -> unlock -> level opens), character mode (full
stroke, wrong stroke, backwards stroke, half stroke at Easy vs Expert), stroke-order animation, Hint,
sentences (a full sentence drawn by touch, auto-advance, Next), options (level radio, tone colours
toggle, reset, replay tour), about, reload persistence, rotation, HSK 7-9 (1,200 characters),
accessibility names, licences and About pages, console errors.
Writes `tests/e2e_report.json`.

Needs: python playwright + a chromium. If the bundled browser revision is missing, the script falls
back to the cached Google Chrome for Testing (`HZ_CHROME` overrides the path).
