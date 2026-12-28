// Ammodo Social Media: macht aus der laufenden Woche einen fertigen Instagram-Entwurf zum Wischen (Intro, The Hottest, Hidden Gem) samt Text.
// Veröffentlicht nichts. Liest nur die öffentlichen Screen-Daten, braucht keine Codes.
//
//   NODE_USE_ENV_PROXY=1 node tools/social.mjs <ausgabeordner> [--intro schrift|teil] [--daten datei.json]
//
// Braucht Playwright mit Chromium (in Claude Code vorinstalliert). Ergebnis: <woche>-1-intro-….jpg, <woche>-2-the-hottest.jpg,
// <woche>-3-hidden-gem.jpg (alle 1080×1350) und <woche>-text.txt. Instagram nimmt über die Schnittstelle nur JPEG.
// Ohne --intro entstehen beide Intros zum Vergleichen. Ohne sicheres Produktfoto fehlt das Teil, dann gibt es auch kein Intro.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SB = 'https://bsxckavgvethfgkivbli.supabase.co/rest/v1/ammodo_daten?store=eq.sagmeister&art=eq.screen&select=inhalt';
const SB_KEY = 'sb_publishable_gE14Y4XTGvDb14Cz6lFT5g_TMYfKztQ';
const HAUS = 'Sagmeister Der Mann', TAG = '#sagmeisterdermann';
const TEILE = {
  hottest: { datei: '2-the-hottest', titel: 'The <em>Hottest</em>', klar: 'The Hottest', sub: 'Unser angesagtester Artikel.' },
  radar: { datei: '3-hidden-gem', titel: 'Under the <em>Radar</em>', klar: 'Hidden Gem', sub: 'Zu gut zum Übersehen.' },
};
const [BREIT, HOCH] = [1080, 1350];
const INTROS = ['schrift', 'teil'];

const args = process.argv.slice(2), opt = (n) => { const i = args.indexOf(n); return i > -1 ? args[i + 1] : ''; };
const ziel = args.find((a, i) => !a.startsWith('--') && !['--daten', '--intro'].includes(args[i - 1]));
if (!ziel) { console.error('Ausgabeordner fehlt.'); process.exit(1); }
const intros = opt('--intro') ? [opt('--intro')] : INTROS;
if (!intros.every((x) => INTROS.includes(x))) { console.error('--intro kennt nur: ' + INTROS.join(', ')); process.exit(1); }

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

function text(teile) {
  const block = ({ art, it }) => {
    const a = absaetze(it.story), t = TEILE[art];
    return `${t.klar}: ${it.name} von ${it.brand}${it.category ? ` in ${it.category}` : ''}${it.price != null ? `, ${euro(it.price)}` : ''}.\n` + (a[0]?.length < 80 && a[1] ? a[0] + ' ' + a[1] : a[0] || t.sub);
  };
  return [...teile.map(block), `Zum Anprobieren bei ${HAUS}.`,
    [...new Set([TAG, ...teile.map((x) => tag(x.it.brand)), '#herrenmode', '#vorarlberg'])].join(' ')].join('\n\n') + '\n';
}

const DUNKEL = "background: var(--petrol) url('/bilder/nebel-dunkel-hoch.webp') center / cover; color: var(--weiss);";
const HELL = "background: var(--hauch) url('/bilder/nebel-hell-quer.webp') center / cover; color: var(--tiefe);";
const seite = (flaeche, css, inhalt) => `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/styles.css"><style>
  html, body { height: 100%; font-size: 20px; }
  .p { position: relative; height: 100%; overflow: hidden; display: flex; flex-direction: column; padding: 60px; ${flaeche} }
  .p .duo { position: relative; z-index: 1; font-size: 29px; opacity: .8; align-self: flex-end; }
  h2 { letter-spacing: -.045em; margin: 0; }
  ${css}</style><div class="p">${DUO}${inhalt}</div>`;

function teilSeite({ art, it }) {
  const t = TEILE[art], hot = art === 'hottest';
  return seite(hot ? DUNKEL : HELL, `
  h2 { font-size: 118px; line-height: 1; margin-top: 34px; white-space: nowrap; }
  .bild { position: relative; flex: 1; min-height: 0; margin: 38px 0 40px; background: #fff; border-radius: 36px; overflow: hidden; }
  .foto { position: absolute; inset: 20px; width: calc(100% - 40px); height: calc(100% - 40px); object-fit: contain; }
  .bild .gem { position: absolute; top: 30px; right: 30px; font-size: 32px; }
  .hook { margin: 0; font-size: 46px; font-weight: 350; line-height: 1.25; letter-spacing: -.015em; text-wrap: balance; }
  .zeile { margin: 20px 0 0; font-size: 33px; line-height: 1.35; font-variant-numeric: lining-nums tabular-nums; }`, `
  <h2>${t.titel}</h2>
  <div class="bild"><img class="foto" src="/foto">${hot ? '' : '<span class="gem">Hidden Gem</span>'}</div>
  <p class="hook">${esc(hookOf(it) || t.sub)}</p>
  <p class="zeile">${esc(it.name)} von ${esc(it.brand)}${it.price != null ? ' · ' + esc(euro(it.price)) : ''}</p>`);
}

const PFEIL = '<svg class="pfeil" viewBox="0 0 48 24" aria-hidden="true"><path d="M1 12h45M36 2l10 10-10 10"/></svg>';
function introSeite(variante) {
  const css = '.sub { margin: 0; font-size: 46px; font-weight: 350; line-height: 1.3; letter-spacing: -.015em; } .pfeil { width: 96px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }';
  if (variante === 'schrift') return seite(DUNKEL, css + ' h2 { font-size: 224px; line-height: .94; margin: auto 0 0; } .unten { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 90px; }',
    `<h2>Zwei<br>Teile<br><em>der Woche</em></h2><div class="unten"><p class="sub">Ein Bestseller.<br>Ein Hidden Gem.</p>${PFEIL}</div>`);
  // Das Foto hat weißen Grund. Auf der hellen Fläche verschwindet er durch Multiplizieren, das Teil steht frei.
  return seite(HELL, css + ` h2 { position: relative; z-index: 1; font-size: 142px; line-height: .96; margin-top: 44px; } .sub { position: relative; z-index: 1; margin-top: 26px; }
    .foto { position: absolute; left: 50%; top: 560px; width: 1180px; height: auto; transform: translateX(-34%); mix-blend-mode: multiply; }
    .pfeil { position: absolute; left: 60px; bottom: 64px; }`,
    `<h2>Zwei Teile<br><em>der Woche</em></h2><p class="sub">Ein Bestseller. Ein Hidden Gem.</p><img class="foto" src="/foto">${PFEIL}`);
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
  if (opt('--daten')) return JSON.parse(fs.readFileSync(opt('--daten'), 'utf8'));
  const r = await fetch(SB, { headers: { apikey: SB_KEY }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`Datenbank antwortet mit ${r.status}.`);
  return (await r.json())[0]?.inhalt;
}

const d = await daten();
if (!d?.meta?.updated || d.meta.demo) { console.error('Keine echten Wochendaten, es wird nichts erzeugt.'); process.exit(1); }
const woche = d.meta.updated.toLowerCase().replace(/[^a-z0-9]+/g, '-');
fs.mkdirSync(ziel, { recursive: true });

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch(), bilder = [], warnungen = [], teile = [];

async function rendern(name, html, f) {
  const page = await browser.newPage({ viewport: { width: BREIT, height: HOCH } });
  await page.route('**/*', (r) => {
    const p = new URL(r.request().url()).pathname;
    if (p === '/') return r.fulfill({ contentType: 'text/html', body: html });
    if (p === '/foto') return r.fulfill(f);
    const datei = path.join(ROOT, path.normalize(p));
    return fs.existsSync(datei) ? r.fulfill({ path: datei }) : r.abort();
  });
  await page.goto('http://ammodo.test/');
  await page.evaluate(`(async function () {
    ${ausApp('weissRechnen')}
    await document.fonts.ready;
    var im = document.querySelector('img.foto'); if (!im) return;
    await im.decode();
    var c = weissRechnen(im); if (c) { c.className = 'foto'; im.replaceWith(c); }
  })()`);
  const eng = await page.evaluate(() => [...document.querySelectorAll('h2, .hook, .zeile, .sub')].some((e) => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().bottom > innerHeight - 40));
  if (eng) warnungen.push(`${name}: Text passt nicht ganz ins Bild, bitte ansehen.`);
  const ziel1 = path.join(ziel, `${woche}-${name}.jpg`);
  await page.screenshot({ path: ziel1, type: 'jpeg', quality: 92 });
  bilder.push(ziel1); await page.close();
}

try {
  for (const art of Object.keys(TEILE)) {
    const it = d[art]?.[0], t = TEILE[art];
    if (!it) { warnungen.push(`${t.klar}: kein Teil in dieser Woche.`); continue; }
    const f = it.image ? await foto(it.image) : null;
    if (!f) { warnungen.push(`${t.klar} (${it.name}): kein Produktfoto, darum kein Bild.`); continue; }
    teile.push({ art, it, f });
  }
  if (teile.length === 2) for (const v of intros) await rendern(`1-intro-${v}`, introSeite(v), teile[0].f);
  for (const x of teile) await rendern(TEILE[x.art].datei, teilSeite(x), x.f);
} finally { await browser.close(); }
if (!teile.length) { console.error(warnungen.join('\n')); process.exit(1); }
const textDatei = path.join(ziel, `${woche}-text.txt`);
fs.writeFileSync(textDatei, text(teile));
console.log(JSON.stringify({ woche: d.meta.updated, bilder, text: textDatei, warnungen }, null, 2));
