/* Sunrise Clock – Bedienung und Weckablauf */
'use strict';
const Z = window.MorgenlichtZeit;
const LANG = window.MorgenlichtSprache;
const t = LANG.t;
Z.setLanguage(LANG.lang);
const K = window.MorgenlichtKlang;
const $ = id => document.getElementById(id);

// Alarmzustand unabhängig vom sichtbaren V6-Profil. Alte Speicherwerte bleiben lesbar.
let wake = '07:00', duration = '30', volumeValue = 70, brightnessValue = 100;
let lightOn = true, clockOn = true, agendaOn = false, dawnSound = true, brightnessOn = true;
let snooze = '9', sleep = '0', scene = 'flat', vibrate = true, sleepSound = true;
let message = '', resumeAvailable = false;
const stage = $('stage');
const alarmNative = window.MorgenlichtAlarm || null; // Systemalarm, nur in der Android-App vorhanden
const calendar = window.MorgenlichtKalender || null; // nur in der Android-App vorhanden
const extrasNative = window.MorgenlichtExtras || null; // freiwillige Extras, nur in der Android-App vorhanden
const customFile = $('customFile');
const confirmDlg = $('confirm');
const flashDlg = $('flashDlg');
const diagDlg = $('diagDlg');
const fmtTime = new Intl.DateTimeFormat(LANG.locale, {hour:'2-digit', minute:'2-digit'});
const fmtDate = new Intl.DateTimeFormat(LANG.locale, {weekday:'long', day:'numeric', month:'long'});
const canVibrate = typeof navigator.vibrate === 'function';
const canWakeLock = 'wakeLock' in navigator;
const stillMotion = matchMedia('(prefers-reduced-motion: reduce)');
const SET_KEY = 'morgenlicht';
const RUN_KEY = 'morgenlicht-run';
const SOUNDS = ['sea', 'forest', 'rain', 'brook', 'river', 'nightingale', 'frogs', 'storm', 'custom'];
/** Ersatz, falls eine Aufnahme nicht geladen werden kann (z. B. als lokale Datei geöffnet) */
const SYNTH_FALLBACK = {brook:'rain', river:'sea', nightingale:'forest', frogs:'forest', storm:'rain'};
const AUTO_SNOOZE_MS = 20 * 60000;   // nach 20 Min. Klingeln ohne Reaktion automatisch schlummern
const AUTO_SNOOZE_MAX = 3;           // danach endet der Wecker
const SLEEP_ONLY_DEFAULT = 20;
const END_COLOR = [255, 245, 196];

let selected = 'sea';
let days = [];
let dayTimes = {}; // eigene Weckzeit je Wochentag (0 = Sonntag), leer = Standardzeit
let context, buffers;
let customInfo = null, customBuffer = null;
let playback = null, sampleTimer, vibTimer;
let currentRun = null, tickTimer, controlsTimer, flashTimer;
let screenLock = null, screenFallback = null, battery = null;
let starting = false;
let savedRun = null;
let installEvent = null;
let diagText = '';

/* ---------- Einstellungen ---------- */
try {
  const s = JSON.parse(localStorage.getItem(SET_KEY) || '{}');
  if (Z.parseTime(s.wake)) wake = s.wake;
  if ([10, 15, 20, 25, 30].includes(Number(s.duration))) duration = String(s.duration);
  if (SOUNDS.includes(s.selected)) selected = s.selected;
  if (s.dayTimes && typeof s.dayTimes === 'object') dayTimes = Object.fromEntries(Object.entries(s.dayTimes).filter(([d, t]) => d >= 0 && d <= 6 && Z.parseTime(t)));
  if (Array.isArray(s.days)) days = [...new Set(s.days.filter(d => Number.isInteger(d) && d >= 0 && d <= 6))];
  if (Number(s.volume) >= 10 && Number(s.volume) <= 100) volumeValue = String(s.volume);
  if (['5','9','10','15'].includes(s.snooze)) snooze = s.snooze;
  if (['0','10','20','30','45','60'].includes(s.sleep)) sleep = s.sleep;
  if (s.scene === 'sun') scene = 'sun';
  if (Number(s.brightness) >= 10 && Number(s.brightness) <= 100) brightnessValue = String(s.brightness);
  if (typeof s.lightOn === 'boolean') lightOn = s.lightOn;
  if (typeof s.brightnessOn === 'boolean') brightnessOn = s.brightnessOn;
  if (typeof s.clockOn === 'boolean') clockOn = s.clockOn;
  if (typeof s.agendaOn === 'boolean') agendaOn = s.agendaOn;
  // Neuer Schlüssel: Der Ton steigt jetzt mit dem ganzen Sonnenaufgang und ist standardmäßig an
  if (typeof s.dawnRise === 'boolean') dawnSound = s.dawnRise;
  if (typeof s.vibrate === 'boolean') vibrate = s.vibrate;
  if (typeof s.sleepSound === 'boolean') sleepSound = s.sleepSound;
} catch {}

// V6 zeigt den von Android bestätigten Termin an.
const frame = $('sunrise');
const ui = () => frame.contentWindow?.SunriseUI;
const profilePlan = window.SunrisePlan;
let routine = null, pending = null;
try { routine = JSON.parse(localStorage.getItem(SET_KEY))?.routine || null; } catch {}
function nativePlan(){
  try {const p=JSON.parse(alarmNative?.getPlan() || '{}');return Number.isFinite(p.end)?p:{start:0,end:0,failed:!!p.failed}} catch {return {start:0,end:0}}
}
/** Datum, dessen automatische Anpassung Android nachts zurückgenommen hat */
function autoReverted(){try{return alarmNative?.autoReverted?.() || ''}catch{return ''}}
function armedEnd(){const end=nativePlan().end;return end>Date.now()?end:0}
function refreshHome(){ui()?.render()}
function applyRoutine(data, sync=true){
  const plan=profilePlan.schedule(data);
  routine=data;
  const opt=data.s;
  days=plan.days; dayTimes=plan.times; wake=plan.wake;
  duration=opt.duration;lightOn=opt.light;clockOn=opt.night;
  brightnessOn=true;brightnessValue=opt.brightness;
  volumeValue=opt.volume;dawnSound=opt.early && !(opt.preBuzz && vibrate && canVibrate && alarmNative);
  sleep='0';
  applyClock();save(sync);
}
window.morgenlichtBack = () => {
  if (starting || !stage.hidden) return true;
  const dialog = flashDlg.open ? flashDlg : document.querySelector('dialog[open]');
  if (dialog) { dialog.close(); return true; }
  return ui()?.back() || false;
};
window.Sunrise={
  state(){
    const plan=nativePlan(),warningRows=alarmNative && plan.end>Date.now()?systemWarnings():[];
    const warning=warningRows.find(w=>w[0]==='warn');
    const confirmed=!!warningRows?.some(row=>row[3]==='confirmed');
    return {confirmed,earlier:warningRows.some(row=>row[3]==="earlier"),end:armedEnd(),start:plan.start||0,warning:warning?warning[1]:'',native:!!alarmNative,en:LANG.lang==='en',
      resume:!alarmNative&&resumeAvailable&&!currentRun,
      message:plan.failed?t('Der Wecker konnte nicht beim System angemeldet werden.'):message,
      saved:localStorageSafe()?{days,times:dayTimes,wake:wake,
        id:['sea','rain','forest','brook','river','nightingale','frogs','storm'].indexOf(selected),
        options:{duration:+duration,light:lightOn,brightness:brightness()*100,
        early:dawnSound,night:clockOn,volume:+volumeValue}}:null}
  },
  /** Android-App: sofort stellen, ohne zweiten Schritt. Im Browser bleibt die Bestätigung, weil dort die Nachtansicht startet. */
  arm(data){
    if(currentRun||starting)return;
    if(!alarmNative){pending=data;openConfirm();return}
    applyRoutine(data, false);
    try { alarmNative.requestNotifications(); } catch {}
    armNative();
  },
  /** Geänderte Einstellungen (Profil, Licht, Ton) sofort in den gestellten Wecker übernehmen */
  sync(data){
    if(!alarmNative||currentRun||starting||!armedEnd())return false;
    applyRoutine(data);
    return true;
  },
  routine(){return routine},
  /** V6-Vorschau oder -Einschlaflicht läuft: In der Android-App bleibt das Display so lange an. */
  graphicsLimit(){
    try{return alarmNative?.graphicsLimit?.() || 0}catch{return 0}
  },
  charging(){try{return !!alarmNative?.charging?.()}catch{return false}},
  idle(){return !currentRun && !starting && stage.hidden && !document.querySelector('dialog[open]')},
  nightLight(level=0.01){setBacklight(level)},
  awake(on){try{alarmNative?.previewAwake?.(!!on)}catch{}},
  /** V6-Vorschau: Helligkeit wie im echten Sonnenaufgang ('sunrise' mit Fortschritt, 'ring', sonst Systemwert). */
  light(phase,progress,on){setBacklight(Z.backlight(phase,progress,on))},
  cancel(){
    try { alarmNative?.cancel(); } catch {}
    clearRun();
    message = t('Wecker ausgeschaltet.');
    refreshHome();
  },
  diagnostics(){void runDiagnostics()},
  reverted:autoReverted,
  /** Voraussetzungen für zuverlässiges Wecken; null im Browser */
  health(){
    if(!alarmNative)return null;
    let status={};
    try{status=JSON.parse(alarmNative.status())}catch{}
    return frame.contentWindow.SunriseIntelligence.health(status,!!armedEnd());
  },
  fix(kind){try{alarmNative?.openSettings(kind)}catch{}},
  history(){alarmNative?.history?.()},
  update(){alarmNative?.checkUpdate?.()},
  extras(){
    return {snooze,vibrate,canVibrate,agendaOn,calendar:!!calendar,custom:customInfo?.name,install:!!installEvent};
  },
  /** Dateiname des eigenen Tons; in der App der, den Android wirklich gespeichert hat */
  customName(){try{return alarmNative?.customName ? alarmNative.customName() : customInfo?.name || ''}catch{return ''}},
  pickAudio(){customFile.click()},
  install(){installEvent?.prompt()},
  change(key,value){
    if(key==='snooze') snooze=value;
    else if(key==='vibrate') { vibrate=value; if(routine) dawnSound=routine.s.early && !(routine.s.preBuzz && vibrate && canVibrate && alarmNative); }
    else if(key==='agendaOn'){
      agendaOn=value;
      if(value) calendar?.requestPermission();
    } else return;
    save();
  },
  language(i){LANG.setChoice(i?'en':'de');location.reload()},
  resume(){if(savedRun) start({saved:savedRun},frame)}
};
function localStorageSafe(){try{return !!localStorage.getItem(SET_KEY)}catch{return false}}
frame.onload=refreshHome;
frame.src='sunrise/index.html';
window.addEventListener('focus',refreshHome);
confirmDlg.addEventListener('close',()=>{pending=null;refreshHome()});
function activeMix(end){
  return routine?profilePlan.resolve(routine,end||currentRun?.end||armedEnd()||Date.now()):null;
}
function drawRoutine(progress){
  const renderer=ui(), canvas=$('morningCanvas');
  if(!renderer||!routine||!routine.s.light)return false;
  canvas.hidden=false;canvas.style.opacity=String(brightness());
  stage.style.background='#000';
  try { renderer.draw(canvas,Math.max(0,Math.min(1,progress)),activeMix().scene,routine.s.sun,profilePlan.morningVariation(currentRun?.end || armedEnd() || Date.now(),routine.s.naturalMorning)); }
  catch { canvas.hidden=true; paint(progress); }
  return true;
}
function mixedVoice(ac,master,tracks){
  const voices=[];
  for(const [path,weight] of tracks){
    const source=ac.createBufferSource(),g=ac.createGain();
    source.buffer=buffers.recorded[path]||buffers.recorded.forest;
    if(!source.buffer){voices.push(K.buildVoice(ac,'forest',master,buffers,null));continue}
    g.gain.value=weight;source.loop=true;source.connect(g).connect(master);source.start();
    voices.push(source)
  }
  return {stop(){voices.forEach(v=>v.stop())}}
}

function save(sync=true) {
  try {
    localStorage.setItem(SET_KEY, JSON.stringify({
      routine, wake:wake, dayTimes, duration:duration, selected, days, volume:Number(volumeValue), brightness:Number(brightnessValue), lightOn:lightOn, clockOn:clockOn, agendaOn:agendaOn, dawnRise:dawnSound, brightnessOn:brightnessOn,
      snooze:snooze, sleep:sleep, scene:scene,
      vibrate:vibrate, sleepSound:sleepSound
    }));
  } catch {}
  // Android-App: geänderter Ton, Lautstärke usw. gelten auch für den schon gestellten Wecker
  if (sync && alarmNative) {
    try {
      const plan = nativePlan(), now = Date.now();
      if (plan.end > now) {
        // start 0 = Schlummern: Der neue Termin gilt erst danach
        const p = plan.start && !currentRun && !starting ? Z.plan(settingsNow(), Math.max(now,(plan.skipUntil||0)-1)) : null;
        if (p && (p.end !== plan.end || !p.shortened && p.start !== plan.start)) { nativeSchedule(p.start, p.end); refreshHome(); }
        else nativeRingSetup(plan.end);
      }
    } catch {}
  }
}
const brightness = () => brightnessOn ? Number(brightnessValue) / 100 : 1;
const dim = rgb => rgb.map(channel => Math.round(channel * brightness()));
const volume = () => routine && currentRun ? profilePlan.volumeAt(routine.s,currentRun.end) : Number(volumeValue)/100;
const setText = (id, text) => { const el = $(id); if (el.textContent !== text) el.textContent = text; };
const settingsNow = () => ({rules:routine ? profilePlan.rules(routine, autoReverted()) : {},wake:wake, days, times:dayTimes, lead:lightOn ? Number(duration) : 0, sleep:Number(sleep)});
const sleepOnlyMinutes = () => Number(sleep) || SLEEP_ONLY_DEFAULT;

/** Uhrzeit in der Nachtansicht ein- oder ausblenden */
function applyClock() { $('nightTime').hidden = !clockOn; }
applyClock();
/* ---------- Gespeicherter eigener Ton (IndexedDB) ---------- */
function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('morgenlicht', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function dbGet(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction('files').objectStore('files').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function dbSet(key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readwrite');
    tx.objectStore('files').put(value, key);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

/* ---------- Audio ---------- */
function ensureContext() {
  const AudioEngine = window.AudioContext || window.webkitAudioContext;
  if (!AudioEngine) throw new Error('audio');
  if (!context) {
    context = new AudioEngine();
    context.onstatechange = () => {
      if (currentRun?.ringing && context.state !== 'running') void ensureAudioRunning().then(updateAudioHint);
      updateAudioHint();
    };
  }
  if (!buffers) {
    buffers = K.makeBuffers(context);
    recordingsReady = loadRecordings();
  }
  return context;
}
/** Naturaufnahmen aus dem Ordner sounds laden; fehlen sie (z. B. als lokale Datei geöffnet), bleiben die erzeugten Klänge */
const RECORDINGS = {
  sea:'sounds/meer.wav', rain:'sounds/regen.wav', forest:'sounds/wald.wav',
  brook:'sounds/bach.wav', river:'sounds/fluss.wav', nightingale:'sounds/nachtigall.wav',
  frogs:'sounds/froesche.wav', storm:'sounds/gewitter.wav'
};
let recordingsReady = Promise.resolve();
function loadRecordings() {
  return Promise.all([...Object.entries(RECORDINGS),...profilePlan.paths.filter(path=>path?.startsWith('sunrise/')).map(path=>[path,path])].map(async ([kind, url]) => {
    try {
      const response = await fetch(url);
      if (!response.ok) return;
      buffers.recorded[kind] = buffers.recorded[url] = await decode(await response.arrayBuffer());
    } catch {}
  }));
}
/** Höchstens 3 Sekunden auf die Aufnahmen warten, sonst mit erzeugtem Klang weitermachen */
const waitForRecordings = () => Promise.race([recordingsReady, new Promise(resolve => setTimeout(resolve, 3000))]);
async function unlockAudio() {
  ensureContext();
  await context.resume();
  if (context.state !== 'running') throw new Error('audio');
}
async function ensureAudioRunning() {
  if (!context) return false;
  if (context.state === 'running') return true;
  try { await context.resume(); } catch {}
  return context.state === 'running';
}
function decode(arrayBuffer) {
  return new Promise((resolve, reject) => {
    const result = context.decodeAudioData(arrayBuffer, resolve, reject);
    if (result?.then) result.then(resolve, reject);
  });
}
async function loadCustom() {
  if (customBuffer) return;
  if (!customInfo) throw new Error('custom');
  try { customBuffer = K.prepareCustom(context, await decode(await customInfo.blob.arrayBuffer())); }
  catch { throw new Error('custom'); }
}

/** Android-App: Weckton über den Wecker-Kanal starten; false, wenn die Seite selbst spielen muss */
function nativeAsset(end) {
  if(routine)return routine.s.custom && alarmNative?.customName?.() ? 'custom' : activeMix(end).asset;
  let asset = RECORDINGS[selected] || RECORDINGS.sea;
  if (selected === 'custom') {
    let stored = '';
    try { stored = alarmNative.customName(); } catch {}
    asset = customInfo && stored === customInfo.name ? 'custom' : RECORDINGS.sea;
  }
  return asset;
}
function nativeAlarmStart(opts) {
  if (!alarmNative || typeof alarmNative.startSound !== 'function') return false;
  stopSound();
  try { return !!alarmNative.startSound(nativeAsset(), volume(), 0, !!opts.repeat, !!opts.preview); } catch { return false; }
}
/** Android-App: Ton über den Wecker-Kanal, der mit dem Sonnenaufgang bis zur Weckzeit lauter wird */
function nativeDawnStart(run, start, mix) {
  if (!alarmNative || typeof alarmNative.startDawn !== 'function') return false;
  stopWebSound();
  try { return !!alarmNative.startDawn(mix?.stagedNature ? mix.dawnAsset : nativeAsset(run.end),
    volume() * (mix?.stagedNature ? 0.32 : 1), start, run.end); } catch { return false; }
}
/**
 * Android-App: Ton, Lautstärke, Schlummerzeit, Vibration und den nächsten Wiederholungstermin ablegen.
 * Damit klingelt der Wecker auch ohne Seite – etwa nach einem nächtlichen Neustart vor dem ersten Entsperren.
 */
function nativeRingSetup(end) {
  if (!alarmNative || typeof alarmNative.setRing !== 'function' || !Number.isFinite(end)) return;
  let next = {start:0, end:0};
  if (days.length) { try { next = Z.plan(settingsNow(), end + 60000); } catch {} }
  const opt = routine?.s || {};
  alarmNative.setOptions?.(JSON.stringify({max:opt.maxSnooze,keys:opt.keys,safety:opt.safety,preBuzz:opt.preBuzz,
    weekday:opt.volume, weekend:opt.splitVolume ? opt.weekendVolume : opt.volume}));
  alarmNative.setRing(nativeAsset(end), routine?profilePlan.volumeAt(routine.s,end):volume(), Number(snooze) || 9, !!(vibrate && canVibrate), next.start || 0, next.end || 0);
  // Wochenplan für die App: Sie stellt den nächsten Tag dann auch selbst, falls die Seite nicht geöffnet wird
  if (typeof alarmNative.setWeekly === 'function') {
    const w = settingsNow();
    const cycle = routine && days.length && nativeAsset(end) !== 'custom' ? profilePlan.soundCycle(routine) : [];
    alarmNative.setWeekly(days.length ? JSON.stringify({wake:w.wake, days:w.days, times:w.times, lead:w.lead, rules:w.rules, cycle}) : '');
  }
}
function nativeSchedule(start, end) {
  nativeRingSetup(end);
  if (alarmNative.schedule(start, end) !== true) throw new Error('Alarm rejected');
}
/** Android-App: Der Weck-Dienst klingelt (oder klingelt schon); false, wenn die Seite selbst spielen muss */
function nativeRing() {
  if (!alarmNative || typeof alarmNative.ring !== 'function') return false;
  stopWebSound();
  try { return !!alarmNative.ring(); } catch { return false; }
}
/** Android-App: eigenen Ton als Datei ablegen, damit der Wecker-Kanal ihn spielen kann */
async function syncCustomNative(info = customInfo, replace = false) {
  if (!alarmNative || !info?.blob) return;
  if (!replace && alarmNative.customName() === info.name) return;
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(info.blob);
  });
  if (!alarmNative.saveCustom(info.name, data)) throw new Error('custom');
}
function startPlayback(mode, opts = {}) {
  stopSound();
  const ac = context, now = ac.currentTime, v = volume();
  if (v <= 0) return;
  const master = ac.createGain();
  master.gain.setValueAtTime(opts.from || 0.0001, now);
  master.connect(ac.destination);
  let kind = selected === 'custom' && !customBuffer ? 'sea' : selected;
  if (SYNTH_FALLBACK[kind] && !buffers.recorded[kind]) kind = SYNTH_FALLBACK[kind];
  const mix = routine && mode !== 'sample' ? activeMix() : null;
  const voice = routine?.s.custom && customBuffer
    ? K.buildVoice(ac, 'custom', master, buffers, customBuffer)
    : mix
      ? mixedVoice(ac, master, mode === 'alarm' ? mix.ringTracks : mix.tracks)
      : K.buildVoice(ac, kind, master, buffers, customBuffer);
  const pb = {mode, master, voice, timers:[]};
  if (mode === 'sample') {
    // Hörprobe: leise beginnen, in 4 Sekunden auf die eingestellte Lautstärke
    master.gain.linearRampToValueAtTime(v * 0.25, now + 0.5);
    master.gain.linearRampToValueAtTime(v, now + 4);
  } else if (mode === 'sleep') {
    master.gain.linearRampToValueAtTime(v * 0.3, now + 4);
    master.gain.linearRampToValueAtTime(0.0001, now + Math.max(6, opts.seconds));
  } else if (mode === 'dawn') {
    // Ton steigt mit dem Sonnenaufgang: kaum hörbar am Anfang, volle Lautstärke zur Weckzeit.
    // Exponentielle Rampe = gleichmäßig in Dezibel, damit es nicht auf einmal laut wird.
    const p = Math.min(1, Math.max(0, opts.progress || 0));
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(Math.max(0.0001, v * (opts.scale ?? 1) * K.riseCurve(p, K.DAWN_FLOOR)), now);
    master.gain.exponentialRampToValueAtTime(Math.max(0.0001, v * (opts.scale ?? 1)), now + Math.max(1, opts.seconds));
  } else if (opts.preview) {
    master.gain.linearRampToValueAtTime(v * 0.6, now + 2);
  } else {
    // Sofort deutlich hörbar, nach 30 Sekunden volle Lautstärke (wie AlarmSound.java)
    const ramp = 30;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(Math.max(0.0001, v * (opts.repeat ? 0.5 : 0.3)), now);
    master.gain.exponentialRampToValueAtTime(Math.max(0.0001, v), now + ramp);
  }
  playback = pb;
  return pb;
}
function stopSound() {
  if (alarmNative && typeof alarmNative.stopSound === 'function') { try { alarmNative.stopSound(); } catch {} }
  stopWebSound();
}
function stopWebSound() {
  clearTimeout(sampleTimer);
  if (!playback) return;
  playback.timers.forEach(id => { clearTimeout(id); clearInterval(id); });
  playback.voice.stop();
  try { playback.master.disconnect(); } catch {}
  playback = null;
}
function startVibration() {
  if (alarmNative && typeof alarmNative.vibrate === 'function') { try { alarmNative.vibrate(true); return; } catch {} }
  if (!canVibrate) return;
  const buzz = () => navigator.vibrate([700, 500, 700]);
  buzz();
  clearInterval(vibTimer);
  vibTimer = setInterval(buzz, 3500);
}
function stopVibration() {
  clearInterval(vibTimer);
  vibTimer = null;
  if (alarmNative && typeof alarmNative.vibrate === 'function') { try { alarmNative.vibrate(false); } catch {} }
  if (canVibrate) navigator.vibrate(0);
}
function updateAudioHint() {
  const run = currentRun;
  $('audioHint').hidden = !(run && run.ringing && !run.nativeSound && context && context.state !== 'running');
}

/* ---------- Licht ---------- */
const lightColors = [
  [0, [0, 0, 0]],
  [0.24, [34, 1, 0]],
  [0.5, [138, 23, 2]],
  [0.76, [239, 109, 18]],
  [1, END_COLOR]
];
function colorAt(progress) {
  progress = Math.min(1, Math.max(0, progress));
  const endIndex = lightColors.findIndex(([at], index) => index > 0 && progress <= at);
  const [start, dark] = lightColors[endIndex - 1];
  const [end, bright] = lightColors[endIndex];
  const fraction = (progress - start) / (end - start);
  return dim(dark.map((channel, index) => Math.round(channel + (bright[index] - channel) * fraction)));
}
function paint(progress) {
  $('morningCanvas').hidden=true;
  stage.style.background = 'rgb(' + colorAt(progress).join(',') + ')';
}
/** Sonnenaufgang mit sichtbarer Sonne: Himmel als Verlauf, Sonne steigt von unten auf */
function paintScene(progress) {
  const p = Math.min(1, Math.max(0, progress));
  const sky = colorAt(p).join(','), top = colorAt(Math.max(0, p - 0.35)).join(',');
  const sun = colorAt(Math.min(1, p + 0.3)).join(',');
  const y = 118 - p * 70, r = 16 + p * 26;
  stage.style.background =
    'radial-gradient(circle at 50% ' + y + '%, rgb(' + sun + ') 0 ' + r * 0.6 + 'vmin, rgba(' + sun + ',.55) ' + r * 0.68 + 'vmin, rgba(' + sun + ',0) ' + r * 1.7 + 'vmin),' +
    'linear-gradient(rgb(' + top + '), rgb(' + sky + '))';
}

/* ---------- Ablauf ---------- */
function phaseLabel(phase, run) {
  if (phase === 'sunset') return t('Einschlaflicht');
  if (phase === 'night') return t('Wecker aktiv · Licht ab ') + fmtTime.format(run.start);
  if (phase === 'sunrise') return t('Sonnenaufgang');
  if (phase === 'snooze') return t('Schlummern bis ') + fmtTime.format(run.snoozeUntil);
  return t('Zeit aufzuwachen');
}
function enterPhase(run, phase, now) {
  const previous = run.phase;
  run.phase = phase;
  stage.dataset.phase = phase;
  if (previous === 'sunset' && playback?.mode === 'sleep') stopSound();
  if (phase === 'sunset' && run.sleepSound && !run.sleepSoundStarted && context) {
    run.sleepSoundStarted = true;
    startPlayback('sleep', {seconds:(run.sleepEnd - now) / 1000});
  }
  if (phase === 'ring' && !run.ringing) startRing(run, now);
  setText('phase', phaseLabel(phase, run));
  if (phase === 'ring') $(canSnooze(run) ? 'snoozeBtn' : 'awakeBtn').focus();
}
function startDawnWhenDue(run, now) {
  if (volume() <= 0 || !run.dawnSound || run.dawnStarted || run.preview) return;
  const mix = run.dawnMix ??= activeMix(run.end);
  const start = mix?.stagedNature ? profilePlan.dawnStart(run.start, run.end) : run.start;
  if (now < start) return;
  run.dawnNative = nativeDawnStart(run, start, mix);
  if (run.dawnNative) run.dawnStarted = true;
  else if (context) {
    run.dawnStarted = true;
    startPlayback('dawn', {
      seconds: (run.end - now) / 1000,
      progress: (now - start) / (run.end - start),
      scale: mix?.stagedNature ? 0.32 : 1,
    });
  }
}
function startRing(run, now) {
  run.ringing = true;
  run.ringSince = now;
  stage.classList.remove('show-controls');
  const soundOpts = {preview:run.preview, repeat:run.ringCount > 0};
  if (volume() <= 0 && (run.preview || !alarmNative)) {
    run.nativeSound = false;
  } else if (!run.preview && nativeRing()) {
    // Der Weck-Dienst von Android klingelt, auch wenn die Seite verdeckt oder eingefroren ist
    run.nativeSound = true;
  } else if (playback?.mode === 'dawn' && run.ringCount === 0 && !activeMix()?.stagedNature) {
    playback.mode = 'alarm';
    playback.master.gain.cancelScheduledValues(context.currentTime);
    playback.master.gain.setTargetAtTime(volume(), context.currentTime, 0.5);
    run.nativeSound = false;
  } else {
    // Android-App: Weckton über den Wecker-Kanal, damit er auch bei lautlos klingelt
    run.nativeSound = nativeAlarmStart(soundOpts);
    if (!run.nativeSound) startPlayback('alarm', soundOpts);
  }
  void ensureAudioRunning().then(updateAudioHint);
  if(routine && !run.nativeSound && playback && activeMix().backup){
    playback.timers.push(setTimeout(()=>{
      if(currentRun===run && run.ringing && playback){
        // Kein Melodieton: den gewählten Naturklang sanft verstärken.
        if (!activeMix().ringTracks.length) {
          playback.voice.stop();
          playback.voice = K.buildVoice(context, 'sea', playback.master, buffers, null);
        }
        playback.master.gain.cancelScheduledValues(context.currentTime);
        playback.master.gain.setTargetAtTime(Math.min(1, volume() * 1.25), context.currentTime, 1.5);
      }
    },activeMix().backup*60000));
  }
  if (run.vibrate) startVibration();
}
function canSnooze(run) {
  if (run.preview) return true;
  if (alarmNative?.canSnooze) return alarmNative.canSnooze();
  const limit=routine?.s.maxSnooze ?? -1;
  return limit<0 || run.ringCount<limit;
}
function snoozeAlarm() {
  const run = currentRun;
  if (!run || !run.ringing || !canSnooze(run)) return;
  const until = Date.now() + run.snoozeMs;
  if (!run.preview && alarmNative) {
    try {
      if (alarmNative.schedule(0, until) !== true) throw new Error('Alarm rejected');
      run.planEnd = until;
    } catch {
      run.planEnd = 0;
      run.ringSince = Date.now();
      setText('greeting', t('Der Wecker konnte nicht beim System angemeldet werden.'));
      clearTimeout(tickTimer);
      tickTimer = setTimeout(render, 1000);
      return;
    }
  }
  run.ringing = false;
  run.ringCount++;
  run.snoozeUntil = until;
  run.snoozedAt = Date.now();
  stopSound();
  stopVibration();
  updateAudioHint();
  if (!run.preview) saveRun();
  $('awakeBtn').focus();
  render();
}
function updateGuard() {
  const run = currentRun;
  if (!run) return;
  const ok = [], warn = [];
  if (screenLock && !screenLock.released) ok.push(t('Display bleibt an'));
  else if (screenFallback) warn.push(t('Display nur im Ersatzmodus wach'));
  else if (!canWakeLock) warn.push(t('Display-Sperre nicht unterstützt – Bildschirm kann ausgehen'));
  else warn.push(t('Display bleibt nicht sicher an'));
  if (battery) battery.charging ? ok.push(t('lädt')) : warn.push(t('nicht am Ladekabel'));
  if (run.wasHidden) warn.push(t('Seite war im Hintergrund'));
  setText('guard', [...warn.map(w => '⚠ ' + w), ...ok].join(' · '));
  $('guard').classList.toggle('warn', warn.length > 0);
}
function updateTexts(run, phase, now) {
  const time = fmtTime.format(now);
  if (phase === 'night') {
    setText('nightTime', time);
    setText('nightInfo', t('Wecker ') + Z.dayWord(run.end, now, false) + t(' um ') + fmtTime.format(run.end) + t(' · Licht ab ') + fmtTime.format(run.start));
    updateGuard();
    const minute = Math.floor(now / 60000);
    if (run.shiftMinute !== minute) {
      run.shiftMinute = minute;
      // Schrift wandert leicht, damit sich nichts ins Display einbrennt
      $('night').style.transform = 'translate(' + Math.round(Math.random() * 40 - 20) + 'px,' + Math.round(Math.random() * 80 - 40) + 'px)';
      if (!run.preview) {
        void keepScreenOn();
        if (context?.state === 'suspended') context.resume().catch(() => {});
      }
    }
  }
  if (phase === 'ring' || phase === 'snooze') {
    setText('greeting', Z.greeting(now));
    setText('ringTime', time);
    setText('ringDate', fmtDate.format(now));
    showNextEvent(run, now);
    $('snoozeBtn').hidden = phase === 'snooze' || !canSnooze(run);
    $('snoozeInfo').hidden = phase !== 'snooze';
    if (phase === 'snooze') setText('snoozeInfo', run.preview ? t('Klingelt gleich wieder') : t('Klingelt wieder um ') + fmtTime.format(run.snoozeUntil));
    setText('snoozeBtn', run.preview ? t('Schlummern · 5 Sek.') : t('Schlummern · ') + run.snoozeMs / 60000 + t(' Min.'));
  }
}
function render() {
  clearTimeout(tickTimer);
  const run = currentRun;
  if (!run) return;
  const now = Date.now();
  // In der Benachrichtigung beendet, geschlummert oder übersprungen: Android ist schon weiter, die Seite folgt nur
  if (run.planEnd && nativePlan().end !== run.planEnd) { finish('external'); return; }
  const phase = Z.phaseAt(run, now);
  if (phase === 'done') { finish('sleepdone'); return; }
  if (phase !== run.phase) enterPhase(run, phase, now);
  if (!currentRun) return;
  // Beim Schlummern erst das Bild abdunkeln, dann die Beleuchtung an das System zurückgeben: kein sichtbarer Sprung
  const dimming = phase === 'snooze' && now - run.snoozedAt < Z.SNOOZE_DIM_MS;
  setBacklight(Z.backlight(dimming ? 'ring' : phase, phase === 'sunrise' ? (now - run.start) / (run.end - run.start) : 1, routine ? routine.s.light : lightOn));
  if (phase === 'sunrise') startDawnWhenDue(run, now);
  // Pure Light ist beim Klingeln fast weiß und braucht dunkle Schrift
  stage.toggleAttribute('data-bright', phase === 'ring' && !!routine?.s.light && activeMix().scene === 5 && brightness() > 0.5);
  if (!document.hidden) drawStage(run, phase, now);
  if (!stageFrame) animateStage();
  updateTexts(run, phase, now);
  if (run.preview && now >= (run.ringSince || Infinity) + 20000) { finish('preview'); return; }
  if (phase === 'ring' && run.ringing && !run.preview && now - run.ringSince >= AUTO_SNOOZE_MS) {
    if (!canSnooze(run) || run.autoSnoozes >= AUTO_SNOOZE_MAX) { finish('timeout'); return; }
    run.autoSnoozes++;
    snoozeAlarm();
    return;
  }
  tickTimer = setTimeout(render, Z.nextDelay(run, phase, now));
}
/** Licht und Szene für diesen Augenblick zeichnen */
function drawStage(run, phase, now) {
  if (phase === 'sunset') paint(0.5 * (1 - (now - run.sleepStart) / (run.sleepEnd - run.sleepStart)));
  else if (phase === 'night') paint(0);
  else if (phase === 'sunrise') {
    const progress = (now - run.start) / (run.end - run.start);
    if(!drawRoutine(progress))run.scene === 'sun' ? paintScene(progress) : paint(progress);
  } else if(phase==='ring' && routine){
    if(!drawRoutine(1))paint(routine.s.light?1:0);
  } else if(phase==='snooze' && routine){
    if(!drawRoutine(Z.snoozeLight(now-run.snoozedAt)))paint(0);
  } else paint(1);
}
/* Bildtakt: Die Uhr des Weckers (render) läuft sekündlich, die Szene bewegt sich dazwischen flüssig weiter.
   Der Takt zeichnet nur. Er startet und beendet nichts und ruht von selbst, wenn die Seite verdeckt ist. */
let stageFrame = 0, stageDrawn = 0, stageGap = 0;
function animateStage(ms) {
  stageFrame = 0;
  const run = currentRun;
  if (document.hidden || !run || stillMotion.matches || !routine || !Z.animated(run.phase, activeMix().scene, routine.s.light)) return;
  stageFrame = requestAnimationFrame(animateStage);
  if (!(ms - stageDrawn >= stageGap)) return;
  stageDrawn = ms;
  const began = performance.now();
  try { drawStage(run, run.phase, Date.now()); } catch {}
  // Langsame Geräte zeichnen seltener, damit die Knöpfe immer sofort reagieren
  stageGap = Math.max(Z.FRAME_MS, 3 * (performance.now() - began)) - 5;
}
/** Ende Bildtakt */

/* ---------- Display wach halten ---------- */
let backlightLevel = null;
/** Android-App: Helligkeit des Displays (0–1, -1 = Systemwert) nur bei Änderung an die Hülle melden. */
function setBacklight(level) {
  if (level === backlightLevel) return;
  backlightLevel = level;
  try { alarmNative?.setBrightness?.(level); } catch {}
}
/** Ende Helligkeit */
async function keepScreenOn() {
  const run = currentRun;
  if (!run || document.hidden || screenLock && !screenLock.released) return;
  if (!canWakeLock) { void startScreenFallback(); return; }
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (currentRun !== run) { await lock.release(); return; }
    screenLock = lock;
    lock.addEventListener('release', () => { if (currentRun) updateGuard(); });
    stopScreenFallback();
  } catch {
    screenLock = null;
    void startScreenFallback();
  }
  updateGuard();
}
function recordClip(stream, ms) {
  return new Promise(resolve => {
    try {
      const recorder = new MediaRecorder(stream);
      const parts = [];
      recorder.ondataavailable = event => { if (event.data.size) parts.push(event.data); };
      recorder.onstop = () => resolve(parts.length ? new Blob(parts, {type:recorder.mimeType || 'video/webm'}) : null);
      recorder.start();
      setTimeout(() => recorder.stop(), ms);
    } catch { resolve(null); }
  });
}
/** Ersatz für Browser ohne Display-Sperre: ein fast unsichtbares, stummes Video in Endlosschleife */
async function startScreenFallback() {
  const run = currentRun;
  if (screenFallback || !run || run.fallbackTried) return;
  run.fallbackTried = true;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  if (!canvas.captureStream) { updateGuard(); return; }
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(5);
  let n = 0;
  const draw = setInterval(() => { ctx.fillStyle = n++ % 2 ? '#000' : '#030303'; ctx.fillRect(0, 0, 16, 16); }, 200);
  const video = document.createElement('video');
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('aria-hidden', 'true');
  video.className = 'keep-awake';
  const clip = window.MediaRecorder ? await recordClip(stream, 1500) : null;
  if (clip) {
    clearInterval(draw);
    stream.getTracks().forEach(track => track.stop());
    video.src = URL.createObjectURL(clip);
  } else {
    video.srcObject = stream;
  }
  document.body.append(video);
  try {
    await video.play();
    if (currentRun !== run) throw new Error('beendet');
    screenFallback = {video, draw, stream};
  } catch {
    clearInterval(draw);
    stream.getTracks().forEach(track => track.stop());
    if (video.src) URL.revokeObjectURL(video.src);
    video.remove();
  }
  updateGuard();
}
function stopScreenFallback() {
  if (!screenFallback) return;
  const {video, draw, stream} = screenFallback;
  screenFallback = null;
  clearInterval(draw);
  stream.getTracks().forEach(track => track.stop());
  video.pause();
  if (video.src) URL.revokeObjectURL(video.src);
  video.remove();
}

/* ---------- Gespeicherter Lauf ---------- */
function saveRun() {
  const r = currentRun;
  try {
    localStorage.setItem(RUN_KEY, JSON.stringify({start:r.start, end:r.end, sleepStart:r.sleepStart, sleepEnd:r.sleepEnd, snoozeUntil:r.snoozeUntil, ringCount:r.ringCount, autoSnoozes:r.autoSnoozes}));
  } catch {}
}
function clearRun() { try { localStorage.removeItem(RUN_KEY); } catch {} }
function loadSavedRun() {
  try {
    const r = JSON.parse(localStorage.getItem(RUN_KEY) || 'null');
    if (r && Number.isFinite(r.start) && Number.isFinite(r.end) && r.end + 3600000 > Date.now()) {
      return {start:r.start, end:r.end, sleepStart:Number(r.sleepStart) || 0, sleepEnd:Number(r.sleepEnd) || 0,
        snoozeUntil:Number(r.snoozeUntil) || 0, ringCount:Number(r.ringCount) || 0, autoSnoozes:Number(r.autoSnoozes) || 0};
    }
  } catch {}
  clearRun();
  return null;
}

/* ---------- Start und Ende ---------- */
function exitFullscreen() {
  if (document.fullscreenElement === stage) void document.exitFullscreen().catch(() => {});
}
let fadeTimer = 0, fade = null;
/** Nach dem Aufstehen: Das Bild blendet weich aus, die App darunter ist sofort bedienbar. */
function fadeStage() {
  if (document.hidden || stillMotion.matches || !stage.animate) { closeStage(); return; }
  frame.inert = false;
  stage.inert = true;
  fade = stage.animate([{opacity:1}, {opacity:0}], {duration:1600, easing:'ease-in-out', fill:'forwards'});
  fade.onfinish = closeStage;
  fadeTimer = setTimeout(closeStage, 3000); // falls die Animation nie fertig wird
}
function closeStage() {
  ui()?.release?.();
  cancelAnimationFrame(stageFrame);
  stageFrame = stageDrawn = stageGap = 0;
  clearTimeout(fadeTimer);
  fadeTimer = 0;
  fade?.cancel();
  fade = null;
  stage.inert = false;
  setBacklight(-1);
  alarmNative?.keepAwake?.(false);
  stage.hidden = true;
  stage.classList.remove('show-controls');
  delete stage.dataset.phase;
  delete stage.dataset.preview;
  frame.inert=false;
  exitFullscreen();
}
/** Android-App: nach dem Wecken den nächsten Wiederholungstermin beim System anmelden, sonst alles abmelden */
function planNextAlarm(reason, run) {
  if (!alarmNative || reason === 'external') return;
  try {
    if (days.length) {
      // Vor der Weckzeit ausgeschaltet gilt nur für heute: Der nächste Termin liegt nach dem beendeten
      const p = Z.plan(settingsNow(), Math.max(Date.now(), run.end) + 60000);
      nativeSchedule(p.start, p.end);
    } else alarmNative.cancel();
  } catch {}
}
/** Android-App: Wecker nur beim System anmelden – keine Nachtansicht, die das Handy blockiert */
function armNative() {
  const now = Date.now(), p = Z.plan(settingsNow(), now);
  try { nativeSchedule(p.start, p.end); } catch {
    message = t('Der Wecker konnte nicht beim System angemeldet werden.');
    refreshHome();
    return;
  }
  // Nachsehen, ob Android den Termin wirklich übernommen hat
  if (armedEnd() !== p.end) {
    message = t('Der Wecker konnte nicht beim System angemeldet werden.');
    refreshHome();
    return;
  }
  clearRun();
  message = t('Wecker gestellt. Du kannst das Handy jetzt normal weiter benutzen.');
  refreshHome();
  // Einschlaflicht bleibt möglich; es lässt sich jederzeit mit einem Tipp beenden
  if (p.shortened && p.start < p.end) window.morgenlichtAlarmLaunch();
  else if (p.sleepEnd) start({sleepOnly:true}, frame);
}
/** Der Wecker hat die App geöffnet: Licht und Ton laufen ohne Tippen weiter */
window.morgenlichtAlarmLaunch = function () {
  if (!alarmNative || currentRun || starting) return;
  let plan = {};
  try { plan = JSON.parse(alarmNative.getPlan()); } catch {}
  if (!Number.isFinite(plan.end)) return;
  const saved = loadSavedRun();
  start({alarm:true, saved:saved && saved.end === plan.end ? saved
    : {start:plan.start || plan.end, end:plan.end, sleepStart:0, sleepEnd:0, snoozeUntil:0, ringCount:0, autoSnoozes:0}}, null);
};
function finish(reason) {
  const run = currentRun;
  if (!run) return;
  currentRun = null;
  clearTimeout(tickTimer);
  clearTimeout(controlsTimer);
  // Extern beendet: Der Ton gehört dann nicht mehr dieser Seite
  if (reason === 'external') stopWebSound(); else { stopSound(); stopVibration(); }
  if (screenLock) void screenLock.release().catch(() => {});
  screenLock = null;
  stopScreenFallback();
  if (reason === 'awake') fadeStage(); else closeStage();
  updateAudioHint();
  if (!run.preview && !run.sleepOnly) {
    clearRun();
    planNextAlarm(reason, run);
    // Erst den Folgetermin stellen, dann nachfragen: Scheitert ein Extra, ist der nächste Wecker schon sicher
    try {
      if (reason === 'awake') extrasNative?.gotUp();
      else if (reason === 'off') extrasNative?.dawnOff();
    } catch {}
    watchAwake();
    // Über die Benachrichtigung beendet: Android stellt die Nachfrage erst gleich danach
    if (reason === 'external') awakeTimer = setTimeout(watchAwake, 3000);
  }
  const now = Date.now();
  if (run.preview) message = t('Test beendet.');
  else if (run.sleepOnly) message = reason === 'sleepdone' ? t('Einschlaflicht beendet. Gute Nacht!') : t('Einschlaflicht ausgeschaltet.');
  else if (reason === 'timeout') message = t('Der Wecker hat ') + (run.autoSnoozes + 1) + t('-mal ohne Reaktion geklingelt und wurde beendet.');
  else if (reason === 'external') message = '';
  else if (reason === 'off') message = alarmNative && days.length ? t('Für heute ausgeschaltet. Der nächste Termin ist gestellt.') : t('Wecker ausgeschaltet.');
  else if (reason === 'awake') {
    let text = Z.greeting(now) + t('! Wecker beendet.');
    if (days.length) {
      const next = Z.nextWake(wake, days, now, dayTimes, settingsNow().rules);
      text += t(' Nächster Termin: ') + Z.dayWord(next, now, false) + t(' um ') + fmtTime.format(next) + (alarmNative ? '.' : t(' – stell den Wecker abends wieder.'));
    }
    message = text;
    showAgenda();
  }
  run.trigger?.focus();
  if(reason==='awake' && routine && !run.preview && !run.sleepOnly && routine.s.linger && profilePlan.volumeAt(routine.s,run.end)>0){
    ui()?.fade(activeMix(run.end).mix,routine.s.linger,profilePlan.volumeAt(routine.s,run.end)*100);
  }
  refreshHome();
}
async function start(opts, trigger) {
  if (starting || currentRun || !Z.parseTime(wake)) return;
  starting = true;
  if (fadeTimer) closeStage();
  ui()?.interrupt();
  for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();
  frame.inert=true;
  // Klingelt der Wecker schon über Android, läuft der Ton weiter, statt neu leise zu beginnen
  if (opts.alarm && alarmNative) stopWebSound(); else stopSound();
  const simple = !!(opts.preview || opts.sleepOnly);
  stage.classList.remove('show-controls');
  stage.style.transition = 'none';
  paint(opts.sleepOnly ? 0.5 : 0);
  stage.dataset.phase = opts.sleepOnly ? 'sunset' : 'night';
  if (simple) stage.dataset.preview = ''; else delete stage.dataset.preview;
  stage.hidden = false;
  const fullscreen = stage.requestFullscreen?.({navigationUI:'hide'}).catch(() => {});
  try {
    // Wecker darf auch ohne Audiofreigabe starten (Hinweis „Tippen“ erscheint) und wartet höchstens 2 Sekunden darauf:
    // Eine hängende Audiofreigabe darf Licht und Weckansicht nicht aufhalten.
    try { await (opts.alarm ? Promise.race([unlockAudio(), new Promise(resolve => setTimeout(resolve, 2000))]) : unlockAudio()); }
    catch (error) { if (!opts.alarm) throw error; }
    if (!alarmNative && (routine?.s.custom || (!routine && selected === 'custom'))) await loadCustom();
    await waitForRecordings();
  } catch (error) {
    starting = false;
    closeStage();
    void fullscreen?.then(() => { if (!currentRun) exitFullscreen(); });
    message = error.message === 'custom'
      ? t('Der eigene Ton ließ sich nicht laden. Wähle die Datei erneut oder einen anderen Ton.')
      : t('Ton konnte nicht gestartet werden. Prüfe die Audiofreigabe im Browser.');
    refreshHome();
    trigger?.focus();
    return;
  }
  starting = false;
  message = '';
  const now = Date.now();
  const times = opts.preview ? {start:now, end:now + 15000, sleepStart:0, sleepEnd:0}
    : opts.sleepOnly ? {start:0, end:0, sleepStart:now, sleepEnd:now + sleepOnlyMinutes() * 60000}
    : opts.saved ? opts.saved
    : Z.plan(settingsNow(), now);
  currentRun = {
    start:times.start, end:times.end, sleepStart:times.sleepStart || 0, sleepEnd:times.sleepEnd || 0,
    snoozeUntil:times.snoozeUntil || 0, ringCount:times.ringCount || 0, autoSnoozes:times.autoSnoozes || 0,
    preview:!!opts.preview, sleepOnly:!!opts.sleepOnly, trigger, ringing:false, phase:null, wasHidden:false,
    vibrate:vibrate && canVibrate, sleepSound:sleepSound, scene:scene,
    dawnSound:dawnSound,
    planEnd:!simple && alarmNative ? nativePlan().end : 0,
    snoozeMs:opts.preview ? 5000 : Number(snooze) * 60000
  };
  resumeAvailable = false;
  setText('stopLabel', opts.preview ? t('Test beenden') : opts.sleepOnly ? t('Licht ausschalten') : alarmNative && days.length ? t('Für heute ausschalten') : t('Wecker ausschalten'));
  if (!simple) saveRun();
  if (alarmNative) alarmNative.keepAwake?.(true);
  render();
  stage.style.transition = opts.preview ? 'none' : 'background-color 1s linear';
  stage.focus({preventScroll:true});
  void keepScreenOn();
}

/* ---------- Bestätigung vor dem Scharfschalten ---------- */
function fillChecklist() {
  const items = [];
  const charge = t('Ladekabel anschließen – das Display bleibt die ganze Nacht an.');
  if (alarmNative) {
    items.push(['ok', t('Der Wecker wird beim System angemeldet und startet Licht und Ton auch bei gesperrtem Handy.')]);
    items.push(['ok', t('Das Handy bleibt frei: Du kannst es weiter benutzen oder sperren. Oben erscheint ein Wecker-Symbol.')]);
    if ((!pending || profilePlan.resolve(pending, Date.now()).tracks.length) && typeof alarmNative.startSound === 'function') items.push(['ok', t('Der Weckton läuft über die Wecker-Lautstärke und klingelt auch, wenn das Handy auf lautlos steht.')]);
    items.push(...systemWarnings());
    items.push(typeof alarmNative.setBrightness === 'function'
      ? ['ok', t('Die App stellt das Display im Sonnenaufgang selbst hell und danach wieder zurück.')]
      : ['', t('Displayhelligkeit hochstellen. Die App kann sie nicht selbst regeln – das Licht wird nur so hell wie dein Display.')]);
    fillList($('checklist'), items);
    return;
  }
  items.push(battery ? (battery.charging ? ['ok', t('Ladekabel ist angeschlossen.')] : ['warn', charge]) : ['', charge]);
  items.push(canWakeLock
    ? ['ok', t('Dieser Browser kann das Display wach halten.')]
    : ['warn', t('Dieser Browser kann das Display nicht sicher wach halten. Stell die automatische Bildschirmsperre in den Handy-Einstellungen ab.')]);
  items.push(['', t('Displayhelligkeit hochstellen. Die App kann sie nicht selbst regeln – das Licht wird nur so hell wie dein Display.')]);
  items.push(['', t('Lautlos aus und Medienlautstärke prüfen. Der Weckton läuft über die Medienlautstärke.')]);
  items.push(['', t('Seite geöffnet lassen: Handy nicht sperren und nicht in eine andere App wechseln.')]);
  fillList($('checklist'), items);
}
/** Android-App: Freigaben des Systems prüfen, die für einen zuverlässigen Wecker nötig sind */
function systemWarnings() {
  let s = {};
  try { s = JSON.parse(alarmNative.status()); } catch {}
  const rows = [];
  const label=(de,en)=>LANG.lang==='en'?en:de;
  if (!Object.keys(s).length) rows.push(['warn',label('Gerätestatus nicht verfügbar','Device status unavailable')]);
  if (s.channelBlocked) rows.push(['warn',label('Weckkanal eingeschränkt – Benachrichtigungen prüfen','Alarm channel restricted – check notifications'),'notifications']);
  if (armedEnd()) {
    if (s.silent) rows.push(['warn',label('Ohne Weckton – Klangmixer prüfen','Silent alarm – check sound mixer')]);
    else if (s.assetOK===false) rows.push(['warn',label('Tondatei fehlt – anderen Ton wählen','Audio missing – select another sound')]);
    if (s.appVolume>0 && s.appVolume<20) rows.push(['warn',label('Leiser Weckton – Lautstärke in der App erhöhen','Low alarm – raise in-app volume')]);
    if(s.earlier) rows.push([s.ownPending===false?'warn':'',s.ownPending===false?label('Früherer Systemalarm; Sunrise-Anmeldung fehlt – Wecker neu stellen','Earlier system alarm; Sunrise registration missing – set alarm again'):label('Früherer Systemalarm; Sunrise-Termin gespeichert, Systembestätigung offen','Earlier system alarm; Sunrise saved, system confirmation pending'),null,'earlier']);
    else rows.push([s.confirmed?'ok':'',s.confirmed?label('Nächster Alarm von Android bestätigt','Next alarm confirmed by Android'):label('Termin gespeichert, Systembestätigung offen','Saved, system confirmation pending'),null,s.confirmed?'confirmed':'']);
    if(!s.earlier && !s.confirmed && s.ownPending===false) rows.push(['warn',label('Sunrise-Anmeldung fehlt – Wecker neu stellen','Sunrise registration missing – set alarm again')]);
    if(s.assetOK && !s.silent) rows.push(['ok',label('Tondatei verfügbar','Audio available')]);
  }
  if (s.exactAlarm === false) rows.push(['warn', t('Exakte Alarme sind nicht erlaubt – der Sonnenaufgang startet evtl. zu spät.'), 'exact']);
  if (s.notifications === false) rows.push(['warn', t('Benachrichtigungen sind aus – ohne sie kann der Wecker die App nicht öffnen.'), 'notifications']);
  if (s.fullScreen === false) rows.push(['warn', t('Vollbild-Benachrichtigungen sind nicht erlaubt – bei gesperrtem Handy öffnet sich die App nicht von selbst.'), 'fullscreen']);
  if (s.alarmChannel && Number.isFinite(s.alarmVolume) && s.alarmVolume < 20) rows.push(['warn', t('Die Wecker-Lautstärke ist sehr niedrig (') + s.alarmVolume + t(' %). Der Weckton läuft darüber.')]);
  if (!s.alarmChannel && Number.isFinite(s.mediaVolume) && s.mediaVolume < 20) rows.push(['warn', t('Die Medienlautstärke ist sehr niedrig (') + s.mediaVolume + t(' %). Der Weckton läuft darüber.')]);
  if (s.batteryFree === false) rows.push(['warn', t('Akku-Optimierung ist an – Android kann den Wecker bremsen. Bitte für Sunrise Clock ausschalten (wie bei der Uhr-App).'), 'battery']);
  if (!rows.some(row=>row[0]==='warn') && Object.keys(s).length) rows.push(['ok', t('Alle nötigen Freigaben sind erteilt.')]);
  return rows;
}
function fillList(list, items) {
  list.replaceChildren(...items.map(([cls, text, kind]) => {
    const li = document.createElement('li');
    if (cls) li.className = cls;
    li.textContent = text;
    if (kind && alarmNative) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'link inline';
      button.textContent = t(' Öffnen');
      button.addEventListener('click', () => { try { alarmNative.openSettings(kind); } catch {} });
      li.append(button);
    }
    return li;
  }));
}
function openConfirm() {
  if (currentRun || starting || !Z.parseTime(wake)) return;
  const plan=pending?profilePlan.schedule(pending):settingsNow();
  const days=plan.days;
  const now=Date.now(),p=Z.plan(plan,now);
  setText('confirmWhen', Z.dayWord(p.end, now, true) + ', ' + fmtTime.format(p.end));
  setText('confirmIn', (plan.lead?t('Licht ab ') + fmtTime.format(p.start):t('Ohne Licht')) + ' · ' + Z.daysSummary(days));
  const sleepLine = $('confirmSleep');
  sleepLine.replaceChildren(t('Schlafdauer bis zum Wecken: '), Object.assign(document.createElement('strong'), {textContent:Z.fmtIn(p.end - now)}));
  const notes = [];
  if(pending){
    const mix=profilePlan.resolve(pending,p.end);
    if(!mix.tracks.length)notes.push(t('Kein Weckton ausgewählt.'));
    if(mix.backup)notes.push(t('Naturton verstärken nach Minuten: ')+mix.backup);
  }
  if (p.shortened) notes.push(t('Bis zur Weckzeit ist weniger Zeit als der Lichtvorlauf – das Licht beginnt sofort und wird entsprechend schneller hell.'));
  if (p.sleepEnd) notes.push(t('Zuerst ') + Math.round((p.sleepEnd - p.sleepStart) / 60000) + t(' Min. Einschlaflicht') + (sleepSound ? t(' mit leisem Naturton') : '') + (alarmNative ? t(', danach ist das Handy wieder frei.') : t(', danach die dunkle Nachtanzeige.')));
  if (days.length) notes.push(alarmNative ? t('Der Wecker wiederholt sich automatisch an den gewählten Tagen.') : t('Im Browser musst du den Wecker trotz Wiederholung jeden Abend neu stellen.'));
  $('confirmNote').hidden = !notes.length;
  setText('confirmNote', notes.join(' '));
  fillChecklist();
  confirmDlg.showModal();
  $('confirmGo').focus();
}
function showFlash() {
  flashDlg.style.background = 'rgb(' + dim(END_COLOR).join(',') + ')';
  flashDlg.showModal();
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => flashDlg.close(), 5000);
}

/* ---------- Gerät prüfen ---------- */
// Geräteprüfungen dürfen bei einem wartenden WebView- oder Speicheraufruf nicht hängen bleiben.
function diagnosticStep(operation, milliseconds = 2500) {
  let timer;
  return Promise.race([
    Promise.resolve().then(operation),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), milliseconds);
    })
  ]).finally(() => clearTimeout(timer));
}
async function runDiagnostics() {
  const rows = [];
  const showResults = () => {
    fillList($('diagList'), rows);
    diagText = t('Sunrise Clock – Gerätecheck ') + new Date().toLocaleString(LANG.locale) + '\n' +
      'Browser: ' + navigator.userAgent + '\n' +
      rows.map(([cls, text]) => (cls === 'ok' ? '✓ ' : cls === 'warn' ? '! ' : '○ ') + text).join('\n');
  };
  const add = (cls, label, detail, kind) => {
    rows.push([cls, label + ': ' + detail, kind]);
    showResults();
  };
  diagText = '';
  fillList($('diagList'), [['', t('Prüfung läuft …')]]);
  setText('diagNote', '');
  diagDlg.showModal();
  add(window.isSecureContext ? 'ok' : 'warn', t('Sichere Verbindung (https)'), window.isSecureContext ? t('ja') : t('nein – Installation, Offline-Betrieb und Display-Sperre brauchen https'));
  if (!canWakeLock) {
    add('warn', t('Display wach halten'), t('nicht unterstützt – der Ersatzmodus (stummes Video) wird versucht'));
  } else {
    try {
      await diagnosticStep(async () => {
        const lock = await navigator.wakeLock.request('screen');
        await lock.release();
      });
      add('ok', t('Display wach halten'), t('funktioniert'));
    }
    catch (error) { add('warn', t('Display wach halten'), t('vom Browser abgelehnt (') + (error.name || t('Fehler')) + ')'); }
  }
  try { await diagnosticStep(unlockAudio); add('ok', t('Ton'), t('freigegeben')); }
  catch { add('warn', t('Ton'), t('blockiert – Audiofreigabe im Browser prüfen')); }
  if (buffers) {
    await waitForRecordings();
    const loaded = Object.keys(buffers.recorded).length;
    const total = Object.keys(RECORDINGS).length;
    add(loaded === total ? 'ok' : '', t('Naturaufnahmen'), loaded === total ? t('alle ') + total + t(' geladen') : loaded + t(' von ') + total + t(' geladen – fehlende werden durch erzeugte Klänge ersetzt'));
  }
  if (canVibrate) { navigator.vibrate(200); add('ok', t('Vibration'), t('unterstützt (kurzer Test lief gerade)')); }
  else add('', t('Vibration'), t('nicht unterstützt (auf iPhones normal)'));
  add(battery ? (battery.charging ? 'ok' : 'warn') : '', t('Ladezustand'), battery ? (battery.charging ? t('lädt') : t('lädt nicht')) : t('nicht abfragbar – Ladekabel selbst prüfen'));
  add(stage.requestFullscreen ? 'ok' : '', t('Vollbild'), stage.requestFullscreen ? t('unterstützt') : t('nicht unterstützt – als App installieren'));
  let stored = false;
  try { localStorage.setItem('morgenlicht-probe', '1'); stored = localStorage.getItem('morgenlicht-probe') === '1'; localStorage.removeItem('morgenlicht-probe'); } catch {}
  add(stored ? 'ok' : 'warn', t('Einstellungen speichern'), stored ? t('funktioniert') : t('nicht möglich (privates Fenster?) – Wecker übersteht kein Neuladen'));
  let fileStore = false;
  try {
    fileStore = await diagnosticStep(async () => {
      await dbSet('probe', 1);
      return (await dbGet('probe')) === 1;
    });
  } catch {}
  add(fileStore ? 'ok' : 'warn', t('Eigenen Ton speichern'), fileStore ? t('funktioniert') : t('nicht möglich – eigener Ton gilt nur bis zum Neuladen'));
  const controlled = !!navigator.serviceWorker?.controller;
  if (!alarmNative) add(controlled ? 'ok' : '', t('Offline-Betrieb'), controlled ? t('aktiv') : t('nicht aktiv (nur über https verfügbar)'));
  if (alarmNative) {
    let s={}; try{s=JSON.parse(alarmNative.status())}catch{}
    if(s.dnd) add('', 'Android', LANG.lang==='en'?'Do Not Disturb – check alarm exceptions':'Nicht stören aktiv – Wecker-Ausnahmen prüfen');
    if(s.saver) add('', 'Android', LANG.lang==='en'?'Battery saver active':'Energiesparmodus aktiv');
    if(s.bluetooth) add('', 'Bluetooth', LANG.lang==='en'?'Device connected – test sound output':'Gerät verbunden – Tonausgabe testen');
    if(Number.isFinite(s.alarmVolume)) add(s.alarmVolume<20?'warn':'ok',LANG.lang==='en'?'Alarm volume':'Weckerlautstärke',s.alarmVolume+' %');
  }
  if (alarmNative) systemWarnings().forEach(([cls, text, kind]) => add(cls, 'System', text, kind));
  add(standalone ? 'ok' : '', t('Als App geöffnet'), standalone ? t('ja') : t('nein – im Browser-Tab'));
  if (alarmNative && typeof alarmNative.getLog === 'function') {
    let lines = [];
    try { lines = alarmNative.getLog().split('\n').filter(Boolean); } catch {}
    rows.push(['', t('Weckprotokoll (neueste zuerst):') + (lines.length ? '' : ' ' + t('noch leer'))]);
    lines.reverse().forEach(line => rows.push(['', line]));
  }
  showResults();
  setText('diagNote', t('Das Ergebnis bleibt auf deinem Gerät. „Ergebnis kopieren“ legt es für den Testplan in die Zwischenablage.'));
}

/* ---------- Druck-und-Halten-Knöpfe ---------- */
function holdToConfirm(button, ms, action, needsHold) {
  let timer;
  const cancel = () => { clearTimeout(timer); button.classList.remove('holding'); };
  button.style.setProperty('--hold', ms + 'ms');
  button.addEventListener('pointerdown', event => {
    if (!needsHold() || event.button !== 0) return;
    button.classList.add('holding');
    timer = setTimeout(() => { cancel(); action(); }, ms);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(type => button.addEventListener(type, cancel));
  // Tastatur (detail 0) löst direkt aus, Fingertipp braucht Halten
  button.addEventListener('click', event => { if (!needsHold() || event.detail === 0) action(); });
  button.addEventListener('contextmenu', event => event.preventDefault());
}
function toggleControls(force) {
  const on = force ?? !stage.classList.contains('show-controls');
  stage.classList.toggle('show-controls', on);
  clearTimeout(controlsTimer);
  if (on) controlsTimer = setTimeout(() => stage.classList.remove('show-controls'), 8000);
}
const isAlarmRun = () => !!currentRun && !currentRun.preview && !currentRun.sleepOnly;

/* ---------- Alltag-Extras (nur Android-App) ---------- */
let awakeTimer;
/** Ist die App offen, steht die Frage „Bist du wirklich wach?“ auch hier. Gestellt und gewertet wird sie von Android. */
function watchAwake() {
  clearTimeout(awakeTimer);
  const dialog = $('awakeDlg');
  let state = {};
  try { state = JSON.parse(extrasNative?.awakeState() || '{}'); } catch {}
  const now = Date.now(), asking = state.ring > 0 && state.ask <= now;
  if (asking && !currentRun && !document.hidden) {
    setText('awakeText', t('Sonst klingelt es um ') + fmtTime.format(state.ring) + '.');
    if (!dialog.open) dialog.showModal();
  } else if (dialog.open) dialog.close();
  if (state.ring > 0 && !document.hidden) awakeTimer = setTimeout(watchAwake, asking ? 2000 : 5000);
}
$('awakeDlg').addEventListener('cancel', event => event.preventDefault());
$('awakeYes').addEventListener('click', () => {
  try { extrasNative?.awakeYes(); } catch {}
  watchAwake();
});
document.addEventListener('visibilitychange', watchAwake);
setTimeout(watchAwake, 1000);
/** Weckbildschirm: „In 2 Std. 10 Min.: 08:30 Zahnarzt“. Leer, wenn ausgeschaltet oder kein Termin. */
function showNextEvent(run, now) {
  const minute = Math.floor(now / 60000);
  if (run.eventMinute === minute) return;
  run.eventMinute = minute;
  let event = {};
  try { event = JSON.parse(extrasNative?.upcoming() || '{}'); } catch {}
  $('nextEvent').hidden = !event.begin;
  if (!event.begin) return;
  const left = Math.max(0, Math.round((event.begin - now) / 60000));
  setText('nextEvent', t('In ') + (left >= 60 ? Math.floor(left / 60) + t(' Std. ') : '') + left % 60 + t(' Min.') + ': ' +
    fmtTime.format(event.begin) + ' ' + (event.title || t('(ohne Titel)')));
}

/* ---------- Ereignisse ---------- */
/** Nach dem Aufstehen: kurzer Überblick über die Termine von heute (nur in der Android-App) */
function showAgenda() {
  if (!calendar || !agendaOn) return;
  let data;
  try { data = JSON.parse(calendar.getToday()); } catch { return; }
  if (!data.granted) return;
  const list = $('agendaList');
  list.textContent = '';
  const add = (when, title, cls) => {
    const li = document.createElement('li');
    if (cls) li.className = cls;
    if (when) { const w = document.createElement('span'); w.className = 'when'; w.textContent = when; li.append(w); }
    const t = document.createElement('span'); t.textContent = title; li.append(t);
    list.append(li);
  };
  if (!data.events.length) add('', t('Heute stehen keine Termine an.'), 'none');
  data.events.forEach(e => add(e.allDay ? t('ganztägig') : fmtTime.format(e.begin), e.title || t('(ohne Titel)')));
  setText('agendaTitle', Z.greeting(Date.now()));
  $('agendaDlg').showModal();
}
$('agendaClose').addEventListener('click', () => $('agendaDlg').close());
$('agendaDlg').addEventListener('click', event => { if (event.target === $('agendaDlg')) $('agendaDlg').close(); });
customFile.addEventListener('change', async () => {
  const file = customFile.files[0];
  customFile.value = '';
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) { ui()?.notify(t('Die Datei ist größer als 20 MB. Bitte eine kürzere Aufnahme wählen.')); return; }
  let buffer;
  try {
    ensureContext();
    buffer = K.prepareCustom(context, await decode(await file.arrayBuffer()));
  } catch {
    ui()?.notify(t('Diese Datei lässt sich nicht als Ton abspielen.'));
    return;
  }
  const info = {name:file.name, blob:file};
  try {
    await syncCustomNative(info, true);
    await dbSet('custom', info);
    customBuffer = buffer;
    customInfo = info;
    ui()?.customReady();
  } catch {
    ui()?.notify(LANG.lang === 'en' ? 'Audio could not be saved' : 'Ton konnte nicht gespeichert werden');
  }
});
$('confirmCancel').addEventListener('click', () => confirmDlg.close());
$('confirmGo').addEventListener('click', () => {
  if(pending)applyRoutine(pending);
  else {routine=null;save()}
  pending=null;
  confirmDlg.close();
  if (alarmNative) {
    try { alarmNative.requestNotifications(); } catch {}
    armNative();refreshHome();
    return;
  }
  start({}, frame);
});
$('flashBtn').addEventListener('click', showFlash);
flashDlg.addEventListener('click', () => flashDlg.close());
flashDlg.addEventListener('close', () => { clearTimeout(flashTimer); if (confirmDlg.open) $('flashBtn').focus(); });
$('diagClose').addEventListener('click', () => diagDlg.close());
$('diagCopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(diagText); setText('diagNote', t('Ergebnis kopiert.')); }
  catch { setText('diagNote', t('Kopieren nicht möglich – bitte den Text oben abschreiben oder ein Bildschirmfoto machen.')); }
});
$('snoozeBtn').addEventListener('click', snoozeAlarm);
holdToConfirm($('awakeBtn'), 1200, () => finish('awake'), isAlarmRun);
holdToConfirm($('stop'), 1500, () => finish(currentRun?.preview ? 'preview' : 'off'), isAlarmRun);
stage.addEventListener('pointerdown', () => {
  if (context && context.state !== 'running') void ensureAudioRunning().then(updateAudioHint);
});
stage.addEventListener('click', event => {
  if (event.target.closest('button') || !currentRun || currentRun.phase === 'ring' || currentRun.phase === 'snooze') return;
  toggleControls();
});
document.addEventListener('visibilitychange', () => {
  if(document.hidden){
    cancelAnimationFrame(stageFrame);
    stageFrame=0;
    ui()?.release?.();
  }
  if (fadeTimer) closeStage();
  if (!currentRun) { if (!document.hidden) refreshHome(); return; }
  if (document.hidden) { if (isAlarmRun()) currentRun.wasHidden = true; return; }
  render();
  void keepScreenOn();
  void ensureAudioRunning().then(updateAudioHint);
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !currentRun) return;
  if (isAlarmRun()) toggleControls(true); else finish('off');
});
window.addEventListener('beforeunload', event => {
  if (isAlarmRun()) { event.preventDefault(); event.returnValue = ''; }
});

/* ---------- Start ---------- */
savedRun = loadSavedRun();
if (alarmNative) {
  try {
    // Update: nur die Tonkonfiguration eines zukünftigen Alarms erneuern, den Termin nicht verschieben.
    const plan = nativePlan();
    if (routine && plan.end > Date.now()) nativeRingSetup(plan.end);
    if (alarmNative.consumeLaunch()) window.morgenlichtAlarmLaunch();
  } catch {}
}
resumeAvailable = !!(savedRun && !currentRun && !starting && !alarmNative);

if ('indexedDB' in window) {
  dbGet('custom').then(record => {
    if (record?.blob && record.name) { customInfo = record; syncCustomNative().catch(() => {}); }
    else if (selected === 'custom') { selected = 'sea'; save(); }
  }).catch(() => { if (selected === 'custom') { selected = 'sea';  } });
} else if (selected === 'custom') { selected = 'sea';  }

navigator.getBattery?.().then(b => {
  battery = b;
  b.addEventListener('chargingchange', () => {
    if (currentRun) updateGuard();
    if (confirmDlg.open) fillChecklist();
  });
}).catch(() => {});

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installEvent = event;
});
window.addEventListener('appinstalled',()=>{installEvent=null});
if (alarmNative) {
  // In der Android-App liegen alle Dateien in der APK. Ein Service Worker legte die Töne nur ein zweites Mal ab.
  navigator.serviceWorker?.getRegistrations?.().then((list) => list.forEach((r) => r.unregister())).catch(() => {});
  globalThis.caches?.keys?.().then((keys) => keys.filter((k) => k.startsWith('morgenlicht-')).forEach((k) => caches.delete(k))).catch(() => {});
} else if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
  navigator.serviceWorker.register('morgenlicht-sw.js').catch(() => {});
}
