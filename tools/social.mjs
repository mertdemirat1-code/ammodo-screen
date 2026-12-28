// Ammodo Social Media: macht aus der laufenden Woche fertige Instagram-Entwürfe (Bild für den Feed, Bild für die Story, Text).
// Veröffentlicht nichts. Liest nur die öffentlichen Screen-Daten, braucht keine Codes.
//
//   NODE_USE_ENV_PROXY=1 node tools/social.mjs <ausgabeordner> [--daten datei.json]
//
// Braucht Playwright mit Chromium (in Claude Code vorinstalliert). Ergebnis je Teil: <woche>-<teil>-feed.jpg (1080×1350),
// <woche>-<teil>-story.jpg (1080×1920) und <woche>-<teil>.txt. Instagram nimmt über die Schnittstelle nur JPEG.
// Ohne sicheres Produktfoto entsteht für das Teil kein Entwurf.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SB = 'https://bsxckavgvethfgkivbli.supabase.co/rest/v1/ammodo_daten?store=eq.sagmeister&art=eq.screen&select=inhalt';
const SB_KEY = 'sb_publishable_gE14Y4XTGvDb14Cz6lFT5g_TMYfKztQ';
const HAUS = 'Sagmeister Der Mann', TAG = '#sagmeisterdermann';
// So heißt die Marke öffentlich, wenn Advarics sie anders führt
const MARKE = { 'Christian Weber': 'Weber+Weber' };
const TEILE = {
  hottest: { datei: 'the-hottest', titel: 'The <em>Hottest</em>', klar: 'The Hottest', sub: 'Unser angesagtester Artikel.' },
  radar: { datei: 'hidden-gem', titel: 'Under the <em>Radar</em>', klar: 'Hidden Gem der Woche', sub: 'Zu gut zum Übersehen.' },
};
const FORMATE = { feed: [1080, 1350], story: [1080, 1920] };

const args = process.argv.slice(2), dIdx = args.indexOf('--daten');
const ziel = args.find((a, i) => !a.startsWith('--') && (dIdx < 0 || i !== dIdx + 1));
if (!ziel) { console.error('Ausgabeordner fehlt.'); process.exit(1); }

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (z) => `&#${z.charCodeAt(0)};`);
const euro = (n) => '€\u00a0' + new Intl.NumberFormat('de-AT', { useGrouping: 'always', minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(n).replace(/[\s\u00a0\u202f]/g, '.');
const absaetze = (t) => String(t || '').split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
const tag = (s) => '#' + String(s).toLowerCase().replace(/[^a-z0-9äöüß]/g, '');

// Dieselben Funktionen wie auf dem Screen, damit Aufhänger und Foto dort und hier gleich aussehen
const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'), index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
function ausApp(name) {
  const m = app.match(new RegExp(`^  function ${name}\\([\\s\\S]*?^  }$`, 'm'));
  if (!m) throw new Error(`Funktion ${name} nicht in app.js gefunden.`);
  return m[0];
}
const hookOf = new Function(ausApp('hookOf') + '; return hookOf;')();
const zeichen = index.match(/^<svg width="0"[\s\S]*?<\/svg>/m)?.[0], duo = index.match(/^    <span class="duo">[\s\S]*?^    <\/span>/m)?.[0];
if (!zeichen || !duo) throw new Error('Logos nicht in index.html gefunden.');
const DUO = zeichen + duo;

function text(art, it, marke) {
  const a = absaetze(it.story), t = TEILE[art];
  return [
    a[0], a[1],
    `${t.klar}: ${it.name} von ${marke}${it.category ? ` in ${it.category}` : ''}${it.price != null ? `, ${euro(it.price)}` : ''}.`,
    `Zum Anprobieren bei ${HAUS}.`,
    [TAG, tag(marke), '#herrenmode', '#vorarlberg'].join(' '),
  ].filter(Boolean).join('\n\n');
}

function seite(art, it, marke, format) {
  const t = TEILE[art], hot = art === 'hottest', hook = hookOf(it);
  return `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/styles.css"><style>
  html, body { height: 100%; font-size: 20px; }
  .p { height: 100%; display: flex; flex-direction: column; padding: ${format === 'story' ? '250px 72px 330px' : '60px'}; background: ${hot ? "var(--petrol) url('/bilder/nebel-dunkel-hoch.webp')" : "var(--hauch) url('/bilder/nebel-hell-quer.webp')"} center / cover; color: ${hot ? 'var(--weiss)' : 'var(--tiefe)'}; }
  .p .duo { font-size: 29px; opacity: .8; align-self: flex-end; }
  h2 { font-size: 118px; letter-spacing: -.045em; line-height: 1; margin: 34px 0 0; white-space: nowrap; }
  .bild { position: relative; flex: 1; min-height: 0; margin: 38px 0 40px; background: #fff; border-radius: 36px; overflow: hidden; }
  .bild canvas, .bild img { position: absolute; inset: 20px; width: calc(100% - 40px); height: calc(100% - 40px); object-fit: contain; }
  .bild .gem { position: absolute; top: 30px; right: 30px; font-size: 32px; }
  .hook { margin: 0; font-size: 46px; font-weight: 350; line-height: 1.25; letter-spacing: -.015em; text-wrap: balance; }
  .zeile { margin: 20px 0 0; font-size: 33px; line-height: 1.35; font-variant-numeric: lining-nums tabular-nums; }
  </style><div class="p">${DUO}<h2>${t.titel}</h2>
  <div class="bild"><img src="/foto">${hot ? '' : '<span class="gem">Hidden Gem</span>'}</div>
  <p class="hook">${esc(hook || t.sub)}</p>
  <p class="zeile">${esc(it.name)} von ${esc(marke)}${it.price != null ? ' · ' + esc(euro(it.price)) : ''}</p></div>`;
}

async function foto(url) {
  // Beide bekannten Bildserver liefern auf Wunsch größer als für den Screen gespeichert
  const gross = url.replace(/([?&])wid=\d+&hei=\d+/, '$1wid=1600&hei=2134').replace(/([?&])width=\d+/, '$1width=1600');
  for (const u of new Set([gross, url])) {
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(30000) }), typ = r.headers.get('content-type') || '';
      if (r.ok && typ.startsWith('image/')) return { body: Buffer.from(await r.arrayBuffer()), contentType: typ };
    } catch { /* nächste Größe versuchen */ }
  }
  return null;
}

async function daten() {
  if (dIdx > -1) return JSON.parse(fs.readFileSync(args[dIdx + 1], 'utf8'));
  const r = await fetch(SB, { headers: { apikey: SB_KEY }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`Datenbank antwortet mit ${r.status}.`);
  return (await r.json())[0]?.inhalt;
}

const d = await daten();
if (!d?.meta?.updated || d.meta.demo) { console.error('Keine echten Wochendaten, es wird nichts erzeugt.'); process.exit(1); }
const woche = d.meta.updated.toLowerCase().replace(/[^a-z0-9]+/g, '-');
fs.mkdirSync(ziel, { recursive: true });

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch(), fertig = [], warnungen = [];
try {
  for (const art of Object.keys(TEILE)) {
    const it = d[art]?.[0], t = TEILE[art];
    if (!it) { warnungen.push(`${t.klar}: kein Teil in dieser Woche.`); continue; }
    const f = it.image ? await foto(it.image) : null;
    if (!f) { warnungen.push(`${t.klar} (${it.name}): kein Produktfoto, darum kein Entwurf.`); continue; }
    const marke = MARKE[it.brand] || it.brand, basis = path.join(ziel, `${woche}-${t.datei}`), bilder = [];
    for (const [format, [width, height]] of Object.entries(FORMATE)) {
      const page = await browser.newPage({ viewport: { width, height } });
      await page.route('**/*', (r) => {
        const p = new URL(r.request().url()).pathname;
        if (p === '/') return r.fulfill({ contentType: 'text/html', body: seite(art, it, marke, format) });
        if (p === '/foto') return r.fulfill(f);
        const datei = path.join(ROOT, path.normalize(p));
        return fs.existsSync(datei) ? r.fulfill({ path: datei }) : r.abort();
      });
      await page.goto('http://ammodo.test/');
      await page.evaluate(`(async function () {
        ${ausApp('weissRechnen')}
        await document.fonts.ready;
        var im = document.querySelector('.bild img'); await im.decode();
        var c = weissRechnen(im); if (c) im.replaceWith(c);
      })()`);
      const zuBreit = await page.evaluate(() => [...document.querySelectorAll('h2, .hook, .zeile')].some((e) => e.scrollWidth > e.clientWidth) || document.querySelector('.p').scrollHeight > innerHeight);
      if (zuBreit) warnungen.push(`${t.klar}, ${format}: Text passt nicht ganz ins Bild, bitte ansehen.`);
      await page.screenshot({ path: `${basis}-${format}.jpg`, type: 'jpeg', quality: 92 });
      bilder.push(`${basis}-${format}.jpg`); await page.close();
    }
    fs.writeFileSync(`${basis}.txt`, text(art, it, marke) + '\n');
    fertig.push({ teil: t.klar, artikel: it.name, marke, bilder, text: `${basis}.txt` });
  }
} finally { await browser.close(); }
console.log(JSON.stringify({ woche: d.meta.updated, fertig, warnungen }, null, 2));
if (!fertig.length) process.exit(1);
