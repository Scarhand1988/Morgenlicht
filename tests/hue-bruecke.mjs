/*
 * Nachgebaute Hue Bridge für den Wecktest. Sie kann nur, was die App braucht: Link-Knopf, Räume, grouped_light.
 * Sie beweist, dass die App die erwarteten Befehle schickt. Eine echte Bridge mit echten Lampen ersetzt sie nicht.
 *   https://127.0.0.1:443   Bridge (im Emulator: 10.0.2.2)
 *   http://127.0.0.1:9444   Steuerung: /log, /knopf (drücken), /tausch (anderes Zertifikat), /ende
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createTls } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const KEY = 'wecktest-schluessel', GROUP = '11111111-2222-4333-8444-555555555555';
const dir = mkdtempSync(join(tmpdir(), 'hue-'));
function certificate(name) {
  const key = join(dir, name + '.key'), cert = join(dir, name + '.crt');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650', '-keyout', key, '-out', cert, '-subj', '/CN=' + name],
    { stdio: 'ignore' });
  return { key: readFileSync(key), cert: readFileSync(cert) };
}
const first = certificate('001788fffe000001'), second = certificate('001788fffe000002');
rmSync(dir, { recursive: true, force: true });

let pressed = false, on = false;
const log = [];
const bridge = createTls(first, (request, response) => {
  let text = '';
  request.on('data', (part) => { text += part; });
  request.on('end', () => {
    const body = text ? JSON.parse(text) : null, path = request.url;
    const send = (code, data) => { response.writeHead(code, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(data)); };
    if (path === '/api' && request.method === 'POST') {
      log.push({ path, pressed });
      return send(200, [pressed ? { success: { username: KEY, clientkey: '00' } } : { error: { type: 101, address: '', description: 'link button not pressed' } }]);
    }
    if (request.headers['hue-application-key'] !== KEY) return send(403, { errors: [{ description: 'unauthorized' }], data: [] });
    log.push({ method: request.method, path, body });
    if (path === '/clip/v2/resource/room') return send(200, { errors: [], data: [{ id: 'r1', metadata: { name: 'Schlafzimmer' }, services: [{ rid: GROUP, rtype: 'grouped_light' }] }] });
    if (path === '/clip/v2/resource/zone') return send(200, { errors: [], data: [] });
    if (path === '/clip/v2/resource/grouped_light/' + GROUP) {
      if (request.method === 'PUT' && body.on) on = body.on.on;
      return send(200, { errors: [], data: [{ id: GROUP, type: 'grouped_light', on: { on } }] });
    }
    send(404, { errors: [{ description: 'not found' }], data: [] });
  });
});
const control = createServer((request, response) => {
  if (request.url === '/knopf') pressed = true;
  if (request.url === '/tausch') { bridge.setSecureContext(second); bridge.closeAllConnections(); }
  response.end(JSON.stringify(log));
  if (request.url === '/ende') setTimeout(() => process.exit(0), 100);
});
for (const server of [bridge, control]) server.on('error', (error) => { console.error(String(error)); process.exit(1); });
bridge.listen(443, '127.0.0.1', () => control.listen(9444, '127.0.0.1', () => console.log('bereit')));
// Nie länger leben als ein Wecktest
setTimeout(() => process.exit(0), 20 * 60_000).unref();
