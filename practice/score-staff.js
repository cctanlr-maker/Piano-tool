/* Written notes for the Songs tab: four bars per line, treble (right hand) and bass (left hand).
   Unknown notes are drawn as a yellow "?". */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var LIDX = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
  var W = 1000, X0 = 72, STEP = 8, PER = 4, ROWS = 2;
  var LINE = 'rgba(255,255,255,.55)';
  var st = { box: null, sc: null, from: 1, to: 1, hands: 'both', page: 0, cur: null, notes: [], hit: {}, bad: {}, spots: {}, at: null };
  function key(bar, beat) { return bar + ':' + (+beat).toFixed(3); }

  function el(tag, attrs, txt) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (txt !== undefined) e.textContent = txt;
    return e;
  }
  function spell(s) {
    var m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(String(s).trim());
    if (!m) return null;
    var letter = m[1].toUpperCase();
    return { letter: letter, acc: m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0, pos: LIDX[letter] + 7 * +m[3] };
  }
  function sym(acc) { return acc > 0 ? '\u266f' : acc < 0 ? '\u266d' : '\u266e'; }

  function bars() { return st.sc.bars.filter(function (b) { return b.n >= st.from && b.n <= st.to; }); }
  function pages() { return Math.max(1, Math.ceil(bars().length / PER)); }   // rows of four bars
  function lastPage() { return Math.max(0, pages() - ROWS); }

  function line(g, x1, y1, x2, y2, w, col) { g.appendChild(el('line', { x1: x1, y1: y1, x2: x2, y2: y2, stroke: col || LINE, 'stroke-width': w || 1.6 })); }
  function path(g, d, w, col, fill) { g.appendChild(el('path', { d: d, stroke: col || '#fff', 'stroke-width': w, fill: fill || 'none', 'stroke-linecap': 'round' })); }

  function drawRest(g, x, bottom, dur) {
    var mid = bottom - STEP * 4;
    if (dur >= 4) g.appendChild(el('rect', { x: x - 9, y: bottom - STEP * 6, width: 18, height: 7, fill: '#fff' }));
    else if (dur >= 2) g.appendChild(el('rect', { x: x - 9, y: mid - 7, width: 18, height: 7, fill: '#fff' }));
    else if (dur >= 1) path(g, 'M' + (x - 4) + ' ' + (mid - 17) + 'l8 11l-7 8l8 10q-10-4-6 7', 3.2);
    else { g.appendChild(el('circle', { cx: x - 4, cy: mid - 6, r: 3.6, fill: '#fff' })); path(g, 'M' + (x - 3) + ' ' + (mid - 4) + 'q6 2 10-5l-8 22', 2.4); }
    if (dur === 1.5 || dur === 3) g.appendChild(el('circle', { cx: x + 16, cy: mid - 4, r: 3, fill: '#fff' }));
  }

  /* One note or chord. Returns the drawn heads so they can be coloured while playing. */
  function drawChord(g, x, bottom, refPos, ps, dur, seen, names) {
    var heads = [], ys = [], known = ps.filter(Boolean).sort(function (a, b) { return a.pos - b.pos; });
    var unknown = ps.length - known.length;
    if (unknown) {
      var uy = bottom - STEP * 4;
      var c = el('circle', { cx: x, cy: uy - (known.length ? 44 : 0), r: 12, fill: '#ffd43b' });
      g.appendChild(c);
      g.appendChild(el('text', { x: x, y: +c.getAttribute('cy') + 6, 'text-anchor': 'middle', fill: '#3a2b00', 'font-size': 17, 'font-weight': 700, 'font-family': 'Montserrat,sans-serif' }, unknown > 1 ? '??' : '?'));
    }
    if (!known.length) return heads;
    var up = (known[0].pos + known[known.length - 1].pos) / 2 < refPos + 4;
    var prev = null, shifted = false;
    known.forEach(function (n) {
      var y = bottom - (n.pos - refPos) * STEP, ly;
      shifted = prev !== null && n.pos - prev === 1 && !shifted;   // seconds sit side by side
      prev = n.pos;
      var hx = x + (shifted ? 17 : 0);
      for (ly = bottom + STEP * 2; ly <= y; ly += STEP * 2) line(g, hx - 14, ly, hx + 14, ly);
      for (ly = bottom - STEP * 10; ly >= y; ly -= STEP * 2) line(g, hx - 14, ly, hx + 14, ly);
      var hollow = dur >= 2;
      var head = el('ellipse', { cx: hx, cy: y, rx: 9.5, ry: 7, transform: 'rotate(-18 ' + hx + ' ' + y + ')', fill: hollow ? 'none' : '#fff', stroke: '#fff', 'stroke-width': hollow ? 3 : 1 });
      g.appendChild(head);
      heads.push({ e: head, hollow: hollow });
      var key = n.pos, was = seen[key] || 0;
      if (n.acc !== was) g.appendChild(el('text', { x: x - 26, y: y + 7, fill: '#fff', 'font-size': 21, 'font-weight': 700 }, sym(n.acc)));
      seen[key] = n.acc;
      if (dur === 1.5 || dur === 3 || dur === 0.75) g.appendChild(el('circle', { cx: hx + 17, cy: y - 3, r: 3, fill: '#fff' }));
      ys.push(y);
      names.push(n.letter + (n.acc ? sym(n.acc) : ''));
    });
    if (dur < 4) {
      var low = Math.max.apply(null, ys), high = Math.min.apply(null, ys);
      var sx = up ? x + 9 : x - 9, end = up ? high - 36 : low + 36;
      line(g, sx, up ? low : high, sx, end, 2.2, '#fff');
      if (dur < 1) path(g, 'M' + sx + ' ' + end + (up ? 'q2 10 10 16q6 6 3 14' : 'q2-10 10-16q6-6 3-14'), 2.6);
    }
    return heads;
  }

  /* A right-hand bar lying wholly below middle C is written in the bass clef, as printed piano music does. */
  function refFor(h, bar) {
    if (h === 'L') return 18;
    var ns = [];
    bar.R.forEach(function (t) { (t.sp || []).forEach(function (s) { var n = spell(s); if (n) ns.push(n.pos); }); });
    return ns.length && Math.max.apply(null, ns) < 28 ? 18 : 30;
  }

  function draw() {
    var box = st.box;
    if (!box || !st.sc) return;
    while (box.firstChild) box.removeChild(box.firstChild);
    var all = bars();
    st.notes = [];
    st.spots = {};                                       // where each beat sits, for the playback line
    box.hidden = !all.length;
    if (!all.length) return;
    st.page = Math.min(Math.max(0, st.page), lastPage());
    var shown = all.slice(st.page * PER, st.page * PER + PER * ROWS);
    var hands = st.hands === 'both' ? ['R', 'L'] : [st.hands];
    var beats = st.sc.beats, barW = (W - X0 - 8) / PER;
    var svg = el('svg', { width: '100%', role: 'img', 'aria-label': 'Written notes, bars ' + shown[0].n + ' to ' + shown[shown.length - 1].n, style: 'max-height:82vh' });
    var y = 0, carry = {};                               // carry: last chord per hand, so a tie can cross rows

    /* A note tied over from the row that has just rolled away still needs its pitch. */
    hands.forEach(function (h) {
      all.slice(0, st.page * PER).forEach(function (b) {
        b[h].forEach(function (t) { if (t.rest) carry[h] = null; else if (!t.tie && t.sp) carry[h] = { sp: t.sp, x: X0, y: -1 }; });
      });
    });

    for (var r = 0; r < ROWS && r * PER < shown.length; r++) drawRow(shown.slice(r * PER, r * PER + PER));

    function drawRow(row) {
    var tops = [], bottoms = [], rowTop = y, xs = {};
    y += 24;                                             // room for the bar labels
    hands.forEach(function (h) {
      var hi = 8, lo = 0;                                 // extent in staff steps above the bottom line
      row.forEach(function (b) { var refPos = refFor(h, b); b[h].forEach(function (t) { (t.sp || []).forEach(function (s) { var n = spell(s); if (n) { hi = Math.max(hi, n.pos - refPos); lo = Math.min(lo, n.pos - refPos); } }); }); });
      var bottom = y + 10 + Math.max(hi + 5, 14) * STEP;
      var below = bottom + (Math.max(-lo, 2) + 4) * STEP;
      var g = el('g', {});
      svg.appendChild(g);
      var x1 = X0 + barW * row.length;
      for (var i = 0; i < 5; i++) line(g, X0, bottom - i * STEP * 2, x1, bottom - i * STEP * 2);
      line(g, X0, bottom - STEP * 8, X0, bottom);
      g.appendChild(el('text', { x: 6, y: bottom - STEP * 4, fill: '#ffd43b', 'font-size': 19, 'font-weight': 700, 'font-family': 'Montserrat,sans-serif' }, h === 'R' ? 'RH' : 'LH'));
      g.appendChild(el('text', { x: 6, y: bottom - STEP * 4 + 18, fill: '#cfcaf0', 'font-size': 13 }, h === 'R' ? 'treble' : 'bass'));
      tops.push(bottom - STEP * 8); bottoms.push(bottom);

      var last = carry[h] || null, maxNames = 0;          // previous chord, for ties
      row.forEach(function (b, bi) {
        var bx = X0 + barW * bi, seen = {}, refPos = refFor(h, b);    // bottom line: E4 treble, G2 bass
        if (h === 'R' && refPos === 18) g.appendChild(el('text', { x: bx + 6, y: bottom - STEP * 8 - 8, fill: '#ffd43b', 'font-size': 13, 'font-weight': 700 }, 'bass clef'));
        line(g, bx + barW, bottom - STEP * 8, bx + barW, bottom);
        var named = false;                                  // letter name under the first note of the bar only
        b[h].forEach(function (t) {
          var frac = t.dur >= beats ? 0.5 : t.beat / beats;
          var x = t.dur >= beats ? bx + barW / 2 : bx + 34 + frac * (barW - 42);
          if (t.rest) { drawRest(g, x, bottom, t.dur); last = null; return; }
          var names = [], sp = t.tie ? (last && last.sp) : t.sp;
          if (!sp) return;
          var ps = sp.map(spell);
          var heads = drawChord(g, x, bottom, refPos, ps, t.dur, seen, names);
          if (t.tie) {
            var top = ps.filter(Boolean)[0];
            if (top) { var ty = bottom - (top.pos - refPos) * STEP + 14, x0 = last.y === rowTop ? last.x + 6 : X0; path(g, 'M' + x0 + ' ' + ty + 'Q' + (x0 + x) / 2 + ' ' + (ty + 14) + ' ' + (x - 6) + ' ' + ty, 2); }
          } else {
            var k = key(b.n, t.beat);
            st.notes.push({ bar: b.n, beat: t.beat, key: k, heads: heads });
            if (xs[k] === undefined || x < xs[k]) xs[k] = x;
            if (!named) {
              named = true;
              names.reverse().forEach(function (nm, i) {
                g.appendChild(el('text', { x: x, y: below + 8 + i * 17, 'text-anchor': 'middle', 'class': 'firstname', fill: '#ffd43b', 'font-size': 16, 'font-weight': 700, 'font-family': 'Montserrat,sans-serif' }, nm));
              });
              maxNames = Math.max(maxNames, names.length);
            }
          }
          last = { sp: sp, x: x, y: rowTop };
        });
      });
      carry[h] = last;
      y = below + 8 + maxNames * 17;
    });

    row.forEach(function (b, bi) {
      var bx = X0 + barW * bi;
      var label = 'Bar ' + b.n + (b.status === 'improv' ? ' \u00b7 improvise' : '');
      svg.appendChild(el('text', { x: bx + 8, y: rowTop + 18, fill: '#cfcaf0', 'font-size': 14, 'font-weight': 700, 'font-family': 'Montserrat,sans-serif' }, label));
    });
    if (hands.length === 2) line(svg, X0, tops[0], X0, bottoms[1], 2);
    for (var k in xs) st.spots[k] = { svg: svg, x: xs[k], y1: tops[0] - 14, y2: bottoms[bottoms.length - 1] + 14 };
    y += 10;
    }

    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + y);
    box.appendChild(svg);

    if (lastPage() > 0) {
      var nav = document.createElement('div');
      nav.className = 'pager';
      [['\u25c0 Back', -1], ['Next \u25b6', 1]].forEach(function (p) {
        var btn = document.createElement('button');
        btn.type = 'button'; btn.textContent = p[0];
        btn.disabled = st.page + p[1] < 0 || st.page + p[1] > lastPage();
        btn.onclick = function () { st.page += p[1]; draw(); };
        nav.appendChild(btn);
      });
      box.appendChild(nav);
    }
    paint();
  }

  /* The line that follows playback. */
  function mark() {
    if (!st.box) return;
    var old = st.box.querySelector('.playline');
    if (old) old.parentNode.removeChild(old);
    var s = st.at && st.spots[st.at];
    if (!s) return;
    var l = el('line', { x1: s.x, x2: s.x, y1: s.y1, y2: s.y2, 'class': 'playline', stroke: '#4dd2ff', 'stroke-width': 4, 'stroke-linecap': 'round', opacity: 0.9 });
    s.svg.appendChild(l);
    var r = l.getBoundingClientRect();
    if (r.bottom > window.innerHeight || r.top < 0) l.scrollIntoView({ block: 'nearest' });
  }

  /* Green: played correctly. Red: played wrongly and not yet put right. */
  function paint() {
    st.notes.forEach(function (n) {
      var col = st.hit[n.key] ? '#2fd47a' : st.bad[n.key] ? '#ff5252' : '#fff';
      n.heads.forEach(function (h) { h.e.setAttribute('stroke', col); h.e.setAttribute('fill', h.hollow ? 'none' : col); });
    });
    mark();
  }

  window.ScoreStaff = {
    show: function (box, sc, from, to, hands) {
      if (from !== st.from || to !== st.to || hands !== st.hands) st.page = 0;
      st.box = box; st.sc = sc; st.from = from; st.to = to; st.hands = hands; st.cur = null; st.hit = {}; st.bad = {}; st.at = null;
      draw();
    },
    /* Move to the note now expected: { bar, beat }, or null when the player has passed the last note. */
    follow: function (cur) {
      if (!st.sc) return;
      var all = bars();
      st.cur = cur || { bar: st.to + 1, beat: 0 };
      var i = all.map(function (b) { return b.n; }).indexOf(st.cur.bar);
      var p = i < 0 ? st.page : Math.min(Math.floor(i / PER), lastPage());
      if (p !== st.page) { st.page = p; draw(); } else paint();
    },
    /* Put the playback line on { bar, beat }, rolling the score with it. null removes it and returns to the start. */
    cursor: function (c) {
      if (!st.sc) return;
      var was = st.at;
      st.at = c ? key(c.bar, c.beat) : null;
      var i = c ? bars().map(function (b) { return b.n; }).indexOf(c.bar) : 0;
      var p = Math.min(Math.floor(Math.max(0, i) / PER), lastPage());
      if ((c || was) && p !== st.page) { st.page = p; draw(); } else mark();
    },
    /* Light up a beat that was played correctly. */
    done: function (e) { st.hit[key(e.bar, e.beatInBar)] = true; paint(); },
    wrong: function (e) { st.bad[key(e.bar, e.beatInBar)] = true; paint(); },
    /* She has started again: these beats go back to white. */
    clear: function (evs) { evs.forEach(function (e) { var k = key(e.bar, e.beatInBar); delete st.hit[k]; delete st.bad[k]; }); paint(); }
  };
})();
