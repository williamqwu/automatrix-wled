// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// Stage 2: tone, background and global brightness for this panel, front plate and power budget.
// One per-pixel transform with four sliders. The automatic candidates are made with the same transform,
// so putting the sliders at cand.p reproduces cand.out exactly.
const Tune = (() => {
  // Slider to factor: brightness and contrast double every 50 steps.
  const F = v => 2 ** (v / 50);
  // Lit pixels in a list of frames; with a mask w only those inside it.
  const lit = (o, w) => {
    let k = 0;
    for (const d of o) for (let i = 0; i < d.length; i += 4) if ((d[i] || d[i + 1] || d[i + 2]) && (!w || w[i >> 2])) k++;
    return k;
  };
  // The transform. The level of a pixel is its strongest channel: that is what the LED shows.
  // Brightness and contrast (pivot 128) move the level and keep the hue. Saturation pulls the weaker
  // channels away from the level, which also makes near-white cheaper. Levels under the cut-off go black.
  // Outside the subject mask the cut-off is cut + cut * cut / 32: a rising cut-off removes the background first
  // and all of it from 76 on. One mask cannot follow a moving subject, so animations ignore it.
  function apply(list, p, m) {
    const fb = F(p.bri), fc = F(p.con), fs = (1 + p.sat / 100) ** 2, c = p.cut, cb = c + c * c / 32;
    if (list[1]) m = 0;
    return list.map(d => {
      const o = new Uint8ClampedArray(d.length);
      for (let i = 0; i < d.length; i += 4) {
        const x = Math.max(d[i], d[i + 1], d[i + 2]), v = clamp(fc * (fb * x - 128) + 128, 0, 255);
        o[i + 3] = 255;
        if (x && v >= (m && !m[i >> 2] ? cb : c)) for (let j = 0; j < 3; j++) o[i + j] = v - (v - d[i + j] * v / x) * fs;
      }
      return o;
    });
  }
  // The global brightness a candidate aims for.
  const want = (ctx, id) => Math.round(128 * (ctx.panel == 'soft' ? .7 : 1) * (ctx.power == 'usbc' ? 1 : .8) * (id == 'eco' ? .5 : 1));
  // Highest brightness up to w that keeps the most expensive frame under the limit.
  function fit(list, ctx, w) {
    let f = list[0], l = -1;
    for (const d of list) {
      const x = Power.led(d, ctx);
      if (x > l) l = x, f = d;
    }
    const bri = Math.max(1, Math.min(w, Power.fit(l, ctx)) | 0);
    return { bri, mA: Power.mA(f, bri, ctx) };
  }
  function run(list, ctx, m) {
    // Pooled statistics by level: pixels, pixels of the subject, chroma.
    const H = new Float64Array(256), HS = new Float64Array(256), Q = new Float64Array(256), T = list.length * list[0].length / 4;
    let top = 0, pk = 1, V, hi = 255, c = 0, w = want(ctx);
    if (list[1]) m = 0;
    for (const d of list) for (let i = 0; i < d.length; i += 4) {
      const x = Math.max(d[i], d[i + 1], d[i + 2]);
      H[x]++;
      Q[x] += x - Math.min(d[i], d[i + 1], d[i + 2]);
      if (m && m[i >> 2]) HS[x]++;
      if (x > top) top = x;
    }
    H[0] = HS[0] = 0;
    // Sum of a[l] from a level up; with z each entry is weighted by its level.
    const sum = (a, from, z) => {
      let s = 0;
      for (let l = from; l < 256; l++) s += a[l] * (z ? l : 1);
      return s;
    };
    const S = H.map((_, l) => {
      let s = 0;
      for (let k = l - 4; k < l + 5; k++) s += H[k] || 0;
      return s;
    });
    // Dark cut-off: walk up from the peak of the dark cluster to its foot, the valley V. The cluster is
    // cut when it holds more than 5 % of the lit pixels and either lies in the background (9 in 10 of
    // its pixels are outside the mask) or is too dark to show anyway and leaves a fifth of the picture.
    for (let l = 2; l < 85; l++) if (S[l] > S[pk]) pk = l;
    for (V = pk; V < 128 && S[V] > S[pk] / 10; V++);
    const N = sum(H, 0), Ns = sum(HS, 0);
    let n = sum(H, V), lo = 0, bg = Ns && Ns - sum(HS, V) <= (N - n) / 10;
    if (V > 127 || N - n <= N / 20 || !(bg || n >= N / 5 && V * 255 < 72 * top)) V = 0, n = N;
    // Range: at most 1 % of the content may clip at the top. The low end is the 5th percentile of the
    // whole picture, so a picture with black in it (lo = 0) already uses the range.
    if (T - n < T / 20) lo = 1;
    for (; hi > 1 && c + H[hi] < n / 100;) c += H[hi--];
    for (c = T - n; lo && lo < hi && c + H[lo] < T / 20;) c += H[lo++];
    // The top of the content goes to 255. A picture that sits on a bright pedestal is stretched down
    // towards level 96, by a slope of at most 1.6 times the plain gain. Flat content is left alone.
    const g = 255 / hi, sb = sum(Q, V) / sum(H, V, 1),
      s = hi - lo < hi / 16 ? g : Math.min((255 - Math.min(lo * g, 96)) / (hi - lo), 1.6 * g),
      con = Math.max(0, Math.round(50 * Math.log2((s * hi - 127) / 128))),
      // Saturation slider that lifts the mean towards 0.6, by a factor of at most x.
      lift = x => sb ? Math.round(100 * (Math.sqrt(clamp(.6 / sb, 1, x)) - 1)) : 0,
      // Where a contrast and brightness put a level.
      L = (p, x) => F(p.con) * (F(p.bri) * x - 128) + 128,
      // Sliders for a contrast: brightness puts the top of the content at level t, the cut-off sits at
      // the valley (at least x). For a cluster in the background it is the smaller value whose
      // background cut-off is the valley.
      P = (con, x, t) => {
        const p = { bri: clamp(Math.floor(50 * Math.log2(((t - 128) / F(con) + 128) / hi)), -100, 100), con, sat }, v = Math.max(0, L(p, V));
        p.cut = clamp(Math.max(bg ? Math.ceil(16 * (Math.sqrt(1 + v / 8) - 1)) : Math.floor(v), x), 0, 120);
        return p;
      },
      ms = Ns ? m : 0,
      mk = (id, p, w) => {
        let o = apply(list, p, m), f = fit(o, ctx, w), k = lit(o, ms), b;
        // Too dark within the budget: the background goes first. Raise the cut-off until no background
        // is left (without a mask: until the brightness is reasonable) while 60 % of the subject stays
        // (without a mask: of the lit pixels). Keep that only when it buys brightness.
        if (f.bri < w / 3 && (!ms || lit(o) > k)) {
          for (let c = p.cut; (c += 8) <= 120;) {
            const q = { ...p, cut: c }, o2 = apply(list, q, m), k2 = lit(o2, ms);
            if (k2 < .6 * k) break;
            b = [q, o2, fit(o2, ctx, w)];
            if (ms ? k2 == lit(o2) : b[2].bri >= w / 3) break;
          }
          if (b && b[2].bri >= 1.4 * f.bri) [p, o, f] = b;
        }
        return { id, out: o, p, ...f, lit: lit([o[0]]) };
      };
    // Pale colours get a modest lift, more the more colour there is. A picture that is too dark within
    // the budget is pulled further towards its colour, which costs less than near-white.
    let sat = lift(1 + 8 * sb), p0 = P(con, 0, 255);
    if (fit(apply(list, p0, m), ctx, w).bri < w / 3) sat = lift(3), p0 = P(con, 0, 255);
    // hi keeps the top where std has it and pushes everything below further down. eco runs at about
    // half the brightness; levels whose strongest channel would then get less than 2 of 255 PWM steps
    // do not light properly and are cut as well.
    const std = mk('std', p0, w), x = Math.max(std.p.cut, p0.cut + 16), G = Power.lut(ctx.gamma), we = Math.min(want(ctx, 'eco'), std.bri * .6);
    for (c = x; c < 120 && G[c] * we < 510; c++);
    return [std, mk('hi', P(con + 30, Math.max(x, 40), Math.min(255, L(p0, hi))), w), mk('eco', { ...std.p, cut: Math.min(c, 120) }, we)];
  }
  return { run, apply, fit, want };
})();
