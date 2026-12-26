// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// Stage 1, second half: crop and reduce to W×H in five styles, and say which style to show first.
// A cell that covers subject and background averages to a colour that is neither. So the crop is tight,
// a flat background is cut to black before reducing, and all styles but `faithful` give a cell the
// colour most of its pixels agree on instead of their mean.
const Reduce = (() => {
  const STYLES = ['faithful', 'pixel', 'poster', 'silhouette', 'blocks'];
  // MARGIN  empty frame around the subject, as a share of its size (one cell on each side at 16)
  // SHARP   strength of the sharpening in `faithful`
  // COVER   share of a cell the subject must cover to own it; SIL: the same for `silhouette`
  // LINE    mean cover of the cells the subject touches below which it counts as thin lines
  // MIX     mean distance of a cell's pixels from the colour the cell is given that makes the cell mixed
  // DIM     what `poster` leaves of a background that is not flat
  // SIG     colours this close are smoothed together in `poster`; SAT: its saturation gain
  // SEPN    mean distance between subject cells and the background that counts as fully apart
  // M_HI    share of mixed cells in `faithful` above which `poster` goes first; CLEAN: below this a photo keeps `faithful`
  // S_LO    separation in `faithful` below which `silhouette` goes first
  const MARGIN = 1 / 7, SHARP = .3, COVER = .5, SIL = .4, LINE = .6, MIX = 24, DIM = .35, SIG = 40, SAT = 1.4, SEPN = 90, M_HI = .3,
    CLEAN = .12, S_LO = .65;
  // Orders of preference (indices into STYLES) for: no subject, low separation, mixed, clean photo, anything else.
  const ORDER = { nosubject: '42103', lowsep: '32104', mix: '23104', photo: '01234', flat: '10234' };
  const { dist, luma, nearest, hist, add, pal } = Analyze;
  // A flat background is cut to black.
  const cuts = f => f.found && f.bgFlat >= Analyze.FLAT;
  // Default crop. `img` may be the list of frames of an animation: then the crop holds the subject of every frame.
  function crop(img, feat, ctx) {
    let b = feat.box, f = 1, s;
    if (img.length) {
      const B = img.map(m => Analyze.image(m, feat)).filter(g => g.found).map(g => g.box).concat(b),
        lo = k => Math.min(...B.map(b => b[k])), hi = (k, l) => Math.max(...B.map(b => b[k] + b[l]));
      b = { x: lo('x'), y: lo('y'), w: hi('x', 'w') - lo('x'), h: hi('y', 'h') - lo('y') };
      img = img[0];
    }
    const { w, h } = img, W = ctx.W, px = feat.kind == 'pixel', keep = px || !cuts(feat);
    if (!feat.found) return s = Math.min(w, h), { x: w - s >> 1, y: h - s >> 1, s };
    // Pixel art keeps a whole number of art pixels per cell, or of cells per art pixel when it is smaller
    // than the matrix; f becomes the step that keeps the two grids aligned. Other pictures get a margin, a
    // wider one when the background stays in view; such a crop does not reach outside the picture.
    if (px) f = feat.f, s = Math.max(b.w, b.h) / f, s = s > W ? Math.ceil(s / W) * f : f / (W / s | 0), f = Math.min(f, s), s *= W;
    else s = Math.max(b.w, b.h) * (1 + MARGIN), s = keep ? Math.min(s * (1 + MARGIN), w, h) : s;
    const at = (c, lim) => {
      const v = Math.round((c - s / 2) / f) * f;
      return keep && lim >= s ? Math.max(0, Math.min(lim - s, v)) : v;
    };
    return { x: at(b.x + b.w / 2, w), y: at(b.y + b.h / 2, h), s };
  }
  // Calls fn(cell, offset in T.d) for each of the q*q sub-pixels of every cell of a grid T = {W, H, q, d}.
  function cells(T, fn) {
    const { W, H, q } = T;
    for (let c = 0; c < W * H; c++) for (let v = 0; v < q; v++) for (let u = 0; u < q; u++)
      fn(c, (((c / W | 0) * q + v) * W * q + c % W * q + u) * 4);
  }
  // Resample the crop to q*q sub-pixels per cell. Alpha 255 marks the subject. With a flat background
  // (cut) everything else is black. A dark subject on a light background would then vanish, so its
  // lightness is mirrored: black lettering on white comes out white on black.
  function prep(img, feat, ctx, c, cut, dim) {
    const { W, H } = ctx, s = img.d;
    let q = 1;
    while (q < 16 && q * W < c.s) q *= 2;
    const n = W * q, d = new Uint8ClampedArray(n * H * q * 4);
    for (let o = 0; o < d.length; o += 4) {
      const x = Math.floor(c.x + (o / 4 % n + .5) * c.s / n), y = Math.floor(c.y + ((o / 4 / n | 0) + .5) * c.s / n), i = (y * img.w + x) * 4,
        inside = x >= 0 && y >= 0 && x < img.w && y < img.h && s[i + 3] > 127,
        sub = inside && (cut || feat.found ? feat.mask[i / 4] : luma(s, i) > feat.mean),
        k = sub && cut && feat.dark ? 255 - 2 * luma(s, i) : 0;
      if (sub || !cut) for (let j = 0; j < 3; j++) d[o + j] = (inside ? s[i + j] : feat.bg[j]) + k;
      d[o + 3] = sub * 255;
    }
    return { W, H, q, d, cut, dim };
  }
  // Per cell: mean colour, share covered by the subject, mean distance of its sub-pixels from the mean.
  // thin: below 1 when the subject is made of lines thinner than a cell; the cover a cell needs shrinks
  // by this factor, so that such lines are not lost.
  function stats(T) {
    const N = T.W * T.H, qq = T.q * T.q, avg = new Float32Array(N * 3), cov = new Float32Array(N), dev = new Float32Array(N);
    let a = 0, k = 0;
    cells(T, (c, i) => {
      for (let j = 0; j < 3; j++) avg[c * 3 + j] += T.d[i + j] / qq;
      cov[c] += T.d[i + 3] / 255 / qq;
    });
    cells(T, (c, i) => { dev[c] += dist(T.d, i, avg, c * 3) / qq; });
    for (const v of cov) if (v > .05) a += v, k++;
    return { avg, cov, dev, thin: Math.min(1, a / k / LINE) };
  }
  const share = (N, fn) => {
    let k = 0;
    for (let c = 0; c < N; c++) if (fn(c)) k++;
    return k / N;
  };
  const owns = (S, t) => Uint8Array.from(S.cov, v => v >= t * S.thin);
  const blank = N => {
    const d = new Uint8ClampedArray(N * 4);
    for (let c = 0; c < N; c++) d[c * 4 + 3] = 255;
    return d;
  };
  // Area average, then a light sharpening against the four neighbours.
  function faithful(T, S, sharp) {
    const { W, H } = T, N = W * H, d = blank(N), a = S.avg;
    a.forEach((v, i) => {
      const c = i / 3 | 0, x = c % W;
      let s = 0;
      for (const [o, ok] of [[-3, x], [3, x < W - 1], [-3 * W, c >= W], [3 * W, c < N - W]]) s += ok ? a[i + o] : v;
      d[c * 4 + i % 3] = v + sharp * (v - s / 4);
    });
    return { d, m: owns(S, T.cut ? .2 : COVER), mixed: share(N, c => S.dev[c] > MIX) };
  }
  // Each cell takes the palette colour most of its sub-pixels are nearest to (`pixel`, and `poster` on the smoothed grid).
  function major(T, P, S) {
    const { W, H, q, d, cut } = T, N = W * H, k = P.length, cnt = new Uint16Array(N * k), out = blank(N), m = owns(S, COVER), dev = new Float32Array(N);
    cells(T, (c, i) => { if (!cut || d[i + 3]) cnt[c * k + nearest(d, i, P)]++; });
    for (let c = 0; c < N; c++) if (!cut || m[c]) {
      let b = 0;
      for (let j = 1; j < k; j++) if (cnt[c * k + j] > cnt[c * k + b]) b = j;
      out.set(P[b], c * 4);
      out[c * 4 + 3] = 255;
    }
    cells(T, (c, i) => { dev[c] += dist(d, i, out, c * 4); });
    return { d: out, m, mixed: share(N, c => dev[c] > MIX * q * q) };
  }
  // The grid for `poster`: 4*4 sub-pixels per cell (fewer for small sources), smoothed within regions
  // of similar colour, more saturated. What is not subject is black (cut) or dimmed.
  function soft(T) {
    const { W, H, cut } = T, q = Math.min(T.q, 4), f = T.q / q, n = W * q, a = new Float32Array(n * H * q * 4), d = new Uint8ClampedArray(a.length);
    cells({ W: n, H: H * q, q: f, d: T.d }, (c, i) => { for (let j = 0; j < 4; j++) a[c * 4 + j] += T.d[i + j]; });
    for (let i = 0; i < a.length; i += 4) {
      const on = a[i + 3] >= 127.5 * f * f, k = (cut ? a[i + 3] / 255 || 1 : f * f) / (on || T.dim);
      for (let j = 0; j < 3; j++) a[i + j] /= k;
      a[i + 3] = on;
    }
    for (let it = 0; it < 2; it++) {
      const s = a.slice();
      for (let i = 0; i < s.length; i += 4) if (!cut || s[i + 3]) {
        const t = [0, 0, 0, 0], x = i / 4 % n;
        for (let v = -2; v < 3; v++) for (let u = -2; u < 3; u++) {
          const o = i + (v * n + u) * 4;
          if (x + u >= 0 && x + u < n && s[o] >= 0 && (!cut || s[o + 3]) && dist(s, i, s, o) < SIG) {
            for (let j = 0; j < 3; j++) t[j] += s[o + j];
            t[3]++;
          }
        }
        for (let j = 0; j < 3; j++) a[i + j] = t[j] / t[3];
      }
    }
    for (let i = 0; i < a.length; i += 4) {
      const l = luma(a, i);
      for (let j = 0; j < 3; j++) d[i + j] = l + (a[i + j] - l) * SAT;
      d[i + 3] = a[i + 3] * 255;
    }
    return { W, H, q, d, cut };
  }
  // The shape of the subject in its one or two main colours at full strength, on black.
  function silhouette(T, S, cols) {
    const N = T.W * T.H, d = blank(N), m = owns(S, SIL);
    const lift = (c, dark) => {
      const x = Math.max(c[0], c[1], c[2]);
      return x < 60 ? dark : c.map(v => v * 255 / x);
    };
    const A = lift(cols[0], [255, 255, 255]), B = cols[1][3] > .12 && dist(cols[0], 0, cols[1]) > 60 && lift(cols[1], [0, 0, 0]);
    for (let c = 0; c < N; c++) if (m[c]) {
      const v = [0, 1, 2].map(j => S.avg[c * 3 + j] / (T.cut ? S.cov[c] : 1));
      d.set(B && dist(v, 0, cols[1]) < dist(v, 0, cols[0]) ? B : A, c * 4);
      d[c * 4 + 3] = 255;
    }
    return { d, m, mixed: share(N, c => S.cov[c] > .15 && S.cov[c] < .85) };
  }
  // No attempt at a likeness: the main colours as a soft gradient, laid out along the direction in
  // which they are spread in the picture, each with a band as wide as its share.
  function blocks(T, P) {
    const { W, H, q, d, cut } = T, n = W * q, N = W * H, out = blank(N);
    let L = P.map(c => ({ c, n: 0, x: 0, y: 0 })), acc = 0;
    for (let i = 0; i < d.length; i += 4) if (!cut || d[i + 3]) {
      const s = L[nearest(d, i, P)];
      s.n++, s.x += i / 4 % n, s.y += i / 4 / n | 0;
    }
    // A single colour fades into a darker shade of itself.
    L = L.filter(s => s.n)[1] ? L.filter(s => s.n) : [L[0], { ...L[0], c: L[0].c.map(v => v * .3), x: 1e9, y: 1e9 }];
    const sp = k => Math.max(...L.map(s => s[k] / s.n)) - Math.min(...L.map(s => s[k] / s.n)), k = sp('x') > sp('y') ? 'x' : 'y';
    L.sort((a, b) => a[k] / a.n - b[k] / b.n);
    for (const s of L) s.t = acc + s.n / 2, acc += s.n;
    for (let c = 0; c < N; c++) {
      const t = ((k == 'x' ? c % W : c / W | 0) + .5) / (k == 'x' ? W : H) * acc;
      let j = 0;
      while (L[j + 2] && t > L[j + 1].t) j++;
      const a = L[j], b = L[j + 1], u = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t)));
      for (let i = 0; i < 3; i++) out[c * 4 + i] = a.c[i] + (b.c[i] - a.c[i]) * u;
    }
    return { d: out, m: new Uint8Array(N).fill(1), mixed: 0 };
  }
  // Mean distance of the subject cells from the mean background cell, 0..1.
  function sep(d, m) {
    const b = [0, 0, 0];
    let nb = 0, ns = 0, s = 0;
    m.forEach((v, c) => { if (!v) nb++, b.forEach((_, j) => b[j] += d[c * 4 + j] / m.length); });
    m.forEach((v, c) => { if (v) ns++, s += dist(d, c * 4, b.map(v => v * m.length / nb)); });
    return nb && ns ? Math.min(1, s / ns / SEPN) : m[0];
  }
  // The given styles for every frame, with one crop and one set of palettes. `feat` belongs to the
  // first frame; it decides for all frames whether the background is cut, and the colours.
  function go(imgs, feat, ctx, c, styles) {
    const cut = cuts(feat), px = feat.kind == 'pixel', ok = feat.found,
      T = imgs.map(m => prep(m, imgs[1] ? Analyze.image(m, feat) : feat, ctx, c, cut, cut ? 0 : ok && !imgs[1] ? DIM : 1)), G = T.map(soft),
      P = (L, k) => pal(L.reduce((H, t) => add(H, t.d, 0, !cut), hist()), k), P8 = P(T, px ? 16 : 8), P5 = P(G, 5),
      cols = feat.colors.map(c => cut && feat.dark ? c.map((v, j) => j < 3 ? v + 255 - 2 * luma(c) : v) : c);
    return T.map((t, j) => {
      const S = stats(t), o = {};
      for (const s of styles) {
        const r = o[s] = s == 'faithful' ? faithful(t, S, px ? 0 : SHARP) : s == 'pixel' ? major(t, P8, S) : s == 'poster' ? major(G[j], P5, S)
          : s == 'silhouette' ? silhouette(t, S, cols) : blocks(G[j], P5);
        // Without a subject nothing may be dropped as background later.
        if (!ok && s != 'silhouette') r.m.fill(1);
        r.sep = ok && s != 'blocks' ? sep(r.d, r.m) : 0;
      }
      return o;
    });
  }
  function run(img, feat, ctx, c) {
    c = c || crop(img, feat, ctx);
    const out = go([img], feat, ctx, c, STYLES)[0], a = out.faithful, note = !feat.found ? 'nosubject' : a.sep < S_LO ? 'lowsep' : '',
      order = [...ORDER[note || (feat.kind != 'photo' ? 'flat' : a.mixed > M_HI ? 'mix' : a.mixed < CLEAN ? 'photo' : 'flat')]].map(i => STYLES[i]);
    if (ctx.panel == 'soft') order.sort((a, b) => (b == 'blocks') - (a == 'blocks'));
    return { crop: c, out, order, note };
  }
  const one = (img, feat, ctx, c, style) => go([img], feat, ctx, c, [style])[0][style];
  const frames = (imgs, feat, ctx, c, style) => go(imgs, feat, ctx, c, [style]).map(o => o[style].d);
  return { STYLES, crop, run, one, frames };
})();
