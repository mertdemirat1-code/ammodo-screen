// Ammodo Wochenimport: Advarics-Export (xlsx/csv) -> Läufer, Penner, Fokus, Screen-Auswahl -> Supabase.
//
//   node tools/wochenimport.mjs <datei> --auswahl             nur rechnen und die Auswahl als JSON zeigen, nichts speichern
//   node tools/wochenimport.mjs <datei> [--extras datei.json]  rechnen, verschlüsseln und speichern
//   node tools/wochenimport.mjs --nachtragen --extras datei.json [--auswahl]
//        ohne Excel: Bild, Name, Farbe, Text oder "passt" der laufenden Woche ändern (mit --auswahl nur zeigen)
//   Einzeln geht auch: --bild ID=URL  --name ID=Name  --farbe ID=Name  --text ID=Text
//   Optional: --woche 2026-W51 (sonst die letzte abgeschlossene Woche)
//   Optional: --filiale Bregenz (nur bei Listen mit mehreren Filialen: Bestand und Größen auf dem Screen kommen aus dieser Filiale, Verkäufe zählen zusammen)
//   Optional: --bestand liste.xlsx (mehrfach möglich) nimmt den Bestand aus diesen Listen. Ohne Angabe werden Dateien mit
//        "Hot-Items-Bestand" und "Hidden-Gems-Bestand" im Namen aus dem Ordner des Wochenexports genommen.
//   Optional: --radar <ID> nimmt für Under the Radar diesen Artikel aus "radarKandidaten" (z. B. weil der erste online nicht sicher zu finden ist)
//   Optional: --nos "Art.-Nr.,Modell" ergänzt die Dauerartikel-Liste (Never out of Stock)
//
// extras.json: { "<ID>": { "name", "farbe", "farbnr", "text", "bild", "passt": [{ "art", "name", "bild" }] } }
//
// Braucht zwei Umgebungsvariablen:
//   AMMODO_AUTO        Passwort des Logins "auto" (öffnet die verschlüsselten Daten)
//   AMMODO_SCHREIBCODE Schreibcode für Supabase
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { webcrypto as c } from 'node:crypto';
import { dauerartikel, istAccessoire, istAnzug, istHose, pruefeListe } from './dauerartikel.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SB_URL = 'https://bsxckavgvethfgkivbli.supabase.co', SB_KEY = 'sb_publishable_gE14Y4XTGvDb14Cz6lFT5g_TMYfKztQ', SB_STORE = 'sagmeister';
const S = c.subtle, EC = { name: 'ECDH', namedCurve: 'P-256' }, WEEK = 7 * 864e5;
const b64 = (u) => Buffer.from(u).toString('base64'), ub = (x) => new Uint8Array(Buffer.from(x, 'base64'));

// ---------- Argumente ----------
const argv = process.argv.slice(2);
const VALUE_OPTS = ['--bild', '--name', '--farbe', '--text', '--extras', '--woche', '--nos', '--geschaeft', '--filiale', '--bestand', '--radar'];
const file = argv.find((a, i) => !a.startsWith('--') && !VALUE_OPTS.includes(argv[i - 1]));
const optPairs = (name) => argv.flatMap((a, i) => { if (argv[i - 1] !== name) return []; const k = a.indexOf('='); return k > 0 ? [[a.slice(0, k), a.slice(k + 1)]] : []; });
const optVal = (name) => { const i = argv.indexOf(name); return i > -1 ? argv[i + 1] : ''; };
const onlyPick = argv.includes('--auswahl');
const wIdx = argv.indexOf('--woche');
const forcedWeek = wIdx > -1 ? argv[wIdx + 1] : '';
const patchOnly = argv.includes('--nachtragen');
if (!file && !patchOnly) { console.error('Datei fehlt.'); process.exit(1); }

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
  // Das Verkaufsdatum nur bei exaktem Namen nehmen, sonst landet z. B. "Datum letzter Eingang" hier und alles zählt als 0 verkauft.
  for (const [f, al] of FIELDS) { if (map[f] != null || f === 'date') continue; for (const a0 of al) { const a = normH(a0); if (a.length < 5) continue; const k = hs.findIndex((h, i) => !used[i] && h.includes(a)); if (k > -1) { map[f] = k; used[k] = 1; break; } } }
  return map;
}
function toNum(v) { if (typeof v === 'number') return isFinite(v) ? v : null; let s = String(v ?? '').trim().replace(/[€\s%]/g, ''); if (!s) return null; if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); else if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); const n = Number(s); return isFinite(n) ? n : null; }
function toDate(v) { if (v == null || v === '') return null; if (v instanceof Date) { v = new Date(v.getTime() + 60000); return Date.UTC(v.getFullYear(), v.getMonth(), v.getDate()); } if (typeof v === 'number') return v > 20000 && v < 80000 ? Math.round((v - 25569) * 864e5) : null; let m = /^(\d{1,2})\.(\d{1,2})\.(\d{2,4})/.exec(String(v).trim()); if (m) { let y = +m[3]; if (y < 100) y += 2000; return Date.UTC(y, +m[2] - 1, +m[1]); } m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v)); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null; }
function sizeSort(a, b) { const L = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL'], x = L.indexOf(a.toUpperCase()), y = L.indexOf(b.toUpperCase()); if (x > -1 && y > -1) return x - y; const n = parseFloat(a.replace(',', '.')), k = parseFloat(b.replace(',', '.')); if (isFinite(n) && isFinite(k)) return n - k; return a < b ? -1 : a > b ? 1 : 0; }
// Nicht auf den Screen: Gutscheine, Maßanfertigung, Dienstleistungen
const EXCLUDE = /gutschein|(^|[^a-zäöüß])ma(ss|ß)(?![a-zäöüß])|(^|[^a-zäöüß])ma(ss|ß)-?(anzug|hemd|sakko|hose|mantel|konfektion|anfertigung)|änderung|aenderung|reparatur|dienstleistung|service|verpackung|tasche geschenk/i;
const prettyCat = (s) => String(s || '').replace(/\bKA\b/, 'Kurzarm').replace(/\bLA\b/, 'Langarm').trim();
const rid = (r) => String(r.artNo || r.name);

// ---------- Bestandslisten ----------
// Im Wochenexport ist "End Best. Me." die Summe der Tagesendbestände (Mo-Sa), nicht der Lagerstand.
// Den echten Bestand liefern zwei eigene Listen mit einer Spalte je Filiale ("Bestand BR", "Bestand FK", ...).
function bestandsDateien() {
  const angegeben = argv.filter((a, i) => argv[i - 1] === '--bestand');
  if (angegeben.length) return angegeben;
  const dir = path.dirname(path.resolve(file)), neu = {};
  // Je Liste nur die neueste Datei: der Name endet auf das Datum.
  for (const f of fs.readdirSync(dir).sort()) { const m = /(hot-items|hidden-gems)-bestand.*\.(xlsx?|csv)$/i.exec(f); if (m) neu[m[1].toLowerCase()] = path.join(dir, f); }
  return Object.values(neu);
}
function leseBestand(dateien) {
  const XLSX = require('xlsx'), out = [];
  for (const f of dateien) {
    const wb = XLSX.readFile(f, { cellDates: true });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
    const hi = rows.slice(0, 15).findIndex((r) => r.some((x) => normH(x) === 'art nr'));
    if (hi < 0) throw new Error('Bestandsliste nicht erkannt: ' + path.basename(f) + '. Es wurde nichts gespeichert.');
    const headers = rows[hi].map((x) => String(x).trim()), m = guessMap(headers);
    const fil = headers.flatMap((h, i) => { const x = /^bestand (.+)$/i.exec(h); return x && normH(x[1]) !== 'gesamt' ? [[x[1].trim(), i]] : []; });
    if (!fil.length || m.size == null || m.color == null) throw new Error('In der Bestandsliste ' + path.basename(f) + ' fehlen Spalten (Größe, Farbe oder Bestand je Filiale). Es wurde nichts gespeichert.');
    const c = (r, k) => (m[k] == null ? '' : r[m[k]]);
    for (const r of rows.slice(hi + 1)) {
      const art = String(c(r, 'art')).trim(); if (!art) continue;
      out.push({ art, brand: String(c(r, 'brand')).trim(), color: String(c(r, 'color')).trim(), size: String(c(r, 'size')).trim().replace(/^-$/, ''), cat: String(c(r, 'category')).trim(),
        vk: toNum(c(r, 'vk')), inDate: echtesDatum(c(r, 'inDate')), lastSale: echtesDatum(c(r, 'lastSale')), je: fil.map(([st, i]) => [st, toNum(r[i]) || 0]) });
    }
  }
  return out;
}
// Advarics schreibt 01.01.1900, wenn es kein Datum gibt.
const echtesDatum = (v) => { const d = toDate(v); return d != null && d > Date.UTC(2000, 0, 1) ? d : null; };

// ---------- Datei lesen und rechnen ----------
function readExport() {
  const XLSX = require('xlsx');
  const wb = XLSX.readFile(file, { cellDates: true });
  const weitere = wb.SheetNames.slice(1).filter((n) => wb.Sheets[n] && wb.Sheets[n]['!ref'] && XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1 }).length > 1);
  let rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' })
    .filter((r) => Array.isArray(r) && r.some((x) => String(x).trim() !== ''));
  if (rows.length < 2) throw new Error('Die Datei ist leer.');
  const allAl = FIELDS.flatMap(([, al]) => al.map(normH));
  let hi = 0, bestN = 0;
  rows.slice(0, 15).forEach((r, i) => { const n = r.filter((x) => { const h = normH(x); return h && allAl.some((a) => h === a || (a.length >= 5 && h.includes(a))); }).length; if (n > bestN) { bestN = n; hi = i; } });
  const kopf = rows.slice(0, hi).flat().join(' '), zr = /Von (\d{1,2}\.\d{1,2}\.\d{4}) Bis (\d{1,2}\.\d{1,2}\.\d{4})/.exec(kopf), mehrereTage = !!zr && zr[1] !== zr[2];
  const headers = rows[hi].map((x, i) => String(x).trim() || 'Spalte ' + (i + 1));
  const map = guessMap(headers);
  rows = rows.slice(hi + 1);
  if (map.art == null && map.name == null) throw new Error('Spalte für Artikel nicht erkannt: ' + headers.join(' | '));
  if (map.sold == null) throw new Error('Spalte für verkaufte Menge nicht erkannt: ' + headers.join(' | '));
  return { rows, headers, map, weitere, mehrereTage };
}
const istAquarium = (st) => /aquarium/i.test(st);
// Stehen mehrere Filialen in der Liste, zählen für den Screen nur Bestand und Größen der eigenen.
// Sonst zeigt Bregenz ein Teil, das nur in Feldkirch hängt. null = nur eine Filiale, alles zählt.
function eigeneFiliale({ rows, map }) {
  if (map.store == null) return null;
  const alle = [...new Set(rows.map((r) => String(r[map.store]).trim()).filter((st) => st && !istAquarium(st)))];
  if (alle.length < 2) return null;
  // Advarics kürzt die Filialen ab.
  const KURZ = { br: 'bregenz', fk: 'feldkirch' }, lang = (x) => KURZ[normH(x)] || normH(x);
  const wunsch = lang(optVal('--filiale') || 'Bregenz'), eigene = alle.filter((st) => (' ' + lang(st) + ' ').includes(' ' + wunsch + ' '));
  if (!eigene.length) throw new Error('Die Liste enthält mehrere Filialen (' + alle.slice(0, 10).join(', ') + '), aber keine passt zu "' + (optVal('--filiale') || 'Bregenz') + '". Es wurde nichts gespeichert. Bitte klären, welche Filiale zum Screen gehört.');
  return { alle, eigene };
}
// Bestand und Größen einer Farbe. stockBy: "Filiale|Größe" -> Stück
function colourView(col, hasStock, zaehlt) {
  const sz = {}, filialen = {};
  for (const [k, v] of Object.entries(col.stockBy)) {
    const [st, s] = k.split('|'); if (!s) continue; if (zaehlt(st)) sz[s] = (sz[s] || 0) + v;
    if (v > 0) (filialen[st || '?'] = filialen[st || '?'] || []).push(s);
  }
  const all = Object.keys(col.sizes).sort(sizeSort);
  Object.values(filialen).forEach((l) => l.sort(sizeSort));
  return { sizes: all.length && hasStock ? { all, available: all.filter((s) => (sz[s] || 0) > 0) } : null, filialen };
}
function compute({ rows, map }, ws, we, fil, bestand) {
  const zaehlt = (st) => !fil || fil.eigene.includes(st), summe = (e) => Math.round(e.reduce((s, [, x]) => s + x, 0));
  const cell = (r, f) => (map[f] == null ? '' : r[map[f]]);
  const arts = {}, order = [];
  let skipped = 0, rawSold = 0, weekSold = 0;
  for (const r of rows) {
    const st = String(cell(r, 'store')).trim();
    if (istAquarium(st)) continue;
    const art = String(cell(r, 'art')).trim(), name = String(cell(r, 'name')).trim(), brand = String(cell(r, 'brand')).trim(), cat = String(cell(r, 'category')).trim();
    const key = (brand + '|' + (art || name)); if (!art && !name) continue;
    if (EXCLUDE.test(cat) || EXCLUDE.test(name) || /^sagmeister$/i.test(brand)) { skipped++; continue; }
    let a = arts[key];
    if (!a) { a = arts[key] = { artNo: art, name: name || prettyCat(cat) || art, brand, category: prettyCat(cat), sold: 0, revenue: 0, cols: {}, ek: null, vk: null, inDate: null, lastSale: null }; order.push(key); }
    // Jede Farbe getrennt zählen: Größen einer anderen Farbe dürfen nicht beim gezeigten Teil auftauchen.
    const cn = String(cell(r, 'color')).trim(), col = (a.cols[cn] = a.cols[cn] || { sold: 0, stockBy: {}, sizes: {} });
    const d = map.date != null ? toDate(cell(r, 'date')) : null, inWeek = d == null || (d >= ws && d <= we), sold = toNum(cell(r, 'sold')) || 0;
    rawSold += Math.max(0, sold);
    if (inWeek) { a.sold += sold; col.sold += sold; a.revenue += toNum(cell(r, 'revenue')) || 0; weekSold += Math.max(0, sold); }
    let size = map.size != null ? String(cell(r, 'size')).trim() : ''; if (size === '-') size = ''; if (size) col.sizes[size] = 1;
    if (bestand) col.stockBy[st + '|' + size] = 0; else if (map.stock != null) { const sv = toNum(cell(r, 'stock')); if (sv != null) col.stockBy[st + '|' + size] = sv; }
    const ek = toNum(cell(r, 'ek')); if (ek > 0) a.ek = ek;
    const vk = toNum(cell(r, 'vk')); if (vk > 0) a.vk = vk;
    const ind = echtesDatum(cell(r, 'inDate')); if (ind != null && (a.inDate == null || ind > a.inDate)) a.inDate = ind;
    const ls = echtesDatum(cell(r, 'lastSale')); if (ls != null && (a.lastSale == null || ls > a.lastSale)) a.lastSale = ls;
  }
  if (rawSold > 0 && weekSold === 0) throw new Error('In der Woche ' + fmtD(ws) + ' bis ' + fmtD(we) + ' steht kein einziger Verkauf in der Datei. Falsche Woche exportiert? Sonst --woche angeben.');
  for (const b of bestand || []) {
    if (EXCLUDE.test(b.cat) || /musterteil/i.test(b.art) || /^sagmeister$/i.test(b.brand)) continue;
    const key = b.brand + '|' + b.art, cat = prettyCat(b.cat);
    let a = arts[key];
    if (!a) { a = arts[key] = { artNo: b.art, name: cat || b.art, brand: b.brand, category: cat, sold: 0, revenue: 0, cols: {}, ek: null, vk: null, inDate: null, lastSale: null }; order.push(key); }
    const col = (a.cols[b.color] = a.cols[b.color] || { sold: 0, stockBy: {}, sizes: {} });
    if (b.size) col.sizes[b.size] = 1;
    for (const [st, n] of b.je) col.stockBy[st + '|' + b.size] = n;
    if (b.vk > 0 && !a.vk) a.vk = b.vk;
    if (b.inDate != null && (a.inDate == null || b.inDate > a.inDate)) a.inDate = b.inDate;
    if (b.lastSale != null && (a.lastSale == null || b.lastSale > a.lastSale)) a.lastSale = b.lastSale;
  }
  const list = order.map((k) => {
    const a = arts[k], hasStock = !!bestand || map.stock != null;
    const cols = Object.entries(a.cols).map(([farbe, c]) => { const e = Object.entries(c.stockBy); return { farbe, sold: Math.round(c.sold), stock: e.length ? summe(e.filter(([k]) => zaehlt(k.split('|')[0]))) : null, gesamt: summe(e), ...colourView(c, hasStock, zaehlt) }; });
    // Hauptfarbe: am meisten verkauft, aber nur wenn sie noch da ist
    cols.sort((x, y) => (y.stock > 0) - (x.stock > 0) || y.sold - x.sold || (y.stock || 0) - (x.stock || 0));
    const known = cols.filter((c) => c.stock != null), stock = known.length ? known.reduce((s, c) => s + c.stock, 0) : null;
    const row = { artNo: a.artNo, name: a.name, brand: a.brand, category: a.category, sold: Math.round(a.sold), stock };
    setColour(row, cols[0]); row._cols = cols; row._gesamt = cols.reduce((s, c) => s + c.gesamt, 0);
    if (a.revenue) row.revenue = Math.round(a.revenue);
    const price = a.vk || (a.sold > 0 && a.revenue ? a.revenue / a.sold : null); if (price) row.price = Math.round(price);
    if (stock != null && a.ek) row.stockValue = Math.round(stock * a.ek);
    if (stock != null && a.sold + stock > 0) row.sellThrough = Math.round((a.sold / (a.sold + stock)) * 100) / 100;
    if (a.inDate != null) { row.since = fmtD(a.inDate); row._in = a.inDate; }
    if (a.lastSale != null) { row.lastSale = fmtD(a.lastSale); row._ls = a.lastSale; }
    row._rev = a.revenue;
    return row;
  });
  // Ganzer Bestand oder nur Verkauftes? Einzelne 0-Zeilen (Verkauf + Retoure) machen noch keine Lagerliste.
  const zero = rows.filter((r) => (toNum(cell(r, 'sold')) || 0) === 0).length;
  return { list, skipped, fullStock: zero >= rows.length * 0.2 };
}
function setColour(row, c) { row.color = c ? c.farbe : ''; if (c && c.sizes) row.sizes = c.sizes; else delete row.sizes; if (c && Object.keys(c.filialen).length) row.filialen = c.filialen; else delete row.filialen; }
const weekId = forcedWeek || defaultWeek();
if (isoMonday(weekId) == null) throw new Error('--woche bitte so angeben: 2026-W51');
const ws = isoMonday(weekId), we = ws + 6 * 864e5;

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
// Schlägt das Lesen fehl, wird abgebrochen: sonst würden Verlauf, Bilder und Texte mit einem alten Stand überschrieben.
const blob = await sbRow('admin');
if (blob) old = await decryptBlob(blob, priv);
else old = await decryptBlob(JSON.parse(fs.readFileSync(path.join(ROOT, 'admin.enc.json'), 'utf8')), priv);
old = old || {};
// Zusatzangaben je Artikel (Name, Farbname, Beschreibung, Bild, "Das passt dazu") bleiben verschlüsselt gespeichert
// und werden jede Woche wieder verwendet, wenn der Artikel erneut ausgewählt wird.
const extras = old.extras && typeof old.extras === 'object' ? old.extras : {};
const ex = (k) => (extras[k] = extras[k] || {});
for (const f of ['bild', 'name', 'farbe', 'text']) for (const [k, v] of optPairs('--' + f)) ex(k)[f] = f === 'text' ? v.replace(/\\n/g, '\n') : v;
if (optVal('--extras')) { const j = JSON.parse(fs.readFileSync(optVal('--extras'), 'utf8')); for (const [k, v] of Object.entries(j)) Object.assign(ex(k), v); }
const exOf = (r) => extras[rid(r)] || {};
const storeName = optVal('--geschaeft') || old.storeName || 'Sagmeister Der Mann';
const titleOf = (r) => exOf(r).name || r.name;
// Farbe für Menschen: der Farbname, nie eine nackte Farbnummer
const colourName = (r) => exOf(r).farbe || (/\d/.test(r.color || '') ? '' : r.color || '');

if (patchOnly) { await patchWeek(); process.exit(0); }

const exp = readExport(), { map, headers } = exp;
const listen = bestandsDateien();
if (!listen.length && exp.mehrereTage && map.stock != null) throw new Error('Die Bestandslisten fehlen. Im Wochenexport ist der Bestand über mehrere Tage zusammengezählt und nicht der echte Lagerstand. Bitte alle Anhänge der Mail (Hot-Items-Bestand und Hidden-Gems-Bestand) in denselben Ordner wie den Wochenexport legen. Es wurde nichts gespeichert.');
const bestand = listen.length ? leseBestand(listen) : null;
const fil = eigeneFiliale(exp), { list, skipped, fullStock } = compute(exp, ws, we, fil, bestand), onlySold = !fullStock;
// Legt das gespeicherte Bild eine bestimmte Farbe fest (extras.farbnr), gelten deren Größen.
list.forEach((r) => { const n = exOf(r).farbnr, c = n && r._cols.find((x) => String(x.farbe) === String(n)); if (c) setColour(r, c); });

const warnungen = [];
if (fil) warnungen.push('Die Liste enthält mehrere Filialen: ' + fil.alle.join(', ') + '. Verkäufe zählen zusammen, Bestand und Größen auf dem Screen nur aus ' + fil.eigene.join(', ') + '.');
if (bestand && !(listen.some((f) => /hot-items/i.test(f)) && listen.some((f) => /hidden-gems/i.test(f)))) warnungen.push('Es ist nur eine der zwei Bestandslisten da (' + listen.map((f) => path.basename(f)).join(', ') + '). Größen und Penner können unvollständig sein.');
if (exp.weitere.length) warnungen.push('Die Datei hat weitere Tabellenblätter (' + exp.weitere.join(', ') + '). Gelesen wurde nur das erste.');
// Never-out-of-Stock: Dauerartikel nie auf den Screen. Artikelnummern liegen verschlüsselt in old.nos,
// die Liste des Geschäfts (Marke, Modell, Farbe) in nos.enc.json, siehe tools/dauerartikel.mjs. Dazu gilt: ab 50 Stück Bestand wie ein Dauerartikel behandeln. Hosen sind immer ausgenommen.
const nos = Array.isArray(old.nos) ? old.nos.map(String) : [];
argv.forEach((a, i) => { if (argv[i - 1] === '--nos') a.split(',').map((x) => x.trim()).filter(Boolean).forEach((x) => { if (!nos.includes(x)) nos.push(x); }); });
const nk = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
let nosListe = null;
try { nosListe = pruefeListe(await decryptBlob(JSON.parse(fs.readFileSync(path.join(ROOT, 'nos.enc.json'), 'utf8')), priv)); }
catch (e) { warnungen.push('Die Liste der Dauerartikel konnte nicht gelesen werden (' + e.message + '). Bitte prüfen, ob ein Dauerartikel auf dem Screen steht.'); }
// Der gespeicherte Farbname hilft, wenn im Export nur eine Farbnummer steht.
const nosStatus = (r) => dauerartikel({ ...r, color: [r.color, exOf(r).farbe].filter(Boolean).join(' ') }, nosListe);
const isNos = (r) => !istHose(r) && (nosStatus(r) === 'ja' || /\bnos\b/i.test(r.artNo) || (r.stock != null && r._gesamt >= 50) || nos.some((n) => { const k = nk(n); return k && (nk(r.artNo) === k || nk(r.brand + r.artNo).includes(k) || nk(r.artNo).startsWith(k)); }));
const nosUnklar = (r) => !isNos(r) && nosStatus(r) === 'unklar';
const hist = (old.history || []).filter((h) => h && h.week !== weekId);
const lastShown = (id) => Math.min(...hist.filter((h) => [h.hot, h.radar].some((x) => x && String(x.id) === id)).map((h) => wkDiff(weekId, h.week)).filter((d) => d > 0), Infinity);
const paused = (r) => lastShown(rid(r)) <= 6;
// Sind alle Kandidaten in der 6-Wochen-Pause, kommt der, der am längsten nicht dran war. Sonst bliebe der Screen stehen.
const pick = (l) => l.find((r) => !paused(r)) || l.slice().sort((a, b) => lastShown(rid(b)) - lastShown(rid(a)))[0] || null;

// Läufer: echte Verkäufe mit Umsatz (keine Gratis-Abgaben), ohne Dauerartikel, Socken und Accessoires
const bestAll = list.filter((r) => r.sold > 0 && r._rev > 0).sort((a, b) => b.sold - a.sold || (b.revenue || 0) - (a.revenue || 0));
// Ohne einen einzigen Verkauf mit Umsatz ist es die falsche Liste (z. B. nur Bestand). Dann bleibt alles auf der alten Woche, auch der Team-Bereich.
if (!bestAll.length) throw new Error('In der Liste steht kein einziger Verkauf mit Umsatz. Ist es nur die Bestandsliste? Es wurde nichts gespeichert.');
const nosOut = bestAll.filter(isNos), bestF = bestAll.filter((r) => !isNos(r) && !istAccessoire(r));
const best = bestF.slice(0, 3);
// Ausverkaufte Serien nie als Hottest: der Kunde soll das Teil anprobieren können.
const inStock = (r) => (!bestand && map.stock == null) || r.stock == null || (r.stock > 0 && (!r.sizes || r.sizes.available.length > 0));
const NOT_MATCH = /kids|kinder|\bb\+k\b|home/i;
// Anzüge nie als Hottest oder Hidden Gem. In den Listen für das Team bleiben sie.
const hotL = bestF.filter((r) => inStock(r) && !istAnzug(r) && !NOT_MATCH.test(r.brand + ' ' + r.category));
// Vielleicht ein Dauerartikel: nur nehmen, wenn es sonst keinen Läufer gibt.
const hot = pick(hotL.filter((r) => !nosUnklar(r))) || pick(hotL);
if (hot && paused(hot)) warnungen.push('Alle Läufer waren in den letzten 6 Wochen schon dran, einer wiederholt sich.');

const unklarVor = hot ? hotL.slice(0, hotL.indexOf(hot)).filter((r) => nosUnklar(r) && !paused(r)) : [];
if (unklarVor.length) warnungen.push('Übersprungen, weil es Dauerartikel sein könnten: ' + unklarVor.slice(0, 5).map((r) => `${r.brand} ${titleOf(r)} (${rid(r)})`).join(', ') + '. Bitte im Laden klären.');

// Penner: Bestand da, kaum verkauft, nicht neu eingetroffen. Enthält die Datei nur verkaufte Artikel,
// sind das die langsamsten Teile mit dem meisten Bestand.
const bestIds = [...best, hot].filter(Boolean).map(rid), fresh = we - 14 * 864e5;
const cand = list.filter((r) => r.stock > 0 && !bestIds.includes(rid(r)) && !isNos(r) && !(r._in != null && r._in > fresh) && (fullStock || bestand || r._rev > 0));
// Mit Bestandslisten sind auch die nicht verkauften Teile bekannt: Penner = seit 8 Wochen in keiner Filiale verkauft.
let slow = bestand ? cand.filter((r) => r.sold <= 0 && !(r._ls > we - 56 * 864e5)) : cand.filter((r) => r.sold <= 1);
if (!slow.length) slow = cand.slice().sort((a, b) => (a.sellThrough || 0) - (b.sellThrough || 0)).slice(0, 10);
// Gebundenes Geld: Bestand x EK, ohne EK Bestand x Verkaufspreis. Kinder- und Wohnartikel nicht als Hidden Gem.
const bound = (r) => (r.stockValue != null ? r.stockValue : (r.stock || 0) * (r.price || 0));
const pen = slow.filter((r) => !NOT_MATCH.test(r.brand + ' ' + r.category)).sort((a, b) => bound(b) - bound(a));
const radL = pen.filter((r) => inStock(r) && !istAnzug(r)), radFrei = radL.filter((r) => !nosUnklar(r) && !paused(r));
const radWunsch = optVal('--radar'), rad = radWunsch ? radL.find((r) => rid(r) === radWunsch) : pick(radL.filter((r) => !nosUnklar(r))) || pick(radL);
if (argv.includes('--radar') && !rad) throw new Error('--radar: "' + (radWunsch || '') + '" ist kein Penner mit Bestand in dieser Liste oder ein Anzug. Es wurde nichts gespeichert.');
if (rad && paused(rad)) warnungen.push('Alle Hidden Gems waren in den letzten 6 Wochen schon dran, eines wiederholt sich.');
for (const r of [hot, rad]) if (r && nosUnklar(r)) warnungen.push(`${r.brand} ${titleOf(r)} (${rid(r)}) könnte ein Dauerartikel sein. Bitte im Laden klären.`);
if (!hot || !rad) warnungen.push('Kein passender Artikel für ' + (!hot ? 'The Hottest' : 'Under the Radar') + ' gefunden. Der Screen bleibt auf der alten Woche.');
const penShown = pen.slice(0, 3); if (rad && !penShown.some((r) => rid(r) === rid(rad))) penShown[Math.min(2, penShown.length)] = rad;
const bestShown = best.slice(); if (hot && !bestShown.some((r) => rid(r) === rid(hot))) bestShown[Math.min(2, bestShown.length)] = hot;
bestShown.forEach((r) => { if (r.stock != null && r.stock <= 3) r.note = 'fast ausverkauft, nachbestellen prüfen'; });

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
function matchCands(main) {
  if (!main) return [];
  const want = GOES[groupOf(main)] || GOES.sonst, per = {};
  return list.filter((r) => rid(r) !== rid(main) && r.stock > 0 && (!r.sizes || r.sizes.available.length > 0) && !NOT_MATCH.test(r.brand + ' ' + r.category) && want.includes(groupOf(r)))
    .sort((a, b) => want.indexOf(groupOf(a)) - want.indexOf(groupOf(b)) || (b.brand === main.brand) - (a.brand === main.brand) || b.sold - a.sold)
    .filter((r) => { const g = groupOf(r); per[g] = (per[g] || 0) + 1; return per[g] <= 3; }).slice(0, 10)
    .map((r) => ({ id: rid(r), brand: r.brand, warengruppe: r.category, farbe: r.color, price: r.price, stock: r.stock }));
}
const pickInfo = (r) => r && { id: rid(r), name: titleOf(r),  brand: r.brand, category: r.category, color: r.color, price: r.price, sold: r.sold, stock: r.stock, letzterVerkauf: r.lastSale || '', groessen: r.sizes ? r.sizes.available : [],
  ...(r._cols && r._cols.length > 1 ? { farben: r._cols.map((c) => ({ farbe: c.farbe, sold: c.sold, stock: c.stock })) } : {}),
  gespeichert: ['name', 'farbe', 'text', 'bild', 'passt'].filter((k) => { const v = exOf(r)[k]; return Array.isArray(v) ? v.length : v; }) };
if (onlyPick) {
  console.log(JSON.stringify({ woche: weekId, spalten: Object.fromEntries(Object.entries(map).map(([k, v]) => [k, headers[v]])), artikel: list.length, ausgefiltert: skipped, nurVerkaufte: onlySold, bestandAus: listen.map((f) => path.basename(f)), warnungen, dauerartikelAussortiert: nosOut.slice(0, 5).map(pickInfo),
    dauerartikelUnklar: bestF.filter(nosUnklar).slice(0, 10).map(pickInfo),
    laeufer: best.map(pickInfo), penner: penShown.map(pickInfo), screen: { hottest: pickInfo(hot), radar: pickInfo(rad) },
    radarKandidaten: radFrei.slice(0, 8).map(pickInfo),
    passtKandidaten: { [hot ? rid(hot) : '-']: matchCands(hot), [rad ? rid(rad) : '-']: matchCands(rad) } }, null, 2));
  process.exit(0);
}
if (!process.env.AMMODO_SCHREIBCODE) throw new Error('AMMODO_SCHREIBCODE fehlt.');
for (const r of [...bestShown, ...penShown]) if (exOf(r).bild) r.image = exOf(r).bild;

const label = (r) => r.brand + ' ' + titleOf(r);
const focus = [], actions = [];
for (const r of bestShown) {
  if (!r.note || focus.length >= 2) continue;
  focus.push(`${label(r)}: ${r.sizes && r.sizes.available.length ? 'nur noch ' + r.sizes.available.join(', ') + ' da' : 'nur noch ' + r.stock + ' Stück da'}, bei passenden Kunden aktiv anbieten`);
  actions.push(`${label(r)} nachbestellen prüfen`);
}
if (rad) { focus.push(`${label(rad)}${colourName(rad) ? ' in ' + colourName(rad) : ''} ist unser Hidden Gem: Kunden aktiv zeigen`); actions.push(`${label(rad)} sichtbarer platzieren`); }
if (hot && focus.length < 3) focus.push(`${label(hot)} läuft am besten, Größen im Blick behalten`);
const total = list.reduce((s, r) => s + r.sold, 0);
const w = { id: weekId, from: fmtD(ws), to: fmtD(ws + 5 * 864e5), store: 'Sagmeister der Mann', demo: false, source: 'Advarics-Wochenexport ' + path.basename(file), updated: fmtD(todayUTC()),
  nurVerkaufte: onlySold, bestseller: bestShown, penner: penShown, focus: focus.slice(0, 3), actions: actions.slice(0, 3),
  fazit: `Automatisch aus dem Export berechnet: ${list.filter((r) => r.sold > 0).length} verkaufte Artikel, ${total} Stück verkauft in der ${weekLabel(weekId)}.` + (hot ? ` Bester Läufer: ${label(hot)} mit ${hot.sold} Stück.` : '') + (onlySold && !bestand ? ' Hinweis: Der Export enthält nur verkaufte Artikel, die Penner sind daher die langsamsten verkauften Teile.' : '') };
if (hot && rad) hist.push({ week: weekId, hot: { id: rid(hot), name: label(hot) }, radar: { id: rid(rad), name: label(rad) } });
hist.sort((a, b) => String(b.week).localeCompare(String(a.week)));
const weeks = (old.weeks || []).filter((x) => x.id !== weekId && !x.demo); weeks.push(w); weeks.sort((a, b) => String(b.id).localeCompare(String(a.id)));
const adminData = { extras, storeName, nos, anfragenCode: old.anfragenCode || '', screen: { week: weekId, hot: hot ? rid(hot) : '', radar: rad ? rid(rad) : '' }, history: hist.slice(0, 40), weeks: weeks.slice(0, 12), requests: null };
const byId = Object.fromEntries(list.map((r) => [rid(r), r]));
const teamData = teamOf(w, adminData.screen);
const screenData = hot && rad ? screenOf(w, hot, rad, (id) => byId[id]) : null;
list.forEach((r) => { delete r._in; delete r._rev; delete r._ls; delete r._cols; delete r._gesamt; });

await sbSave('admin', await encryptFor(adminData, pub));
await sbSave('team', await encryptFor(teamData, pub));
if (screenData) await sbSave('screen', screenData);
console.log(JSON.stringify({ gespeichert: weekLabel(weekId), hottest: pickInfo(hot), radar: pickInfo(rad), warnungen }, null, 2));

// ---------- Was Team-Bereich und Screen bekommen ----------
function teamOf(w, screen) {
  const colour = (r) => { const n = exOf(r).farbe; return n ? n + (r.color && r.color !== n ? ' (' + r.color + ')' : '') : r.color || ''; };
  const row = (r) => ({ artNo: r.artNo, name: titleOf(r), brand: r.brand, color: colour(r), category: r.category, sold: r.sold, stock: r.stock, sizes: r.sizes || null, filialen: r.filialen || null, since: r.since || '', note: r.note || '' });
  return { anfragenCode: old.anfragenCode || '', id: w.id, from: w.from, to: w.to, demo: false, updated: w.updated, nurVerkaufte: !!w.nurVerkaufte, focus: w.focus, bestseller: w.bestseller.map(row), penner: w.penner.map(row), screen };
}
// passt-Einträge: { art: "<ID>", name: "Chino in Grau", bild: "https://..." } -> Marke/Preis aus dem Export; nur was noch auf Lager ist.
function screenOf(w, hot, rad, find) {
  const passt = (r) => (exOf(r).passt || []).map((m) => {
    const src = m.art ? find(m.art) : null; if (m.art && (!src || !(src.stock > 0))) return null;
    return { name: m.name || (src && titleOf(src)) || '', brand: m.brand || (src && src.brand) || '', price: m.price ?? (src && src.price) ?? null, image: m.bild || m.image || '' };
  }).filter((m) => m && m.name).slice(0, 4);
  const item = (r, sec) => ({ id: rid(r), name: titleOf(r), brand: r.brand || '', category: colourName(r), price: r.price ?? null, image: exOf(r).bild || '', story: exOf(r).text || '', matches: passt(r),
    // partial: der Export kennt nur verkaufte Größen, der Screen bietet dann auch "Andere Größe" an
    variants: { label: 'Größe', all: r.sizes ? r.sizes.all : [], available: r.sizes ? r.sizes.available : [], partial: !!w.nurVerkaufte },
    signal: sec === 'hot' ? { type: 'sold', sold: r.sold, weeks: 1 } : { type: 'none' } });
  return { meta: { demo: false, updated: weekLabel(w.id), store: storeName }, hottest: [item(hot, 'hot')], radar: [item(rad, 'radar')] };
}
// Laufende Woche neu ausgeben, ohne Excel: für Korrekturen an Bild, Name, Farbe, Text.
async function patchWeek() {
  const w = (old.weeks || [])[0], sc = old.screen || {}; if (!w || sc.week !== w.id) throw new Error('Es gibt noch keine gespeicherte Woche.');
  if (w.nurVerkaufte == null) w.nurVerkaufte = /nur verkaufte Artikel/.test(w.fazit || '');
  const rows = [...w.bestseller, ...w.penner], find = (id) => rows.find((r) => rid(r) === id), hot = find(sc.hot), rad = find(sc.radar);
  if (!hot || !rad) throw new Error('Die Artikel der Woche fehlen in den gespeicherten Daten.');
  for (const r of rows) if (exOf(r).bild) r.image = exOf(r).bild;
  // "passt"-Teile, die nicht unter den Top 3 sind: Marke und Preis vom aktuellen Screen übernehmen
  const now = await sbRow('screen').catch(() => null), shown = now ? [...now.hottest, ...now.radar].flatMap((x) => x.matches || []) : [];
  const missing = [];
  const lookup = (id) => { const r = find(id); if (r) return r; const e = [hot, rad].flatMap((x) => exOf(x).passt || []).find((m) => m.art === id), m = e && shown.find((x) => x.name === e.name); if (!m) { missing.push(id); return null; } return { artNo: id, name: m.name, brand: m.brand, price: m.price, stock: 1 }; };
  w.focus = (w.focus || []).map((f) => f.startsWith(rad.brand + ' ') && /Hidden Gem/.test(f) ? `${rad.brand} ${titleOf(rad)}${colourName(rad) ? ' in ' + colourName(rad) : ''} ist unser Hidden Gem: Kunden aktiv zeigen` : f.replace(hot.brand + ' ' + hot.name, hot.brand + ' ' + titleOf(hot)));
  const screenData = screenOf(w, hot, rad, lookup), teamData = teamOf(w, sc);
  if (onlyPick) { console.log(JSON.stringify({ vorschau: weekLabel(w.id), screen: screenData, focus: w.focus, fehlt: missing }, null, 2)); return; }
  if (!process.env.AMMODO_SCHREIBCODE) throw new Error('AMMODO_SCHREIBCODE fehlt.');
  await sbSave('admin', await encryptFor({ ...old, extras, storeName }, pub));
  await sbSave('team', await encryptFor(teamData, pub));
  await sbSave('screen', screenData);
  console.log(JSON.stringify({ nachgetragen: weekLabel(w.id), hottest: titleOf(hot), radar: titleOf(rad), fehlt: missing }, null, 2));
}
