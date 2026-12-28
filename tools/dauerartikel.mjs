// Dauerartikel (Never out of Stock) erkennen. Die Liste selbst liegt verschlüsselt in nos.enc.json.
//
// Aufbau: { "regeln": [ { "marke": ["..."], "gruppe": "hemd", "modell": ["..."], "farben": ["weiss"], "unklar": true } ], "ausnahmen": ["Art.-Nr."] }
//   marke      ein Name davon muss als ganzes Wort in der Marke stehen
//   gruppe     eine Gruppe aus GRUPPEN
//   modell     optional, ein Wort davon muss in Name, Warengruppe oder Art.-Nr. stehen
//   modellPflicht  ohne erkennbares Modell kein Treffer, auch nicht "unklar"
//   farben     optional, Namen aus FARBEN
//   unklar     die Liste selbst ist hier ungenau: nie sicher aussortieren, nur melden
//   ausnahmen  Artikelnummern, die trotz Treffer keine Dauerartikel sind
//
// Ergebnis je Artikel: 'ja' (alles passt), 'unklar' (Marke und Gruppe passen, Modell oder Farbe nicht erkennbar), 'nein'.
const norm = (s) => String(s ?? '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const hasWord = (text, w) => (' ' + norm(text) + ' ').includes(' ' + norm(w) + ' ');

const GRUPPEN = {
  hemd: /hemd(?!jacke)|shirt formal/, krawatte: /krawatte/, fliege: /fliege|schleife/, tuch: /einsteck|stecktuch|pochette/,
  anzug: /anzug|baukasten/, anzugteil: /sakko|weste|gilet/, sneaker: /sneaker/, schuh: /^(?!.*(sneaker|stiefel|boot|loafer|slipper)).*(schuh|oxford|derby|monk)/,
  guertel: /guertel/, tshirt: /t shirt|tshirt|shirt|kurzarm|langarm/, knopf: /manschette/, socke: /sock|strumpf/,
};
// Reihenfolge zählt: genauere Namen zuerst.
const FARBEN = [
  ['dunkelblau', /dunkelblau|dkl? ?blau|dl ?blau|navy|marine|nachtblau|midnight|dark blue|blu scuro/], ['hellblau', /hellblau|light blue|sky|azzurro|bleu/],
  ['dunkelbraun', /dunkelbraun|dl ?braun|dark brown|testa di moro|t moro/], ['weiss', /weiss|white|bianco/], ['schwarz', /schwarz|black|\bnero\b/],
  ['rosa', /rosa|\brose\b|pink/], ['grau', /grau|grey|gray|grigio|anthra/], ['blau', /blau|blue|\bblu\b/], ['braun', /braun|brown|cognac|marrone/],
  ['andere', /gruen|green|verde|\brot\b|\bred\b|rosso|beige|camel|sand|oliv|khaki|gelb|yellow|bordeaux|orange|lila|violett|creme|ecru|taupe/],
];
// "Blau" allein kann hell oder dunkel sein, "Braun" allein auch dunkelbraun.
const UNGENAU = { blau: ['dunkelblau', 'hellblau'], braun: ['dunkelbraun'], dunkelbraun: [] };
function farbePasst(text, farben) {
  const t = norm(text), f = (FARBEN.find(([, re]) => re.test(t)) || [])[0];
  if (!f) return 'unklar'; // nur eine Farbnummer oder gar nichts
  if (farben.includes(f) || (f === 'dunkelbraun' && farben.includes('braun'))) return 'ja';
  return (UNGENAU[f] || []).some((x) => farben.includes(x)) ? 'unklar' : 'nein';
}

// Hosen sind nie Dauerartikel (Entscheidung Mert, 22.12.2026), auch nicht bei viel Bestand.
export const istHose = (r) => { const t = norm([r.category, r.name].join(' ')); return /\b(\w*(?<!unter)(?<!bade)hosen?|jeans|chinos?)\b/.test(t) && !/hemd|jacke|shirt|anzug(?!hose| ?shose)/.test(t); };

// Socken und Accessoires sind nie Bestseller (Entscheidung Mert, 22.12.2026), auch wenn sie nicht auf der Liste stehen.
// Beim Namen zählt nur der Anfang: "Mantel mit Gürtel" ist kein Gürtel.
const ACC = 'accessoires?|acc|\\w*socken?|\\w*struempfe?|\\w*krawatten?|fliegen?|schleifen?|\\w*tuch|\\w*tuecher|\\w*schals?|\\w*guertel|\\w*handschuhe?|\\w*muetzen?|kappen?|caps?|huete?|hut|manschettenknoe?pfe?|hosentraeger|\\w*taschen?|geldboersen?|schmuck';
const accWort = new RegExp('\\b(' + ACC + ')\\b'), accAnfang = new RegExp('^(' + ACC + ')\\b');
export const istAccessoire = (r) => accWort.test(norm(r.category)) || accAnfang.test(norm(r.name));

// Anzüge kommen nie auf den Screen, auch nicht als Hidden Gem (Entscheidung Mert, 28.12.2026).
// Einzelteile (Anzughose, Anzug-Sakko, Blazer) bleiben möglich, Jogging- oder Schlafanzüge sind keine Anzüge.
const anzugWort = /\b(?!(jogging|trainings|sport|freizeit|haus|schlaf|bade|lauf|ski|schnee|regen|schutz)anz)(\w*anzug|\w*anzuege|smokings?)\b(?! ?(hosen?|sakkos?|westen?|gilets?|jacken?|hemd(en)?|schuhe?|guertel|teile?)\b)/;
export const istAnzug = (r) => anzugWort.test(norm(r.category)) || (anzugWort.exec(norm(r.name)) || { index: -1 }).index === 0;

export function dauerartikel(r, liste) {
  if (!liste || istHose(r)) return 'nein';
  if ((liste.ausnahmen || []).some((a) => norm(a) === norm(r.artNo))) return 'nein';
  let best = 'nein';
  for (const g of liste.regeln || []) {
    if (!g.marke.some((m) => hasWord(r.brand, m))) continue;
    const text = [r.category, r.name].join(' ');
    if (!GRUPPEN[g.gruppe].test(norm(text))) continue;
    const farbe = g.farben ? farbePasst(r.color, g.farben) : 'ja';
    if (farbe === 'nein') continue;
    const modell = !g.modell || g.modell.some((m) => hasWord(text + ' ' + r.artNo, m));
    if (!modell && g.modellPflicht) continue;
    if (farbe === 'ja' && modell && !g.unklar) return 'ja';
    best = 'unklar';
  }
  return best;
}

export function pruefeListe(liste) {
  const farben = FARBEN.map(([f]) => f);
  if (!liste || !Array.isArray(liste.regeln)) throw new Error('"regeln" fehlt.');
  for (const g of liste.regeln) {
    if (!Array.isArray(g.marke) || !g.marke.length) throw new Error('Regel ohne Marke: ' + JSON.stringify(g));
    if (!GRUPPEN[g.gruppe]) throw new Error('Unbekannte Gruppe: ' + g.gruppe);
    for (const f of g.farben || []) if (!farben.includes(f)) throw new Error('Unbekannte Farbe: ' + f);
  }
  return liste;
}
