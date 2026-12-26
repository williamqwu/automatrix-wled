// @load 00-util.js 35-power.js 46-check.js
// The read-back measurement on synthetic recordings.
const W = 16, CTX = { W, H: W, n: 256, panel: 'grid', power: 'usbc', limit: 850, ledma: 55, gamma: 2.2, base: 376, budget: 474 };
function px(fn) {
  const d = new Uint8ClampedArray(W * W * 4);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const c = fn(x, y); d.set([c[0], c[1], c[2], 255], (y * W + x) * 4); }
  return d;
}
function rng(seed) {
  return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
// a disc with a darker ring inside, on black: 76 of 256 pixels are lit
const inDisc = (x, y) => Math.hypot(x - 7.5, y - 7.5) < 5;
const disc = px((x, y) => inDisc(x, y) ? Math.hypot(x - 7.5, y - 7.5) < 2.5 ? [90, 30, 20] : [230, 120, 40] : [0, 0, 0]);
const map = (d, fn) => px((x, y) => { const i = (y * W + x) * 4; return fn([d[i], d[i + 1], d[i + 2]], x, y); });

test('the picture alone reads back as itself', () => {
  const r = Check.run([disc, disc, disc], disc, 200, CTX);
  near(r.like, 1, 1e-6); near(r.kept, 1, 1e-6);
  near(r.lit, 76 / 256, 0.02, 'share of lit LEDs is the picture\'s own');
  near(r.mA, Power.mA(disc, 200, CTX), 1e-6, 'the estimate is the firmware formula on the frame');
  eq(r.bad, '');
});

test('frames of three bytes a pixel, as the live view sends them, measure the same', () => {
  const rgb = d => Uint8Array.from({ length: 768 }, (_, i) => d[(i / 3 | 0) * 4 + i % 3]);
  const fr = [map(disc, (c, x, y) => inDisc(x, y) ? c : [0, 40, 90]), map(disc, c => c.map(v => v * 0.7))];
  const a = Check.run(fr, disc, 180, CTX), b = Check.run(fr.map(rgb), disc, 180, CTX);
  for (const k of ['like', 'kept', 'lit', 'led', 'mA', 'fit']) near(b[k], a[k], 1e-9, k);
  near(a.led, Math.max(...fr.map(f => Power.led(f, CTX))), 1e-9, 'led is Power.led of the brightest frame');
});

test('nothing recorded gives no verdict', () => {
  eq(Check.run([], disc, 200, CTX), null);
});

test('an effect behind the picture that stays dim passes, one as bright as the picture fails', () => {
  const r = rng(1), dim = [], loud = [];
  for (let k = 0; k < 12; k++) {
    dim.push(map(disc, (c, x, y) => inDisc(x, y) ? c : [r() * 40, r() * 30, r() * 50]));
    loud.push(map(disc, (c, x, y) => inDisc(x, y) ? c : r() < 0.7 ? [255 * r(), 255, 255 * r()] : [0, 0, 0]));
  }
  const a = Check.run(dim, disc, 200, CTX), b = Check.run(loud, disc, 200, CTX);
  ok(a.like > 0.8 && a.bad === '', 'dim background keeps the pattern: ' + a.like.toFixed(2));
  near(a.kept, 1, 1e-6, 'the subject itself is untouched');
  ok(b.like < Check.LIKE && b.bad === 'like', 'bright background drowns it: ' + b.like.toFixed(2));
  ok(b.lit > 0.7, 'and lights most of the panel: ' + b.lit.toFixed(2));
});

test('a shade that leaves a quarter of the light is too dark, one that leaves two thirds passes', () => {
  const at = k => Check.run([0, 1, 2].map(() => map(disc, c => c.map(v => v * k))), disc, 200, CTX);
  const dark = at(0.25), fine = at(0.66);
  near(dark.like, 1, 0.02, 'an even shade keeps the pattern');
  near(dark.kept, 0.25, 0.02); eq(dark.bad, 'kept');
  near(fine.kept, 0.66, 0.02); eq(fine.bad, '');
});

test('a shade that sweeps across is judged over the whole recording', () => {
  // a dark bar four pixels wide travels over the picture
  const fr = Array.from({ length: 16 }, (_, k) => map(disc, (c, x) => x >= k && x < k + 4 ? [0, 0, 0] : c));
  const r = Check.run(fr, disc, 200, CTX);
  ok(r.kept > 0.6 && r.kept < 0.9, 'most of the light is there on average: ' + r.kept.toFixed(2));
  eq(r.bad, '');
});

test('a recoloured picture that keeps its pattern passes', () => {
  // a wash: the colours change, light stays where it was
  const fr = [[1, .5, .9], [.6, 1, .7], [.8, .7, 1]].map(m => map(disc, c => [c[0] * m[0] + 20 * m[2], c[1] * m[1] + 30 * m[0], c[2] + 60 * m[1]]));
  const r = Check.run(fr, disc, 200, CTX);
  ok(r.like > 0.8, 'pattern: ' + r.like.toFixed(2));
});

test('fit is the brightness that keeps the brightest recorded frame under the limit', () => {
  const white = px(() => [255, 255, 255]), half = map(disc, (c, x, y) => inDisc(x, y) ? c : [0, 90, 160]);
  const r = Check.run([disc, half, disc], disc, 255, CTX);
  ok(r.mA > CTX.limit, 'at full brightness this would be over: ' + Math.round(r.mA));
  ok(r.fit < 255 && Power.mA(half, r.fit, CTX) <= CTX.limit * 0.92 + 1e-6, 'fit ' + r.fit + ' brings it under');
  ok(Power.mA(half, r.fit + 2, CTX) > CTX.limit * 0.92, 'and is not lower than needed');
  eq(Check.run([white], disc, 255, { ...CTX, limit: 0, budget: Infinity }).fit, 255, 'no limit, no dimming');
});

test('a flat picture has no pattern to lose', () => {
  const flat = px(() => [120, 120, 120]);
  const r = Check.run([map(flat, (c, x) => x % 2 ? c : [0, 0, 0])], flat, 255, CTX);
  eq(r.like, 1); near(r.kept, 0.5, 0.01);
});
