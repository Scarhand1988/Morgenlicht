#!/bin/bash
# voruebergehend: Liegt das Einfrieren an der App oder an der Grafik des Emulators?
adb root; sleep 3; adb wait-for-device
P=de.scarhand.morgenlicht
if [ "$1" = fremde-seite ]; then
  # Kontrolle ohne unsere App: WebView-Testprogramm bzw. Browser von Android mit einer Zeichenflaeche
  adb shell pm list packages | grep -iE "webview|chrome|browser"
  adb shell am start -W -a android.intent.action.VIEW -d "https://example.com"
else
  adb install -r android/app/build/outputs/apk/debug/app-debug.apk
  adb shell am start -W -n $P/.MainActivity
fi
for i in $(seq 1 60); do
  R=$(timeout 10 adb shell "cat /proc/loadavg; grep MemAvailable /proc/meminfo; top -b -n1 -m4 -q -o PID,%CPU,RES,ARGS 2>/dev/null | cut -c1-60 | tr '\n' '|'") || { echo "DIAGNOSE $1: eingefroren bei Durchgang $i"; exit 1; }
  echo "DIAGNOSE $1 $i: $(echo $R)"
  sleep 2
done
echo "DIAGNOSE $1: laeuft stabil"
timeout 20 adb exec-out screencap -p | wc -c | sed "s/^/DIAGNOSE $1 Bild-Bytes: /"
