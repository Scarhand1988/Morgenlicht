'use strict';
// Alltag-Extras: Regeln, die nie still wegfallen dürfen. Den echten Ablauf prüft der Wecktest auf dem Emulator.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const java=name=>fs.readFileSync(`android/app/src/main/java/de/scarhand/morgenlicht/${name}.java`,'utf8').replace(/\r\n/g,'\n');
const NEW=['Extras','ExtrasBridge','ExtrasReceiver','AwakeCheck','EveningCheck','Weather','HueLamps','AlarmWidget','SleepData'];

test('every extra is off until the user switches it on',()=>{
  const bridge=java('ExtrasBridge');
  // opt… ohne Vorgabe heißt 0, '' oder false
  for(const part of ['optInt("awake")','optString("evening")','optBoolean("first")','optBoolean("morning")','optInt("frost")','hue.optBoolean("on")'])assert.ok(bridge.includes(part),part);
  assert.match(java('AwakeCheck'),/getInt\("awakeMinutes", 0\)/);
  assert.match(java('Weather'),/optInt\("frost"\) == 0 \|\| place == null\) return/);
});
test('only the system alarm starts ringing, extras never do',()=>{
  for(const name of NEW)assert.doesNotMatch(java(name),/AlarmService\.start|AlarmSound\.(play|start)|startForegroundService/,name);
  assert.match(java('AwakeCheck'),/AlarmScheduler\.schedule\(context, 0, now \+ 2_000L\)/);
});
test('next alarm is set before the app asks whether you are awake',()=>{
  const receiver=java('AlarmReceiver');
  assert.ok(receiver.indexOf('AlarmScheduler.followUp(context)')<receiver.indexOf('AwakeCheck.start(context)'));
  const page=fs.readFileSync('morgenlicht.js','utf8'),finish=page.slice(page.indexOf('function finish(reason)'));
  assert.ok(finish.indexOf('planNextAlarm(reason, run)')<finish.indexOf('extrasNative?.gotUp()'));
});
test('wake check and scheduler share one lock, so they can never block each other',()=>{
  assert.doesNotMatch(java('AwakeCheck'),/static synchronized/);
  assert.equal(java('AwakeCheck').match(/synchronized \(AlarmScheduler\.class\)/g).length,6);
});
test('a suggestion never changes the alarm by itself',()=>{
  assert.doesNotMatch(java('EveningCheck'),/AlarmScheduler\.(schedule|setWeekly|cancel\(|skipNext)/);
  const ui=fs.readFileSync('sunrise/extras.js','utf8');
  // onceDate nur in applyOutlook, und dort erst nach erneutem Lesen
  assert.equal(ui.match(/s\.onceDate = /g).length,1);
  const apply=ui.slice(ui.indexOf('function applyOutlook'),ui.indexOf('function extrasPanel'));
  assert.ok(apply.indexOf('.outlook()')<apply.indexOf('s.onceDate = '));
  assert.match(apply,/result\.confirmed/);
});
test('lamps: local network only, pinned certificate, key stays in Android',()=>{
  const hue=java('HueLamps'),bridge=java('ExtrasBridge');
  assert.match(hue,/if \(!local\(ip\)\) throw/);
  assert.match(hue,/!pin\.equals\(seen\[0\]\)\) throw new CertificateException/);
  assert.match(hue,/setInstanceFollowRedirects\(false\)/);
  assert.doesNotMatch(bridge,/optString\("(key|pin)"\)/);
  for(const name of NEW)assert.doesNotMatch(java(name),/Log\.[dewiv]\(|cleartext|http:\/\//,name);
});
test('weather request carries only coordinates of the chosen place',()=>{
  const weather=java('Weather'),manifest=fs.readFileSync('android/app/src/main/AndroidManifest.xml','utf8');
  assert.deepEqual([...weather.matchAll(/https:\/\/([\w.-]+)/g)].map(m=>m[1]),['geocoding-api.open-meteo.com','api.open-meteo.com']);
  assert.doesNotMatch(manifest,/ACCESS_(FINE|COARSE|BACKGROUND)_LOCATION|usesCleartextTraffic="true"/);
});
test('sleep data: read only, never stored, never used for the alarm time',()=>{
  const manifest=fs.readFileSync('android/app/src/main/AndroidManifest.xml','utf8');
  assert.deepEqual([...manifest.matchAll(/permission\.health\.(\w+)/g)].map(m=>m[1]),['READ_SLEEP']);
  assert.doesNotMatch(java('SleepData'),/insertRecords|deleteRecords|Extras\.(edit|write)|AlarmScheduler/);
});
test('widget needs two taps and shows only what Android stored',()=>{
  const widget=java('AlarmWidget');
  assert.match(widget,/plannedEnd\(context\)/);
  assert.match(widget,/if \(confirmed && end > now && !AlarmService\.running\(\)\)/);
  assert.match(java('AlarmScheduler'),/AlarmWidget\.update\(context\);\n        return true;/);
});
test('extras script loads, is available offline and hides itself in the browser',()=>{
  const code=fs.readFileSync('sunrise/extras.js','utf8');
  assert.ok(fs.readFileSync('morgenlicht-sw.js','utf8').includes("'sunrise/extras.js'"));
  const context=vm.createContext({parent:{},t:de=>de,fmt:d=>d.toTimeString().slice(0,5),$:()=>({}),panelEl:{open:false}});
  vm.runInContext(code,context);
  assert.equal(vm.runInContext('extrasPanel()',context),undefined);
  assert.equal(vm.runInContext('extrasDuration(130*60000)',context),'2 Std. 10 min');
  assert.equal(vm.runInContext('outlookText({})',context),'');
  const begin=+new Date(2027,1,3,7,0);
  assert.equal(vm.runInContext(`outlookText({event:{begin:${begin},title:'Zahnarzt'},frost:true,temperature:-2.6})`,context),'07:00 Zahnarzt · Frost möglich: -3 °C');
});
