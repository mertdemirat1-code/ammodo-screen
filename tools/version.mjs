// Nach jeder Änderung an index.html, app.js, geschaefte.js oder styles.css einmal ausführen: node tools/version.mjs
// Setzt eine neue Versionsnummer, damit Tablets und Schaufenster die neue Seite von selbst laden (alle 10 Minuten wird geprüft).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const v = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
const f = root + 'index.html';
fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/((?:app\.js|geschaefte\.js|styles\.css)\?v=)[^"]+/g, '$1' + v));
fs.writeFileSync(root + 'version.json', JSON.stringify({ v }) + '\n');
console.log('Version ' + v);
