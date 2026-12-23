/* Der Wecktest muss den Hänger-Dialog einer fremden Emulator-App erkennen, auch unter Android 14. */
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const source = readFileSync(join(__dirname, 'wecktest.mjs'), 'utf8').replace(/\r\n/g, '\n');
const block = /\/\* -+ Fokus -+ \*\/\n([\s\S]*?)\/\* -+ Ende Fokus -+ \*\//.exec(source);
const PKG = 'de.scarhand.morgenlicht';
const DIALOG = 'Window{6387e9 u0 Application Not Responding: com.google.android.apps.nexuslauncher}';
const APP = `Window{522eed4 u0 ${PKG}/${PKG}.MainActivity}`;

/** Android 14 stellt "dumpsys window" nach einem Hänger den Zustand von damals voran, samt eigener Zeile mCurrentFocus. */
function phone(now, atAnr) {
  const sent = [];
  const displays = `WINDOW MANAGER DISPLAY CONTENTS (dumpsys window displays)\n  Display: mDisplayId=0\n  mCurrentFocus=${now}\n`;
  const box = {
    PKG, console: { log() {} },
    sh(command) {
      sent.push(command);
      if (command === 'dumpsys window displays') return displays;
      if (command === 'dumpsys window') return `WINDOW MANAGER LAST ANR (dumpsys window lastanr)\nLast ANR continued\n  mCurrentFocus=${atAnr}\n${displays}`;
      return '';
    },
  };
  assert.ok(block, 'Abschnitt "Fokus" fehlt in wecktest.mjs');
  vm.runInNewContext(block[1] + '\nthis.closeForeignAnr = closeForeignAnr; this.appFocused = appFocused;', box);
  return { ...box, closed: () => sent.some((c) => c.includes('CLOSE_SYSTEM_DIALOGS')) };
}

test('Fremder Hänger-Dialog wird geschlossen, auch wenn beim Hänger kein Fenster den Fokus hatte', () => {
  const p = phone(DIALOG, 'null');
  assert.equal(p.closeForeignAnr(), true);
  assert.equal(p.closed(), true);
});

test('Hängt die eigene App, bleibt der Dialog stehen und der Wecktest schlägt fehl', () => {
  const p = phone(`Window{1 u0 Application Not Responding: ${PKG}}`, 'null');
  assert.equal(p.closeForeignAnr(), false);
  assert.equal(p.closed(), false);
  assert.equal(p.appFocused(), false);
});

test('Fokus der App zählt nur, wenn sie ihn jetzt hat', () => {
  assert.equal(phone(APP, 'null').appFocused(), true);
  assert.equal(phone(DIALOG, APP).appFocused(), false);
});
