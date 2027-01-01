/* Lebendige Szenen: bewegt Wasser, Wolken, Laub und Tiere direkt im Foto und lässt die Sonne wirklich aufgehen.
   Rechnet auf dem Grafikchip (WebGL). Nur Bild: Wecker, Ton und Zeiten hängen nie davon ab. Geht etwas nicht
   oder läuft es zu langsam, liefert draw() null, und die Szene zeichnet wie bisher das stille Foto. */
(function (root) {
  /* Alle Maße in Bildpunkten des Fotos. */

  /* Zen-Garten. 7m.webp: Rot = freier Himmel, Grün = Laub im Wind, Blau = Wasser.
     7x.webp: Garten ohne Fische, darunter zwei gerade gelegte Koi mit ihrer Deckkraft. */
  const ZEN = `
    precision highp float;
    uniform sampler2D mask, extra;
    uniform float t, p;
    varying vec2 uv;
    const vec2 SIZE = vec2(941., 1672.);
    float hash(vec2 v) { v = fract(v * vec2(123.34, 456.21)); v += dot(v, v + 45.32); return fract(v.x * v.y); }
    float noise(vec2 v) {
      vec2 i = floor(v), f = clamp(v - i, 0., 1.); f = f * f * (3. - 2. * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
    }
    float fbm(vec2 v) { return .5 * noise(v) + .28 * noise(v * 2.1 + 7.) + .15 * noise(v * 4.3 + 3.) + .07 * noise(v * 8.9); }
    float box(vec2 q, vec4 b, float s) {
      vec2 a = smoothstep(b.xy - s, b.xy + s, q) * (1. - smoothstep(b.zw - s, b.zw + s, q)); return a.x * a.y;
    }
    // Koi: Haut aus dem Foto, gerade gelegt; der Körper biegt sich beim Schwimmen. Welt = Bild mit doppelter Höhe.
    vec2 trail(float a, float n) {
      float o = a + .35 * sin(a * .7 + n * 2.);
      if (n < .5) return vec2(730. + 100. * cos(o) + 14. * sin(o * 2.), 2404. + 74. * sin(o));
      if (n < 1.5) return vec2(762. - 74. * cos(o), 2578. + 74. * sin(o));
      return vec2(632. + 58. * cos(o + 2.4), 2562. - 88. * sin(o + 2.4));
    }
    vec4 koi(vec2 q, float n) {
      float a = t * (n < .5 ? .17 : n < 1.5 ? .20 : .185) + n * 2.1, e = .22;
      vec2 c = trail(a, n), before = trail(a - e, n), after = trail(a + e, n);
      vec2 way = after - before; float run = length(way); way /= run;
      vec2 v = vec2(q.x, q.y * 2.) - c;
      float size = mix(.72, 1.12, clamp((c.y * .5 - 1150.) / 170., 0., 1.)) * (n > 1.5 ? .86 : 1.);
      v /= size;
      if (dot(v, v) > 9500.) return vec4(0.);
      // along: 0 = Kopf, 1 = Schwanzende; across: quer zum Körper
      float s = dot(v, way), w = dot(v, vec2(-way.y, way.x)), len = n < .5 ? 149. : n < 1.5 ? 176. : 149.;
      vec2 turn = (after - 2. * c + before) / (run * run * .25);
      float bend = clamp(dot(turn, vec2(-way.y, way.x)) * size, -.0075, .0075);
      float along = .5 - s / len, tail = clamp(along, 0., 1.);
      w -= bend * s * s * .5 + (1.5 + 8.5 * tail * tail) * sin(tail * 6.2 - t * 4.2 + n * 2.);
      float across = w / 52. + .5;
      if (along < 0. || along > 1. || across < 0. || across > 1.) return vec4(0.);
      float slot = n > .5 && n < 1.5 ? 340. : 0.;
      vec2 at = vec2(10. + slot + along * 159., 1676.5 + across * 55.);
      return vec4(texture2D(extra, at / vec2(941., 1736.)).rgb, texture2D(extra, (at + vec2(170., 0.)) / vec2(941., 1736.)).g);
    }
    vec3 fishes(vec3 col, vec2 q, float pond) {
      if (pond < .02 || q.y < 1140. || q.x < 440.) return col;
      float glare = smoothstep(.34, .72, dot(col, vec3(.3, .59, .11)));   // unter Spiegelungen verschwinden sie halb
      for (int i = 0; i < 3; i++) {
        float shade = koi(q - vec2(7., 9.), float(i)).a;
        col *= 1. - .22 * shade * pond * (1. - glare);
      }
      for (int i = 0; i < 3; i++) {
        vec4 k = koi(q, float(i));
        col = mix(col, k.rgb * .92 + col * .16, k.a * pond * (.95 - .45 * glare));
      }
      float age = fract(t / 7.3);
      float fish = mod(floor(t / 7.3), 3.);
      float when = floor(t / 7.3) * 7.3;
      float angle = when * (fish < .5 ? .17 : fish < 1.5 ? .20 : .185) + fish * 2.1;
      vec2 origin = trail(angle, fish) * vec2(1., .5);
      float radius = length((q - origin) * vec2(1.,1.65));
      float ripple = abs(radius - age * 135.);
      col += vec3(.105,.14,.15) * pond * (1.-smoothstep(.5,3.,ripple))
             * smoothstep(0.,.09,age) * (1.-smoothstep(.35,.9,age));
      return col;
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
      vec3 col = fishes(texture2D(extra, at * vec2(1., 1672. / 1736.)).rgb, at * SIZE, pond);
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

  /* Tropenstrand. 1m.webp: oben Masken, darunter der Strand ohne Brecher und mit freiem Sand. */
  const STRAND = `
    precision highp float;
    uniform sampler2D photo, mask;
    uniform float t, p;
    varying vec2 uv;
    const vec2 SIZE = vec2(850., 1275.);
    const float HORIZON = 822.;
    float hash(vec2 v) { vec3 a = fract(v.xyx * .1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
    float noise(vec2 v) {
      vec2 i = floor(v), f = clamp(v - i, 0., 1.); f = f * f * (3. - 2. * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
    }
    vec2 turned(vec2 q) { q.x = q.x > 847. ? 1694. - q.x : max(q.x, 4. - q.x); return q; }   // Rand spiegeln
    vec3 shot(vec2 q) { q = turned(q); return texture2D(photo, clamp(q / SIZE, .001, .999)).rgb; }
    vec3 plate(vec2 q) { q = turned(q); return texture2D(mask, clamp(vec2(q.x, max(q.y, 783.)) / SIZE, .001, .999)).rgb; }
    vec2 cut(vec2 q) { return texture2D(mask, clamp(vec2(q.x, clamp(q.y - 780., 2., 492.)) / SIZE, .001, .999)).rg; }
    // Echter Schaum aus dem Foto, als Kachel gespiegelt
    vec3 froth(vec2 v) { v = abs(fract(v * .5) * 2. - 1.); return texture2D(photo, (vec2(610., 1108.) + v * vec2(210., 50.)) / SIZE).rgb; }
    float shore(float x) { x = clamp(x / 850., 0., 1.); return 1039.7 + x * (86.8 + x * (223.6 + x * (-168.1 + x * (48.8)))); }
    float crest(float x) { x = clamp(x / 850., 0., 1.); return 946.7 + x * (-77.9 + x * (133.5 + x * (149.6 + x * (-156.5)))); }
    // Meer ohne Brecher; ab der Schaumzone das Foto selbst
    vec3 sea(vec2 q) { float s = shore(q.x); return mix(plate(q), shot(q), smoothstep(s - 98., s - 82., q.y)); }
    // Eine Welle läuft auf, der Sog zieht sie langsamer zurück
    float swash(float v) { return smoothstep(0., .36, v) * (1. - smoothstep(.36, 1., v)); }
    void main() {
      vec2 q = uv * SIZE;
      if (q.y < HORIZON) { gl_FragColor = vec4(texture2D(photo, uv).rgb, 1.); return; }
      const float BEAT = 7.5;
      float deep = q.y - HORIZON, near = clamp(deep / 130., 0., 1.4), side = mix(.42, 1.15, q.x / 850.);
      float s = shore(q.x), c = crest(q.x), rise = smoothstep(.21, .61, p);

      // Wie weit das Wasser gerade auf dem Sand steht. Jede Welle kommt anders weit, in Zungen statt als Linie.
      float beat = t / BEAT + .18 - q.x * .00016, turn = floor(beat), v = fract(beat);
      float reach = (.62 + .55 * hash(vec2(turn, 3.))) * (.72 + .56 * noise(vec2(q.x * .0085 + turn * 7.3, turn)));
      float past = (.62 + .55 * hash(vec2(turn - 1., 3.))) * (.72 + .56 * noise(vec2(q.x * .0085 + (turn - 1.) * 7.3, turn - 1.)));
      float span = 62. * side;
      float run = -16. * side + span * reach * swash(v);

      // Flaches Wasser gleitet mit, zum offenen Meer hin immer weniger
      float slide = smoothstep(s - 165., s + 4., q.y - max(run, 0.) * .8);
      vec2 small = vec2(noise(q * vec2(.03, .07) + vec2(t * .5, -t * .7)), noise(q * vec2(.035, .08) + vec2(-t * .45, -t * .6) + 9.)) - .5;
      vec2 at = q - vec2(-run * .22, run) * slide + small * vec2(7., 3.5) * near;

      // Dünung: lange Wellen rollen perspektivisch heran, die Kräuselung zieht mit
      float line = 2.6 * noise(vec2(q.x * .0042, deep * .012 - t * .10)) + 1.1 * noise(vec2(q.x * .013 + 5., t * .13));
      float phase = 6.2832 * (290. / (deep + 14.) + t / BEAT * 1.5) + line * 2.;
      float open = smoothstep(12., 62., deep) * (.45 + .8 * noise(vec2(q.x * .006 + t * .05, deep * .02))) * (1. - smoothstep(c - 6., c + 55., q.y));
      float hill = sin(phase), face = cos(phase);
      at.y += open * 4.5 * near * hill;
      vec2 flow = vec2(-.22, 1.) * 30. * near * near * (1. - slide);
      float f1 = fract(t / 4.6), f2 = fract(t / 4.6 + .5);
      vec3 water = mix(sea(at - flow * (f1 - .5)), sea(at - flow * (f2 - .5) + vec2(37., 0.) * near * (1. - slide)), abs(2. * f1 - 1.));
      // Vorderseite zeigt ins klare Türkis, der Rücken spiegelt den Himmel
      water *= 1. + open * .20 * hill;
      water = mix(water, water * vec3(.62, 1.02, 1.04), open * .55 * smoothstep(.1, 1., face) * smoothstep(25., 100., deep));

      // Brecher: baut sich draußen auf, kippt, läuft als Schaum aus
      float churn = 0.;
      vec3 foam = vec3(0.);
      for (int i = 0; i < 2; i++) {
        float age = t / (2. * BEAT) + float(i) * .5 + .02, n = floor(age), u = fract(age);
        float way = (-74. + 150. * u * (.62 + .38 * u)) * mix(.6, 1.1, q.x / 850.);
        float tall = mix(.22, 1.12, smoothstep(.02, .60, u)) * (1. - .35 * smoothstep(.72, 1., u)) * mix(.85, 1.15, hash(vec2(n, 8.)));
        float along = 30. + 150. * hash(vec2(n, float(i) + 2.));
        float x = q.x - along + way * .3 + small.x * 6.;
        float y = q.y - crest(q.x) - way - 7. * (noise(vec2(q.x * .012 + n * 5., t * .25)) - .5);
        vec2 from = vec2(x, crest(x) + y / tall);
        float here = cut(from).g * smoothstep(0., .22, u) * (1. - smoothstep(.70, .90, u)) * step(y / tall, 60.) * step(-14., y / tall);
        vec3 wave = shot(from + small * 3.);
        water = mix(water, wave, clamp(here, 0., 1.));
        // Weißwasser: der Kamm bricht von einer Stelle aus zu beiden Seiten auf
        float tip = 640. - 260. * hash(vec2(n, 5.)), open2 = smoothstep(0., 90., (u - .40) * 1500. - abs(q.x - tip));
        float body = smoothstep(-5., 3., y) * (1. - smoothstep(6., mix(16., 44., smoothstep(.4, .8, u)), y));
        vec2 roll = vec2(x / 230. + n * .37, y / 62. - t * .16);
        vec3 lace = froth(roll + small * .10);
        float lump = dot(lace, vec3(.3, .59, .11));
        float bits = open2 * body * smoothstep(.40, .62, lump + .20 * (1. - y / 34.)) * (1. - smoothstep(.74, 1., u)) * smoothstep(120., 260., q.x);
        if (bits > churn) { churn = bits; foam = lace * 1.10 + vec3(.10, .07, .09); }
      }
      water = mix(water, foam, clamp(churn, 0., 1.) * .80);

      // Funkeln in der Bahn der Sonne
      float path = exp(-pow((q.x - 425. + small.x * 30.) / mix(20., 95., clamp(near, 0., 1.)), 2.));
      float glint = smoothstep(.46, .80, dot(water, vec3(.3, .59, .11)));
      float spark = smoothstep(.45, .80, noise(vec2(q.x * .09 + t * .7, deep * .30 - t * 2.1)));
      water += vec3(1., .74, .42) * path * glint * (.12 + .88 * spark) * rise * .50 * (1. - .6 * slide);

      // Sand: bis zur letzten Welle nass und spiegelnd, trocknet langsam ab
      vec3 sand = plate(q + vec2(0., 1.));
      float high = s - 16. * side + span * max(reach * smoothstep(0., .36, v), past * (1. - smoothstep(0., .9, v) * .55));
      float wet = 1. - smoothstep(high - 7., high + 3., q.y);
      sand = mix(sand, sand * vec3(.80, .80, .86) + vec3(.035, .020, .035), wet * .75);

      float cover = cut(at).r;
      // Beim Zurückziehen wird der Film dünn, der Sand scheint durch
      float back = smoothstep(.40, .80, v) * (1. - smoothstep(.84, 1., v)), lum = dot(water, vec3(.3, .59, .11));
      cover *= 1. - .55 * back * slide * (1. - smoothstep(.45, .75, lum)) * smoothstep(s - 70., s + 20., q.y);
      // Schmaler Schatten unter der Schaumkante
      float under = cut(at - vec2(0., 5.)).r * (1. - cover);
      vec3 o = mix(sand * (1. - .28 * under), water, cover);
      gl_FragColor = vec4(o, 1.);
    }`;

  /* Über den Wolken: langsamer Flug über das Wolkenmeer, ganz ohne Zusatzbild. */
  const WOLKEN = `
    precision highp float;
    uniform sampler2D photo;
    uniform float t, p;
    varying vec2 uv;
    const vec2 SIZE = vec2(850., 1275.);
    float hash(vec2 v) { vec3 a = fract(v.xyx * .1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
    float noise(vec2 v) {
      vec2 i = floor(v), f = clamp(v - i, 0., 1.); f = f * f * (3. - 2. * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
    }
    vec3 shot(vec2 q) {
      q.x = q.x < 2. ? 4. - q.x : q.x > 848. ? 1696. - q.x : q.x; q.y = q.y > 1273. ? 2546. - q.y : max(q.y, 741.);
      return texture2D(photo, q / SIZE).rgb;
    }
    void main() {
      vec2 q = uv * SIZE;
      float deep = q.y - 741.;
      if (deep < 0.) { gl_FragColor = vec4(texture2D(photo, uv).rgb, 1.); return; }
      // Flug über das Wolkenmeer: zum Betrachter hin schneller, dazu leichter Seitenwind
      float near = clamp(deep / 530., 0., 1.);
      vec2 flow = vec2((q.x - 425.) * .20 * near + 60. * near + 6. * smoothstep(0., .05, near), deep * .20);
      vec2 swell = vec2(noise(q * vec2(.006, .012) + vec2(t * .05, -t * .06)), noise(q * vec2(.007, .013) + vec2(-t * .05, -t * .07) + 9.)) - .5;
      q += swell * vec2(26., 20.) * near;
      float turn = t / 17. + .7 * noise(q * vec2(.004, .009));
      float a = fract(turn), b = fract(turn + .5);
      vec3 o = mix(shot(q - flow * (a - .5)), shot(q - flow * (b - .5)), abs(2. * a - 1.));
      // Sonnenlicht und Schatten wandern über die Kuppen
      float lit = noise(vec2(q.x * .005 - t * .06, deep * .010 - t * .05));
      o *= 1. + (lit - .5) * .34 * smoothstep(.03, .3, near);
      gl_FragColor = vec4(o, 1.);
    }`;

  /* Regen am Fenster. 6m.webp: Rot = Fensterglas, Grün = Flammen hinter dem Holzscheit, Blau = kleine Flamme davor. */
  const REGEN = `
    precision highp float;
    uniform sampler2D photo, mask;
    uniform float t, p;
    varying vec2 uv;
    const vec2 SIZE = vec2(941., 1672.);
    float hash(vec2 v) { vec3 a = fract(v.xyx * .1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
    float noise(vec2 v) {
      vec2 i = floor(v), f = clamp(v - i, 0., 1.); f = f * f * (3. - 2. * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
    }
    vec3 shot(vec2 q) { q.x = clamp(q.x, 56., 770.); q.y = clamp(q.y, 14. + max(0., q.x - 205.) * .216, 1296. - (q.x - 56.) * .09); return texture2D(photo, q / SIZE).rgb; }
    // Wölbung eines Tropfens: xy = Richtung vom Mittelpunkt, z = Deckung
    vec3 bead(vec2 v, float r) { v /= r; float l = length(v); return vec3(v * smoothstep(.0, 1., l), 1. - smoothstep(.82, 1.02, l)); }
    vec3 over(vec3 a, vec3 b) { return b.z > a.z ? b : a; }

    // Tropfen, die auf die Scheibe treffen, kurz stehen und verschwinden
    vec3 hits(vec2 q, float cell, float life, float seed) {
      vec2 id = floor(q / cell);
      float h = hash(id + seed), clock = t / (life * (.6 + .8 * h)) + h * 7., turn = floor(clock), age = fract(clock);
      vec2 r2 = vec2(hash(id + turn * 1.7 + seed + 3.), hash(id + turn * 2.3 + seed + 11.));
      float size = cell * mix(.10, .30, r2.x * r2.y + .15 * h);
      size *= smoothstep(0., .015, age) * (1. + .35 * exp(-age * 60.)) * (1. - smoothstep(.55, 1., age));
      vec2 c = (id + .32 + .36 * r2) * cell;
      if (size < .5 || hash(id + turn + seed + 5.) < .30) return vec3(0.);
      return bead((q - c) * vec2(1., .88), size);
    }

    // Laufende Tropfen: haften, rutschen weiter und ziehen eine klare Bahn. w = freigewischte Bahn
    vec4 runs(vec2 q, float wide, float seed) {
      float col = floor(q.x / wide), h = hash(vec2(col, seed));
      vec4 best = vec4(0.);
      for (int i = 0; i < 2; i++) {
        float s = hash(vec2(col + float(i) * 37., seed + 4.)), clock = t / mix(9., 19., s) + s * 9. + float(i) * .5;
        float turn = floor(clock), u = fract(clock), r1 = hash(vec2(col + turn * 3.1, seed + float(i)));
        float slip = u + .029 * sin(u * 25.13 + r1 * 6.) + .0035 * sin(u * 62.8 + r1 * 17.);
        float cy = -60. + 1480. * slip, size = wide * mix(.10, .17, r1);
        float mid = (col + .32 + .36 * r1) * wide;
        float bend = wide * .30 * (noise(vec2(q.y * .010 + r1 * 40., col)) - .5) + wide * .10 * (noise(vec2(q.y * .045, col + r1 * 9.)) - .5);
        float x = q.x - mid - bend, up = cy - q.y;
        // Tropfenkopf, oben schmaler
        vec2 v = vec2(x * (1. + .45 * smoothstep(0., size * 1.8, up)), (q.y - cy) * (up > 0. ? .55 : .95));
        vec3 head = bead(v, size);
        float tail = step(0., up) * (1. - smoothstep(120., 420., up));
        float lane = tail * (1. - smoothstep(size * .55, size * .85, abs(x)));
        // Perlen, die in der Bahn hängen bleiben
        float row = floor(q.y / 17.), r3 = hash(vec2(row, col + turn * 5. + seed));
        vec3 left = bead(vec2(x - (r3 - .5) * size * .5, q.y - (row + .5) * 17.), size * .46 * r3 * (1. - smoothstep(30., 380., up)) + .01) * step(size * 1.5, up) * step(.35, r3);
        best.xyz = over(best.xyz, over(head, left));
        best.w = max(best.w, lane);
      }
      return best;
    }

    // Regen draußen vor dem Fenster
    float fall(vec2 q, float wide, float speed, float seed) {
      q.x += q.y * .055;
      float col = floor(q.x / wide), h = hash(vec2(col, seed)), y = q.y / 420. - t * speed * (.85 + .3 * h) + h * 13.;
      float row = floor(y), k = hash(vec2(col, row + seed)), f = fract(y), x = fract(q.x / wide) - .2 - .6 * k;
      return step(.45, k) * smoothstep(.0, .22, f) * (1. - smoothstep(.22, .26, f)) * (1. - smoothstep(.02, .07, abs(x)));
    }

    // Flammen: Rauschen steigt auf und frisst die Zungen nach oben hin aus. foot = Boden, tall = Höhe
    float blaze(vec2 q, float foot, float tall, float seed) {
      float up = (foot - q.y) / tall, y = q.y + t * 82.;
      float x = q.x + (noise(vec2(y * .030, seed)) - .5) * 13. * clamp(up, 0., 1.2);
      float n = .58 * noise(vec2(x * .15 + seed, y * .042)) + .30 * noise(vec2(x * .31, y * .095 + seed)) + .12 * noise(vec2(x * .62 + seed, y * .21));
      float tongue = noise(vec2(x * .13 + seed, t * 1.7));
      return .92 + (n - .5) * 2.1 * (.30 + min(up, .85)) - up * (1.40 - .75 * tongue) - 1.6 * max(up - .85, 0.);
    }
    vec3 ember(float v) {
      vec3 c = mix(vec3(.72, .20, .02), vec3(1., .56, .10), smoothstep(.10, .42, v));
      c = mix(c, vec3(1., .85, .42), smoothstep(.36, .74, v));
      return mix(c, vec3(1., .97, .82), smoothstep(.70, 1.05, v));
    }

    // Kamin: m.g = hinter dem Scheit, m.b = kleine Flamme davor. Der Feuerschein flackert im Raum mit.
    vec3 hearth(vec2 q, vec3 room, vec3 m) {
      float flick = .6 * noise(vec2(t * 1.6, 3.)) + .4 * noise(vec2(t * 3.6, 9.)) - .5;
      float warm = clamp((room.r - room.b) * 2.2, 0., 1.) * exp(-length(q - vec2(925., 1075.)) / 210.);
      vec3 lit = room * (1. + .45 * flick * warm);
      if (m.g + m.b < .01) return lit;

      // Rückwand ohne die Flammen aus dem Foto, vom freien Rand links geholt
      float right = clamp((q.x - 891.) / 50., 0., 1.);
      vec3 back = vec3(0.);
      for (int i = 0; i < 5; i++) back += texture2D(photo, vec2(892.5 + 1.2 * float(i), q.y + 5. * (float(i) - 2.)) / SIZE).rgb * .2;
      back *= (1. + .30 * right) * (1. + .55 * flick);
      float foot = 1060. + 36. * pow(clamp((941. - q.x) / 41., 0., 1.), 1.5);
      float v = blaze(q, foot + 3., mix(20., 80., smoothstep(896., 946., q.x)), 5.) * smoothstep(895., 906., q.x);
      vec3 fire = mix(back, ember(v - .22 * clamp((foot - q.y) / 90., 0., 1.)), smoothstep(.02, .36, v));
      // Funken
      for (int i = 0; i < 3; i++) {
        float clock = t * .55 + float(i) * .37, turn = floor(clock), age = clock - turn, h = hash(vec2(turn, float(i) + 2.));
        vec2 at = vec2(908. + 30. * h + 5. * sin(age * 9. + h * 6.), 1062. - 82. * age);
        fire = mix(fire, vec3(1., .66, .30), (1. - smoothstep(.4, 1.5, length(q - at))) * (1. - age) * step(.4, h));
      }
      lit = mix(lit, fire, m.g);

      // Kleine Flamme vor dem Scheit: das Foto selbst züngelt
      vec2 lick = vec2((noise(vec2(q.y * .07 + t * 5.2, 21.)) - .5) * 7., (noise(vec2(q.x * .12, q.y * .06 + t * 4.4)) - .5) * 15.);
      vec3 low = texture2D(photo, (q + lick * m.b) / SIZE).rgb * (1. + .5 * flick);
      return mix(lit, low, m.b);
    }

    void main() {
      vec2 q = uv * SIZE;
      vec3 room = texture2D(photo, uv).rgb;
      vec3 m = texture2D(mask, uv).rgb;
      float glass = m.r;
      room = hearth(q, room, m);
      if (glass < .01) { gl_FragColor = vec4(room, 1.); return; }

      vec4 big = runs(q, 118., 1.), slim = runs(q + vec2(31., 0.), 67., 21.);
      float lane = max(big.w, slim.w);
      vec3 drop = over(hits(q, 46., 11., 2.), hits(q + 19., 27., 8., 40.));
      drop = over(drop, hits(q + 7., 14., 14., 80.) * vec3(1., 1., .9));
      drop.z *= 1. - lane;
      drop = over(drop, over(big.xyz, slim.xyz));

      // Wasserfilm: läuft in Schlieren herunter und verzerrt die Landschaft
      float f1 = noise(vec2(q.x * .035, q.y * .0065 - t * .22)), f2 = noise(vec2(q.x * .085 + 7., q.y * .013 - t * .38));
      vec2 film = vec2((f1 - .5) * 9. + (f2 - .5) * 5., (f2 - .5) * 7.) * (1. - .75 * lane);
      vec2 at = q + film;
      // Nasses Glas ist leicht trüb, in den Laufbahnen klar
      float soft = 3.6 * (1. - lane);
      vec3 view = .28 * shot(at) + .18 * (shot(at + vec2(soft, soft * .6)) + shot(at + vec2(-soft, soft)) + shot(at + vec2(soft * .5, -soft)) + shot(at - vec2(soft, soft * .4)));
      float rain = fall(q, 21., 2.3, 3.) * .55 + fall(q + 9., 12., 1.7, 9.) * .35;
      view += vec3(.62, .72, .84) * rain * (.15 + .055 * sin(t * .29) + .025 * sin(t * .71));
      view = mix(view, view * .93 + vec3(.052, .062, .074), 1. - lane);
      view += vec3(.05, .06, .07) * smoothstep(.62, .85, f1) * (1. - lane);
      view *= 1. + .10 * lane;

      // Im Tropfen steht die Landschaft auf dem Kopf: oben dunkel, unten heller Himmel
      vec2 n = drop.xy;
      vec2 to = q - vec2(n.x * 85., n.y * 210. + 40.);
      to.y = max(to.y, 62. + max(0., to.x - 205.) * .216);
      vec3 lens = shot(to);
      lens *= 1. + .50 * n.y;
      lens += vec3(.85, .92, 1.) * smoothstep(.30, .05, length(n - vec2(-.32, -.42))) * .50;
      lens += vec3(1., .55, .22) * smoothstep(.55, .95, n.x) * .16;                         // Kaminfeuer
      lens *= 1. - .38 * smoothstep(.62, 1., length(n)) * step(n.y, .35);
      view = mix(view, lens, drop.z);
      gl_FragColor = vec4(mix(room, view, glass), 1.);
    }`;

  /* Winterhütte. 8m.webp: Rot = Wolkenmeer. 8x.webp: Wolken ohne Geländer, Berg und Dampf davor. */
  const HUETTE = `
    precision highp float;
    uniform sampler2D photo, mask, extra;
    uniform float t, p;
    varying vec2 uv;
    const vec2 SIZE = vec2(941., 1672.);
    float hash(vec2 v) { vec3 a = fract(v.xyx * .1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
    float noise(vec2 v) {
      vec2 i = floor(v), f = clamp(v - i, 0., 1.); f = f * f * (3. - 2. * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
    }
    vec3 cloud(vec2 q) { q.x = q.x < 58. ? 116. - q.x : q.x > 938. ? 1876. - q.x : q.x; q.y = clamp(q.y, 803., 1336.); return texture2D(extra, q / SIZE).rgb; }
    void main() {
      vec2 q = uv * SIZE;
      vec3 o = texture2D(photo, uv).rgb;
      float m = texture2D(mask, uv).r;
      if (m > .01) {
        // Das Wolkenmeer zieht nach links, vorn schneller als am Horizont, und quillt langsam auf
        float near = clamp((q.y - 800.) / 200., 0., 1.);
        vec2 flow = vec2(-mix(10., 105., near), mix(1., 9., near));
        vec2 swell = vec2(noise(q * vec2(.009, .018) + vec2(t * .06, -t * .05)), noise(q * vec2(.010, .020) + vec2(t * .05, -t * .08) + 9.)) - .5;
        vec2 at = q + swell * vec2(26., 22.) * near;
        float turn = t / 16. + .7 * noise(q * vec2(.005, .012));
        float a = fract(turn), b = fract(turn + .5);
        vec3 c = mix(cloud(at - flow * (a - .5)), cloud(at - flow * (b - .5)), abs(2. * a - 1.));
        float lit = noise(vec2(q.x * .006 + t * .09, q.y * .014 - t * .04));
        c *= 1. + (lit - .5) * .34 * near;
        o = mix(o, c, m);
      }
      vec2 flakes = (q - vec2(12.*t + 8.*sin(t*.72), 49.*t)) / 65.;
      float seed = hash(floor(flakes));
      float flake = length(fract(flakes) - vec2(.15 + seed*.7,.15 + .7*fract(seed*29.)));
      o += vec3(.45) * (1.-smoothstep(.005,.033,flake)) * smoothstep(.47+.23*sin(t*.17),.95,seed);
      float light = p * p * (3. - 2. * p);
      gl_FragColor = vec4(mix(vec3(.028, .067, .145), o, .12 + .88 * light), 1.);
    }`;

  /* Savanne. 9m.webp: Rot = freier Himmel, Grün = Gras im Wind. 9x.webp: Foto ohne Sonne und ohne Giraffen. */
  const SAVANNE = `
    precision highp float;
    uniform sampler2D mask, extra;
    uniform float t, p;
    varying vec2 uv;
    const vec2 SIZE = vec2(941., 1672.);
    float hash(vec2 v) { vec3 a = fract(v.xyx * .1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
    float noise(vec2 v) {
      vec2 i = floor(v), f = clamp(v - i, 0., 1.); f = f * f * (3. - 2. * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
    }
    float fbm(vec2 v) { return .5 * noise(v) + .28 * noise(v * 2.1 + 7.) + .15 * noise(v * 4.3 + 3.) + .07 * noise(v * 8.9); }
    // Abstand zu einem Glied, das von Radius r nach s dünner wird
    float limb(vec2 v, vec2 a, vec2 b, float r, float s) { vec2 e = b - a; float h = clamp(dot(v - a, e) / dot(e, e), 0., 1.); return length(v - a - e * h) - mix(r, s, h); }
    float blend(float a, float b, float k) { float h = clamp(.5 + .5 * (b - a) / k, 0., 1.); return mix(b, a, h) - k * h * (1. - h); }
    // Ein Bein: 62 % der Zeit am Boden, dann schwingt es angehoben nach vorn
    float leg(vec2 v, vec2 hip, float gait, float hind) {
      float u = fract(gait), g = u / .62, f = clamp((u - .62) / .38, 0., 1.), k = f * f * (3. - 2. * f);
      float x = u < .62 ? mix(5.4, -5.4, g) : mix(-5.4, 5.4, k), lift = u < .62 ? 0. : 2.6 * sin(f * 3.1416);
      vec2 foot = vec2(hip.x + x, lift + .5), knee = mix(hip, foot, .52) + vec2(hind * (.5 + 1.6 * sin(f * 3.1416)), 0.);
      return min(limb(v, hip, knee, 1.75, .95), limb(v, knee, foot, .95, .62));
    }
    // Umriss nach den Giraffen im Foto, etwa 48 Einheiten hoch, Blick nach rechts
    float giraffe(vec2 v, float gait) {
      if (abs(v.x) > 28. || v.y < -2. || v.y > 54.) return 9.;
      float sway = sin(gait * 12.566), bob = .35 * sway;
      vec2 b = v - vec2(0., bob);
      float d = blend(length((b - vec2(-4.2, 17.6)) / vec2(1.05, 1.)) - 5., length(b - vec2(4.4, 19.2)) - 5.3, 5.);
      d = blend(d, length(b - vec2(2.2, 24.)) - 2.8, 4.);
      vec2 head = vec2(15.2 + .9 * sway, 42.4 + .3 * sway);
      d = blend(d, limb(b, vec2(4.8, 22.5), head, 3.7, 1.45), 2.5);
      d = blend(d, limb(b, head + vec2(.2, .2), head + vec2(4.9, -4.), 1.75, .95), .8);
      d = min(d, limb(b, head + vec2(-.4, 1.), head + vec2(-.5, 4.3), .5, .6));
      d = min(d, limb(b, head + vec2(-.8, .8), head + vec2(-3.1, 1.7), .75, .35));
      float wag = 1.3 * sin(gait * 6.283 + 1.);
      d = min(d, limb(b, vec2(-9., 19.), vec2(-10.4 + wag, 11.), .45, .4));
      d = min(d, limb(b, vec2(-10.4 + wag, 11.), vec2(-10.8 + wag, 8.4), .8, .8));
      d = min(d, min(leg(v, vec2(-6., 14.5), gait, 1.), leg(v, vec2(6.2, 15.5), gait + .82, -.4)));
      return min(d, min(leg(v, vec2(-5., 14.5), gait + .5, 1.), leg(v, vec2(5.4, 15.5), gait + .32, -.4)));
    }
    float herd(vec2 q) {
      if (q.y < 1118. || q.y > 1192.) return 0.;
      float best = 0.;
      for (int i = 0; i < 4; i++) {
        float n = float(i), size = i == 0 ? 1.18 : i == 1 ? 1.10 : i == 2 ? 1.16 : .78;
        // Schrittlänge und Tempo passen zusammen, damit kein Huf rutscht: 10.8 Einheiten je .62 Schritt
        float beat = i == 3 ? 1.75 : 2.05, walk = 12.4, x = mod(t * walk + (i == 0 ? 250. : i == 1 ? 196. : i == 2 ? 800. : 762.), 1100.) - 80.;
        beat = 10.8 / .62 * size / walk;
        vec2 v = vec2(q.x - x, 1187.5 + n * .4 - q.y) / size;
        float d = giraffe(v, t / beat + n * .37) * size;
        best = max(best, (1. - smoothstep(-.6, .7, d)) * smoothstep(-.5, 2.2, v.y));
      }
      return best;
    }
    void main() {
      vec2 q = uv * SIZE;
      vec3 m = texture2D(mask, uv).rgb;
      float dawn = smoothstep(.0, .42, p), day = smoothstep(.50, 1., p), climb = smoothstep(.16, 1., p);
      // Die Sonne kommt hinter der Bergkette hervor und steigt frei in den Himmel
      vec2 sun = vec2(307. + 95. * climb * climb, mix(1136., 610., climb));
      float far = length(q - sun), up = smoothstep(1130., 1065., sun.y);

      // Wind läuft in Wellen durch das hohe Gras
      float tall = clamp((q.y - 1205.) / 400., 0., 1.);
      float gust = .25 + .75 * smoothstep(.25, .8, noise(vec2(q.x * .0045 - t * .55, q.y * .006 + t * .10)));
      vec2 d = m.g * gust * vec2(mix(1.5, 10., tall) * sin(t * 1.3 + q.x * .012 + q.y * .015) + mix(.5, 3., tall) * sin(t * 3.1 + q.x * .05), mix(.3, 1.8, tall) * sin(t * 1.7 + q.x * .02));
      vec3 col = texture2D(extra, clamp((q + d) / SIZE, .001, .999)).rgb;
      col = mix(col, vec3(.215, .115, .105), herd(q) * .96);
      float lum = dot(col, vec3(.3, .59, .11));

      // Land: Nacht, Morgenrot (das Foto selbst), Tag
      vec3 ground = mix(mix(vec3(lum), col, .35) * vec3(.12, .15, .27), col, dawn);
      vec3 lit = pow(max(col, 0.), vec3(.80, .74, .70)) * vec3(1.10, 1.13, 1.08);
      lit = mix(vec3(dot(lit, vec3(.3, .59, .11))), lit, .84);
      float haze = smoothstep(1215., 1150., q.y) * smoothstep(1072., 1090., q.y) * smoothstep(.12, .34, lum);
      lit = mix(lit, vec3(.74, .77, .82), haze * .42);
      ground = mix(ground, lit, day);
      vec3 warm = mix(vec3(1., .46, .14), vec3(1., .88, .62), smoothstep(.05, .75, climb));
      ground += warm * lum * up * (.30 * exp(-abs(q.x - sun.x) / 260.) + .10) * gust * m.g * (1. - .4 * day);

      // Himmel
      float v = clamp(q.y / 1100., 0., 1.);
      vec3 dark = mix(vec3(.010, .018, .065), vec3(.085, .075, .16), v * v);
      vec2 cell = floor(q / 13.), star = fract(q / 13.) - .5; float s = hash(cell);
      dark += step(.965, s) * (1. - smoothstep(0., .16, length(star + .3 * (vec2(hash(cell + 3.), hash(cell + 9.)) - .5)))) * (.45 + .4 * sin(t * (.7 + s) + s * 90.)) * (1. - .7 * v);
      dark += vec3(.55, .20, .08) * exp(-length((q - vec2(307., 1110.)) * vec2(.55, 1.)) / 95.) * smoothstep(.02, .3, p);
      vec3 blue = mix(vec3(.24, .47, .78), vec3(.60, .77, .90), smoothstep(0., .72, v));
      blue = mix(blue, vec3(1., .86, .66), smoothstep(.62, 1., v));
      vec3 air = mix(mix(dark, col, dawn), blue, day);
      float veil = smoothstep(.50, .80, fbm(vec2(q.x * .0034 - t * .011, q.y * .012 + t * .002))) * smoothstep(.05, .35, v);
      air = mix(air, mix(vec3(1., .58, .40), vec3(1., .97, .92), day), veil * .42 * smoothstep(.2, .6, p));
      float shine = up * smoothstep(.12, .30, p);
      air = 1. - (1. - air) * (1. - clamp(warm * shine * (.62 * exp(-far / 70.) + mix(.34, .20, day) * exp(-far / 230.)), 0., 1.));
      vec3 disc = mix(vec3(1., .80, .36), vec3(1., .985, .92), smoothstep(.02, .42, climb));
      air += (vec3(1., .96, .82) - air) * .85 * exp(-max(far - 24., 0.) / 13.) * shine * smoothstep(.02, .3, climb);
      air = mix(air, disc, (1. - smoothstep(23., 28., far)) * smoothstep(.10, .2, p));
      vec3 o = mix(ground, air, m.r);
      o += warm * exp(-far / 190.) * .14 * shine * (1. - .5 * day) * (1. - m.r);
      o += (hash(q + fract(t)) - .5) / 255.;
      gl_FragColor = vec4(o, 1.);
    }`;

  const VERTEX = 'attribute vec2 a; varying vec2 uv; void main() { uv = vec2(a.x, 1. - a.y); gl_Position = vec4(a * 2. - 1., 0., 1.); }';
  /* Neben code steht je Zusatzbild sein Name im Grafikprogramm. */
  const SCENES = {
    1: { code: STRAND, mask: '1m.webp' },
    4: { code: WOLKEN },
    6: { code: REGEN, mask: '6m.webp' },
    7: { code: ZEN, mask: '7m.webp', extra: '7x.webp' },
    8: { code: HUETTE, mask: '8m.webp', extra: '8x.webp' },
    9: { code: SAVANNE, mask: '9m.webp', extra: '9x.webp' },
  };
  const SLOW_MS = 150, SLOW_FRAMES = 12;

  /** page.canvas(), page.image(url) und page.now() liefert die Seite, damit sich der Rückfall ohne Browser testen lässt. */
  function create(page) {
    let dead = false, last = 0, slow = 0, shown = null;
    // Die Bildgröße steht schon fest, bevor alles geladen ist. Ein halbes Bild käme schwarz auf den Grafikchip und bliebe so.
    const loaded = (image) => image.complete && image.naturalWidth > 0;
    const ready = {};
    /** Nur die gezeigte Szene belegt den Grafikchip; beim Wechsel gibt die alte ihren Speicher frei. */
    function release() {
      const gl = shown && shown.stage && shown.stage.gl;
      if (shown) shown.stage = null;
      shown = null;
      try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); }
      catch { /* Aufräumen darf das Beenden des Weckers nicht blockieren. */ }
    }
    function build(scene, photo) {
      const canvas = page.canvas();
      const scale = scene.reduced ? 0.65 : 1;
      canvas.width = Math.max(1,Math.round(photo.naturalWidth * scale));
      canvas.height = Math.max(1,Math.round(photo.naturalHeight * scale));
      const stage = { canvas };
      canvas.addEventListener('webglcontextlost', () => { if (scene.stage === stage) dead = true; });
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
      [['photo', photo], ...scene.images].forEach(([name, image], unit) => {
        const slot = gl.getUniformLocation(program, name);
        if (!slot) return;   // Szene braucht dieses Bild nicht
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
        for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.uniform1i(slot, unit);
      });
      gl.viewport(0, 0, canvas.width, canvas.height);
      return Object.assign(stage, { gl, t: gl.getUniformLocation(program, 't'), p: gl.getUniformLocation(program, 'p') });
    }
    /** Szene id zur Zeit t (Sekunden) und zum Fortschritt p (0 Nacht, 1 Tag); null = stilles Foto zeichnen */
    function draw(id, photo, t, p) {
      const scene = SCENES[id];
      if (dead || !scene || !loaded(photo)) return null;
      if (!ready[id]) {
        const { code, ...files } = scene;
        ready[id] = { code, images: Object.entries(files).map(([name, url]) => [name, page.image(url)]) };
        for (const [, image] of ready[id].images) image.onerror = () => { ready[id].broken = true; };
      }
      const live = ready[id];
      if (live.broken || !live.images.every(([, image]) => loaded(image))) return null;
      if (shown !== live) { release(); shown = live; slow = 0; }
      const now = page.now(), gap = now - last;
      last = now;
      // Lange Pausen (verdeckte Seite, sekündlicher Takt) sagen nichts über das Tempo.
      if (gap > SLOW_MS && gap < 900) slow++; else if (gap <= SLOW_MS) slow = 0;
      if (!live.reduced && slow >= SLOW_FRAMES/2) {
        release();
        shown = live;
        live.reduced = true;
      }
      if (slow >= SLOW_FRAMES) { live.broken = true; release(); return null; }
      try {
        live.stage = live.stage || build(live, photo);
        const { canvas, gl } = live.stage;
        gl.uniform1f(live.stage.t, t % 3600);
        gl.uniform1f(live.stage.p, p);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        return dead || gl.isContextLost() ? null : canvas;
      } catch (error) {
        // Nur diese Szene bleibt still, die anderen dürfen es weiter versuchen.
        live.broken = true;
        release();
        page.warn('Lebendige Szene aus: ' + error.message);
        return null;
      }
    }
    return { draw, release, get dead() { return dead; } };
  }
  const api = { create, SCENES, SLOW_MS, SLOW_FRAMES };
  if (typeof module === 'object') module.exports = api;
  else root.SunriseLife = api;
})(typeof self === 'object' ? self : this);
