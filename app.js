/* HanziWrite 0.10.0 — HSK 3.0 writing app (3,000 characters, 10,708 sentences)
 * Stroke rendering and matching: hanzi-writer 3.7.3 (MIT)
 * Stroke data: hanzi-writer-data (Arphic Public License, 3,000-character extract) — see licences.html
 */
(function () {
  'use strict';

  var VERSION = '0.10.0';
  var META = window.HZ_LEVEL_META || [];        // [{id,label,chars,sentences}]
  var LEVEL_DATA = window.HZ_LEVELS || {};      // filled by data/hsk/hsk<id>.js
  var CHAR_LEVEL = window.HZ_CHAR_LEVEL || {};  // char -> level id

  var el = function (id) { return document.getElementById(id); };
  var writer = null;

  /* Sévérité : leniency + seuil de distance + indice automatique (mesuré, voir STATUS) */
  var LEVELS = {
    easy:   { leniency: 1.3,  avg: 420, hint: 2 },
    normal: { leniency: 1,    avg: 350, hint: 3 },
    strict: { leniency: 0.75, avg: 350, hint: 3 },
    expert: { leniency: 0.6,  avg: 350, hint: false }
  };
  var level = 'normal';
  var toneOn = true;
  var onboarded = false;
  var pro = false;
  var currentTone = 0;
  try {
    var savedLevel = localStorage.getItem('hanziwrite_proto_level');
    if (LEVELS[savedLevel]) { level = savedLevel; }
    toneOn = localStorage.getItem('hanziwrite_proto_tone') !== '0';
    onboarded = localStorage.getItem('hanziwrite_proto_onboarded') === '1';
    pro = localStorage.getItem('hanziwrite_proto_pro') === '1';
  } catch (e) {}

  function saveSetting(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  function quizOptions() {
    var L = LEVELS[level] || LEVELS.normal;
    return { leniency: L.leniency, averageDistanceThreshold: L.avg, showHintAfterMisses: L.hint };
  }

  function loadSet(key) {
    try { return new Set(JSON.parse(localStorage.getItem(key) || '[]')); }
    catch (e) { return new Set(); }
  }
  function saveSet(key, set) {
    try { localStorage.setItem(key, JSON.stringify(Array.from(set))); } catch (e) {}
  }

  var doneSet = loadSet('hanziwrite_proto_done');
  var sentDone = loadSet('hanziwrite_proto_sentences');

  /* --- État d'écran --- */
  var scr = 'home';        // 'home' | 'practice'
  var lvId = null;
  var lv = null;
  var mode = 'chars';      // 'chars' | 'sentences'
  var cIdx = 0;
  var sIdx = 0;
  var pos = 0;
  var currentStroke = 0;
  var charStrokes = 0;
  var animating = false;
  var done = false;
  var sentComplete = false;
  var advToken = 0;
  var loadingLevel = false;
  var pendingLevel = null;

  /* Palette de tons des apps FTL (ToneColorService, préréglage « intuitive ») */
  var TONE_COLORS = { 1: '#D32F2F', 2: '#A85D00', 3: '#2E6B32', 4: '#1976D2', 0: '#757575', 5: '#757575' };
  var TONE_NAMES = { 1: '1st tone', 2: '2nd tone', 3: '3rd tone', 4: '4th tone', 0: 'neutral tone', 5: 'neutral tone' };
  function toneColor(t) { if (!toneOn) { return '#23292f'; } return TONE_COLORS[t] || TONE_COLORS[5]; }

  function applyTone(tone) {
    var tc = toneColor(tone);
    document.body.style.setProperty('--tone', tc);
    el('tonebadge').textContent = TONE_NAMES[tone] || '';
    return tc;
  }

  function boardSize() {
    var w = Math.min(window.innerWidth - 72, 330);
    var h = Math.max(220, Math.min(w, window.innerHeight * 0.42));
    return Math.round(Math.max(220, Math.min(w, h)));
  }

  function setMessage(text, tone) {
    var m = el('message');
    m.textContent = text;
    m.className = 'message' + (tone ? ' ' + tone : '');
  }

  function setBar(frac) {
    el('bar').style.width = Math.max(0, Math.min(1, frac)) * 100 + '%';
  }

  function sentenceChars() { return lv && lv.sentences[sIdx] ? lv.sentences[sIdx].tn.length : 0; }

  function barReset() {
    setBar(mode === 'sentences' ? pos / Math.max(1, sentenceChars()) : 0);
  }

  function labelOf(id) {
    for (var i = 0; i < META.length; i++) { if (META[i].id === id) { return META[i].label; } }
    return id;
  }

  function isUnlocked(id) { return id === '1' || pro; }

  /* --- Accueil / niveaux --- */
  function levelStats(id) {
    var got = 0;
    doneSet.forEach(function (c) { if (CHAR_LEVEL[c] === id) { got++; } });
    return got;
  }

  function renderHome() {
    var grid = el('levels-grid');
    grid.innerHTML = '';
    META.forEach(function (m) {
      var locked = !isUnlocked(m.id);
      var got = levelStats(m.id);
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'lvl-card' + (locked ? ' locked' : '') + (!locked && got >= m.chars ? ' complete' : '');
      b.setAttribute('data-lvl', m.id);
      b.setAttribute('aria-label', m.label + ' — ' + (locked ? 'locked' : got + ' of ' + m.chars + ' characters written'));

      var name = document.createElement('span'); name.className = 'lvl-name'; name.textContent = m.label;
      var sub = document.createElement('span'); sub.className = 'lvl-sub'; sub.textContent = m.chars + ' characters · ' + m.sentences + ' sentences';
      b.appendChild(name); b.appendChild(sub);

      if (locked) {
        var lk = document.createElement('span'); lk.className = 'lvl-lock'; lk.textContent = '🔒 Unlock';
        b.appendChild(lk);
      } else {
        var pg = document.createElement('span'); pg.className = 'lvl-prog'; pg.textContent = got + ' / ' + m.chars;
        var bar = document.createElement('span'); bar.className = 'lvl-bar';
        var fill = document.createElement('span'); fill.className = 'lvl-fill';
        fill.style.width = (m.chars ? Math.round(100 * got / m.chars) : 0) + '%';
        bar.appendChild(fill);
        b.appendChild(pg); b.appendChild(bar);
      }

      b.addEventListener('click', function () { if (!animating) { onLevelClick(m.id); } });
      grid.appendChild(b);
    });
    el('home-note').textContent = pro
      ? 'All HSK levels unlocked — thank you!'
      : 'HSK 1 is free. HSK 2–9 unlock with one purchase.';
  }

  function onLevelClick(id) {
    if (!isUnlocked(id)) { pendingLevel = id; openPaywall(id); return; }
    openLevel(id);
  }

  function openLevel(id) {
    if (!isUnlocked(id)) { pendingLevel = id; openPaywall(id); return; }
    if (LEVEL_DATA[id]) { startLevel(id); return; }
    if (loadingLevel) { return; }
    loadingLevel = true;
    el('home-note').textContent = 'Loading ' + labelOf(id) + '…';
    var s = document.createElement('script');
    s.src = 'data/hsk/hsk' + id + '.js';
    s.onload = function () {
      loadingLevel = false;
      LEVEL_DATA = window.HZ_LEVELS || {};
      if (LEVEL_DATA[id]) { startLevel(id); } else { el('home-note').textContent = 'Level data missing.'; }
    };
    s.onerror = function () { loadingLevel = false; el('home-note').textContent = 'Could not load this level. Check your connection and try again.'; };
    document.head.appendChild(s);
  }

  function startLevel(id) {
    lvId = id;
    lv = LEVEL_DATA[id];
    scr = 'practice';
    el('home').hidden = true;
    el('practice').hidden = false;
    el('lvl-label').textContent = lv.label;
    el('btn-next').textContent = 'Next character →';
    mode = 'chars';
    cIdx = 0;
    sIdx = 0;
    pos = 0;
    setTab('chars');
    updateLevelProgress();
    selectChar(0);
    try { window.scrollTo(0, 0); } catch (e) {}
  }

  function updateLevelProgress() {
    if (!lv) { return; }
    el('lvl-progress').textContent = levelStats(lv.id) + ' / ' + lv.chars.length + ' written';
  }

  function goHome() {
    advToken += 1;
    if (writer) { writer.cancelQuiz(); }
    scr = 'home';
    lvId = null;
    lv = null;
    el('practice').hidden = true;
    el('home').hidden = false;
    renderHome();
    try { window.scrollTo(0, 0); } catch (e) {}
  }

  el('btn-back').addEventListener('click', function () { if (!animating) { goHome(); } });

  /* --- Rendu de la liste --- */
  function renderChips() {
    var nav = el('chips');
    nav.innerHTML = '';
    if (!lv) { return; }
    nav.className = 'chips' + (mode === 'sentences' ? ' sentences' : '');
    if (mode === 'chars') {
      var frag = document.createDocumentFragment();
      lv.chars.forEach(function (m, i) {
        var b = document.createElement('button');
        b.className = 'chip' + (i === cIdx ? ' active' : '') + (doneSet.has(m.c) ? ' done' : '');
        b.textContent = m.c;
        b.style.color = toneColor(m.t);
        b.setAttribute('aria-label', m.c + ' ' + m.p);
        b.addEventListener('click', function () { if (!animating) { selectChar(i); } });
        frag.appendChild(b);
      });
      nav.appendChild(frag);
    } else {
      lv.sentences.forEach(function (s, i) {
        var b = document.createElement('button');
        b.className = 'chip sentence' + (i === sIdx ? ' active' : '') + (sentDone.has(s.h) ? ' done' : '');
        b.textContent = s.h;
        b.setAttribute('aria-label', s.h + ' ' + s.t);
        b.addEventListener('click', function () { if (!animating) { selectSentence(i); } });
        nav.appendChild(b);
      });
    }
  }

  function renderSentence() {
    var s = lv.sentences[sIdx];
    if (!s) { return; }
    var box = el('sent-hanzi');
    box.innerHTML = '';
    var ci = 0;
    Array.from(s.h).forEach(function (ch) {
      var span = document.createElement('span');
      span.textContent = ch;
      if (ch >= '\u4e00' && ch <= '\u9fff') {
        var tone = s.tn[ci] !== undefined ? s.tn[ci] : 0;
        span.className = 's-char' + (ci === pos ? ' current' : '') + (ci < pos ? ' done' : '') + (ci > pos ? ' todo' : '');
        span.style.color = toneColor(tone);
        ci++;
      } else {
        span.className = 's-punct';
      }
      box.appendChild(span);
    });
    el('sent-pinyin').textContent = s.p;
    el('sent-meaning').textContent = s.t;
  }

  /* --- Données de tracé (tous niveaux chargés) --- */
  function findStrokes(ch) {
    for (var id in LEVEL_DATA) {
      if (LEVEL_DATA[id].strokes && LEVEL_DATA[id].strokes[ch]) { return LEVEL_DATA[id].strokes[ch]; }
    }
    return null;
  }

  /* --- Moteur de tracé --- */
  function makeWriter(ch, size, tone) {
    writer = HanziWriter.create('writer', ch, {
      width: size,
      height: size,
      padding: 14,
      showOutline: true,
      showCharacter: false,
      strokeColor: tone,
      outlineColor: '#d8cfbc',
      radicalColor: null,
      drawingColor: '#23292f',
      drawingWidth: 16,
      highlightColor: '#b5452f',
      highlightOnComplete: true,
      strokeAnimationSpeed: 1.5,
      delayBetweenStrokes: 180,
      showHintAfterMisses: 2,
      acceptBackwardsStrokes: false,
      charDataLoader: function (char, onLoad, onError) {
        var d = findStrokes(char);
        if (d) { onLoad(d); return; }
        var lid = CHAR_LEVEL[char];
        if (lid && !LEVEL_DATA[lid]) {
          var s = document.createElement('script');
          s.src = 'data/hsk/hsk' + lid + '.js';
          s.onload = function () {
            LEVEL_DATA = window.HZ_LEVELS || {};
            var x = findStrokes(char);
            if (x) { onLoad(x); } else { onError(new Error('No data for ' + char)); }
          };
          s.onerror = function () { onError(new Error('No data for ' + char)); };
          document.head.appendChild(s);
          return;
        }
        onError(new Error('No data for ' + char));
      },
      onLoadCharDataError: function () { setMessage('Character data failed to load.', 'warn'); },
      onCorrectStroke: handleCorrect,
      onMistake: handleMistake,
      onComplete: handleComplete
    });
  }

  function loadCharIntoWriter(ch, tone) {
    currentTone = tone;
    var tc = applyTone(tone);
    if (!writer) {
      makeWriter(ch, boardSize(), tc);
    } else {
      writer.updateColor('strokeColor', tc);
      writer.setCharacter(ch);
    }
    currentStroke = 0;
    done = false;
    writer.quiz(quizOptions());
  }

  function startQuiz(message) {
    currentStroke = 0;
    done = false;
    barReset();
    el('btn-next').hidden = true;
    writer.quiz(quizOptions());
    if (message) { setMessage(message); }
  }

  function selectChar(i) {
    advToken += 1;
    mode = 'chars';
    cIdx = ((i % lv.chars.length) + lv.chars.length) % lv.chars.length;
    var m = lv.chars[cIdx];
    sentComplete = false;
    pos = 0;
    el('headword').hidden = false;
    el('sentblock').hidden = true;
    el('btn-next').textContent = 'Next character →';
    el('char').textContent = m.c;
    el('pinyin').textContent = m.p;
    el('meaning').textContent = m.m;
    var st = findStrokes(m.c);
    charStrokes = st ? st.medians.length : 0;
    setBar(0);
    el('btn-next').hidden = true;
    renderChips();
    loadCharIntoWriter(m.c, m.t);
    setMessage('Write the character, stroke by stroke.');
  }

  function selectSentence(i) {
    advToken += 1;
    mode = 'sentences';
    sIdx = ((i % lv.sentences.length) + lv.sentences.length) % lv.sentences.length;
    el('headword').hidden = true;
    el('sentblock').hidden = false;
    el('btn-next').textContent = 'Next sentence →';
    el('btn-next').hidden = true;
    sentComplete = false;
    pos = 0;
    renderChips();
    loadSentenceChar(0);
  }

  function loadSentenceChar(p) {
    advToken += 1;
    var s = lv.sentences[sIdx];
    var c = { c: Array.from(s.h).filter(function (x) { return x >= '\u4e00' && x <= '\u9fff'; })[p], tone: s.tn[p] || 0 };
    pos = p;
    sentComplete = false;
    var st = findStrokes(c.c);
    charStrokes = st ? st.medians.length : 0;
    el('btn-next').hidden = true;
    renderSentence();
    setBar(p / Math.max(1, s.tn.length));
    loadCharIntoWriter(c.c, c.tone);
    setMessage('Trace ' + c.c + ' — character ' + (p + 1) + ' of ' + s.tn.length + '.');
  }

  function afterCharComplete() {
    var s = lv.sentences[sIdx];
    if (pos + 1 >= s.tn.length) {
      pos = s.tn.length;
      sentComplete = true;
      setBar(1);
      renderSentence();
      setMessage('Sentence complete! ✦', 'good');
      el('btn-next').textContent = 'Next sentence →';
      el('btn-next').hidden = false;
      sentDone.add(s.h);
      saveSet('hanziwrite_proto_sentences', sentDone);
      renderChips();
      return;
    }
    var token = ++advToken;
    setTimeout(function () {
      if (token !== advToken || mode !== 'sentences') { return; }
      loadSentenceChar(pos + 1);
    }, 700);
  }

  function handleCorrect(d) {
    currentStroke = d.strokeNum + 1;
    var left = d.strokesRemaining;
    var inChar = charStrokes ? (charStrokes - left) / charStrokes : 0;
    if (mode === 'sentences') {
      setBar((pos + inChar) / Math.max(1, sentenceChars()));
    } else {
      setBar(inChar);
    }
    if (left > 0) {
      setMessage('Stroke ' + (d.strokeNum + 1) + ' of ' + charStrokes + ' ✓', 'good');
    }
  }

  function handleMistake(d) {
    if (d.isBackwards) {
      setMessage('Right stroke, wrong direction — start from the other end.', 'warn');
    } else if (d.mistakesOnStroke === 1) {
      setMessage('Not this one. Try again.');
    } else if (d.mistakesOnStroke === 2) {
      setMessage('Watch the hint, then try again.', 'warn');
    } else {
      setMessage('Look at the stroke order, then try again.', 'warn');
    }
  }

  function handleComplete(d) {
    done = true;
    if (mode === 'chars') {
      setBar(1);
      if (d.totalMistakes === 0) {
        setMessage('Done — perfect first try! ✦', 'good');
      } else {
        setMessage('Done — ' + d.totalMistakes + (d.totalMistakes > 1 ? ' slips' : ' slip') + '. ✦', 'good');
      }
      el('btn-next').hidden = false;
      doneSet.add(lv.chars[cIdx].c);
      saveSet('hanziwrite_proto_done', doneSet);
      renderChips();
      updateLevelProgress();
      return;
    }
    var s = lv.sentences[sIdx];
    setBar((pos + 1) / Math.max(1, s.tn.length));
    setMessage('✓ ' + s.h + ' — character ' + (pos + 1) + ' of ' + s.tn.length + '.', 'good');
    afterCharComplete();
  }

  /* --- Boutons --- */
  el('btn-animate').addEventListener('click', function () {
    if (animating || !writer || !lv) { return; }
    animating = true;
    writer.cancelQuiz();
    var wasComplete = (mode === 'sentences' && sentComplete);
    if (!wasComplete) { done = false; el('btn-next').hidden = true; }
    currentStroke = 0;
    setMessage('Watch the stroke order.');
    writer.animateCharacter({
      onComplete: function () {
        animating = false;
        if (wasComplete) { setMessage('Sentence complete! ✦', 'good'); return; }
        setTimeout(function () {
          if (animating) { return; }
          if (mode === 'sentences') {
            startQuiz('Your turn — trace ' + Array.from(lv.sentences[sIdx].h).filter(function (x) { return x >= '\u4e00' && x <= '\u9fff'; })[pos] + '.');
          } else {
            startQuiz('Your turn — write the character.');
          }
        }, 800);
      }
    });
  });

  el('btn-hint').addEventListener('click', function () {
    if (animating || done || !writer) { return; }
    writer.highlightStroke(currentStroke);
    setMessage('Hint: watch the next stroke.');
  });

  el('btn-reset').addEventListener('click', function () {
    if (animating || !writer || !lv) { return; }
    if (mode === 'sentences') {
      writer.cancelQuiz();
      selectSentence(sIdx);
      return;
    }
    writer.cancelQuiz();
    startQuiz('Your turn — write the character.');
  });

  el('btn-next').addEventListener('click', function () {
    if (animating || !lv) { return; }
    if (mode === 'sentences') { selectSentence(sIdx + 1); }
    else { selectChar(cIdx + 1); }
  });

  /* --- Sélecteur de sévérité --- */
  function renderLevels() {
    Array.prototype.forEach.call(document.querySelectorAll('#levels .lvl'), function (b) {
      var on = b.getAttribute('data-level') === level;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function setLevel(v) {
    if (!LEVELS[v] || v === level) { return; }
    level = v;
    saveSetting('hanziwrite_proto_level', v);
    renderLevels();
    syncOptions();
    if (animating || scr !== 'practice' || !writer) { return; }
    if (mode === 'sentences' && sentComplete) { return; }
    startQuiz();
  }

  Array.prototype.forEach.call(document.querySelectorAll('#levels .lvl'), function (b) {
    b.addEventListener('click', function () {
      if (animating) { return; }
      setLevel(b.getAttribute('data-level'));
    });
  });

  /* --- Dialogues --- */
  var dlgOnboarding = el('dlg-onboarding');
  var dlgOptions = el('dlg-options');
  var dlgAbout = el('dlg-about');
  var dlgPaywall = el('dlg-paywall');
  var obStep = 1;

  function openDialog(d) {
    if (!d || d.open) { return; }
    if (d.showModal) { d.showModal(); } else { d.setAttribute('open', ''); }
  }
  function closeDialog(d) {
    if (!d) { return; }
    if (d.close) { d.close(); } else { d.removeAttribute('open'); }
  }

  function syncOptions() {
    Array.prototype.forEach.call(document.querySelectorAll('input[name="opt-level"]'), function (r) {
      r.checked = (r.value === level);
    });
    el('opt-tone').checked = toneOn;
  }

  el('btn-options').addEventListener('click', function () { syncOptions(); openDialog(dlgOptions); });
  el('btn-about').addEventListener('click', function () { openDialog(dlgAbout); });

  Array.prototype.forEach.call(document.querySelectorAll('input[name="opt-level"]'), function (r) {
    r.addEventListener('change', function () { if (r.checked) { setLevel(r.value); } });
  });

  el('opt-tone').addEventListener('change', function () {
    toneOn = el('opt-tone').checked;
    saveSetting('hanziwrite_proto_tone', toneOn ? '1' : '0');
    document.body.classList.toggle('mono', !toneOn);
    applyTone(currentTone);
    if (writer) { writer.updateColor('strokeColor', toneColor(currentTone)); }
    if (lv) {
      renderChips();
      if (mode === 'sentences') { renderSentence(); }
    }
  });

  el('opt-reset').addEventListener('click', function () {
    if (!window.confirm('Reset all progress? This clears the characters and sentences marked as done.')) { return; }
    doneSet.clear();
    sentDone.clear();
    saveSet('hanziwrite_proto_done', doneSet);
    saveSet('hanziwrite_proto_sentences', sentDone);
    if (lv) {
      renderChips();
      updateLevelProgress();
      if (mode === 'sentences') { renderSentence(); }
    }
    if (scr === 'home') { renderHome(); }
    setMessage('Progress reset. Ready to write again.');
  });

  el('opt-tour').addEventListener('click', function () { closeDialog(dlgOptions); openOnboarding(); });

  Array.prototype.forEach.call(document.querySelectorAll('[data-close]'), function (b) {
    b.addEventListener('click', function () { closeDialog(el(b.getAttribute('data-close'))); });
  });

  [dlgOnboarding, dlgOptions, dlgAbout, dlgPaywall].forEach(function (d) {
    if (!d) { return; }
    d.addEventListener('click', function (e) { if (e.target === d) { closeDialog(d); } });
  });

  /* --- Paywall (RevenueCat côté app native ; ici : déblocage de démonstration) --- */
  function openPaywall(id) {
    el('pw-lead').textContent = (id ? labelOf(id) + ' is part of the full version. ' : '') +
      'HSK 1 is free. One payment opens HSK 2–9.';
    el('pw-note').textContent = 'Prototype paywall — the button unlocks immediately. In the app the purchase goes through the App Store / Google Play via RevenueCat.';
    openDialog(dlgPaywall);
  }

  el('pay-unlock').addEventListener('click', function () {
    pro = true;
    saveSetting('hanziwrite_proto_pro', '1');
    closeDialog(dlgPaywall);
    renderHome();
    var next = pendingLevel;
    pendingLevel = null;
    if (next) { openLevel(next); }
  });

  el('pay-restore').addEventListener('click', function () {
    el('pw-note').textContent = pro
      ? 'Purchase restored: all HSK levels are unlocked.'
      : 'No purchase found on this device.';
  });

  /* --- Onboarding --- */
  function renderDots() {
    var dots = el('ob-dots');
    dots.innerHTML = '';
    for (var i = 1; i <= 3; i++) {
      var s = document.createElement('i');
      if (i === obStep) { s.className = 'on'; }
      dots.appendChild(s);
    }
  }

  function showObStep(n) {
    obStep = n;
    Array.prototype.forEach.call(dlgOnboarding.querySelectorAll('.ob-step'), function (st) {
      st.hidden = st.getAttribute('data-step') !== String(n);
    });
    el('ob-next').textContent = n === 3 ? 'Start writing' : 'Next →';
    el('ob-skip').hidden = (n === 3);
    renderDots();
  }

  function openOnboarding() { showObStep(1); openDialog(dlgOnboarding); }

  function finishOnboarding() {
    onboarded = true;
    saveSetting('hanziwrite_proto_onboarded', '1');
    closeDialog(dlgOnboarding);
  }

  el('ob-next').addEventListener('click', function () {
    if (obStep < 3) { showObStep(obStep + 1); } else { finishOnboarding(); }
  });
  el('ob-skip').addEventListener('click', finishOnboarding);
  dlgOnboarding.addEventListener('close', function () {
    if (!onboarded) { onboarded = true; saveSetting('hanziwrite_proto_onboarded', '1'); }
  });
  Array.prototype.forEach.call(dlgOnboarding.querySelectorAll('.ob-level'), function (b) {
    b.addEventListener('click', function () {
      setLevel(b.getAttribute('data-ob-level'));
      Array.prototype.forEach.call(dlgOnboarding.querySelectorAll('.ob-level'), function (x) {
        x.classList.toggle('active', x === b);
      });
    });
  });

  /* --- Onglets --- */
  function setTab(m) {
    el('tab-chars').classList.toggle('active', m === 'chars');
    el('tab-sentences').classList.toggle('active', m === 'sentences');
    el('tab-chars').setAttribute('aria-selected', m === 'chars' ? 'true' : 'false');
    el('tab-sentences').setAttribute('aria-selected', m === 'sentences' ? 'true' : 'false');
  }

  el('tab-chars').addEventListener('click', function () {
    if (animating || mode === 'chars' || !lv) { return; }
    setTab('chars');
    selectChar(cIdx);
  });

  el('tab-sentences').addEventListener('click', function () {
    if (animating || mode === 'sentences' || !lv) { return; }
    setTab('sentences');
    selectSentence(sIdx);
  });

  /* --- Redimensionnement (rotation) --- */
  var resizeTimer = null;
  window.addEventListener('resize', function () {
    if (!writer || scr !== 'practice') { return; }
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      var s = boardSize();
      var svg = document.querySelector('#writer svg');
      var cur = svg ? Math.round(svg.getBoundingClientRect().width) : 0;
      if (cur && Math.abs(cur - s) > 24) {
        writer.updateDimensions({ width: s, height: s, padding: 14 });
        if (animating) { return; }
        if (mode === 'sentences' && sentComplete) { return; }
        startQuiz();
      }
    }, 260);
  });

  /* --- Démarrage --- */
  document.body.classList.toggle('mono', !toneOn);
  renderLevels();
  syncOptions();
  renderHome();
  el('home').hidden = false;
  el('practice').hidden = true;
  if (!onboarded) { openOnboarding(); }

  /* Accroche de test */
  window.HanziWrite = {
    version: VERSION,
    levels: LEVELS,
    toneColor: toneColor,
    setLevel: setLevel,
    openLevel: openLevel,
    goHome: goHome,
    getState: function () {
      return {
        screen: scr, lvl: lvId, mode: mode, char: lv ? lv.chars[cIdx].c : null, cIdx: cIdx, sIdx: sIdx, pos: pos,
        done: done, sentComplete: sentComplete, level: level, toneOn: toneOn, onboarded: onboarded, pro: pro,
        currentStroke: currentStroke
      };
    }
  };
})();
