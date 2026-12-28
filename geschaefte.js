/* Ein Datenblatt je Geschäft. Welches gilt, steht in der Adresse: ohne Angabe Sagmeister, mit ?g=vips Vips.
   Nichts Geheimes hier eintragen, die Datei ist öffentlich.
   vorschau: true  -> nur Beispielteile aus "daten", nichts wird gelesen oder gesendet, kein echter Team-Bereich.
   filiale         -> der Team-Bereich zeigt Bestand und Größen dieser Filiale, andere Filialen daneben.
   logo            -> null: das Logo aus index.html bleibt, sonst ein SVG ohne Hintergrund; name = Name dazu für Vorleseprogramme.
   hours           -> Minuten seit Mitternacht [auf, letzter Termin], letzter Termin 30 Minuten vor Ladenschluss.
                      null = noch unbekannt: kein Termin-Knopf und nie der Spruch „geschlossen“. */
window.AMMODO_GESCHAEFTE = {
  sagmeister: {
    logo: null, daten: 'sortiment.json', vorschau: false,
    sprache: 'de-AT', waehrung: 'EUR',
    // Bregenz laut sagmeister.at (Stand 12/2026): Mo-Fr 9.30-18, Sa 9.30-17, So zu. Heiligabend und Silvester früher zu.
    tel: '+43 5574 43 190', privacy: 'https://sagmeister.at/dsgvo',
    hours: { 1: [570, 1050], 2: [570, 1050], 3: [570, 1050], 4: [570, 1050], 5: [570, 1050], 6: [570, 990] },
    special: { '12-24': [570, 750], '12-31': [570, 750] },
    feiertage: ['01-01', '01-06', '05-01', '08-15', '10-26', '11-01', '12-08', '12-25', '12-26'],
    nachOstern: [1, 39, 50, 60],
    spruchRadar: 'Das trägt in Vorarlberg<br>noch fast keiner.'
  },
  // Gleiche Marke wie Bregenz, eigener Bestand. filiale = Name der Filiale in der Wochenliste.
  feldkirch: {
    logo: null, daten: 'vorschau-feldkirch.json', vorschau: true, filiale: 'Feldkirch', tablets: false,
    sprache: 'de-AT', waehrung: 'EUR',
    // Telefon und Öffnungszeiten von Feldkirch fehlen noch.
    tel: '', privacy: 'https://sagmeister.at/dsgvo', hours: null, special: {}, feiertage: [], nachOstern: [],
    spruchRadar: 'Das trägt in Vorarlberg<br>noch fast keiner.'
  },
  vips: {
    name: 'Vips Mens Fashion',
    // Nachgezeichnet nach einem Bildschirmfoto (28.12.2026), bis die Originaldatei da ist
    logo: '<svg viewBox="48.7 235.8 196.1 51.7" aria-hidden="true"><path d="M48.8 235.8H58.6L80 277.3L101.8 235.8H110.9L84 287.5H76.3ZM119.9 235.8H129V287.5H119.9ZM148.7 235.8H194.3A7 7 0 0 1 201.3 242.8V259.3A8 8 0 0 1 193.3 267.3H157.2V287.5H148.7ZM157.2 242.2V260H190.2A3 3 0 0 0 193.2 257V245.2A3 3 0 0 0 190.2 242.2Z"/><path opacity=".55" d="M201.3 235.8H237.8A7 7 0 0 1 244.8 242.8V250H237.2V242.3H201.3ZM201.3 257.7H237.8A7 7 0 0 1 244.8 264.7V279.5A8 8 0 0 1 236.8 287.5H199.2A8 8 0 0 1 191.2 279.5V272.5H199.2V280.3H237.2V264.8H201.3Z"/></svg>', daten: 'vorschau-vips.json', vorschau: true,
    sprache: 'de-CH', waehrung: 'CHF',
    // Telefon, Datenschutz, Öffnungszeiten und Feiertage kommen von Vips.
    tel: '', privacy: '', hours: null, special: {}, feiertage: [], nachOstern: [],
    spruchRadar: 'Das trägt in Vaduz<br>noch fast keiner.'
  }
};
