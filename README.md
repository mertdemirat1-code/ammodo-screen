# Ammodo In-Store Screen

Kunden-Screen für Tablets und Schaufenster: zeigt jede Woche einen Läufer („The Hottest“) und ein Hidden Gem („Under the Radar“).

- `index.html`: der Screen
- `sortiment.json`: die Artikel der Woche. Der Screen lädt die Datei alle 10 Minuten neu.

**Präsentationsmodus fürs Schaufenster:** `#praesentation` an die Adresse hängen.

**Wichtig:** Dieses Repository ist öffentlich. In `sortiment.json` gehört nur, was Kunden im Laden sowieso sehen: Name, Marke, Preis, Größen, Beschreibung. Keine Einkaufspreise, Umsätze oder Lagerwerte.

## Team-Bereich (mit Anmeldung)

Über Zahnrad → „Team-Bereich“ oder `#team` an der Adresse. Zeigt dem Personal Läufer, Penner, knappe Größen und den Fokus der Woche.

- `team.enc.json`: die Team-Daten, **verschlüsselt**. Ohne Name und Passwort nicht lesbar.
- `team-keys.json`: pro Login der Schlüssel, geschützt durch das jeweilige Passwort.
- Neue Woche verschlüsseln (braucht kein Passwort): `node tools/team-crypto.mjs encrypt team.json`
- Die unverschlüsselte `team.json` kommt **nie** ins Repository.
