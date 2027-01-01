/* Lebendige Szenen dürfen den Wecker nie stören: Jeder Fehler muss beim stillen Foto enden. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const vm = require('node:vm');
const { create, SCENES, SLOW_MS, SLOW_FRAMES } = require('../sunrise/leben.js');

const photo = { complete: true, naturalWidth: 941, naturalHeight: 1672 };

/** Seite mit nachgebildetem Grafikchip; opt überschreibt einzelne Antworten */
function setup(opt = {}) {
  const state = { time: 1000, drawn: 0, asked: [], listeners: {}, contexts: 0, freed: 0 };
  const gl = new Proxy({}, {
    get(_, name) {
      if (name in (opt.gl || {})) return opt.gl[name];
      if (name === 'drawArrays') return () => { state.drawn++; };
      if (name === 'isContextLost') return () => false;
      if (name === 'getExtension') return () => ({ loseContext: () => { state.freed++; state.listeners.webglcontextlost(); } });
      if (/^[A-Z_0-9]+$/.test(name)) return 1;
      return () => ({});
    },
  });
  const canvas = {
    addEventListener: (name, fn) => { state.listeners[name] = fn; },
    getContext: (kind, wish) => { state.contexts++; state.wish = wish; return opt.noGl ? null : gl; },
  };
  const image = { complete: true, naturalWidth: 'mask' in opt ? opt.mask : 941 };
  const images = {};
  const life = create({
    canvas: () => canvas, now: () => state.time, warn() {},
    image: (url) => { state.asked.push(url); return images[url] = opt.each ? { complete: true, naturalWidth: 941 } : image; },
  });
  return { life, state, canvas, image, images };
}

test('Strand, Wolken, Regen, Zen-Garten, Winterhütte und Savanne leben, die übrigen zeichnen wie bisher', () => {
  const { life, state, canvas } = setup();
  const alive = [1, 4, 6, 7, 8, 9];
  for (const id of alive) assert.equal(life.draw(id, photo, 1, 0.5), canvas, 'Szene ' + id);
  assert.equal(state.drawn, alive.length);
  for (const id of [0, 2, 3, 5]) assert.equal(life.draw(id, photo, 1, 0.5), null, 'Szene ' + id);
});

test('Fehlt eines der Zusatzbilder, bleibt nur diese Szene beim stillen Foto', () => {
  for (const [id, { code, ...files }] of Object.entries(SCENES)) {
    for (const file of Object.values(files)) {
      const { life, images, canvas } = setup({ each: true });
      assert.equal(life.draw(id, photo, 1, 1), canvas);
      images[file].onerror();
      assert.equal(life.draw(id, photo, 1, 1), null, file);
      assert.equal(life.draw(id === '4' ? 7 : 4, photo, 1, 1), canvas, 'andere Szene nach ' + file);
    }
  }
});

test('Grafikprogramme erwarten nur Werte, die leben.js auch liefert', () => {
  for (const [id, { code, ...files }] of Object.entries(SCENES)) {
    const wanted = [...code.matchAll(/uniform \w+ ([^;]+);/g)].flatMap((m) => m[1].split(/,\s*/));
    const given = ['photo', ...Object.keys(files), 't', 'p'];
    assert.deepEqual(wanted.filter((name) => !given.includes(name)), [], 'Szene ' + id);
  }
});

test('Regen am Fenster: Das Kaminfeuer brennt mit der Zeit, das Fenster bleibt davon getrennt', () => {
  const { code } = SCENES[6], start = code.indexOf('vec3 hearth(');
  assert.ok(start > 0, 'Kaminfeuer fehlt');
  const hearth = code.slice(start, code.indexOf('void main()'));
  assert.match(code.slice(code.indexOf('float blaze('), start), /\bt \*/, 'Flammen steigen mit der Zeit');
  assert.match(hearth, /m\.g/, 'Flammen hinter dem Scheit');
  assert.match(hearth, /m\.b/, 'Flamme vor dem Scheit');
  const main = code.slice(code.indexOf('void main()'));
  assert.ok(main.indexOf('hearth(') > 0 && main.indexOf('hearth(') < main.indexOf('return;'), 'Feuer auch außerhalb der Scheibe');
});

test('Beim Szenenwechsel wird der Grafikspeicher der alten Szene frei, ohne als Ausfall zu gelten', () => {
  const { life, state, canvas } = setup();
  life.draw(7, photo, 1, 1);
  life.draw(7, photo, 2, 1);
  assert.equal(state.freed, 0);
  assert.equal(life.draw(9, photo, 3, 1), canvas);
  assert.equal(state.freed, 1);
  assert.equal(life.draw(7, photo, 4, 1), canvas, 'zurück zur ersten Szene');
  assert.equal(state.freed, 2);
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

test('Halb geladene Bilder kommen nicht auf den Grafikchip: Die Größe steht schon fest, der Inhalt wäre schwarz', () => {
  const { life, image, canvas, state } = setup();
  image.complete = false;
  assert.equal(life.draw(1, photo, 1, 1), null);
  image.complete = true;
  assert.equal(life.draw(1, { ...photo, complete: false }, 1, 1), null);
  assert.equal(state.contexts, 0);
  assert.equal(life.draw(1, photo, 1, 1), canvas);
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
    const tries = state.contexts;
    assert.equal(life.draw(7, photo, 1, 1), null);
    assert.equal(state.contexts, tries, 'kein zweiter Versuch in jedem Bild');
  }
  const { life, state, canvas } = setup();
  assert.equal(life.draw(7, photo, 1, 1), canvas);
  state.listeners.webglcontextlost();
  assert.equal(life.draw(7, photo, 1, 1), null);
  assert.equal(life.draw(9, photo, 1, 1), null, 'ein verlorener Grafikchip betrifft alle Szenen');
});

test('Scheitert das Grafikprogramm einer Szene, laufen die anderen weiter', () => {
  let ok = false;
  const { life, state, canvas } = setup({ gl: { getShaderParameter: () => ok } });
  assert.equal(life.draw(9, photo, 1, 1), null);
  ok = true;
  assert.equal(life.draw(7, photo, 1, 1), canvas);
  const tries = state.contexts;
  assert.equal(life.draw(9, photo, 1, 1), null, 'die kaputte Szene bleibt still');
  assert.equal(state.contexts, tries);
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
  assert.ok(life.draw(4, photo, 1, 1), 'eine leichtere Szene darf es noch versuchen');
});

test('Fehlt leben.js, startet die Oberfläche trotzdem', () => {
  const ui = fs.readFileSync('sunrise/index.html', 'utf8').replace(/\r\n/g, '\n');
  const start = ui.indexOf('const life = ');
  const code = ui.slice(start, ui.indexOf('\n    // Koordinaten beziehen sich', start));
  const box = { window: {} };
  vm.runInNewContext(code + '\nthis.life = life;', box);
  assert.equal(box.life.draw(7, photo, 1, 1), null);
});

test('Nur die große Szene und der Weckbildschirm leben, Startseite und Kacheln zeigen das Foto', () => {
  const ui = fs.readFileSync('sunrise/index.html', 'utf8').replace(/\r\n/g, '\n');
  assert.equal(ui.split('life.draw(').length, 2, 'ein einziger Weg zur lebendigen Szene');
  const start = ui.indexOf('const life = ');
  const code = ui.slice(start, ui.indexOf('\n    // Koordinaten beziehen sich', start));
  const calls = [];
  const box = { window: { SunriseLife: { create: () => ({ draw: (...a) => { calls.push(a); return 'bild'; } }) } }, motion: 2, calls };
  vm.runInNewContext(code + '\nthis.alive = alive;', box);
  for (const id of ['sky', '', 'tile']) assert.equal(box.alive({ id }, 9, photo, 0.5), null);
  assert.equal(calls.length, 0);
  for (const id of ['scene', 'morningCanvas']) assert.equal(box.alive({ id }, 9, photo, 0.5), 'bild');
  assert.deepEqual(calls[1], [9, photo, 24, 0.5]);
  for (const name of ['landscape', 'natureDawn', 'rainWindow']) {
    const body = ui.slice(ui.indexOf('function ' + name + '('));
    assert.ok(body.slice(0, body.indexOf('\n    }\n')).includes('alive(el, '), name);
  }
});

test('Zusatzbilder sind vorhanden und mit leben.js offline erfasst', () => {
  const sw = fs.readFileSync('morgenlicht-sw.js', 'utf8');
  const files = ['leben.js', ...Object.values(SCENES).flatMap(({ code, ...files }) => Object.values(files))];
  assert.equal(new Set(files).size, 9);
  for (const file of files) {
    assert.ok(fs.statSync('sunrise/' + file).size > 5000, file);
    assert.ok(sw.includes("'sunrise/" + file + "'"), file);
  }
});

test('Vorschau gibt die Grafik frei und kann dieselbe Szene neu starten',()=>{
  const {life,state,canvas}=setup();
  assert.equal(life.draw(6,photo,1,0.5),canvas);
  life.release();
  life.release();
  assert.equal(state.freed,1);
  assert.equal(life.draw(6,photo,2,0.6),canvas);
  assert.equal(state.contexts,2);
});

test('Bei anhaltendem Ruckeln sinkt vor dem Standbild die Auflösung',()=>{
  const {life,state,canvas}=setup();
  life.draw(6,photo,1,0.2);
  assert.equal(canvas.width,photo.naturalWidth);
  for(let i=0;i<SLOW_FRAMES/2;i++){
    state.time+=SLOW_MS+30;
    assert.ok(life.draw(6,photo,1,0.3));
  }
  assert.equal(canvas.width,Math.round(photo.naturalWidth*0.65));
  assert.equal(state.freed,1);
});
