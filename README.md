# Ammodo In-Store Screen

Kunden-Screen für Tablets und Schaufenster: zeigt jede Woche einen Läufer („The Hottest“) und ein Hidden Gem („Under the Radar“).

- `index.html`: der Screen
- `fonts/` und `bilder/`: Schriften (Geist, Newsreader kursiv) und die Struktur-Hintergründe der Markenrichtung „Nebel“. Farben und Abstände stehen als Variablen ganz oben in `index.html`.
- `sortiment.json`: die Artikel der Woche. Der Screen lädt die Datei alle 10 Minuten neu.

**Präsentationsmodus fürs Schaufenster:** `#praesentation` an die Adresse hängen.

**Wichtig:** Dieses Repository ist öffentlich. In `sortiment.json` gehört nur, was Kunden im Laden sowieso sehen: Name, Marke, Preis, Größen, Beschreibung. Keine Einkaufspreise, Umsätze oder Lagerwerte.

## Team-Bereich (mit Anmeldung)

Über Zahnrad → „Team-Bereich“ oder `#team` an der Adresse. Zeigt dem Personal Läufer, Penner, knappe Größen und den Fokus der Woche.

- `team.enc.json`: die Team-Daten, **verschlüsselt**. Ohne Name und Passwort nicht lesbar.
- `admin.enc.json`: das Analytics-Dashboard (`#dashboard`), ebenfalls verschlüsselt, gleicher Login.
- `team-keys.json`: pro Login der Schlüssel, geschützt durch das jeweilige Passwort.
- Neue Woche verschlüsseln (braucht kein Passwort): `node tools/team-crypto.mjs encrypt team-keys.json team.json team.enc.json` (Dashboard: `admin.json admin.enc.json`)
- Die unverschlüsselten `team.json` und `admin.json` kommen **nie** ins Repository.

## Wöchentlicher Import (admin)

Im Analytics-Dashboard mit **admin** anmelden, dann die CSV/Excel aus Advarics in die Box „Advarics-Export übernehmen“ ziehen. Die Seite rechnet alles im Browser, verschlüsselt Team- und Dashboard-Daten und speichert sie in Supabase (Tabelle `ammodo_daten`). Der Screen liest seine zwei Artikel ebenfalls von dort. `sortiment.json`, `team.enc.json` und `admin.enc.json` sind nur noch Ersatz, falls Supabase nicht erreichbar ist.

- `admin-keys.json` / `admin-secrets.enc.json`: Tresor nur für admin, enthält den Schreibcode für Supabase.
