#!/bin/bash
# voruebergehend: Was friert den Emulator ein, der Zeitsprung oder die App?
adb root; sleep 3; adb wait-for-device
adb shell settings put global auto_time 0
if [ "$1" = nur-uhr ]; then
  adb shell date @1799780400
else
  adb install -r android/app/build/outputs/apk/debug/app-debug.apk
  adb shell am start -W -n de.scarhand.morgenlicht/.MainActivity
fi
for i in $(seq 1 45); do
  R=$(timeout 10 adb shell 'cat /proc/loadavg; date') || { echo "DIAGNOSE $1: eingefroren bei Durchgang $i"; exit 1; }
  echo "DIAGNOSE $1 $i: $(echo $R)"
  sleep 2
done
echo "DIAGNOSE $1: laeuft stabil"
