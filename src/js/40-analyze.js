// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// Stage 1, first half: what is in the picture. The background is read from the border. A flat
// background gives an exact subject mask (everything the border colour cannot reach by flooding in).
// Otherwise the subject is whatever looks unlike every border colour, preferring the centre.
const Analyze = (() => {
  // Colour distances are on the scale of dist(): 0 = same colour, 255 = black against white.
  // NEAR   two colours this close count as the same
  // FLAT   share of the border that one colour must cover for a flat background
  // WEAK   on a flat background the subject starts this many times the background's own spread beyond NEAR;
  //        CLEAR: share of it that must be half as far again beyond that, else the contrast is too low to trust
  // HOLLOW share of an enclosed region that must differ from the background for the region to count as filled
  // SAL    distance from every border colour that makes a region salient (after smoothing)
  // PRIOR  how much saliency is taken away towards the corners
  // CORE   share of a pixel's surroundings that must be subject for it to count towards the box
  // SOLID  a region that fills this share of a box as wide or as high as the picture is a layer of a scene
  // AMIN, AMAX  share of the picture a subject may cover; FILL: least share of its box a photo subject fills
  // TINY   longest side, in art pixels, that still counts as pixel art
  // FEW    share of the pixels in the eight fullest histogram bins above which a picture is a flat graphic
  // DARK   mean luma of a subject below which it is dark; LIGHT: luma of a background above which it is light
  const NEAR = 30, FLAT = .7, WEAK = 4, CLEAR = .5, HOLLOW = .2, SAL = 34, PRIOR = .5, CORE = .6, SOLID = .9, AMIN = .004, AMAX = .7,
    FILL = .4, TINY = 64, FEW = .5, DARK = 80, LIGHT = 150;
  let nd;
  // Distance between pixel i of d and pixel j of c (both r, g, b, …).
  const dist = (d, i, c, j = 0) => Math.sqrt(3 * (d[i] - c[j]) ** 2 + 4 * (d[i + 1] - c[j + 1]) ** 2 + 2 * (d[i + 2] - c[j + 2]) ** 2) / 3;
  const luma = (d, i = 0) => .3 * d[i] + .59 * d[i + 1] + .11 * d[i + 2];
  // Both scan directions of a w*h map: [lines, length, line stride, step].
  const axes = (w, h) => [[h, w, w, 1], [w, h, 1, w]];
  const gcd = (a, b) => b ? gcd(b, a % b) : a;
  // Index of the colour in list C that is nearest to pixel i of d; nd is left at its distance.
  function nearest(d, i, C) {
    let b = 0;
    nd = 1e9;
    for (let j = 0; j < C.length; j++) {
      const e = dist(d, i, C[j]);
      if (e < nd) nd = e, b = j;
    }
    return b;
  }
  // Colour histogram, 5 bits per channel; each bin holds [count, sum r, sum g, sum b].
  const hist = () => new Float64Array(131072);
  // Counts the pixels of d: those with m[p] set when a mask is given; `all` also counts alpha 0.
  function add(H, d, m, all) {
    for (let i = 0; i < d.length; i += 4) if ((all || d[i + 3] > 127) && (!m || m[i / 4])) {
      const b = (d[i] >> 3 << 10 | d[i + 1] >> 3 << 5 | d[i + 2] >> 3) * 4;
      H[b]++;
      for (let j = 0; j < 3; j++) H[b + 1 + j] += d[i + j];
    }
    return H;
  }
  // Up to k colours [r, g, b, share] for a histogram, most common first. Starts from the heaviest
  // bin, keeps adding the bin that is served worst, then runs four rounds of k-means.
  // .few is the share of the pixels that lie in the eight fullest bins.
  function pal(H, k) {
    const B = [];
    let C = [], tot = 0, s;
    for (let b = 0; b < H.length; b += 4) if (s = H[b]) B.push([H[b + 1] / s, H[b + 2] / s, H[b + 3] / s, s]), tot += s;
    while (C.length < k) {
      let best, top = 0;
      for (const b of B) {
        nearest(b, 0, C);
        if ((s = nd * nd * b[3]) > top) top = s, best = b;
      }
      if (!best) break;
      C.push(best);
    }
    for (let it = 0; it < 4; it++) {
      const S = C.map(() => [0, 0, 0, 0]);
      for (const b of B) {
        s = S[nearest(b, 0, C)];
        for (let j = 0; j < 3; j++) s[j] += b[j] * b[3];
        s[3] += b[3];
      }
      C = S.map(s => [Math.round(s[0] / s[3]), Math.round(s[1] / s[3]), Math.round(s[2] / s[3]), s[3] / tot]);
    }
    C = tot ? C.sort((a, b) => b[3] - a[3]) : [[0, 0, 0, 1]];
    C.few = Float64Array.from(B, b => b[3]).sort().slice(-8).reduce((a, v) => a + v / tot, 0);
    return C;
  }
  // Box blur of a w*h map in place, radius r.
  function blur(a, w, h, r) {
    for (const [n, m, sn, sm] of axes(w, h)) {
      const P = new Float64Array(m + 1);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < m; j++) P[j + 1] = P[j] + a[i * sn + j * sm];
        for (let j = 0; j < m; j++) {
          const lo = Math.max(0, j - r), hi = Math.min(m, j + r + 1);
          a[i * sn + j * sm] = (P[hi] - P[lo]) / (hi - lo);
        }
      }
    }
  }
  // With ref (the feat of another frame of the same animation) the background, kind and colours are
  // taken from there, and only the subject is looked for again.
  function image(img, ref) {
    const { w, h, d } = img, n = w * h, t = Math.min(w, h) >> 6 || 1, ring = [], sal = new Float32Array(n), mask = new Uint8Array(n).fill(1),
      st = [], cx = new Float64Array(w), cy = new Float64Array(h);
    let K = [], clear = 0, same = 0, spread = 0, cnt = 0, far = 0, clr = 0, f = 0, mean = 0, tot = 0, e;
    for (let p = 0; p < n; p++) if (Math.min(p % w, w - 1 - p % w, p / w | 0, h - 1 - (p / w | 0)) < t) ring.push(p * 4);
    // Border colours: each pixel joins the first group within NEAR, or starts a new one.
    for (const i of ring) {
      if (d[i + 3] < 128) { clear++; continue; }
      e = nearest(d, i, K);
      if (nd > NEAR && K.length < 12) e = K.push([d[i], d[i + 1], d[i + 2], 0, 0, 0, 0]) - 1;
      for (let j = 0; j < 3; j++) K[e][4 + j] += d[i + j];
      K[e][3]++;
    }
    K = K.sort((a, b) => b[3] - a[3]).map(k => [k[4] / k[3], k[5] / k[3], k[6] / k[3]]);
    // A mostly transparent border: the alpha channel alone says what the subject is.
    const bare = clear * 2 > ring.length, bg = ref ? ref.bg : bare ? [0, 0, 0] : K[0].map(Math.round);
    for (const i of ring) if ((e = d[i + 3] < 128 ? 0 : dist(d, i, bg)) <= NEAR) same++, spread += e;
    const bgFlat = ref ? ref.bgFlat : bare ? 1 : same / ring.length, flat = bgFlat >= FLAT, noise = WEAK * spread / (same || 1),
      lim = flat ? NEAR + noise : SAL, C = flat ? [bg] : K;
    // How unlike the background every pixel is.
    for (let p = 0; p < n; p++) if (d[p * 4 + 3] > 127) {
      mean += luma(d, p * 4), tot++;
      nearest(d, p * 4, C);
      sal[p] = bare ? 255 : flat ? nd : nd * (1 - PRIOR * ((2 * (p % w) / w - 1) ** 2 + (2 * (p / w | 0) / h - 1) ** 2) / 2);
    }
    if (!flat) blur(sal, w, h, Math.max(w, h) >> 5 || 1);
    // Background: what can be reached from the border without crossing an unlike pixel.
    const go = p => { if (mask[p] && sal[p] <= lim) mask[p] = 0, st.push(p); };
    for (const i of ring) go(i / 4);
    while (st.length) {
      const p = st.pop(), x = p % w;
      if (x) go(p - 1);
      if (x < w - 1) go(p + 1);
      if (p >= w) go(p - w);
      if (p < n - w) go(p + w);
    }
    for (let p = 0; p < n; p++) if (mask[p]) cnt++, far += sal[p] > lim, clr += sal[p] > lim + noise / 2;
    // Line art: when little of what the lines enclose differs from the background, only the lines are subject.
    if (flat && far < HOLLOW * cnt) for (let p = 0; p < n; p++) mask[p] = sal[p] > lim, cnt = far;
    // Box: around what is left of the mask when thin lines and specks are taken out (all of it if nothing is left).
    const core = Float32Array.from(mask);
    blur(core, w, h, Math.max(w, h) >> 6);
    const proj = t => {
      let k = 0;
      for (let p = 0; p < n; p++) if (mask[p] && core[p] > t) cx[p % w]++, cy[p / w | 0]++, k++;
      return k;
    };
    const span = a => {
      let i = 0, j = a.length - 1;
      while (i < j && !a[i]) i++;
      while (j > i && !a[j]) j--;
      return [i, j - i + 1];
    };
    const fill = proj(CORE) || proj(0);
    let [x, bw] = span(cx), [y, bh] = span(cy), area = cnt / n;
    // A subject covers a sensible share of the picture and is not a solid band from edge to edge. On a flat
    // background most of it stands clear of the background's own variation; elsewhere it is one compact region.
    let found = area > AMIN && area < (flat ? .97 : AMAX) && !((bw == w || bh == h) && fill > SOLID * bw * bh)
      && (flat ? clr > CLEAR * far : fill > FILL * bw * bh);
    const box = () => ({ x, y, w: bw, h: bh });
    // Pixel art in which no subject stands out is all subject, unless it is one flat colour.
    const whole = kind => { if (kind == 'pixel' && !found && (!flat || cnt)) found = true, mask.fill(1), x = y = 0, bw = w, bh = h, area = 1; };
    if (ref) return whole(ref.kind), { ...ref, mask, box: box(), area, found };
    // Kind. In pixel art every run of equal pixels, along rows and columns, is a multiple of one factor f.
    // A flat graphic keeps most of its pixels (of the subject, when there is one) in a few histogram bins.
    const u = new Uint32Array(d.buffer, d.byteOffset, n), P = pal(add(hist(), d, found && mask), 5), colors = P.filter((c, j) => !j || c[3] > .03);
    for (const [a, b, sa, sb] of axes(w, h)) for (let i = 0; i < a; i++) for (let j = 1, run = 1; j <= b; j++)
      if (j < b && u[i * sa + j * sb] == u[i * sa + (j - 1) * sb]) run++;
      else f = gcd(f, run), run = 1;
    const kind = Math.max(w, h) / f <= TINY ? 'pixel' : P.few > FEW ? 'flat' : 'photo';
    whole(kind);
    while (colors.length < 3) colors.push([...colors[0].slice(0, 3), 0]);
    // dark: a dark subject on a light or transparent background, which would vanish when that turns black.
    return {
      bg, bgFlat, mask, box: box(), area, found, colors, mean: mean / (tot || 1), kind, f,
      dark: found && (bare || luma(bg) > LIGHT) && colors.reduce((a, c) => a + luma(c) * c[3], 0) < DARK,
    };
  }
  return { image, dist, luma, nearest, hist, add, pal, FLAT };
})();
