// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// The firmware's current estimate, reproduced so that the page can stay under the limit on its own.
// estimate = base + bri/255 * ledma/765 * sum(G[r] + G[g] + G[b]),  G = 8-bit gamma table.
const Power = (() => {
  const luts = {};
  const lut = g => luts[g] || (luts[g] = Uint8Array.from({ length: 256 }, (_, i) => g > 1.05 ? Math.round(255 * Math.pow(i / 255, g)) : i));
  // LED part of the estimate at global brightness 255, in mA. px is RGBA.
  function led(px, ctx) {
    const G = lut(ctx.gamma);
    let s = 0;
    for (let i = 0; i < px.length; i += 4) s += G[px[i]] + G[px[i + 1]] + G[px[i + 2]];
    return s * ctx.ledma / 765;
  }
  const mA = (px, bri, ctx) => ctx.base + bri / 255 * led(px, ctx);
  // Highest global brightness whose estimate stays within limit * margin. `ledMa` is a value from led().
  function fit(ledMa, ctx, margin = 0.92) {
    if (!ctx.limit || ledMa <= 0) return 255;
    return Math.max(1, Math.min(255, Math.floor(255 * (ctx.limit * margin - ctx.base) / ledMa)));
  }
  return { lut, led, mA, fit };
})();
