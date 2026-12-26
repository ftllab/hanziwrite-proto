/* HanziWrite — prototype d'écriture (12 caractères HSK 1 + 10 phrases)
 * Rendu + ordre des traits : hanzi-writer 3.7.3 (MIT)
 * Données : hanzi-writer-data (Arphic Public License) — voir licences.html
 */
(function () {
  'use strict';

  var DATA = window.HANZI_DATA || {};
  var META = window.HANZI_META || [];
  var SENTS = window.HANZI_SENTENCES || [];

  var el = function (id) { return document.getElementById(id); };
  var writer = null;

  var mode = 'chars';        // 'chars' | 'sentences'
  var cIdx = 0;              // caractère courant (mode Characters)
  var sIdx = 0;              // phrase courante
  var pos = 0;               // caractère courant dans la phrase
  var currentStroke = 0;
  var charStrokes = 0;       // nombre de traits du caractère en cours
  var animating = false;
  var done = false;
  var sentComplete = false;
  var advToken = 0;
  /* Sévérité : leniency + seuil de distance + indice automatique (mesuré, voir STATUS) */
  var LEVELS = {
    easy:   { leniency: 1.3,  avg: 420, hint: 2 },
    normal: { leniency: 1,    avg: 350, hint: 3 },
    strict: { leniency: 0.75, avg: 350, hint: 3 },
    expert: { leniency: 0.6,  avg: 350, hint: false }
  };
  var VERSION = '0.9.0';
  var level = 'normal';
  var toneOn = true;
  var onboarded = false;
  var currentTone = 0;
  try {
    var savedLevel = localStorage.getItem('hanziwrite_proto_level');
    if (LEVELS[savedLevel]) { level = savedLevel; }
    toneOn = localStorage.getItem('hanziwrite_proto_tone') !== '0';
    onboarded = localStorage.getItem('hanziwrite_proto_onboarded') === '1';
  } catch (e) {}

  function saveSetting(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  function quizOptions() {
    var L = LEVELS[level] || LEVELS.normal;
    return { leniency: L.leniency, averageDistanceThreshold: L.avg, showHintAfterMisses: L.hint };
  }

  var doneSet = loadSet('hanziwrite_proto_done');
  var sentDone = loadSet('hanziwrite_proto_sentences');

  function loadSet(key) {
    try { return new Set(JSON.parse(localStorage.getItem(key) || '[]')); }
    catch (e) { return new Set(); }
  }
  function saveSet(key, set) {
    try { localStorage.setItem(key, JSON.stringify(Array.from(set))); } catch (e) {}
  }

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

  function sentenceChars() { return SENTS[sIdx] ? SENTS[sIdx].chars.length : 0; }

  function barReset() {
    setBar(mode === 'sentences' ? pos / Math.max(1, sentenceChars()) : 0);
  }

  /* --- Rendu de la liste --- */

  function renderChips() {
    var nav = el('chips');
    nav.innerHTML = '';
    nav.className = 'chips' + (mode === 'sentences' ? ' sentences' : '');
    if (mode === 'chars') {
      META.forEach(function (m, i) {
        var b = document.createElement('button');
        b.className = 'chip' + (i === cIdx ? ' active' : '') + (doneSet.has(m.char) ? ' done' : '');
        b.textContent = m.char;
        b.style.color = toneColor(m.tone);
        b.setAttribute('aria-label', m.char + ' ' + m.pinyin);
        b.addEventListener('click', function () { if (!animating) { selectChar(i); } });
        nav.appendChild(b);
      });
    } else {
      SENTS.forEach(function (s, i) {
        var b = document.createElement('button');
        b.className = 'chip sentence' + (i === sIdx ? ' active' : '') + (sentDone.has(s.hanzi) ? ' done' : '');
        b.textContent = s.hanzi;
        b.setAttribute('aria-label', s.hanzi + ' ' + s.translation);
        b.addEventListener('click', function () { if (!animating) { selectSentence(i); } });
        nav.appendChild(b);
      });
    }
  }

  function renderSentence() {
    var s = SENTS[sIdx];
    if (!s) { return; }
    var box = el('sent-hanzi');
    box.innerHTML = '';
    var ci = 0;
    Array.from(s.hanzi).forEach(function (ch) {
      var span = document.createElement('span');
      span.textContent = ch;
      if (ch >= '\u4e00' && ch <= '\u9fff') {
        var tone = s.chars[ci] ? s.chars[ci].tone : 0;
        span.className = 's-char' + (ci === pos ? ' current' : '') + (ci < pos ? ' done' : '') + (ci > pos ? ' todo' : '');
        span.style.color = toneColor(tone);
        ci++;
      } else {
        span.className = 's-punct';
      }
      box.appendChild(span);
    });
    el('sent-pinyin').textContent = s.pinyin.replace(/\s*[。？！]\s*$/, '');
    el('sent-meaning').textContent = s.translation;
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
        var d = DATA[char];
        if (d) { onLoad(d); } else { onError(new Error('No data for ' + char)); }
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
    cIdx = ((i % META.length) + META.length) % META.length;
    var m = META[cIdx];
    sentComplete = false;
    pos = 0;
    el('headword').hidden = false;
    el('sentblock').hidden = true;
    el('btn-next').textContent = 'Next character →';
    el('char').textContent = m.char;
    el('pinyin').textContent = m.pinyin;
    el('meaning').textContent = m.meaning;
    charStrokes = m.strokes;
    setBar(0);
    el('btn-next').hidden = true;
    renderChips();
    loadCharIntoWriter(m.char, m.tone);
    setMessage('Write the character, stroke by stroke.');
  }

  function selectSentence(i) {
    advToken += 1;
    mode = 'sentences';
    sIdx = ((i % SENTS.length) + SENTS.length) % SENTS.length;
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
    var s = SENTS[sIdx];
    var c = s.chars[p];
    pos = p;
    sentComplete = false;
    charStrokes = (DATA[c.c] && DATA[c.c].medians.length) || 0;
    el('btn-next').hidden = true;
    renderSentence();
    setBar(p / Math.max(1, s.chars.length));
    loadCharIntoWriter(c.c, c.tone);
    setMessage('Trace ' + c.c + ' — character ' + (p + 1) + ' of ' + s.chars.length + '.');
  }

  function afterCharComplete() {
    var s = SENTS[sIdx];
    if (pos + 1 >= s.chars.length) {
      pos = s.chars.length;
      sentComplete = true;
      setBar(1);
      renderSentence();
      setMessage('Sentence complete! ✦', 'good');
      el('btn-next').textContent = 'Next sentence →';
      el('btn-next').hidden = false;
      sentDone.add(s.hanzi);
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
      doneSet.add(META[cIdx].char);
      saveSet('hanziwrite_proto_done', doneSet);
      renderChips();
      return;
    }
    var s = SENTS[sIdx];
    setBar((pos + 1) / Math.max(1, s.chars.length));
    setMessage('✓ ' + s.chars[pos].c + ' — character ' + (pos + 1) + ' of ' + s.chars.length + '.', 'good');
    afterCharComplete();
  }

  /* --- Boutons --- */

  el('btn-animate').addEventListener('click', function () {
    if (animating || !writer) { return; }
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
            startQuiz('Your turn — trace ' + SENTS[sIdx].chars[pos].c + '.');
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
    if (animating || !writer) { return; }
    if (mode === 'sentences') {
      writer.cancelQuiz();
      selectSentence(sIdx);
      return;
    }
    writer.cancelQuiz();
    startQuiz('Your turn — write the character.');
  });

  el('btn-next').addEventListener('click', function () {
    if (animating) { return; }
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
    if (animating) { return; }
    if (mode === 'sentences' && sentComplete) { return; }
    startQuiz();
  }

  Array.prototype.forEach.call(document.querySelectorAll('#levels .lvl'), function (b) {
    b.addEventListener('click', function () {
      if (animating) { return; }
      setLevel(b.getAttribute('data-level'));
    });
  });

  /* --- Réglages, onboarding, à propos --- */
  var dlgOnboarding = el('dlg-onboarding');
  var dlgOptions = el('dlg-options');
  var dlgAbout = el('dlg-about');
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

  el('btn-options').addEventListener('click', function () {
    syncOptions();
    openDialog(dlgOptions);
  });

  el('btn-about').addEventListener('click', function () {
    openDialog(dlgAbout);
  });

  Array.prototype.forEach.call(document.querySelectorAll('input[name="opt-level"]'), function (r) {
    r.addEventListener('change', function () { if (r.checked) { setLevel(r.value); } });
  });

  el('opt-tone').addEventListener('change', function () {
    toneOn = el('opt-tone').checked;
    saveSetting('hanziwrite_proto_tone', toneOn ? '1' : '0');
    document.body.classList.toggle('mono', !toneOn);
    applyTone(currentTone);
    if (writer) { writer.updateColor('strokeColor', toneColor(currentTone)); }
    renderChips();
    if (mode === 'sentences') { renderSentence(); }
  });

  el('opt-reset').addEventListener('click', function () {
    if (!window.confirm('Reset all progress? This clears the characters and sentences marked as done.')) { return; }
    doneSet.clear();
    sentDone.clear();
    saveSet('hanziwrite_proto_done', doneSet);
    saveSet('hanziwrite_proto_sentences', sentDone);
    renderChips();
    if (mode === 'sentences') { renderSentence(); }
    setMessage('Progress reset. Ready to write again.');
  });

  el('opt-tour').addEventListener('click', function () {
    closeDialog(dlgOptions);
    openOnboarding();
  });

  Array.prototype.forEach.call(document.querySelectorAll('[data-close]'), function (b) {
    b.addEventListener('click', function () { closeDialog(el(b.getAttribute('data-close'))); });
  });

  [dlgOnboarding, dlgOptions, dlgAbout].forEach(function (d) {
    if (!d) { return; }
    d.addEventListener('click', function (e) { if (e.target === d) { closeDialog(d); } });
  });

  /* Onboarding */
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

  function openOnboarding() {
    showObStep(1);
    openDialog(dlgOnboarding);
  }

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
    if (animating || mode === 'chars') { return; }
    setTab('chars');
    selectChar(cIdx);
  });

  el('tab-sentences').addEventListener('click', function () {
    if (animating || mode === 'sentences') { return; }
    setTab('sentences');
    selectSentence(sIdx);
  });

  /* --- Redimensionnement (rotation) --- */
  var resizeTimer = null;
  window.addEventListener('resize', function () {
    if (!writer) { return; }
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

  document.body.classList.toggle('mono', !toneOn);
  renderLevels();
  syncOptions();

  /* --- Démarrage --- */
  if (!META.length) {
    setMessage('No character data.', 'warn');
  } else {
    selectChar(0);
    if (!onboarded) { openOnboarding(); }
  }

  /* Accroche de test */
  window.HanziWrite = {
    version: VERSION,
    levels: LEVELS,
    toneColor: toneColor,
    setLevel: setLevel,
    getState: function () {
      return {
        mode: mode, char: META[cIdx] ? META[cIdx].char : null, cIdx: cIdx, sIdx: sIdx, pos: pos,
        done: done, sentComplete: sentComplete, level: level, toneOn: toneOn, onboarded: onboarded,
        currentStroke: currentStroke
      };
    }
  };
})();
