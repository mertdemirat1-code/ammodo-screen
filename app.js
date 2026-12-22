(function () {
  'use strict';
  /* Ammodo: Kunden-Screen, Schaufenster, Handy-Reservierung und Team-Bereich.
     Daten kommen aus Supabase (siehe README.md). Nach Änderungen: node tools/version.mjs */
  var DATA_URL = 'sortiment.json';

  // Leerer Start, bis die erste Woche geladen ist (das Startbild liegt solange darüber).
  var DEMO = { meta: { demo: true }, hottest: [{ id: '-', name: '–' }], radar: [{ id: '-', name: '–' }] };

  var root = document.documentElement;
  function $(s) { return document.querySelector(s); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d || 0); }
  var euro = new Intl.NumberFormat('de-AT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('ammodo:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('ammodo:' + k, JSON.stringify(v)); } catch (e) {} }
  };
  var SECTIONS = { hot: { key: 'hottest', title: 'The Hottest' }, radar: { key: 'radar', title: 'Under the Radar' } };
  var state = { data: null, source: 'demo', view: 'home', section: 'hot', mode: 'interactive', idx: { hot: 0, radar: 0 },
    detail: false, settings: false, guest: 0, interval: 18, limit: 1, storeName: '', timer: null, idleT: null, lastFocus: null, loadedAt: null, err: '' };

  function normItem(x, i, pre, label) {
    if (!x || typeof x !== 'object' || typeof x.name !== 'string' || !x.name.trim()) throw new Error('Eintrag ' + (i + 1) + ' in "' + label + '" hat keinen Namen.');
    var v = x.variants || {};
    return {
      id: String(x.id != null ? x.id : pre + i), name: x.name.trim(), brand: x.brand ? String(x.brand) : '', category: x.category ? String(x.category) : '',
      price: x.price != null && isFinite(Number(x.price)) ? Number(x.price) : null,
      image: typeof x.image === 'string' && /^(https?:|data:image\/|images\/)/i.test(x.image) ? x.image : '',
      lead: x.lead ? String(x.lead) : '', requestLabel: x.requestLabel ? String(x.requestLabel).slice(0, 40) : '', story: x.story ? String(x.story) : '',
      specs: Array.isArray(x.specs) ? x.specs.filter(function (r) { return Array.isArray(r) && r.length >= 2; }).slice(0, 8) : [],
      variants: { label: v.label ? String(v.label) : 'Größe', all: Array.isArray(v.all) ? v.all.map(String) : [], available: Array.isArray(v.available) ? v.available.map(String) : [], partial: !!v.partial },
      signal: x.signal && typeof x.signal === 'object' ? x.signal : { type: 'none' },
      matches: Array.isArray(x.matches) ? x.matches.filter(function (m) { return m && typeof m.name === 'string' && m.name.trim(); }).slice(0, 4).map(function (m) {
        return { name: String(m.name), brand: m.brand ? String(m.brand) : '', price: m.price != null && isFinite(Number(m.price)) ? Number(m.price) : null,
          image: typeof m.image === 'string' && /^https?:/i.test(m.image) ? m.image : '' }; }) : []
    };
  }
  function normalize(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Die Daten sind kein JSON-Objekt.');
    function mk(list, pre, label) {
      if (!Array.isArray(list) || !list.length) throw new Error('Die Liste "' + label + '" fehlt oder ist leer.');
      return list.map(function (x, i) { return normItem(x, i, pre, label); });
    }
    var m = raw.meta || {};
    return { meta: { demo: m.demo != null ? !!m.demo : true, updated: m.updated ? String(m.updated) : '', store: m.store ? String(m.store).slice(0, 60) : '' },
      hottest: mk(raw.hottest || raw.bestseller, 'h', 'hottest'), radar: mk(raw.radar || raw.underrated, 'r', 'radar') };
  }
  function listOf(sec) { return state.data[SECTIONS[sec].key].slice(0, state.limit); }
  function current(sec) { var l = listOf(sec); return l[Math.min(state.idx[sec], l.length - 1)]; }

  // Marke und Teil in einer Zeile: „Ein Cashmere-Pullover der Marke Zegna“. Den Artikel nur, wenn das Geschlecht sicher ist.
  function itemLine(it) {
    var art = /(jacke|hose|weste|krawatte|mütze|tasche|jeans|chino|fliege|kappe)$/i.test(it.name) ? 'Eine ' :
      /(pullover|pulli|blazer|sakko|hemd|mantel|shirt|polo|anzug|gürtel|schal|cardigan|parka|hoodie|rollkragen|troyer|blouson)$/i.test(it.name) ? 'Ein ' : '';
    return art + it.name + (it.brand ? ' der Marke ' + it.brand : '');
  }
  // Ohne Foto (oder wenn es nicht lädt) steht die Marke als Schriftbild da, nie ein falsches Teil.
  function noImg(item) { return '<span class="noimg" aria-hidden="true">' + esc(item.brand || item.name) + '</span>'; }
  /* ---- Produktfotos immer auf Weiß ----
     Einfarbige Studio-Hintergründe (z. B. Beige) werden im Browser weiß gerechnet. Nur Hintergrund und Schatten ändern sich,
     das Teil selbst bleibt, wie es ist. Fotos mit unruhigem Hintergrund oder ohne Freigabe (CORS) bleiben unverändert. */
  var fotos = {};
  function setFoto(img, url) {
    (fotos[url] = fotos[url] || fotoWeiss(url)).then(function (f) { if (f.cors) img.crossOrigin = 'anonymous'; img.src = f.src; });
  }
  function fotoWeiss(url) {
    return new Promise(function (done) {
      var im = new Image(); im.crossOrigin = 'anonymous';
      im.onerror = function () { delete fotos[url]; done({ src: url }); };
      im.onload = function () {
        try {
          var c = weissRechnen(im);
          if (c) c.toBlob(function (b) { done(b ? { src: URL.createObjectURL(b) } : { src: url, cors: true }); }, 'image/png');
          else done({ src: url, cors: true });
        } catch (e) { done({ src: url }); }
      };
      im.src = url;
    });
  }
  // Gibt null zurück, wenn nichts zu tun ist.
  function weissRechnen(im) {
    var z = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight)), w = Math.round(im.naturalWidth * z), h = Math.round(im.naturalHeight * z), n = w * h;
    if (w < 20 || h < 20) return null;
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(im, 0, 0, w, h);
    var pic = x.getImageData(0, 0, w, h), d = pic.data, i, k, g = hintergrund(d, w, h);
    // Nur bei einfarbigem Hintergrund, der noch nicht weiß ist
    if (!g || Math.min.apply(null, g.bg) >= 253) return null;
    var bg = g.bg, hell = g.hell, maske = g.maske;
    // Weiß rechnen, an der Kante weich auslaufend
    for (i = 0; i < n; i++) {
      var s = 0, m = 0, ix = i % w, iy = (i - ix) / w;
      if (ix > 0 && ix < w - 1 && iy > 0 && iy < h - 1) {
        for (var yy = -w; yy <= w; yy += w) for (var xx = -1; xx <= 1; xx++) { s += maske[i + yy + xx]; m++; }
      } else { s = maske[i]; m = 1; }
      var t = maske[i] ? 1 : s / m; if (!t) continue;
      // Rauschen im Hintergrund wird reines Weiß, der Schatten läuft weich dorthin aus
      var f = maske[i] ? Math.min(1, Math.max(0, (hell[i] - .8) / .17)) : 0; f = f * f * (3 - 2 * f);
      for (k = 0; k < 3; k++) { var v = d[i * 4 + k] * (1 + t * (255 / bg[k] - 1)); d[i * 4 + k] = v + (255 - v) * f; }
    }
    x.putImageData(pic, 0, 0);
    // Leeren Rand abschneiden, damit das Teil so groß und mittig steht wie die anderen
    var zl = new Uint32Array(h), sp = new Uint32Array(w);
    for (i = 0; i < n; i++) if (!maske[i] || hell[i] < .85) { zl[(i / w) | 0]++; sp[i % w]++; }
    function voll(z) { return z > 3; }
    var o = zl.findIndex(voll), u = h - 1 - zl.slice().reverse().findIndex(voll), l = sp.findIndex(voll), re = w - 1 - sp.slice().reverse().findIndex(voll);
    if (o < 0 || l < 0 || u - o < h * .2 || re - l < w * .2) return c;
    var rd = Math.round(Math.max(u - o, re - l) * .08); o = Math.max(0, o - rd); l = Math.max(0, l - rd); u = Math.min(h, u + rd); re = Math.min(w, re + rd);
    var c2 = document.createElement('canvas'); c2.width = re - l; c2.height = u - o; c2.getContext('2d').drawImage(c, -l, -o); return c2;
  }
  /* ---- Tiefe: das Teil schwebt vor seiner weißen Karte ----
     Dafür wird es im Browser aus dem einfarbigen Hintergrund ausgeschnitten und bekommt einen eigenen weichen Schatten.
     Helle Teile (weißes Hemd auf Weiß), unruhige Fotos und Fotos ohne Freigabe (CORS) bleiben als normales Foto auf der Karte. */
  var teile = {};
  function freiesTeil(url) {
    return teile[url] = teile[url] || new Promise(function (done) {
      var im = new Image(); im.crossOrigin = 'anonymous';
      im.onerror = function () { delete teile[url]; done(null); };
      im.onload = function () {
        try {
          var f = freistellen(im);
          if (!f) return done(null);
          f.teil.toBlob(function (b) { done(b ? { teil: URL.createObjectURL(b), schatten: f.schatten.toDataURL('image/png') } : null); }, 'image/png');
        } catch (e) { done(null); }
      };
      im.src = url;
    });
  }
  // Gibt null zurück, wenn sich das Teil nicht sauber ausschneiden lässt.
  function freistellen(im) {
    var z = Math.min(1, 1400 / Math.max(im.naturalWidth, im.naturalHeight)), w = Math.round(im.naturalWidth * z), h = Math.round(im.naturalHeight * z), n = w * h, i, k;
    if (w < 200 || h < 200) return null;
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(im, 0, 0, w, h);
    var pic = x.getImageData(0, 0, w, h), g = hintergrund(pic.data, w, h);
    if (!g) return null;
    var d = pic.data, maske = g.maske, anzahl = 0, licht = 0, l = w, r = 0, o = h, u = 0;
    for (i = 0; i < n; i++) if (!maske[i]) {
      var ix = i % w, iy = (i - ix) / w; anzahl++; licht += g.hell[i];
      if (ix < l) l = ix; if (ix > r) r = ix; if (iy < o) o = iy; if (iy > u) u = iy;
    }
    // Zu wenig übrig, ausgefranst oder fast so hell wie der Hintergrund: lieber das normale Foto
    if (anzahl < n * .06 || anzahl < (r - l) * (u - o) * .4 || licht / anzahl > .78) return null;
    // Kante: ein Bildpunkt nach innen, dann weich. So bleibt kein heller Saum.
    var innen = new Uint8Array(n);
    for (i = w; i < n - w; i++) innen[i] = !maske[i] && !maske[i - 1] && !maske[i + 1] && !maske[i - w] && !maske[i + w] ? 1 : 0;
    for (i = 0; i < n; i++) {
      var s = 0;
      if (i > w && i < n - w - 1) for (var yy = -w; yy <= w; yy += w) for (var xx = -1; xx <= 1; xx++) s += innen[i + yy + xx];
      d[i * 4 + 3] = Math.round(s / 9 * 255);
    }
    x.putImageData(pic, 0, 0);
    // Teil und Schatten haben dieselbe Fläche mit gleichem Rand, damit sie genau übereinander liegen
    var bw = r - l + 1, bh = u - o + 1, rd = Math.round(Math.max(bw, bh) * TEIL_RAND);
    var t = document.createElement('canvas'); t.width = bw + 2 * rd; t.height = bh + 2 * rd; t.getContext('2d').drawImage(c, l, o, bw, bh, rd, rd, bw, bh);
    return { teil: t, schatten: schattenVon(t) };
  }
  var TEIL_RAND = .08;
  // Klein gerechnet und fertig weichgezeichnet, damit das Tablet beim Bewegen nichts mehr rechnen muss
  function schattenVon(t) {
    var z = 200 / Math.max(t.width, t.height), w = Math.round(t.width * z), h = Math.round(t.height * z), n = w * h, c = document.createElement('canvas'), i;
    c.width = w; c.height = h; var x = c.getContext('2d'); x.drawImage(t, 0, 0, w, h);
    var p = x.getImageData(0, 0, w, h), a = new Float32Array(n), R = 4;
    for (i = 0; i < n; i++) a[i] = p.data[i * 4 + 3];
    for (var lauf = 0; lauf < 6; lauf++) {
      var b = new Float32Array(n), quer = lauf % 2 === 0;
      for (i = 0; i < n; i++) {
        var ix = i % w, iy = (i - ix) / w, s = 0;
        for (var k = -R; k <= R; k++) { var q = quer ? ix + k : iy + k; if (q >= 0 && q < (quer ? w : h)) s += a[quer ? iy * w + q : q * w + ix]; }
        b[i] = s / (2 * R + 1);
      }
      a = b;
    }
    for (i = 0; i < n; i++) { p.data[i * 4] = 7; p.data[i * 4 + 1] = 24; p.data[i * 4 + 2] = 30; p.data[i * 4 + 3] = a[i]; }
    x.putImageData(p, 0, 0); return c;
  }
  // Vom Rand nach innen: was hell, einfarbig und ohne harte Kante mit dem Rand verbunden ist, gehört zum Hintergrund (auch der weiche Schatten)
  function hintergrund(d, w, h) {
    var n = w * h, rand = [], i, k;
    for (i = 0; i < w; i++) rand.push(i, n - w + i);
    for (i = 1; i < h - 1; i++) rand.push(i * w, i * w + w - 1);
    var bg = [0, 1, 2].map(function (ch) { return rand.map(function (p) { return d[p * 4 + ch]; }).sort(function (a, b) { return a - b; })[rand.length >> 1]; });
    if (Math.min.apply(null, bg) < 150) return null;
    var nah = rand.filter(function (p) { return Math.abs(d[p * 4] - bg[0]) < 16 && Math.abs(d[p * 4 + 1] - bg[1]) < 16 && Math.abs(d[p * 4 + 2] - bg[2]) < 16; });
    if (nah.length < rand.length * .8) return null;
    var bb = bg[0] * bg[0] + bg[1] * bg[1] + bg[2] * bg[2], hell = new Float32Array(n), ok = new Uint8Array(n), maske = new Uint8Array(n), q = new Int32Array(n), a = 0, e = 0;
    for (i = 0; i < n; i++) {
      k = (d[i * 4] * bg[0] + d[i * 4 + 1] * bg[1] + d[i * 4 + 2] * bg[2]) / bb; hell[i] = k;
      ok[i] = k > .3 && k < 1.15 && Math.abs(d[i * 4] - k * bg[0]) < 9 && Math.abs(d[i * 4 + 1] - k * bg[1]) < 9 && Math.abs(d[i * 4 + 2] - k * bg[2]) < 9 ? 1 : 0;
    }
    nah.forEach(function (p) { maske[p] = 1; q[e++] = p; });
    function geh(von, p) { if (!maske[p] && ok[p] && Math.abs(hell[p] - hell[von]) < .035) { maske[p] = 1; q[e++] = p; } }
    while (a < e) {
      var p = q[a++], px = p % w;
      if (px > 0) geh(p, p - 1); if (px < w - 1) geh(p, p + 1); if (p >= w) geh(p, p - w); if (p < n - w) geh(p, p + w);
    }
    return { bg: bg, nah: nah, hell: hell, maske: maske };
  }
  // Legt Schatten und Teil auf die Karte. Gelingt das Ausschneiden nicht, bleibt alles, wie es ist.
  function mitTiefe(karte, halter, url, gilt) {
    karte.classList.remove('tief');
    freiesTeil(url).then(function (f) {
      if (!f || !gilt()) return;
      var s = new Image(), t = new Image(); s.className = 'schatten neu'; t.className = 'teil neu'; s.alt = ''; t.alt = '';
      t.onload = function () { if (!gilt()) return; halter.querySelectorAll('.schatten, .teil').forEach(function (e) { e.remove(); }); halter.appendChild(s); halter.appendChild(t); karte.classList.add('tief');
        void t.offsetWidth; s.classList.remove('neu'); t.classList.remove('neu'); }; // erst der Anfang, dann beginnt die Bewegung
      s.src = f.schatten; t.src = f.teil;
    });
  }
  /* Tablet: die Karte neigt sich zum Finger. Nur Drehung und Verschiebung, das schafft auch ein älteres Tablet. */
  function bindKippen() {
    var aktiv = null, sx = 0, sy = 0, weit = false;
    function los() { if (aktiv) { aktiv.classList.remove('kippt'); ['--kx', '--ky', '--lx', '--ly'].forEach(function (v) { aktiv.style.removeProperty(v); }); } aktiv = null; }
    function kipp(e) {
      var b = aktiv.parentNode.getBoundingClientRect(), x = Math.max(-1, Math.min(1, (e.clientX - b.left) / b.width * 2 - 1)), y = Math.max(-1, Math.min(1, (e.clientY - b.top) / b.height * 2 - 1));
      aktiv.style.setProperty('--ky', (x * 2.4).toFixed(2) + 'deg'); aktiv.style.setProperty('--kx', (-y * 2).toFixed(2) + 'deg'); aktiv.style.setProperty('--lx', x.toFixed(2)); aktiv.style.setProperty('--ly', y.toFixed(2));
    }
    document.addEventListener('pointerdown', function (e) {
      weit = false; los(); if (state.mode !== 'interactive' || state.remote) return;
      var k = e.target.closest('.kipp'); if (!k) return;
      aktiv = k; sx = e.clientX; sy = e.clientY; k.classList.add('kippt'); kipp(e);
    });
    document.addEventListener('pointermove', function (e) { if (!aktiv) return; if (Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) > 14) weit = true; kipp(e); });
    ['pointerup', 'pointercancel'].forEach(function (t) { document.addEventListener(t, los); });
    // Wer die Karte nur bewegt, will sie nicht öffnen. Kurzes Tippen öffnet wie bisher.
    document.addEventListener('click', function (e) { if (weit && e.target.closest('.gate, .stage')) { e.stopPropagation(); e.preventDefault(); } weit = false; }, true);
  }
  function paintArt(el, item, animate) {
    var old = el.querySelector('img');
    if (item.image && old && old.getAttribute('data-foto') === item.image) return;
    var turn = el._turn = (el._turn || 0) + 1;
    var karte = el.closest('.kipp'); if (karte) karte.classList.remove('tief');
    el.innerHTML = item.image ? '' : noImg(item);
    if (item.image) {
      var img = new Image(); img.className = 'photo'; img.alt = item.name;
      img.addEventListener('load', function () { if (el._turn === turn) { el.innerHTML = ''; el.appendChild(img); if (karte) mitTiefe(karte, el, item.image, function () { return el._turn === turn; }); } });
      img.addEventListener('error', function () { if (el._turn === turn) el.innerHTML = noImg(item); });
      img.setAttribute('data-foto', item.image); setFoto(img, item.image);
    }
    if (animate) { el.classList.remove('art-swap'); void el.offsetWidth; el.classList.add('art-swap'); }
  }
  function signalHTML(sec, item) {
    var s = item.signal || {}, out = { label: '', html: '' };
    if (sec === 'hot') {
      if (s.sold == null || !isFinite(Number(s.sold))) return out;
      var sold = Math.max(0, Math.round(num(s.sold))), w = Math.max(1, Math.round(num(s.weeks, 1)));
      out.label = 'Verkauft';
      out.html = '<span class="sig-big">' + sold + ' Stück</span><span class="sig-txt">' + (w === 1 ? 'in der letzten Woche' : 'in den letzten ' + w + ' Wochen') + '</span>';
      return out;
    }
    var base = s.type === 'interest' ? Math.max(0, Math.round(num(s.count))) : 0, d = Math.max(1, Math.round(num(s.days, 7)));
    var cnt = base + localCount(item.id, d);
    if (!cnt) return out;
    out.label = 'Nachgefragt';
    out.html = '<span class="sig-big">' + cnt + '×</span><span class="sig-txt">' + esc(s.type === 'interest' && s.text ? s.text : 'zur Anprobe angefragt') + ', in den letzten ' + d + ' Tagen</span>';
    return out;
  }
  // Anfragen am Screen: nur auf diesem Gerät gespeichert, für das Personal sichtbar.
  function loadReqs() { var a = store.get('requests', []); if (!Array.isArray(a)) a = []; var cut = Date.now() - 30 * 864e5; return a.filter(function (r) { return r && r.t > cut; }).slice(-500); }
  function localCount(id, days) { var cut = Date.now() - days * 864e5; return loadReqs().filter(function (r) { return r.id === id && r.t > cut; }).length; }
  // Nach 90 Sekunden Ruhe beginnt ein neuer Kunde, dann ist derselbe Knopf wieder frei.
  function recentReq(id, size) { var cut = Math.max(Date.now() - 10 * 60000, state.guest); return loadReqs().some(function (r) { return r.id === id && r.t > cut && (size === undefined || (r.size || '') === (size || '')); }); }
  var pickedSize = {};
  function needsSize(it) { return !!(it.variants && it.variants.available && it.variants.available.length); }
  function sizeOf(it) { return pickedSize[it.id] || ''; }
  function known(sz) { return !!sz && sz !== '?' && sz !== '+'; }
  function sizeText(sz) { return sz === '+' ? 'andere Größe' : sz === '?' ? 'Größe unsicher' : (sz ? 'Gr. ' + sz : ''); }
  function reqLabel(it) { return it.requestLabel || 'Zur Anprobe anfragen'; }
  function openReqs() { var cut = Date.now() - 30 * 60000; return loadReqs().filter(function (r) { return !r.done && r.t > cut; }); }
  function ago(t) { var m = Math.round((Date.now() - t) / 60000); if (m < 1) return 'gerade eben'; if (m < 60) return 'vor ' + m + ' Min.'; return 'vor ' + Math.round(m / 60) + ' Std.'; }
  function renderReqList() {
    var l = openReqs().sort(function (a, b) { return b.t - a.t; });
    $('#reqList').innerHTML = l.length ? l.map(function (r) {
      return '<div class="reqrow"><span><strong>' + esc(r.name + (r.size ? ' · ' + sizeText(r.size) : '')) + '</strong><span class="reqwhen">' + ago(r.t) + '</span></span><button type="button" class="btn" data-done="' + r.t + '">Erledigt</button></div>';
    }).join('') : '<p>Keine offenen Anfragen.</p>';
  }
  function refreshReqUI() {
    var n = openReqs().length, b = $('#gearBadge'); b.textContent = n; b.hidden = !n;
    document.title = (n ? '(' + n + ') ' : '') + 'AMMODO In-Store';
    if (state.view === 'browse') renderBrowse(false);
    if (state.settings) renderReqList();
  }
  /* Anfragen zusätzlich an die Sammelstelle (Supabase) schicken.
     Erst in einen Postausgang auf dem Gerät, damit bei schlechtem WLAN nichts verloren geht. */
  var SB_URL = 'https://bsxckavgvethfgkivbli.supabase.co', SB_KEY = 'sb_publishable_gE14Y4XTGvDb14Cz6lFT5g_TMYfKztQ', SB_STORE = 'sagmeister', sbBusy = false, sbRetry = null;

  /* ---- Handy (QR-Code): Reservieren, Anprobe-Termin, Melden wenn die Größe wieder da ist ---- */
  var RES_TXT = {
    reservierung: { btn: 'Reservieren', title: 'Für Sie zurücklegen', lead: 'Wir legen das Teil 48 Stunden für Sie zurück. Sie bezahlen erst im Geschäft.', ok: 'Danke! Wir legen es für Sie zurück und melden uns kurz zur Bestätigung.' },
    termin: { btn: 'Anprobe-Termin vereinbaren', title: 'Termin zur Anprobe', lead: 'Sagen Sie uns, wann Sie kommen. Wir halten das Teil in Ihrer Größe bereit und nehmen uns Zeit für Sie.', ok: 'Danke! Wir haben Ihren Termin notiert und bestätigen ihn kurz per E-Mail oder Telefon.' },
    melden: { btn: 'Benachrichtigen, wenn wieder da', title: 'Wir melden uns', lead: 'Diese Größe ist gerade nicht da. Sobald sie wieder eintrifft, sagen wir Ihnen Bescheid.', ok: 'Danke! Sobald Ihre Größe wieder da ist, melden wir uns bei Ihnen.' }
  };
  function shopName() { return state.storeName || state.data.meta.store || 'uns'; }
  /* Öffnungszeiten Bregenz laut sagmeister.at (Stand 12/2026): Mo-Fr 9.30-18, Sa 9.30-17, So zu.
     Letzter Termin 30 Minuten vor Ladenschluss. Minuten seit Mitternacht: [auf, letzter Termin]. */
  var SHOP = { tel: '+43 5574 43 190', privacy: 'https://sagmeister.at/dsgvo', hours: { 1: [570, 1050], 2: [570, 1050], 3: [570, 1050], 4: [570, 1050], 5: [570, 1050], 6: [570, 990] },
    // Heiligabend und Silvester schließen die Geschäfte früher
    special: { '12-24': [570, 750], '12-31': [570, 750] } };
  function two(n) { return ('0' + n).slice(-2); }
  function dayKey(d) { return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); }
  function easter(y) { // Gaußsche Osterformel (gregorianisch)
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3),
      h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
    return new Date(y, Math.floor(n / 31) - 1, n % 31 + 1);
  }
  function isHoliday(d) {
    if (['01-01', '01-06', '05-01', '08-15', '10-26', '11-01', '12-08', '12-25', '12-26'].indexOf(two(d.getMonth() + 1) + '-' + two(d.getDate())) > -1) return true;
    var o = easter(d.getFullYear());
    return [1, 39, 50, 60].some(function (n) { return dayKey(new Date(o.getFullYear(), o.getMonth(), o.getDate() + n)) === dayKey(d); });
  }
  function slotsOf(d) {
    if (isHoliday(d)) return [];
    var h = SHOP.special[two(d.getMonth() + 1) + '-' + two(d.getDate())] || SHOP.hours[d.getDay()]; if (!h || !SHOP.hours[d.getDay()]) return [];
    var now = new Date(), min = dayKey(now) === dayKey(d) ? now.getHours() * 60 + now.getMinutes() + 60 : 0, o = [];
    for (var t = h[0]; t <= h[1]; t += 30) if (t >= min) o.push(two(Math.floor(t / 60)) + ':' + two(t % 60));
    return o;
  }
  function terminDays() {
    var o = [], n = new Date();
    for (var k = 0; k < 21; k++) { var x = new Date(n.getFullYear(), n.getMonth(), n.getDate() + k); if (slotsOf(x).length) o.push({ d: x, k: k }); }
    return o;
  }
  function terminOpts() {
    return terminDays().map(function (x) {
      return '<option value="' + dayKey(x.d) + '">' + (x.k === 0 ? 'Heute, ' : x.k === 1 ? 'Morgen, ' : '') + x.d.toLocaleDateString('de-AT', { weekday: 'short', day: 'numeric', month: 'numeric' }) + '</option>';
    }).join('');
  }
  function timeOpts(key) {
    var p = String(key || '').split('-'), d = p.length === 3 ? new Date(+p[0], +p[1] - 1, +p[2]) : (terminDays()[0] || {}).d;
    return d ? slotsOf(d).map(function (t) { return '<option>' + t + '</option>'; }).join('') : '';
  }
  function resBlock(it, cur) {
    var out = known(cur) && it.variants.available.indexOf(cur) < 0, k = state.resForm;
    if (state.resDone) return '<div class="res res--ok" role="status"><p>' + esc(state.resDone) + '</p></div>';
    if (!k) {
      if (needsSize(it) && !cur) return '<div class="res"><p class="res-lead">Wählen Sie oben Ihre Größe. Dann können Sie das Teil reservieren oder einen Anprobe-Termin vereinbaren.</p></div>';
      if (out) return '<div class="res"><p class="res-lead">Größe ' + esc(cur) + ' ist gerade nicht da.</p><button type="button" class="d-act d-act--res" data-act="res-open" data-kind="melden">' + RES_TXT.melden.btn + '</button></div>';
      return '<div class="res"><button type="button" class="d-act d-act--res" data-act="res-open" data-kind="reservierung">' + RES_TXT.reservierung.btn + (known(cur) ? ' · Gr. ' + esc(cur) : '') + '</button>' +
        '<button type="button" class="d-act" data-act="res-open" data-kind="termin">' + RES_TXT.termin.btn + '</button></div>';
    }
    var t = RES_TXT[k];
    return '<form class="res res-form" id="resForm" novalidate><h3>' + t.title + '</h3><p class="res-lead">' + t.lead + '</p>' +
      '<p class="res-item">' + esc([it.brand, it.name, cur ? sizeText(cur) : ''].filter(Boolean).join(' · ')) + '</p>' +
      (k === 'termin' ? '<div class="res-row"><label class="field"><span>Tag</span><select name="tag">' + terminOpts() + '</select></label><label class="field"><span>Uhrzeit</span><select name="zeit">' + timeOpts() + '</select></label></div>' : '') +
      (cur === '+' ? '<label class="field"><span>Welche Größe brauchen Sie?</span><input name="wunsch" autocomplete="off" maxlength="12" required></label>' : '') +
      '<label class="field"><span>Name</span><input name="name" autocomplete="name" maxlength="80" required></label>' +
      '<label class="field"><span>E-Mail</span><input name="email" type="email" inputmode="email" autocomplete="email" maxlength="120" required></label>' +
      '<label class="field"><span>Telefon (freiwillig, falls Sie lieber angerufen werden)</span><input name="telefon" type="tel" autocomplete="tel" maxlength="40"></label>' +
      '<label class="res-check"><input type="checkbox" name="newsletter"> <span>Ja, ich möchte jede Woche das neue Teil per E-Mail bekommen. Abmelden geht jederzeit.</span></label>' +
      '<p class="res-msg" id="resMsg" role="alert"></p>' +
      '<div class="res-acts"><button type="submit" class="d-act d-act--res" id="resGo">Absenden</button><button type="button" class="d-act" data-act="res-cancel">Abbrechen</button></div>' +
      '<p class="res-privacy">Ihre Angaben gehen nur an ' + esc(shopName()) + ' und werden nur für diese Anfrage verwendet. Wir löschen sie nach 30 Tagen' + (k === 'melden' ? ', Wartelisten nach 90 Tagen' : '') + ', außer Sie möchten die wöchentliche E-Mail. <a href="' + esc(SHOP.privacy) + '" target="_blank" rel="noopener">Datenschutzerklärung</a></p></form>';
  }
  function resSubmit(f) {
    var it = current(state.section), cur = sizeOf(it), k = state.resForm, v = function (n) { return (f.elements[n] && f.elements[n].value || '').trim(); };
    var msg = $('#resMsg'), email = v('email');
    if (cur === '+' && !v('wunsch')) { msg.textContent = 'Bitte geben Sie Ihre Größe ein.'; return; }
    if (!v('name')) { msg.textContent = 'Bitte geben Sie Ihren Namen ein.'; return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg.textContent = 'Bitte prüfen Sie Ihre E-Mail-Adresse.'; return; }
    var row = { store: SB_STORE, art: k, item_id: String(it.id).slice(0, 80), item_name: String([it.name, it.brand, it.category].filter(Boolean).join(' · ')).slice(0, 160),
      groesse: cur ? (cur === '?' ? 'unsicher' : cur === '+' ? v('wunsch') : String(cur)).slice(0, 20) : null, name: v('name').slice(0, 80), email: email.slice(0, 120), telefon: v('telefon').slice(0, 40) || null,
      newsletter: !!f.elements.newsletter.checked, termin_at: null };
    if (k === 'termin') { var d = new Date(v('tag') + 'T' + v('zeit') + ':00'); if (!isFinite(d.getTime()) || d < new Date()) { msg.textContent = 'Bitte wählen Sie eine Zeit in der Zukunft.'; return; } row.termin_at = d.toISOString(); }
    $('#resGo').disabled = true; msg.textContent = '';
    fetch(SB_URL + '/rest/v1/reservierungen', { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: JSON.stringify(row) })
      .then(function (r) { if (!r.ok) throw new Error('Status ' + r.status); state.resDone = RES_TXT[k].ok; state.resForm = ''; renderDetail(); })
      .catch(function () { $('#resGo').disabled = false; msg.innerHTML = 'Das hat gerade nicht geklappt. Bitte versuchen Sie es nochmal oder rufen Sie uns an: <a href="tel:' + SHOP.tel.replace(/\s/g, '') + '">' + SHOP.tel + '</a>'; });
  }
  function countScan(id) {
    try { var key = 'scan:' + id; if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, '1'); } catch (e) {}
    fetch(SB_URL + '/rest/v1/scans', { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ store: SB_STORE, item_id: String(id).slice(0, 80), quelle: 'fenster' }) }).catch(function () {});
  }
  // fetch mit Zeitlimit, damit eine hängende Verbindung nichts blockiert
  function sbPost(path, body) {
    var ac = window.AbortController ? new AbortController() : null, t = ac && setTimeout(function () { ac.abort(); }, 15000);
    return fetch(SB_URL + '/rest/v1/' + path, { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: JSON.stringify(body), signal: ac ? ac.signal : undefined })
      .then(function (r) { clearTimeout(t); return r; }, function (e) { clearTimeout(t); throw e; });
  }
  // Schickt eine Anfrage nach der anderen. Eine, die Supabase endgültig ablehnt, fliegt raus und blockiert die anderen nicht.
  function sbFlush() {
    if (sbBusy) return;
    var q = store.get('outbox', []); if (!Array.isArray(q) || !q.length) return;
    sbBusy = true;
    sbPost('anfragen', q[0]).then(function (r) {
      if (!r.ok && [400, 409, 413, 422].indexOf(r.status) < 0) throw new Error('Status ' + r.status);
      store.set('outbox', store.get('outbox', []).slice(1)); sbBusy = false; sbFlush();
    }).catch(function () { sbBusy = false; clearTimeout(sbRetry); sbRetry = setTimeout(sbFlush, 15000); });
  }
  function sbSend(it, sec, sz) {
    var q = store.get('outbox', []); if (!Array.isArray(q)) q = [];
    q.push({ store: SB_STORE, item_id: String(it.id).slice(0, 80), item_name: String(it.name + (it.brand ? ' · ' + it.brand : '') + (sz ? ' · ' + sizeText(sz) : '')).slice(0, 120), section: sec, geraet: String(store.get('device', '') || '').slice(0, 40) || null, created_at: new Date().toISOString() });
    store.set('outbox', q.slice(-300)); sbFlush();
  }
  function sendReq() {
    if (state.mode !== 'interactive') return;
    var it = current(state.section), sz = sizeOf(it);
    if (needsSize(it) && !sz) { state.sizeHint = true; if (!state.detail) openDetail(); else renderDetail(); var h = $('#dBody .size-hint'); if (h) h.scrollIntoView({ block: 'center' }); bumpIdle(); return; }
    if (recentReq(it.id, sz)) return;
    state.sizeHint = false;
    var a = loadReqs(); a.push({ id: it.id, name: it.name, size: sz, t: Date.now(), done: false }); store.set('requests', a);
    sbSend(it, state.section, sz);
    refreshReqUI(); bumpIdle();
  }

  function renderHome(animate) {
    ['hot', 'radar'].forEach(function (sec) {
      var it = current(sec), suf = sec === 'hot' ? 'Hot' : 'Radar';
      paintArt($('#art' + suf), it, animate);
      $('#name' + suf).textContent = itemLine(it);
      $('#meta' + suf).textContent = it.price != null ? euro.format(it.price) : '';
    });
  }
  function renderBrowse(animate) {
    var sec = state.section, it = current(sec), l = listOf(sec);
    $('#crumbNow').textContent = SECTIONS[sec].title;
    $('#counter').textContent = l.length > 1 ? (state.idx[sec] + 1) + ' / ' + l.length : '';
    $('#bBrand').textContent = it.brand || '—';
    $('#bPrice').textContent = it.price != null ? euro.format(it.price) : '—';
    $('#bName').textContent = it.name;
    $('#bCat').textContent = it.category || '';
    $('#lead').textContent = it.lead || '';
    var sig = signalHTML(sec, it); $('#bSigLabel').textContent = sig.label; $('#bSignal').innerHTML = sig.html;
    var rq = recentReq(it.id, sizeOf(it)) && (!needsSize(it) || !!sizeOf(it));
    $('#toReq').setAttribute('aria-pressed', String(rq));
    $('#reqTxt').textContent = rq ? 'Angefragt' : reqLabel(it);
    $('#reqNote').textContent = rq ? 'Ihre Anfrage (' + sizeText(sizeOf(it)) + ') ist notiert. Ein Mitarbeiter meldet sich.'.replace(' ()', '') : '';
    paintArt($('#artMain'), it, animate);
    if (state.detail) renderDetail();
  }
  function renderDetail() {
    var sec = state.section, it = current(sec), sig = signalHTML(sec, it);
    $('#dSection').textContent = SECTIONS[sec].title;
    var specs = it.specs.length ? '<div class="d-sec"><span class="label">Produktangaben</span><dl class="specs">' + it.specs.map(function (r) { return '<div class="spec"><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') + '</dl></div>' : '';
    var cur = sizeOf(it), pick = state.mode === 'interactive';
    var vars = it.variants.all.length ? '<div class="d-sec"><span class="label">' + esc(it.variants.label) + (pick ? ' wählen' : '') + '</span><ul class="vars' + (pick ? ' vars--pick' : '') + '">' + it.variants.all.map(function (v) {
      var on = it.variants.available.indexOf(v) > -1;
      if (pick) return '<li><button type="button" data-size="' + esc(v) + '" aria-pressed="' + (cur === v) + '"' + (on ? '' : state.remote ? ' class="is-out"' : ' disabled') + '>' + esc(v) + (on ? '' : '<span class="sr"> nicht vorrätig</span>') + '</button></li>';
      return '<li class="' + (on ? '' : 'out') + '">' + esc(v) + (on ? '' : '<span class="sr"> nicht vorrätig</span>') + '</li>'; }).join('') +
      (pick && it.variants.partial ? '<li><button type="button" class="unsure" data-size="+" aria-pressed="' + (cur === '+') + '">Andere Größe</button></li>' : '') +
      (pick && it.variants.available.length ? '<li><button type="button" class="unsure" data-size="?" aria-pressed="' + (cur === '?') + '">Weiß nicht</button></li>' : '') + '</ul>' +
      (pick && state.sizeHint && !cur ? '<p class="size-hint" role="alert">Bitte zuerst eine Größe wählen.</p>' : '') + '</div>' : '';
    var rq = (!needsSize(it) || !!cur) && recentReq(it.id, cur);
    var story = it.story.split(/\n\s*\n/).map(function (t) { return t.trim(); }).filter(Boolean);
    $('#dBody').innerHTML = '<div class="art d-art" id="dArt"></div><span class="d-brand">' + esc(it.brand) + '</span>' +
      '<h2 class="d-name name-serif" id="dName">' + esc(it.name) + '</h2>' + (it.category ? '<span class="d-color">' + esc(it.category) + '</span>' : '') + '<div class="d-price">' + (it.price != null ? euro.format(it.price) : '') + '</div>' +
      (story.length ? '<div class="d-story d-hook"><p>' + esc(story[0]) + '</p></div>' : '') + vars +
      '<div class="d-acts"><button type="button" class="d-act d-act--primary" data-act="req" aria-pressed="' + rq + '">' + (rq ? 'Angefragt' : esc(reqLabel(it))) + '</button>' +
      (listOf(sec).length > 1 ? '<button type="button" class="d-act" data-act="next">Nächstes Produkt</button>' : '') + '</div>' +
      (rq ? '<p class="note" role="status">Ihre Anfrage' + (cur ? ' (' + esc(sizeText(cur)) + ')' : '') + ' ist notiert. Ein Mitarbeiter meldet sich.</p>' : '') +
      (state.remote ? resBlock(it, cur) : '') +
      (story.length > 1 ? '<div class="d-story">' + story.slice(1).map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('') + '</div>' : '') +
      (sig.html ? '<div class="d-sec"><span class="label">' + esc(sig.label) + '</span><div class="sig">' + sig.html + '</div></div>' : '') + specs +
      (it.matches.length ? '<div class="d-sec d-match"><span class="label">Das passt dazu</span><ul class="match">' + it.matches.map(function (m) {
        return '<li><div class="m-art">' + (m.image ? '<img data-foto="' + esc(m.image) + '" alt="">' : '') + '</div><span class="m-brand">' + esc(m.brand) + '</span><span class="m-name">' + esc(m.name) + '</span>' +
          (m.price != null ? '<span class="m-price">' + euro.format(m.price) + '</span>' : '') + '</li>'; }).join('') + '</ul><p class="note">Fragen Sie gerne, wir bringen es Ihnen mit in die Kabine.</p></div>' : '') +
      (state.data.meta.demo ? '<p class="note">Demodaten. Die Angaben zu diesem Produkt sind erfunden.</p>' : '');
    paintArt($('#dArt'), it, false);
    $('#dBody').querySelectorAll('.m-art img').forEach(function (img) { setFoto(img, img.getAttribute('data-foto')); });
  }
  function renderChrome() {
    $('#welcome').textContent = 'Willkommen bei ' + shopName();
    $('#setStand').textContent = state.data.meta.demo ? 'Es laufen Demodaten.' : (state.data.meta.updated ? 'Daten: Stand ' + state.data.meta.updated : '');
    $('#hint').textContent = (state.view === 'home' || listOf(state.section).length < 2) ? '' : 'Wischen oder Pfeile für das nächste Produkt';
  }

  function setView(v, sec) {
    state.view = v; if (sec) state.section = sec;
    root.setAttribute('data-view', v); root.setAttribute('data-section', state.section);
    $('#home').hidden = v !== 'home'; $('#browse').hidden = v !== 'browse'; $('#lead').hidden = v !== 'browse';
    $('#pager').hidden = v !== 'browse' || listOf(state.section).length < 2; $('#welcome').hidden = v !== 'home';
    if (v === 'browse') renderBrowse(true); else renderHome(true);
    renderChrome(); startRotation(); bumpIdle();
  }
  function step(d) {
    var sec = state.section, l = listOf(sec); if (l.length < 2) return;
    state.idx[sec] = (state.idx[sec] + d + l.length) % l.length; renderBrowse(true); bumpIdle(); startRotation();
  }
  function openDetail() {
    if (state.view !== 'browse' || state.mode !== 'interactive') return;
    state.lastFocus = document.activeElement; state.detail = true;
    var d = $('#detail'); d.hidden = false; renderDetail();
    requestAnimationFrame(function () { d.setAttribute('data-open', 'true'); $('#scrim').setAttribute('data-open', 'true'); });
    d.focus({ preventScroll: true }); bumpIdle();
  }
  function closeDetail() {
    if (!state.detail) return; state.detail = false;
    $('#detail').setAttribute('data-open', 'false'); $('#scrim').setAttribute('data-open', 'false');
    setTimeout(function () { if (!state.detail) $('#detail').hidden = true; }, 440);
    if (state.lastFocus && state.lastFocus.focus) state.lastFocus.focus({ preventScroll: true });
    bumpIdle();
  }
  function bumpIdle() {
    if (state.remote) return;
    clearTimeout(state.idleT);
    if (state.mode !== 'interactive') return;
    state.idleT = setTimeout(function () {
      if (state.settings) return;
      state.guest = Date.now(); pickedSize = {}; state.sizeHint = false; closeDetail(); clearTimeout(state.idleT);
      if (state.view !== 'home') setView('home');
      clearTimeout(state.idleT);
    }, 90000);
  }
  function startRotation() {
    clearInterval(state.timer); root.style.setProperty('--dur', state.interval + 's');
    if (state.mode !== 'presentation') return;
    if (listOf('hot').length < 2 && listOf('radar').length < 2) return;
    state.timer = setInterval(function () {
      if (state.view === 'home') { ['hot', 'radar'].forEach(function (sec) { var l = listOf(sec); state.idx[sec] = (state.idx[sec] + 1) % l.length; }); renderHome(true); }
      else { var l = listOf(state.section); state.idx[state.section] = (state.idx[state.section] + 1) % l.length; renderBrowse(true); }
    }, state.interval * 1000);
  }
  function keepAwake() { try { if (navigator.wakeLock) navigator.wakeLock.request('screen').catch(function () {}); } catch (e) {} }
  function setMode(m, fromHash) {
    state.mode = m; root.setAttribute('data-mode', m);
    if (m === 'presentation') { closeDetail(); closeSettings(); setView('home'); keepAwake(); }
    startRotation();
    if (!fromHash) { try {
      if (m === 'presentation') { if (location.hash !== '#praesentation') location.hash = 'praesentation'; }
      else if (location.hash === '#praesentation') history.replaceState(null, '', location.pathname + location.search);
    } catch (e) {} }
  }

  function setStatus(msg, err) { var s = $('#dataStatus'); s.textContent = msg; s.setAttribute('data-err', err ? 'true' : 'false'); }
  function describe() {
    if (state.err) { setStatus(state.err, true); return; }
    var src = state.source === 'demo' ? 'Noch keine Daten' : state.data.meta.updated || 'Wochendaten';
    setStatus(src + (state.loadedAt ? ', geladen um ' + state.loadedAt : '') + ': ' + state.data.hottest.length + ' in The Hottest, ' + state.data.radar.length + ' in Under the Radar. Wird alle 10 Minuten neu geladen.');
  }
  function openSettings() {
    state.settings = true; $('#setWrap').hidden = false;
    $('#iv').value = state.interval; $('#ivVal').textContent = state.interval;
    $('#storeIn').value = state.storeName; $('#devIn').value = store.get('device', '') || '';
    renderReqList(); describe();
    $('#btnPresent').focus({ preventScroll: true });
  }
  function closeSettings() { if (!state.settings) return; state.settings = false; $('#setWrap').hidden = true; startRotation(); }
  function applyData(raw, source) {
    var d = normalize(raw); state.data = d; state.source = source; state.idx = { hot: 0, radar: 0 };
    store.set('lastData', raw);
    renderChrome(); setView(state.view === 'browse' ? 'browse' : 'home');
    if (win.on) winRender();
    if (state.remote && /^#teil=/.test(location.hash)) openLinked();
  }
  // Holt die Woche aus Supabase. Klappt das nicht, bleibt der letzte Stand stehen;
  // sortiment.json springt nur ein, wenn das Gerät noch gar keine Daten hat.
  function load() {
    clearTimeout(state.loadT);
    sbRow('screen').catch(function (e) { if (state.source !== 'demo') throw e; return getJSON(DATA_URL).then(function (d) { state.spare = true; return d; }); })
      .then(function (raw) {
        var same = JSON.stringify(raw) === JSON.stringify(store.get('lastData', null)) && state.source === 'file';
        state.err = ''; state.loadedAt = new Date().toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' });
        if (!same) applyData(raw, 'file');
        bootDone();
        if (state.settings) describe();
      })
      .catch(function (e) {
        state.err = 'Die Wochendaten ließen sich nicht laden (' + (e && e.message ? e.message : 'Fehler') + '). Es bleibt der letzte Stand.'; if (state.settings) describe();
        state.loadT = setTimeout(load, 20000);
      });
  }
  /* Neue Version: Tablets und Schaufenster laden sich selbst neu, wenn gerade niemand davor steht.
     Nicht im Vollbild (das würde enden) und nicht im Team-Bereich (dort erscheint ein Hinweis). */
  var VERSION = (/[?&]v=([^&]+)/.exec(($('#app-js') || {}).src || '') || [])[1] || '';
  function checkVersion() {
    getJSON('version.json').then(function (j) {
      if (!j || !j.v || !VERSION || j.v === VERSION) return;
      if (team.open) { $('#newVer').hidden = false; return; }
      if (state.remote || state.settings || state.detail || state.view !== 'home' || document.fullscreenElement) return;
      try { if (sessionStorage.getItem('ammodo:v') === j.v) return; sessionStorage.setItem('ammodo:v', j.v); } catch (e) { return; }
      location.reload();
    }).catch(function () {});
  }

  function bind() {
    $('#home').addEventListener('click', function (e) { var g = e.target.closest('[data-go]'); if (!g || state.mode !== 'interactive') return; setView('browse', g.getAttribute('data-go')); });
    $('#back').addEventListener('click', function () { closeDetail(); setView('home'); });
    $('#toDetail').addEventListener('click', openDetail);
    $('#toReq').addEventListener('click', sendReq);
    $('#reqList').addEventListener('click', function (e) {
      var b = e.target.closest('[data-done]'); if (!b) return; var t = num(b.getAttribute('data-done'));
      store.set('requests', loadReqs().map(function (r) { if (r.t === t) r.done = true; return r; })); refreshReqUI();
    });
    $('#stage').addEventListener('click', openDetail);
    $('#pager').addEventListener('click', function (e) { var b = e.target.closest('[data-step]'); if (b) step(num(b.getAttribute('data-step'), 1)); });
    $('#dClose').addEventListener('click', closeDetail);
    $('#scrim').addEventListener('click', closeDetail);
    $('#dBody').addEventListener('click', function (e) {
      var z = e.target.closest('[data-size]');
      if (z && !z.disabled) { state.resForm = ''; state.resDone = ''; }
      if (z && !z.disabled) { var cit = current(state.section), v = z.getAttribute('data-size'); pickedSize[cit.id] = pickedSize[cit.id] === v ? '' : v; state.sizeHint = false; renderBrowse(false); bumpIdle(); return; }
      var b = e.target.closest('[data-act]'); if (!b) return; var a = b.getAttribute('data-act');
      if (a === 'res-open') { state.resForm = b.getAttribute('data-kind'); state.resDone = ''; renderDetail(); var f = $('#resForm'); if (f) f.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
      if (a === 'res-cancel') { state.resForm = ''; renderDetail(); return; }
      if (a === 'req') sendReq(); else step(1);
    });
    $('#dBody').addEventListener('submit', function (e) { if (e.target.id === 'resForm') { e.preventDefault(); resSubmit(e.target); } });
    $('#dBody').addEventListener('change', function (e) { if (e.target.name === 'tag') { var z = e.target.form.elements.zeit, old = z.value; z.innerHTML = timeOpts(e.target.value); z.value = old; if (z.selectedIndex < 0) z.selectedIndex = 0; } });
    var sx = 0, sy = 0, down = false;
    $('#browse').addEventListener('pointerdown', function (e) { down = true; sx = e.clientX; sy = e.clientY; });
    $('#browse').addEventListener('pointerup', function (e) {
      if (!down) return; down = false; if (state.mode !== 'interactive') return;
      var dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.3) step(dx < 0 ? 1 : -1);
    });
    $('#browse').addEventListener('pointercancel', function () { down = false; });
    document.addEventListener('pointerdown', bumpIdle, { passive: true });
    $('#gear').addEventListener('click', openSettings);
    $('#btnSetClose').addEventListener('click', closeSettings);
    $('#setWrap').addEventListener('click', function (e) { if (e.target === $('#setWrap')) closeSettings(); });
    $('#btnPresent').addEventListener('click', function () { closeSettings(); setMode('presentation'); });
    $('#btnFull').addEventListener('click', function () {
      var el = document.documentElement;
      try { var p = el.requestFullscreen ? el.requestFullscreen() : (el.webkitRequestFullscreen ? el.webkitRequestFullscreen() : null);
        if (p && p.catch) p.catch(function () { setStatus('Vollbild wurde gesperrt. Im Browser-Menü des Geräts Vollbild wählen.', true); });
      } catch (e) { setStatus('Vollbild geht hier nicht. Im Browser-Menü des Geräts Vollbild wählen.', true); }
    });
    $('#btnReload').addEventListener('click', function () { setStatus('Wird geladen …'); load(); });
    $('#iv').addEventListener('input', function (e) { state.interval = Math.max(8, Math.min(60, Math.round(num(e.target.value, 18)))); $('#ivVal').textContent = state.interval; store.set('interval', state.interval); });
    $('#iv').addEventListener('change', startRotation);
    $('#devIn').addEventListener('input', function (e) { store.set('device', e.target.value.trim().slice(0, 40)); });
    $('#storeIn').addEventListener('input', function (e) { state.storeName = e.target.value.slice(0, 40); store.set('storeName', state.storeName); renderChrome(); });
    var taps = [];
    $('#exit').addEventListener('pointerdown', function () {
      var n = Date.now(); taps = taps.filter(function (t) { return n - t < 1600; }); taps.push(n);
      if (taps.length >= 3) { taps = []; setMode('interactive'); }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (state.settings) closeSettings(); else if (state.detail) closeDetail();
        else if (state.mode === 'presentation') setMode('interactive'); else if (state.view === 'browse') setView('home');
        return;
      }
      if (state.view !== 'browse' || state.mode !== 'interactive' || state.settings) return;
      if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1);
    });
    window.addEventListener('hashchange', function () { var m = location.hash === '#praesentation' ? 'presentation' : 'interactive'; if (m !== state.mode) setMode(m, true); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { if (state.mode === 'presentation' || win.on) keepAwake(); load(); sbFlush(); } });
  }

  /* ---- Team-Bereich ----
     team.enc.json ist verschlüsselt. team-keys.json enthält pro Login (Name) den Schlüssel,
     der nur mit dem richtigen Passwort aufgeht. Ohne Passwort ist nichts lesbar. */
  var team = { open: false, key: null, data: null, t: null };
  var S = window.crypto && window.crypto.subtle, EC = { name: 'ECDH', namedCurve: 'P-256' };
  function ub(x) { var s = atob(x), u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
  function getJSON(u) { return fetch(u + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('Status ' + r.status); return r.json(); }); }
  function unlock(name, pw, file) {
    return getJSON(file || 'team-keys.json').then(function (keys) {
      var u = keys.users && keys.users[String(name).trim().toLowerCase()];
      if (!u) throw new Error('bad');
      return S.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey'])
        .then(function (base) { return S.deriveKey({ name: 'PBKDF2', salt: ub(u.salt), iterations: u.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']); })
        .then(function (k) { return S.decrypt({ name: 'AES-GCM', iv: ub(u.iv) }, k, ub(u.key)); })
        .catch(function () { throw new Error('bad'); })
        .then(function (p8) { return S.importKey('pkcs8', p8, EC, true, ['deriveKey']); });
    });
  }
  function readTeam(priv, file) {
    return getEnc(file || 'team.enc.json').then(function (enc) {
      return S.importKey('jwk', enc.epk, EC, false, [])
        .then(function (epk) { return S.deriveKey({ name: 'ECDH', public: epk }, priv, { name: 'AES-GCM', length: 256 }, false, ['decrypt']); })
        .then(function (k) { return S.decrypt({ name: 'AES-GCM', iv: ub(enc.iv) }, k, ub(enc.ct)); })
        .then(function (buf) { return JSON.parse(new TextDecoder().decode(buf)); });
    });
  }
  function lgMsg(msg, err) { var m = $('#lgMsg'); m.hidden = !msg; m.textContent = msg || ''; m.setAttribute('data-err', err ? 'true' : 'false'); }
  function showLogin() {
    $('#login').hidden = false; $('#teamView').hidden = true; $('#teamOut').hidden = true; $('#tFlag').hidden = true;
    if (!S) lgMsg('Dieses Gerät kann die Daten nicht entschlüsseln. Bitte die Seite über https öffnen.', true);
    setTimeout(function () { $('#lgName').focus({ preventScroll: true }); }, 50);
  }
  function sizesHTML(r) {
    var s = r.sizes; if (!s || !Array.isArray(s.all) || !s.all.length) return '';
    var av = (s.available || []).map(String);
    return '<ul class="vars vars--s">' + s.all.map(function (v) { v = String(v); var on = av.indexOf(v) > -1;
      return '<li class="' + (on ? '' : 'out') + '">' + esc(v) + (on ? '' : '<span class="sr"> nicht mehr da</span>') + '</li>'; }).join('') + '</ul>';
  }
  // Welche Größe hängt in welcher Filiale (nur wenn der Export mehrere Filialen enthält)
  function whereHTML(r) {
    var f = r.filialen && typeof r.filialen === 'object' ? Object.keys(r.filialen) : []; if (f.length < 2) return '';
    return '<span class="t-meta">' + esc(f.map(function (k) { return k + ': ' + r.filialen[k].join(', '); }).join('  ·  ')) + '</span>';
  }
  function lowStock(r) {
    var n = r.stock != null && r.stock !== '' && isFinite(Number(r.stock)) ? Number(r.stock) : null, s = r.sizes;
    return (n != null && n <= 3) || !!(s && Array.isArray(s.all) && Array.isArray(s.available) && s.all.length > 2 && s.available.length <= 2);
  }
  function teamList(rows, kind, cur) {
    if (!Array.isArray(rows) || !rows.length) return '<p>Nichts eingetragen.</p>';
    return '<ol class="trank">' + rows.map(function (r) {
      var id = String(r.artNo || r.name), tag = id === cur.hot ? '<span class="tag">Auf dem Screen</span>' : id === cur.radar ? '<span class="tag tag--gem">Hidden Gem der Woche</span>' : '';
      var val = kind === 'hot' ? Math.round(num(r.sold)) + '× verkauft' : kind === 'low' ? (r.stock != null ? 'noch ' + Math.round(num(r.stock)) + ' Stk' : '') : (r.since ? 'liegt seit ' + r.since : '');
      var meta = [r.brand, r.color, r.category].filter(Boolean).join('  ·  ') + (r.note ? '  —  ' + r.note : '');
      return '<li><span class="t-name">' + esc(r.name) + tag + '</span><span class="t-val">' + esc(val) + '</span><span class="t-meta">' + esc(meta) + '</span>' + sizesHTML(r) + whereHTML(r) + '</li>';
    }).join('') + '</ol>';
  }
  function weekLabel(id) { var m = /W(\d+)$/.exec(String(id || '')); return m ? 'KW ' + Number(m[1]) : ''; }
  /* ---- Live-Anfragen an der Kassa: fragt alle 10 Sekunden Supabase nach offenen Anfragen ---- */
  var live = { code: '', t: null, seen: {}, first: true, rows: [], err: false, ac: null, fresh: {} };
  function liveStart(code) {
    if (!SB_URL || !code || live.code === code) return;
    live.code = code; $('#reqPanel').hidden = false; $('#notifyBtn').hidden = !!store.get('notify', false) && !!live.ac;
    clearInterval(live.t); tidy(); livePoll(); live.t = setInterval(livePoll, 10000);
  }
  // Datenschutz: einmal am Tag alte Reservierungen löschen (30 bzw. 90 Tage), auch wenn der Montags-Import einmal ausfällt.
  function tidy() {
    if (store.get('tidy', '') === dayKey(new Date())) return;
    sbPost('rpc/reservierungen_aufraeumen', { code: live.code }).then(function (r) { if (r.ok) store.set('tidy', dayKey(new Date())); }).catch(function () {});
  }
  function liveStop() { clearInterval(live.t); live.code = ''; live.rows = []; live.first = true; live.seen = {};
    resv.rows = []; resv.seen = {}; resv.first = true; resv.html = null; $('#resLive').innerHTML = ''; $('#reqLive').innerHTML = ''; // keine Kundendaten im Hintergrund
    $('#reqPanel').hidden = true; titleCount(); }
  var resv = { rows: [], seen: {}, first: true, err: false };
  function resSize(x) { return !x.groesse ? '' : x.groesse === 'unsicher' ? ' · Größe unsicher' : ' · Gr. ' + x.groesse; }
  function resPoll() {
    var code = live.code;
    fetch(SB_URL + '/rest/v1/rpc/reservierungen_offen', { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: live.code }) })
      .then(function (r) { if (!r.ok) throw new Error('Status ' + r.status); return r.json(); })
      .then(function (rows) {
        if (live.code !== code) return;
        rows = Array.isArray(rows) ? rows : [];
        var fresh = rows.filter(function (x) { return !resv.seen[x.id]; }); rows.forEach(function (x) { resv.seen[x.id] = 1; });
        if (!resv.first && fresh.length) { chime(); try { if (window.Notification && Notification.permission === 'granted') fresh.forEach(function (x) { new Notification(RES_KIND[x.art] || 'Reservierung', { body: x.item_name + resSize(x) + ' · ' + x.name, tag: 'ammodo-r-' + x.id }); }); } catch (e) {} }
        resv.first = false; resv.err = false; resv.rows = rows; renderRes();
      }).catch(function () { if (live.code !== code) return; resv.err = true; renderRes(); });
  }
  var RES_KIND = { reservierung: 'Reservierung', termin: 'Anprobe-Termin', melden: 'Warteliste' };
  function fmtWhen(iso) { var d = new Date(iso); return isFinite(d.getTime()) ? d.toLocaleString('de-AT', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''; }
  function renderRes() {
    var el = $('#resLive'); if (!el) return;
    var rows = resv.rows.slice().sort(function (a, b) { return (a.art === 'melden') - (b.art === 'melden'); });
    var html = (resv.err ? '<p>Reservierungen sind gerade nicht erreichbar. Falls das so bleibt: Supabase-Einrichtung für Reservierungen prüfen.</p>' : '') +
      (rows.length ? rows.map(function (x) {
        var when = x.art === 'termin' ? 'Kommt ' + fmtWhen(x.termin_at) : x.art === 'reservierung' ? 'Zurücklegen bis ' + fmtWhen(x.gueltig_bis) : 'Melden, wenn Größe wieder da';
        var contact = '<a href="mailto:' + esc(x.email) + '">' + esc(x.email) + '</a>' + (x.telefon ? '  ·  <a href="tel:' + esc(x.telefon.replace(/[^+\d]/g, '')) + '">' + esc(x.telefon) + '</a>' : '');
        return '<div class="lreq"><span class="lreq-name"><span class="lres-tag">' + esc(RES_KIND[x.art] || x.art) + '</span>' + esc(x.item_name + resSize(x)) + '</span>' +
          '<button type="button" class="btn btn--solid" data-done-res="' + esc(x.id) + '">Erledigt</button>' +
          '<span class="lreq-meta">' + esc(x.name) + '  ·  ' + esc(when) + '</span><span class="lreq-meta lres-contact">' + contact + '</span></div>';
      }).join('') : (resv.err ? '' : '<p>Keine offenen Reservierungen.</p>'));
    // Nur neu zeichnen, wenn sich etwas geändert hat: sonst springt es beim Anklicken von Telefon oder E-Mail.
    if (html !== resv.html || el.querySelector('button:disabled')) { el.innerHTML = html; resv.html = html; }
    titleCount();
  }
  function resDone(id) {
    fetch(SB_URL + '/rest/v1/rpc/reservierung_erledigt', { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: live.code, p_id: id }) })
      .then(function (r) { if (!r.ok) throw new Error(); resv.rows = resv.rows.filter(function (x) { return String(x.id) !== String(id); }); renderRes(); })
      .catch(function () { resv.err = true; renderRes(); });
  }
  function livePoll() {
    if (!live.code) return;
    var code = live.code; resPoll();
    fetch(SB_URL + '/rest/v1/rpc/anfragen_offen', { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: live.code }) })
      .then(function (r) { if (!r.ok) throw new Error('Status ' + r.status); return r.json(); })
      .then(function (rows) {
        if (live.code !== code) return;
        rows = Array.isArray(rows) ? rows : [];
        var fresh = rows.filter(function (x) { return !live.seen[x.id]; });
        rows.forEach(function (x) { live.seen[x.id] = 1; });
        live.fresh = {}; if (!live.first) fresh.forEach(function (x) { live.fresh[x.id] = 1; });
        if (!live.first && fresh.length) alertNew(fresh);
        live.first = false; live.err = false; live.rows = rows; renderLive();
      })
      .catch(function () { if (live.code !== code) return; live.err = true; renderLive(); });
  }
  function titleCount() {
    var n = live.code ? live.rows.length + resv.rows.filter(function (x) { return x.art !== 'melden'; }).length : 0;
    document.title = (n ? '(' + n + ') Anprobe · ' : '') + 'AMMODO' + (team.open ? ' Team' : ' In-Store');
  }
  function renderLive() {
    var el = $('#reqLive'), rows = live.rows;
    el.innerHTML = (live.err ? '<p>Gerade keine Verbindung, es wird weiter versucht.</p>' : '') +
      (rows.length ? rows.map(function (x) {
        var t = Date.parse(x.created_at);
        return '<div class="lreq' + (live.fresh[x.id] ? ' lreq-new' : '') + '"><span class="lreq-name">' + esc(x.item_name) + '</span>' +
          '<button type="button" class="btn btn--solid" data-done-live="' + esc(x.id) + '">Erledigt</button>' +
          '<span class="lreq-meta">' + esc([x.geraet || 'Tablet ohne Namen', isFinite(t) ? ago(t) : ''].filter(Boolean).join('  ·  ')) + '</span></div>';
      }).join('') : (live.err ? '' : '<p>Keine offenen Anfragen.</p>'));
    titleCount();
  }
  function chime() {
    try {
      var ac = live.ac || (live.ac = new (window.AudioContext || window.webkitAudioContext)());
      if (ac.state === 'suspended') ac.resume();
      [0, 0.22].forEach(function (d, i) {
        var o = ac.createOscillator(), g = ac.createGain(); o.type = 'sine'; o.frequency.value = i ? 1046 : 784;
        g.gain.setValueAtTime(0.0001, ac.currentTime + d); g.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + d + 0.35);
        o.connect(g); g.connect(ac.destination); o.start(ac.currentTime + d); o.stop(ac.currentTime + d + 0.4);
      });
    } catch (e) {}
  }
  function alertNew(fresh) {
    chime();
    try {
      if (window.Notification && Notification.permission === 'granted') fresh.forEach(function (x) {
        new Notification('Anprobe-Anfrage', { body: x.item_name + (x.geraet ? ' · ' + x.geraet : ''), tag: 'ammodo-' + x.id });
      });
    } catch (e) {}
  }
  function liveDone(id) {
    fetch(SB_URL + '/rest/v1/rpc/anfrage_erledigt', { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: live.code, p_id: Number(id) }) })
      .then(function (r) { if (!r.ok) throw new Error(); live.rows = live.rows.filter(function (x) { return String(x.id) !== String(id); }); renderLive(); })
      .catch(function () { live.err = true; renderLive(); });
  }
  function bindLive() {
    // Browser erlauben Ton erst nach einem Klick. War der Ton schon einmal an, reicht nach einem Neustart irgendein Klick.
    $('#team').addEventListener('pointerdown', function () {
      if (!store.get('notify', false)) return;
      try { live.ac = live.ac || new (window.AudioContext || window.webkitAudioContext)(); if (live.ac.state === 'suspended') live.ac.resume(); $('#notifyBtn').textContent = 'Ton ist an'; } catch (e) {}
    });
    $('#notifyBtn').addEventListener('click', function () {
      chime(); store.set('notify', true);
      try { if (window.Notification && Notification.permission === 'default') Notification.requestPermission(); } catch (e) {}
      $('#notifyBtn').textContent = 'Ton ist an';
    });
    $('#reqLive').addEventListener('click', function (e) { var b = e.target.closest('[data-done-live]'); if (b) { b.disabled = true; liveDone(b.getAttribute('data-done-live')); } });
    $('#resLive').addEventListener('click', function (e) { var b = e.target.closest('[data-done-res]'); if (b) { b.disabled = true; resDone(b.getAttribute('data-done-res')); } });
  }

  function renderTeam() {
    var w = team.data; if (!w) return;
    if (w.anfragenCode) liveStart(w.anfragenCode);
    $('#login').hidden = true; $('#teamView').hidden = false; $('#teamOut').hidden = false;
    $('#tFlag').hidden = !w.demo;
    $('#tDate').textContent = new Date().toLocaleDateString('de-AT', { weekday: 'long', day: 'numeric', month: 'long' });
    $('#teamSub').textContent = 'Auswertung der ' + weekLabel(w.id) + (w.from && w.to ? ' (' + w.from + ' bis ' + w.to + ')' : '');
    var cur = { hot: w.screen && w.screen.hot ? String(w.screen.hot) : '', radar: w.screen && w.screen.radar ? String(w.screen.radar) : '' };
    var focus = Array.isArray(w.focus) ? w.focus : [], low = (w.bestseller || []).concat(w.penner || []).filter(lowStock);
    $('#teamBody').innerHTML =
      (focus.length ? '<div class="grid2 grid1"><div class="panel panel--focus"><h2>Fokus der Woche</h2><ol class="focus">' + focus.slice(0, 3).map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ol></div></div>' : '') +
      '<div class="grid2"><div class="panel"><h2>Was läuft</h2>' + teamList(w.bestseller, 'hot', cur) + '</div>' +
      '<div class="panel"><h2>Was liegt · bitte zeigen</h2>' + teamList(w.penner, 'radar', cur) + '</div></div>' +
      '<div class="grid2 grid1"><div class="panel"><h2>Fast weg · letzte Größen</h2>' + (low.length ? teamList(low, 'low', cur) : '<p>Gerade ist nichts knapp.</p>') + '</div></div>' +
      '<p class="src">' + (w.nurVerkaufte ? 'Die Liste kennt nur Größen, die letzte Woche verkauft wurden. Weitere Größen bitte im Regal oder in Advarics prüfen. ' : '') + 'Durchgestrichene Größen sind nicht mehr da. Stand: ' + esc(w.updated || weekLabel(w.id)) + '.</p>';
  }
  function loadTeam() {
    if (!team.key) return Promise.resolve();
    return readTeam(team.key).then(function (d) { team.data = d; if (team.open) renderTeam(); })
      .catch(function () { if (!team.data) { lgMsg('Die Team-Daten ließen sich nicht laden. Bitte später nochmal versuchen.', true); showLogin(); } });
  }
  function openTeam() {
    team.open = true; $('#team').hidden = false; bootDone(); closeSettings(); closeDetail();
    if (location.hash !== '#team') { try { location.hash = 'team'; } catch (e) {} }
    clearInterval(team.t); team.t = setInterval(loadTeam, 600000);
    if (team.data) { renderTeam(); loadTeam(); return; }
    var kept = store.get('teamkey', null);
    if (kept && S) {
      S.importKey('jwk', kept, EC, true, ['deriveKey']).then(function (k) { team.key = k; return loadTeam(); }, function () { store.set('teamkey', null); showLogin(); });
    } else showLogin();
  }
  function closeTeam() {
    team.open = false; $('#team').hidden = true; clearInterval(team.t); liveStop();
    if (location.hash === '#team') { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} }
  }
  function bindTeam() {
    $('#btnTeam').addEventListener('click', openTeam);
    $('#teamBack').addEventListener('click', function () { closeTeam(); setView('home'); });
    $('#teamOut').addEventListener('click', function () { signOut(); showLogin(); });
    $('#login').addEventListener('submit', function (e) {
      e.preventDefault(); if (!S) return;
      var name = $('#lgName').value, pw = $('#lgPw').value;
      if (!name.trim() || !pw) { lgMsg('Bitte Name und Passwort eingeben.', true); return; }
      $('#lgGo').disabled = true; lgMsg('Wird geprüft …');
      unlock(name, pw).then(function (k) {
        team.key = k; $('#lgPw').value = '';
        if ($('#lgKeep').checked) return S.exportKey('jwk', k).then(function (j) { store.set('teamkey', j); });
      }).then(function () { lgMsg(''); return loadTeam(); })
        .catch(function (err) { lgMsg(err && err.message === 'bad' ? 'Name oder Passwort stimmt nicht.' : 'Anmelden ging gerade nicht. Bitte nochmal versuchen.', true); })
        .then(function () { $('#lgGo').disabled = false; });
    });
    window.addEventListener('hashchange', function () { if (location.hash === '#team') { if (!team.open) openTeam(); } else if (team.open) closeTeam(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && team.open) closeTeam(); });
  }

  
  /* ---- Wochendaten aus Supabase (Tabelle ammodo_daten) ----
     screen = öffentlich (nur was Kunden sehen), team = verschlüsselt. Geschrieben wird nur von tools/wochenimport.mjs. */
  function sbRow(art) {
    if (!SB_URL) return Promise.reject(new Error('aus'));
    return fetch(SB_URL + '/rest/v1/ammodo_daten?select=inhalt&store=eq.' + encodeURIComponent(SB_STORE) + '&art=eq.' + art, { headers: { apikey: SB_KEY }, cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('Status ' + r.status); return r.json(); })
      .then(function (rows) { if (!rows || !rows[0] || !rows[0].inhalt) throw new Error('leer'); return rows[0].inhalt; });
  }
  function getEnc(file) {
    var art = file === 'team.enc.json' ? 'team' : '';
    return art ? sbRow(art).catch(function () { return getJSON(file); }) : getJSON(file);
  }
  function signOut() { liveStop(); store.set('teamkey', null); store.set('adminkey', null); team.key = null; team.data = null; $('#teamBody').innerHTML = ''; $('#lgPw').value = ''; lgMsg(''); }

  function init() {
    state.interval = Math.max(8, Math.min(60, Math.round(num(store.get('interval', 18), 18))));
    state.limit = Math.max(1, Math.min(5, Math.round(num(store.get('limit', 1), 1))));
    state.storeName = String(store.get('storeName', '') || '');
    var kept = store.get('lastData', null), d = null;
    if (kept) { try { d = normalize(kept); state.source = 'cache'; } catch (e) { d = null; } }
    if (!d) { d = normalize(DEMO); state.source = 'demo'; }
    state.data = d;
    bind(); bindTeam(); bindLive(); bindWin(); bindKippen(); renderChrome(); renderHome(false);
    refreshReqUI();
    if (location.hash === '#praesentation') setMode('presentation', true); else setView('home');
    if (location.hash === '#schaufenster') openWin(true);
    openLinked();
    if (location.hash === '#team') openTeam();
    if (location.hash === '#dashboard') { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} }
    load(); setInterval(function () { load(); sbFlush(); checkVersion(); }, 600000); sbFlush();
    window.addEventListener('online', function () { load(); sbFlush(); });
    $('#newVerGo').addEventListener('click', function () { location.reload(); });
    setTimeout(function () { var b = $('#boot'); if (b) b.setAttribute('data-settle', 'true'); }, 60);
    if (state.source !== 'demo' || team.open) setTimeout(bootDone, 850);
    setTimeout(function () { var m = $('#bootMsg'); if (m) m.hidden = false; }, 6000);
  }
  // Das Startbild bleibt, bis echte Daten da sind. So sieht niemand erfundene Teile.
  function bootDone() {
    var b = $('#boot'); if (!b || b.getAttribute('data-done')) return;
    b.setAttribute('data-done', 'true'); setTimeout(function () { b.remove(); }, 550);
  }

  /* ---- Schaufenster ---- */
  var LOGO = $('.mark').innerHTML;
  var win = { on: false, i: 0, t: null, taps: [] };
  function qrSvg(text) {
    if (!window.qrcode) return '';
    try { var q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); } catch (e) { return ''; }
  }
  function itemLink(it) { return location.origin + location.pathname + '?s=fenster#teil=' + encodeURIComponent(it.id); }
  // Kurze Beschreibung: "lead", sonst die erste kurze Stelle aus dem Text (höchstens 80 Zeichen, nie mitten im Satz abgeschnitten)
  function hookOf(it) {
    if (it.lead && it.lead.length <= 80) return it.lead;
    var ps = (it.story || '').split(/\n\s*\n/).map(function (t) { return t.trim(); }).filter(Boolean);
    for (var i = 0; i < ps.length; i++) {
      if (ps[i].length <= 80) return ps[i];
      var m = ps[i].match(/^.*?[.!?](?=\s|$)/); if (m && m[0].length <= 80) return m[0];
    }
    return '';
  }
  // Spruch beim QR-Code. Außerhalb der Öffnungszeiten (SHOP) steht bei beiden Teilen der Ladenschluss-Spruch.
  var QR_TXT = {
    hot: 'Eigentlich wolltest du<br>nur vorbeigehen.',
    radar: 'Das trägt in Vorarlberg<br>noch fast keiner.',
    zu: 'Du stehst vor einem geschlossenen Geschäft.<br>Muss gut sein, das Teil.'
  };
  function isOpen(d) {
    var h = !isHoliday(d) && SHOP.hours[d.getDay()] && (SHOP.special[two(d.getMonth() + 1) + '-' + two(d.getDate())] || SHOP.hours[d.getDay()]);
    var m = d.getHours() * 60 + d.getMinutes();
    return !!h && m >= h[0] && m < h[1] + 30; // Ladenschluss = letzter Termin + 30 Minuten
  }
  function qrSpruch(sec) { return QR_TXT[isOpen(new Date()) ? sec : 'zu']; }
  function winSlide(sec, it) {
    var hot = sec === 'hot', hook = hookOf(it);
    return '<div class="w-slide w-slide--' + sec + '" data-sec="' + sec + '">' +
      '<div class="w-art"><div class="w-frame">' + (it.image ? '<img data-foto="' + esc(it.image) + '" alt="">' : noImg(it)) +
        (hot ? '' : '<span class="gem">Hidden Gem</span>') + '</div></div>' +
      '<div class="w-text"><div class="w-top"><span class="mark">' + LOGO + '</span></div>' +
      '<div class="w-main"><h2 class="w-kick">' + (hot ? 'The <em>Hottest</em>' : 'Under the <em>Radar</em>') + '</h2>' +
        '<p class="w-sub">' + (hot ? 'Unser angesagtester Artikel.' : 'Zu gut zum Übersehen.') + '</p>' +
        (hook ? '<p class="w-hook">' + esc(hook) + '</p>' : '') +
        '<p class="w-line">' + esc(itemLine(it)) + (it.price != null ? ' <span class="w-price">' + euro.format(it.price) + '</span>' : '') + '</p>' +
      '</div><div class="w-foot">' +
        '<div class="w-qr"><div class="w-qr-code">' + qrSvg(itemLink(it)) + '</div><span class="w-qr-txt"><span>' + qrSpruch(sec) + '</span></span></div>' +
      '</div></div><div class="w-bar"></div></div>';
  }
  function winRender() {
    if (!win.on) return;
    var el = $('#win'), parts = [];
    ['hot', 'radar'].forEach(function (sec) { var it = listOf(sec)[0]; if (it) parts.push(winSlide(sec, it)); });
    el.innerHTML = parts.length ? parts.join('') : '<div class="w-empty"><span class="mark">' + LOGO + '</span></div>';
    // Lädt das Foto nicht, steht die Marke im Rahmen statt einer leeren Fläche
    el.querySelectorAll('.w-frame img').forEach(function (img) {
      img.addEventListener('error', function () { img.outerHTML = noImg(listOf(img.closest('.w-slide').getAttribute('data-sec'))[0]); });
      setFoto(img, img.getAttribute('data-foto'));
      var rahmen = img.closest('.w-frame'); mitTiefe(rahmen, rahmen, img.getAttribute('data-foto'), function () { return rahmen.isConnected; });
    });
    el.style.setProperty('--wdur', win.dur + 'ms');
    win.i = win.i % Math.max(1, parts.length); winShow();
  }
  function winShow() {
    var sl = $('#win').querySelectorAll('.w-slide');
    sl.forEach(function (x) { x.setAttribute('data-on', 'false'); });
    if (!sl.length) return;
    sl[win.i].querySelector('.w-qr-txt span').innerHTML = qrSpruch(sl[win.i].getAttribute('data-sec'));
    void sl[0].offsetWidth;
    sl[win.i].setAttribute('data-on', 'true');
  }
  function winNext() { var n = $('#win').querySelectorAll('.w-slide').length; if (n > 1) { win.i = (win.i + 1) % n; winShow(); } }
  function openWin(fromHash) {
    win.on = true; win.dur = Math.max(10, state.interval) * 1000;
    closeDetail(); closeSettings(); $('#win').hidden = false; keepAwake(); winRender();
    clearInterval(win.t); win.t = setInterval(winNext, win.dur);
    if (!fromHash && location.hash !== '#schaufenster') { try { location.hash = 'schaufenster'; } catch (e) {} }
    try { if (document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(function () {}); } catch (e) {}
  }
  function closeWin() {
    win.on = false; clearInterval(win.t); $('#win').hidden = true; $('#win').innerHTML = '';
    if (location.hash === '#schaufenster') { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} }
  }
  function bindWin() {
    $('#btnWin').addEventListener('click', function () { openWin(false); });
    // Beenden fürs Personal: dreimal schnell oben rechts tippen, oder Esc
    $('#win').addEventListener('pointerdown', function (e) {
      if (e.clientX < innerWidth * .8 || e.clientY > innerHeight * .2) return;
      var now = Date.now(); win.taps = win.taps.filter(function (x) { return now - x < 1200; }); win.taps.push(now);
      if (win.taps.length >= 3) { win.taps = []; closeWin(); }
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && win.on) closeWin(); });
    window.addEventListener('hashchange', function () { if (location.hash === '#schaufenster') { if (!win.on) openWin(true); } else if (win.on) closeWin(); });
  }
  // Link aus dem QR-Code: Handy zeigt das Teil direkt, ohne Anprobe-Knopf (der Kunde steht ja vor dem Laden)
  function openLinked() {
    var m = /^#teil=(.+)$/.exec(location.hash); if (!m) return false;
    var id = m[1], found = null; try { id = decodeURIComponent(id); } catch (e) {}
    if (state.source === 'demo') { state.remote = true; root.setAttribute('data-remote', 'true'); return false; }
    ['hot', 'radar'].forEach(function (sec) { listOf(sec).forEach(function (it, k) { if (!found && String(it.id) === id) found = { sec: sec, k: k }; }); });
    state.remote = true; root.setAttribute('data-remote', 'true');
    if (/[?&]s=fenster/.test(location.search)) countScan(id);
    if (!found) return false;
    setView('browse', found.sec); state.idx[found.sec] = found.k; renderBrowse(false); openDetail();
    return true;
  }
  init();
})();
