// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// The drawing of the Party page: a W×H picture that is made of strokes, so that it can be undone stroke
// by stroke and played again. Pure: no DOM, no device.
const Board = (() => {
  // The colours to draw with. LEDs have no black, grey or brown: black is "off", grey is a dim white and
  // brown a dim orange, and none of them can be told apart on the panel. So there are nine saturated
  // colours, and black as the eraser. Blue carries a little green, because pure blue looks dim on LEDs.
  const INK = [[255, 0, 0], [255, 96, 0], [255, 200, 0], [0, 255, 0], [0, 220, 255], [0, 60, 255], [150, 0, 255], [255, 40, 120], [255, 255, 255], [0, 0, 0]];
  const blank = n => { const d = new Uint8ClampedArray(n * 4); for (let i = 3; i < d.length; i += 4) d[i] = 255; return d; };
  // The cells on the straight line from one cell to another, both included. A finger that moves fast
  // is reported only a few dozen times a second; the line fills what lies between two reports.
  function line(x0, y0, x1, y1) {
    const out = [], dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    for (let e = dx + dy; ;) {
      out.push([x0, y0]);
      if (x0 == x1 && y0 == y1) return out;
      const e2 = 2 * e;
      if (e2 >= dy) { e += dy; x0 += sx; }
      if (e2 <= dx) { e += dx; y0 += sy; }
    }
  }
  // A board of W×H LEDs. With cell = 2 it is drawn in cells of 2×2 LEDs, for a panel behind a soft plate.
  // b.px is the picture (Px), b.strokes the strokes in order: { c: index into INK, p: [cell, …] }.
  // b.base, when set, is a picture that the strokes are drawn over. b.hook, when set, is called with
  // the cell and the colour of everything that is drawn.
  function make(W, H, cell = 1) {
    const cw = W / cell | 0, ch = H / cell | 0, b = { W, H, cw, ch, cell, px: blank(W * H), strokes: [], base: null };
    let cur = null, at;
    // The LEDs of cell k.
    b.leds = k => {
      const x = k % cw * cell, y = (k / cw | 0) * cell, o = [];
      for (let v = 0; v < cell; v++) for (let u = 0; u < cell; u++) o.push((y + v) * W + x + u);
      return o;
    };
    const dot = (px, k, c) => { for (const i of b.leds(k)) px.set(INK[c], i * 4); };
    // Starts a stroke in colour c at cell (x, y), and continues it. Cells outside the board are pulled in.
    b.begin = (c, x, y) => { cur = { c, p: [] }; b.strokes.push(cur); at = null; b.to(x, y); };
    b.to = (x, y) => {
      if (!cur) return;
      x = clamp(x, 0, cw - 1); y = clamp(y, 0, ch - 1);
      for (const [u, v] of line(...at || [x, y], x, y)) {
        const k = v * cw + u;
        if (cur.p[cur.p.length - 1] !== k) { cur.p.push(k); dot(b.px, k, cur.c); if (b.hook) b.hook(k, cur.c); }
      }
      at = [x, y];
    };
    b.end = () => { cur = null; };
    // Takes back the last cell of the stroke that is being drawn; false when it has none.
    b.cut = () => {
      if (!cur || !cur.p.length) return false;
      cur.p.pop(); b.px.set(b.frame());
      return true;
    };
    // The picture after the first n cells of all strokes; without n, after all of them.
    b.frame = (n = 1e9) => {
      const px = b.base ? b.base.slice() : blank(W * H);
      for (const s of b.strokes) for (const k of s.p) { if (n-- <= 0) return px; dot(px, k, s.c); }
      return px;
    };
    b.count = () => b.strokes.reduce((a, s) => a + s.p.length, 0);
    b.undo = () => { b.strokes.pop(); cur = null; b.px.set(b.frame()); };
    b.clear = () => { b.strokes = []; b.base = cur = null; b.px.set(blank(W * H)); };
    // Takes strokes that were kept, for example after the page was loaded again, and the picture below them.
    b.load = (strokes, base) => { b.strokes = strokes.map(s => ({ c: s.c, p: s.p.filter(k => k < cw * ch) })); b.base = base || null; cur = null; b.px.set(b.frame()); };
    return b;
  }
  const lit = px => { let n = 0; for (let i = 0; i < px.length; i += 4) n += (px[i] | px[i + 1] | px[i + 2]) > 0; return n; };
  // The picture in n×n blocks of one colour each: 4 gives sixteen large blocks, 8 the picture at half its
  // sharpness. Used to let a picture come into focus step by step. A block gives off as much light as its
  // LEDs did together, so the mean is taken of the light (gamma g), not of the numbers: three red LEDs
  // of sixteen would otherwise become a red too dark to see. The current stays about the same as well.
  function blocks(px, W, H, n, g = 2.2) {
    const out = blank(W * H), bw = W / n, bh = H / n;
    for (let by = 0; by < n; by++) for (let bx = 0; bx < n; bx++) {
      const x0 = Math.round(bx * bw), x1 = Math.round((bx + 1) * bw), y0 = Math.round(by * bh), y1 = Math.round((by + 1) * bh), s = [0, 0, 0];
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let k = 0; k < 3; k++) s[k] += Math.pow(px[(y * W + x) * 4 + k] / 255, g);
      const m = s.map(v => Math.round(255 * Math.pow(v / ((x1 - x0) * (y1 - y0)), 1 / g)));
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out.set(m, (y * W + x) * 4);
    }
    return out;
  }
  // A picture as text and back, to keep it in the browser: six hex digits per LED.
  const hex = px => { let s = ''; for (let i = 0; i < px.length / 4; i++) s += rgbHex(px, i); return s; };
  const unhex = s => { const px = blank(s.length / 6); for (let i = 0; i < px.length / 4; i++) px.set(hexRgb('#' + s.substr(i * 6, 6)), i * 4); return px; };
  // Up to `max` pictures that show a drawing being made, the finished one last.
  function replay(b, max) {
    const n = b.count(), k = Math.max(1, Math.ceil(n / max)), out = [];
    for (let i = k; i < n; i += k) out.push(b.frame(i));
    out.push(b.frame());
    return out;
  }
  return { INK, make, line, lit, blocks, hex, unhex, replay, blank };
})();
