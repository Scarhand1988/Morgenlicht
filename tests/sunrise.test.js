const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolve, schedule, paths, dawnStart, alpineFrame } = require('../sunrise/plan.js');
const Z = require('../morgenlicht-zeit.js');
const profile = () => ({
  s: { light: true, duration: 20, volume: 60, backup: 0 },
  days: [1, 0, 0, 0, 0, 0, 1],
  times: ['06:30', '07:00', '07:00', '07:00', '07:00', '07:00', '09:00'],
  active: 0,
  selected: 0,
});
test('Montag und Sonntag behalten getrennte Zeiten', () => {
  const plan = schedule(profile());
  assert.deepEqual(plan.days, [1, 0]);
  const p = Z.plan(plan, +new Date(2026, 11, 12, 10));
  assert.equal(p.end, +new Date(2026, 11, 13, 9));
  assert.equal(p.end - p.start, 1200000);
  assert.equal(Z.plan(plan, p.end + 60000).end, +new Date(2026, 11, 14, 6, 30));
});
test('Szenen verwenden Naturtöne und Pure Light bleibt still', () => {
  for (let i = 0; i < 10; i++)
    assert.equal(
      resolve({ ...profile(), selected: i }, Date.now()).tracks.length,
      i === 5 ? 0 : 1,
    );
  assert.equal(
    resolve({ ...profile(), selected: 2 }, 0).tracks[0][0],
    'sunrise/12.mp3',
  );
});
test('Gestufte Szenen bleiben in beiden Weckstufen Naturtöne', () => {
  for (const [selected, nature] of [[0, 10], [6, 15], [7, 18], [8, 19], [9, 20]]) {
    const p = { ...profile(), selected };
    const plan = resolve(p, 0);
    assert.deepEqual(plan.tracks, [[`sunrise/${nature}.mp3`, 0.8]]);
    assert.deepEqual(plan.ringTracks, [[`sunrise/${nature}.mp3`, 1]]);
    assert.equal(JSON.parse(plan.asset.slice(4)).stagedNature, true);
    assert.deepEqual(JSON.parse(plan.dawnAsset.slice(4)).tracks, plan.tracks);
    p.s.manual = true;
    p.s.mix = [[1, 80]];
    assert.equal(resolve(p, 0).stagedNature, false);
    assert.deepEqual(resolve(p, 0).ringTracks, [['sounds/regen.wav', 0.8]]);
  }
  assert.equal(dawnStart(0, 20 * 60_000), 15 * 60_000);
  assert.equal(dawnStart(250_000, 300_000), 250_000);
});
test('Mix summiert sich auf höchstens 100 Prozent und ignoriert Stille', () => {
  const p = profile();
  Object.assign(p.s, {
    manual: true,
    mix: [
      [10, 75],
      [9, 100],
      [11, 75],
    ],
  });
  assert.deepEqual(resolve(p, 0).tracks, [
    ['sunrise/10.mp3', 0.5],
    ['sunrise/11.mp3', 0.5],
  ]);
  p.s.volume = 0;
  assert.deepEqual(resolve(p, 0).tracks, []);
});
test('Zufall folgt dem Weckdatum und bleibt innerhalb der Favoriten', () => {
  const p = profile();
  p.randomDay = true;
  p.fav = [1, 3];
  p.s.shuffle = true;
  p.s.pool = [12, 13];
  const next = resolve(p, 86400000);
  assert.ok(p.fav.includes(next.scene));
  assert.notEqual(next.scene, resolve(p, 0).scene);
  assert.deepEqual(next, resolve(p, 86401000));
});
test('Alle lokalen Medien sind vorhanden und offline erfasst', () => {
  const sw = fs.readFileSync('morgenlicht-sw.js', 'utf8');
  for (const path of [
    ...paths.filter(Boolean),
    'sunrise/6.webp',
    'sunrise/7.webp', 'sunrise/8.webp', 'sunrise/9.webp',
    ...Array.from({ length: 5 }, (_, i) => 'sunrise/' + i + '.webp'),
  ]) {
    assert.ok(fs.statSync(path).size > 5000, path);
    assert.ok(sw.includes(path), path);
  }
});

test('Android und Web öffnen ausschließlich die sichtbare V6-Oberfläche', () => {
  const shell = fs.readFileSync('Morgenlicht.html', 'utf8');
  const controller = fs.readFileSync('morgenlicht.js', 'utf8');
  const ui = fs.readFileSync('sunrise/index.html', 'utf8');
  assert.match(shell, /<iframe[^>]+id="sunrise"/);
  assert.doesNotMatch(shell, /<iframe[^>]*hidden|id="(?:settings|returnHome|timeDlg|clockBtn)"/);
  assert.match(controller, /frame\.src='sunrise\/index\.html'/);
  assert.doesNotMatch(controller + ui, /\bclassic\s*\(|Weitere Einstellungen/);
  for (const id of controller.matchAll(/\$\('([\w-]+)'\)/g)) {
    assert.ok(shell.includes('id="' + id[1] + '"'), id[1]);
  }
});

test('Kein eingebauter Melodieton und keine alte Wolkenkulisse beim Regen', () => {
  const ui = fs.readFileSync('sunrise/index.html', 'utf8');
  const controller = fs.readFileSync('morgenlicht.js', 'utf8');
  const sw = fs.readFileSync('morgenlicht-sw.js', 'utf8');
  const renderer = ui.slice(ui.indexOf('function rainWindow'), ui.indexOf('function alpine'));
  assert.match(renderer, /cabinPhoto/);
  assert.doesNotMatch(renderer, /images\[4\]/);
  assert.doesNotMatch(controller + ui, /K\.chime|createOscillator|wakeTone/);
  assert.doesNotMatch(sw, /sunrise\/(17|backup)\.mp3/);
  assert.equal(fs.existsSync('sunrise/17.mp3'), false);
  assert.equal(fs.existsSync('sunrise/backup.mp3'), false);
});

test('Geräteprüfung liefert auch bei hängendem Audio, Display und Speicher Ergebnisse', async () => {
  const vm = require('node:vm');
  const source = fs.readFileSync('morgenlicht.js', 'utf8');
  const code = source.slice(source.indexOf('function diagnosticStep('), source.indexOf('/* ---------- Druck-und-Halten-Knöpfe'));
  const elements = { diagList: {}, diagNote: {}, diagDlg: {} };
  const never = () => new Promise(() => {});
  let visible = [];
  const sandbox = {
    Promise, Date, Error, Math, clearTimeout,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 15)),
    $: key => elements[key], diagDlg: { showModal() {} },
    t: x => x, LANG: { locale: 'de-DE' },
    navigator: { userAgent: 'test', wakeLock: { request: never } },
    window: { isSecureContext: true }, canWakeLock: true, canVibrate: false,
    unlockAudio: never, dbSet: never, dbGet: never, buffers: null, battery: null,
    stage: {}, standalone: true, alarmNative: { getLog: () => 'Weckzeit erreicht' },
    systemWarnings: () => [], localStorage: { setItem() {}, getItem: () => '1', removeItem() {} },
    fillList: (_, rows) => { visible = [...rows]; },
    setText() {}, diagText: '',
  };
  vm.createContext(sandbox);
  await vm.runInContext(code + '\nrunDiagnostics()', sandbox);
  assert.match(sandbox.diagText, /Weckzeit erreicht/);
  assert.ok(visible.some(row => row[0] === 'warn' && row[1].includes('Ton')));
  assert.ok(visible.some(row => row[1].includes('Display wach halten')));
});

test('Ablehnung durch Android darf keinen Erfolg melden, auch bei altem identischem Termin', () => {
  const src = fs.readFileSync('morgenlicht.js','utf8');
  const vm = require('node:vm');
  const sandbox = {
    alarmNative:{schedule:()=>false}, nativeRingSetup(){}, settingsNow:()=>schedule(profile()),
    Z, Date, t:x=>x, refreshHome(){}, message:'', armedEnd:()=>Z.plan(schedule(profile()), Date.now()).end
  };
  vm.runInNewContext(src.slice(src.indexOf('function nativeSchedule('),src.indexOf('function nativeRing(')) +
    src.slice(src.indexOf('function armNative('),src.indexOf('window.morgenlichtAlarmLaunch =')) + 'armNative()', sandbox);
  assert.match(sandbox.message, /nicht beim System/);
});

test('Änderung nach Überspringen hält den ausgelassenen Montag frei', () => {
  const src = fs.readFileSync('morgenlicht.js','utf8');
  const now = +new Date(2026,11,13,22);
  const skipUntil = +new Date(2026,11,15);
  const settings = {wake:'06:00', days:[1,2], times:{}, lead:20, sleep:0};
  let result;
  const sandbox = {
    alarmNative:{}, nativePlan:()=>({start:now+1,end:now+2,skipUntil}),
    Date:{now:()=>now}, Z, currentRun:null, starting:false, settingsNow:()=>settings,
    nativeSchedule:(start,end)=>{result=end},refreshHome(){}
  };
  require('node:vm').runInNewContext(src.slice(src.indexOf('function save('),src.indexOf('const brightness ='))+'save()',sandbox);
  assert.equal(result,+new Date(2026,11,15,6));
});

test('Tonfolge ohne App-Neustart stimmt über beide Zeitumstellungen mit der Szene überein',()=>{
  const {soundCycle}=require('../sunrise/plan.js');
  const data={...profile(),active:2,randomDay:true,fav:[0,6,9]};
  for(const shuffle of [false,true]){
    Object.assign(data.s,{shuffle,pool:[10,11,12,15]});
    const cycle=soundCycle(data);
    for(let i=0;i<366;i++){
      const d=new Date(2026,0,i+1,7);
      const day=Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/86400000;
      assert.equal(cycle[day%cycle.length],resolve(data,+d).asset);
    }
  }
});

test('Regen nutzt früh und zur Weckzeit die lokale Aufnahme',()=>{
  const rain=resolve({...profile(),selected:6},Date.now());
  for(const asset of [rain.asset,rain.dawnAsset])
    assert.equal(JSON.parse(asset.slice(4)).tracks[0][0],'sunrise/15.mp3');
});

test('Pure Light und 0 Prozent lösen keine spätere Verstärkung aus',()=>{
  for(const [selected,volume] of [[5,60],[6,0]]){
    const data=profile();
    Object.assign(data.s,{backup:5,volume});
    const mix=resolve({...data,selected},Date.now());
    assert.deepEqual(mix.ringTracks,[]);
    assert.equal(mix.backup,0);
  }
});

test('Weckstart hält das Display auch bei hängender Audiofreigabe wach', {timeout: 5000}, async () => {
  const src = fs.readFileSync('morgenlicht.js', 'utf8');
  const vm = require('node:vm');
  const awake = [];
  const el = () => ({ classList: { remove() {} }, style: {}, dataset: {}, hidden: true, focus() {} });
  const stage = el();
  const now = Date.now();
  const sandbox = {
    Z, Date, Promise, Error, Number, Math, setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 20)),
    starting: false, currentRun: null, wake: '06:00', routine: null, selected: 'sea', resumeAvailable: false,
    vibrate: false, canVibrate: false, sleepSound: false, scene: 'flat', dawnSound: true, snooze: '9', days: [1], message: '',
    stage, frame: {}, fadeTimer: 0, document: { querySelectorAll: () => [] }, ui: () => null,
    alarmNative: { keepAwake: v => awake.push(v) },
    unlockAudio: () => new Promise(() => {}), waitForRecordings: async () => {},
    stopWebSound() {}, stopSound() {}, paint() {}, closeStage() {}, exitFullscreen() {}, refreshHome() {},
    t: x => x, setText() {}, saveRun() {}, render() {}, keepScreenOn: async () => {},
    settingsNow: () => ({}), nativePlan: () => ({ end: now + 60000 }), sleepOnlyMinutes: () => 20,
  };
  vm.createContext(sandbox);
  vm.runInContext(src.slice(src.indexOf('async function start('), src.indexOf('function fillChecklist(')), sandbox);
  await vm.runInContext(`start({alarm:true, saved:{start:${now}, end:${now + 60000}}}, null)`, sandbox);
  assert.deepEqual(awake, [true]);
});

test('V6-Vorschau und -Einschlaflicht halten das Display über die App wach', () => {
  const ui = fs.readFileSync('sunrise/index.html', 'utf8');
  const controller = fs.readFileSync('morgenlicht.js', 'utf8');
  const preview = ui.slice(ui.indexOf('function preview('), ui.indexOf('function preview(') + 400);
  const stop = ui.slice(ui.indexOf('function stop()'), ui.indexOf('demoEl.onclose'));
  assert.match(preview, /host\?\.awake\?\.\(true\)/);
  assert.match(stop, /host\?\.awake\?\.\(false\)/);
  assert.match(controller, /awake\(on\)\{try\{alarmNative\?\.previewAwake\?\.\(!!on\)\}catch\{\}\}/);
});

test('Helligkeit: Seite meldet jeden neuen Wert einmal und stellt beim Schließen zurück', () => {
  const src = fs.readFileSync('morgenlicht.js', 'utf8');
  const calls = [];
  const sandbox = { alarmNative: { setBrightness: v => calls.push(v), keepAwake() {} } };
  require('node:vm').runInNewContext(
    src.slice(src.indexOf('let backlightLevel'), src.indexOf('/** Ende Helligkeit */'))
    + 'setBacklight(0.3);setBacklight(0.3);setBacklight(1);setBacklight(-1);setBacklight(-1)', sandbox);
  assert.deepEqual(calls, [0.3, 1, -1]);
  const render = src.slice(src.indexOf('function render()'), src.indexOf('/* ---------- Display wach halten'));
  assert.match(render, /setBacklight\(Z\.backlight\(/);
  const close = src.slice(src.indexOf('function closeStage()'), src.indexOf('/** Android-App: nach dem Wecken'));
  assert.match(close, /setBacklight\(-1\)/);
});

test('V6-Vorschau steuert die Helligkeit und stellt sie beim Beenden zurück', () => {
  const ui = fs.readFileSync('sunrise/index.html', 'utf8');
  const controller = fs.readFileSync('morgenlicht.js', 'utf8');
  const stop = ui.slice(ui.indexOf('function stop()'), ui.indexOf('demoEl.onclose'));
  const draw = ui.slice(ui.indexOf('function draw(ms)'), ui.indexOf('const draft = () =>'));
  assert.match(stop, /host\?\.light\?\.\('off'\)/);
  assert.match(draw, /host\?\.light\?\.\(/);
  assert.match(controller, /light\(phase,progress,on\)\{setBacklight\(Z\.backlight\(phase,progress,on\)\)\}/);
});

test('Android-Hülle setzt die Fensterhelligkeit und gibt sie ohne Wachgrund wieder frei', () => {
  const java = fs.readFileSync('android/app/src/main/java/de/scarhand/morgenlicht/MainActivity.java', 'utf8');
  assert.match(java, /public void setBrightness\(double level\)/);
  assert.match(java, /screenBrightness/);
  const keep = java.slice(java.indexOf('private void updateKeepScreenOn()'), java.indexOf('protected void onDestroy()'));
  assert.match(keep, /applyBrightness\(BRIGHTNESS_SYSTEM\)/);
});

const javaSrc = (name) => fs.readFileSync(`android/app/src/main/java/de/scarhand/morgenlicht/${name}.java`, 'utf8');

test('Wochenplan in Java rechnet mit java.time wie die Seite (doppelte Stunde: die erste)', () => {
  const java = javaSrc('AlarmScheduler');
  const weekly = java.slice(java.indexOf('static long[] nextFromWeekly('), java.indexOf('private static int[] parseTime('));
  assert.doesNotMatch(weekly, /Calendar/);
  assert.match(weekly, /date\.atTime\(hm\[0\], hm\[1\]\)\.atZone\(zone\)/);
  assert.match(weekly, /getDayOfWeek\(\)\.getValue\(\) % 7/);
});

test('BootReceiver nimmt nur die Systemmeldungen aus dem Manifest an', () => {
  const java = javaSrc('BootReceiver');
  const manifest = fs.readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
  const filter = manifest.slice(manifest.indexOf('.BootReceiver'), manifest.indexOf('</receiver>', manifest.indexOf('.BootReceiver')));
  const actions = [...filter.matchAll(/action android:name="android\.intent\.action\.(\w+)"/g)].map((m) => m[1]);
  const constants = { LOCKED_BOOT_COMPLETED: 'ACTION_LOCKED_BOOT_COMPLETED', BOOT_COMPLETED: 'ACTION_BOOT_COMPLETED', MY_PACKAGE_REPLACED: 'ACTION_MY_PACKAGE_REPLACED', TIME_SET: 'ACTION_TIME_CHANGED', TIMEZONE_CHANGED: 'ACTION_TIMEZONE_CHANGED' };
  assert.equal(actions.length, 5);
  for (const action of actions) assert.match(java, new RegExp(`Intent\\.${constants[action]}\\b`), action);
  assert.match(java, /if \(!ACTIONS\.contains\(action\)\) return;/);
});

test('Weckton holt sich den Audio-Fokus und gibt ihn erst beim Stoppen frei', () => {
  const java = javaSrc('AlarmSound');
  assert.match(java, /AUDIOFOCUS_GAIN_TRANSIENT/);
  const stop = java.slice(java.indexOf('static void stop()'), java.indexOf('private static synchronized void stopPlayer()'));
  assert.match(stop, /abandonFocus\(\);/);
  const stopPlayer = java.slice(java.indexOf('private static synchronized void stopPlayer()'), java.indexOf('private static void prepare('));
  assert.doesNotMatch(stopPlayer, /abandonFocus/);
  assert.equal((java.match(/requestFocus\(context\);/g) || []).length, 2);
});

test('In der Android-App meldet die Seite keinen Service Worker an und räumt alte ab', () => {
  const js = fs.readFileSync('morgenlicht.js', 'utf8');
  const block = js.slice(js.indexOf('if (alarmNative) {\n  // In der Android-App'.replace('\n', js.includes('\r\n') ? '\r\n' : '\n')));
  assert.match(block, /^if \(alarmNative\) \{[\s\S]*?unregister\(\)[\s\S]*?\} else if \('serviceWorker' in navigator/);
});

test('Alpenfoto füllt jedes Handyformat ohne Kante oben oder unten', () => {
  for (const [w, h] of [[412, 915], [360, 640], [390, 844], [320, 568], [800, 1280], [915, 412]]) {
    const f = alpineFrame(w, h);
    assert.ok(f.top <= 0.5, `oben offen bei ${w}x${h}`);
    assert.ok(f.top + f.W * 1.5 >= h - 0.5, `unten offen bei ${w}x${h}`);
    assert.ok(f.left <= 0.5 && f.left + f.W >= w - 0.5, `seitlich offen bei ${w}x${h}`);
  }
});

const stageSandbox = (extra) => {
  const vm = require('node:vm');
  const src = fs.readFileSync('morgenlicht.js', 'utf8');
  const box = vm.createContext({ Z, Date, Math, performance, ...extra });
  return { box, src, run: (code) => vm.runInContext(code, box) };
};

test('Echter Wecker zeichnet den Sonnenaufgang flüssig statt sekündlich', () => {
  let queued = null, draws = 0;
  const { src, run } = stageSandbox({
    document: {hidden:false}, currentRun: { phase: 'sunrise' }, stillMotion: { matches: false },
    routine: { s: { light: true } }, activeMix: () => ({ scene: 0 }),
    requestAnimationFrame: (fn) => { queued = fn; return 1; },
    drawStage() { draws++; if (draws === 3) throw new Error('Zeichenfehler'); },
  });
  run(src.slice(src.indexOf('let stageFrame'), src.indexOf('/** Ende Bildtakt */')));
  run('animateStage()');
  // Eine Sekunde bei 60 Hz
  for (let i = 0; i < 60; i++) { const fn = queued; queued = null; fn(1000 + i * 1000 / 60); }
  assert.ok(draws >= 19 && draws <= 31, `${draws} Bilder pro Sekunde`);
  // Ein Zeichenfehler hält den Takt nicht an, das Ende des Weckers schon
  run('currentRun = null');
  const fn = queued; queued = null; fn(3000);
  assert.equal(queued, null);
});

test('Aufstehen blendet weich aus, ein neuer Start oder Verdecken beendet das sofort', () => {
  const calls = [];
  let timer = null;
  const stage = {
    hidden: false, inert: false, dataset: { phase: 'ring' }, classList: { remove() {} },
    animate: () => ({ cancel: () => calls.push('cancel') }),
  };
  const frame = { inert: true };
  const { src, run } = stageSandbox({
    ui:()=>null, cancelAnimationFrame(){}, stageFrame:0, stageGap:0, stageDrawn:0, stage, frame, document: { hidden: false }, stillMotion: { matches: false },
    setTimeout: (fn) => { timer = fn; return 1; }, clearTimeout: () => { timer = null; },
    setBacklight: (v) => calls.push(v), alarmNative: { keepAwake: (v) => calls.push(v) }, exitFullscreen() {},
  });
  run(src.slice(src.indexOf('let fadeTimer'), src.indexOf('/** Android-App: nach dem Wecken')));
  run('fadeStage()');
  assert.equal(stage.hidden, false);
  assert.equal(stage.inert, true);
  assert.equal(frame.inert, false, 'App ist sofort bedienbar');
  assert.deepEqual(calls, []);
  timer();
  assert.equal(stage.hidden, true);
  assert.equal(stage.inert, false);
  assert.deepEqual(calls, ['cancel', -1, false]);

  // Verspätet sich das erste Bild, wird die Animation nicht abgeschnitten: Ihr Ende schließt die Ansicht
  stage.hidden = false;
  run('fadeStage();fade.onfinish()');
  assert.equal(stage.hidden, true);
  assert.equal(timer, null);

  stage.hidden = false; calls.length = 0;
  run('fadeStage();closeStage()');
  assert.equal(stage.hidden, true);
  assert.equal(timer, null);

  stage.hidden = false;
  run('document.hidden = true;fadeStage()');
  assert.equal(stage.hidden, true, 'verdeckt: ohne Ausblenden schließen');
});

test('Jede Landschaft wird ohne Helligkeitssprung bis zum Endbild heller', () => {
  const { dawnProgress } = require('../sunrise/plan.js');
  const curves = new Set();
  for(let scene=0;scene<10;scene++){
    assert.equal(dawnProgress(scene,-1),0);
    assert.equal(dawnProgress(scene,2),1);
    curves.add(dawnProgress(scene,0.5));
    for(let i=1;i<=100;i++) assert.ok(dawnProgress(scene,i/100)>dawnProgress(scene,(i-1)/100));
  }
  assert.equal(curves.size,10);
});

test('Automatische Nachtansicht über Mitternacht und bei gleichen Grenzen', () => {
  const { inWindow } = require('../sunrise/plan.js');
  for(let h=0;h<24;h++){
    assert.equal(inWindow(h,21,7), h>=21||h<7);
    assert.equal(inWindow(h,3,6), h>=3&&h<6);
    assert.equal(inWindow(h,7,7),false);
  }
});

test('Zusatzspur respektiert Stille, eigene Mischung und Wochenplan', () => {
  const p=profile();
  p.s.layers=true;
  for(let scene=0;scene<10;scene++){
    p.selected=scene;
    const mix=resolve(p,0);
    assert.equal(mix.tracks.length,scene===5?0:2);
    assert.equal(mix.ringTracks.length,mix.tracks.length);
    assert.equal(JSON.parse(mix.asset.slice(4)).layers,scene===5?undefined:true);
    assert.ok(mix.tracks.reduce((n,t)=>n+t[1],0)<=1);
  }
  p.s.manual=true;
  p.s.mix=[[1,45],[2,32]];
  assert.equal(JSON.parse(resolve(p,0).asset.slice(4)).layers,undefined);
  p.s.volume=0;
  assert.deepEqual(resolve(p,0).tracks,[]);
});

test('Zeitumstellung in Berlin – fehlende Stunde verschieben, doppelte nur einmal', () => {
  const old=process.env.TZ;
  try {
    process.env.TZ='Europe/Berlin';
    const p={wake:'02:30',days:[0],lead:30,sleep:0};
    const spring=Z.plan(p,Date.parse('2027-03-27T20:00:00Z'));
    const autumn=Z.plan(p,Date.parse('2027-10-30T20:00:00Z'));
    assert.equal(spring.end,Date.parse('2027-03-28T01:30:00Z'));
    assert.equal(autumn.end,Date.parse('2027-10-31T00:30:00Z'));
    assert.equal(Z.plan(p,autumn.end+60000).end,Date.parse('2027-11-07T01:30:00Z'));
    for(const run of [spring,autumn]) assert.equal(run.end-run.start,1800000);
  } finally {if(old===undefined)delete process.env.TZ;else process.env.TZ=old}
});

test('Stummer und gesperrter Alarm werden trotz bestätigtem Termin erkannt',()=>{
  const src=fs.readFileSync('morgenlicht.js','utf8');
  const sandbox={LANG:{lang:'de'},t:x=>x,armedEnd:()=>1,alarmNative:{status:()=>JSON.stringify({
    confirmed:true, silent:true,channelBlocked:true,alarmVolume:0,alarmChannel:true
  })}};
  require('node:vm').runInNewContext(src.slice(src.indexOf('function systemWarnings()'),src.indexOf('function fillList(')),sandbox);
  const rows=sandbox.systemWarnings();
  assert.equal(rows.filter(row=>row[0]==='warn').length,3);
  assert.ok(rows.some(row=>row[3]==='confirmed'));
});

test('Verdeckte Weckansicht beendet den Bildtakt',()=>{
  const {src,run}=stageSandbox({document:{hidden:true},currentRun:{phase:'sunrise'}});
  run(src.slice(src.indexOf('let stageFrame'), src.indexOf('/** Ende Bildtakt */')));
  run('animateStage(1234)');
  assert.equal(run('stageFrame'),0);
});

test('Wochenendlautstärke wird nach lokaler Weckzeit gewählt, auch bei 0 %',()=>{
  const {volumeAt}=require('../sunrise/plan.js');
  const s={volume:55,weekendVolume:0,splitVolume:true};
  assert.equal(volumeAt(s,new Date(2027,0,1,23)),.55);
  assert.equal(volumeAt(s,new Date(2027,0,2,0)),0);
  assert.equal(volumeAt(s,new Date(2027,0,3,23)),0);
  assert.equal(volumeAt(s,new Date(2027,0,4,0)),.55);
});
test('Schlummergrenze auf der Seite und nach nativem Neustart',()=>{
  const {src,box,run}=stageSandbox({alarmNative:null,routine:{s:{maxSnooze:1}}});
  run(src.slice(src.indexOf('function canSnooze('),src.indexOf('function snoozeAlarm(')));
  assert.equal(box.canSnooze({ringCount:0}),true);
  assert.equal(box.canSnooze({ringCount:1}),false);
  box.alarmNative={canSnooze:()=>false};
  assert.equal(box.canSnooze({ringCount:0}),false);
});
test('Oberfläche lässt sich als JavaScript laden',()=>{
  const html=fs.readFileSync('sunrise/index.html','utf8');
  new (require('node:vm').Script)(html.split('<script>')[1].split('</script>')[0]);
});

test('Natürlicher Morgen variiert lokal, bleibt pro Datum stabil und endet bei voller Helligkeit',()=>{
  const {morningVariation,dawnProgress}=require('../sunrise/plan.js');
  const a=+new Date(2027,0,1,6), b=+new Date(2027,0,2,6);
  assert.deepEqual(morningVariation(a,false),{wind:1,warmth:0,curve:0,cloud:1});
  assert.deepEqual(morningVariation(a,true),morningVariation(a+60000,true));
  assert.notDeepEqual(morningVariation(a,true),morningVariation(b,true));
  for(let day=1;day<=7;day++) for(let scene=0;scene<10;scene++){
    const v=morningVariation(+new Date(2027,0,day,7),true);
    assert.equal(dawnProgress(scene,0,v.curve),0);
    assert.equal(dawnProgress(scene,1,v.curve),1);
    let last=0;
    for(let i=1;i<=100;i++){const p=dawnProgress(scene,i/100,v.curve);assert.ok(p>=last && p<=1);last=p;}
  }
});
test('Natürlicher Morgen: lokale Vogelspur, keine höhere Mischlautstärke, Android-Zyklus stimmt',()=>{
  const {soundCycle,volumeAt}=require('../sunrise/plan.js');
  const p=profile();p.s.naturalMorning=true;
  const cycle=soundCycle(p);assert.equal(cycle.length,7);
  const birds=new Set();
  for(let day=0;day<14;day++){
    const end=+new Date(1970,0,1+day,12), m=resolve(p,end);
    assert.equal(m.asset,cycle[day%7]);
    assert.ok(m.tracks.reduce((sum,t)=>sum+t[1],0)<=1);
    assert.equal(volumeAt(p.s,end),.6);
    birds.add(m.tracks[1][0]);
  }
  assert.equal(birds.size,2);
  p.selected=5;assert.deepEqual(resolve(p,0).tracks,[]);
  p.s.manual=true;p.s.mix=[[1,80]];assert.deepEqual(resolve(p,0).tracks,[['sounds/regen.wav',.8]]);
});
test('Zen-Garten und Savanne bekommen nie europäische Vogelstimmen dazu',()=>{
  for(const key of ['layers','naturalMorning']) for(const selected of [7,9]) for(let day=0;day<7;day++){
    const p={...profile(),selected};p.s[key]=true;
    const tracks=resolve(p,+new Date(1970,0,1+day,12)).tracks.map(([file])=>file);
    assert.equal(tracks.length,2);
    assert.ok(!tracks.some(file=>['sounds/wald.wav','sounds/nachtigall.wav'].includes(file)),`${key} ${selected}: ${tracks}`);
  }
});
test('Jede genannte Tonquelle in der App steht auch in QUELLEN.md und umgekehrt',()=>{
  const files=text=>[...new Set([...text.matchAll(/commons\.wikimedia\.org\/wiki\/File:([^")\]]+?\.(?:ogg|wav))/g)].map(m=>decodeURIComponent(m[1])))].sort();
  assert.deepEqual(files(fs.readFileSync('sunrise/index.html','utf8')),files(fs.readFileSync('sounds/QUELLEN.md','utf8')));
});
test('Früherer fremder Wecker ist keine Bestätigung der eigenen Systemanmeldung',()=>{
  const src=fs.readFileSync('morgenlicht.js','utf8');
  const sandbox={LANG:{lang:'de'},t:x=>x,armedEnd:()=>1,alarmNative:{status:()=>JSON.stringify({earlier:true,ownPending:false})}};
  require('node:vm').runInNewContext(src.slice(src.indexOf('function systemWarnings()'),src.indexOf('function fillList(')),sandbox);
  assert.ok(sandbox.systemWarnings().some(row=>row[0]==='warn'&&row[3]==='earlier'));
  sandbox.alarmNative.status=()=>JSON.stringify({earlier:true,ownPending:true});
  assert.ok(!sandbox.systemWarnings().some(row=>row[3]==='confirmed'));
});
test('own alarm tone is shown by its file name, as plain text', () => {
  const { toneName } = require('../sunrise/plan.js');
  assert.equal(toneName('Luca Weck Ton.m4a'), 'Luca Weck Ton');
  assert.equal(toneName('2. Jan. um 17:01'), '2. Jan. um 17:01');
  for (const none of ['', undefined, null, '.mp3']) assert.equal(toneName(none), '');
  assert.equal(toneName('<img src=x onerror="a()">.wav'), '&#60;img src=x onerror=&#34;a()&#34;&#62;');
  assert.equal([...toneName('🌅'.repeat(60) + '.mp3')].length, 40);
  // Gezeigt wird der Name, den Android gespeichert hat; ohne Namen bleibt „Eigener Weckton“
  const ui = fs.readFileSync('sunrise/index.html', 'utf8');
  assert.match(ui, /audioPlan\.toneName\(host\.customName\?\.\(\)\)/);
  assert.match(ui, /ownTone\(\) \|\| t\('Eigener Weckton'/);
});
