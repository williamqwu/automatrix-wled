// @load 10-gif.js
// GIF codec: encode -> decode round trips, and the browser must accept the files too.
function frame(w, h, fn) { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) { const c = fn(i % w, (i / w) | 0); d.set([c[0], c[1], c[2], 255], i * 4); } return d; }
test('single frame round trip', () => {
  const a = frame(16, 16, (x, y) => [x * 16, y * 16, (x ^ y) * 16]);
  const g = GIF.decode(GIF.encode({ width: 16, height: 16, frames: [{ rgba: a, delay: 100 }] }));
  eq([g.width, g.height, g.frames.length], [16, 16, 1]);
  eq(Array.from(g.frames[0].rgba), Array.from(a));
});
test('animation keeps frames and delays', () => {
  const fr = [0, 1, 2].map(k => ({ rgba: frame(16, 16, (x, y) => (x + y + k) % 3 ? [0, 0, 0] : [255, 40 * k, 0]), delay: 100 + 50 * k }));
  const g = GIF.decode(GIF.encode({ width: 16, height: 16, frames: fr }));
  eq(g.frames.length, 3); eq(g.total, 3);
  eq(g.frames.map(f => f.delay), [100, 150, 200]);
  for (let k = 0; k < 3; k++) eq(Array.from(g.frames[k].rgba), Array.from(fr[k].rgba), 'frame ' + k);
});
test('more than 256 colours are quantised, not rejected', () => {
  const a = frame(32, 32, (x, y) => [x * 8, y * 8, (x * y) & 255]);
  const g = GIF.decode(GIF.encode({ width: 32, height: 32, frames: [{ rgba: a, delay: 100 }] }));
  let err = 0; for (let i = 0; i < a.length; i++) err += Math.abs(a[i] - g.frames[0].rgba[i]);
  ok(err / a.length < 12, 'mean error ' + err / a.length);
});
test('the browser decodes our GIF to the same pixels', async () => {
  const a = frame(16, 16, (x, y) => [x > 7 ? 255 : 0, y > 7 ? 255 : 0, 64]);
  const bytes = GIF.encode({ width: 16, height: 16, frames: [{ rgba: a, delay: 100 }] });
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/gif' }));
  const c = document.createElement('canvas'); c.width = c.height = 16; const x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
  eq(Array.from(x.getImageData(0, 0, 16, 16).data), Array.from(a));
});
test('max frame limit counts the rest', () => {
  const fr = Array.from({ length: 6 }, (_, k) => ({ rgba: frame(8, 8, () => [k * 40, 0, 0]), delay: 100 }));
  const g = GIF.decode(GIF.encode({ width: 8, height: 8, frames: fr }), 4);
  eq([g.frames.length, g.total], [4, 6]);
});
test('interlaced frames are put back in row order', () => {
  const w = 16, h = 16, a = new Uint8ClampedArray(w * h * 4), b = new Uint8ClampedArray(w * h * 4), rows = [];
  for (const [s, st] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let r = s; r < h; r += st) rows.push(r);
  for (let i = 0; i < w * h; i++) a.set([i % 16 * 16, (i >> 4) * 16, 80, 255], i * 4);
  // The file stores the rows in pass order: write them that way, then mark the frames as interlaced.
  rows.forEach((r, i) => b.set(a.subarray(r * w * 4, (r + 1) * w * 4), i * w * 4));
  const g = GIF.encode({ width: w, height: h, frames: [{ rgba: b, delay: 100 }, { rgba: b, delay: 100 }] });
  let n = 0;
  for (let i = 0; i < g.length - 9; i++) if (g[i] === 0x2C && g[i + 5] === w && g[i + 7] === h && g[i + 9] === 0 && !g[i + 1] && !g[i + 3]) { g[i + 9] = 0x40; n++; }
  eq(n, 2);
  const d = GIF.decode(g);
  eq(d.frames.length, 2); eq([...d.frames[1].rgba], [...a]);
});
