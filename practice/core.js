/* Piano practice core: score parsing, note matching, timing, scale checking.
   No browser dependencies, so it can be tested in Node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PianoCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PCS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  var NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  var MAJOR = [0, 2, 4, 5, 7, 9, 11];

  function parseNote(s) {
    s = String(s).trim();
    if (s === '?') return null;
    var m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(s);
    if (!m) throw new Error('bad note "' + s + '"');
    var n = PCS[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
    return (parseInt(m[3], 10) + 1) * 12 + n;
  }
  function noteName(n) { return NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1); }
  function names(arr) { return arr.map(noteName).join(' + '); }

  /* ---------- score text format ----------
     title: The Great Clock
     meter: 3/4
     tempo: 86
     section: Name | fromBar | toBar | both|R|L
     1 | R: E4:1 D4:1 C4:1 | L: r:3 | draft        (status: draft | ok | improv)
     tokens: E4:1  G4+B3:2 (chord)  r:1 (rest)  ~:3 (tie)  ?:0.5 (unknown note)  ?+?:1 (unknown chord)
  */
  function parseHand(str) {
    var out = [], beat = 0;
    str.split(/\s+/).filter(Boolean).forEach(function (tok) {
      var m = /^([^:]+)(?::([0-9.]+))?$/.exec(tok);
      if (!m) throw new Error('bad token "' + tok + '"');
      var dur = m[2] === undefined ? 1 : parseFloat(m[2]);
      if (!(dur > 0)) throw new Error('bad length in "' + tok + '"');
      var body = m[1], t = { dur: dur, beat: beat, sustain: dur };
      if (body === 'r' || body === 'R') t.rest = true;
      else if (body === '~') t.tie = true;
      else { t.p = body.split('+').map(parseNote); t.sp = body.split('+'); }
      out.push(t);
      beat += dur;
    });
    return out;
  }

  function parseScore(text) {
    var sc = { title: '', beats: 3, tempo: 80, bars: [], sections: [], errors: [] };
    String(text || '').split(/\r?\n/).forEach(function (raw) {
      var line = raw.trim(), m;
      if (!line || line[0] === '#') return;
      if ((m = /^title\s*:\s*(.*)$/i.exec(line))) { sc.title = m[1]; return; }
      if ((m = /^meter\s*:\s*(\d+)\s*\/\s*(\d+)/i.exec(line))) { sc.beats = (+m[1]) * 4 / (+m[2]); return; }
      if ((m = /^tempo\s*:\s*(\d+)/i.exec(line))) { sc.tempo = +m[1]; return; }
      if ((m = /^section\s*:\s*(.*)$/i.exec(line))) {
        var p = m[1].split('|').map(function (s) { return s.trim(); });
        var hh = p[3] || 'both';
        sc.sections.push({ name: p[0], from: +p[1], to: +p[2], hands: /^b/i.test(hh) ? 'both' : hh.toUpperCase() });
        return;
      }
      if (/^\d/.test(line)) {
        var parts = line.split('|').map(function (s) { return s.trim(); });
        var bar = { n: parseInt(parts[0], 10), R: null, L: null, status: 'draft' };
        parts.slice(1).forEach(function (f) {
          var h = /^([RL])\s*:\s*(.*)$/.exec(f);
          if (h) {
            try { bar[h[1]] = parseHand(h[2]); }
            catch (e) { sc.errors.push('Bar ' + bar.n + ' ' + h[1] + ': ' + e.message); }
          } else if (/^(draft|ok|improv)$/i.test(f)) bar.status = f.toLowerCase();
          else if (f) sc.errors.push('Bar ' + bar.n + ': unknown field "' + f + '"');
        });
        sc.bars.push(bar);
        return;
      }
      sc.errors.push('Cannot read line: ' + line.slice(0, 40));
    });
    sc.bars.forEach(function (b) {
      ['R', 'L'].forEach(function (h) {
        if (!b[h]) b[h] = [{ rest: true, dur: sc.beats, beat: 0, sustain: sc.beats }];
        var sum = b[h].reduce(function (a, t) { return a + t.dur; }, 0);
        if (Math.abs(sum - sc.beats) > 1e-6) sc.errors.push('Bar ' + b.n + ' ' + h + ' adds up to ' + sum + ' beats, expected ' + sc.beats);
      });
    });
    ['R', 'L'].forEach(function (h) {
      var last = null;
      sc.bars.forEach(function (b) {
        b[h].forEach(function (t) {
          if (t.tie) { if (last) last.sustain += t.dur; }
          else if (t.p) last = t;
          else last = null;
        });
      });
    });
    return sc;
  }

  function barLineIndex(lines, barNum) {
    var re = new RegExp('^\\s*' + barNum + '\\s*\\|');
    for (var i = 0; i < lines.length; i++) if (re.test(lines[i])) return i;
    return -1;
  }

  /* Replace the next unknown note ("?") in a bar with the notes just played. */
  function fillNext(text, barNum, pitches, hand) {
    var lines = text.split('\n'), i = barLineIndex(lines, barNum);
    if (i < 0 || !pitches.length) return { text: text, filled: false };
    var segs = lines[i].split('|');
    var nm = pitches.slice().sort(function (a, b) { return a - b; }).map(noteName).join('+');
    for (var s = 1; s < segs.length; s++) {
      var mm = /^(\s*[RL]\s*:)(.*)$/.exec(segs[s]);
      if (!mm) continue;
      if (hand && mm[1].replace(/[\s:]/g, '') !== hand) continue;
      var toks = mm[2].split(/(\s+)/);
      for (var k = 0; k < toks.length; k++) {
        var t = /^([^:\s]*\?[^:\s]*)(:\S*)?$/.exec(toks[k]);
        if (t) {
          toks[k] = nm + (t[2] || '');
          segs[s] = mm[1] + toks.join('');
          lines[i] = segs.join('|');
          return { text: lines.join('\n'), filled: true, name: nm };
        }
      }
    }
    return { text: text, filled: false };
  }

  // Type note names for the next unknown notes of one hand, e.g. "E4 F4 G4+B3".
  function fillTyped(text, barNum, hand, str) {
    var words = String(str || '').trim().split(/[\s,]+/).filter(Boolean);
    if (!words.length) return { text: text, count: 0, error: 'Type some note names first, for example E4 F4 G4.' };
    var out = text, count = 0, names = [];
    for (var w = 0; w < words.length; w++) {
      var ps;
      try { ps = words[w].split('+').map(parseNote); } catch (e) { return { text: text, count: 0, error: 'I could not read "' + words[w] + '". Use a letter and octave, like E4, F#4 or Bb3. Join chord notes with +, like G4+B3.' }; }
      if (ps.some(function (p) { return p === null; })) return { text: text, count: 0, error: '"?" is not a note name.' };
      var r = fillNext(out, barNum, ps, hand);
      if (!r.filled) return { text: count ? out : text, count: count, names: names, error: count ? 'Filled ' + count + ' note(s), but bar ' + barNum + ' has no more unknown notes for that hand.' : 'Bar ' + barNum + ' has no unknown notes for that hand (or does not exist).' };
      out = r.text; count++; names.push(r.name);
    }
    return { text: out, count: count, names: names };
  }

  function setStatus(text, barNum, status) {
    var lines = text.split('\n'), i = barLineIndex(lines, barNum);
    if (i < 0) return text;
    var parts = lines[i].split('|').map(function (s) { return s.trim(); })
      .filter(function (s) { return !/^(draft|ok|improv)$/i.test(s); });
    parts.push(status);
    lines[i] = parts.join(' | ');
    return lines.join('\n');
  }

  function barStatus(sc, n) {
    for (var i = 0; i < sc.bars.length; i++) if (sc.bars[i].n === n) return sc.bars[i];
    return null;
  }

  /* ---------- expected events ---------- */
  function buildExpected(sc, from, to, hands) {
    var map = {}, order = [];
    sc.bars.forEach(function (bar) {
      if (bar.n < from || bar.n > to) return;
      var base = (bar.n - from) * sc.beats;
      ['R', 'L'].forEach(function (h) {
        if ((hands === 'R' && h === 'L') || (hands === 'L' && h === 'R')) return;
        bar[h].forEach(function (t) {
          if (t.rest || t.tie) return;
          var abs = base + t.beat, k = abs.toFixed(3);
          if (!map[k]) { map[k] = { absBeat: abs, bar: bar.n, beatInBar: t.beat, pitches: [], unknown: 0, status: bar.status }; order.push(k); }
          t.p.forEach(function (p) { if (p === null) map[k].unknown++; else map[k].pitches.push(p); });
        });
      });
    });
    var evs = order.map(function (k) { return map[k]; }).sort(function (a, b) { return a.absBeat - b.absBeat; });
    evs.forEach(function (e) {
      e.pitches.sort(function (a, b) { return a - b; });
      e.graded = e.status === 'ok' && e.unknown === 0 && e.pitches.length > 0;
    });
    return evs;
  }

  function groupPlayed(ons, win) {
    var g = [];
    ons.forEach(function (o) {
      var last = g[g.length - 1];
      if (last && o.t - last.t <= win) {
        if (last.pitches.indexOf(o.note) < 0) last.pitches.push(o.note);
      } else g.push({ t: o.t, pitches: [o.note] });
    });
    g.forEach(function (x) { x.pitches.sort(function (a, b) { return a - b; }); });
    return g;
  }

  function sim(a, b) {
    var inter = 0;
    a.forEach(function (x) { if (b.indexOf(x) >= 0) inter++; });
    return inter / (a.length + b.length - inter);
  }

  function align(exp, pl) {
    var n = exp.length, m = pl.length, D = [], T = [], i, j;
    function ge(e) { return e.graded ? 1 : 0.3; }
    function mc(e, p) { return e.graded ? 1 - sim(e.pitches, p.pitches) : 0; }
    for (i = 0; i <= n; i++) { D.push(new Array(m + 1)); T.push(new Array(m + 1)); }
    D[0][0] = 0;
    for (i = 1; i <= n; i++) { D[i][0] = D[i - 1][0] + ge(exp[i - 1]); T[i][0] = 'u'; }
    for (j = 1; j <= m; j++) { D[0][j] = D[0][j - 1] + 1; T[0][j] = 'l'; }
    for (i = 1; i <= n; i++) for (j = 1; j <= m; j++) {
      var d = D[i - 1][j - 1] + mc(exp[i - 1], pl[j - 1]), u = D[i - 1][j] + ge(exp[i - 1]), l = D[i][j - 1] + 1;
      if (d <= u && d <= l) { D[i][j] = d; T[i][j] = 'd'; }
      else if (u <= l) { D[i][j] = u; T[i][j] = 'u'; }
      else { D[i][j] = l; T[i][j] = 'l'; }
    }
    var pairs = [];
    i = n; j = m;
    while (i > 0 || j > 0) {
      var t = T[i][j];
      if (t === 'd') { pairs.push({ e: i - 1, p: j - 1 }); i--; j--; }
      else if (t === 'u') { pairs.push({ e: i - 1, p: null }); i--; }
      else { pairs.push({ e: null, p: j - 1 }); j--; }
    }
    pairs.reverse();
    pairs.forEach(function (x) {
      if (x.e !== null && x.p !== null) {
        var E = exp[x.e], P = pl[x.p];
        if (!E.graded) x.kind = 'free';
        else {
          var s = sim(E.pitches, P.pitches);
          x.kind = s === 1 ? 'ok' : s > 0 ? 'partial' : 'wrong';
        }
      } else if (x.e !== null) x.kind = exp[x.e].graded ? 'missed' : 'skipped';
      else x.kind = 'extra';
    });
    return pairs;
  }

  function median(a) {
    var s = a.slice().sort(function (x, y) { return x - y; });
    return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
  }

  /* ---------- piece evaluation ---------- */
  function evaluate(sc, from, to, hands, ons) {
    var exp = buildExpected(sc, from, to, hands);
    var pl = groupPlayed(ons, hands === 'both' ? 140 : 100);
    var pairs = align(exp, pl);
    var res = { exp: exp, pl: pl, pairs: pairs, bars: {}, hesitations: [], bpm: null, steadiness: null, totals: { graded: 0, ok: 0, partial: 0, wrong: 0, missed: 0, extra: 0 } };

    for (var b = from; b <= to; b++) res.bars[b] = { graded: 0, ok: 0, partial: 0, wrong: 0, missed: 0, extra: 0, free: 0 };

    var lastBar = from;
    pairs.forEach(function (x) {
      var bar = x.e !== null ? exp[x.e].bar : lastBar;
      if (x.e !== null) lastBar = bar;
      var B = res.bars[bar];
      if (!B) return;
      if (x.kind === 'ok' || x.kind === 'partial' || x.kind === 'wrong' || x.kind === 'missed') {
        B.graded++; res.totals.graded++;
      }
      if (x.kind === 'free') B.free++;
      else if (B[x.kind] !== undefined) { B[x.kind]++; res.totals[x.kind]++; }
    });

    var pts = pairs.filter(function (x) { return x.e !== null && x.p !== null && (x.kind === 'ok' || x.kind === 'partial' || x.kind === 'free'); });
    if (pts.length >= 4) {
      var n = pts.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
      pts.forEach(function (x) {
        var X = exp[x.e].absBeat, Y = pl[x.p].t;
        sx += X; sy += Y; sxx += X * X; sxy += X * Y;
      });
      var den = n * sxx - sx * sx;
      if (den > 0) {
        var slope = (n * sxy - sx * sy) / den, icpt = (sy - slope * sx) / n;
        if (slope > 150 && slope < 4000) {
          res.bpm = 60000 / slope;
          var sq = 0;
          pts.forEach(function (x) {
            var r = (pl[x.p].t - (icpt + slope * exp[x.e].absBeat)) / slope;
            sq += r * r;
          });
          res.steadiness = Math.sqrt(sq / n);
          for (var k = 1; k < pts.length; k++) {
            var a = pts[k - 1], c = pts[k];
            var actual = pl[c.p].t - pl[a.p].t;
            var expected = slope * (exp[c.e].absBeat - exp[a.e].absBeat);
            if (actual - expected > Math.max(1500, slope * 1.5)) {
              res.hesitations.push({ bar: exp[c.e].bar, beat: exp[c.e].beatInBar + 1, ms: Math.round(actual - expected) });
            }
          }
        }
      }
    }

    var g = res.totals.graded;
    res.accuracy = g ? (res.totals.ok + 0.5 * res.totals.partial) / g : null;
    res.stars = g === 0 ? null : (res.accuracy >= 0.95 && res.totals.extra <= 1) ? 3 : res.accuracy >= 0.8 ? 2 : 1;
    res.ungradedBars = [];
    for (var q = from; q <= to; q++) {
      var bs = barStatus(sc, q);
      if (!bs) continue;
      var ev = exp.filter(function (e) { return e.bar === q; });
      if (ev.length && ev.every(function (e) { return !e.graded; })) res.ungradedBars.push(q);
    }
    return res;
  }

  function ranges(nums) {
    if (!nums.length) return '';
    var out = [], s = nums[0], p = nums[0];
    for (var i = 1; i <= nums.length; i++) {
      if (nums[i] === p + 1) { p = nums[i]; continue; }
      out.push(s === p ? '' + s : s + '\u2013' + p);
      s = p = nums[i];
    }
    return out.join(', ');
  }

  function feedback(res, sc) {
    var child = [], parent = [], nums = Object.keys(res.bars).map(Number).sort(function (a, b) { return a - b; });
    if (res.stars === null) {
      child.push('Lovely playing! These bars are not marked as checked yet, so I can\u2019t score them.');
    } else {
      var good = [], bad = [];
      nums.forEach(function (n) {
        var B = res.bars[n];
        if (!B.graded) return;
        var err = B.wrong + B.missed + B.partial * 0.5 + B.extra * 0.5;
        if (err === 0) good.push(n); else bad.push({ n: n, err: err });
      });
      if (res.stars === 3) child.push('Fantastic! Every note was right!');
      else if (good.length) child.push('Bars ' + ranges(good) + ' were great!');
      else child.push('Good try. You kept going!');
      if (bad.length) {
        bad.sort(function (a, b) { return b.err - a.err || a.n - b.n; });
        var pick = bad.slice(0, 2).map(function (x) { return x.n; }).sort(function (a, b) { return a - b; });
        child.push('Let\u2019s practise bar' + (pick.length > 1 ? 's ' : ' ') + pick.join(' and ') + ' once more.');
      }
      if (res.hesitations.length) child.push('Try to keep going without stopping at bar ' + res.hesitations[0].bar + '.');
    }

    if (res.bpm) parent.push('Tempo about ' + Math.round(res.bpm) + ' beats per minute' + (sc && sc.tempo ? ' (target ' + sc.tempo + ')' : '') + '. Timing was ' + (res.steadiness < 0.2 ? 'steady' : res.steadiness < 0.4 ? 'a little uneven' : 'uneven') + '.');
    res.pairs.forEach(function (x) {
      if (x.kind === 'wrong' || x.kind === 'partial' || x.kind === 'missed') {
        var E = res.exp[x.e];
        var where = 'Bar ' + E.bar + ', beat ' + (Math.round((E.beatInBar + 1) * 10) / 10) + ': ';
        if (x.kind === 'missed') parent.push(where + 'missed ' + names(E.pitches) + '.');
        else parent.push(where + 'expected ' + names(E.pitches) + ', played ' + names(res.pl[x.p].pitches) + '.');
      }
    });
    var extras = res.pairs.filter(function (x) { return x.kind === 'extra'; }).length;
    if (extras) parent.push(extras + ' extra note group' + (extras > 1 ? 's' : '') + ' played that are not in the score.');
    res.hesitations.forEach(function (h) { parent.push('Paused about ' + (h.ms / 1000).toFixed(1) + ' s before bar ' + h.bar + ', beat ' + Math.round(h.beat * 10) / 10 + '.'); });
    if (res.ungradedBars.length) parent.push('Not graded (not marked checked, or notes still unknown): bars ' + ranges(res.ungradedBars) + '.');
    return { child: child, parent: parent };
  }

  /* ---------- scales ---------- */
  function buildScaleSeq(start, octaves) {
    var up = [], o;
    for (o = 0; o < octaves; o++) MAJOR.forEach(function (d) { up.push(start + 12 * o + d); });
    up.push(start + 12 * octaves);
    var down = [];
    for (var i = up.length - 2; i >= 0; i--) down.push(up[i]);
    return up.concat(down);
  }

  /* Hands together: pair each note with the other hand's note. Consecutive scale notes are a tone or less
     apart and the hands are an octave apart, so a child's slightly uneven hands still pair correctly. */
  function groupHands(ons) {
    var g = [];
    ons.forEach(function (o) {
      var last = g[g.length - 1];
      if (last && last.pitches.length === 1 && o.t - last.t <= 300 && Math.abs(o.note - last.pitches[0]) >= 7) {
        last.pitches.push(o.note);
        last.pitches.sort(function (a, b) { return a - b; });
      } else g.push({ t: o.t, pitches: [o.note] });
    });
    return g;
  }

  function evaluateScale(ons, tonicPc, octaves, both) {
    if (!ons.length) return { error: 'nonotes' };
    if (ons[0].note % 12 !== tonicPc) return { error: 'start', got: ons[0].note };
    var pl = both ? groupHands(ons) : groupPlayed(ons, 40);
    var start = ons[0].note;
    if (both && pl[0].pitches.length === 1 && start >= 60) start -= 12;   // only the right hand began
    if (both && pl[0].pitches.length === 2) start = pl[0].pitches[0];
    var seq = buildScaleSeq(both ? start + 12 : start, octaves);          // right-hand notes when both
    var exp = seq.map(function (p, i) { return { absBeat: i, bar: 0, beatInBar: i, pitches: both ? [p - 12, p] : [p], graded: true }; });
    var pairs = align(exp, pl);
    var res = { both: !!both, seq: seq, pl: pl, pairs: pairs, total: seq.length, ok: 0, wrong: [], missed: [], extra: 0, slowAt: [] };
    pairs.forEach(function (x) {
      if (x.kind === 'ok') res.ok++;
      else if (x.kind === 'wrong' || x.kind === 'partial') res.wrong.push({ i: x.e, exp: exp[x.e].pitches, got: pl[x.p].pitches });
      else if (x.kind === 'missed') res.missed.push({ i: x.e, exp: exp[x.e].pitches });
      else if (x.kind === 'extra') res.extra++;
    });
    var okp = pairs.filter(function (x) { return x.e !== null && x.p !== null && x.kind === 'ok'; });
    var gaps = [];
    for (var k = 1; k < okp.length; k++) gaps.push({ i: okp[k].e, ms: pl[okp[k].p].t - pl[okp[k - 1].p].t, consecutive: okp[k].e === okp[k - 1].e + 1 });
    var gv = gaps.filter(function (g) { return g.consecutive; }).map(function (g) { return g.ms; });
    if (gv.length >= 4) {
      var med = median(gv), mean = gv.reduce(function (a, b) { return a + b; }, 0) / gv.length;
      var sd = Math.sqrt(gv.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / gv.length);
      res.cv = sd / mean; res.medianMs = med;
      gaps.forEach(function (g) { if (g.consecutive && g.ms > med * 1.6 && g.ms - med > 250) res.slowAt.push(g.i + 1); });
    }
    return res;
  }

  function scaleFeedback(res, scaleName) {
    var child = [], parent = [];
    if (res.error === 'nonotes') return { child: ['I did not hear any notes yet.'], parent: [] };
    if (res.error === 'start') return { child: ['Start on ' + scaleName + '. Try again!'], parent: ['First note was ' + noteName(res.got) + '; the scale should start on ' + scaleName + '.'] };
    var perfect = res.ok === res.total && res.extra === 0;
    if (perfect) child.push('Super! All ' + res.total + (res.both ? ' notes were right, in both hands.' : ' notes were right.'));
    else child.push('You played ' + res.ok + ' of ' + res.total + ' notes right. Nice try!');
    if (!perfect) child.push('Go slowly and try again.');
    if (res.slowAt.length) child.push('Try to keep the beat even at note ' + res.slowAt[0] + '.');
    res.wrong.slice(0, 6).forEach(function (w) { parent.push('Note ' + (w.i + 1) + ': expected ' + names(w.exp) + ', played ' + names(w.got) + '.'); });
    res.missed.slice(0, 6).forEach(function (w) { parent.push('Note ' + (w.i + 1) + ': ' + names(w.exp) + ' was missed.'); });
    if (res.extra) parent.push(res.extra + ' extra note' + (res.extra > 1 ? 's' : '') + ' played.');
    if (res.cv !== undefined) parent.push('Evenness: ' + (res.cv < 0.25 ? 'steady' : res.cv < 0.45 ? 'a little uneven' : 'uneven') + ' (typical gap ' + Math.round(res.medianMs) + ' ms).');
    if (res.slowAt.length) parent.push('Long pause before note' + (res.slowAt.length > 1 ? 's ' : ' ') + res.slowAt.join(', ') + '.');
    return { child: child, parent: parent, perfect: perfect };
  }

  return {
    parseNote: parseNote, noteName: noteName, parseScore: parseScore, fillNext: fillNext, fillTyped: fillTyped, setStatus: setStatus,
    buildExpected: buildExpected, groupPlayed: groupPlayed, align: align, evaluate: evaluate, feedback: feedback,
    buildScaleSeq: buildScaleSeq, evaluateScale: evaluateScale, scaleFeedback: scaleFeedback, ranges: ranges, barStatus: barStatus, MAJOR: MAJOR
  };
});
