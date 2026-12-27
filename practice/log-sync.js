/* Copies the practice log to the parent's own Google Sheet, if a link has been saved on this device.
   Unsent entries wait in a queue, so practice without Wi-Fi is sent later. */
(function () {
  'use strict';
  var URL_OK = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;
  function load(k, d) { try { var s = localStorage.getItem(k); return s ? JSON.parse(s) : d; } catch (e) { return d; } }
  function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage may be unavailable */ } }
  var busy = false, again = false, timer = null;

  function status(t) { var p = document.getElementById('lg-msg'); if (p) p.textContent = t; }
  function days() {
    var d = (load('pp.v1', {}) || {}).days || {};
    return Object.keys(d).sort().slice(-14).map(function (k) { return { day: k, minutes: Math.round(d[k] / 60) }; });
  }
  function flush() {
    var url = load('pp.logurl', '');
    if (!url) return;
    if (busy) { again = true; return; }
    var queue = load('pp.queue', []);
    busy = true;
    fetch(url, { method: 'POST', body: JSON.stringify({ attempts: queue.slice(0, 200), days: days() }) })
      .then(function (r) { return r.json(); })
      .then(function (r) {
        if (!r || !r.ok) throw new Error('not accepted');
        var sent = {};
        queue.slice(0, 200).forEach(function (a) { sent[a.id] = true; });
        store('pp.queue', load('pp.queue', []).filter(function (a) { return !sent[a.id]; }));
        status('Sheet up to date.');
      })
      .catch(function () { status('Could not reach the Sheet. It will try again later.'); })
      .then(function () { busy = false; if (again) { again = false; flush(); } });
  }
  function soon() { clearTimeout(timer); timer = setTimeout(flush, 30000); }

  window.LogSync = {
    /* Song files in the parent's "Piano scores" Drive folder. */
    scores: function () {
      var url = load('pp.logurl', '');
      if (!url) return Promise.reject(new Error('A grown-up needs to save the Sheet link first: My practice, then Grown-ups.'));
      return fetch(url, { method: 'POST', body: JSON.stringify({ action: 'scores' }) })
        .then(function (r) { return r.json(); })
        .catch(function () { throw new Error('Could not reach Drive. Check the Wi-Fi and the script deployment.'); })
        .then(function (r) {
          if (!r || !r.ok) throw new Error('Drive did not accept the request.');
          if (!Array.isArray(r.files)) throw new Error('The Sheet script is the old version. Paste the new script and deploy a new version.');
          return r.files;
        });
    },
    add: function (s) {
      if (!load('pp.logurl', '')) return;
      var q = load('pp.queue', []);
      q.push({
        id: s.ts + '-' + Math.random().toString(36).slice(2, 8), ts: s.ts, kind: s.kind, label: s.label,
        stars: s.stars, acc: s.acc, bars: Object.keys(s.errs || {}).join(', ')
      });
      store('pp.queue', q.slice(-500));
      flush();
    },
    minutes: soon
  };

  var box = document.getElementById('lg-url');
  box.value = load('pp.logurl', '');
  document.getElementById('lg-save').onclick = function () {
    var v = box.value.trim();
    if (v && !URL_OK.test(v)) { status('That is not a Google Apps Script link. It should start with https://script.google.com and end in /exec.'); return; }
    store('pp.logurl', v);
    if (!v) { store('pp.queue', []); status('Sheet link removed.'); return; }
    status('Saved. Sending\u2026');
    flush();
  };
  window.addEventListener('online', flush);
  document.addEventListener('visibilitychange', function () { if (document.hidden) setTimeout(flush, 0); });
  setTimeout(flush, 2000);
})();
