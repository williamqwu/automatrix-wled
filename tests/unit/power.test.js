// @load 35-power.js
// Frames measured on the reference device (WLED 16.0.1): [lit pixels, colour, global brightness, reported mA].
const CTX = { W: 16, H: 16, n: 256, limit: 850, ledma: 55, gamma: 2.2, base: 376, budget: 474 };
const px = (n, c) => { const d = new Uint8ClampedArray(1024); for (let i = 0; i < 256; i++) d.set(i < n ? [c[0], c[1], c[2], 255] : [0, 0, 0, 255], i * 4); return d; };
const MEASURED = [[0, [0, 0, 0], 255, 376], [4, [255, 255, 255], 255, 596], [8, [255, 255, 255], 255, 816], [8, [255, 0, 0], 255, 522],
  [8, [255, 255, 255], 128, 595], [16, [128, 128, 128], 255, 569], [64, [64, 64, 64], 255, 541], [256, [40, 40, 40], 255, 596]];
test('matches the firmware estimate within 4 mA', () => {
  for (const [n, c, bri, want] of MEASURED) near(Power.mA(px(n, c), bri, CTX), want, 4, `${n} x ${c} @${bri}`);
});
test('fit keeps the estimate under the limit', () => {
  const p = px(256, [255, 80, 40]), l = Power.led(p, CTX), b = Power.fit(l, CTX);
  ok(b >= 1 && b < 255, 'bri ' + b);
  ok(Power.mA(p, b, CTX) <= 850 * 0.92 + 0.01);
  ok(Power.mA(p, b + 2, CTX) > 850 * 0.92, 'not needlessly dark');
});
test('fit is 255 without a limit or for a black frame', () => {
  eq(Power.fit(5000, { ...CTX, limit: 0 }), 255);
  eq(Power.fit(0, CTX), 255);
});
test('gamma off uses the values as they are', () => {
  near(Power.led(px(1, [128, 128, 128]), { ...CTX, gamma: 1 }), 128 * 3 * 55 / 765, 0.01);
});
