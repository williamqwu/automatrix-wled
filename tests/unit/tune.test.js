// @load 00-util.js 35-power.js 42-tune.js
// Stage 2 on synthetic 16x16 pictures. Also writes tests/out/tune_sheet.png to look at.
const W = 16, CTX = { W, H: W, n: 256, panel: 'grid', power: 'usbc', limit: 850, ledma: 55, gamma: 2.2, base: 376, budget: 474 };
const withLimit = (limit, more) => ({ ...CTX, limit, budget: limit ? limit - CTX.base : Infinity, ...more });
const LIMITS = [850, 1700, 2500, 0];
const IDS = ['std', 'hi', 'eco'];

// ---- synthetic inputs ----
function rng(seed) {
  return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function px(fn) {
  const d = new Uint8ClampedArray(W * W * 4);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const c = fn(x, y); d.set([c[0], c[1], c[2], 255], (y * W + x) * 4); }
  return d;
}
const HEART = ['................', '................', '...XXX....XXX...', '..XXXXX..XXXXX..', '.XXXXXXXXXXXXXX.', '.XXXXXXXXXXXXXX.', '.XXXXXXXXXXXXXX.',
  '.XXXXXXXXXXXXXX.', '..XXXXXXXXXXXX..', '...XXXXXXXXXX...', '....XXXXXXXX....', '.....XXXXXX.....', '......XXXX......', '.......XX.......', '................', '................'];
const inHeart = (x, y) => HEART[y][x] === 'X';
const heartCol = (x, y) => (y === 4 && (x === 3 || x === 4)) || (y === 5 && x === 3) ? [250, 170, 180] : [215 - y * 3, 28, 48];
const heartMask = Uint8Array.from({ length: 256 }, (_, i) => inHeart(i % W, i / W | 0) ? 1 : 0);
const heart = px((x, y) => inHeart(x, y) ? heartCol(x, y) : [0, 0, 0]);
const noisy = (() => { const r = rng(7); return px((x, y) => { const g = 20 + r() * 26; return inHeart(x, y) ? heartCol(x, y) : [g + r() * 6, g + r() * 6, g + r() * 8]; }); })();
const pastel = (() => {
  const r = rng(3), cols = [[236, 200, 212], [200, 232, 214], [204, 214, 240], [240, 232, 200]];
  return px((x, y) => { const c = cols[(x >> 3) + 2 * (y >> 3)], k = 0.9 + 0.1 * Math.sin(x * 0.9 + y * 0.6) + r() * 0.02; return c.map(v => v * k); });
})();
const white = (() => {
  const r = rng(5);
  return px((x, y) => { const q = Math.hypot(x - 7.5, y - 8) < 4.5, n = r() * 6; return q ? [250 - n, 226 - n, 196 - n] : [252 - n, 249 - n, 240 - n]; });
})();
const night = (() => {
  const r = rng(11), stars = new Set([19, 40, 61, 75, 98, 132]);
  return px((x, y) => {
    if (Math.hypot(x - 11.5, y - 3.5) < 1.9) return [250, 240, 200];
    if (stars.has(y * W + x)) return [220, 220, 255];
    if (y > 12 - (x % 5 === 2 ? 2 : 0) - (x > 9 ? 1 : 0)) return [10 + r() * 8, 22 + r() * 10, 12 + r() * 8];
    return [8 + y * 2.2 + r() * 4, 12 + y * 2.5 + r() * 4, 44 + y * 3 + r() * 6];
  });
})();
const photo = (() => {
  const r = rng(13);
  return px((x, y) => {
    const u = x / 15, v = y / 15, b = Math.exp(-((x - 8) ** 2 + (y - 7) ** 2) / 14), n = r() * 10;
    return [40 + 150 * u + 70 * b + n, 60 + 110 * (1 - v) + 90 * b + n, 150 * v * (1 - u) + 40 + 60 * b + n];
  });
})();
const photoMask = Uint8Array.from({ length: 256 }, (_, i) => Math.hypot(i % W - 8, (i / W | 0) - 7) < 4.2 ? 1 : 0);
// A pulsing heart that moves one pixel, on a faint noise floor: six frames.
const anim = (() => {
  const r = rng(17);
  return [0, 1, 2, 3, 4, 5].map(f => px((x, y) => {
    const k = 0.45 + 0.11 * f, xx = x - (f > 2 ? 1 : 0), g = 6 + r() * 14;
    return xx >= 0 && inHeart(xx, y) ? heartCol(xx, y).map(v => v * k) : [g, g, g + r() * 4];
  }));
})();
const INPUTS = [
  ['heart', [heart], null], ['heart+mask', [heart], heartMask], ['noisy', [noisy], null], ['noisy+mask', [noisy], heartMask],
  ['pastel', [pastel], null], ['white', [white], null], ['night', [night], null], ['photo', [photo], null], ['photo+mask', [photo], photoMask], ['anim', anim, null],
];

// ---- helpers ----
const level = (d, i) => Math.max(d[i], d[i + 1], d[i + 2]);
const blacks = d => { let k = 0; for (let i = 0; i < d.length; i += 4) if (!level(d, i)) k++; return k; };
const same = (a, b) => a.length === b.length && a.every((d, f) => d.length === b[f].length && d.every((v, i) => v === b[f][i]));
const satOf = list => { let a = 0, b = 0; for (const d of list) for (let i = 0; i < d.length; i += 4) { const x = level(d, i); a += x - Math.min(d[i], d[i + 1], d[i + 2]); b += x; } return a / b; };
const sumOf = list => { let s = 0; for (const d of list) for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s; };
const pstr = p => `b${p.bri} c${p.con} s${p.sat} k${p.cut}`;
const ZERO = { bri: 0, con: 0, sat: 0, cut: 0 };
const by = (list, m, ctx) => Object.fromEntries(Tune.run(list, ctx || CTX, m).map(c => [c.id, c]));

// ---- the transform ----
test('apply at 0/0/0/0 is the identity', () => {
  for (const [name, list, m] of INPUTS) ok(same(Tune.apply(list, ZERO, m), list), name);
  ok(Tune.apply([heart], ZERO, null)[0] !== heart, 'returns new arrays');
});
test('black stays black for every slider position', () => {
  const r = rng(23), blk = [];
  for (let i = 0; i < 256; i++) if (!level(noisy, i * 4) || !level(heart, i * 4)) blk.push(i);
  for (let k = 0; k < 300; k++) {
    const p = { bri: Math.round(r() * 200 - 100), con: Math.round(r() * 200 - 100), sat: Math.round(r() * 200 - 100), cut: Math.round(r() * 120) };
    const o = Tune.apply([heart], p, k & 1 ? heartMask : null)[0];
    for (let i = 0; i < 256; i++) {
      if (!level(heart, i * 4)) ok(!level(o, i * 4), 'black pixel lit by ' + pstr(p));
      eq(o[i * 4 + 3], 255, 'alpha');
    }
  }
  ok(blk.length > 100);
});
test('sliders are monotonic', () => {
  const src = [photo, noisy, pastel];
  let prev;
  for (let b = -100; b <= 100; b += 10) { const s = sumOf(Tune.apply(src, { ...ZERO, bri: b }, null)); ok(prev == null || s >= prev, 'brightness ' + b); prev = s; }
  ok(prev > sumOf(src), 'brightness up is brighter');
  prev = null;
  for (let k = 0; k <= 120; k += 8) { const n = Tune.apply(src, { ...ZERO, cut: k }, null).reduce((a, d) => a + blacks(d), 0); ok(prev == null || n >= prev, 'cut ' + k); prev = n; }
  ok(prev > 0, 'cut removes pixels');
  prev = null;
  for (let s = -100; s <= 100; s += 10) { const v = satOf(Tune.apply(src, { ...ZERO, sat: s }, null)); ok(prev == null || v >= prev - 1e-9, 'saturation ' + s); prev = v; }
  near(satOf(Tune.apply(src, { ...ZERO, sat: -100 }, null)), 0, 1e-9, 'saturation -100 is grey');
  // Contrast: pixels above the pivot never get darker, pixels below never get brighter.
  let last = Tune.apply([photo], { ...ZERO, con: -100 }, null)[0];
  for (let c = -90; c <= 100; c += 10) {
    const o = Tune.apply([photo], { ...ZERO, con: c }, null)[0];
    for (let i = 0; i < 1024; i += 4) { const x = level(photo, i); ok(x >= 128 ? level(o, i) >= level(last, i) : level(o, i) <= level(last, i), 'contrast ' + c); }
    last = o;
  }
});
test('saturation keeps the strongest channel and the hue order', () => {
  const o = Tune.apply([pastel], { ...ZERO, sat: 60 }, null)[0];
  for (let i = 0; i < 1024; i += 4) {
    eq(level(o, i), level(pastel, i));
    for (let j = 0; j < 3; j++) ok(o[i + j] <= pastel[i + j]);
  }
  ok(Power.led(o, CTX) < Power.led(pastel, CTX) * 0.8, 'more saturation is cheaper');
});
test('the cut-off takes the background before the subject', () => {
  const o = Tune.apply([photo], { ...ZERO, cut: 64 }, photoMask)[0], o2 = Tune.apply([photo], { ...ZERO, cut: 64 }, null)[0];
  let nb = 0;
  for (let i = 0; i < 256; i++) {
    const x = level(photo, i * 4);
    eq(!level(o, i * 4), photoMask[i] ? x < 64 : x < 192, 'pixel ' + i);
    eq(!level(o2, i * 4), x < 64);
    if (!photoMask[i] && x < 192) nb++;
  }
  ok(nb > 40, 'the test picture has background under the cut-off');
  eq(blacks(Tune.apply([photo], { ...ZERO, cut: 76 }, new Uint8Array(256))[0]), 256, 'cut 76 removes all of the background');
  eq(blacks(Tune.apply([photo], { ...ZERO, cut: 76 }, new Uint8Array(256).fill(1))[0]), blacks(Tune.apply([photo], { ...ZERO, cut: 76 }, null)[0]), 'a mask of ones is no mask');
});

// ---- candidates ----
test('run returns std, hi, eco and apply(p) reproduces each exactly', () => {
  for (const limit of LIMITS) for (const [name, list, m] of INPUTS) {
    const cs = Tune.run(list, withLimit(limit), m);
    eq(cs.map(c => c.id), IDS);
    for (const c of cs) {
      const tag = `${name} ${c.id} @${limit}`;
      ok(same(Tune.apply(list, c.p, m), c.out), tag + ' apply(p) != out');
      eq(c.out.length, list.length, tag);
      ok(Number.isInteger(c.p.bri) && Number.isInteger(c.p.con) && Number.isInteger(c.p.sat) && Number.isInteger(c.p.cut), tag + ' integer sliders');
      ok(c.p.bri >= -100 && c.p.bri <= 100 && c.p.con >= -100 && c.p.con <= 100 && c.p.sat >= -100 && c.p.sat <= 100 && c.p.cut >= 0 && c.p.cut <= 120, tag + ' range ' + pstr(c.p));
      ok(Number.isInteger(c.bri) && c.bri >= 1 && c.bri <= 255, tag + ' bri ' + c.bri);
      eq(c.lit, 256 - blacks(c.out[0]), tag + ' lit');
    }
  }
});
test('no candidate exceeds the limit; mA is the worst frame', () => {
  for (const limit of LIMITS) for (const [name, list, m] of INPUTS) {
    const ctx = withLimit(limit);
    for (const c of Tune.run(list, ctx, m)) {
      const worst = Math.max(...c.out.map(d => Power.mA(d, c.bri, ctx))), tag = `${name} ${c.id} @${limit}`;
      near(c.mA, worst, 1e-6, tag);
      if (limit) ok(c.mA <= limit * 0.92 + 1e-6, `${tag}: ${c.mA} mA`);
      else eq(c.bri, c.id === 'eco' ? Math.min(Tune.want(ctx, 'eco'), Math.floor(Tune.want(ctx, 'std') * 0.6)) : Tune.want(ctx, c.id), tag + ' unlimited runs at want');
      ok(c.bri <= Tune.want(ctx, c.id), tag + ' above want');
    }
  }
});
test('eco is darker and cheaper than std; hi has at least as many black pixels', () => {
  for (const limit of LIMITS) for (const [name, list, m] of INPUTS) for (const panel of ['grid', 'soft']) {
    const c = by(list, m, withLimit(limit, { panel })), tag = `${name} @${limit} ${panel}`;
    ok(c.eco.bri < c.std.bri, `${tag}: eco bri ${c.eco.bri} std ${c.std.bri}`);
    ok(c.eco.mA < c.std.mA, `${tag}: eco mA ${c.eco.mA} std ${c.std.mA}`);
    ok(c.eco.lit <= c.std.lit, tag + ' eco lit');
    c.std.out.forEach((d, f) => ok(blacks(c.hi.out[f]) >= blacks(d), `${tag}: hi blacks, frame ${f}`));
    ok(c.hi.p.con > c.std.p.con && c.hi.p.cut >= Math.max(40, c.std.p.cut) && c.eco.p.cut >= c.std.p.cut, tag + ' hi/eco sliders');
  }
});
test('std: no cut without a dark cluster, top of the content near 255, few clipped', () => {
  for (const [name, list, m] of INPUTS) {
    const c = by(list, m, withLimit(0)).std;
    let top = 0, clip = 0, n = 0;
    c.out.forEach((d, f) => { for (let i = 0; i < d.length; i += 4) { const x = level(d, i); top = Math.max(top, x); if (x) n++; if (x === 255 && level(list[f], i) < 250) clip++; } });
    ok(top >= 250, `${name}: top ${top}`);
    ok(clip <= Math.max(3, n * 0.01), `${name}: ${clip} clipped of ${n}`);
    if (/heart|pastel|white|photo/.test(name)) eq(c.p.cut, 0, name + ' cut');
    if (/heart|noisy|night|anim/.test(name)) eq(c.p.con, 0, name + ' has black in it: no contrast needed');
  }
});
test('std removes the noise floor and keeps the heart', () => {
  for (const m of [null, heartMask]) {
    const c = by([noisy], m);
    ok(c.std.p.cut > 0, 'cut ' + c.std.p.cut);
    for (let i = 0; i < 256; i++) eq(level(c.std.out[0], i * 4) > 0, !!heartMask[i], 'pixel ' + i + (m ? ' (mask)' : ''));
    eq(c.std.lit, 114);
  }
  const a = by(anim, null);
  a.std.out.forEach((d, f) => { for (let i = 0; i < 256; i++) { const x = i % W - (f > 2 ? 1 : 0); eq(level(d, i * 4) > 0, x >= 0 && inHeart(x, i / W | 0), `anim frame ${f} pixel ${i}`); } });
});
test('std keeps dark parts that would still show', () => {
  // A bright shape with a dim outline at level 84, a third of the lit pixels: content, not noise.
  const ring = px((x, y) => { const r = Math.hypot(x - 7.5, y - 7.5); return r < 4.6 ? [240, 150, 30] : r < 6.2 ? [84, 50, 20] : [0, 0, 0]; });
  const c = by([ring], null).std;
  eq(c.p.cut, 0);
  eq(c.lit, 256 - blacks(ring));
  // The same outline at level 30 cannot be shown anyway and goes.
  const dim = px((x, y) => { const r = Math.hypot(x - 7.5, y - 7.5); return r < 4.6 ? [240, 150, 30] : r < 6.2 ? [30, 18, 8] : [0, 0, 0]; });
  const e = by([dim], null).std;
  ok(e.p.cut > 0 && e.lit < 256 - blacks(dim), 'outline at 30 is cut: ' + pstr(e.p));
});
test('a noise cluster in the background needs a smaller cut-off with the mask', () => {
  const a = by([noisy], null).std, b = by([noisy], heartMask).std, ones = by([noisy], new Uint8Array(256).fill(1)).std;
  ok(b.p.cut < a.p.cut && b.p.cut > 0, `${b.p.cut} < ${a.p.cut}`);
  ok(same(a.out, b.out) && same(a.out, ones.out), 'same picture');
  eq(ones.p, a.p, 'a mask of ones behaves like no mask');
  eq(by([noisy], new Uint8Array(256)).std.p, a.p, 'a mask of zeros behaves like no mask');
});
test('std keeps a picture that is dark on purpose', () => {
  const c = by([night], null).std;
  for (let i = 0; i < 1024; i += 4) if (level(night, i) >= 40) ok(level(c.out[0], i) >= level(night, i), 'sky pixel ' + i / 4);
  ok(c.lit >= 190 && c.p.cut < 40, `lit ${c.lit} ${pstr(c.p)}`);
});
test('saturation: lift for washed-out pictures, none for saturated ones', () => {
  eq(by([heart], null).std.p.sat, 0);
  eq(by([noisy], null).std.p.sat, 0);
  const p = by([pastel], null).std, w = by([white], null).std;
  ok(p.p.sat > 20 && satOf(p.out) > 2 * satOf([pastel]), `pastel sat ${p.p.sat}: ${satOf([pastel]).toFixed(2)} -> ${satOf(p.out).toFixed(2)}`);
  ok(w.p.sat > 20 && Power.led(w.out[0], CTX) < Power.led(white, CTX) * 0.9, `white: ${Power.led(white, CTX) | 0} -> ${Power.led(w.out[0], CTX) | 0} mA at 255`);
  const grey = px((x, y) => { const g = 40 + x * 12 + y; return [g, g, g]; });
  eq(by([grey], null).std.p.sat, 0, 'greyscale is left alone');
  // With room in the budget the lift stays modest; a picture that is too dark gets pulled further.
  const roomy = by([pastel], null, withLimit(0)).std;
  ok(roomy.p.sat > 20 && roomy.p.sat < p.p.sat, `pastel sat ${roomy.p.sat} unlimited, ${p.p.sat} at 850 mA`);
  // A nearly neutral subject keeps its colour when it is not under pressure.
  const ball = px((x, y) => Math.hypot(x - 7.5, y - 7.5) < 5 ? [200 - y * 4, 196 - y * 4, 188 - y * 4] : [0, 0, 0]);
  const nb = by([ball], null, withLimit(0)).std;
  ok(nb.p.sat <= 30 && satOf(nb.out) < 0.12, `neutral subject: sat ${nb.p.sat}, ${satOf([ball]).toFixed(3)} -> ${satOf(nb.out).toFixed(3)}`);
});
test('too dark within the budget: the background goes first', () => {
  const free = by([photo], photoMask, withLimit(0)).std, plain = by([photo], null).std, c = by([photo], photoMask).std;
  let bg = 0, subj = 0;
  for (let i = 0; i < 256; i++) if (level(c.out[0], i * 4)) photoMask[i] ? subj++ : bg++;
  eq(free.lit, 256, 'unlimited keeps the background');
  ok(c.p.cut > free.p.cut, 'cut raised: ' + c.p.cut);
  ok(subj >= 0.6 * photoMask.reduce((a, v) => a + v, 0), 'subject kept: ' + subj);
  ok(bg < 100, 'background lit: ' + bg);
  ok(c.bri >= 1.25 * plain.bri, `brighter than the full frame: ${c.bri} vs ${plain.bri}`);
  eq(plain.lit, 256, 'without a mask a full frame stays whole');
  // Nothing outside the mask is lit: the subject is not touched, however dark the picture gets.
  const tight = by([heart], heartMask, withLimit(480)).std;
  eq([tight.p.cut, tight.lit], [0, 114], 'subject on black at bri ' + tight.bri);
  ok(tight.bri < 20 && tight.mA <= 480);
});
test('without a mask the dimmest cluster goes only when that buys brightness', () => {
  // A red ramp (levels 130 to 255) above a dim grey block: cutting the grey makes the rest clearly brighter.
  const two = px((x, y) => y < 9 ? [130 + x * 25 / 3, 0, 0] : y < 15 ? [119, 119, 119] : [0, 0, 0]);
  const c = by([two], null).std, free = by([two], null, withLimit(0)).std, was = Tune.fit(free.out, CTX, 128).bri;
  eq([free.lit, free.p.cut, free.p.con], [240, 0, 0]);
  eq(c.lit, 144, 'grey block cut: ' + pstr(c.p));
  ok(was < 128 / 3 && c.bri >= 1.4 * was, `bri ${was} -> ${c.bri}`);
  // A smooth full frame has no such cluster and stays whole (see the photo above).
  eq(by([photo], null).std.p.cut, 0);
});
test('animations: one set of sliders, brightness fits the worst frame', () => {
  const c = by(anim, null);
  for (const id of IDS) {
    eq(c[id].out.length, 6);
    const mas = c[id].out.map(d => Power.mA(d, c[id].bri, CTX));
    near(Math.max(...mas), c[id].mA, 1e-6);
    ok(mas[5] > mas[0], 'the last frame is the brightest');
  }
  ok(Math.max(...c.std.out[5]) >= 250 && level(c.std.out[5], (5 * W + 8) * 4) > 235, 'brightest frame reaches the top');
  // One mask cannot follow a moving subject: with several frames it is ignored, in run and in apply.
  const masked = Tune.run(anim, CTX, heartMask), plain = Tune.run(anim, CTX, null);
  masked.forEach((k, i) => { eq(k.p, plain[i].p); ok(same(k.out, plain[i].out), k.id); });
  ok(same(Tune.apply(anim, { ...ZERO, cut: 100 }, new Uint8Array(256)), Tune.apply(anim, { ...ZERO, cut: 100 }, null)), 'apply ignores it too');
});
test('want and fit', () => {
  const w = (panel, power, id) => Tune.want({ ...CTX, panel, power }, id);
  for (const power of ['usbc', 'battery', 'pc']) for (const id of IDS) ok(w('soft', power, id) < w('grid', power, id), 'soft < grid');
  for (const panel of ['grid', 'soft']) {
    ok(w(panel, 'battery', 'std') < w(panel, 'usbc', 'std') && w(panel, 'pc', 'std') < w(panel, 'usbc', 'std'), 'battery and pc lower');
    for (const power of ['usbc', 'battery', 'pc']) ok(w(panel, power, 'eco') <= 0.6 * w(panel, power, 'std'), 'eco clearly lower');
  }
  eq(w('grid', 'usbc', 'std'), 128);
  for (const [name, list] of INPUTS) for (const limit of LIMITS) {
    const ctx = withLimit(limit), f = Tune.fit(list, ctx, 128), led = Math.max(...list.map(d => Power.led(d, ctx)));
    ok(f.bri >= 1 && f.bri <= 128, name);
    near(f.mA, ctx.base + f.bri / 255 * led, 1e-6, name);
    if (limit) ok(f.mA <= limit * 0.92 + 1e-6 && (f.bri === 128 || ctx.base + (f.bri + 1) / 255 * led > limit * 0.92), `${name} @${limit}: bri ${f.bri}`);
    else eq(f.bri, 128);
  }
  eq(Tune.fit([heart], CTX, 20).bri, 20, 'never above want');
});
test('deterministic, handles an all-black frame, fast', () => {
  for (const [name, list, m] of INPUTS) eq(JSON.stringify(Tune.run(list, CTX, m).map(c => [c.p, c.bri, c.mA, c.lit, Array.from(c.out[0])])), JSON.stringify(Tune.run(list, CTX, m).map(c => [c.p, c.bri, c.mA, c.lit, Array.from(c.out[0])])), name);
  const z = Tune.run([new Uint8ClampedArray(1024).map((v, i) => i % 4 === 3 ? 255 : 0)], CTX, null);
  for (const c of z) { eq([c.p.sat, c.lit, c.mA], [0, 0, CTX.base]); ok(blacks(c.out[0]) === 256); }
  eq(z[0].p, ZERO);
  let t0 = performance.now();
  for (let k = 0; k < 50; k++) Tune.run([photo], CTX, photoMask);
  const still = (performance.now() - t0) / 50;
  const long = Array.from({ length: 80 }, (_, k) => k % 2 ? photo : noisy);
  t0 = performance.now();
  for (let k = 0; k < 5; k++) Tune.run(long, CTX, photoMask);
  const movie = (performance.now() - t0) / 5;
  log(`speed: still ${still.toFixed(2)} ms, 80 frames ${movie.toFixed(1)} ms`);
  ok(still < 10, 'still ' + still);
  ok(movie < 100, '80 frames ' + movie);
});

test('random pictures, masks, limits and gammas keep the invariants', () => {
  const r = rng(99), pick = a => a[r() * a.length | 0], RUNS = 400;
  let fallbacks = 0, cuts = 0;
  for (let k = 0; k < RUNS; k++) {
    const kind = k % 5, a = r() * 255, b = r() * 255, fill = 0.1 + r() * 0.9, base = [r(), r(), r()], frames = k % 7 ? 1 : 3;
    const list = Array.from({ length: frames }, () => px((x, y) => {
      if (r() > fill) return [0, 0, 0];
      const v = kind === 0 ? r() * 255 : kind === 1 ? a + (b - a) * x / 15 : kind === 2 ? (r() < 0.6 ? a * 0.3 * r() : b) : kind === 3 ? 200 + r() * 55 : (x + y) * 8 + r() * 20;
      return base.map(c => v * (kind === 3 ? 0.85 + 0.15 * c : c) + r() * 12);
    }));
    const m = pick([null, null, heartMask, photoMask, new Uint8Array(256), new Uint8Array(256).fill(1), Uint8Array.from({ length: 256 }, () => r() < 0.5 ? 1 : 0)]);
    const limit = pick([0, 500, 850, 850, 1200, 1700, 2500]);
    const ctx = withLimit(limit, { gamma: pick([1, 2.2, 2.2, 2.8]), ledma: pick([35, 55]), panel: pick(['grid', 'soft']), power: pick(['usbc', 'battery', 'pc']) });
    const cs = Tune.run(list, ctx, m), [std, hi, eco] = cs, tag = `#${k} kind ${kind} limit ${limit}`;
    for (const c of cs) {
      ok([c.p.bri, c.p.con, c.p.sat, c.p.cut, c.bri].every(Number.isInteger) && isFinite(c.mA), `${tag} ${c.id}: ${JSON.stringify(c.p)} ${c.bri} ${c.mA}`);
      ok(Math.abs(c.p.bri) <= 100 && c.p.con >= 0 && c.p.con <= 100 && c.p.sat >= 0 && c.p.sat <= 100 && c.p.cut >= 0 && c.p.cut <= 120, `${tag} ${c.id} range ${pstr(c.p)}`);
      ok(same(Tune.apply(list, c.p, m), c.out), `${tag} ${c.id}: apply(p) != out`);
      ok(c.bri >= 1 && c.bri <= Tune.want(ctx, c.id), `${tag} ${c.id} bri ${c.bri}`);
      if (limit) ok(c.mA <= limit * 0.92 + 1e-6 || c.bri === 1, `${tag} ${c.id}: ${c.mA} mA`);
      if (limit) ok(c.mA <= limit, `${tag} ${c.id}: ${c.mA} mA over the limit`);
    }
    ok(eco.bri < std.bri || std.bri === 1, `${tag}: eco bri ${eco.bri}, std ${std.bri}`);
    ok(eco.mA <= std.mA && eco.lit <= std.lit, `${tag}: eco ${eco.mA} mA, std ${std.mA}`);
    std.out.forEach((d, f) => ok(blacks(hi.out[f]) >= blacks(d), `${tag}: hi blacks ${blacks(hi.out[f])} < std ${blacks(d)}`));
    if (std.p.cut > Tune.run(list, withLimit(0, { gamma: ctx.gamma, ledma: ctx.ledma }), m)[0].p.cut) fallbacks++;
    if (std.p.cut) cuts++;
  }
  log(`random: ${cuts} of ${RUNS} with a cut-off in std, ${fallbacks} where the budget raised it`);
  ok(fallbacks > 5 && cuts > 20, 'the random set exercises the cut-off paths');
});

// ---- numbers and the contact sheet ----
test('report and contact sheet', () => {
  for (const limit of [850, 2500]) {
    const ctx = withLimit(limit);
    log(`--- limit ${limit} mA, grid, usbc (want ${Tune.want(ctx, 'std')} / eco ${Tune.want(ctx, 'eco')}) ---`);
    for (const [name, list, m] of INPUTS) for (const c of Tune.run(list, ctx, m)) log(`${name.padEnd(11)} ${c.id.padEnd(3)} ${pstr(c.p).padEnd(18)} bri ${String(c.bri).padStart(3)}  ${c.mA.toFixed(0).padStart(4)} mA  lit ${c.lit}`);
  }
  const S = 7, CW = W * S + 14, RH = W * S + 34, cv = document.createElement('canvas'), ctx = withLimit(850);
  cv.width = 4 * CW + 76; cv.height = INPUTS.length * RH + 22;
  const g = cv.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, cv.width, cv.height);
  g.font = '10px sans-serif'; g.fillStyle = '#9aa3af';
  ['original (as bri 255)', 'std', 'hi', 'eco'].forEach((s, i) => g.fillText(s, 76 + i * CW, 12));
  INPUTS.forEach(([name, list, m], r) => {
    const f = list.length - 1, y0 = 20 + r * RH, cs = Tune.run(list, ctx, m);
    g.fillStyle = '#9aa3af'; g.fillText(name, 4, y0 + 12);
    if (list.length > 1) g.fillText('frame ' + (f + 1) + '/' + list.length, 4, y0 + 26);
    [{ out: list, bri: 255 }, ...cs].forEach((c, i) => {
      // Light is G[v] * bri; on a screen that is the pixel value times (bri/255)^(1/2.2).
      const k = Math.pow(c.bri / 255, 1 / 2.2), d = c.out[f], x0 = 76 + i * CW;
      for (let p = 0; p < 256; p++) {
        g.fillStyle = `rgb(${d[p * 4] * k},${d[p * 4 + 1] * k},${d[p * 4 + 2] * k})`;
        g.beginPath(); g.arc(x0 + (p % W) * S + S / 2, y0 + (p / W | 0) * S + S / 2, S * 0.42, 0, 7); g.fill();
      }
      g.fillStyle = '#9aa3af';
      if (c.p) { g.fillText(pstr(c.p), x0, y0 + W * S + 11); g.fillText(`bri ${c.bri}  ${c.mA.toFixed(0)} mA  lit ${c.lit}`, x0, y0 + W * S + 23); }
    });
  });
  emit('tune_sheet.png', cv.toDataURL());
});
