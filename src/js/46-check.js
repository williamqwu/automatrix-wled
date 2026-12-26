// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// Reading back: what the panel really showed during a try-out, measured on the frames of the live view.
// The live view carries the colours after the layers are mixed and before the global brightness, so a
// picture alone reads back as itself. The measurement says something as soon as an effect plays with it.
const Check = (() => {
  // A LED counts as lit above this level of its strongest channel.
  const LIT = 16, top = (d, i) => Math.max(d[i], d[i + 1], d[i + 2]), sum = (d, i) => d[i] + d[i + 1] + d[i + 2];
  // frames: what the live view sent while a recipe played, each RGB or RGBA. px: the picture that was
  // pushed, RGBA. bri: the global brightness the recipe would be saved with. Null when nothing was
  // recorded. Otherwise:
  //   like  0..1  how well the pattern of light and dark of the picture is still there (correlation)
  //   kept  0..1  how much of the light of the picture's own lit pixels is left
  //   lit   0..1  share of lit LEDs
  //   led         LED current of the brightest frame at full brightness, as Power.led gives it
  //   mA          estimate for that frame at `bri`
  //   fit         highest brightness that keeps that frame under the limit
  //   bad         '' or what failed: 'like' (the effect covers the picture), 'kept' (it darkens it)
  function run(frames, px, bri, ctx) {
    const n = px.length / 4, k = frames.length, G = Power.lut(ctx.gamma);
    if (!k) return null;
    let mp = 0, sp = 0, like = 0, kept = 0, lit = 0, worst = 0;
    for (let i = 0; i < n * 4; i += 4) { mp += sum(px, i) / n; if (top(px, i) > LIT) sp += sum(px, i); }
    for (const f of frames) {
      const q = f.length / n;
      let mf = 0, a = 0, b = 0, c = 0, s = 0, l = 0, g = 0;
      for (let j = 0; j < n * q; j += q) mf += sum(f, j) / n;
      for (let i = 0, j = 0; j < n * q; i += 4, j += q) {
        const x = sum(px, i) - mp, y = sum(f, j) - mf;
        a += x * y; b += x * x; c += y * y;
        g += G[f[j]] + G[f[j + 1]] + G[f[j + 2]];
        if (top(px, i) > LIT) s += sum(f, j);
        if (top(f, j) > LIT) l++;
      }
      // a picture without any pattern cannot lose it
      like += b ? c ? Math.max(0, a / Math.sqrt(b * c)) : 0 : 1;
      kept += sp ? Math.min(1, s / sp) : 1;
      lit += l / n;
      worst = Math.max(worst, g * ctx.ledma / 765);
    }
    like /= k; kept /= k;
    return { like, kept, lit: lit / k, led: worst, mA: ctx.base + bri / 255 * worst, fit: Power.fit(worst, ctx), bad: like < C.LIKE ? 'like' : kept < C.KEPT ? 'kept' : '' };
  }
  // Below these a second, calmer round is due. Set on recordings from the reference panel, five pictures
  // with about fifteen recipes each: every relevant recipe measured like >= 0.78 and kept >= 0.41, and
  // the recipes that visibly buried the picture measured like <= 0.46 or kept <= 0.32.
  const C = { run, LIKE: 0.5, KEPT: 0.35 };
  return C;
})();
