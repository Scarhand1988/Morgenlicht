# Regeln für Sunrise Clock (Morgenlicht)

Die App ist ein Wecker. Ein Wecker, der nicht klingelt, ist der schlimmste Fehler. Das geht vor Aussehen und neuen Funktionen.

## Feste Regeln

1. **Keine neue Version ohne bestandenen Wecktest.** `android-apk.yml` baut erst, wenn `wecktest.yml` grün ist. Den Wecktest nie abschalten, überspringen oder lockern, damit ein Bau durchläuft.
2. **Nur anzeigen, was Android gespeichert hat.** „Gestellt“ und die große Uhrzeit kommen aus `getPlan()`. Ist nichts angemeldet, steht dort „Nicht gestellt“.
3. **Jede Änderung an Zeit, Tagen, Profil, Licht oder Ton gilt sofort** für den gestellten Wecker, ohne zweiten Schritt.
4. **Klingeln, Schlummern und Folgetage laufen über Android** (`AlarmScheduler`, `AlarmService`), nie nur über Timer der Seite. Die Seite kann jederzeit eingefroren sein.
5. **„Aus“ gilt für den nächsten Termin.** Die Wiederholung endet nur über den Schalter in der App.
6. **Jeder neue Weg im Weckablauf schreibt ins Weckprotokoll** (`AlarmLog`).
7. **Fehler beim Wecken:** erst das Weckprotokoll vom Handy ansehen (Zahnrad → „Gerät prüfen“ → „Ergebnis kopieren“), dann einen Schritt im Wecktest ergänzen, der den Fehler zeigt, dann reparieren.
8. **Nichts als „auf dem Handy getestet“ melden,** was nur im Emulator oder im Browser lief.
9. **Immer nur ein Hinweis der App gleichzeitig** (`clearNotices`). Zwei Hinweise gruppiert Android 16, und der Weckbildschirm öffnet sich nicht mehr.
10. **Nur der Systemalarm startet das Klingeln** (`AlarmReceiver`). Die Seite läuft nachts oft im Hintergrund mit und darf den Weck-Dienst nicht zusätzlich starten oder beenden.

## Prüfen

- `npm test`: Zeitrechnung, Töne, Szenen (Sekunden)
- `node tests/wecktest.mjs <apk>`: Wecktest, nur auf einem Emulator mit Root (`google_apis`). Läuft auf GitHub bei jedem Pull Request.

## Nach jedem Update auf dem Pixel

Der Emulator bildet Akkusparen und Berechtigungen des echten Handys nicht genau nach. Darum: Wecker auf in 3 Minuten stellen, Handy sperren, warten, bis es klingelt. Danach die normale Zeit wieder einstellen.

## Veröffentlichen

Mergen und „Android-APK bauen“ starten nur, wenn Luca es ausdrücklich sagt.
