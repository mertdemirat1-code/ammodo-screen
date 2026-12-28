# Ammodo In-Store

Zeigt jede Woche einen Läufer („The Hottest“) und ein Hidden Gem („Under the Radar“).

| Ansicht | Adresse |
| --- | --- |
| Tablets in den Kojen | `/ammodo-screen/` |
| Schaufenster (Fernseher, Querformat) | `/ammodo-screen/#schaufenster` |
| Team-Bereich (mit Anmeldung) | `/ammodo-screen/#team` |
| Handy-Seite aus dem QR-Code | `/ammodo-screen/?s=fenster#teil=<Artikel-ID>` |

**Wichtig:** Dieses Repository ist öffentlich. Hier kommen nie Einkaufspreise, Umsätze, Lagerwerte, Codes, Kundendaten oder Excel-Dateien hinein.

## Dateien

- `index.html`: Aufbau der Seite, `styles.css`: Aussehen, `app.js`: Verhalten
- `fonts/` und `bilder/`: Schriften (Geist, Newsreader kursiv) und die Struktur-Hintergründe der Markenrichtung „Nebel“. Farben und Abstände stehen als Variablen ganz oben in `styles.css`.
- `version.json`: aktuelle Version. Tablets und Schaufenster prüfen sie alle 10 Minuten und laden sich neu, wenn niemand davor steht.
- `sortiment.json`: Ersatz, falls ein Gerät beim allerersten Start die Datenbank nicht erreicht
- `team-keys.json`, `team.enc.json`, `admin.enc.json`: verschlüsselte Logins und Ersatzdaten
- `nos.enc.json`: verschlüsselte Liste der Dauerartikel (Never out of Stock), sie kommen nie auf den Screen (Anzüge kommen generell nie auf den Screen, Socken und Accessoires sind nie Bestseller, Hosen nie Dauerartikel)
- `sql/`: Einrichtung der Datenbank (wird im Supabase SQL Editor ausgeführt)
- `tools/`: Wochenimport, Verschlüsselung, Versionsnummer

## Etwas ändern

1. Datei ändern
2. `node --check app.js`
3. `node tools/version.mjs` (neue Versionsnummer, sonst bleiben die Geräte auf der alten Seite)
4. Auf 1280×800 (Tablet), 1600×900 (Schaufenster) und 390×844 (Handy) ansehen, dann pushen

Produktfotos: Einfarbige Hintergründe rechnet `app.js` (`fotoWeiss`) im Browser weiß. Das geht nur, wenn der Bildserver es erlaubt (Header `access-control-allow-origin`), sonst bleibt das Foto, wie es ist.

Kurze Beschreibung im Schaufenster: die erste Stelle im Text mit höchstens 80 Zeichen (`hookOf`).

Öffnungszeiten, Feiertage, Telefonnummer und Datenschutz-Link stehen in `app.js` bei `SHOP`.

## Wochenimport

Läuft montags automatisch. Von Hand (braucht `AMMODO_AUTO` und `AMMODO_SCHREIBCODE`):

```
npm install --no-save xlsx@0.18.5
node tools/wochenimport.mjs export.xlsx --auswahl              # nur ansehen
node tools/wochenimport.mjs export.xlsx --extras extras.json   # speichern
node tools/wochenimport.mjs --nachtragen --extras extras.json  # Bild, Name oder Text der laufenden Woche ändern, ohne Excel
```

Alle drei Anhänge der Montagsmail in denselben Ordner legen: Aus dem Wochenexport kommen nur die Verkäufe (sein „End Best. Me.“ zählt die Tagesendbestände zusammen), der echte Bestand kommt aus „Hot-Items-Bestand“ und „Hidden-Gems-Bestand“. Fehlen beide, bricht der Import ab. Auf dem Screen zählt nur der Bestand von Bregenz (BR).

Dauerartikel ändern (Aufbau steht in `tools/dauerartikel.mjs`, die lesbare Liste nie hochladen):

```
node tools/team-crypto.mjs encrypt team-keys.json dauerartikel.json nos.enc.json
```

## Social Media

Macht aus der laufenden Woche einen Entwurf für Instagram zum Wischen: Intro, The Hottest, Hidden Gem und ein gemeinsamer Text. Veröffentlicht nichts, braucht keine Codes.

```
NODE_USE_ENV_PROXY=1 node tools/social.mjs <ausgabeordner>
```

Fehlt bei einem Teil das Produktfoto, entsteht nur das Bild des anderen, ohne Intro. Lässt sich ein sehr helles Teil nicht freistellen, zeigt das Intro beide auf weißen Karten und meldet es.

Schriften: Geist (`fonts/geist-LICENSE.txt`) und Newsreader (`fonts/OFL.txt`), beide SIL Open Font License. QR-Code: qrcode-generator (MIT).
