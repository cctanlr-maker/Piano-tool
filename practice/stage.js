/* Stage: falling-note lanes, keyboard, sparkles. Drawn on one canvas. No dependencies. */
(function (g) {
  var COL = ['#8c7bff', '#a58cff', '#4dabf7', '#6fb8ff', '#3bc9db', '#ffd43b', '#ffe066', '#ffa94d', '#ffbe76', '#ff8fc7', '#ffa8d9', '#b197fc'];
  var KEYC = { ok: '#2fd47a', bad: '#ff5252', neu: '#5b8def' };
  var CONF = ['#ffd43b', '#ff8fc7', '#4dabf7', '#3bc9db', '#ffa94d', '#8c7bff', '#2fd47a'];
  var S = {
    cv: null, cx: null, W: 0, H: 0, dpr: 1, lo: 48, hi: 84, whites: [], widx: {},
    evs: [], idx: 0, off: 0, tgt: 0, keys: {}, parts: [], bubbles: [], last: 0, hints: false, ready: false
  };

  function isBlack(n) { var m = n % 12; return m === 1 || m === 3 || m === 6 || m === 8 || m === 10; }
  function colorOf(n) { return COL[((n % 12) + 12) % 12]; }
  var LET = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  function nm(n) { return LET[n % 12] + (Math.floor(n / 12) - 1); }

  function layout() {
    var cv = S.cv; if (!cv) return;
    var r = cv.getBoundingClientRect();
    S.dpr = Math.min(window.devicePixelRatio || 1, 2);
    S.W = Math.max(300, Math.round(r.width)); S.H = Math.max(240, Math.round(r.height));
    cv.width = Math.round(S.W * S.dpr); cv.height = Math.round(S.H * S.dpr);
    S.cx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    S.whites = []; S.widx = {};
    for (var n = S.lo; n <= S.hi; n++) if (!isBlack(n)) { S.widx[n] = S.whites.length; S.whites.push(n); }
    S.ww = S.W / S.whites.length;
    S.kbH = Math.round(S.H * 0.27); S.hitY = S.H - S.kbH;
    S.ppb = Math.max(46, S.hitY * 0.27);
  }
  function geom(n) {
    var ww = S.ww;
    if (isBlack(n)) { var i = S.widx[n - 1]; if (i === undefined) return null; return { x: (i + 1) * ww - ww * 0.3, w: ww * 0.6, black: true }; }
    var j = S.widx[n]; if (j === undefined) return null;
    return { x: j * ww, w: ww, black: false };
  }
  function rr(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  function rrBottom(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + w, y); c.lineTo(x + w, y + h - r); c.arcTo(x + w, y + h, x + w - r, y + h, r);
    c.lineTo(x + r, y + h); c.arcTo(x, y + h, x, y + h - r, r); c.closePath();
  }

  function setView(lo, hi) {
    while (isBlack(lo)) lo--; while (isBlack(hi)) hi++;
    if (hi - lo < 23) hi = lo + 24;
    if (lo === S.lo && hi === S.hi) return;
    S.lo = lo; S.hi = hi; layout();
  }
  function setEvents(evs, idx) {
    S.evs = evs || []; S.idx = 0;
    S.evs.forEach(function (e) { delete e.doneAt; });
    setIndex(idx || 0, true);
  }
  function setIndex(idx, snap) {
    var now = performance.now();
    S.idx = idx;
    for (var i = 0; i < S.evs.length && i < idx; i++) if (!S.evs[i].doneAt) S.evs[i].doneAt = now;
    var e = S.evs[idx];
    S.tgt = e ? e.absBeat : (S.evs.length ? S.evs[S.evs.length - 1].absBeat + 1 : 0);
    if (snap) S.off = S.tgt;
  }
  function press(n, cls, name, need) {
    var now = performance.now();
    S.keys[n] = { cls: cls, at: now, rel: 0 };
    var gm = geom(n); if (!gm) return;
    S.bubbles.push({ x: gm.x + gm.w / 2, t: now, text: cls === 'bad' && need ? 'Try ' + need : name, cls: cls });
    if (cls === 'ok') sparks(n);
  }
  function release(n) {
    var k = S.keys[n]; if (!k) return;
    k.rel = Math.max(performance.now(), k.at + 350);
  }
  function sparks(n) {
    var gm = geom(n); if (!gm) return;
    var x = gm.x + gm.w / 2, y = S.hitY, c = colorOf(n);
    for (var i = 0; i < 16; i++) {
      var a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2, v = 120 + Math.random() * 240;
      S.parts.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 0.55 + Math.random() * 0.35, c: i % 3 ? c : '#fff6c9', s: 3 + Math.random() * 4, g: 520, kind: 'spark' });
    }
  }
  function confetti(n) {
    n = n || 90;
    for (var i = 0; i < n; i++) S.parts.push({ x: Math.random() * S.W, y: -10 - Math.random() * 120, vx: (Math.random() - 0.5) * 120, vy: 90 + Math.random() * 190, life: 0, max: 2.2 + Math.random() * 1.2, c: CONF[i % CONF.length], s: 6 + Math.random() * 6, g: 60, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 8, kind: 'conf' });
  }
  function clearKeys() { S.keys = {}; S.bubbles = []; }

  function update(dt) {
    S.off += (S.tgt - S.off) * (1 - Math.exp(-dt * 9));
    S.parts = S.parts.filter(function (p) {
      p.life += dt; if (p.life > p.max) return false;
      p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; if (p.rot !== undefined) p.rot += p.vr * dt; return true;
    });
    var now = performance.now();
    S.bubbles = S.bubbles.filter(function (b) { return now - b.t < 1100; });
  }

  function draw() {
    var c = S.cx, W = S.W, H = S.H, now = performance.now(), i, e, k;
    c.clearRect(0, 0, W, H);
    // lanes
    c.strokeStyle = 'rgba(255,255,255,.07)'; c.lineWidth = 1;
    for (i = 0; i <= S.whites.length; i++) { c.beginPath(); c.moveTo(i * S.ww, 0); c.lineTo(i * S.ww, S.hitY); c.stroke(); }
    // hit line
    var gl = c.createLinearGradient(0, S.hitY - 26, 0, S.hitY);
    gl.addColorStop(0, 'rgba(255,255,255,0)'); gl.addColorStop(1, 'rgba(255,255,255,.22)');
    c.fillStyle = gl; c.fillRect(0, S.hitY - 26, W, 26);
    // falling notes
    for (i = Math.max(0, S.idx - 3); i < S.evs.length; i++) {
      e = S.evs[i];
      var bottom = S.hitY - (e.absBeat - S.off) * S.ppb;
      if (bottom < -10 && i >= S.idx) break;
      var h = Math.max(30, Math.min(S.ppb * 2.2, (e.dur || 1) * S.ppb - 12)), top = bottom - h;
      var alpha = 1, grow = 0;
      if (e.doneAt) { var q = (now - e.doneAt) / 380; if (q >= 1) continue; alpha = 1 - q; grow = q * 8; }
      var cur = (i === S.idx);
      c.globalAlpha = alpha;
      if (e.unknown > 0 || !e.pitches.length) {
        var w3 = S.ww * 3, x3 = (W - w3) / 2;
        c.fillStyle = 'rgba(255,255,255,.16)'; rr(c, x3, top, w3, h, 14); c.fill();
        c.fillStyle = 'rgba(255,255,255,.8)'; c.font = '700 22px Montserrat,sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText('?', W / 2, top + h / 2);
      } else {
        e.pitches.forEach(function (p) {
          var gm = geom(p); if (!gm) return;
          var bw = gm.black ? gm.w * 0.95 : gm.w * 0.84, bx = gm.x + (gm.w - bw) / 2 - grow / 2;
          var gr = c.createLinearGradient(0, top, 0, top + h);
          var col = colorOf(p); gr.addColorStop(0, col); gr.addColorStop(1, shade(col, -0.18));
          if (cur) { c.shadowColor = col; c.shadowBlur = 20 + 8 * Math.sin(now / 160); }
          c.fillStyle = gr; rr(c, bx, top - grow, bw + grow, h + grow, 14); c.fill();
          c.shadowBlur = 0;
          if (cur) { c.strokeStyle = 'rgba(255,255,255,.95)'; c.lineWidth = 3; rr(c, bx, top, bw, h, 14); c.stroke(); }
          c.fillStyle = 'rgba(20,16,60,.78)'; c.font = '700 ' + Math.max(12, Math.min(20, S.ww * 0.42)) + 'px Montserrat,sans-serif';
          c.textAlign = 'center'; c.textBaseline = 'middle';
          c.fillText(LET[p % 12].replace('#', '\u266f'), bx + bw / 2, top + Math.min(h / 2, 22));
        });
      }
      c.globalAlpha = 1;
    }
    // keyboard
    var kt = S.hitY, kh = S.kbH, gap = 2;
    S.whites.forEach(function (n, ix) {
      var x = ix * S.ww;
      c.fillStyle = '#fbfaff'; rrBottom(c, x + gap / 2, kt, S.ww - gap, kh, 9); c.fill();
      overlay(n, function () { rrBottom(c, x + gap / 2, kt, S.ww - gap, kh, 9); });
      c.fillStyle = '#8b88a8'; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
      c.font = '700 ' + Math.max(10, Math.min(17, S.ww * 0.36)) + 'px Montserrat,sans-serif';
      c.fillText(n % 12 === 0 ? 'C' + (Math.floor(n / 12) - 1) : LET[n % 12], x + S.ww / 2, kt + kh - 9);
    });
    for (var n2 = S.lo; n2 <= S.hi; n2++) if (isBlack(n2)) {
      var gm = geom(n2); if (!gm) continue;
      var bh = kh * 0.6;
      c.fillStyle = '#26214f'; rrBottom(c, gm.x, kt, gm.w, bh, 6); c.fill();
      overlay(n2, (function (gm2, bh2) { return function () { rrBottom(c, gm2.x, kt, gm2.w, bh2, 6); }; })(gm, bh));
    }
    // hints on keys to press next
    var cur2 = S.evs[S.idx];
    if (S.hints && cur2 && cur2.pitches.length && !(cur2.unknown > 0)) {
      cur2.pitches.forEach(function (p) {
        var gm = geom(p); if (!gm) return;
        var r = Math.min(gm.w * 0.3, 11) + 2.5 * Math.sin(now / 170);
        c.fillStyle = colorOf(p); c.beginPath();
        c.arc(gm.x + gm.w / 2, kt + (gm.black ? kh * 0.6 * 0.75 : kh * 0.62), r, 0, 6.2832); c.fill();
        c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke();
      });
    }
    // bubbles
    S.bubbles.forEach(function (b) {
      var a = (now - b.t) / 1100, y = S.hitY - 30 - a * 46;
      c.globalAlpha = a < 0.7 ? 1 : 1 - (a - 0.7) / 0.3;
      c.font = '700 20px Montserrat,sans-serif'; var w = c.measureText(b.text).width + 24;
      c.fillStyle = KEYC[b.cls] || KEYC.neu; rr(c, b.x - w / 2, y - 18, w, 34, 17); c.fill();
      c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(b.text, b.x, y);
      c.globalAlpha = 1;
    });
    // particles
    S.parts.forEach(function (p) {
      var f = 1 - p.life / p.max; c.globalAlpha = Math.max(0, f); c.fillStyle = p.c;
      if (p.kind === 'conf') { c.save(); c.translate(p.x, p.y); c.rotate(p.rot); c.fillRect(-p.s / 2, -p.s / 3, p.s, p.s * 0.6); c.restore(); }
      else { c.beginPath(); c.arc(p.x, p.y, p.s * f + 1, 0, 6.2832); c.fill(); }
      c.globalAlpha = 1;
    });
  }
  function overlay(n, path) {
    var k = S.keys[n]; if (!k) return;
    var now = performance.now(), a = 1;
    if (k.rel && now > k.rel) { a = 1 - (now - k.rel) / 320; if (a <= 0) { delete S.keys[n]; return; } }
    S.cx.globalAlpha = a; S.cx.fillStyle = KEYC[k.cls] || KEYC.neu; path(); S.cx.fill(); S.cx.globalAlpha = 1;
  }
  function shade(hex, amt) {
    var v = parseInt(hex.slice(1), 16), r = v >> 16, gg = (v >> 8) & 255, b = v & 255;
    function f(x) { return Math.max(0, Math.min(255, Math.round(x + 255 * amt))); }
    return 'rgb(' + f(r) + ',' + f(gg) + ',' + f(b) + ')';
  }
  function frame(ts) {
    requestAnimationFrame(frame);
    if (!S.cv || !S.cv.offsetParent) { S.last = ts; return; }
    var dt = Math.min(0.05, (ts - S.last) / 1000 || 0.016); S.last = ts;
    if (Math.abs(S.cv.getBoundingClientRect().width - S.W) > 2) layout();
    update(dt); draw();
  }
  function init(canvas) {
    S.cv = canvas; S.cx = canvas.getContext('2d'); layout(); S.ready = true;
    window.addEventListener('resize', layout);
    requestAnimationFrame(frame);
  }
  g.Stage = { init: init, setView: setView, setEvents: setEvents, setIndex: setIndex, press: press, release: release, confetti: confetti, clearKeys: clearKeys, relayout: layout, setHints: function (v) { S.hints = !!v; }, name: nm, state: S };
})(window);
