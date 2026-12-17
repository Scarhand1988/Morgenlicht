/* Sunrise Clock – Bedienung und Weckablauf */
'use strict';
const Z = window.MorgenlichtZeit;
const LANG = window.MorgenlichtSprache;
const t = LANG.t;
Z.setLanguage(LANG.lang);
const K = window.MorgenlichtKlang;
const $ = id => document.getElementById(id);

const settingsEl = $('settings');
const wake = $('wake');
const clockBtn = $('clockBtn');
const duration = $('duration');
const stage = $('stage');
const status = $('status');
const listen = $('listen');
const volumeEl = $('volume');
const snoozeSel = $('snooze');
const vibrateEl = $('vibrate');
const brightnessEl = $('brightness');
const lightOnEl = $('lightOn');
const clockOnEl = $('clockOn');
const agendaOnEl = $('agendaOn');
const dawnSoundEl = $('dawnSound');
const alarmNative = window.MorgenlichtAlarm || null; // Systemalarm, nur in der Android-App vorhanden
const calendar = window.MorgenlichtKalender || null; // nur in der Android-App vorhanden
const brightnessOnEl = $('brightnessOn');
const sceneSel = $('scene');
const sleepSel = $('sleep');
const sleepSoundEl = $('sleepSound');
const customFile = $('customFile');
const confirmDlg = $('confirm');
const timeDlg = $('timeDlg');
const flashDlg = $('flashDlg');
const diagDlg = $('diagDlg');
const soundButtons = [...document.querySelectorAll('[data-sound]')];
const dayButtons = [...document.querySelectorAll('[data-day]')];
const fmtTime = new Intl.DateTimeFormat(LANG.locale, {hour:'2-digit', minute:'2-digit'});
const fmtDate = new Intl.DateTimeFormat(LANG.locale, {weekday:'long', day:'numeric', month:'long'});
const canVibrate = typeof navigator.vibrate === 'function';
const canWakeLock = 'wakeLock' in navigator;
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
const dayTimeInputs = [...document.querySelectorAll('[data-daytime]')];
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
const hasOption = (select, value) => [...select.options].some(option => option.value === value);
try {
  const s = JSON.parse(localStorage.getItem(SET_KEY) || '{}');
  if (Z.parseTime(s.wake)) wake.value = s.wake;
  if ([10, 15, 20, 25, 30].includes(Number(s.duration))) duration.value = String(s.duration);
  if (SOUNDS.includes(s.selected)) selected = s.selected;
  if (s.dayTimes && typeof s.dayTimes === 'object') dayTimes = Object.fromEntries(Object.entries(s.dayTimes).filter(([d, t]) => d >= 0 && d <= 6 && Z.parseTime(t)));
  if (Array.isArray(s.days)) days = [...new Set(s.days.filter(d => Number.isInteger(d) && d >= 0 && d <= 6))];
  if (Number(s.volume) >= 10 && Number(s.volume) <= 100) volumeEl.value = String(s.volume);
  if (hasOption(snoozeSel, s.snooze)) snoozeSel.value = s.snooze;
  if (hasOption(sleepSel, s.sleep)) sleepSel.value = s.sleep;
  if (hasOption(sceneSel, s.scene)) sceneSel.value = s.scene;
  if (Number(s.brightness) >= 10 && Number(s.brightness) <= 100) brightnessEl.value = String(s.brightness);
  if (typeof s.lightOn === 'boolean') lightOnEl.checked = s.lightOn;
  if (typeof s.brightnessOn === 'boolean') brightnessOnEl.checked = s.brightnessOn;
  if (typeof s.clockOn === 'boolean') clockOnEl.checked = s.clockOn;
  if (typeof s.agendaOn === 'boolean') agendaOnEl.checked = s.agendaOn;
  // Neuer Schlüssel: Der Ton steigt jetzt mit dem ganzen Sonnenaufgang und ist standardmäßig an
  if (typeof s.dawnRise === 'boolean') dawnSoundEl.checked = s.dawnRise;
  if (typeof s.vibrate === 'boolean') vibrateEl.checked = s.vibrate;
  if (typeof s.sleepSound === 'boolean') sleepSoundEl.checked = s.sleepSound;
} catch {}

// Die neue Oberfläche bearbeitet Entwürfe. Der Systemwecker bleibt bis zur Bestätigung unverändert.
const frame = $('sunrise');
const ui = () => frame.contentWindow?.SunriseUI;
const profilePlan = window.SunrisePlan;
let routine = null, pending = null;
try { routine = JSON.parse(localStorage.getItem(SET_KEY))?.routine || null; } catch {}
function nativePlan(){
  try {const p=JSON.parse(alarmNative?.getPlan() || '{}');return Number.isFinite(p.end)?p:{start:0,end:0}} catch {return {start:0,end:0}}
}
function armedEnd(){const end=nativePlan().end;return end>Date.now()?end:0}
function refreshHome(){ui()?.render()}
function applyRoutine(data){
  const plan=profilePlan.schedule(data);
  routine=data;
  const opt=data.s;
  days=plan.days; dayTimes=plan.times; wake.value=plan.wake;
  duration.value=opt.duration;lightOnEl.checked=opt.light;clockOnEl.checked=opt.night;
  brightnessOnEl.checked=true;brightnessEl.value=opt.brightness;
  volumeEl.value=Math.max(10,opt.volume);dawnSoundEl.checked=opt.early;
  sleepSel.value='0';
  dayTimeInputs.forEach(el=>el.value=dayTimes[el.dataset.daytime]||'');
  applyClock();updateSelection();updateOverview();save();
}
function classic(){
  ui()?.interrupt();frame.hidden=true;settingsEl.hidden=false;
  $('returnHome').hidden=false;updateOverview();showArmed();window.scrollTo(0,0);
}
function home(){
  settingsEl.hidden=true;frame.hidden=false;refreshHome()
}
window.Sunrise={
  state(){
    const plan=nativePlan(),warning=alarmNative&&plan.end>Date.now()?systemWarnings().find(w=>w[0]==='warn'):null;
    return {end:armedEnd(),start:plan.start||0,warning:warning?warning[1]:'',native:!!alarmNative,en:LANG.lang==='en',
      resume:!alarmNative&&!$('resume').hidden&&!currentRun,
      message:status.textContent,
      saved:localStorageSafe()?{days,times:dayTimes,wake:wake.value,
        id:['sea','rain','forest','brook','river','nightingale','frogs','storm'].indexOf(selected),
        options:{duration:+duration.value,light:lightOnEl.checked,brightness:brightness()*100,
        early:dawnSoundEl.checked,night:clockOnEl.checked,volume:+volumeEl.value}}:null}
  },
  /** Android-App: sofort stellen, ohne zweiten Schritt. Im Browser bleibt die Bestätigung, weil dort die Nachtansicht startet. */
  arm(data){
    if(currentRun||starting)return;
    if(!alarmNative){pending=data;openConfirm();return}
    applyRoutine(data);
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
  cancel(){$('armedOff').click();refreshHome()},
  classic,diagnostics(){void runDiagnostics()},update(){$('updateBtn').click()},
  language(i){LANG.setChoice(i?'en':'de');location.reload()},
  resume(){$('resumeGo').click()}
};
function localStorageSafe(){try{return !!localStorage.getItem(SET_KEY)}catch{return false}}
$('returnHome').onclick=home;
frame.onload=()=>{if(ui())home()};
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
  renderer.draw(canvas,Math.max(0,Math.min(1,progress)),activeMix().scene,routine.s.sun);
  return true;
}
function mixedVoice(ac,master){
  const voices=[];
  for(const [path,weight] of activeMix().tracks){
    const source=ac.createBufferSource(),g=ac.createGain();
    source.buffer=buffers.recorded[path]||buffers.recorded.forest;
    if(!source.buffer){voices.push(K.buildVoice(ac,'forest',master,buffers,null));continue}
    g.gain.value=weight;source.loop=true;source.connect(g).connect(master);source.start();
    voices.push(source)
  }
  return {stop(){voices.forEach(v=>v.stop())}}
}

function save() {
  try {
    localStorage.setItem(SET_KEY, JSON.stringify({
      routine, wake:wake.value, dayTimes, duration:duration.value, selected, days, volume:Number(volumeEl.value), brightness:Number(brightnessEl.value), lightOn:lightOnEl.checked, clockOn:clockOnEl.checked, agendaOn:agendaOnEl.checked, dawnRise:dawnSoundEl.checked, brightnessOn:brightnessOnEl.checked,
      snooze:snoozeSel.value, sleep:sleepSel.value, scene:sceneSel.value,
      vibrate:vibrateEl.checked, sleepSound:sleepSoundEl.checked
    }));
  } catch {}
  // Android-App: geänderter Ton, Lautstärke usw. gelten auch für den schon gestellten Wecker
  if (alarmNative) {
    try {
      const plan = nativePlan(), now = Date.now();
      if (plan.end > now) {
        // start 0 = Schlummern: Der neue Termin gilt erst danach
        const p = plan.start && !currentRun && !starting ? Z.plan(settingsNow(), now) : null;
        if (p && (p.end !== plan.end || !p.shortened && p.start !== plan.start)) { nativeSchedule(p.start, p.end); showArmed(); }
        else nativeRingSetup(plan.end);
      }
    } catch {}
  }
}
const brightness = () => brightnessOnEl.checked ? Number(brightnessEl.value) / 100 : 1;
const dim = rgb => rgb.map(channel => Math.round(channel * brightness()));
const volume = () => routine && currentRun && !currentRun.preview ? routine.s.volume/100 : Number(volumeEl.value)/100;
const setText = (id, text) => { const el = $(id); if (el.textContent !== text) el.textContent = text; };
const settingsNow = () => ({wake:wake.value, days, times:dayTimes, lead:lightOnEl.checked ? Number(duration.value) : 0, sleep:Number(sleepSel.value)});
const sleepOnlyMinutes = () => Number(sleepSel.value) || SLEEP_ONLY_DEFAULT;

function setFill(range) {
  const share = (range.value - range.min) / (range.max - range.min) * 100;
  range.style.setProperty('--fill', share + '%');
}
/** Uhrzeit in der Nachtansicht ein- oder ausblenden */
function applyClock() { $('nightTime').hidden = !clockOnEl.checked; }
applyClock();
function updateOverview() {
  const now = Date.now();
  const p = Z.plan(settingsNow(), now);
  setText('clockText', wake.value);
  clockBtn.setAttribute('aria-label', t('Weckzeit ') + wake.value + t(', ändern'));
  $('leadRow').hidden = !lightOnEl.checked;
  $('lightOffHint').hidden = lightOnEl.checked;
  duration.hidden = !lightOnEl.checked;
  $('brightnessBox').hidden = !brightnessOnEl.checked;
  setText('lightStart', !lightOnEl.checked ? t('Ohne Licht') : p.shortened ? t('Licht startet sofort') : t('Licht ab ') + fmtTime.format(p.start));
  setText('lightRing', t('klingelt ') + Z.dayWord(p.end, now, false) + ' in ' + Z.fmtIn(p.end - now));
  setText('leadHint', p.shortened ? t('Start sofort (zu wenig Zeit)') : t('Start ') + fmtTime.format(p.start));
  setText('daysSummary', Z.daysSummary(days));
  setText('volumeOut', volumeEl.value + ' %');
  setText('brightnessOut', brightnessEl.value + ' %');
  setText('durationOut', duration.value + t(' Min.'));
  setText('sleepOnly', t('Nur Einschlaflicht · ') + sleepOnlyMinutes() + t(' Min.'));
  [duration, volumeEl, brightnessEl].forEach(setFill);
}
function updateSelection() {
  soundButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.sound === selected)));
  dayButtons.forEach(button => button.setAttribute('aria-pressed', String(days.includes(Number(button.dataset.day)))));
  $('customRow').hidden = !(selected === 'custom' && customInfo);
  if (customInfo) setText('customName', t('Eigener Ton: ') + customInfo.name);
}

/* ---------- Drehräder für die Weckzeit ---------- */
const ROW = 52;
function makeWheel(el, count, pageStep, unit) {
  const items = [];
  const pad = () => { const p = document.createElement('div'); p.className = 'wheel-pad'; p.setAttribute('aria-hidden', 'true'); return p; };
  el.append(pad());
  for (let i = 0; i < count; i++) {
    const item = document.createElement('div');
    item.className = 'wheel-item';
    item.dataset.i = i;
    item.textContent = Z.pad2(i);
    item.setAttribute('aria-hidden', 'true');
    items.push(item);
    el.append(item);
  }
  el.append(pad());
  let value = 0;
  const mark = () => {
    items.forEach((item, i) => item.classList.toggle('on', i === value));
    el.setAttribute('aria-valuenow', String(value));
    el.setAttribute('aria-valuetext', Z.pad2(value) + ' ' + unit);
  };
  const scrollToValue = smooth => el.scrollTo({top:value * ROW, behavior:smooth ? 'smooth' : 'auto'});
  el.addEventListener('scroll', () => {
    const v = Math.max(0, Math.min(count - 1, Math.round(el.scrollTop / ROW)));
    if (v !== value) { value = v; mark(); }
  });
  el.addEventListener('click', event => {
    const item = event.target.closest('.wheel-item');
    if (item) { value = Number(item.dataset.i); mark(); scrollToValue(true); }
  });
  el.addEventListener('keydown', event => {
    const steps = {ArrowUp:1, ArrowDown:-1, PageUp:pageStep, PageDown:-pageStep};
    if (event.key in steps) value = (value + steps[event.key] + count) % count;
    else if (event.key === 'Home') value = 0;
    else if (event.key === 'End') value = count - 1;
    else return;
    event.preventDefault();
    mark();
    scrollToValue(false);
  });
  return {
    get value() { return value; },
    set(v) { value = v; mark(); scrollToValue(false); }
  };
}
const hourWheel = makeWheel($('wheelH'), 24, 6, t('Uhr'));
const minuteWheel = makeWheel($('wheelM'), 60, 5, t('Minuten'));
function openTimePicker() {
  const [h, m] = Z.parseTime(wake.value);
  timeDlg.showModal();
  hourWheel.set(h);
  minuteWheel.set(m);
  $('wheelH').focus({preventScroll:true});
}
function applyTime() {
  wake.value = Z.pad2(hourWheel.value) + ':' + Z.pad2(minuteWheel.value);
  timeDlg.close();
  save();
  updateOverview();
  clockBtn.focus();
}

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
  if(routine)return activeMix(end).asset;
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
function nativeDawnStart(run) {
  if (!alarmNative || typeof alarmNative.startDawn !== 'function') return false;
  stopWebSound();
  try { return !!alarmNative.startDawn(nativeAsset(run.end), volume(), run.start, run.end); } catch { return false; }
}
/**
 * Android-App: Ton, Lautstärke, Schlummerzeit, Vibration und den nächsten Wiederholungstermin ablegen.
 * Damit klingelt der Wecker auch ohne Seite – etwa nach einem nächtlichen Neustart vor dem ersten Entsperren.
 */
function nativeRingSetup(end) {
  if (!alarmNative || typeof alarmNative.setRing !== 'function' || !Number.isFinite(end)) return;
  let next = {start:0, end:0};
  if (days.length) { try { next = Z.plan(settingsNow(), end + 60000); } catch {} }
  try { alarmNative.setRing(nativeAsset(end), routine?routine.s.volume/100:volume(), Number(snoozeSel.value) || 9, !!(vibrateEl.checked && canVibrate), next.start || 0, next.end || 0); } catch {}
  // Wochenplan für die App: Sie stellt den nächsten Tag dann auch selbst, falls die Seite nicht geöffnet wird
  if (typeof alarmNative.setWeekly === 'function') {
    const w = settingsNow();
    try { alarmNative.setWeekly(days.length ? JSON.stringify({wake:w.wake, days:w.days, times:w.times, lead:w.lead}) : ''); } catch {}
  }
}
function nativeSchedule(start, end) {
  nativeRingSetup(end);
  alarmNative.schedule(start, end);
}
/** Android-App: Der Weck-Dienst klingelt (oder klingelt schon); false, wenn die Seite selbst spielen muss */
function nativeRing() {
  if (!alarmNative || typeof alarmNative.ring !== 'function') return false;
  stopWebSound();
  try { return !!alarmNative.ring(); } catch { return false; }
}
function scheduleChime(pb, delay) {
  if(routine)return;
  const ac = context;
  pb.timers.push(setTimeout(() => {
    K.chime(ac, pb.master, ac.currentTime + 0.05);
    pb.timers.push(setInterval(() => K.chime(ac, pb.master, ac.currentTime + 0.05), 6000));
  }, delay));
}
/** Android-App: eigenen Ton als Datei ablegen, damit der Wecker-Kanal ihn spielen kann */
function syncCustomNative() {
  if (!alarmNative || typeof alarmNative.saveCustom !== 'function' || !customInfo?.blob) return;
  try { if (alarmNative.customName() === customInfo.name) return; } catch { return; }
  const reader = new FileReader();
  reader.onload = () => {
    const data = String(reader.result || '');
    const comma = data.indexOf(',');
    if (comma > 0) { try { alarmNative.saveCustom(customInfo.name, data.slice(comma + 1)); } catch {} }
  };
  reader.readAsDataURL(customInfo.blob);
}
function startPlayback(mode, opts = {}) {
  stopSound();
  const ac = context, now = ac.currentTime, v = volume();
  const master = ac.createGain();
  master.gain.setValueAtTime(opts.from || 0.0001, now);
  master.connect(ac.destination);
  let kind = selected === 'custom' && !customBuffer ? 'sea' : selected;
  if (SYNTH_FALLBACK[kind] && !buffers.recorded[kind]) kind = SYNTH_FALLBACK[kind];
  const pb = {mode, master, voice:routine && mode!=='sample'?mixedVoice(ac,master):K.buildVoice(ac, kind, master, buffers, customBuffer), timers:[]};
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
    master.gain.setValueAtTime(Math.max(0.0001, v * K.riseCurve(p, K.DAWN_FLOOR)), now);
    master.gain.exponentialRampToValueAtTime(Math.max(0.0001, v), now + Math.max(1, opts.seconds));
  } else if (opts.preview) {
    master.gain.linearRampToValueAtTime(v * 0.6, now + 2);
  } else {
    // Sofort deutlich hörbar, nach 30 Sekunden volle Lautstärke (wie AlarmSound.java)
    const ramp = 30;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(Math.max(0.0001, v * (opts.repeat ? 0.5 : 0.3)), now);
    master.gain.exponentialRampToValueAtTime(Math.max(0.0001, v), now + ramp);
    scheduleChime(pb, ramp * 1000);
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
  listen.textContent = t('Ton anhören');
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
  if (phase === 'sunrise' && run.dawnSound && !run.dawnStarted && !run.preview) {
    // Android-App: über den Wecker-Kanal (klingelt auch bei lautlos); sonst im Browser
    run.dawnNative = nativeDawnStart(run);
    if (run.dawnNative) run.dawnStarted = true;
    else if (context) {
      run.dawnStarted = true;
      startPlayback('dawn', {seconds:(run.end - now) / 1000, progress:(now - run.start) / (run.end - run.start)});
    }
  }
  if (phase === 'ring' && !run.ringing) startRing(run, now);
  setText('phase', phaseLabel(phase, run));
  if (phase === 'ring') $('snoozeBtn').focus();
}
function startRing(run, now) {
  run.ringing = true;
  run.ringSince = now;
  stage.classList.remove('show-controls');
  const soundOpts = {preview:run.preview, repeat:run.ringCount > 0};
  if (!run.preview && nativeRing()) {
    // Der Weck-Dienst von Android klingelt, auch wenn die Seite verdeckt oder eingefroren ist
    run.nativeSound = true;
  } else if (playback?.mode === 'dawn' && run.ringCount === 0) {
    playback.mode = 'alarm';
    playback.master.gain.cancelScheduledValues(context.currentTime);
    playback.master.gain.setTargetAtTime(volume(), context.currentTime, 0.5);
    scheduleChime(playback, 30000);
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
        K.chime(context,playback.master,context.currentTime+.05);
        playback.timers.push(setInterval(()=>K.chime(context,playback.master,context.currentTime+.05),6000));
      }
    },activeMix().backup*60000));
  }
  if (run.vibrate) startVibration();
}
function snooze() {
  const run = currentRun;
  if (!run || !run.ringing) return;
  run.ringing = false;
  run.ringCount++;
  run.snoozeUntil = Date.now() + run.snoozeMs;
  stopSound();
  stopVibration();
  updateAudioHint();
  if (!run.preview) {
    saveRun();
    // Schlummern als Systemalarm: klingelt auch, wenn das Handy gesperrt oder die App eingefroren ist
    if (alarmNative) { try { alarmNative.schedule(0, run.snoozeUntil); run.planEnd = run.snoozeUntil; } catch {} }
  }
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
    $('snoozeBtn').hidden = phase === 'snooze';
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
  if (phase === 'sunset') paint(0.5 * (1 - (now - run.sleepStart) / (run.sleepEnd - run.sleepStart)));
  else if (phase === 'night') paint(0);
  else if (phase === 'sunrise') {
    const progress = (now - run.start) / (run.end - run.start);
    if(!drawRoutine(progress))run.scene === 'sun' ? paintScene(progress) : paint(progress);
  } else if(phase==='ring' && routine){
    if(!drawRoutine(1))paint(routine.s.light?1:0);
  } else if(phase==='snooze' && routine)paint(0);
  else paint(1);
  updateTexts(run, phase, now);
  if (run.preview && now >= (run.ringSince || Infinity) + 20000) { finish('preview'); return; }
  if (phase === 'ring' && run.ringing && !run.preview && now - run.ringSince >= AUTO_SNOOZE_MS) {
    if (run.autoSnoozes >= AUTO_SNOOZE_MAX) { finish('timeout'); return; }
    run.autoSnoozes++;
    snooze();
    return;
  }
  tickTimer = setTimeout(render, Z.nextDelay(run, phase, now));
}

/* ---------- Display wach halten ---------- */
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
function closeStage() {
  stage.hidden = true;
  stage.classList.remove('show-controls');
  delete stage.dataset.phase;
  delete stage.dataset.preview;
  settingsEl.inert = false;frame.inert=false;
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
/** Android-App: Hinweis „Wecker gestellt“ mit Ausschalten-Knopf; das Handy bleibt frei benutzbar */
function showArmed() {
  if (!alarmNative) return;
  let plan = {};
  try { plan = JSON.parse(alarmNative.getPlan()); } catch {}
  const armed = !currentRun && Number.isFinite(plan.end) && plan.end > Date.now();
  $('armed').hidden = !armed;
  if (!armed) return;
  const now = Date.now();
  let text = t('Wecker gestellt: ') + Z.dayWord(plan.end, now, false) + t(' um ') + fmtTime.format(plan.end);
  if (plan.start && plan.start < plan.end) text += t(' · Licht ab ') + fmtTime.format(plan.start);
  if (days.length) text += ' · ' + Z.daysSummary(days);
  setText('armedText', text);
}
/** Android-App: Wecker nur beim System anmelden – keine Nachtansicht, die das Handy blockiert */
function armNative() {
  const now = Date.now(), p = Z.plan(settingsNow(), now);
  try { nativeSchedule(p.start, p.end); } catch {
    status.textContent = t('Der Wecker konnte nicht beim System angemeldet werden.');
    refreshHome();
    return;
  }
  // Nachsehen, ob Android den Termin wirklich übernommen hat
  if (armedEnd() !== p.end) {
    status.textContent = t('Der Wecker konnte nicht beim System angemeldet werden.');
    refreshHome();
    return;
  }
  clearRun();
  status.textContent = t('Wecker gestellt. Du kannst das Handy jetzt normal weiter benutzen.');
  showArmed();refreshHome();
  // Einschlaflicht bleibt möglich; es lässt sich jederzeit mit einem Tipp beenden
  if (p.shortened && p.start < p.end) window.morgenlichtAlarmLaunch();
  else if (p.sleepEnd) start({sleepOnly:true}, $('arm'));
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
  closeStage();
  updateAudioHint();
  if (!run.preview && !run.sleepOnly) { clearRun(); planNextAlarm(reason, run); }
  const now = Date.now();
  if (run.preview) status.textContent = t('Test beendet.');
  else if (run.sleepOnly) status.textContent = reason === 'sleepdone' ? t('Einschlaflicht beendet. Gute Nacht!') : t('Einschlaflicht ausgeschaltet.');
  else if (reason === 'timeout') status.textContent = t('Der Wecker hat ') + (AUTO_SNOOZE_MAX + 1) + t('-mal ohne Reaktion geklingelt und wurde beendet.');
  else if (reason === 'external') status.textContent = '';
  else if (reason === 'off') status.textContent = alarmNative && days.length ? t('Für heute ausgeschaltet. Der nächste Termin ist gestellt.') : t('Wecker ausgeschaltet.');
  else if (reason === 'awake') {
    let text = Z.greeting(now) + t('! Wecker beendet.');
    if (days.length) {
      const next = Z.nextWake(wake.value, days, now, dayTimes);
      text += t(' Nächster Termin: ') + Z.dayWord(next, now, false) + t(' um ') + fmtTime.format(next) + (alarmNative ? '.' : t(' – stell den Wecker abends wieder.'));
    }
    status.textContent = text;
    showAgenda();
  }
  updateOverview();
  showArmed();
  run.trigger?.focus();
  if(reason==='awake' && routine && !run.preview && !run.sleepOnly && routine.s.linger){
    ui()?.fade(activeMix(run.end).mix,routine.s.linger,routine.s.volume);
  }
  refreshHome();
}
async function start(opts, trigger) {
  if (starting || currentRun || !Z.parseTime(wake.value)) return;
  starting = true;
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
  settingsEl.inert = true;
  const fullscreen = stage.requestFullscreen?.({navigationUI:'hide'}).catch(() => {});
  try {
    try { await unlockAudio(); } catch (error) { if (!opts.alarm) throw error; } // Wecker darf auch ohne Audiofreigabe starten (Hinweis „Tippen“ erscheint)
    if (!routine && selected === 'custom') await loadCustom();
    await waitForRecordings();
  } catch (error) {
    starting = false;
    closeStage();
    void fullscreen?.then(() => { if (!currentRun) exitFullscreen(); });
    if(!frame.hidden)classic();
    status.textContent = error.message === 'custom'
      ? t('Der eigene Ton ließ sich nicht laden. Wähle die Datei erneut oder einen anderen Ton.')
      : t('Ton konnte nicht gestartet werden. Prüfe die Audiofreigabe im Browser.');
    trigger?.focus();
    return;
  }
  starting = false;
  status.textContent = '';
  const now = Date.now();
  const times = opts.preview ? {start:now, end:now + 15000, sleepStart:0, sleepEnd:0}
    : opts.sleepOnly ? {start:0, end:0, sleepStart:now, sleepEnd:now + sleepOnlyMinutes() * 60000}
    : opts.saved ? opts.saved
    : Z.plan(settingsNow(), now);
  currentRun = {
    start:times.start, end:times.end, sleepStart:times.sleepStart || 0, sleepEnd:times.sleepEnd || 0,
    snoozeUntil:times.snoozeUntil || 0, ringCount:times.ringCount || 0, autoSnoozes:times.autoSnoozes || 0,
    preview:!!opts.preview, sleepOnly:!!opts.sleepOnly, trigger, ringing:false, phase:null, wasHidden:false,
    vibrate:vibrateEl.checked && canVibrate, sleepSound:sleepSoundEl.checked, scene:sceneSel.value,
    dawnSound:dawnSoundEl.checked,
    planEnd:!simple && alarmNative ? nativePlan().end : 0,
    snoozeMs:opts.preview ? 5000 : Number(snoozeSel.value) * 60000
  };
  $('resume').hidden = true;
  if (!opts.sleepOnly) $('armed').hidden = true;
  setText('stopLabel', opts.preview ? t('Test beenden') : opts.sleepOnly ? t('Licht ausschalten') : alarmNative && days.length ? t('Für heute ausschalten') : t('Wecker ausschalten'));
  if (!simple) saveRun();
  if (!simple && alarmNative && currentRun.end>now) { try { nativeSchedule(currentRun.start, currentRun.end); } catch {} }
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
    items.push(['', t('Displayhelligkeit hochstellen. Die App kann sie nicht selbst regeln – das Licht wird nur so hell wie dein Display.')]);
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
  if (s.exactAlarm === false) rows.push(['warn', t('Exakte Alarme sind nicht erlaubt – der Sonnenaufgang startet evtl. zu spät.'), 'exact']);
  if (s.notifications === false) rows.push(['warn', t('Benachrichtigungen sind aus – ohne sie kann der Wecker die App nicht öffnen.'), 'notifications']);
  if (s.fullScreen === false) rows.push(['warn', t('Vollbild-Benachrichtigungen sind nicht erlaubt – bei gesperrtem Handy öffnet sich die App nicht von selbst.'), 'fullscreen']);
  if (s.alarmChannel && Number.isFinite(s.alarmVolume) && s.alarmVolume < 20) rows.push(['warn', t('Die Wecker-Lautstärke ist sehr niedrig (') + s.alarmVolume + t(' %). Der Weckton läuft darüber.')]);
  if (!s.alarmChannel && Number.isFinite(s.mediaVolume) && s.mediaVolume < 20) rows.push(['warn', t('Die Medienlautstärke ist sehr niedrig (') + s.mediaVolume + t(' %). Der Weckton läuft darüber.')]);
  if (s.batteryFree === false) rows.push(['warn', t('Akku-Optimierung ist an – Android kann den Wecker bremsen. Bitte für Sunrise Clock ausschalten (wie bei der Uhr-App).'), 'battery']);
  if (!rows.length && Object.keys(s).length) rows.push(['ok', t('Alle nötigen Freigaben sind erteilt.')]);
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
  if (currentRun || starting || !Z.parseTime(wake.value)) return;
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
    if(mix.backup)notes.push(t('Zusatzalarm nach Minuten: ')+mix.backup);
  }
  if (p.shortened) notes.push(t('Bis zur Weckzeit ist weniger Zeit als der Lichtvorlauf – das Licht beginnt sofort und wird entsprechend schneller hell.'));
  if (p.sleepEnd) notes.push(t('Zuerst ') + Math.round((p.sleepEnd - p.sleepStart) / 60000) + t(' Min. Einschlaflicht') + (sleepSoundEl.checked ? t(' mit leisem Naturton') : '') + (alarmNative ? t(', danach ist das Handy wieder frei.') : t(', danach die dunkle Nachtanzeige.')));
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
async function runDiagnostics() {
  const rows = [];
  const add = (cls, label, detail, kind) => rows.push([cls, label + ': ' + detail, kind]);
  fillList($('diagList'), [['', t('Prüfung läuft …')]]);
  setText('diagNote', '');
  diagDlg.showModal();
  add(window.isSecureContext ? 'ok' : 'warn', t('Sichere Verbindung (https)'), window.isSecureContext ? t('ja') : t('nein – Installation, Offline-Betrieb und Display-Sperre brauchen https'));
  if (!canWakeLock) {
    add('warn', t('Display wach halten'), t('nicht unterstützt – der Ersatzmodus (stummes Video) wird versucht'));
  } else {
    try { const lock = await navigator.wakeLock.request('screen'); await lock.release(); add('ok', t('Display wach halten'), t('funktioniert')); }
    catch (error) { add('warn', t('Display wach halten'), t('vom Browser abgelehnt (') + (error.name || t('Fehler')) + ')'); }
  }
  try { await unlockAudio(); add('ok', t('Ton'), t('freigegeben')); }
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
  try { await dbSet('probe', 1); fileStore = (await dbGet('probe')) === 1; } catch {}
  add(fileStore ? 'ok' : 'warn', t('Eigenen Ton speichern'), fileStore ? t('funktioniert') : t('nicht möglich – eigener Ton gilt nur bis zum Neuladen'));
  const controlled = !!navigator.serviceWorker?.controller;
  add(controlled ? 'ok' : '', t('Offline-Betrieb'), controlled ? t('aktiv') : t('nicht aktiv (nur über https verfügbar)'));
  if (alarmNative) systemWarnings().forEach(([cls, text, kind]) => add(cls, 'System', text, kind));
  add(standalone ? 'ok' : '', t('Als App geöffnet'), standalone ? t('ja') : t('nein – im Browser-Tab'));
  if (alarmNative && typeof alarmNative.getLog === 'function') {
    let lines = [];
    try { lines = alarmNative.getLog().split('\n').filter(Boolean); } catch {}
    rows.push(['', t('Weckprotokoll (neueste zuerst):') + (lines.length ? '' : ' ' + t('noch leer'))]);
    lines.reverse().forEach(line => rows.push(['', line]));
  }
  fillList($('diagList'), rows);
  diagText = t('Sunrise Clock – Gerätecheck ') + new Date(Date.now()).toLocaleString(LANG.locale) + '\n' +
    'Browser: ' + navigator.userAgent + '\n' + rows.map(([cls, text]) => (cls === 'ok' ? '✓ ' : cls === 'warn' ? '! ' : '○ ') + text).join('\n');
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

/* ---------- Ereignisse ---------- */
clockBtn.addEventListener('click', openTimePicker);
$('timeOk').addEventListener('click', applyTime);
$('timeCancel').addEventListener('click', () => { timeDlg.close(); clockBtn.focus(); });
timeDlg.addEventListener('keydown', event => { if (event.key === 'Enter' && event.target.classList.contains('wheel')) { event.preventDefault(); applyTime(); } });
duration.addEventListener('input', updateOverview);
duration.addEventListener('change', () => { save(); updateOverview(); });
sleepSel.addEventListener('change', () => { save(); updateOverview(); });
[snoozeSel, vibrateEl, sleepSoundEl, sceneSel, brightnessEl, dawnSoundEl].forEach(el => el.addEventListener('change', save));
brightnessEl.addEventListener('input', () => { updateOverview(); save(); });
[lightOnEl, brightnessOnEl].forEach(el => el.addEventListener('change', () => { save(); updateOverview(); }));
clockOnEl.addEventListener('change', () => { save(); applyClock(); });
const languageEl = $('language');
languageEl.value = LANG.choice;
languageEl.addEventListener('change', () => { LANG.setChoice(languageEl.value); location.reload(); });
$('agendaRow').hidden = !calendar;
$('morningGroup').hidden = !calendar;
agendaOnEl.addEventListener('change', () => {
  save();
  if (agendaOnEl.checked && calendar) { try { calendar.requestPermission(); } catch {} }
});
/** Nach dem Aufstehen: kurzer Überblick über die Termine von heute (nur in der Android-App) */
function showAgenda() {
  if (!calendar || !agendaOnEl.checked) return;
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
volumeEl.addEventListener('input', () => {
  updateOverview();
  save();
  if (playback?.mode === 'sample') {
    playback.master.gain.cancelScheduledValues(context.currentTime);
    playback.master.gain.setTargetAtTime(volume(), context.currentTime, 0.05);
  }
});
dayTimeInputs.forEach(input => {
  input.value = dayTimes[input.dataset.daytime] || '';
  input.addEventListener('change', () => {
    if (Z.parseTime(input.value)) dayTimes[input.dataset.daytime] = input.value; else delete dayTimes[input.dataset.daytime];
    save(); updateOverview();
  });
});
dayButtons.forEach(button => button.addEventListener('click', () => {
  const day = Number(button.dataset.day);
  days = days.includes(day) ? days.filter(d => d !== day) : [...days, day];
  updateSelection(); save(); updateOverview();
}));
soundButtons.forEach(button => button.addEventListener('click', () => {
  const sound = button.dataset.sound;
  if (sound === 'custom' && !customInfo) { customFile.click(); return; }
  stopSound();
  routine=null;selected = sound;
  updateSelection();
  save();
}));
$('customChange').addEventListener('click', () => customFile.click());
customFile.addEventListener('change', async () => {
  const file = customFile.files[0];
  customFile.value = '';
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) { status.textContent = t('Die Datei ist größer als 20 MB. Bitte eine kürzere Aufnahme wählen.'); return; }
  try {
    ensureContext();
    customBuffer = K.prepareCustom(context, await decode(await file.arrayBuffer()));
  } catch {
    status.textContent = t('Diese Datei lässt sich nicht als Ton abspielen.');
    return;
  }
  customInfo = {name:file.name, blob:file};
  stopSound();
  routine=null;selected = 'custom';
  updateSelection();
  save();
  syncCustomNative();
  try { await dbSet('custom', customInfo); status.textContent = t('Eigener Ton übernommen und an die Lautstärke angeglichen.'); }
  catch { status.textContent = t('Eigener Ton übernommen, aber nur bis zum Neuladen der Seite.'); }
});
listen.addEventListener('click', async () => {
  if (playback) { stopSound(); return; }
  try {
    await unlockAudio();
    if (!routine && selected === 'custom') await loadCustom();
    await waitForRecordings();
    if (starting || currentRun || playback) return;
    status.textContent = '';
    startPlayback('sample');
    listen.textContent = t('Hörprobe stoppen');
    sampleTimer = setTimeout(stopSound, 15000);
  } catch (error) {
    status.textContent = error.message === 'custom' ? t('Der eigene Ton ließ sich nicht laden.') : t('Ton konnte nicht gestartet werden.');
  }
});
$('arm').addEventListener('click', openConfirm);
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
  start({}, $('arm'));
});
$('flashBtn').addEventListener('click', showFlash);
flashDlg.addEventListener('click', () => flashDlg.close());
flashDlg.addEventListener('close', () => { clearTimeout(flashTimer); if (confirmDlg.open) $('flashBtn').focus(); });
$('preview').addEventListener('click', event => start({preview:true}, event.currentTarget));
$('sleepOnly').addEventListener('click', event => start({sleepOnly:true}, event.currentTarget));
$('diagBtn').addEventListener('click', () => void runDiagnostics());
// Android-App: Update-Funktion (neue Version aus GitHub-Releases installieren)
if (alarmNative && typeof alarmNative.checkUpdate === 'function') {
  const updateBtn = $('updateBtn');
  updateBtn.hidden = false;
  try { updateBtn.title = t('Installiert: Version ') + '1.0.' + alarmNative.appVersion(); } catch {}
  updateBtn.addEventListener('click', () => { try { alarmNative.checkUpdate(); } catch {} });
}
$('diagClose').addEventListener('click', () => diagDlg.close());
$('diagCopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(diagText); setText('diagNote', t('Ergebnis kopiert.')); }
  catch { setText('diagNote', t('Kopieren nicht möglich – bitte den Text oben abschreiben oder ein Bildschirmfoto machen.')); }
});
$('snoozeBtn').addEventListener('click', snooze);
holdToConfirm($('awakeBtn'), 1200, () => finish('awake'), isAlarmRun);
holdToConfirm($('stop'), 1500, () => finish(currentRun?.preview ? 'preview' : 'off'), isAlarmRun);
$('armedOff').addEventListener('click', () => {
  try { alarmNative?.cancel(); } catch {}
  clearRun();
  showArmed();
  status.textContent = t('Wecker ausgeschaltet.');
});
$('resumeGo').addEventListener('click', () => { if (savedRun) start({saved:savedRun}, $('arm')); });
$('resumeDrop').addEventListener('click', () => { clearRun(); savedRun = null; $('resume').hidden = true; $('arm').focus(); });
stage.addEventListener('pointerdown', () => {
  if (context && context.state !== 'running') void ensureAudioRunning().then(updateAudioHint);
});
stage.addEventListener('click', event => {
  if (event.target.closest('button') || !currentRun || currentRun.phase === 'ring' || currentRun.phase === 'snooze') return;
  toggleControls();
});
document.addEventListener('visibilitychange', () => {
  if (!currentRun) { updateOverview(); if (!document.hidden) showArmed(); return; }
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
$('vibrateRow').hidden = !canVibrate;
updateSelection();
updateOverview();
setInterval(() => { if (!currentRun) updateOverview(); }, 30000);

savedRun = loadSavedRun();
if (alarmNative) { try { if (alarmNative.consumeLaunch()) window.morgenlichtAlarmLaunch(); } catch {} }
showArmed();
if (savedRun && !currentRun && !starting && !alarmNative) {
  const now = Date.now();
  const when = Z.dayWord(savedRun.end, now, false) + t(' um ') + fmtTime.format(savedRun.end);
  setText('resumeText', savedRun.end > now
    ? t('Dein Wecker für ') + when + t(' ist noch gestellt. Nach dem Neuladen braucht er einen Tipp, damit Ton und Display wieder laufen.')
    : t('Dein Wecker um ') + fmtTime.format(savedRun.end) + t(' hätte schon geklingelt, während die Seite geschlossen war.'));
  setText('resumeGo', savedRun.end > now ? t('Fortsetzen') : t('Jetzt klingeln lassen'));
  $('resume').hidden = false;
}

if ('indexedDB' in window) {
  dbGet('custom').then(record => {
    if (record?.blob && record.name) { customInfo = record; syncCustomNative(); }
    else if (selected === 'custom') { selected = 'sea'; save(); }
    updateSelection();
  }).catch(() => { if (selected === 'custom') { selected = 'sea'; updateSelection(); } });
} else if (selected === 'custom') { selected = 'sea'; updateSelection(); }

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
  $('install').hidden = false;
  $('installBtn').hidden = false;
});
$('installBtn').addEventListener('click', async () => {
  if (!installEvent) return;
  installEvent.prompt();
  try { await installEvent.userChoice; } catch {}
  installEvent = null;
  $('installBtn').hidden = true;
});
const standalone = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone === true;
if (/iPhone|iPad|iPod/.test(navigator.userAgent) && !standalone) { $('install').hidden = false; $('iosHint').hidden = false; }
if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
  navigator.serviceWorker.register('morgenlicht-sw.js').catch(() => {});
}
