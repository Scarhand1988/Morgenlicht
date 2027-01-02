/* Entwurf und scharfgestellter Wecker sind getrennt. Nur bestätigte Daten übernehmen. */
(function (root) {
  const sceneTones = [10, 11, 12, 13, 14, 9, 15, 16, 17, 18];
  const places = [0, 1, 2, 3, 4, 6, 7, 8, 9];
  const dawnLead = 5 * 60_000;
  function staged(scene, settings) {
    return (scene === 0 || [6, 7, 8, 9].includes(scene)) &&
      !settings.manual && !settings.shuffle && !settings.custom;
  }
  function dawnStart(start, end) {
    return Math.max(start, end - dawnLead);
  }
  /** Lage des Alpenfotos (2:3, Horizont bei 1180 von 1536) im Vollbild: deckt die ganze Fläche ab. */
  function alpineFrame(w, h) {
    const W = Math.max(w, h / 1.5),
      L = (h * 1180) / 1536;
    return { W, L, top: L - (W * 1180) / 1024, left: (w - W) / 2 };
  }
  const paths = [
    'meer',
    'regen',
    'wald',
    'bach',
    'fluss',
    'nachtigall',
    'froesche',
    'gewitter',
  ]
    .map((n) => 'sounds/' + n + '.wav')
    .concat([
      'sunrise/8.mp3',
      null,
      ...[10, 11, 12, 13, 14, 15, 18, 19, 20].map((n) => 'sunrise/' + n + '.mp3'),
    ]);
  function localDate(d) {
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  }
  /**
   * Gültige Anpassung der Automatik ({date,time,base,calendar}) oder null. Eigene Ausnahmen für denselben Tag haben
   * immer Vorrang. `reverted`: Datum, das Android nachts auf die alte Zeit zurückgestellt hat.
   */
  function autoRule({s, days, times}, reverted = '', now = new Date()) {
    const a = s.auto, clock = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!a || !/^\d{4}-\d{2}-\d{2}$/.test(a.date) || !clock.test(a.time) || !clock.test(a.base) || a.date === reverted) return null;
    if (s.skip === a.date || s.pause >= a.date || (s.holidays || []).includes(a.date) || s.onceDate === a.date) return null;
    const i = (new Date(a.date + 'T12:00:00').getDay() + 6) % 7;
    if (!days[i]) return null;
    if (times[i] === a.base) return a;
    // Wochenplan geändert: Die neue Zeit gilt. Ist sie heute schon vorbei, darf der verschobene Wecker nicht ausfallen.
    const today = localDate(now), clockNow = now.toTimeString().slice(0, 5);
    return a.date === today && times[i] <= clockNow && a.time > clockNow ? a : null;
  }
  /** Ausnahmen für die Zeitrechnung. `auto` steht getrennt von „nur an diesem Tag um …“, damit beides zugleich gelten kann. */
  function rules(data, reverted, now) {
    const s = data.s, a = autoRule(data, reverted, now);
    return {skip:s.skip, pause:s.pause, onceDate:s.onceDate, onceTime:s.onceTime, holidays:s.holidays || [],
      ...(a ? {auto:{date:a.date, time:a.time, base:a.base, calendar:!!a.calendar}} : {})};
  }
  /** Name der eigenen Tondatei für die Anzeige: ohne Endung, gekürzt und als reiner Text, weil er in HTML eingesetzt wird. */
  function toneName(file) {
    const name = [...String(file || '').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/\s+/g, ' ').trim()];
    return (name.length > 40 ? name.slice(0, 39).join('').trim() + '…' : name.join(''))
      .replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
  }
  function volumeAt(s,end) {
    const weekend = [0,6].includes(new Date(end).getDay());
    return (weekend && s.splitVolume ? s.weekendVolume : s.volume) / 100;
  }
  function schedule(data) {
    const days = [],
      times = {};
    for (let j = 0; j < 7; j++) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(data.times[j]))
        throw new Error('Zeit');
      if (data.days[j]) {
        const day = (j + 1) % 7;
        days.push(day);
        times[day] = data.times[j];
      }
    }
    return {
      rules:rules(data), days,
      times,
      wake: data.times[0],
      lead: data.s.light ? data.s.duration : 0,
      sleep: 0,
    };
  }
  // Warmes Streulicht setzt je nach Landschaft früher oder später ein.
  function morningVariation(end, enabled) {
    if (!enabled) return {wind:1, warmth:0, curve:0, cloud:1};
    const d = new Date(end), day = Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())/86400000);
    const n = ((day % 7)+7)%7;
    return {wind:0.87+((n*3)%7)*0.043, warmth:((n*5)%7-3)*0.025, curve:((n*2)%7-3)*0.018, cloud:0.82+((n*4)%7)*0.06};
  }
  function dawnProgress(scene, value, variation = 0) {
    const p = Math.min(1, Math.max(0, value));
    const bias = [0.09,-0.05,0.12,-0.02,0.05,0,0.16,0.07,0.14,-0.08][scene] || 0;
    return p - (bias + variation) * 4 * p * (1 - p);
  }
  function inWindow(hour, from, to) {
    return from < to ? hour >= from && hour < to : from !== to && (hour >= from || hour < to);
  }
  function sceneMix(scene, s, end) {
    // Zen-Garten und Savanne bekommen Bach und Wind: Die Vogelspuren sind europäische Arten
    let accent = [5,8,3,5,8,9,8,3,8,8][scene];
    const varied = s.naturalMorning && Number.isFinite(end) && [0,2,3,7,9].includes(scene);
    if (varied && scene < 7) {
      const d=new Date(end), day=Math.floor(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/86400000);
      accent=[2,5,2,5,5,2,5][((day%7)+7)%7];
    }
    const layers=s.layers || varied;
    return [[sceneTones[scene],80],[layers ? accent : 9,layers && accent !== 9 ? 18 : 0],[9,0]];
  }
  function resolve(data, end) {
    const d = new Date(end),
      n =
        Math.floor(
          Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000,
        ) + data.active;
    const pick = (list, offset = 0) => list[(n + offset) % list.length];
    const scene = data.randomDay
      ? pick(data.fav.length ? data.fav : places)
      : data.selected;
    const s = data.s;
    const raw = s.shuffle
      ? [[pick(s.pool, 2), 85]]
      : s.manual
        ? s.mix
        : sceneMix(scene,s,end);
    const mix = raw
      .slice(0, 3)
      .filter(
        ([i, k]) => paths[i] && Number.isInteger(i) && k > 0 && (s.volume > 0 || (s.splitVolume && s.weekendVolume > 0)),
      );
    const total = Math.max(
      100,
      mix.reduce((sum, p) => sum + Number(p[1]), 0),
    );
    const tracks = mix.map(([i, k]) => [paths[i], k / total]);
    const backup = tracks.length ? s.backup : 0;
    const stagedNature = staged(scene, s) && tracks.length > 0;
    const layers = (s.layers || s.naturalMorning) && !s.manual && !s.shuffle && !s.custom && tracks.length===2 ? true : undefined;
    const ringTracks = stagedNature && !layers ? [[tracks[0][0], 1]] : tracks;
    return {
      scene,
      stagedNature,
      ringTracks,
      dawnAsset: 'mix:' + JSON.stringify({ tracks, layers, backup: stagedNature ? 0 : backup }),
      tracks,
      mix,
      backup,
      asset: 'mix:' + JSON.stringify({ tracks: ringTracks, backup, stagedNature, layers }),
    };
  }
  // Index 0 entspricht einem lokalen Kalendertag mit Tagesnummer 0.
  // Android kann damit auch nach einem Neustart ohne WebView den passenden Ton wählen.
  function soundCycle(data) {
    let size = data.s.shuffle ? data.s.pool.length :
      data.randomDay && !data.s.manual ? (data.fav.length || places.length) : 0;
    // Der Android-Wochenplan braucht denselben 7-Tage-Klangzyklus wie die Seite.
    if (data.s.naturalMorning && !data.s.manual && !data.s.shuffle && !data.s.custom) size = (size || 1) * 7;
    return Array.from({length: size}, (_, i) =>
      resolve(data, new Date(1970, 0, 1 + i, 12).getTime()).asset);
  }
  const api = { morningVariation, rules, autoRule, localDate, toneName, volumeAt, dawnProgress, inWindow, sceneMix, soundCycle, schedule, resolve, paths, sceneTones, places, staged, dawnStart, alpineFrame };
  if (typeof module !== 'undefined') module.exports = api;
  else root.SunrisePlan = api;
})(globalThis);
