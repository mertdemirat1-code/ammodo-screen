// Verschlüsselt die Team-Daten für den Team-Bereich.
//   node tools/team-crypto.mjs init name=passwort [name=passwort ...]   (einmalig: Schlüssel + Logins anlegen)
//   node tools/team-crypto.mjs encrypt pfad/zu/team.json               (jede Woche: team.enc.json neu schreiben)
// Zum Verschlüsseln reicht der öffentliche Schlüssel in team-keys.json, kein Passwort nötig.
// Lesen kann nur, wer einen Namen und das passende Passwort kennt.
import { webcrypto as c } from 'node:crypto';
import fs from 'node:fs';
const s = c.subtle, ITER = 310000;
const b64 = (u) => Buffer.from(u).toString('base64');
const rnd = (n) => c.getRandomValues(new Uint8Array(n));
const EC = { name: 'ECDH', namedCurve: 'P-256' };

async function wrap(pkcs8, pw) {
  const salt = rnd(16), iv = rnd(12);
  const base = await s.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  const k = await s.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  return { salt: b64(salt), iv: b64(iv), iter: ITER, key: b64(await s.encrypt({ name: 'AES-GCM', iv }, k, pkcs8)) };
}
const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'init') {
  if (fs.existsSync('team-keys.json')) { console.error('team-keys.json gibt es schon.'); process.exit(1); }
  const kp = await s.generateKey(EC, true, ['deriveKey']);
  const pub = await s.exportKey('jwk', kp.publicKey), p8 = await s.exportKey('pkcs8', kp.privateKey), users = {};
  for (const a of args) { const i = a.indexOf('='); users[a.slice(0, i).trim().toLowerCase()] = await wrap(p8, a.slice(i + 1)); }
  fs.writeFileSync('team-keys.json', JSON.stringify({ v: 1, pub, users }, null, 2) + '\n');
  console.log('Logins angelegt: ' + Object.keys(users).join(', '));
} else if (cmd === 'encrypt') {
  const keys = JSON.parse(fs.readFileSync('team-keys.json', 'utf8'));
  const pub = await s.importKey('jwk', keys.pub, EC, false, []);
  const eph = await s.generateKey(EC, true, ['deriveKey']);
  const k = await s.deriveKey({ name: 'ECDH', public: pub }, eph.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const iv = rnd(12), data = JSON.stringify(JSON.parse(fs.readFileSync(args[0], 'utf8')));
  const ct = await s.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(data));
  fs.writeFileSync('team.enc.json', JSON.stringify({ v: 1, epk: await s.exportKey('jwk', eph.publicKey), iv: b64(iv), ct: b64(ct) }) + '\n');
  console.log('team.enc.json geschrieben.');
} else { console.error('init oder encrypt'); process.exit(1); }
