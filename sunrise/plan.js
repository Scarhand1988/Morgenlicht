/* Entwurf und scharfgestellter Wecker sind getrennt. Nur bestätigte Daten übernehmen. */
(function (root) {
  const sceneTones = [10, 11, 12, 13, 14, 9, 15];
  const places = [0, 1, 2, 3, 4, 6];
  const wakeTone = 17;
  const dawnLead = 5 * 60_000;
  function staged(scene, settings) {
    return (scene === 0 || scene === 6) &&
      !settings.manual && !settings.shuffle && !settings.custom;
  }
  function dawnStart(start, end) {
    return Math.max(start, end - dawnLead);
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
      ...[10, 11, 12, 13, 14, 15].map((n) => 'sunrise/' + n + '.mp3'),
      null,
      'sunrise/17.mp3',
    ]);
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
      days,
      times,
      wake: data.times[0],
      lead: data.s.light ? data.s.duration : 0,
      sleep: 0,
    };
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
        : [[sceneTones[scene], 80]];
    const mix = raw
      .slice(0, 3)
      .filter(
        ([i, k]) => paths[i] && Number.isInteger(i) && k > 0 && s.volume > 0,
      );
    const total = Math.max(
      100,
      mix.reduce((sum, p) => sum + Number(p[1]), 0),
    );
    const tracks = mix.map(([i, k]) => [paths[i], k / total]);
    const backup = s.volume > 0 ? s.backup : 0;
    const separateWake = staged(scene, s) && tracks.length > 0;
    const ringTracks = separateWake ? [[paths[wakeTone], 1]] : tracks;
    return {
      scene,
      separateWake,
      ringTracks,
      dawnAsset: 'mix:' + JSON.stringify({ tracks, backup: separateWake ? 0 : backup }),
      tracks,
      mix,
      backup,
      asset: 'mix:' + JSON.stringify({ tracks: ringTracks, backup }),
    };
  }
  const api = { schedule, resolve, paths, sceneTones, places, wakeTone, staged, dawnStart };
  if (typeof module !== 'undefined') module.exports = api;
  else root.SunrisePlan = api;
})(globalThis);
