# Morgenlicht – Gerätetest

Ziel: herausfinden, ob der Browser-Wecker auf echten Handys eine ganze Nacht zuverlässig weckt. Mindestens ein Android-Handy (Chrome) und ein iPhone (Safari) testen, je einmal im Browser-Tab und einmal als installierte App.

## Vorbereitung

1. Den Ordner `outputs` über **https** erreichbar machen (zum Beispiel GitHub Pages oder Netlify). Als lokal geöffnete Datei funktionieren Installation, Offline-Betrieb und teils die Display-Sperre nicht.
2. Seite auf dem Handy öffnen → **Morgenroutine → Gerät prüfen** → **Ergebnis kopieren** und unten einfügen.
3. Handy ans Ladekabel, Lautlos aus, Medienlautstärke mittel, Displayhelligkeit hoch.

## Kurztest (15 Minuten)

| # | Schritt | Erwartung | Android | iPhone |
|---|---|---|---|---|
| 1 | „Sonnenaufgang testen“ | Licht wird in 15 s hell, danach Ton, „Guten …“-Bildschirm | | |
| 2 | „Ton anhören“ bei allen Tönen | Beginnt leise, kein Knacken beim Wiederholen | | |
| 3 | Eigene Audiodatei wählen, anhören | Ähnlich laut wie die eingebauten Töne | | |
| 4 | Weckzeit über die Drehräder auf jetzt + 12 Min. stellen, Lichtvorlauf 10 Min. | Bestätigung zeigt „Licht ab …“ und Schlafdauer | | |
| 5 | Im Dialog „Helligkeit testen“ | 5 s helles Warmgelb, Tippen schließt | | |
| 6 | Wecker stellen, Handy liegen lassen | Dunkle Nachtanzeige, Hinweis „Display bleibt an · lädt“ | | |
| 7 | Nach 2 Min. Licht | Sonnenaufgang beginnt, Display geht nicht aus | | |
| 8 | Weckzeit | Ton beginnt leise, Vibration (nur Android) | | |
| 9 | Kurz auf „Aufstehen“ tippen | Nichts passiert (muss gehalten werden) | | |
| 10 | „Schlummern“, warten | Klingelt nach der Schlummerzeit erneut | | |
| 11 | „Aufstehen“ gedrückt halten | Bild blendet in gut 1 Sekunde weich aus, Statusmeldung erscheint | | |
| 11a | Echten Sonnenaufgang ansehen (nicht den Test) | Nebel, Wasser, Blüten und Dampf bewegen sich flüssig, Knöpfe reagieren sofort, Handy wird nicht heiß | | |
| 11b | „Schlummern“ ansehen | Bild dimmt über 4 Sekunden, kein Helligkeitssprung | | |
| 11c | Szene „Zen-Garten“ als echten Sonnenaufgang ansehen | Sonne steigt auf, Wasser, Laub und Nebel bewegen sich bis zum Schluss flüssig, kein Wechsel auf das stille Foto, Handy wird nicht heiß | | |
| 11d | Tropenstrand, Über den Wolken, Regen am Fenster, Winterhütte und Savanne je einmal mit „Test“ ansehen, eine davon als echten Sonnenaufgang | Bewegung läuft bis zum Schluss flüssig, kein schwarzes Bild, kein Wechsel auf das stille Foto, Handy wird nicht heiß. Bei Regen am Fenster brennt das Kaminfeuer, das Holzscheit bleibt ruhig | | |

## Nachttest

| # | Schritt | Erwartung | Android | iPhone |
|---|---|---|---|---|
| 12 | Abends mit Einschlaflicht 20 Min. stellen | Rotes Licht dimmt, Naturton wird leiser | | |
| 13 | Nacht durchlaufen lassen | Morgens Sonnenaufgang und Ton zur Weckzeit | | |
| 14 | Akkustand abends / morgens | Notieren | | |
| 15 | Mit Energiesparmodus wiederholen | Weckt trotzdem? | | |
| 16 | Seite nachts neu laden (Test) | Hinweis „Wecker noch gestellt“, Fortsetzen funktioniert | | |
| 17 | 25 Min. klingeln lassen, nicht reagieren | Schlummert nach 20 Min. automatisch | | |

## Ergebnis „Gerät prüfen“

```
Android:

iPhone:
```

## Beobachtungen

- 

## Abnahme vor 1.1 – Erweiterungen vom 01.01.2027

Nur mit vollständigem Web-Test, Debug-Bau und Wecktests für Android 14 und 16 freigeben.
Auf dem echten Pixel (kein Emulator) zusätzlich:

- Update-Suche und Installationsbestätigung außerhalb des Weckfensters, im 15-Minuten-Vorlauf, während Licht und beim Klingeln prüfen. Eine bereits geöffnete Android-Installationsoberfläche nicht als sicher kontrollierbar betrachten; tatsächlichen Versionswechsel und Erhalt des Weckplans prüfen.
- Zwei Wecker (Systemuhr früher/später als Sunrise) stellen. Gerätestatus darf eine frühere fremde Anmeldung nicht als Bestätigung des Sunrise-Termins ausgeben. Beide Wecker müssen klingeln.
- Nachtuhr: ziehen, kurz per Doppeltipp aufhellen, Rückkehr nach 5 s; adaptive Helligkeit nur mit aktivierter Systemautomatik. Bei Ladeautomatik Hintergrundwechsel, Ladekabel abziehen, App öffnen: Nachtansicht muss beendet sein.
- Eigenen Ton beschädigen ausschließlich im Testgerät/Emulator; Ersatzton und Weckprotokoll prüfen. Pure Light darf weiterhin stumm bleiben.
- Je 30 Minuten mit und ohne natürlichem Morgen dieselbe Szene bei vergleichbarer Displayhelligkeit testen. Akku-Level, Temperatur, App-PSS (adb shell dumpsys meminfo de.scarhand.morgenlicht) und Batteriestatistik (adb shell dumpsys batterystats de.scarhand.morgenlicht) vor und nach dem Test dokumentieren. Zusätzlich eine Nacht mit ausgeschaltetem Display. Emulatorwerte sind keine realen Pixel-Akkuwerte.
- Alle zehn Szenen und mindestens zwei lokale Morgen mit verschiedenen Vogelspuren hörbar und optisch prüfen; insbesondere Tonübergänge beim Wiederholen, Bluetooth und reduzierte Bewegung. Erst nach tatsächlichem Hörtest weitere Loop-Nachbearbeitung festlegen.

## Abnahme Sunrise Intelligence 2 – auf dem echten Pixel

Der Emulator deckt diese Wege ab, ersetzt aber kein echtes Handy. Reihenfolge einhalten, Ergebnis rechts eintragen.

| # | Schritt | Erwartung | Ergebnis |
|---|---|---|---|
| 1 | App über die bestehende Version aktualisieren | Weckzeit, Profile und Einstellungen sind unverändert | |
| 2 | Wecker auf in 3 Minuten, Handy sperren | Klingelt, Weckbildschirm erscheint | |
| 3 | Statuszeile antippen: Wecker-Gesundheit | Alle Punkte grün; jeder „Öffnen“-Knopf führt in die passende Einstellung | |
| 4 | Lernen einschalten, Nutzungszugriff erlauben, einige Tage normal nutzen | Nach 3 passenden Tagen erscheint ein Rhythmus, der zu deinem Aufstehen passt | |
| 5 | FamilyWall-Kalender und genauen Urlaubstitel wählen | „Urlaub und Feiertage“ zeigt deinen nächsten Urlaubstag, nicht den der Familie | |
| 6 | Automatik mit engen Grenzen einschalten (erst wenn 4 stimmt) | Anpassung steht mit Grund auf der Startseite, die Uhr-Anzeige von Android zeigt dieselbe Zeit | |
| 7 | „Zurück auf …“ antippen | Alte Zeit gilt sofort und bleibt | |
| 8 | Testurlaub für morgen eintragen, Automatik greifen lassen, Eintrag abends in FamilyWall löschen | Nachts stellt die App auf die alte Zeit zurück (Weckprotokoll: „Urlaub nicht mehr bestätigt“) | |
| 9 | Eine Nacht mit ausgeschaltetem Display, Akkustand abends und morgens notieren | Kein auffälliger Unterschied zur Version davor | |

Bei Schritt 8 zur Sicherheit einen zweiten Wecker in der Uhr-App stellen.

## Abnahme Alltag-Extras – auf dem echten Pixel

Immer zuerst einen zweiten Wecker in der Uhr-App stellen.

| # | Schritt | Erwartung | Ergebnis |
|---|---|---|---|
| 1 | App aktualisieren, Alltag-Extras öffnen | Alles ist aus, die Weckzeit ist unverändert | |
| 2 | Nachfrage auf 3 min, Wecker auf in 3 Minuten, aufstehen, Handy sperren, nicht antworten | Frage erscheint, 2 Minuten später klingelt es wieder; der nächste Tag bleibt gestellt | |
| 3 | Wie 2, aber „Ja, ich bin wach“ tippen | Es klingelt nicht mehr | |
| 4 | Ersten Termin einschalten, für morgen früh einen Testtermin eintragen, Abend-Check auf in 2 Minuten | Hinweis mit Termin und Vorschlag; erst nach Bestätigung zeigt Android die neue Zeit | |
| 5 | Widget hinzufügen, einmal und dann zweimal auf „Überspringen“ tippen | Ein Tipp ändert nichts, zwei überspringen den nächsten Wecker | |
| 6 | Frost einschalten, Ort suchen und wählen | Der Ort steht da; bei Frost erscheint der Vorschlag | |
| 7 | Schlafdaten freigeben (nur mit Uhr oder Schlaf-App) | Die Dauer passt zur anderen App | |
| 8 | Mit Hue Bridge: verbinden, Raum wählen, testen, dann WLAN aus und Wecker klingeln lassen | Lampen werden heller; ohne WLAN klingelt es trotzdem | |
