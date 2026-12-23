/* Lebendige Szenen: bewegt Wasser, Laub und Himmel direkt im Foto und lässt die Sonne wirklich aufgehen.
   Rechnet auf dem Grafikchip (WebGL). Nur Bild: Wecker, Ton und Zeiten hängen nie davon ab. Geht etwas nicht
   oder läuft es zu langsam, liefert draw() null, und die Szene zeichnet wie bisher das stille Foto. */
(function (root) {
  /* Maske 7m.webp: Rot = freier Himmel, Grün = Laub im Wind, Blau = Wasser. Alle Maße in Bildpunkten des Fotos. */
  const ZEN = `
    precision highp float;
    uniform sampler2D photo, mask;
    uniform float t, p;
    varying vec2 uv;
    const vec2 SIZE = vec2(941., 1672.);
    float hash(vec2 v) { v = fract(v * vec2(123.34, 456.21)); v += dot(v, v + 45.32); return fract(v.x * v.y); }
    float noise(vec2 v) {
      vec2 i = floor(v), f = fract(v); f = f * f * (3. - 2. * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
    }
    float fbm(vec2 v) { return .5 * noise(v) + .28 * noise(v * 2.1 + 7.) + .15 * noise(v * 4.3 + 3.) + .07 * noise(v * 8.9); }
    float box(vec2 q, vec4 b, float s) {
      vec2 a = smoothstep(b.xy - s, b.xy + s, q) * (1. - smoothstep(b.zw - s, b.zw + s, q)); return a.x * a.y;
    }
    void main() {
      vec2 q = uv * SIZE;
      vec3 m = texture2D(mask, uv).rgb;
      float dawn = smoothstep(.0, .5, p), day = smoothstep(.48, 1., p), climb = smoothstep(.3, 1., p);
      vec2 sun = mix(vec2(474., 838.), vec2(545., 560.), climb);

      // Wind: langsame Böen, die durch das Bild ziehen, und feines Zittern der Blätter
      float gust = .35 + .65 * noise(vec2(q.x * .0022 - t * .22, t * .11));
      vec2 d = m.g * gust * vec2(
        7. * sin(t * .8 + q.y * .011 + q.x * .005) + 1.8 * sin(t * 2.4 + q.x * .055 + q.y * .03),
        2.6 * sin(t * .95 + q.x * .013) + 1.3 * sin(t * 2.9 + q.y * .06));

      // Teich: Wellen werden nach vorn größer. Becken: Ringe laufen vom Wasserstrahl nach außen.
      float bowl = 1. - smoothstep(.96, 1.03, length((q - vec2(229., 1341.)) / vec2(136., 45.)));
      float pond = m.b * (1. - bowl), near = clamp((q.y - 1045.) / 340., 0., 1.);
      vec2 w = vec2(q.x * mix(.030, .012, near), q.y * mix(.16, .055, near));
      float swell = noise(w + vec2(t * .35, -t * .55)) + noise(w * 1.9 + vec2(-t * .5, -t * .8)) - 1.;
      d += pond * vec2(mix(3., 11., near) * swell, mix(1., 3.5, near) * swell);
      vec2 e = (q - vec2(218., 1346.)) / vec2(136., 45.);
      float r = length(e), ring = sin(r * 24. - t * 5.5) * exp(-r * 1.3);
      d += bowl * ring * (e / max(r, .05)) * vec2(5., 2.4);

      vec2 at = clamp((q + d) / SIZE, .001, .999);
      vec3 col = texture2D(photo, at).rgb;
      float sky = texture2D(mask, at).r;
      float lum = dot(col, vec3(.3, .59, .11));

      // Garten: Nacht, Dämmerung (das Foto selbst), Tag
      vec3 ground = mix(mix(vec3(lum), col, .4) * vec3(.13, .17, .30), col, dawn);
      float ember = exp(-length((q - vec2(462., 815.)) * vec2(1., 1.25)) / 85.);
      vec3 lit = pow(max(col, 0.), vec3(.74, .72, .70)) * vec3(1.20, 1.16, 1.06);
      lit = mix(lit, vec3(dot(lit, vec3(.3, .59, .11))) * vec3(.74, .65, .50), min(1., 1.35 * ember));
      // Die Sonne im Foto verlischt, sobald die eigene aufsteigt; sonst stünden zwei am Himmel.
      float old = dot(ground, vec3(.3, .59, .11));
      ground = mix(ground, old * (1. - .4 * old) * vec3(1.02, .80, .55), min(1., 1.35 * ember) * smoothstep(.36, .58, p));
      ground = mix(ground, lit, day);

      // Laterne und Papierfenster brennen nachts und verblassen bei Tag
      float lamp = max(box(q, vec4(786., 908., 858., 944.), 7.), box(q, vec4(26., 868., 134., 972.), 8.));
      float flame = .9 + .1 * noise(vec2(t * 2.2, 3.)) + .05 * noise(vec2(t * 7., 9.));
      ground = mix(ground, col * 1.12 * flame, lamp * (1. - dawn) * smoothstep(.12, .4, lum));
      float halo = exp(-length(q - vec2(822., 926.)) / 95.) + .6 * exp(-length(q - vec2(80., 920.)) / 110.);
      ground += vec3(1., .55, .2) * halo * .20 * flame * (1. - .85 * dawn);

      // Himmel
      float v = clamp(q.y / 820., 0., 1.);
      vec3 dark = mix(vec3(.012, .022, .07), vec3(.07, .08, .17), v * v);
      vec2 cell = floor(q / 13.), star = fract(q / 13.) - .5;
      float s = hash(cell);
      dark += step(.965, s) * (1. - smoothstep(0., .16, length(star + .3 * (vec2(hash(cell + 3.), hash(cell + 9.)) - .5))))
        * (.45 + .4 * sin(t * (.7 + s) + s * 90.)) * (1. - .7 * v);
      vec3 blue = mix(vec3(.27, .52, .82), vec3(.62, .80, .92), smoothstep(0., .62, v));
      blue = mix(blue, vec3(1., .88, .70), smoothstep(.5, 1., v));
      vec3 air = mix(mix(dark, col, dawn), blue, day);
      float veil = smoothstep(.47, .78, fbm(vec2(q.x * .0042 - t * .012, q.y * .0135 + t * .002))) * smoothstep(.06, .4, v);
      air = mix(air, mix(vec3(.98, .60, .46), vec3(1., .97, .92), day), veil * .5 * smoothstep(.25, .7, p));
      float far = length(q - sun);
      vec3 warm = mix(vec3(1., .55, .22), vec3(1., .90, .68), day);
      float shine = smoothstep(.22, .55, p);
      air = 1. - (1. - air) * (1. - warm * shine * (mix(.75, .62, day) * exp(-far / 62.) + mix(.36, .20, day) * exp(-far / 210.)));
      air = mix(air, vec3(1., .97, .86), shine * (1. - smoothstep(24., 31., far)));
      vec3 o = mix(ground, air, sky);

      // Lichtstrahlen fächern vom Sonnenrand auf und wandern langsam
      vec2 way = (q - sun) / max(far, 1.);
      float ray = smoothstep(.42, .85, noise(way * 7. + t * .05) * .65 + noise(way * 17. - t * .07) * .35);
      o += warm * ray * exp(-far / 330.) * .34 * shine * (1. - .55 * day) * (1. - sky * .6);
      o += warm * exp(-far / 210.) * mix(.16, .07, day) * shine;

      // Wasser: spiegelt den heller werdenden Himmel, darauf die glitzernde Bahn der Sonne
      o = mix(o, mix(vec3(.98, .84, .66), vec3(.56, .74, .84), near), pond * day * .30 * (1. - .5 * near));
      float path = exp(-pow((q.x + d.x * 2.5 - sun.x + 20. * climb) / mix(24., 92., near), 2.));
      float spark = smoothstep(.60, .86, noise(vec2(q.x * mix(.07, .03, near) + t * .4, q.y * mix(.42, .15, near) - t * 1.5)));
      o += warm * pond * path * shine * (.10 + .95 * spark);
      o += vec3(.9, .95, 1.) * bowl * max(ring, 0.) * .20 * (.15 + .85 * dawn);

      // Wasserstrahl aus dem Bambusrohr
      float fall = clamp((q.y - 1224.) / 120., 0., 1.);
      float jet = (1. - smoothstep(4., 10., abs(q.x - mix(203., 220., sqrt(fall))))) * step(1224., q.y) * (1. - smoothstep(1330., 1350., q.y));
      o += vec3(.95, .97, 1.) * jet * (noise(vec2(q.x * .35, q.y * .055 - t * 9.)) - .35) * .55 * (.12 + .88 * dawn);

      // Morgennebel zieht über den Teich und löst sich auf
      vec2 b = (q - vec2(470., 1020.)) / vec2(430., 105.);
      float fog = exp(-dot(b, b)) * smoothstep(.30, .75, fbm(vec2(q.x * .0052 + t * .045, q.y * .012 - t * .02)));
      vec3 mist = mix(vec3(.12, .15, .24), mix(vec3(1., .74, .52), vec3(1., .97, .90), day), dawn);
      o = mix(o, mist, fog * .52 * (1. - .45 * day));

      o += (hash(q + fract(t)) - .5) / 255.;   // verhindert Streifen in dunklen Verläufen
      gl_FragColor = vec4(o, 1.);
    }`;
  const VERTEX = 'attribute vec2 a; varying vec2 uv; void main() { uv = vec2(a.x, 1. - a.y); gl_Position = vec4(a * 2. - 1., 0., 1.); }';
  const SCENES = { 7: { code: ZEN, mask: '7m.webp' } };
  const SLOW_MS = 150, SLOW_FRAMES = 12;

  /** page.canvas(), page.image(url) und page.now() liefert die Seite, damit sich der Rückfall ohne Browser testen lässt. */
  function create(page) {
    let dead = false, last = 0, slow = 0;
    const ready = {};
    function build(scene, photo) {
      const canvas = page.canvas();
      canvas.width = photo.naturalWidth;
      canvas.height = photo.naturalHeight;
      canvas.addEventListener('webglcontextlost', () => { dead = true; });
      const gl = canvas.getContext('webgl', {
        alpha: false, antialias: false, depth: false, stencil: false,
        powerPreference: 'low-power', failIfMajorPerformanceCaveat: true,
      });
      if (!gl) throw new Error('WebGL fehlt');
      const program = gl.createProgram();
      for (const [type, code] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, scene.code]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, code);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
      const a = gl.getAttribLocation(program, 'a');
      gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
      [['photo', photo], ['mask', scene.image]].forEach(([name, image], unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
        for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.uniform1i(gl.getUniformLocation(program, name), unit);
      });
      gl.viewport(0, 0, canvas.width, canvas.height);
      return { canvas, gl, t: gl.getUniformLocation(program, 't'), p: gl.getUniformLocation(program, 'p') };
    }
    /** Szene id zur Zeit t (Sekunden) und zum Fortschritt p (0 Nacht, 1 Tag); null = stilles Foto zeichnen */
    function draw(id, photo, t, p) {
      const scene = SCENES[id];
      if (dead || !scene || !photo.naturalWidth) return null;
      if (!ready[id]) {
        ready[id] = { ...scene, image: page.image(scene.mask) };
        ready[id].image.onerror = () => { ready[id].broken = true; };
      }
      const live = ready[id];
      if (live.broken || !live.image.naturalWidth) return null;
      const now = page.now(), gap = now - last;
      last = now;
      // Lange Pausen (verdeckte Seite, sekündlicher Takt) sagen nichts über das Tempo.
      if (gap > SLOW_MS && gap < 900) slow++; else if (gap <= SLOW_MS) slow = 0;
      if (slow >= SLOW_FRAMES) { dead = true; return null; }
      try {
        live.stage = live.stage || build(live, photo);
        const { canvas, gl } = live.stage;
        gl.uniform1f(live.stage.t, t % 3600);
        gl.uniform1f(live.stage.p, p);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        return dead || gl.isContextLost() ? null : canvas;
      } catch (error) {
        dead = true;
        page.warn('Lebendige Szene aus: ' + error.message);
        return null;
      }
    }
    return { draw, get dead() { return dead; } };
  }
  const api = { create, SCENES, SLOW_MS, SLOW_FRAMES };
  if (typeof module === 'object') module.exports = api;
  else root.SunriseLife = api;
})(typeof self === 'object' ? self : this);
