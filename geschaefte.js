/* Ein Datenblatt je Geschäft. Welches gilt, steht in der Adresse: ohne Angabe Sagmeister, mit ?g=vips Vips.
   Nichts Geheimes hier eintragen, die Datei ist öffentlich.
   vorschau: true  -> nur Beispielteile aus "daten", nichts wird gelesen oder gesendet, kein Team-Bereich.
   logo            -> null: das Logo aus index.html bleibt, sonst Text als Platzhalter.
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
  vips: {
    logo: 'Vips', daten: 'vorschau-vips.json', vorschau: true,
    sprache: 'de-CH', waehrung: 'CHF',
    // Telefon, Datenschutz, Öffnungszeiten und Feiertage kommen von Vips.
    tel: '', privacy: '', hours: null, special: {}, feiertage: [], nachOstern: [],
    spruchRadar: 'Das trägt in Vaduz<br>noch fast keiner.'
  }
};
