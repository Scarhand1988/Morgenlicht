const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolve, schedule, paths, dawnStart } = require('../sunrise/plan.js');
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
  for (let i = 0; i < 7; i++)
    assert.equal(
      resolve({ ...profile(), selected: i }, Date.now()).tracks.length,
      i === 5 ? 0 : 1,
    );
  assert.equal(
    resolve({ ...profile(), selected: 2 }, 0).tracks[0][0],
    'sunrise/12.mp3',
  );
});
test('Alpenmorgen und Fensterregen bleiben in beiden Weckstufen Naturtöne', () => {
  for (const [selected, nature] of [[0, 10], [6, 15]]) {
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
