// Ammodo Wochenimport: Advarics-Export (xlsx/csv) -> Läufer, Penner, Fokus, Screen-Auswahl -> Supabase.
// Rechnet dasselbe wie die Import-Box im Dashboard.
//
//   node tools/wochenimport.mjs <datei> --auswahl            nur rechnen und die Auswahl als JSON zeigen, nichts speichern
//   node tools/wochenimport.mjs <datei> [--bild ART=URL ...]  rechnen, verschlüsseln und speichern
//   Optional: --woche 2026-W51 (sonst die letzte abgeschlossene Woche)
//   Optional: --nos "Art.-Nr.,Modell" ergänzt die Dauerartikel-Liste (Never out of Stock)
//
// Braucht zwei Umgebungsvariablen:
//   AMMODO_AUTO        Passwort des Logins "auto" (öffnet die verschlüsselten Daten)
//   AMMODO_SCHREIBCODE Schreibcode für Supabase
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { webcrypto as c } from 'node:crypto';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SB_URL = 'https://bsxckavgvethfgkivbli.supabase.co', SB_KEY = 'sb_publishable_gE14Y4XTGvDb14Cz6lFT5g_TMYfKztQ', SB_STORE = 'sagmeister';
const S = c.subtle, EC = { name: 'ECDH', namedCurve: 'P-256' }, WEEK = 7 * 864e5;
const b64 = (u) => Buffer.from(u).toString('base64'), ub = (x) => new Uint8Array(Buffer.from(x, 'base64'));

// ---------- Argumente ----------
const argv = process.argv.slice(2);
const VALUE_OPTS = ['--bild', '--farbe', '--text', '--extras', '--woche', '--nos', '--geschaeft'];
const file = argv.find((a, i) => !a.startsWith('--') && !VALUE_OPTS.includes(argv[i - 1]));
const optPairs = (name) => argv.flatMap((a, i) => { if (argv[i - 1] !== name) return []; const k = a.indexOf('='); return k > 0 ? [[a.slice(0, k), a.slice(k + 1)]] : []; });
const optVal = (name) => { const i = argv.indexOf(name); return i > -1 ? argv[i + 1] : ''; };
const onlyPick = argv.includes('--auswahl');
const wIdx = argv.indexOf('--woche');
const forcedWeek = wIdx > -1 ? argv[wIdx + 1] : '';
const images = {};
argv.forEach((a, i) => { if (argv[i - 1] === '--bild') { const k = a.indexOf('='); if (k > 0) images[a.slice(0, k)] = a.slice(k + 1); } });
if (!file) { console.error('Datei fehlt.'); process.exit(1); }

// ---------- Kalenderwochen ----------
function isoMonday(id) { const m = /^(\d{4})-W(\d{1,2})$/.exec(String(id || '')); if (!m) return null; const j4 = Date.UTC(+m[1], 0, 4), day = (new Date(j4).getUTCDay() + 6) % 7; return j4 - day * 864e5 + (+m[2] - 1) * WEEK; }
function weekNoOf(ms) { const y = new Date(ms + 3 * 864e5).getUTCFullYear(); return 1 + Math.round((ms - isoMonday(y + '-W1')) / WEEK); }
function idOfMs(ms) { const mon = ms - ((new Date(ms).getUTCDay() + 6) % 7) * 864e5, y = new Date(mon + 3 * 864e5).getUTCFullYear(); return y + '-W' + String(weekNoOf(mon)).padStart(2, '0'); }
function todayUTC() { const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Vienna' })); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); }
function defaultWeek() { const t = todayUTC(); return new Date(t).getUTCDay() === 0 ? idOfMs(t) : idOfMs(t - WEEK); }
const wkDiff = (a, b) => { const x = isoMonday(a), y = isoMonday(b); return x == null || y == null ? 99 : Math.round((x - y) / WEEK); };
const weekLabel = (id) => 'KW ' + Number((/W(\d+)$/.exec(id) || [])[1]);
const fmtD = (ms) => { const d = new Date(ms); return String(d.getUTCDate()).padStart(2, '0') + '.' + String(d.getUTCMonth() + 1).padStart(2, '0') + '.' + d.getUTCFullYear(); };

// ---------- Spalten ----------
const FIELDS = [
  ['art', ['art nr', 'artikelnummer', 'artnr', 'artikelnr', 'artikel nr', 'artikel', 'modellnr', 'modell nr', 'modell', 'sku', 'ean']],
  ['name', ['bezeichnung', 'artikelbezeichnung', 'beschreibung', 'artikeltext', 'kurztext', 'modellbezeichnung']],
  ['brand', ['marke', 'lieferant', 'hersteller', 'brand']],
  ['color', ['lief farb nr name', 'farbe', 'farbbezeichnung', 'lief farb', 'farb nr', 'color']],
  ['size', ['groesse', 'gr', 'size']],
  ['category', ['wgr name', 'warengruppe', 'wgr', 'kategorie', 'artikelgruppe']],
  ['sold', ['ums me', 'verkauft', 'vk menge', 'verkaufsmenge', 'absatz', 'menge', 'umsatz menge']],
  ['revenue', ['ums vk', 'umsatz', 'vk umsatz', 'umsatz brutto', 'umsatz netto']],
  ['stock', ['end best me', 'endbestand', 'bestand', 'lagerbestand', 'istbestand', 'bestandsmenge']],
  ['ek', ['ek', 'ek preis', 'einkaufspreis']],
  ['vk', ['akt vk groesse', 'akt vk', 'vk', 'vk preis', 'verkaufspreis', 'preis']],
  ['date', ['datum', 'verkaufsdatum', 'belegdatum']],
  ['store', ['fil name', 'filiale', 'filialname', 'mandant']],
  ['inDate', ['datum letzter wareneingang', 'letzter wareneingang', 'wareneingang', 'eingangsdatum']],
  ['lastSale', ['datum ltz vk artikel', 'datum ltz vk', 'letzter verkauf', 'letzter vk']]
];
const normH = (s) => String(s ?? '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ').trim();
function guessMap(headers) {
  const hs = headers.map(normH), map = {}, used = {};
  for (const [f, al] of FIELDS) for (const a of al) { const k = hs.indexOf(normH(a)); if (k > -1 && !used[k]) { map[f] = k; used[k] = 1; break; } }
  for (const [f, al] of FIELDS) { if (map[f] != null) continue; for (const a0 of al) { const a = normH(a0); if (a.length < 5) continue; const k = hs.findIndex((h, i) => !used[i] && h.includes(a)); if (k > -1) { map[f] = k; used[k] = 1; break; } } }
  return map;
}
function toNum(v) { if (typeof v === 'number') return isFinite(v) ? v : null; let s = String(v ?? '').trim().replace(/[€\s%]/g, ''); if (!s) return null; if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); else if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); const n = Number(s); return isFinite(n) ? n : null; }
function toDate(v) { if (v == null || v === '') return null; if (v instanceof Date) return Date.UTC(v.getFullYear(), v.getMonth(), v.getDate()); if (typeof v === 'number') return v > 20000 && v < 80000 ? Math.round((v - 25569) * 864e5) : null; let m = /^(\d{1,2})\.(\d{1,2})\.(\d{2,4})/.exec(String(v).trim()); if (m) { let y = +m[3]; if (y < 100) y += 2000; return Date.UTC(y, +m[2] - 1, +m[1]); } m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v)); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null; }
function sizeSort(a, b) { const L = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL'], x = L.indexOf(a.toUpperCase()), y = L.indexOf(b.toUpperCase()); if (x > -1 && y > -1) return x - y; const n = parseFloat(a.replace(',', '.')), k = parseFloat(b.replace(',', '.')); if (isFinite(n) && isFinite(k)) return n - k; return a < b ? -1 : a > b ? 1 : 0; }
// Nicht auf den Screen: Gutscheine, Maßanfertigung, Dienstleistungen
const EXCLUDE = /gutschein|ma(ss|ß)\b|\bma(ss|ß)|änderung|aenderung|reparatur|dienstleistung|service|verpackung|tasche geschenk/i;
const prettyCat = (s) => String(s || '').replace(/\bKA\b/, 'Kurzarm').replace(/\bLA\b/, 'Langarm').trim();
const rid = (r) => String(r.artNo || r.name);

// ---------- Datei lesen ----------
const XLSX = require('xlsx');
const wb = XLSX.readFile(file, { cellDates: true });
let rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' })
  .filter((r) => Array.isArray(r) && r.some((x) => String(x).trim() !== ''));
const allAl = FIELDS.flatMap(([, al]) => al.map(normH));
let hi = 0, bestN = 0;
rows.slice(0, 15).forEach((r, i) => { const n = r.filter((x) => { const h = normH(x); return h && allAl.some((a) => h === a || (a.length >= 5 && h.includes(a))); }).length; if (n > bestN) { bestN = n; hi = i; } });
const headers = rows[hi].map((x, i) => String(x).trim() || 'Spalte ' + (i + 1));
const map = guessMap(headers);
rows = rows.slice(hi + 1);
const cell = (r, f) => (map[f] == null ? '' : r[map[f]]);
if (map.art == null && map.name == null) throw new Error('Spalte für Artikel nicht erkannt: ' + headers.join(' | '));
if (map.sold == null) throw new Error('Spalte für verkaufte Menge nicht erkannt: ' + headers.join(' | '));

// ---------- Rechnen ----------
const weekId = forcedWeek || defaultWeek();
const ws = isoMonday(weekId), we = ws + 6 * 864e5;
const arts = {}, order = [];
let skipped = 0;
for (const r of rows) {
  const st = String(cell(r, 'store')).trim();
  if (/aquarium/i.test(st)) continue;
  const art = String(cell(r, 'art')).trim(), name = String(cell(r, 'name')).trim(), brand = String(cell(r, 'brand')).trim(), cat = String(cell(r, 'category')).trim();
  const key = (brand + '|' + (art || name)); if (!art && !name) continue;
  if (EXCLUDE.test(cat) || EXCLUDE.test(name) || /^sagmeister$/i.test(brand)) { skipped++; continue; }
  let a = arts[key];
  if (!a) { a = arts[key] = { artNo: art, name: name || prettyCat(cat) || art, brand, color: '', category: prettyCat(cat), sold: 0, revenue: 0, stockBy: {}, sizes: {}, ek: null, vk: null, inDate: null, lastSale: null }; order.push(key); }
  const col = String(cell(r, 'color')).trim(); if (col && !a.color) a.color = col;
  const d = map.date != null ? toDate(cell(r, 'date')) : null, inWeek = d == null || (d >= ws && d <= we), sold = toNum(cell(r, 'sold')) || 0;
  if (inWeek) { a.sold += sold; a.revenue += toNum(cell(r, 'revenue')) || 0; }
  const size = map.size != null ? String(cell(r, 'size')).trim() : ''; if (size && size !== '-') a.sizes[size] = 1;
  if (map.stock != null) { const sv = toNum(cell(r, 'stock')); if (sv != null) a.stockBy[st + '|' + size] = sv; }
  const ek = toNum(cell(r, 'ek')); if (ek > 0) a.ek = ek;
  const vk = toNum(cell(r, 'vk')); if (vk > 0) a.vk = vk;
  const ind = toDate(cell(r, 'inDate')); if (ind != null && (a.inDate == null || ind > a.inDate)) a.inDate = ind;
  const ls = toDate(cell(r, 'lastSale')); if (ls != null && (a.lastSale == null || ls > a.lastSale)) a.lastSale = ls;
}
const list = order.map((k) => {
  const a = arts[k]; let stock = null; const sz = {};
  for (const [sk, v] of Object.entries(a.stockBy)) { const s = sk.split('|')[1]; stock = (stock || 0) + v; if (s) sz[s] = (sz[s] || 0) + v; }
  const row = { artNo: a.artNo, name: a.name, brand: a.brand, color: a.color, category: a.category, sold: Math.round(a.sold), stock: stock == null ? null : Math.round(stock) };
  if (a.revenue) row.revenue = Math.round(a.revenue);
  const price = a.vk || (a.sold > 0 && a.revenue ? a.revenue / a.sold : null); if (price) row.price = Math.round(price);
  if (stock != null && a.ek) row.stockValue = Math.round(stock * a.ek);
  if (stock != null && a.sold + stock > 0) row.sellThrough = Math.round((a.sold / (a.sold + stock)) * 100) / 100;
  const all = Object.keys(a.sizes).sort(sizeSort);
  if (all.length && map.stock != null) row.sizes = { all, available: all.filter((s) => (sz[s] || 0) > 0) };
  if (a.inDate != null) { row.since = fmtD(a.inDate); row._in = a.inDate; }
  if (a.lastSale != null) row.lastSale = fmtD(a.lastSale);
  row._rev = a.revenue;
  return row;
});
// Läufer: echte Verkäufe mit Umsatz (keine Gratis-Abgaben)
const bestAll = list.filter((r) => r.sold > 0 && r._rev > 0).sort((a, b) => b.sold - a.sold || (b.revenue || 0) - (a.revenue || 0));
const best = bestAll.slice(0, 3);
best.forEach((r) => { if (r.stock != null && r.stock <= 3) r.note = 'fast ausverkauft, nachbestellen prüfen'; });
const bestIds = best.map(rid), cut = we - 14 * 864e5;
// Penner: Bestand da, kaum verkauft, nicht neu eingetroffen. Enthält die Datei nur verkaufte Artikel,
// sind das die langsamsten Teile mit dem meisten Bestand.
// Enthält die Datei auch unverkaufte Lagerartikel (ganzer Saisonbestand), zählen die als echte Penner mit.
const fullStock = rows.some((r) => (toNum(cell(r, 'sold')) || 0) === 0);
const cand = list.filter((r) => r.stock > 0 && !bestIds.includes(rid(r)) && !(r._in != null && r._in > cut) && (fullStock || r._rev > 0));
let slow = cand.filter((r) => r.sold <= 1);
if (!slow.length) slow = cand.slice().sort((a, b) => (a.sellThrough || 0) - (b.sellThrough || 0)).slice(0, 10);
// Gebundenes Geld: Bestand x EK, ohne EK Bestand x Verkaufspreis. Kinder- und Wohnartikel nicht als Hidden Gem.
const bound = (r) => (r.stockValue != null ? r.stockValue : (r.stock || 0) * (r.price || 0));
const pen = slow.filter((r) => !/kids|kinder|\bb\+k\b|home/i.test(r.brand + ' ' + r.category)).sort((a, b) => bound(b) - bound(a)).slice(0, 6);
list.forEach((r) => { delete r._in; delete r._rev; });
const onlySold = !rows.some((r) => (toNum(cell(r, 'sold')) || 0) === 0);

// ---------- Tresor ----------
async function kdf(pw, salt, it) { const b = await S.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']); return S.deriveKey({ name: 'PBKDF2', salt, iterations: it, hash: 'SHA-256' }, b, { name: 'AES-GCM', length: 256 }, false, ['decrypt']); }
async function privKey() {
  const keys = JSON.parse(fs.readFileSync(path.join(ROOT, 'team-keys.json'), 'utf8')), u = keys.users.auto;
  if (!process.env.AMMODO_AUTO) throw new Error('AMMODO_AUTO fehlt.');
  const p8 = await S.decrypt({ name: 'AES-GCM', iv: ub(u.iv) }, await kdf(process.env.AMMODO_AUTO, ub(u.salt), u.iter), ub(u.key));
  return { priv: await S.importKey('pkcs8', p8, EC, false, ['deriveKey']), pub: await S.importKey('jwk', keys.pub, EC, false, []) };
}
async function decryptBlob(blob, priv) {
  const epk = await S.importKey('jwk', blob.epk, EC, false, []);
  const k = await S.deriveKey({ name: 'ECDH', public: epk }, priv, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  return JSON.parse(new TextDecoder().decode(await S.decrypt({ name: 'AES-GCM', iv: ub(blob.iv) }, k, ub(blob.ct))));
}
async function encryptFor(obj, pub) {
  const eph = await S.generateKey(EC, true, ['deriveKey']), iv = c.getRandomValues(new Uint8Array(12));
  const k = await S.deriveKey({ name: 'ECDH', public: pub }, eph.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  return { v: 1, epk: await S.exportKey('jwk', eph.publicKey), iv: b64(iv), ct: b64(new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(JSON.stringify(obj))))) };
}
async function sbRow(art) {
  const r = await fetch(`${SB_URL}/rest/v1/ammodo_daten?select=inhalt&store=eq.${SB_STORE}&art=eq.${art}`, { headers: { apikey: SB_KEY } });
  if (!r.ok) throw new Error('Supabase lesen: ' + r.status); const rows = await r.json(); return rows[0] ? rows[0].inhalt : null;
}
async function sbSave(art, inhalt) {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/daten_speichern`, { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: process.env.AMMODO_SCHREIBCODE, p_store: SB_STORE, p_art: art, p_inhalt: inhalt }) });
  if (!r.ok) throw new Error('Supabase speichern (' + art + '): ' + r.status + ' ' + (await r.text()).slice(0, 200));
}

// ---------- Zusammenbauen ----------
const { priv, pub } = await privKey();
let old = null;
const blob = await sbRow('admin').catch(() => null);
if (blob) old = await decryptBlob(blob, priv);
else old = await decryptBlob(JSON.parse(fs.readFileSync(path.join(ROOT, 'admin.enc.json'), 'utf8')), priv);
old = old || {};
// Never-out-of-Stock: Dauerartikel nie als "The Hottest". Liste liegt verschlüsselt im Dashboard (old.nos),
// dazu gilt: ab 50 Stück Bestand wie ein Dauerartikel behandeln.
const nos = Array.isArray(old.nos) ? old.nos.map(String) : [];
// --nos "A,B" ergänzt die Dauerartikel-Liste dauerhaft
argv.forEach((a, i) => { if (argv[i - 1] === '--nos') a.split(',').map((x) => x.trim()).filter(Boolean).forEach((x) => { if (!nos.includes(x)) nos.push(x); }); });
const nk = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const isNos = (r) => (r.stock != null && r.stock >= 50) || nos.some((n) => { const k = nk(n); return k && (nk(r.artNo) === k || nk(r.brand + r.artNo).includes(k) || nk(r.artNo).startsWith(k)); });
const nosOut = bestAll.filter(isNos);
const bestF = bestAll.filter((r) => !isNos(r));
best.length = 0; best.push(...bestF.slice(0, 3));
best.forEach((r) => { if (r.stock != null && r.stock <= 3) r.note = 'fast ausverkauft, nachbestellen prüfen'; });
const hist = (old.history || []).filter((h) => h && h.week !== weekId);
const paused = (id) => hist.some((h) => { const d = wkDiff(weekId, h.week); return d > 0 && d <= 6 && ((h.hot && String(h.hot.id) === id) || (h.radar && String(h.radar.id) === id)); });
// Ausverkaufte Serien nie als Hottest: der Kunde soll das Teil anprobieren können.
const inStock = (r) => map.stock == null || r.stock == null || r.stock > 0;
const hot = bestF.find((r) => !paused(rid(r)) && inStock(r)) || null;
const rad = pen.find((r) => !paused(rid(r))) || null;
const penShown = pen.slice(0, 3); if (rad && !penShown.some((r) => rid(r) === rid(rad))) penShown[2] = rad;
const bestShown = best.slice(); if (hot && !bestShown.some((r) => rid(r) === rid(hot))) bestShown[2] = hot;

// "Das passt dazu": Kandidaten aus dem Sortiment, die zum Hauptartikel passen (andere Warengruppe, auf Lager).
// Die Montagsaufgabe wählt daraus 2-3 nach Farbe/Stil aus und gibt sie mit --extras als "passt" mit.
const GROUPS = [
  ['sakko', /sakko|blazer|anzug|weste|gilet/i], ['mantel', /mantel|jacke|parka|blouson|bomber|daune/i],
  ['strick', /strick|pullover|pulli|cardigan|rolli|rollkragen|troyer|sweat|hoodie/i], ['hemd', /hemd|overshirt/i],
  ['shirt', /t-?shirt|polo|shirt|kurzarm|langarm/i], ['hose', /hose|chino|jeans|denim|cord|bermuda|short/i],
  ['schuh', /schuh|sneaker|stiefel|boot|loafer|slipper/i], ['acc', /schal|tuch|krawatte|fliege|gürtel|guertel|handschuh|mütze|muetze|kappe|cap|hut|socke|einstecktuch|tasche/i],
];
const groupOf = (r) => { const t = (r.category || '') + ' ' + (r.name || ''); const g = GROUPS.find(([, re]) => re.test(t)); return g ? g[0] : 'sonst'; };
const GOES = { sakko: ['hose', 'hemd', 'strick', 'shirt', 'acc', 'schuh'], mantel: ['strick', 'hose', 'acc', 'hemd', 'schuh'], strick: ['hose', 'hemd', 'sakko', 'mantel', 'acc'],
  hemd: ['hose', 'sakko', 'strick', 'acc'], shirt: ['hose', 'sakko', 'mantel', 'strick'], hose: ['hemd', 'strick', 'sakko', 'shirt', 'schuh', 'acc'],
  schuh: ['hose', 'sakko', 'strick'], acc: ['sakko', 'mantel', 'strick', 'hemd'], sonst: ['hose', 'hemd', 'strick', 'sakko'] };
const NOT_MATCH = /kids|kinder|\bb\+k\b|home/i;
function matchCands(main) {
  if (!main) return [];
  const want = GOES[groupOf(main)] || GOES.sonst, per = {};
  return list.filter((r) => rid(r) !== rid(main) && r.stock > 0 && (!r.sizes || r.sizes.available.length > 0) && !NOT_MATCH.test(r.brand + ' ' + r.category) && want.includes(groupOf(r)))
    .sort((a, b) => want.indexOf(groupOf(a)) - want.indexOf(groupOf(b)) || (b.brand === main.brand) - (a.brand === main.brand) || b.sold - a.sold)
    .filter((r) => { const g = groupOf(r); per[g] = (per[g] || 0) + 1; return per[g] <= 3; }).slice(0, 10)
    .map((r) => ({ id: rid(r), brand: r.brand, warengruppe: r.category, farbe: r.color, price: r.price, stock: r.stock }));
}
const pickInfo = (r) => r && { artNo: r.artNo, brand: r.brand, category: r.category, color: r.color, price: r.price, sold: r.sold, stock: r.stock };
if (onlyPick) {
  console.log(JSON.stringify({ woche: weekId, spalten: Object.fromEntries(Object.entries(map).map(([k, v]) => [k, headers[v]])), artikel: list.length, ausgefiltert: skipped, nurVerkaufte: onlySold, dauerartikelAussortiert: nosOut.slice(0, 5).map(pickInfo),
    laeufer: best.map(pickInfo), penner: penShown.map(pickInfo), screen: { hottest: pickInfo(hot), radar: pickInfo(rad) },
    passtKandidaten: { [hot ? rid(hot) : '-']: matchCands(hot), [rad ? rid(rad) : '-']: matchCands(rad) } }, null, 2));
  process.exit(0);
}
if (!process.env.AMMODO_SCHREIBCODE) throw new Error('AMMODO_SCHREIBCODE fehlt.');
// Zusatzangaben je Artikel (Farbname, Beschreibung, Bild, "Das passt dazu") bleiben verschlüsselt im Dashboard gespeichert
// und werden jede Woche wieder verwendet, wenn der Artikel erneut ausgewählt wird.
const extras = old.extras && typeof old.extras === 'object' ? old.extras : {};
const ex = (k) => (extras[k] = extras[k] || {});
for (const [k, v] of Object.entries(images)) ex(k).bild = v;
for (const [k, v] of optPairs('--farbe')) ex(k).farbe = v;
for (const [k, v] of optPairs('--text')) ex(k).text = v.replace(/\\n/g, '\n');
if (optVal('--extras')) { const j = JSON.parse(fs.readFileSync(optVal('--extras'), 'utf8')); for (const [k, v] of Object.entries(j)) Object.assign(ex(k), v); }
const storeName = optVal('--geschaeft') || old.storeName || 'Sagmeister Der Mann';
for (const r of [...bestShown, ...penShown]) { const e = extras[rid(r)]; if (e && e.bild) r.image = e.bild; }

const focus = [], actions = [];
for (const r of bestShown) {
  if (!r.note || focus.length >= 2) continue;
  focus.push(`${r.brand} ${r.name}: ${r.sizes && r.sizes.available.length ? 'nur noch ' + r.sizes.available.join(', ') + ' da' : 'nur noch ' + r.stock + ' Stück da'}, bei passenden Kunden aktiv anbieten`);
  actions.push(`${r.brand} ${r.name} nachbestellen prüfen`);
}
if (rad) { focus.push(`${rad.brand} ${rad.name}${rad.color ? ' (' + rad.color + ')' : ''} ist unser Hidden Gem: Kunden aktiv zeigen`); actions.push(`${rad.brand} ${rad.name} sichtbarer platzieren`); }
if (hot && focus.length < 3) focus.push(`${hot.brand} ${hot.name} läuft am besten, Größen im Blick behalten`);
const total = list.reduce((s, r) => s + r.sold, 0);
const w = { id: weekId, from: fmtD(ws), to: fmtD(ws + 5 * 864e5), store: 'Sagmeister der Mann', demo: false, source: 'Advarics-Wochenexport ' + path.basename(file), updated: fmtD(todayUTC()),
  bestseller: bestShown, penner: penShown, focus: focus.slice(0, 3), actions: actions.slice(0, 3),
  fazit: `Automatisch aus dem Export berechnet: ${list.length} Artikel, ${total} Stück verkauft in der ${weekLabel(weekId)}.` + (hot ? ` Bester Läufer: ${hot.brand} ${hot.name} mit ${hot.sold} Stück.` : '') + (onlySold ? ' Hinweis: Der Export enthält nur verkaufte Artikel, die Penner sind daher die langsamsten verkauften Teile.' : '') };
if (hot && rad) hist.push({ week: weekId, hot: { id: rid(hot), name: hot.brand + ' ' + hot.name }, radar: { id: rid(rad), name: rad.brand + ' ' + rad.name } });
hist.sort((a, b) => String(b.week).localeCompare(String(a.week)));
const weeks = (old.weeks || []).filter((x) => x.id !== weekId && !x.demo); weeks.push(w); weeks.sort((a, b) => String(b.id).localeCompare(String(a.id)));
const adminData = { extras, storeName, nos, anfragenCode: old.anfragenCode || '', screen: { week: weekId, hot: hot ? rid(hot) : '', radar: rad ? rid(rad) : '' }, history: hist.slice(0, 40), weeks: weeks.slice(0, 12), requests: null };
const teamRow = (r) => ({ artNo: r.artNo, name: r.name, brand: r.brand, color: r.color, category: r.category, sold: r.sold, stock: r.stock, sizes: r.sizes || null, since: r.since || '', note: r.note || '' });
const teamData = { anfragenCode: old.anfragenCode || '', id: weekId, from: w.from, to: w.to, demo: false, updated: w.updated, focus: w.focus, bestseller: bestShown.map(teamRow), penner: penShown.map(teamRow), screen: adminData.screen };
const byId = Object.fromEntries(list.map((r) => [rid(r), r]));
// passt-Einträge: { art: "<ID>", name: "Chino", bild: "https://..." } -> Marke/Preis aus dem Export; nur was noch auf Lager ist.
const resolvePasst = (r) => ((extras[rid(r)] || {}).passt || []).map((m) => {
  const src = m.art ? byId[m.art] : null; if (m.art && (!src || !(src.stock > 0))) return null;
  return { name: m.name || (src && src.name) || '', brand: m.brand || (src && src.brand) || '', price: m.price ?? (src && src.price) ?? null, image: m.bild || m.image || '' };
}).filter((m) => m && m.name).slice(0, 4);
const pubItem = (r, sec) => ({ id: rid(r), name: r.name, brand: r.brand || '', category: (extras[rid(r)] || {}).farbe || '', price: r.price ?? null, image: r.image || '',
  story: (extras[rid(r)] || {}).text || '', matches: resolvePasst(r),
  variants: r.sizes ? { label: 'Größe', all: r.sizes.all, available: r.sizes.available } : { label: 'Größe', all: [], available: [] },
  signal: sec === 'hot' ? { type: 'sold', sold: r.sold, weeks: 1 } : { type: 'none' } });
const screenData = hot && rad ? { meta: { demo: false, updated: weekLabel(weekId), store: storeName }, hottest: [pubItem(hot, 'hot')], radar: [pubItem(rad, 'radar')] } : null;

await sbSave('admin', await encryptFor(adminData, pub));
await sbSave('team', await encryptFor(teamData, pub));
if (screenData) await sbSave('screen', screenData);
console.log(JSON.stringify({ gespeichert: weekLabel(weekId), hottest: pickInfo(hot), radar: pickInfo(rad), bilder: [hot, rad].filter((r) => r && r.image).length, texte: [hot, rad].filter((r) => r && (extras[rid(r)] || {}).text).length }, null, 2));
