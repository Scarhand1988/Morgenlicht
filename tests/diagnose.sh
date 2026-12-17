#!/bin/bash
# Hilfsmittel, kein Teil des Wecktests: Friert der Emulator ein, sobald die App offen ist?
# Ergebnis vom 17.12.2026: ja, ab Android 15 mit "-gpu swiftshader_indirect"; mit "-gpu software" läuft er stabil.
#
#   bash tests/diagnose.sh app            unsere App öffnen und 2 Minuten beobachten
#   bash tests/diagnose.sh fremde-seite   Kontrolle mit einer Webseite statt unserer App
adb root; sleep 3; adb wait-for-device
if [ "$1" = fremde-seite ]; then
  adb shell am start -W -a android.intent.action.VIEW -d "https://example.com"
else
  adb install -r android/app/build/outputs/apk/debug/app-debug.apk
  adb shell am start -W -n de.scarhand.morgenlicht/.MainActivity
fi
for i in $(seq 1 60); do
  R=$(timeout 10 adb shell "cat /proc/loadavg; grep MemAvailable /proc/meminfo") || { echo "Eingefroren bei Durchgang $i"; exit 1; }
  echo "$i: $(echo $R)"
  sleep 2
done
echo "Läuft stabil"
