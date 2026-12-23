/* Lebendige Szenen dürfen den Wecker nie stören: Jeder Fehler muss beim stillen Foto enden. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const vm = require('node:vm');
const { create, SCENES, SLOW_MS, SLOW_FRAMES } = require('../sunrise/leben.js');

const photo = { naturalWidth: 941, naturalHeight: 1672 };

/** Seite mit nachgebildetem Grafikchip; opt überschreibt einzelne Antworten */
function setup(opt = {}) {
  const state = { time: 1000, drawn: 0, asked: [], listeners: {}, contexts: 0 };
  const gl = new Proxy({}, {
    get(_, name) {
      if (name in (opt.gl || {})) return opt.gl[name];
      if (name === 'drawArrays') return () => { state.drawn++; };
      if (name === 'isContextLost') return () => false;
      if (/^[A-Z_0-9]+$/.test(name)) return 1;
      return () => ({});
    },
  });
  const canvas = {
    addEventListener: (name, fn) => { state.listeners[name] = fn; },
    getContext: (kind, wish) => { state.contexts++; state.wish = wish; return opt.noGl ? null : gl; },
  };
  const image = { naturalWidth: 'mask' in opt ? opt.mask : 941 };
  const life = create({
    canvas: () => canvas, now: () => state.time, warn() {},
    image: (url) => { state.asked.push(url); return image; },
  });
  return { life, state, canvas, image };
}

test('Zen-Garten lebt, andere Szenen zeichnen weiter wie bisher', () => {
  const { life, state, canvas } = setup();
  assert.equal(life.draw(7, photo, 1, 0.5), canvas);
  assert.equal(state.drawn, 1);
  for (const id of [0, 1, 2, 3, 4, 5, 6, 8, 9]) assert.equal(life.draw(id, photo, 1, 0.5), null);
});

test('Solange Foto oder Maske fehlen, bleibt das stille Foto; danach geht es los', () => {
  const { life, image, canvas, state } = setup({ mask: 0 });
  assert.equal(life.draw(7, { naturalWidth: 0 }, 1, 1), null);
  assert.equal(life.draw(7, photo, 1, 1), null);
  assert.equal(state.contexts, 0);
  image.naturalWidth = 941;
  assert.equal(life.draw(7, photo, 1, 1), canvas);
  image.onerror();
  assert.equal(life.draw(7, photo, 1, 1), null);
});

test('Ohne WebGL, bei Fehlern im Grafikprogramm und bei verlorenem Grafikchip kommt das stille Foto', () => {
  const broken = [
    { noGl: true },
    { gl: { getShaderParameter: () => false } },
    { gl: { getProgramParameter: () => false } },
    { gl: { texImage2D: () => { throw new Error('SecurityError'); } } },
    { gl: { drawArrays: () => { throw new Error('weg'); } } },
  ];
  for (const opt of broken) {
    const { life, state } = setup(opt);
    assert.equal(life.draw(7, photo, 1, 1), null);
    assert.equal(life.dead, true);
    const tries = state.contexts;
    assert.equal(life.draw(7, photo, 1, 1), null);
    assert.equal(state.contexts, tries, 'kein zweiter Versuch in jedem Bild');
  }
  const { life, state, canvas } = setup();
  assert.equal(life.draw(7, photo, 1, 1), canvas);
  state.listeners.webglcontextlost();
  assert.equal(life.draw(7, photo, 1, 1), null);
});

test('Grafik ohne Chip-Beschleunigung wird gar nicht erst genommen', () => {
  const { life, state } = setup();
  life.draw(7, photo, 1, 1);
  assert.equal(state.wish.failIfMajorPerformanceCaveat, true);
});

test('Ruckelt es dauerhaft, wechselt die Szene zum stillen Foto', () => {
  const { life, state } = setup();
  const step = (ms) => { state.time += ms; return life.draw(7, photo, 1, 1); };
  step(50);
  for (let i = 0; i < SLOW_FRAMES - 1; i++) assert.ok(step(SLOW_MS + 50));
  assert.ok(step(50), 'ein flüssiges Bild setzt die Zählung zurück');
  for (let i = 0; i < 60; i++) assert.ok(step(1000), 'sekündlicher Takt ist kein Ruckeln');
  for (let i = 0; i < SLOW_FRAMES - 1; i++) assert.ok(step(SLOW_MS + 50));
  assert.equal(step(SLOW_MS + 50), null);
  assert.equal(step(50), null);
});

test('Fehlt leben.js, startet die Oberfläche trotzdem', () => {
  const ui = fs.readFileSync('sunrise/index.html', 'utf8').replace(/\r\n/g, '\n');
  const start = ui.indexOf('const life = ');
  const code = ui.slice(start, ui.indexOf('\n    // Koordinaten beziehen sich', start));
  const box = { window: {} };
  vm.runInNewContext(code + '\nthis.life = life;', box);
  assert.equal(box.life.draw(7, photo, 1, 1), null);
});

test('Masken sind vorhanden und mit leben.js offline erfasst', () => {
  const sw = fs.readFileSync('morgenlicht-sw.js', 'utf8');
  const files = ['leben.js', ...Object.values(SCENES).map((s) => s.mask)];
  for (const file of files) {
    assert.ok(fs.statSync('sunrise/' + file).size > 5000, file);
    assert.ok(sw.includes("'sunrise/" + file + "'"), file);
  }
});
