/*
 * Wecktest: prüft auf einem simulierten Android-Handy, ob der Wecker wirklich klingelt.
 * Braucht einen laufenden Emulator mit Root (google_apis), adb und Node 22. NUR für Emulatoren:
 * Der Test stellt die Uhr, setzt eine PIN und startet neu.
 *
 *   node tests/wecktest.mjs <pfad/zur/app-debug.apk>
 *
 * Maßstab ist immer, was Android meldet (dumpsys), nicht was die App anzeigt.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const APK = process.argv[2] || 'android/app/build/outputs/apk/debug/app-debug.apk';
const PKG = 'de.scarhand.morgenlicht';
const OUT = 'wecktest-ergebnis';
const PORT = 9333;
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...args) =>
  execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] });
const sh = (command) => adb('shell', command);

/* ---------- Was Android sagt ---------- */
const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' });
/** Nächster Wecker, den Android kennt, als "2027-01-13 05:04"; "" ohne Wecker */
function systemAlarm() {
  const match = /user:0 [^\n]*?time:(\d+)/.exec(sh('dumpsys alarm').split('Next alarm clock information')[1] || '');
  return match && Number(match[1]) > 0 ? fmt.format(Number(match[1])) : '';
}
/** Spielt die App gerade einen Ton über den Wecker-Kanal? */
function sounding() {
  return sh('dumpsys audio')
    .split('\n')
    .some((l) => /^\s*AudioPlaybackConfiguration/.test(l) && l.includes(`u/pid:${uid}/`) && /state:started/.test(l) && /USAGE_ALARM/.test(l));
}
const foreground = () => /isForeground=true/.test(sh(`dumpsys activity services ${PKG}/.AlarmService`));
const awake = () => /mWakefulness=Awake/.test(sh('dumpsys power'));
const deviceNow = () => Number(sh('date +%s').trim()) * 1000;

/* ---------- Uhr des Emulators ---------- */
/** "2027-01-12 20:00:00" in deutscher Winterzeit */
async function setClock(text) {
  const seconds = Date.parse(text.replace(' ', 'T') + '+01:00') / 1000;
  sh(`date @${seconds}`);
  if (Math.abs(deviceNow() / 1000 - seconds) > 10) throw new Error('Uhr ließ sich nicht stellen: ' + sh('date'));
  await sleep(1500);
}

/* ---------- Seite in der App (WebView) ---------- */
async function page(expression) {
  const pid = sh(`pidof ${PKG} || true`).trim();
  if (!pid) throw new Error('App läuft nicht');
  adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(10_000) })).json();
  const target = list.find((x) => x.type === 'page' && x.url.includes('Morgenlicht.html'));
  if (!target) throw new Error('Seite nicht gefunden');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Seite antwortet nicht')), 15_000);
      socket.onerror = () => reject(new Error('Verbindung zur Seite gescheitert'));
      socket.onopen = () =>
        socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
      socket.onmessage = (event) => {
        const m = JSON.parse(event.data);
        if (m.id !== 1) return;
        clearTimeout(timer);
        if (m.error || m.result.exceptionDetails) reject(new Error(JSON.stringify(m.error || m.result.exceptionDetails)));
        else resolve(m.result.result.value);
      };
    });
  } finally {
    socket.close();
  }
}
const UI = "document.getElementById('sunrise').contentWindow";
const phase = () => page('currentRun ? currentRun.phase : null');
/** Wie mit dem Finger: Weckzeit antippen, Zeit eingeben, „Weckzeit übernehmen“ */
const editTime = (time) =>
  page(`(() => { const d = ${UI}.document; d.getElementById('time').click();
    d.getElementById('inputTime').value = '${time}'; d.querySelector('#panel .cta').click(); })()`);

/* ---------- Prüfen ---------- */
let failed = 0, step = 0;
const report = [];
async function check(name, read, want, seconds = 20) {
  const ok = typeof want === 'function' ? want : (v) => v === want;
  const until = Date.now() + seconds * 1000;
  let value;
  for (;;) {
    try { value = await read(); } catch (error) {
      if (!alive()) throw new Error('Emulator ist abgestürzt (kein Fehler der App)');
      value = 'Fehler: ' + error.message;
    }
    if (ok(value) || Date.now() >= until) break;
    await sleep(1000);
  }
  const good = ok(value);
  const line = `${good ? 'OK    ' : 'FEHLER'} ${name}: ${JSON.stringify(value)}${good || typeof want === 'function' ? '' : ' statt ' + JSON.stringify(want)}`;
  console.log(line);
  report.push(line);
  if (!good) { failed++; evidence(`fehler-${failed}`); if (failed <= 2) explain(); }
  return good;
}
const alive = () => { try { return adb('get-state').trim() === 'device'; } catch { return false; } };
function evidence(name) {
  if (!alive()) return;
  const save = (file, read) => { try { writeFileSync(`${OUT}/${name}-${file}`, read()); } catch {} };
  save('bild.png', () => execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 28, timeout: 30_000 }));
  save('alarm.txt', () => sh('dumpsys alarm'));
  save('audio.txt', () => sh('dumpsys audio'));
  save('logcat.txt', () => adb('logcat', '-d', '-t', '20000'));
  save('weckprotokoll.txt', () => sh(`cat /data/user_de/0/${PKG}/shared_prefs/alarm_log.xml`));
}
/** Bei den ersten Fehlern steht im Protokoll gleich, was Android zum Wecker und zum Öffnen der App sagt */
function explain() {
  try {
    const lines = adb('logcat', '-d', '-b', 'all').split('\n').filter((l) =>
      !/AppsFilter|am_pss|am_proc_bound|sysui_multi_action|NotificationListener|PrefCtrl|notification_alert|PromiseIcon|am_wtf/.test(l) && /morgenlicht|full.?screen.?intent|\bFSI\b|VisualInterruption|NotificationInterrupt|BackgroundActivity|Background activity|BAL_/i.test(l));
    console.log('  Android dazu:\n' + lines.slice(-30).map((l) => '  | ' + l.slice(0, 420)).join('\n'));
    const ui = sh('dumpsys activity service com.android.systemui/.SystemUIService').split('\n').filter((l) =>
      /FSI|full.?screen.?intent/i.test(l) && /morgenlicht|FSI_|decision/i.test(l));
    console.log(ui.slice(-12).map((l) => '  | Oberfläche: ' + l.trim().slice(0, 300)).join('\n'));
    console.log('  | ' + sh(`appops get ${PKG} USE_FULL_SCREEN_INTENT`).trim().replace(/\n/g, ' '));
    console.log('  | ' + currentFocus().trim().slice(0, 200));
    console.log('  | ' + sh('dumpsys power | grep -E "mWakefulness=|mHalInteractive"; dumpsys window policy | grep -iE "showing=|mIsShowing|secure="').trim().replace(/\n/g, ' '));
  } catch (error) { console.log('  Protokoll nicht lesbar: ' + error.message); }
}
const title = (text) => { const line = `\n${++step}. ${text}`; console.log(line); report.push(line); };
const lock = async () => { sh('input keyevent KEYCODE_HOME'); await sleep(1000); sh('input keyevent KEYCODE_SLEEP'); await sleep(2000); };
async function waitForBoot() {
  adb('wait-for-device');
  for (let i = 0; i < 120; i++) {
    try { if (sh('getprop sys.boot_completed').trim() === '1') return; } catch {}
    await sleep(2000);
  }
  throw new Error('Emulator startet nicht');
}
/**
 * Die Google-Dienste des Emulators starten nach einem großen Uhrsprung oft neu. Android beendet dabei jede App,
 * die gerade ihren Schriften-Dienst nutzt (auch die WebView der App). Das ist kein Fehler der App: Erst weitermachen,
 * wenn der Prozess eine Weile ruhig läuft. Höchstens zwei Minuten, danach geht der Test trotzdem weiter.
 */
async function settleGoogle(quietMs = 30_000, maxMs = 120_000) {
  const pid = () => { try { return sh('pidof com.google.android.gms.persistent || true').trim(); } catch { return ''; } };
  const until = Date.now() + maxMs;
  let last = pid(), since = Date.now(), restarts = 0;
  while (Date.now() < until) {
    await sleep(2000);
    const now = pid();
    if (now !== last) { last = now; since = Date.now(); restarts++; continue; }
    if (now && Date.now() - since >= quietMs) break;
  }
  console.log(`  | Google-Dienste ${Date.now() - since >= quietMs ? 'ruhig' : 'nicht zur Ruhe gekommen'} (Neustarts: ${restarts})`);
}
/* ---------- Fokus ---------- */
/**
 * Fenster, das jetzt den Fokus hat. Nicht "dumpsys window" ohne Zusatz lesen: Android 14 stellt dort nach einem Hänger
 * den Zustand von damals voran, mit einer eigenen, veralteten Zeile mCurrentFocus.
 */
const currentFocus = () => sh('dumpsys window displays').split('\n').find((line) => line.includes('mCurrentFocus=')) || '';
/**
 * Hängt eine fremde App des Emulators (meist der Startbildschirm nach dem Wechsel von Größe und Dichte), steht ihr
 * Dialog „… isn't responding“ vor der App und nimmt ihr den Fokus. Den schließen; einen Dialog der eigenen App nie.
 */
function closeForeignAnr() {
  const focus = currentFocus();
  if (!/Application Not Responding/.test(focus) || focus.includes(PKG)) return false;
  console.log('  | Systemdialog einer fremden App geschlossen: ' + focus.trim().slice(0, 200));
  sh('am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS');
  return true;
}
const appFocused = () => { const focus = currentFocus(); return focus.includes(PKG) && focus.includes('MainActivity'); };
/* ---------- Ende Fokus ---------- */
async function root() {
  try { adb('root'); } catch {}
  await sleep(3000);
  adb('wait-for-device');
  if (sh('id -u').trim() !== '0') throw new Error('Kein Root: Der Wecktest läuft nur auf einem google_apis-Emulator');
}

/**
 * „Aufstehen“ erst drücken, wenn der Weckbildschirm da ist. Der Ton läuft über Android und beginnt vorher;
 * bis dahin gibt es für einen Menschen noch keinen Knopf, und die Seite beachtet den Klick nicht.
 */
async function getUp() {
  await check('Weckbildschirm vor dem Aufstehen', phase, 'ring');
  await page("document.getElementById('awakeBtn').click()");
}

/* ---------- Ablauf ---------- */
await waitForBoot();
if (sh('getprop ro.kernel.qemu').trim() !== '1' && sh('getprop ro.boot.qemu').trim() !== '1') {
  throw new Error('Das ist kein Emulator. Abbruch, damit kein echtes Handy verstellt wird.');
}
await root();
// Ohne Netz: Google Play Services lädt sonst neue Einstellungen nach und beendet sich dafür selbst
// („ChimeraModuleLdr: Module config changed, forcing restart“). Android beendet dabei die App mit, weil ihre
// WebView den Schriften-Dienst von Play Services nutzt. Der Wecktest braucht kein Netz.
sh('svc wifi disable; svc data disable');
adb('install', '-r', APK);
const uid = /(?:userId|appId)=(\d+)/.exec(sh(`dumpsys package ${PKG}`))[1];
sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
sh(`appops set --uid ${PKG} USE_FULL_SCREEN_INTENT allow`);
// Sonst verliert adb nach einem Zeitsprung von mehr als 7 Tagen seine Freigabe
sh('settings put global adb_allowed_connection_time 0');
sh('settings put global auto_time 0');
sh('logcat -G 16M');
sh('settings put global auto_time_zone 0');
sh('cmd alarm set-timezone Europe/Berlin');
// Kleiner Bildschirm: Der Emulator rechnet die Grafik ohne Grafikkarte
sh('wm size 540x1200');
sh('wm density 210');
// Frische Emulatoren zeigen sonst ein Systemfenster über der ersten Vollbild-App.
sh('settings put secure immersive_mode_confirmations confirmed');

try {
  console.log('Uhr beim Start: ' + sh('date').trim() + ', Android ' + sh('getprop ro.build.version.release').trim());
  title('Frisch installiert (Dienstag, 20:00)');
  await setClock('2027-01-12 20:00:00');
  await settleGoogle();
  closeForeignAnr();
  sh(`am start -W -n ${PKG}/.MainActivity`);
  await check('Seite ist bereit', () => page(`!!(window.Sunrise && ${UI}.SunriseUI)`), true, 60);
  await check('Android kennt keinen Wecker', systemAlarm, '');

  title('V6 und Android-Zurück');
  await page(`${UI}.settings()`);
  const panelOpen = () => page(`${UI}.document.getElementById('panel').open`);
  await check('Morgenroutine geöffnet', panelOpen, true);
  // Manche Systemabbilder lesen die Bestätigung nur beim Booten.
  await sleep(2500);
  const tree = sh('uiautomator dump /data/local/tmp/sunrise.xml >/dev/null && cat /data/local/tmp/sunrise.xml || true');
  if (tree.includes('Viewing full screen')) {
    const button = tree.match(/<node [^>]*text="Got it"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/i);
    if (button) {
      const [x1, y1, x2, y2] = button.slice(1).map(Number);
      sh(`input tap ${Math.floor((x1+x2)/2)} ${Math.floor((y1+y2)/2)}`);
      await sleep(1000);
    }
  }
  // KEYCODE_BACK geht an das Android-Fenster, auch wenn kein HTML-Element fokussiert ist.
  await check('App hat Eingabefokus', () => !closeForeignAnr() && appFocused(), true);
  sh('input keyevent KEYCODE_BACK');
  await check('Zurück schließt nur die Morgenroutine', panelOpen, false);
  await check('V6 bleibt sichtbar', () => page("document.getElementById('sunrise').getBoundingClientRect().width > 0"), true);

  title('Weckzeit ändern stellt den Wecker sofort');
  await editTime('05:30');
  await check('Android weckt um 05:30', systemAlarm, '2027-01-13 05:30');
  await page(`${UI}.settings(); ${UI}.document.querySelector('#panel .cta').click()`);
  await check('Speichern erhält den Termin', systemAlarm, '2027-01-13 05:30');
  await editTime('05:04');
  await check('Android weckt um 05:04', systemAlarm, '2027-01-13 05:04');
  await page(`${UI}.useProfile(1)`);
  await check('Profil Wochenende: Samstag 08:00', systemAlarm, '2027-01-16 08:00');
  await page(`${UI}.useProfile(0)`);
  await check('Profil Arbeit: wieder 05:04', systemAlarm, '2027-01-13 05:04');

  title('Ausnahmen ändern nur die betroffenen Nächte');
  const changePlan = async (key,value) => {
    await page(UI+".exception("+JSON.stringify(key)+","+JSON.stringify(value)+");"+UI+".document.getElementById('panel').close()");
  };
  await changePlan('skip',true);
  await check('Morgen entfällt',systemAlarm,'2027-01-14 05:04');
  await changePlan('once','07:15');
  await check('Nur morgen 07:15',systemAlarm,'2027-01-13 07:15');
  await changePlan('pause','2027-01-17');
  await check('Urlaub einschließlich Sonntag',systemAlarm,'2027-01-18 05:04');
  await changePlan('add','2027-01-18');
  await check('Zusätzlicher freier Montag',systemAlarm,'2027-01-19 05:04');
  await changePlan('remove','2027-01-18');
  await changePlan('once','');
  await changePlan('pause','');
  await check('Wochenplan wieder aktiv',systemAlarm,'2027-01-13 05:04');
  title('Sunrise Intelligence: freiwillig, Vorschlag mit Bestätigung');
  await page(`${UI}.intelligencePanel()`);
  await check('Lernen standardmäßig deaktiviert',()=>page(`${UI}.document.getElementById('intelEnabled').checked`),false);
  await check('Ohne Lernfreigabe keine Übernahme',()=>page(`${UI}.document.getElementById('intelApply').disabled`),true);
  await check('Ohne Kalenderwahl kein Urlaub angenommen',()=>page('JSON.parse(MorgenlichtIntelligence.vacationTomorrow()).known'),false);
  await check('Intelligence ändert beim Öffnen keinen Wecker',systemAlarm,'2027-01-13 05:04');
  await page(`${UI}.document.getElementById('panel').close()`);
  sh(`appops set ${PKG} GET_USAGE_STATS allow`);
  await check('Nutzungszugriff im Test freigegeben',()=>page('JSON.parse(MorgenlichtIntelligence.snapshot()).usage'),true);
  await check('Lernen ausdrücklich aktiviert',()=>page('MorgenlichtIntelligence.setLearning(true)'),true);
  // Synthetische Tageswerte, keine echten Nutzungsdaten. Prüft den UI-/Systemalarmweg.
  const intelligenceSamples=[
    {date:'2027-01-07',wake:395,evening:null,active:10},
    {date:'2027-01-08',wake:400,evening:null,active:10},
    {date:'2027-01-11',wake:405,evening:null,active:10}
  ];
  await check('Synthetische Lerndaten gespeichert',()=>page('MorgenlichtIntelligence.saveHistory('+JSON.stringify(JSON.stringify(intelligenceSamples))+')'),true);
  await page(`${UI}.intelligencePanel()`);
  await check('Vorschlag für morgen 06:40',()=>page(`${UI}.document.getElementById('intelSuggestion').textContent.includes('06:40')`),true);
  await check('Vorschlag ist zur Bestätigung verfügbar',()=>page(`${UI}.document.getElementById('intelApply').disabled`),false);
  await page(`${UI}.document.getElementById('intelApply').click()`);
  await check('Vorschlag ohne Bestätigung ändert nichts',systemAlarm,'2027-01-13 05:04');
  await page(`${UI}.document.getElementById('intelConfirm').click()`);
  await check('Bestätigter Vorschlag ändert nur den morgigen Systemalarm',systemAlarm,'2027-01-13 06:40');
  await changePlan('once','');
  await check('Entfernte einmalige Ausnahme stellt Wochenplan wieder her',systemAlarm,'2027-01-13 05:04');
  sh(`appops set ${PKG} GET_USAGE_STATS ignore`);
  await check('Entzug deaktiviert Lernen und löscht Verlauf',()=>page("(()=>{const x=JSON.parse(MorgenlichtIntelligence.snapshot());return !x.enabled&&x.history.length===0})()"),true);
  sh(`appops set ${PKG} GET_USAGE_STATS default`);
  await check('Weckzeit nach Deaktivierung unverändert',systemAlarm,'2027-01-13 05:04');

  await page("alarmNative.startSound('sounds/missing.wav',0.4,0,false,false)");
  await check('Fehlende Aufnahme startet Ersatzton',sounding,true);
  await page("alarmNative.stopSound()");
  await check('Ersatzton endet',sounding,false);

  title('Überspringen, wieder stellen, danach Einstellung ändern');
  sh(`am broadcast -a ${PKG}.OFF -n ${PKG}/.AlarmReceiver`);
  await check('Mittwoch übersprungen', systemAlarm, (v) => v !== '' && v !== '2027-01-13 05:04');
  await editTime('05:04');
  await check('Zeit neu gestellt: Mittwoch wieder aktiv', systemAlarm, '2027-01-13 05:04');
  await page(`${UI}.setScene(6)`);
  await check('Einstellungsänderung behält den wieder gestellten Mittwoch', systemAlarm, '2027-01-13 05:04');
  await page(`${UI}.setScene(0)`);
  await check('Szene zurück: Mittwoch bleibt', systemAlarm, '2027-01-13 05:04');

  title('Stopp erzwingen, danach App öffnen');
  sh(`am force-stop ${PKG}`);
  await sleep(2000);
  console.log('  | nach Stopp erzwingen kennt Android: "' + systemAlarm() + '"');
  sh(`am start -W -n ${PKG}/.MainActivity`);
  await check('Seite ist wieder bereit', () => page(`!!(window.Sunrise && ${UI}.SunriseUI)`), true, 60);
  await check('Wecker nach dem Öffnen wieder angemeldet', systemAlarm, '2027-01-13 05:04');

  title('Morgen direkt überspringen und wiederherstellen');
  await page(`${UI}.document.getElementById('quickSkip').click()`);
  await check('Morgen übersprungen',systemAlarm,v=>v!==''&&v!=='2027-01-13 05:04');
  await page(`${UI}.document.getElementById('quickSkip').click()`);
  await check('Morgen wieder aktiv',systemAlarm,'2027-01-13 05:04');
  await check('Außerhalb des Weckfensters sind Updates möglich',()=>page('alarmNative.updateProtected()'),false);

  title('Nachtansicht und stummer Alarm');
  await page(`${UI}.preview(2)`);
  await check('OLED-Nachtansicht', () => page(`${UI}.document.getElementById('demo').classList.contains('oled')`),true);
  await page(`${UI}.document.getElementById('demo').close()`);
  await page(`${UI}.setScene(5)`);
  await check('Pure Light bleibt stumm', () => page('JSON.parse(alarmNative.status()).silent'), true);

  title('Szenentöne');
  const ringPrefsXml = () => sh(`cat /data/user_de/0/${PKG}/shared_prefs/ring.xml`);
  // Szene 0 ausdrücklich wählen: Die Seite speichert ihren Zustand (localStorage) nur gebündelt. Ein Stopp kurz
  // nach dem letzten Szenenwechsel kann sie mit der vorigen Szene aufwachen lassen; das hat mit den Tönen nichts zu tun.
  await page(`${UI}.setScene(0)`);
  await check('Alpenmorgen nutzt reinen Naturton', () => ringPrefsXml().includes('sunrise/10.mp3') && !ringPrefsXml().includes('sunrise/17.mp3'), true);
  await page(`${UI}.setScene(6)`);
  await check('Schweden nutzt Regen und Kamin ohne Melodie', () => ringPrefsXml().includes('sunrise/15.mp3') && !ringPrefsXml().includes('sunrise/17.mp3'), true);
  for (const [scene, sound] of [[1,11],[2,12],[3,13],[4,14],[7,18],[8,19],[9,20]]) {
    await page(`${UI}.setScene(${scene})`);
    await check(`Naturton für Szene ${scene}`, () => ringPrefsXml().includes(`sunrise/${sound}.mp3`), true);
  }
  await check('Szenenwechsel behält Weckzeit', systemAlarm, '2027-01-13 05:04');
  await page(`${UI}.setScene(0)`);
  await check('Alpenmorgen wieder aktiv', () => ringPrefsXml().includes('sunrise/10.mp3'), true);

  function sample(label) {
    const memory=sh('dumpsys meminfo '+PKG).split('\n').filter(l=>l.includes('TOTAL PSS'));
    const battery=sh('dumpsys battery').split('\n').filter(l=>/level:|temperature:/.test(l));
    report.push(label+' (emulator) '+[...memory,...battery].join(' ').trim());
  }
  sample('Vor Sonnenaufgang');
  await page("(() => {const ui="+UI+"; ui.settings(); const field=ui.document.getElementById('maxSnooze'); field.value='1'; field.onchange(); ui.saveProfile(); ui.flush();})()");
  await check('Eine Schlummerpause erlaubt',()=>page('alarmNative.canSnooze()'),true);
  title('Nacht bei gesperrtem Handy, Sonnenaufgang 04:44');
  await lock();
  await check('Bildschirm ist aus', awake, false);
  await setClock('2027-01-13 04:43:50');
  await check('Sonnenaufgang läuft', phase, 'sunrise', 60);
  await check('Bildschirm ist an', awake, true);
  await check('Licht beginnt ohne Naturton', sounding, false);
  await check('Updates während Licht gesperrt',()=>page('alarmNative.updateProtected()'),true);
  await setClock('2027-01-13 04:58:50');
  await check('Naturton in den letzten fünf Minuten', sounding, true, 45);

  title('Weckzeit 05:04, Bildschirm im Sonnenaufgang wieder ausgeschaltet');
  await lock();
  await setClock('2027-01-13 05:03:45');
  await check('Weck-Dienst läuft im Vordergrund', foreground, true, 45);
  await check('Weckton läuft', sounding, true);
  await check('Weckbildschirm ist da', phase, 'ring');
  await check('Bildschirm ist wieder an', awake, true);

  sample('Weckzeit');
  title('Schlummern bei gesperrtem Handy');
  const minutes = await page('Number(window.Sunrise.extras().snooze)');
  const before = deviceNow();
  await page("document.getElementById('snoozeBtn').click()");
  await check('Ton ist aus', sounding, false);
  const again = before + minutes * 60_000;
  await check(`Android weckt in ${minutes} Minuten`, systemAlarm, (v) => [again, again + 60_000].map((x) => fmt.format(x)).includes(v));
  await lock();
  sh(`date @${Math.round(again / 1000) - 15}`);
  await check('Klingelt nach dem Schlummern wieder', () => sounding() && foreground(), true, 60);

  await check('Nach einer Pause ist die Grenze erreicht',()=>page('alarmNative.canSnooze()'),false);
  title('Aufstehen: Der nächste Tag ist gestellt');
  await getUp();
  await check('Ton ist aus', sounding, false);
  await check('Android weckt am Donnerstag', systemAlarm, '2027-01-14 05:04');

  await check('Am Folgetag ist Schlummern wieder möglich',()=>page('alarmNative.canSnooze()'),true);
  title('Regen am Fenster bei gesperrtem Display');
  await page(`${UI}.setScene(6)`);
  await check('Regen gewählt', () => ringPrefsXml().includes('sunrise/15.mp3'), true);
  title('Im Sonnenaufgang ausschalten gilt nur für heute');
  await lock();
  await setClock('2027-01-14 04:43:50');
  await check('Sonnenaufgang läuft', phase, 'sunrise', 60);
  await check('Display bei Regen eingeschaltet',awake,true);
  await check('Regenbild sichtbar',()=>page("!document.getElementById('morningCanvas').hidden && document.getElementById('morningCanvas').width > 0"),true);
  await page("document.getElementById('stop').click()");
  await check('Ton ist aus', sounding, false);
  await check('Android weckt am Freitag', systemAlarm, '2027-01-15 05:04');

  // Die ersten beiden Tage decken Alpen und Regen ab. Die übrigen Szenen erhalten
  // jeweils einen eigenen Wecktermin. Der Zeitsprung bleibt unter sieben Tagen.
  const mornings = [15,18,19,20,21,22,25,26,27];
  for (const [index, scene] of [1,2,3,4,5,7,8,9].entries()) {
    title('Gesperrtes Display · Szene ' + scene);
    await page(`${UI}.setScene(${scene})`);
    await check('Szene übernommen',()=>page('window.Sunrise.routine().selected'),scene);
    if(scene===1){
      sh('dumpsys battery unplug; cmd power set-mode 1');
      await check('Energiesparmodus aktiv',()=>page('JSON.parse(alarmNative.status()).saver'),true);
    }
    if(scene===2){
      sh('cmd notification set_dnd alarms');
      await check('Nicht stören mit Wecker-Ausnahme',()=>page('JSON.parse(alarmNative.status()).dnd'),true);
    }
    await lock();
    await check('Display aus',awake,false);
    await setClock(`2027-01-${mornings[index]} 04:43:50`);
    await check('Licht startet',phase,'sunrise',60);
    await check('Display an',awake,true);
    await check('Gewählte Szene läuft',()=>page('activeMix().scene'),scene);
    await check('Bild sichtbar',()=>page("!document.getElementById('morningCanvas').hidden"),true);
    const mem=sh('dumpsys meminfo '+PKG).match(/TOTAL PSS:\s*(\d+)/);
    if(mem) report.push('Szene '+scene+' · App-PSS im Emulator '+mem[1]+' KiB');
    if(scene===1 || scene===2){
      await setClock(`2027-01-${mornings[index]} 05:03:48`);
      await check('Weckton im Sondermodus',()=>sounding() && foreground(),true,60);
      await getUp();
      if(scene===1) sh('cmd power set-mode 0; dumpsys battery reset');
      if(scene===2) sh('cmd notification set_dnd off');
    } else {
      await page("document.getElementById('stop').click()");
    }
    await check('Nächster Termin',systemAlarm,`2027-01-${mornings[index+1]} 05:04`);
  }

  title('Beschädigter eigener Ton: nativer Ersatzton');
  await page(`alarmNative.saveCustom('defekt.wav','bm90LWF1ZGlv')`);
  await page(`(() => {const ui=${UI};ui.SunriseUI.customReady();ui.flush();ui.document.getElementById('panel').close();})()`);
  await check('Startseite nennt den Namen der Datei',()=>page(`${UI}.document.getElementById('tone').textContent.includes('defekt ·')`),true);
  await check('Defekter eigener Ton im Weckplan',()=>ringPrefsXml().includes('>custom</string>'),true);
  await lock();
  await setClock('2027-01-27 05:03:45');
  await check('Ersatzton erklingt',()=>sounding()&&foreground(),true,60);
  await check('Notfallton protokolliert',()=>sh(`cat /data/user_de/0/${PKG}/shared_prefs/alarm_log.xml`).includes('Notfall-Ton gestartet')||sh(`cat /data/user_de/0/${PKG}/shared_prefs/alarm_log.xml`).includes('Fallback sound started'),true);
  await getUp();
  await check('Ton beendet',sounding,false);
  await page(`${UI}.setScene(0)`);
  await check('Nächster Termin unverändert',systemAlarm,'2027-01-28 05:04');

  title('Neustart in der Nacht, Handy noch nicht entsperrt');
  sh('locksettings set-pin 1234');
  adb('reboot');
  await sleep(10_000);
  await waitForBoot();
  await root();
  sh('cmd alarm set-timezone Europe/Berlin'); // geht auf neueren Emulatoren beim Neustart verloren
  await check('Handy ist noch gesperrt (vor dem ersten Entsperren)', () => /RUNNING_LOCKED/.test(sh('dumpsys user')), true, 60);
  await check('Android kennt den Wecker noch', systemAlarm, '2027-01-28 05:04', 60);
  await setClock('2027-01-28 05:03:45');
  await check('Klingelt ohne Entsperren', () => sounding() && foreground(), true, 60);
  sh(`am broadcast -a ${PKG}.DISMISS -n ${PKG}/.AlarmReceiver`);
  await check('Ton ist aus', sounding, false);
  await check('Android weckt am Freitag', systemAlarm, '2027-01-29 05:04');
  /* ---------- Sunrise Intelligence 2: Automatik, Urlaub, Ausfälle (alles synthetische Testdaten) ---------- */
  title('Automatik: erst nach ausdrücklicher Zustimmung, dann innerhalb der Grenzen');
  sh('locksettings clear --old 1234');
  const openApp = async () => {
    sh('input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard');
    sh(`am start -W -n ${PKG}/.MainActivity`);
    await check('Seite ist bereit', () => page(`!!(window.Sunrise && ${UI}.SunriseUI)`), true, 60);
  };
  await setClock('2027-01-28 20:00:00');
  await settleGoogle();
  sh(`appops set ${PKG} GET_USAGE_STATS allow`);
  sh(`pm grant ${PKG} android.permission.READ_CALENDAR`);
  const calendarUri = 'content://com.android.calendar';
  sh(`content insert --uri '${calendarUri}/calendars?caller_is_syncadapter=true&account_name=wecktest&account_type=LOCAL' ` +
    '--bind account_name:s:wecktest --bind account_type:s:LOCAL --bind name:s:wecktest --bind calendar_displayName:s:Wecktest ' +
    '--bind calendar_color:i:1 --bind calendar_access_level:i:700 --bind ownerAccount:s:wecktest --bind sync_events:i:1 --bind visible:i:1');
  const calendarId = /_id=(\d+)/.exec(sh(`content query --uri ${calendarUri}/calendars --projection _id --where "account_name='wecktest'"`))[1];
  /** Ganztägiger Eintrag wie in Android üblich: Mitternacht UTC, Ende ausschließlich */
  const addEvent = (name, from, until) => sh(`content insert --uri ${calendarUri}/events --bind calendar_id:i:${calendarId} --bind title:s:'${name}' ` +
    `--bind allDay:i:1 --bind dtstart:l:${Date.parse(from + 'T00:00:00Z')} --bind dtend:l:${Date.parse(until + 'T00:00:00Z')} --bind eventTimezone:s:UTC`);
  const removeEvents = () => sh(`content delete --uri ${calendarUri}/events --where "calendar_id=${calendarId}"`);
  await openApp();
  await check('Lernen eingeschaltet', () => page('MorgenlichtIntelligence.setLearning(true)'), true);
  const freeDays = ['02', '03', '09', '10', '16', '17', '23', '24'].map((d) => ({ date: '2027-01-' + d, wake: 450, evening: null, active: 30 }));
  await check('Freie Tage mit Rhythmus 07:30', () => page('MorgenlichtIntelligence.saveHistory(' + JSON.stringify(JSON.stringify(freeDays)) + ')'), true);
  const configure = (config) => page('MorgenlichtIntelligence.saveConfig(' + JSON.stringify(JSON.stringify(config)) + ')');
  const limits = { fixed: [1, 1, 1, 1, 1, 0, 0], relax: true, free: { earliest: '05:00', latest: '10:00', shift: 180 } };
  await check('Grenzen gespeichert', () => configure({ mode: 'adaptive', ...limits }), true);
  addEvent('Urlaub Familie', '2027-01-29', '2027-02-10');
  await check('Kalender mit genauem Titel gewählt', () => page(`MorgenlichtIntelligence.setCalendars('["${calendarId}"]','["Urlaub"]')`), true);
  const vacation = () => page('JSON.stringify(JSON.parse(MorgenlichtIntelligence.vacationDays()).days)');
  await check('Urlaub anderer mit anderem Titel zählt nicht', vacation, '[]');
  addEvent('Urlaub', '2027-01-29', '2027-02-02');
  await check('Mehrtägiger Urlaub: alle vier Tage, Ende ausschließlich', vacation, JSON.stringify(['2027-01-29', '2027-01-30', '2027-01-31', '2027-02-01']));
  const click = (selector) => page(`${UI}.document.querySelector(${JSON.stringify(selector)}).click()`);
  const closePanel = () => page(`${UI}.document.getElementById('panel').close()`);
  await page(`${UI}.intelligencePanel()`);
  await click('#intelModes [data-mode=auto]');
  await sleep(1500);
  await check('Ohne Bestätigung bleibt der Wochenplan', systemAlarm, '2027-01-29 05:04');
  await click('#autoConfirm');
  evidence('panel');
  await closePanel();
  await check('Urlaub: Automatik weckt um 07:30', systemAlarm, '2027-01-29 07:30');
  await check('Startseite nennt Zeit und Grund', () => page(`${UI}.document.getElementById('intelLine').textContent`),
    (v) => /07:30/.test(v) && /05:04/.test(v));
  evidence('start');
  await page(`${UI}.intelligencePanel()`);
  await click('#intelUndo');
  await closePanel();
  await check('Zurücknehmen stellt die alte Zeit her', systemAlarm, '2027-01-29 05:04');
  await sleep(3000);
  await check('Die Automatik setzt sie nicht wieder ein', systemAlarm, '2027-01-29 05:04');

  title('Android beendet die App, während es klingelt');
  await lock();
  await setClock('2027-01-29 05:03:45');
  await check('Es klingelt', () => sounding() && foreground(), true, 60);
  await sleep(3000);
  sh(`kill -9 $(pidof ${PKG})`);
  await check('App ist beendet', () => sh(`pidof ${PKG} || true`).trim() !== '' || sounding(), false, 10);
  await setClock('2027-01-29 05:09:30');
  await check('Der Sicherheitsalarm klingelt weiter', () => sounding() && foreground(), true, 60);
  sh(`am broadcast -a ${PKG}.DISMISS -n ${PKG}/.AlarmReceiver`);
  await check('Ton ist aus', sounding, false);
  await check('Nächster Termin ist Montag', systemAlarm, '2027-02-01 05:04');

  title('Urlaub wird nachts gelöscht: wieder die alte Weckzeit');
  await setClock('2027-01-29 20:00:00');
  await openApp();
  await check('Montag ist noch Urlaub: 07:30', systemAlarm, '2027-02-01 07:30', 60);
  await lock();
  removeEvents();
  await setClock('2027-02-01 04:33:50');
  await check('Ohne Urlaub wieder 05:04', systemAlarm, '2027-02-01 05:04', 60);
  await check('Zurücknahme steht im Weckprotokoll', () => /Urlaub nicht mehr bestätigt|no longer confirmed/.test(sh(`cat /data/user_de/0/${PKG}/shared_prefs/alarm_log.xml`)), true);
  await setClock('2027-02-01 05:03:45');
  await check('Klingelt um 05:04', () => sounding() && foreground(), true, 60);
  await getUp();
  await check('Ton ist aus', sounding, false);
  await check('Dienstag nach Wochenplan, kein zweites Klingeln', systemAlarm, '2027-02-02 05:04');

  title('Urlaub besteht weiter: verschobener Wecker klingelt genau einmal');
  addEvent('Urlaub', '2027-02-02', '2027-02-03');
  await setClock('2027-02-01 20:00:00');
  sh('input keyevent KEYCODE_HOME');
  await sleep(1500);
  await openApp();
  await check('Dienstag 07:30', systemAlarm, '2027-02-02 07:30', 60);
  await lock();
  await setClock('2027-02-02 04:33:50');
  await check('Urlaub bestätigt', () => /Urlaub bestätigt|Vacation confirmed/.test(sh(`cat /data/user_de/0/${PKG}/shared_prefs/alarm_log.xml`)), true, 60);
  await check('Es bleibt bei 07:30', systemAlarm, '2027-02-02 07:30');
  await setClock('2027-02-02 05:04:30');
  await check('Zur alten Zeit bleibt es still', sounding, false);
  await page(`${UI}.exception('once','06:10');${UI}.document.getElementById('panel').close()`);
  await sleep(2000);
  await check('Ausnahme für morgen lässt den heutigen Wecker stehen', systemAlarm, '2027-02-02 07:30');
  await setClock('2027-02-02 07:29:45');
  await check('Klingelt um 07:30', () => sounding() && foreground(), true, 60);
  await getUp();
  await check('Ton ist aus', sounding, false);
  await check('Eigene Ausnahme gilt morgen', systemAlarm, '2027-02-03 06:10');
  await page(`${UI}.exception('once','');${UI}.document.getElementById('panel').close()`);
  await check('Danach wieder Wochenplan', systemAlarm, '2027-02-03 05:04');

  title('Automatik aus, Zeitzone, App-Update');
  await page(`${UI}.intelligencePanel()`);
  await click('#intelModes [data-mode=manual]');
  await closePanel();
  await check('Manuell: Wochenplan', systemAlarm, '2027-02-03 05:04');
  sh('cmd alarm set-timezone Europe/London');
  await check('Andere Zeitzone: 05:04 Ortszeit', systemAlarm, '2027-02-03 06:04', 30);
  sh('cmd alarm set-timezone Europe/Berlin');
  await check('Zurück in Berlin: 05:04', systemAlarm, '2027-02-03 05:04', 30);
  adb('install', '-r', APK);
  await check('Nach dem App-Update noch gestellt', systemAlarm, '2027-02-03 05:04', 30);
  await openApp();
  await check('Einstellungen nach dem Update erhalten', () => page('JSON.parse(MorgenlichtIntelligence.overview()).config.mode'), 'manual');
  await check('Kalenderwahl nach dem Update erhalten', () => page('JSON.parse(MorgenlichtIntelligence.overview()).titles.join()'), 'Urlaub');
  await page(`${UI}.healthPanel()`);
  await check('Gesundheitscheck zeigt alle Punkte', () => page(`${UI}.document.querySelectorAll('#healthList .health').length`), 9);
  evidence('gesundheit');
  await closePanel();
  removeEvents();

  /* ---------- Alltag-Extras (synthetische Termine, nachgebaute Hue Bridge) ---------- */
  title('Alltag-Extras: ab Werk aus, Abend-Check schlägt nur vor');
  const extras = () => page('MorgenlichtExtras.config()').then(JSON.parse);
  const protocol = () => sh(`cat /data/user_de/0/${PKG}/shared_prefs/alarm_log.xml`);
  /** Sichtbare Hinweise der App als "kanal:nummer". Regel 9: nie mehr als einer gleichzeitig. */
  const notices = () => [...sh('dumpsys notification --noredact').split('mArchive')[0]
    .matchAll(new RegExp(`NotificationRecord\\([^\\n]*pkg=${PKG.replaceAll('.', '\\.')} [^\\n]*? id=(\\d+)[^\\n]*?channel=(\\w+)`, 'g'))]
    .map((m) => m[2] + ':' + m[1]).join(' ');
  /** Einstellung direkt in der Datei der App ändern (nur im Debug-Bau möglich) */
  const FILE = 'no_backup/sunrise-extras.json';
  const patch = (change) => {
    const data = { ...JSON.parse(sh(`run-as ${PKG} cat ${FILE}`)), ...change };
    sh(`echo ${Buffer.from(JSON.stringify(data)).toString('base64')} | run-as ${PKG} sh -c 'base64 -d > ${FILE}'`);
  };
  const clockAt = (ms) => sh(`date @${Math.round(ms / 1000)}`);
  const set = (id, value) => page(`(() => { const e = ${UI}.document.getElementById('${id}');
    if (e.type === 'checkbox') e.checked = ${JSON.stringify(value)}; else e.value = ${JSON.stringify(value)}; e.onchange({ target: e }); })()`);
  const text = (id) => page(`${UI}.document.getElementById('${id}').textContent`);
  await check('Alle Extras sind aus', async () => {
    const x = await extras();
    return [x.awake, x.evening, x.first, x.morning, x.frost, !!x.hue, x.sleepPermission].join();
  }, '0,,false,false,0,false,false');
  await page(`${UI}.extrasPanel()`);
  await check('Öffnen ändert keinen Wecker', systemAlarm, '2027-02-03 05:04');
  await set('xFirst', true);
  await set('xMorning', true);
  await set('xAwake', '3');
  await set('xEvening', true);
  await check('Schalter gespeichert', async () => { const x = await extras(); return [x.awake, x.evening, x.first, x.morning].join(); }, '3,21:00,true,true');
  await page(`MorgenlichtExtras.save(${JSON.stringify(JSON.stringify({ calendars: [calendarId] }))})`);
  evidence('extras');
  await closePanel();
  const timed = (name, from, until) => sh(`content insert --uri ${calendarUri}/events --bind calendar_id:i:${calendarId} --bind title:s:'${name}' ` +
    `--bind dtstart:l:${Date.parse(from + ':00+01:00')} --bind dtend:l:${Date.parse(until + ':00+01:00')} --bind eventTimezone:s:Europe/Berlin`);
  timed('Zahnarzt', '2027-02-03T06:00', '2027-02-03T07:00');
  sh('input keyevent KEYCODE_HOME');
  await setClock('2027-02-02 20:59:45');
  await check('Abend-Check ist da, als einziger Hinweis', notices, 'abend:8', 60);
  await check('Hinweis nennt Termin und Vorschlag', () => { const n = sh('dumpsys notification --noredact'); return n.includes('Zahnarzt') && n.includes('04:30'); }, true);
  await check('Der Vorschlag allein stellt nichts um', systemAlarm, '2027-02-03 05:04');
  sh(`am start -W -n ${PKG}/.MainActivity --ez open_extras true`);
  await check('Antippen zeigt den Vorschlag', () => text('xApply'), (v) => /04:30/.test(v), 60);
  await click('#xApply');
  await check('Bestätigt: einmalig 04:30', systemAlarm, '2027-02-03 04:30');

  title('Lampen nicht erreichbar: Der Wecker klingelt trotzdem');
  patch({ hue: { ip: '192.168.178.30', key: 'x', pin: 'y', group: '11111111-2222-4333-8444-555555555555', room: 'Test', on: true, level: 80 } });
  await lock();
  await setClock('2027-02-03 04:29:45');
  await check('Klingelt pünktlich', () => sounding() && foreground(), true, 60);
  await check('Weckbildschirm nennt den nächsten Termin', () => page("document.getElementById('nextEvent').textContent"), (v) => /Zahnarzt/.test(v) && /0?6:00/.test(v));
  evidence('termin');
  await check('Ausfall steht im Weckprotokoll', () => /Lampen nicht erreichbar|Lamps not reachable/.test(protocol()), true, 40);
  patch({ hue: undefined });

  title('Bist du wirklich wach? Ohne Antwort klingelt es noch einmal');
  const awakeState = () => page('MorgenlichtExtras.awakeState()').then(JSON.parse);
  await getUp();
  await check('Ton ist aus', sounding, false);
  await check('Nächster Tag ist schon gestellt', systemAlarm, '2027-02-04 05:04');
  await check('Nachfrage in drei Minuten', async () => Math.round(((await awakeState()).ask - deviceNow()) / 60_000), 3);
  await page("document.getElementById('agendaDlg').close()");
  let round = await awakeState();
  clockAt(round.ask - 5000);
  await check('Frage ist da, als einziger Hinweis', notices, 'wach:9', 60);
  await check('Frage steht auch in der offenen App', () => page("document.getElementById('awakeDlg').open"), true);
  await check('Während der Frage bleibt es still', sounding, false);
  evidence('wach');
  await lock();
  clockAt(round.ring - 5000);
  await check('Ohne Antwort klingelt es wieder', () => sounding() && foreground(), true, 60);
  await check('Weckbildschirm ist wieder da', phase, 'ring');
  await getUp();
  await check('Ton ist aus', sounding, false);
  await check('Folgetag bleibt gestellt', systemAlarm, '2027-02-04 05:04');

  title('Nachfrage übersteht ein App-Update, „Ja, ich bin wach“ beendet sie');
  round = await awakeState();
  adb('install', '-r', APK);
  await sleep(3000);
  clockAt(round.ask - 5000);
  await check('Frage kommt auch ohne offene App', notices, 'wach:9', 60);
  sh(`am broadcast -a ${PKG}.AWAKE_YES -n ${PKG}/.ExtrasReceiver`);
  await check('Danach steht wieder nur der nächste Wecker da', () => /^abend|^wecker|:8$/.test(notices()) && !notices().includes(' '), true);
  clockAt(round.ring + 5000);
  await sleep(8000);
  await check('Bestätigt: kein weiteres Klingeln', sounding, false);
  await check('Folgetag bleibt gestellt', systemAlarm, '2027-02-04 05:04');

  title('Widget: erst nachfragen, dann überspringen');
  const widget = () => sh(`am broadcast -a ${PKG}.WIDGET_SKIP -n ${PKG}/.ExtrasReceiver`);
  widget();
  await sleep(9000);
  await check('Ein Tipp allein ändert nichts', systemAlarm, '2027-02-04 05:04');
  widget();
  await sleep(1000);
  widget();
  await check('Zwei Tipps überspringen nur den nächsten', systemAlarm, '2027-02-05 05:04');

  title('Frost: früher nur als Vorschlag');
  await setClock('2027-02-03 20:30:00');
  await openApp();
  await editTime('05:04');
  await check('Wieder Donnerstag', systemAlarm, '2027-02-04 05:04');
  await check('Frost eingeschaltet', () => page(`MorgenlichtExtras.save('{"frost":10}')`), true);
  patch({ weather: { date: '2027-02-04', min: -3, at: deviceNow() } });
  const suggestion = () => page("(() => { const x = JSON.parse(MorgenlichtExtras.outlook()); return [x.suggest || '', x.reason || ''].join(); })()");
  await check('Bei -3 Grad: 04:50 statt 05:04', suggestion, '04:50,frost');
  patch({ weather: { date: '2027-02-04', min: 4, at: deviceNow() } });
  await check('Bei +4 Grad kein Vorschlag', suggestion, ',');
  await check('Wecker unverändert', systemAlarm, '2027-02-04 05:04');

  title('Philips Hue: nachgebaute Bridge im Netz');
  const control = async (what) => (await fetch('http://127.0.0.1:9444/' + what, { signal: AbortSignal.timeout(10_000) })).json();
  // Unter Linux darf sonst nur root den Anschluss 443 öffnen
  if (process.platform === 'linux') try { execFileSync('sudo', ['-n', 'sysctl', '-w', 'net.ipv4.ip_unprivileged_port_start=443'], { stdio: 'ignore' }); } catch {}
  const bridge = spawn(process.execPath, [fileURLToPath(new URL('./hue-bruecke.mjs', import.meta.url))], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    await new Promise((resolve, reject) => {
      bridge.stdout.once('data', resolve);
      bridge.once('exit', () => reject(new Error('Nachgebaute Bridge startet nicht')));
    });
    sh('svc wifi enable; svc data enable');
    await check('Emulator erreicht den Rechner', () => sh('ping -c 1 -W 2 10.0.2.2 >/dev/null 2>&1 && echo ja || echo nein').trim(), 'ja', 90);
    await page(`${UI}.extrasPanel()`);
    const pair = (ip) => page(`(() => { const d = ${UI}.document; d.getElementById('xHueIp').value = '${ip}'; d.getElementById('xHuePair').click(); })()`);
    const before = await text('xHueState');
    await pair('8.8.8.8');
    await check('Adresse außerhalb des WLANs wird abgelehnt', () => text('xHueState'), (v) => v.includes('192.168.178.30'));
    await pair('10.0.2.2');
    await check('Ohne Knopfdruck keine Verbindung', async () => (await text('xHueState')) === before && (await control('log')).some((x) => x.path === '/api'), true);
    await control('knopf');
    await pair('10.0.2.2');
    await check('Nach dem Knopfdruck: Raum zur Auswahl', () => text('xHueList'), 'Schlafzimmer', 30);
    await click('#xHueList button');
    await check('Raum gewählt, Lampen an', async () => { const x = (await extras()).hue; return [x.room, x.on, x.level].join(); }, 'Schlafzimmer,true,80');
    await check('Schlüssel der Bridge bleibt in Android', async () => /schluessel|"key"|"pin"/.test(JSON.stringify(await extras())), false);
    evidence('hue');
    await closePanel();
    const puts = async (from) => (await control('log')).slice(from).filter((x) => x.method === 'PUT').map((x) => x.body);
    let mark = (await control('log')).length;
    await lock();
    await setClock('2027-02-04 04:43:50');
    await check('Lichtbeginn: gedimmt und warm, dann langsam heller', async () => {
      const [dim, rise] = await puts(mark);
      return !!rise && dim.dimming.brightness === 1 && dim.color_temperature.mirek === 500 &&
        rise.dimming.brightness === 80 && rise.dynamics.duration > 15 * 60_000 && rise.dynamics.duration <= 20 * 60_000;
    }, true, 60);
    await check('Sonnenaufgang läuft auch auf dem Handy', phase, 'sunrise');
    mark = (await control('log')).length;
    await page("document.getElementById('stop').click()");
    await check('Für heute aus: Lampen gehen aus', async () => JSON.stringify((await puts(mark)).at(-1) || null), '{"on":{"on":false}}', 30);
    await check('Nächster Termin', systemAlarm, '2027-02-05 05:04');
    await control('tausch');
    mark = (await control('log')).length;
    await page('MorgenlichtExtras.hueTest()');
    await sleep(15_000);
    await check('Fremdes Gerät mit anderem Zertifikat bekommt nichts', async () => (await control('log')).length - mark, 0);
  } finally {
    sh('svc wifi disable; svc data disable');
    await control('ende').catch(() => bridge.kill());
  }
  removeEvents();
} catch (error) {
  failed++;
  const line = 'FEHLER Abbruch: ' + (error.stack || error);
  console.log(line);
  report.push(line);
  const tool = (...a) => { try { return execFileSync(a[0], a.slice(1), { encoding: 'utf8', timeout: 20_000 }); } catch (e) { return String(e.message); } };
  console.log('Geräte: ' + tool('adb', 'devices', '-l') + 'Emulator-Prozess: ' + tool('pgrep', '-a', 'qemu').slice(0, 200));
  if (alive()) console.log(tool('adb', 'logcat', '-d', '-t', '400', '*:W').slice(-12_000));
  if (!alive()) console.log('Emulator ist nicht mehr erreichbar: Lauf wiederholen, die App wurde nicht zu Ende geprüft.');
  evidence('abbruch');
}
evidence('ende');
if (alive()) {
  try { console.log('\nWeckprotokoll der App:\n' + sh(`cat /data/user_de/0/${PKG}/shared_prefs/alarm_log.xml`)); } catch {}
}
const result = failed ? `\nWecktest NICHT bestanden (${failed} Fehler)` : '\nWecktest bestanden';
console.log(result);
writeFileSync(`${OUT}/bericht.txt`, report.join('\n') + result + '\n');
process.exit(failed ? 1 : 0);
