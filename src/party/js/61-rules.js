// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// Rule cards: what the panel shows of a drawing when a rule is in force. The drawing itself stays whole
// in the phone. Pure.
const Rules = (() => {
  // flashlight, flash, vanishing ink, ink, interference behind and over the drawing, quicksand
  const CARDS = ['torch', 'flash', 'fade', 'ink', 'noise', 'storm', 'sand'];
  // Flashlight: only the n×n window whose top left LED is (x, y) stays lit.
  function lamp(px, W, x, y, n) {
    const o = Board.blank(px.length / 4);
    for (let v = y; v < y + n; v++) for (let u = x; u < x + n; u++) { const i = (v * W + u) * 4; o.set(px.subarray(i, i + 3), i); }
    return o;
  }
  // Vanishing ink: only what was drawn after `since` stays lit. born: for each LED, when it was last drawn.
  function recent(px, born, since) {
    const o = px.slice();
    for (let i = 0; i < born.length; i++) if (born[i] < since) o[i * 4] = o[i * 4 + 1] = o[i * 4 + 2] = 0;
    return o;
  }
  // Quicksand, one step: every dot that was drawn before `before` falls one row if the place below is
  // free, else it slides down to one side if that is free. Changes px and born; returns how many moved.
  // Rows are taken from the bottom up, so that no dot moves twice in one step.
  function fall(px, born, W, H, before, rnd = Math.random) {
    const lit = i => px[i * 4] | px[i * 4 + 1] | px[i * 4 + 2];
    let n = 0;
    for (let y = H - 2; y >= 0; y--) for (let x = 0; x < W; x++) {
      const i = y * W + x, d = rnd() < .5 ? 1 : -1;
      if (!lit(i) || born[i] >= before) continue;
      const to = [i + W, x + d >= 0 && x + d < W ? i + W + d : -1, x - d >= 0 && x - d < W ? i + W - d : -1].find(j => j >= 0 && !lit(j));
      if (to == null) continue;
      px.copyWithin(to * 4, i * 4, i * 4 + 3);
      px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = 0;
      born[to] = born[i]; born[i] = 0; n++;
    }
    return n;
  }
  return { CARDS, lamp, recent, fall };
})();
