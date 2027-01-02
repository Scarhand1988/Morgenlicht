# Sunrise Clock (Morgenlicht)

A light alarm clock: before the alarm time your screen slowly turns from dark red to warm light, then a nature sound wakes you gently. Works as a web app and as an Android app. The interface is available in **English and German** (follows your phone language, or choose under *Morning routine → Language*).

Sunrise Clock ist ein Lichtwecker: Vor der Weckzeit wird das Display langsam von Dunkelrot zu warmem Licht, danach weckt ein Naturton. Die Oberfläche gibt es auf **Deutsch und Englisch** (folgt der Handysprache oder unter *Morgenroutine → Sprache*).

## Install / Installieren

- **Android (APK):** [Download SunriseClock.apk](https://github.com/Scarhand1988/Morgenlicht/releases/latest/download/SunriseClock.apk), open the file and allow installation from this source the first time. / Datei öffnen und beim ersten Mal die Installation aus dieser Quelle erlauben.
  Updates: from version 1.0.14 the app checks for new versions itself (at most every 12 hours, or *Settings → Check for updates*) and installs them after your confirmation. / Ab Version 1.0.14 sucht die App selbst nach neuen Versionen (höchstens alle 12 Stunden oder über *Einstellungen → Nach Updates suchen*) und installiert sie nach deiner Bestätigung.
- **Android (Chrome):** open the page → menu ⋮ → “Install app”.
- **iPhone (Safari):** open the page → Share → “Add to Home Screen”.
- **Web:** open `Morgenlicht.html` (via GitHub Pages or any https server).

## Features / Funktionen

- Sunrise light before the alarm (10–30 min), adjustable brightness, optional sun view / Sonnenaufgang-Licht mit einstellbarer Helligkeit
- 8 nature sounds or your own file, quiet nature sound already during the sunrise (optional) / 8 Naturtöne oder eigene Datei
- Different alarm time per weekday / eigene Weckzeit je Wochentag
- Snooze, sleep light with nature sound, night view with optional clock / Schlummern, Einschlaflicht, Nachtansicht
- **Android app:** a real system alarm. It starts light and sound even when the phone is locked, repeats automatically and survives a restart. It warns about missing permissions. Optional morning overview of today's calendar appointments (read on the device only).
  / **Android-App:** echter Systemalarm, startet bei gesperrtem Handy, wiederholt sich automatisch, übersteht einen Neustart, meldet fehlende Freigaben, optional Terminüberblick am Morgen (nur auf dem Gerät gelesen).

In the browser the alarm only works while the page is open and the phone stays unlocked (plug in the charger). / Im Browser funktioniert der Wecker nur, solange die Seite offen und das Handy entsperrt bleibt.

## Build / Aufbau

| File | Content |
|---|---|
| `Morgenlicht.html`, `morgenlicht.css`, `morgenlicht.js` | page, design, controls |
| `morgenlicht-i18n.js` | languages (German texts in code, English translations) |
| `morgenlicht-zeit.js`, `morgenlicht-klang.js` | time logic and sound (testable in Node) |
| `morgenlicht-sw.js`, `morgenlicht.webmanifest`, icons | installation and offline use |
| `sounds/` | nature recordings, sources in `sounds/QUELLEN.md` |
| `android/` | Android app shell in Java (system alarm, calendar bridge) |
| `tests/` | automatic tests: `npm test`; `tests/wecktest.mjs` rings the alarm on an emulator (runs on GitHub for every pull request and before every APK build) |

The APK is built on demand by `.github/workflows/android-apk.yml` (*Actions → Android-APK bauen → Run workflow*) and published under *Releases*. Every new APK has a new checksum that Google Play Protect has to learn again, so build only when a new version is really needed.
/ Die APK wird nur auf Knopfdruck gebaut (*Actions → Android-APK bauen → Run workflow*) und unter *Releases* veröffentlicht. Jede neue APK hat eine neue Prüfsumme, die Play Protect erst wieder kennenlernen muss – deshalb nur bauen, wenn wirklich eine neue Version gebraucht wird.

## Android: signing key / Signaturschlüssel

The APK is signed only with a secret key stored in the repository secrets `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD` and `KEY_ALIAS` (`KEY_PASSWORD` is optional and must equal `KEYSTORE_PASSWORD`). There is no key in the repository; without the secrets the build stops.
/ Die APK wird nur mit einem geheimen Schlüssel aus den Repository-Secrets signiert. Im Repo liegt kein Schlüssel; fehlen die Secrets, bricht der Bau ab.

**One-time setup / Einmalige Einrichtung:**
1. *Settings → Secrets and variables → Actions*: create `KEYSTORE_PASSWORD` (random, at least 20 characters, also save it in your password manager) and `KEY_ALIAS` (e.g. `sunriseclock`).
2. *Actions → Signaturschlüssel erzeugen (einmalig) → Run workflow*. The workflow refuses to run if `KEYSTORE_BASE64` already exists.
3. Download the artifact `signaturschluessel` (available for 1 day). Save `sunriseclock.p12` in your password manager and paste the whole content of `KEYSTORE_BASE64.txt` into a new secret `KEYSTORE_BASE64`.
4. Build the APK as usual.

Without the key file and password no further updates can be published. / Ohne Schlüsseldatei und Passwort lassen sich keine Updates mehr veröffentlichen.

Apps installed before the switch (signed with the former public key) must be uninstalled once; the settings are lost. / Vor dem Wechsel installierte Apps (alter, öffentlicher Schlüssel) müssen einmal deinstalliert werden; die Einstellungen gehen dabei verloren.

## Sunrise Clock – Szenen und Profile

Die Startseite verwendet die neue Szenenauswahl mit drei lokal gespeicherten Profilen.
In der Android-App gelten Änderungen sofort für den gestellten Wecker; eine geänderte
Weckzeit stellt ihn. Anzeige und Schalter zeigen den Android-Systemalarm.
Im Browser muss das Gerät entsperrt und die Seite geöffnet bleiben.

Alle sieben Szenen sind offline enthalten, einschließlich der schwedischen Seehütte mit Regen und Kamin. Pure Light beginnt ohne Szenenton.

Sechs Szenen sind „lebendig“ (`sunrise/leben.js`): Das Foto selbst bewegt sich, berechnet auf dem Grafikchip.

| Szene | Was sich bewegt | Zusatzbilder |
|---|---|---|
| Tropenstrand | Wellen brechen, laufen auf den Sand und ziehen sich zurück | `1m.webp` |
| Über den Wolken | langsamer Flug über das Wolkenmeer | – |
| Regen am Fenster | nasse Scheibe, Tropfen laufen herunter, Feuer brennt im Kamin | `6m.webp` |
| Zen-Garten | Wasser, Laub, Himmel, Sonne und drei schwimmende Koi | `7m.webp`, `7x.webp` |
| Winterhütte | Wolkenmeer zieht hinter dem Geländer vorbei | `8m.webp`, `8x.webp` |
| Savanne | Sonne geht auf, Giraffen laufen, Gras im Wind | `9m.webp`, `9x.webp` |

Bewegt wird nur der Weckbildschirm und die Vorschau; Startseite und Kacheln zeigen das stille Foto. Fehlt der Grafikchip, fällt er aus oder ruckelt es dauerhaft, zeigt die App das stille Foto. Scheitert eine Szene, laufen die anderen weiter. Der Wecker hängt davon nie ab. `m` steht für Maske (was sich bewegt), `x` für das Foto ohne die Teile, die sich davor bewegen; die Farben erklärt `leben.js`.
Ein eigener Mix, Vibration oder eine ausdrücklich eingestellte Verstärkung des Naturtons können
auch bei Pure Light aktiv sein. Unter „Morgenroutine“ findest du eigene
Audiodateien, Kalender, Vibration, Schlummerdauer und Geräteprüfung direkt in V6.
Ein eigener Ton erscheint dort und auf der Startseite mit seinem Dateinamen.
„Speichern“ bestätigt das lokale Profil. Änderungen am aktiven Profil gelten
weiterhin sofort für einen bereits gestellten Android-Wecker.
Der sanfte Ausklang nach „Aufstehen“ läuft in der geöffneten Oberfläche über die Medienlautstärke.

### Medien
- Die fünf Alpen-, Strand-, Wald-, Toskana- und Wolkenbilder wurden für Sunrise Clock generiert.
- Die Dateien sunrise/10.mp3 bis 14.mp3 sind 29-sekündige Schleifen ohne Musik mit
  synthetischer Naturkulisse oder Waldaufnahme. Vogellaute und Wald stammen aus
  sounds/wald.wav (Birds forest, siehe sounds/QUELLEN.md). Wind und Zusatzsignal sind synthetisch.
- Der Release-Workflow bleibt manuell. Er kopiert den Ordner sunrise in die signierte APK.

### Prüfung nach einem Update
Vor dem ersten Nachteinsatz den alten Alarmstatus, die Vollbildberechtigung, den
Systemalarm bei gesperrtem Display, einen Neustart vor dem Entsperren, Schlummern
und den Folgetermin auf einem echten Gerät prüfen. Details stehen in Gerätetest.md.

## Alltag-Extras (nur Android)
Zu finden unter **Morgenroutine → Alltag-Extras**. Alles ist ab Werk aus und einzeln schaltbar. Fällt ein Extra aus, klingelt der Wecker trotzdem.

| Extra | Was passiert |
|---|---|
| **Bist du wirklich wach?** | 3, 5, 10 oder 15 Minuten nach „Aufstehen“ fragt die App nach. Ohne Antwort klingelt es nach 2 Minuten wieder, höchstens dreimal. |
| **Erster Termin** | Liegt der erste Termin früh, schlägt die App für den nächsten Morgen eine frühere Weckzeit vor. Gestellt wird sie erst, wenn du sie bestätigst. |
| **Nächster Termin beim Wecken** | Der Weckbildschirm nennt den nächsten Termin von heute, auch bei gesperrtem Handy. |
| **Abend-Check** | Ein Hinweis am Abend: Weckzeit, Zeit bis dahin, erster Termin, Frost und ob das Handy lädt. |
| **Frost** | Bei höchstens 1 °C zwischen 3 und 9 Uhr schlägt der Abend-Check eine frühere Weckzeit vor. |
| **Widget** | Nächster Wecker auf dem Startbildschirm. „Überspringen“ braucht zwei Tipps. |
| **Philips Hue** | Ein Raum wird über die Dauer des Sonnenaufgangs heller, direkt über die Bridge im WLAN. |
| **Schlafdaten** | Zeigt die Schlafdauer aus Health Connect (ab Android 14). |

**Daten:** Kalender und Schlafdaten werden nur gelesen. Schlafdaten speichert die App nicht, und sie ändern keine Weckzeit. Für Frost fragt die App [Open-Meteo](https://open-meteo.com/) (Wetterdaten: CC BY 4.0) mit den Koordinaten des Orts, den du eintippst, nie mit deinem Standort. Der Schlüssel der Hue Bridge bleibt auf dem Gerät und außerhalb des Android-Backups; nach dem Verbinden gilt nur noch das Zertifikat dieser Bridge.

**Grenzen:** Die Hue-Anbindung ist nur mit einer nachgebauten Bridge geprüft (`tests/hue-bruecke.mjs`), nicht mit echten Lampen. Google Home und Matter sind nicht dabei. Google Kalender und FamilyWall liest die App nur, wenn sie mit dem Android-Kalender synchronisiert sind. Open-Meteo ist ohne Konto nur für nicht kommerzielle Nutzung kostenlos.

## Sunrise Intelligence (nur Android)
Zu finden unter **Morgenroutine → Sunrise Intelligence**. Alles ist freiwillig, bleibt auf dem Gerät und lässt sich jederzeit ausschalten.

### Drei Modi
| Modus | Was passiert |
|---|---|
| **Manuell** (Vorgabe) | Nur der Wochenplan und deine eigenen Ausnahmen. |
| **Adaptiv** | Die App schlägt für morgen eine Zeit vor. Sie gilt erst nach deiner Bestätigung. |
| **Automatisch** | Die App verschiebt den nächsten Wecker selbst, aber nur innerhalb deiner Grenzen und erst, nachdem du Modus und Grenzen bestätigt hast. |

Grenzen gibt es getrennt für Arbeitstage und freie Tage: früheste Zeit, späteste Zeit, größte Verschiebung. Montag bis Freitag sind als **feste Weckzeiten** voreingestellt und werden nie verschoben, bis du sie freigibst. Auf Wunsch dürfen sie nur im eigenen Urlaub und an Feiertagen angepasst werden.

Die Automatik ändert nichts bei eigenen Ausnahmen, zu wenigen oder unregelmäßigen Beobachtungen, nicht verlässlich lesbarem Kalender und in der letzten Stunde vor dem Licht. Jede Anpassung steht mit Grund auf der Startseite und im Protokoll. „Zurück auf …“ stellt die alte Zeit wieder her. Beruht eine spätere Zeit auf Urlaub, sieht Android kurz vor dem ursprünglichen Lichtbeginn noch einmal nach: Fehlt der Urlaub dann oder ist der Kalender nicht lesbar, gilt wieder die alte Zeit.

### Lernen
Ausgewertet werden längere Entsperrphasen abgeschlossener Tage und wann du den Wecker ausgeschaltet hast. Das zeigt Ruhe- und Aktivitätszeiten, **keinen Schlaf**. Ausreißer fallen heraus, neuere Tage zählen mehr, Arbeitstage und freie Tage werden getrennt betrachtet. Einmalige eigene Weckzeiten und Tage nach einem alten Wochenplan zählen nicht, und ein verschobener Wecker kann sich nicht selbst bestätigen. Das Vertrauen (0–100) ist eine Kennzahl aus Anzahl, Streuung und Aktualität, keine Wahrscheinlichkeit.

Gespeichert werden höchstens 28 Tage mit Uhrzeiten, außerhalb des Android-Backups. Keine App-Namen, keine Inhalte, kein Netz. Lernen ausschalten oder den Nutzungszugriff entziehen löscht diese Daten und schaltet die Automatik ab.

### Urlaub und Feiertage
FamilyWall muss mit dem Android-Kalender synchronisiert sein. Du wählst bis zu fünf Kalender und bis zu fünf genaue Titel ganztägiger Einträge. Mehrtägige, wiederkehrende, geänderte und gelöschte Einträge löst Android auf. Einträge anderer Familienmitglieder zählen nur, wenn sie genauso heißen; nutze dann einen eigenen Titel. Die App liest nur. Landesweite Feiertage berechnet sie offline, wenn du ein Bundesland wählst. Nur örtlich geltende Feiertage fehlen.

### Wecker-Gesundheit
Ein Tipp auf die Statuszeile der Startseite zeigt, ob Systemalarm, exakte Wecker, Ton, Lautstärke, „Nicht stören“, Hintergrund, Benachrichtigungen, Weckbildschirm und Akku-Optimierung in Ordnung sind, mit direktem Weg in die passende Einstellung. Nach „Stopp erzwingen“ klingelt nichts, bis die App wieder geöffnet wird. Das kann keine App umgehen.

### Grenzen
- Gelernt und angepasst wird nur, wenn die App geöffnet ist. Es läuft kein dauerhafter Hintergrunddienst.
- Ob FamilyWall gerade synchronisiert hat, kann Android nicht sagen. Die App erkennt nur eine ausgeschaltete Synchronisation.
- Frühe Kalendertermine berücksichtigt die Automatik nicht. Dafür gibt es den Vorschlag in den Alltag-Extras, der erst nach deiner Bestätigung gilt.

### Aufbau
| Datei | Aufgabe |
|---|---|
| `sunrise/intelligence.js` | Auswertung, Grenzen, Entscheidung, Feiertage, Gesundheit; ohne Oberfläche, mit Node testbar |
| `sunrise/plan.js`, `morgenlicht-zeit.js`, `AlarmScheduler.nextFromWeekly` | Die Anpassung steht als `rules.auto` getrennt von „nur an diesem Tag um …“. Seite und Android rechnen gleich. |
| `IntelligenceStore`, `IntelligenceBridge` | lokale Ablage und Brücke zur Seite |
| `FamilyCalendar` | liest Urlaubstage |
| `WakeHistory` | Ausschalten und Schlummern je Morgen, nur bei eingeschaltetem Lernen |
