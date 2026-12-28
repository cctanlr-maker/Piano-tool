(function () {
  'use strict';
  var C = window.PianoCore;
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
  function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage may be unavailable */ } }
  function load(k, d) { try { var s = localStorage.getItem(k); return s ? JSON.parse(s) : d; } catch (e) { return d; } }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function dayKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  var DEMO = [
    '# Demo tune (traditional). Replace with your own score file in the parent tools.',
    'title: Demo tune (Mary had a little lamb)',
    'meter: 4/4',
    'tempo: 90',
    'section: Whole tune | 1 | 4 | both',
    '1 | R: E4:1 D4:1 C4:1 D4:1 | L: r:4 | ok',
    '2 | R: E4:1 E4:1 E4:2 | L: r:4 | ok',
    '3 | R: D4:1 D4:1 D4:2 | L: r:4 | ok',
    '4 | R: E4:1 G4:1 G4:2 | L: r:4 | ok'
  ].join('\n');

  var S = {
    access: null, listen: null, live: null, idle: null, lastAct: null, ac: null,
    fill: { on: false, buf: [], timer: null, history: [] },
    scoreText: load('pp.score', null),
    log: load('pp.v1', { days: {}, sessions: [] }),
    score: null, saveT: null
  };
  if (typeof S.scoreText !== 'string' || !S.scoreText.trim()) S.scoreText = DEMO;
  // Song list: each entry is one score text. 'pp.score' from the earlier one-song version becomes the first song.
  S.songs = load('pp.songs', null);
  if (!Array.isArray(S.songs) || !S.songs.length) S.songs = [S.scoreText];
  S.cur = Math.min(Math.max(0, load('pp.cur', 0) | 0), S.songs.length - 1);
  S.scoreText = S.songs[S.cur];
  if (!S.log || !S.log.days) S.log = { days: {}, sessions: [] };

  /* ---------------- tabs ---------------- */
  var TABS = ['scales', 'piece', 'report'];
  function showTab(name) {
    stopSound();
    stopListen();
    setFill(false);
    TABS.forEach(function (t) {
      $('tab-' + t).hidden = t !== name;
      $('b-' + t).setAttribute('aria-selected', t === name ? 'true' : 'false');
    });
    $('kb-card').hidden = name !== 'scales';   // Songs: read the score, no falling note names
    if (name === 'report') renderReport();
    if (name === 'piece') renderPiece();
    previewCurrent();
  }
  TABS.forEach(function (t) { $('b-' + t).onclick = function () { showTab(t); }; });

  /* ---------------- MIDI ---------------- */
  function pill(kind, text) { var p = $('pill'); p.className = 'pill ' + (kind || ''); p.textContent = text; }
  $('connect').onclick = function () {
    if (!navigator.requestMIDIAccess) { pill('bad', 'No Web MIDI: use Chrome'); return; }
    navigator.requestMIDIAccess({ sysex: false }).then(function (a) {
      S.access = a; a.onstatechange = refreshMidi; refreshMidi();
    }).catch(function (e) { pill('bad', 'MIDI blocked (' + (e && e.name) + ')'); });
  };
  function refreshMidi() {
    var first = null;
    S.access.inputs.forEach(function (i) {
      i.onmidimessage = onMidi;
      if (!first || /casio/i.test((i.name || '') + ' ' + (i.manufacturer || ''))) first = i;
    });
    if (first) { pill('ok', 'Piano: ' + (first.name || 'MIDI device')); $('connect').hidden = true; }
    else { pill('bad', 'No piano found. Check the cable.'); $('connect').hidden = false; }
  }
  function onMidi(e) {
    var d = e.data;
    if (!d || d[0] >= 0xF0) return;
    var st = d[0] & 0xF0;
    if (st === 0x90 && d[2] > 0) onNote(d[1], d[2], e.timeStamp);
    else if (st === 0x80 || (st === 0x90 && d[2] === 0)) releaseKey(d[1]);
  }

  /* ---------------- practice minutes ---------------- */
  function activity(t) {
    if (S.lastAct !== null && t - S.lastAct <= 20000 && t >= S.lastAct) {
      var k = dayKey(new Date());
      S.log.days[k] = (S.log.days[k] || 0) + (t - S.lastAct) / 1000;
      saveSoon();
    }
    S.lastAct = t;
  }
  function saveSoon() { clearTimeout(S.saveT); S.saveT = setTimeout(function () { store('pp.v1', S.log); LogSync.minutes(); }, 1500); }
  document.addEventListener('visibilitychange', function () { if (document.hidden) store('pp.v1', S.log); });

  /* ---------------- on-screen keyboard and live feedback ---------------- */
  function lightKey(n, cls, name, need) { Stage.press(n, cls, name, need); }
  function releaseKey(n) { Stage.release(n); }
  function plainName(p) { return C.noteName(p).replace(/[0-9-]/g, ''); }
  function markWrong(e) { e.wrong = true; if (!e.rem) e.rem = e.pitches.slice(); ScoreStaff.wrong(e); }
  /* After a slip she often starts again from the top of this bar, or of the bar before.
     Each such restart is tracked beside the normal cursor. It is taken once two beats have matched,
     counting from the first note that did not fit where she was. The score is then cleared from there. */
  function playable(v, i) { while (v.evs[i] && (v.evs[i].unknown > 0 || !v.evs[i].pitches.length)) i++; return i; }
  function barStarts(v) {
    var at = Math.min(v.idx, v.evs.length - 1), out = [];
    for (var n = 0; n < 2 && at >= 0; n++) {
      while (at > 0 && v.evs[at - 1].bar === v.evs[at].bar) at--;
      out.push(at); at--;
    }
    return out;
  }
  function stepTry(v, t, note, expected) {
    var k = t.rem.indexOf(note);
    if (k < 0) return false;
    t.rem.splice(k, 1);
    t.at.push(t.i);                                   // where this note falls in the replay
    if (!expected) t.off = true;
    if (!t.rem.length) {
      if (t.off) t.since++;
      t.i = playable(v, t.i + 1);
      t.rem = v.evs[t.i] ? v.evs[t.i].pitches.slice() : [];
    }
    return true;
  }
  /* Only her latest attempt is scored: drop what she played there before, and close the gap in time. */
  function dropAttempt(v, t) {
    var ons = S.listen ? S.listen.ons : [];
    t.at.forEach(function (at, k) { if (ons[t.start + k]) ons[t.start + k].at = at; });
    v.replayAt = t.at[t.at.length - 1];
    for (var i = 0; i < t.start && i < ons.length; i++) if (ons[i].at >= t.from) break;
    if (i >= t.start || !ons[t.start]) return;
    var gap = ons[t.start].t - ons[i].t;
    for (var j = 0; j < i; j++) ons[j].t += gap;
    ons.splice(i, t.start - i);
  }
  function restartAt(v, t) {
    dropAttempt(v, t);
    var old = v.evs.slice(t.from);
    old.forEach(function (e) { e.ok = false; e.wrong = false; e.rem = null; });
    ScoreStaff.clear(old.map(function (e) { return { bar: e.bar, beatInBar: e.beatInBar }; }));
    for (var i = t.from; i < t.i; i++) { var e = v.evs[i]; if (e.unknown > 0 || !e.pitches.length) continue; e.ok = true; ScoreStaff.done(e); }
    if (v.evs[t.i]) v.evs[t.i].rem = t.rem.slice();
    v.idx = t.i; v.tries = [];
  }
  function judgePiece(v, note) {
    var cur = v.evs[v.idx];
    var expected = !!cur && (cur.rem || cur.pitches).indexOf(note) >= 0;
    var starts = v.evs.length ? barStarts(v).filter(function (s) { return s < v.idx; }) : [];
    v.tries = (v.tries || []).filter(function (t) { return stepTry(v, t, note, expected); });
    starts.forEach(function (s) {
      if (v.tries.some(function (t) { return t.from === s; })) return;
      var i = playable(v, s);
      if (!v.evs[i]) return;
      var t = { from: s, i: i, rem: v.evs[i].pitches.slice(), off: false, since: 0, at: [], start: S.listen ? S.listen.ons.length : 0 };
      if (stepTry(v, t, note, expected)) v.tries.push(t);
    });
    var back = v.tries.filter(function (t) { return t.off && t.since >= 2; }).sort(function (a, b) { return b.from - a.from; })[0];
    if (back) { restartAt(v, back); return { cls: 'ok' }; }
    return judgeNote(v, note);
  }

  function judgeLive(note) {
    var v = S.live;
    if (!v) return { cls: 'neu' };
    if (v.mode === 'scale') {
      if (v.both) return judgeBoth(v, note);
      if (!v.seq) {
        if (note % 12 === v.tonic) { v.seq = C.buildScaleSeq(note, v.oct); v.i = 1; v.dirty = true; return { cls: 'ok' }; }
        return { cls: 'bad', need: 'start on ' + plainName(60 + v.tonic) };
      }
      if (v.i < v.seq.length && note === v.seq[v.i]) { v.i++; return { cls: 'ok' }; }
      if (note === v.seq[0] && v.i > 1) { v.i = 1; return { cls: 'ok' }; }
      if (v.i >= v.seq.length) return { cls: 'neu' };
      return { cls: 'bad', need: C.noteName(v.seq[v.i]) };
    }
    return judgePiece(v, note);
  }
  function judgeNote(v, note) {
    var e = v.evs[v.idx];
    if (!e) return { cls: 'neu' };
    if (e.unknown > 0 || !e.pitches.length) { v.idx++; return { cls: 'neu' }; }
    if (!e.rem) e.rem = e.pitches.slice();
    var k = e.rem.indexOf(note);
    if (k >= 0) { e.rem.splice(k, 1); if (!e.rem.length) { v.idx++; e.ok = true; ScoreStaff.done(e); } return { cls: 'ok' }; }
    /* Already marked wrong and she carries on: follow her, up to two beats ahead. The missed beats stay red. */
    if (e.wrong) {
      for (var j = 1; j <= 2; j++) {
        var nx = v.evs[v.idx + j];
        if (!nx || nx.unknown > 0 || nx.pitches.indexOf(note) < 0) continue;
        for (var i = 1; i < j; i++) markWrong(v.evs[v.idx + i]);
        v.idx += j; nx.rem = nx.pitches.slice(); nx.rem.splice(nx.rem.indexOf(note), 1);
        if (!nx.rem.length) { v.idx++; nx.ok = true; ScoreStaff.done(nx); }
        return { cls: 'ok' };
      }
    }
    /* She goes back to fix a red note. */
    for (var b = v.idx - 1; b >= 0; b--) {
      var old = v.evs[b];
      if (!old.wrong || old.ok || !old.rem || old.rem.indexOf(note) < 0) continue;
      old.rem.splice(old.rem.indexOf(note), 1);
      if (!old.rem.length) { old.ok = true; ScoreStaff.done(old); }
      return { cls: 'ok' };
    }
    markWrong(e);
    return { cls: 'bad', need: e.rem.map(C.noteName).join(' + ') };
  }


  /* Both hands: v.seq holds the right-hand notes; the left hand is an octave lower. */
  function judgeBoth(v, note) {
    if (!v.seq) {
      if (note % 12 !== v.tonic) return { cls: 'bad', need: 'start on ' + plainName(60 + v.tonic) };
      if (v.first === null) { v.first = note; return { cls: 'ok' }; }
      if (note === v.first) return { cls: 'ok' };
      v.seq = C.buildScaleSeq(Math.min(v.first, note) + 12, v.oct); v.i = 1; v.got = []; v.dirty = true;
      return { cls: 'ok' };
    }
    if (v.i >= v.seq.length) return { cls: 'neu' };
    var want = [v.seq[v.i] - 12, v.seq[v.i]];
    if (want.indexOf(note) < 0) return { cls: 'bad', need: want.map(C.noteName).join(' + ') };
    if (v.got.indexOf(note) < 0) v.got.push(note);
    if (v.got.length === 2) { v.i++; v.got = []; }
    return { cls: 'ok' };
  }

  /* ---------------- written scale on a staff ---------------- */
  var KEYSP = {
    0: { 0: ['C', 0], 2: ['D', 0], 4: ['E', 0], 5: ['F', 0], 7: ['G', 0], 9: ['A', 0], 11: ['B', 0] },
    7: { 7: ['G', 0], 9: ['A', 0], 11: ['B', 0], 0: ['C', 0], 2: ['D', 0], 4: ['E', 0], 6: ['F', 1] },
    2: { 2: ['D', 0], 4: ['E', 0], 6: ['F', 1], 7: ['G', 0], 9: ['A', 0], 11: ['B', 0], 1: ['C', 1] },
    9: { 9: ['A', 0], 11: ['B', 0], 1: ['C', 1], 2: ['D', 0], 4: ['E', 0], 6: ['F', 1], 8: ['G', 1] },
    5: { 5: ['F', 0], 7: ['G', 0], 9: ['A', 0], 10: ['B', -1], 0: ['C', 0], 2: ['D', 0], 4: ['E', 0] },
    10: { 10: ['B', -1], 0: ['C', 0], 2: ['D', 0], 3: ['E', -1], 5: ['F', 0], 7: ['G', 0], 9: ['A', 0] }
  };
  var LIDX = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
  var STAFF = { notes: [] };
  function svgEl(tag, attrs, txt) {
    var e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (txt !== undefined) e.textContent = txt;
    return e;
  }
  function bothHands() { return $('sc-hand').value === 'both'; }
  function renderStaff(seq, curIdx) {
    var box = $('sc-staff'); if (!box) return;
    clear(box);
    STAFF.notes = [];
    if (bothHands()) { drawStaff(box, seq, false); drawStaff(box, seq.map(function (p) { return p - 12; }), true); }
    else drawStaff(box, seq, $('sc-hand').value === 'L');
    markStaff(curIdx || 0);
  }
  function drawStaff(box, seq, bass) {
    var pc = +$('sc-scale').value, sp = KEYSP[pc];
    var step = 11, W = 1000, H = 210, bottom = 150;
    var refPos = bass ? 4 + 7 * 2 : 2 + 7 * 4;           // G2 on the bottom bass line, E4 on the bottom treble line
    var minY = bottom - 8 * step;
    seq.forEach(function (p) {
      var s0 = sp[p % 12]; if (!s0) return;
      var ps = LIDX[s0[0]] + 7 * (Math.floor((p - s0[1]) / 12) - 1), yy = bottom - (ps - refPos) * step;
      if (yy - 50 < minY) minY = yy - 50;
    });
    var dy = Math.max(0, -minY + 8);
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + (H + dy), width: '100%', role: 'img' });
    var root = svgEl('g', { transform: 'translate(0,' + dy + ')' }); svg.appendChild(root);
    var i;
    for (i = 0; i < 5; i++) root.appendChild(svgEl('line', { x1: 70, x2: W - 14, y1: bottom - i * step * 2, y2: bottom - i * step * 2, stroke: 'rgba(255,255,255,.6)', 'stroke-width': 2 }));
    root.appendChild(svgEl('text', { x: 8, y: bottom - step * 3, fill: '#ffd43b', 'font-size': 20, 'font-weight': 700, 'font-family': 'Montserrat,sans-serif' }, bass ? 'LH' : 'RH'));
    root.appendChild(svgEl('text', { x: 8, y: bottom - step * 3 + 22, fill: '#cfcaf0', 'font-size': 13, 'font-family': 'Open Sans,sans-serif' }, bass ? 'bass' : 'treble'));
    var n = seq.length, x0 = 100, dx = (W - 40 - x0) / n;
    seq.forEach(function (p, k) {
      var s = sp[p % 12]; if (!s) return;
      var letter = s[0], acc = s[1], oct = Math.floor((p - acc) / 12) - 1;
      var pos = LIDX[letter] + 7 * oct, y = bottom - (pos - refPos) * step;
      var x = x0 + k * dx + dx / 2, g = svgEl('g', {});
      // ledger lines
      var top = bottom - 8 * step, ly;
      if (y > bottom + step / 2) for (ly = bottom + step * 2; ly <= y + 1; ly += step * 2) g.appendChild(svgEl('line', { x1: x - 17, x2: x + 17, y1: ly, y2: ly, stroke: 'rgba(255,255,255,.6)', 'stroke-width': 2 }));
      if (y < top - step / 2) for (ly = top - step * 2; ly >= y - 1; ly -= step * 2) g.appendChild(svgEl('line', { x1: x - 17, x2: x + 17, y1: ly, y2: ly, stroke: 'rgba(255,255,255,.6)', 'stroke-width': 2 }));
      var up = y > bottom - step * 4;
      g.appendChild(svgEl('line', { x1: up ? x + 11 : x - 11, x2: up ? x + 11 : x - 11, y1: y, y2: up ? y - 40 : y + 40, stroke: '#fff', 'stroke-width': 2.5 }));
      var head = svgEl('ellipse', { cx: x, cy: y, rx: 12.5, ry: 9.5, transform: 'rotate(-18 ' + x + ' ' + y + ')', fill: '#fff' });
      g.appendChild(head);
      if (acc) g.appendChild(svgEl('text', { x: x - 34, y: y + 8, fill: '#fff', 'font-size': 26, 'font-weight': 700 }, acc > 0 ? '\u266f' : '\u266d'));
      var lab = svgEl('text', { x: x, y: 196, 'text-anchor': 'middle', fill: '#cfcaf0', 'font-size': 17, 'font-weight': 700, 'font-family': 'Montserrat,sans-serif' }, letter + (acc > 0 ? '\u266f' : acc < 0 ? '\u266d' : ''));
      g.appendChild(lab);
      root.appendChild(g);
      STAFF.notes.push({ k: k, head: head, lab: lab });
    });
    box.appendChild(svg);
  }
  function markStaff(cur) {
    STAFF.notes.forEach(function (o) {
      var k = o.k;
      var done = k < cur, now = k === cur;
      o.head.setAttribute('fill', done ? '#2fd47a' : now ? '#ffd43b' : '#fff');
      o.head.setAttribute('stroke', now ? '#fff' : 'none'); o.head.setAttribute('stroke-width', now ? 3 : 0);
      o.lab.setAttribute('fill', done ? '#8bf0b8' : now ? '#ffd43b' : '#cfcaf0');
    });
  }

  /* ---------------- stage (falling notes) ---------------- */
  function evsFromSeq(seq) {
    var both = bothHands();
    return seq.map(function (p, i) { return { absBeat: i, bar: 0, pitches: both ? [p - 12, p] : [p], unknown: 0, dur: 1 }; });
  }
  function withDur(evs) {
    evs.forEach(function (e, i) { var nx = evs[i + 1]; e.dur = nx ? Math.max(0.5, Math.min(2, nx.absBeat - e.absBeat)) : 1; });
    return evs;
  }
  function viewFor(evs) {
    var lo = 999, hi = 0;
    evs.forEach(function (e) { e.pitches.forEach(function (p) { if (p < lo) lo = p; if (p > hi) hi = p; }); });
    if (lo > hi) { lo = 55; hi = 72; }
    lo = lo - (lo % 12); hi = hi + (12 - (hi % 12));
    if (hi - lo < 24) hi = lo + 24;
    if (hi - lo > 48) { hi = lo + 48; }
    Stage.setView(lo, hi);
  }
  function defaultScaleSeq() {
    var pc = +$('sc-scale').value, oct = +$('sc-oct').value, left = $('sc-hand').value === 'L';
    var base = left ? 48 : 60, start = base + ((pc - base % 12) + 12) % 12;
    return C.buildScaleSeq(start, oct);
  }
  function previewScale() {
    if (S.listen) return;
    var evs = evsFromSeq(defaultScaleSeq());
    viewFor(evs); Stage.setEvents(evs, 0); Stage.clearKeys(); Stage.setHints(false);
    renderStaff(defaultScaleSeq(), 0);
  }
  function previewPiece() {
    if (S.listen || !S.score) return;
    var r = range(), evs;
    try { evs = withDur(C.buildExpected(S.score, r.from, r.to, r.hands)); } catch (e) { evs = []; }
    viewFor(evs); Stage.setEvents(evs, 0); Stage.clearKeys(); Stage.setHints(false);
    ScoreStaff.show($('pc-staff'), S.score, r.from, r.to, r.hands);
  }
  function previewCurrent() { if (!$('tab-scales').hidden) previewScale(); else if (!$('tab-piece').hidden) previewPiece(); }
  function syncStage() {
    var v = S.live; if (!v) return;
    if (v.mode === 'scale') {
      if (v.dirty) { v.dirty = false; var evs = evsFromSeq(v.seq); viewFor(evs); Stage.setEvents(evs, v.i); Stage.setHints(true); renderStaff(v.seq, v.i); }
      else if (v.seq) { Stage.setIndex(v.i); markStaff(v.i); }
    } else {
      Stage.setIndex(v.idx);
      var e = v.evs[v.idx];
      ScoreStaff.follow(e ? { bar: e.bar, beat: e.beatInBar } : null);
    }
  }
  Stage.init($('stage'));
  Stage.setHints(false);

  /* ---------------- listening ---------------- */
  function startListen(kind, idleMs, onDone, onProgress) {
    stopListen();
    S.listen = { kind: kind, ons: [], started: false, idleMs: idleMs, onDone: onDone, onProgress: onProgress };
  }
  function stopListen() {
    clearTimeout(S.idle); S.idle = null; S.listen = null; S.live = null; Stage.setHints(false);
    $('sc-start').textContent = '\u25b6 Start'; $('sc-start').classList.remove('rec');
    $('pc-start').textContent = '\u25b6 Start'; $('pc-start').classList.remove('rec');
  }
  function finishListen() {
    var L = S.listen;
    if (!L) return;
    stopListen();
    L.onDone(L.ons);
  }
  function armIdle(ms) {
    clearTimeout(S.idle);
    S.idle = setTimeout(finishListen, ms || S.listen.idleMs);
  }
  function onNote(note, vel, t) {
    activity(t);
    if (S.fill.on) { lightKey(note, 'neu', C.noteName(note), ''); fillCollect(note); return; }
    var L = S.listen;
    if (!L) { lightKey(note, 'neu', C.noteName(note), ''); return; }
    var at = S.live ? S.live.idx : 0;
    var j = judgeLive(note);
    if (S.live && S.live.replayAt !== undefined) { at = S.live.replayAt; delete S.live.replayAt; }
    lightKey(note, j.cls, C.noteName(note), j.need || '');
    syncStage();
    L.started = true;
    L.ons.push({ t: t, note: note, vel: vel, at: at });
    if (L.onProgress) L.onProgress(L);
  }

  function starsHtml(n) {
    var s = el('div', 'stars');
    for (var i = 1; i <= 3; i++) { var x = el('span', i <= n ? '' : 'off', '\u2605'); s.appendChild(x); }
    s.setAttribute('aria-label', n + ' out of 3 stars');
    return s;
  }
  function parentDetails(lines) {
    var d = el('details'); d.appendChild(el('summary', null, 'Details for grown-ups'));
    var ul = el('ul', 'plist');
    if (!lines.length) lines = ['Nothing to flag.'];
    lines.forEach(function (l) { ul.appendChild(el('li', null, l)); });
    d.appendChild(ul);
    return d;
  }
  function addSession(s) {
    s.ts = Date.now();
    S.log.sessions.push(s);
    if (S.log.sessions.length > 200) S.log.sessions.splice(0, S.log.sessions.length - 200);
    store('pp.v1', S.log);
    LogSync.add(s);
  }

  /* ---------------- scales ---------------- */
  function scaleLabel() {
    var sel = $('sc-scale');
    return sel.options[sel.selectedIndex].text;
  }
  $('sc-start').onclick = function () {
    if (S.listen) { finishListen(); return; }
    var oct = +$('sc-oct').value, total = oct * 14 + 1;
    $('sc-result').hidden = true; clear($('sc-strip'));
    startListen('scale', 0, finishScale, function (L) {
      $('sc-status').textContent = 'Great! Keep going. Press Stop when you finish.';
    });
    S.live = { mode: 'scale', tonic: +$('sc-scale').value, oct: oct, seq: null, i: 0, both: bothHands(), first: null, got: [] };
    var gs = evsFromSeq(defaultScaleSeq()); viewFor(gs); Stage.setEvents(gs, 0); Stage.clearKeys(); Stage.setHints(true); renderStaff(defaultScaleSeq(), 0);
    $('sc-start').textContent = '\u25a0 Stop'; $('sc-start').classList.add('rec');
    $('sc-status').textContent = 'Play each note as it reaches the keys. Press Stop when you finish.';
  };
  function finishScale(ons) {
    var pc = +$('sc-scale').value, oct = +$('sc-oct').value, label = scaleLabel();
    var box = $('sc-result'); clear(box); box.hidden = false;
    var res = C.evaluateScale(ons, pc, oct, bothHands());
    var fb = C.scaleFeedback(res, label.split(' ')[0]);
    $('sc-status').textContent = 'Press Start to play again.';
    if (res.error) {
      fb.child.forEach(function (l) { box.appendChild(el('div', 'say', l)); });
      if (fb.parent.length) box.appendChild(parentDetails(fb.parent));
      return;
    }
    var ratio = res.ok / res.total, stars = (ratio >= 0.95 && res.extra === 0) ? 3 : ratio >= 0.8 ? 2 : 1;
    box.appendChild(starsHtml(stars));
    if (stars >= 2) Stage.confetti(stars === 3 ? 110 : 45);
    fb.child.forEach(function (l) { box.appendChild(el('div', 'say', l)); });
    box.appendChild(parentDetails(fb.parent));
    var strip = $('sc-strip'); clear(strip);
    var kind = {};
    res.pairs.forEach(function (x) { if (x.e !== null) kind[x.e] = x.kind; });
    res.seq.forEach(function (p, i) {
      var k = kind[i], c = k === 'ok' ? 'ok' : k === 'missed' ? 'miss' : 'bad';
      strip.appendChild(el('span', 'chip ' + c, C.noteName(p)));
    });
    addSession({ kind: 'scale', label: label + ' ' + (bothHands() ? 'both hands' : $('sc-hand').value === 'R' ? 'RH' : 'LH') + ' ' + oct + ' oct', acc: ratio, stars: stars });
  }

  /* ---------------- piece ---------------- */
  function parseCurrent() { S.score = C.parseScore(S.scoreText); return S.score; }
  function countUnknown(sc) {
    var n = 0;
    sc.bars.forEach(function (b) { ['R', 'L'].forEach(function (h) { b[h].forEach(function (t) { if (t.p) t.p.forEach(function (p) { if (p === null) n++; }); }); }); });
    return n;
  }
  function titleOf(text) { return C.parseScore(text).title || 'Untitled score'; }
  function keep() { S.songs[S.cur] = S.scoreText; store('pp.songs', S.songs); store('pp.cur', S.cur); }
  /* One drop-down, A to Z, so a long list stays one line. A search box appears once there are many songs. */
  function renderSongs() {
    var sel = $('pc-song'), find = $('pc-find'); clear(sel);
    find.hidden = S.songs.length <= 8;
    if (find.hidden) find.value = '';
    var q = find.value.trim().toLowerCase();
    var list = S.songs.map(function (text, i) { return { i: i, title: titleOf(text) }; })
      .filter(function (s) { return !q || s.title.toLowerCase().indexOf(q) >= 0; })
      .sort(function (a, b) { return a.title.localeCompare(b.title, 'en-GB', { numeric: true }); });
    var hasCur = list.some(function (s) { return s.i === S.cur; });
    if (!hasCur) {
      var head = el('option', null, list.length ? 'Choose a song (' + list.length + ' found)' : 'No song matches');
      head.value = ''; sel.appendChild(head);
    }
    list.forEach(function (s) { var o = el('option', null, s.title); o.value = s.i; sel.appendChild(o); });
    sel.value = hasCur ? String(S.cur) : '';
  }
  function chooseSong(i) { $('pc-find').value = ''; openSong(i); }
  $('pc-song').onchange = function () { if (this.value !== '') chooseSong(+this.value); };
  $('pc-find').oninput = renderSongs;
  $('pc-find').onkeydown = function (e) {
    if (e.key !== 'Enter') return;
    var first = Array.prototype.filter.call($('pc-song').options, function (o) { return o.value !== ''; })[0];
    if (first) chooseSong(+first.value);
  };
  function openSong(i) {
    stopListen(); setFill(false); stopSound();
    S.cur = i; S.scoreText = S.songs[i]; S.fill.history = []; keep();
    $('pc-section').value = 'custom'; clear($('pc-section'));
    $('pc-result').hidden = true; msg('');
    $('pc-status').textContent = 'Press Start. Read the music and play. Green notes are right. Red notes need another try. Press Stop when you finish.';
    renderPiece();
  }
  /* A file with the same title as a saved song replaces it; otherwise it is added. The demo tune is dropped. */
  function addSong(text) {
    var title = titleOf(text);
    if (S.songs.length === 1 && S.songs[0] === DEMO) S.songs = [];
    var i = S.songs.map(titleOf).indexOf(title);
    if (i < 0) i = S.songs.push(text) - 1; else S.songs[i] = text;
    S.cur = i; S.scoreText = text; store('pp.songs', S.songs);
    return i;
  }
  function renderPiece() {
    renderSongs();
    var sc = parseCurrent();
    $('pc-title').textContent = sc.title || 'Untitled score';
    $('pc-meta').textContent = sc.bars.length + ' bars, ' + countUnknown(sc) + ' notes still unknown. Target tempo ' + sc.tempo + '.';
    var sel = $('pc-section'), prev = sel.value; clear(sel);
    var nums = sc.bars.map(function (b) { return b.n; });
    var lo = nums.length ? Math.min.apply(null, nums) : 1, hi = nums.length ? Math.max.apply(null, nums) : 1;
    var secs = sc.sections.length ? sc.sections : [{ name: 'Whole piece', from: lo, to: hi, hands: 'both' }];
    secs.forEach(function (s, i) { var o = el('option', null, s.name); o.value = i; sel.appendChild(o); });
    var oc = el('option', null, 'Custom range'); oc.value = 'custom'; sel.appendChild(oc);
    sel.value = (prev && sel.querySelector('option[value="' + prev + '"]')) ? prev : '0';
    S.secs = secs;
    applySection();
    var ta = $('pc-text'); if (ta.value !== S.scoreText) ta.value = S.scoreText;
    renderErrors();
  }
  function applySection() {
    stopSound();
    var v = $('pc-section').value;
    if (v === 'custom' || !S.secs || !S.secs[+v]) return;
    var s = S.secs[+v];
    $('pc-from').value = s.from; $('pc-to').value = s.to; $('pc-hands').value = s.hands;
    $('pc-bar').value = s.from;
    previewCurrent();
  }
  $('pc-section').onchange = applySection;
  ['pc-from', 'pc-to', 'pc-hands'].forEach(function (id) { $(id).onchange = function () { stopSound(); $('pc-section').value = 'custom'; previewCurrent(); }; });
  ['sc-scale', 'sc-hand', 'sc-oct'].forEach(function (id) { $(id).onchange = previewCurrent; });
  function renderErrors() {
    var ul = $('pc-errors'); clear(ul);
    (S.score ? S.score.errors : []).forEach(function (e) { ul.appendChild(el('li', null, e)); });
  }
  function range() {
    var f = Math.max(1, parseInt($('pc-from').value, 10) || 1), t = Math.max(f, parseInt($('pc-to').value, 10) || f);
    return { from: f, to: t, hands: $('pc-hands').value };
  }

  $('pc-start').onclick = function () {
    stopSound();
    if (S.listen) { finishListen(); return; }
    setFill(false);
    var sc = parseCurrent(); renderErrors();
    if (sc.errors.length) { $('pc-status').textContent = 'The score has errors. Open parent tools to fix them first.'; return; }
    $('pc-result').hidden = true;
    startListen('piece', 0, finishPiece, function (L) {
      $('pc-status').textContent = 'Great! Keep going. Press Stop when you finish.';
    });
    var rg = range();
    S.live = { mode: 'piece', evs: withDur(C.buildExpected(sc, rg.from, rg.to, rg.hands)), idx: 0 };
    viewFor(S.live.evs); Stage.setEvents(S.live.evs, 0); Stage.clearKeys(); Stage.setHints(true);
    ScoreStaff.show($('pc-staff'), sc, rg.from, rg.to, rg.hands);
    if (S.live.evs.length) ScoreStaff.follow({ bar: S.live.evs[0].bar, beat: S.live.evs[0].beatInBar });
    $('pc-start').textContent = '\u25a0 Stop'; $('pc-start').classList.add('rec');
    $('pc-status').textContent = 'Read the music and play. Press Stop when you finish.';
    $('pc-staff').scrollIntoView({ block: 'start', behavior: 'smooth' });   // both rows on screen while she plays
  };

  function finishPiece(ons) {
    var box = $('pc-result'); clear(box); box.hidden = false;
    $('pc-status').textContent = 'Press Start to play again.';
    if (!ons.length) { box.appendChild(el('div', 'say', 'I did not hear any notes.')); return; }
    var r = range(), sc = S.score;
    var res = C.evaluate(sc, r.from, r.to, r.hands, ons), fb = C.feedback(res, sc);
    if (res.stars !== null) { box.appendChild(starsHtml(res.stars)); if (res.stars >= 2) Stage.confetti(res.stars === 3 ? 110 : 45); }
    fb.child.forEach(function (l) { box.appendChild(el('div', 'say', l)); });
    var heat = el('div', 'heat');
    var errs = {};
    for (var n = r.from; n <= r.to; n++) {
      var B = res.bars[n]; if (!B) continue;
      var err = B.wrong + B.missed + B.partial * 0.5 + B.extra * 0.5;
      var cls = B.graded === 0 ? 'g0' : err === 0 ? 'g1' : err <= 1 ? 'g2' : 'g3';
      if (B.graded && err) errs[n] = err;
      var s = el('span', cls, '' + n);
      s.title = B.graded === 0 ? 'Not graded' : (err === 0 ? 'All right' : 'Needs practice');
      heat.appendChild(s);
    }
    box.appendChild(heat);
    box.appendChild(el('div', 'hint', 'Green: all right. Amber and red: practise. Grey: not graded.'));
    box.appendChild(parentDetails(fb.parent));
    addSession({
      kind: 'piece', label: (sc.title || 'Piece') + ' bars ' + r.from + '\u2013' + r.to + ' (' + (r.hands === 'both' ? 'both hands' : r.hands === 'R' ? 'RH' : 'LH') + ')',
      acc: res.accuracy, stars: res.stars, errs: errs
    });
  }

  /* ---- parent tools ---- */
  var parseT = null;
  $('pc-text').oninput = function () {
    S.scoreText = this.value; keep();
    clearTimeout(parseT); parseT = setTimeout(function () { parseCurrent(); renderErrors(); updateMeta(); renderSongs(); }, 300);
  };
  function updateMeta() {
    var sc = S.score;
    $('pc-title').textContent = sc.title || 'Untitled score';
    $('pc-meta').textContent = sc.bars.length + ' bars, ' + countUnknown(sc) + ' notes still unknown. Target tempo ' + sc.tempo + '.';
  }
  function setText(t) { S.scoreText = t; keep(); $('pc-text').value = t; parseCurrent(); renderErrors(); updateMeta(); previewCurrent(); }
  function msg(t) { $('pc-fillmsg').textContent = t; }

  function setFill(on) {
    S.fill.on = on; clearTimeout(S.fill.timer); S.fill.buf = [];
    var b = $('pc-fill'); b.textContent = on ? 'Stop filling' : 'Fill ? by playing'; b.classList.toggle('rec', on);
    if (!on && $('pc-fillmsg')) { /* keep last message */ }
  }
  $('pc-fill').onclick = function () {
    if (S.fill.on) { setFill(false); msg('Stopped filling.'); return; }
    stopListen();
    setFill(true);
    msg('Filling bar ' + (+$('pc-bar').value || 1) + (($('pc-fillhand').value === 'L') ? ' (left hand)' : ($('pc-fillhand').value === 'R') ? ' (right hand)' : '') + '. Play the next unknown note(s) on the piano.');
  };
  function fillCollect(note) {
    if (S.fill.buf.indexOf(note) < 0) S.fill.buf.push(note);
    clearTimeout(S.fill.timer);
    S.fill.timer = setTimeout(function () {
      var notes = S.fill.buf; S.fill.buf = [];
      var bar = +$('pc-bar').value || 1;
      var r = C.fillNext(S.scoreText, bar, notes, $('pc-fillhand').value);
      if (r.filled) { S.fill.history.push(S.scoreText); setText(r.text); msg('Bar ' + bar + ': filled with ' + r.name + '.'); }
      else msg('Bar ' + bar + ' has no unknown notes left (or does not exist).');
    }, 300);
  }
  $('pc-typego').onclick = function () {
    var bar = +$('pc-bar').value || 1, hand = $('pc-fillhand').value;
    var r = C.fillTyped(S.scoreText, bar, hand, $('pc-type').value);
    if (r.count) { S.fill.history.push(S.scoreText); setText(r.text); $('pc-type').value = ''; }
    msg(r.error ? r.error : 'Bar ' + bar + ': entered ' + r.names.join(', ') + '.');
  };
  $('pc-type').onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); $('pc-typego').click(); } };
  $('pc-undo').onclick = function () {
    var t = S.fill.history.pop();
    if (t === undefined) { msg('Nothing to undo.'); return; }
    setText(t); msg('Undone.');
  };
  $('pc-copy').onclick = function () {
    try { navigator.clipboard.writeText(S.scoreText).then(function () { msg('Score text copied.'); }, function () { msg('Copy was blocked. Select the text and copy it by hand.'); }); }
    catch (e) { msg('Copy was blocked. Select the text and copy it by hand.'); }
  };
  var removeArmed = false;
  $('pc-remove').onclick = function () {
    var btn = this;
    if (!removeArmed) { removeArmed = true; btn.textContent = 'Tap again to remove'; setTimeout(function () { removeArmed = false; btn.textContent = 'Remove this song'; }, 4000); return; }
    removeArmed = false; btn.textContent = 'Remove this song';
    S.songs.splice(S.cur, 1);
    if (!S.songs.length) S.songs = [DEMO];
    S.scoreText = S.songs[0]; S.cur = 0; openSong(0);
  };
  $('pc-file').onchange = function () {
    var files = Array.prototype.slice.call(this.files || []);
    this.value = '';
    if (!files.length) return;
    Promise.all(files.map(function (f) { return f.text(); })).then(function (texts) {
      var bad = 0, last = null;
      texts.forEach(function (t) {
        var sc = C.parseScore(t);
        if (!sc.bars.length) { bad++; return; }        // not a score file
        last = addSong(t);
      });
      if (last !== null) openSong(last);
      $('pc-status').textContent = bad ? bad + ' file(s) were not song files and were not added.' : 'Song added. Press Start.';
    });
  };

  /* ---- review sound ---- */
  /* The piano sounds the notes itself when it can take them over USB. Otherwise the device makes a simple tone. */
  function pianoOut() {
    var pick = null;
    if (S.access && S.access.outputs) S.access.outputs.forEach(function (o) {
      var name = (o.name || '') + ' ' + (o.manufacturer || '');
      if (o.state === 'disconnected' || /through/i.test(name)) return;
      if (!pick || /casio/i.test(name)) pick = o;
    });
    return pick;
  }
  function rangeNotes(r, sc) {
    var spb = 60 / (sc.tempo || 80), out = [];
    sc.bars.forEach(function (b) {
      if (b.n < r.from || b.n > r.to) return;
      ['R', 'L'].forEach(function (h) {
        if ((r.hands === 'R' && h === 'L') || (r.hands === 'L' && h === 'R')) return;
        b[h].forEach(function (t) {
          if (!t.p) return;
          var at = ((b.n - r.from) * sc.beats + t.beat) * spb;
          t.p.forEach(function (p) { if (p !== null) out.push({ p: p, at: at, len: t.sustain * spb }); });
        });
      });
    });
    return out;
  }
  var playing = null;                                 // { out, timers, held } while the piano is playing
  var lineTimers = [];                                // moves of the playback line on the score
  function moveLine(r, sc, notes) {
    var spb = 60 / (sc.tempo || 80), seen = {}, end = 0;
    notes.forEach(function (n) { end = Math.max(end, n.at + n.len); });
    sc.bars.forEach(function (b) {
      if (b.n < r.from || b.n > r.to) return;
      ['R', 'L'].forEach(function (h) {
        if ((r.hands === 'R' && h === 'L') || (r.hands === 'L' && h === 'R')) return;
        b[h].forEach(function (t) {
          if (t.rest || t.tie) return;
          var at = ((b.n - r.from) * sc.beats + t.beat) * spb;
          if (seen[at.toFixed(3)]) return;
          seen[at.toFixed(3)] = true;
          lineTimers.push(setTimeout(function () { ScoreStaff.cursor({ bar: b.n, beat: t.beat }); }, 200 + at * 1000));
        });
      });
    });
    lineTimers.push(setTimeout(stopSound, 200 + end * 1000 + 300));
    playLabel(true);
  }
  function playOnPiano(out, notes) {
    var run = playing = { out: out, timers: [], held: {} };
    notes.forEach(function (n) {
      var on = 200 + n.at * 1000;
      run.timers.push(setTimeout(function () { run.held[n.p] = true; out.send([0x90, n.p, 70]); }, on));
      run.timers.push(setTimeout(function () { delete run.held[n.p]; out.send([0x80, n.p, 0]); }, on + n.len * 950));   // released just before a repeat
    });
  }
  function playTone(AC, notes) {
    S.ac = new AC();
    var base = S.ac.currentTime + 0.2;
    notes.forEach(function (n) {
      var when = base + n.at, dur = Math.min(n.len, 2.5);
      var o = S.ac.createOscillator(), g = S.ac.createGain();
      o.type = 'triangle'; o.frequency.value = 440 * Math.pow(2, (n.p - 69) / 12);
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(0.22, when + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0005, when + dur);
      o.connect(g); g.connect(S.ac.destination);
      o.start(when); o.stop(when + dur + 0.05);
    });
  }
  function playLabel(on) { var b = $('pc-play'); b.textContent = on ? '\u25a0 Stop' : '\u25b6 Play range'; b.classList.toggle('rec', on); }
  $('pc-play').onclick = function () {
    if (lineTimers.length) { stopSound(); say('Sound stopped.'); return; }
    var out = pianoOut(), AC = window.AudioContext || window.webkitAudioContext;
    if (!out && !AC) { msg('This browser cannot play sound.'); return; }
    stopListen(); stopSound();
    previewPiece();                                   // a clean score for the line to run over
    var r = range(), sc = parseCurrent(), notes = rangeNotes(r, sc);
    if (out) playOnPiano(out, notes); else playTone(AC, notes);
    moveLine(r, sc, notes);
    $('pc-staff').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    say('Playing ' + notes.length + ' known notes ' + (out ? 'on the piano.' : 'on this device. Connect the piano to hear it there.') + ' Unknown (?) notes are silent.');
  };
  function say(t) { $('pc-status').textContent = t; }
  function stopSound() {
    if (lineTimers.length) { lineTimers.forEach(clearTimeout); lineTimers = []; ScoreStaff.cursor(null); playLabel(false); }
    if (playing) {
      playing.timers.forEach(clearTimeout);
      var held = playing.out, keys = Object.keys(playing.held);
      keys.forEach(function (p) { held.send([0x80, +p, 0]); });
      playing = null;
    }
    if (S.ac) { try { S.ac.close(); } catch (e) { /* already closed */ } S.ac = null; }
  }

  /* ---------------- report ---------------- */
  var DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  function weekDates() {
    var now = new Date(), off = (now.getDay() + 6) % 7, out = [];
    for (var i = 0; i < 7; i++) { var d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - off + i); out.push(d); }
    return out;
  }
  function mins(sec) { return Math.round((sec || 0) / 60); }
  function lastPieceSessions() { return S.log.sessions.filter(function (s) { return s.kind === 'piece'; }).slice(-10); }
  function missedBars() {
    var agg = {};
    lastPieceSessions().forEach(function (s) { Object.keys(s.errs || {}).forEach(function (b) { agg[b] = (agg[b] || 0) + s.errs[b]; }); });
    return Object.keys(agg).map(function (b) { return { bar: +b, err: agg[b] }; }).sort(function (a, b) { return b.err - a.err || a.bar - b.bar; }).slice(0, 4);
  }
  function fmtTime(ts) { var d = new Date(ts); return DAYS[(d.getDay() + 6) % 7] + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function renderReport() {
    var today = dayKey(new Date());
    $('rp-today').textContent = 'Today: ' + mins(S.log.days[today]) + ' min';
    var tb = $('rp-week'); clear(tb);
    var r1 = el('tr'), r2 = el('tr'), total = 0;
    weekDates().forEach(function (d, i) {
      var k = dayKey(d), th = el('th', k === today ? 'today' : '', DAYS[i]), m = mins(S.log.days[k]);
      total += m; r1.appendChild(th); r2.appendChild(el('td', k === today ? 'today' : '', m ? '' + m : '\u2013'));
    });
    tb.appendChild(r1); tb.appendChild(r2);
    var tot = el('tr'); var td = el('td', null, 'Week total: ' + total + ' min'); td.colSpan = 7; tot.appendChild(td); tb.appendChild(tot);
    var mb = $('rp-bars'); clear(mb);
    var miss = missedBars();
    mb.appendChild(el('div', 'say', miss.length ? 'Bars ' + miss.map(function (m) { return m.bar; }).join(', ') : 'Nothing flagged yet.'));
    var ul = $('rp-sessions'); clear(ul);
    var ss = S.log.sessions.slice(-8).reverse();
    if (!ss.length) ul.appendChild(el('li', null, 'No attempts yet.'));
    ss.forEach(function (s) {
      var st = s.stars ? '\u2605'.repeat(s.stars) : 'not graded';
      ul.appendChild(el('li', null, fmtTime(s.ts) + '  ' + s.label + '  ' + st));
    });
  }
  function summaryText() {
    var today = dayKey(new Date()), lines = ['Piano practice summary', 'Today: ' + mins(S.log.days[today]) + ' min', 'This week:'];
    weekDates().forEach(function (d, i) { lines.push('  ' + DAYS[i] + ': ' + mins(S.log.days[dayKey(d)]) + ' min'); });
    var miss = missedBars();
    if (miss.length) lines.push('Bars to practise: ' + miss.map(function (m) { return m.bar; }).join(', '));
    S.log.sessions.slice(-5).forEach(function (s) { lines.push(fmtTime(s.ts) + ' ' + s.label + ' ' + (s.stars ? s.stars + '/3 stars' : 'not graded')); });
    return lines.join('\n');
  }
  $('rp-copy').onclick = function () {
    var t = summaryText(), m = $('rp-msg');
    try { navigator.clipboard.writeText(t).then(function () { m.textContent = 'Summary copied.'; }, function () { m.textContent = t; }); }
    catch (e) { m.textContent = t; }
  };
  var clearArmed = false;
  $('rp-clear').onclick = function () {
    if (!clearArmed) { clearArmed = true; $('rp-clear').textContent = 'Tap again to clear'; setTimeout(function () { clearArmed = false; $('rp-clear').textContent = 'Clear history'; }, 4000); return; }
    S.log = { days: {}, sessions: [] }; store('pp.v1', S.log); clearArmed = false; $('rp-clear').textContent = 'Clear history'; renderReport();
  };

  /* test hook (used by automated tests only) */
  window.__pp = { onNote: onNote, state: S };

  renderPiece();
})();
