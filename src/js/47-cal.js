// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// Calibration with a photo (experimental): a test picture for the panel, and what a photo of that picture
// tells about the front plate and the room. All brightness here is linear light (the photo's gamma is undone).
const Cal = (() => {
  // Marker colours clockwise from the top left. In linear light their hues are a quarter turn apart
  // (red, yellow-green, cyan, violet), so each one owns a quadrant of the hue circle.
  const K = [[217, 0, 0], [158, 217, 0], [0, 186, 186], [158, 0, 217]], L = [...Array(256)].map((_, i) => (i / 255) ** 2.2);
  // The four lit positions along a side of n LEDs: a marker one LED in from each end, a grey dot three LEDs further in.
  const at = (n, i) => [1, 4, n - 5, n - 2][i];
  // The test picture: four markers, twelve single grey dots with dark LEDs around each, and a dark middle.
  const pattern = (W, H) => {
    const p = new Uint8ClampedArray(W * H * 4).map((_, i) => i % 4 > 2 && 255);
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) p.set(i % 3 || j % 3 ? [128, 128, 128] : K[j ? 3 - i / 3 : i / 3], (at(H, j) * W + at(W, i)) * 4);
    return p;
  };
  // Reads a photo of the test picture. blur: light halfway to the next LED against the light at the LED centre.
  // amb: light of the dark middle against a lit centre. turn: 0 as expected; 1 to 3: the marker with that
  // number is at the top left of the photo (quarter turns); 4 to 7: the same, and the picture is mirrored.
  const read = ({ w, d }, W, H) => {
    const X = [0, 0, 0, 0], Y = [...X], N = [...X], T = [[], [], [], []];
    let lit = 0;
    // The markers: strongly coloured light that is not clipped. Each hue quadrant gets its weighted centre.
    for (let i = 0; i < d.length; i += 4) {
      const r = L[d[i]], g = L[d[i + 1]], b = L[d[i + 2]], M = Math.max(r, g, b), s = M - Math.min(r, g, b), q = s - .2;
      lit += M > .2;
      if (M < .95 && q > 0 && s > M / 2) { const k = Math.round(Math.atan2(1.732 * (g - b), 2 * r - g - b) / 1.571) & 3; X[k] += q * (i / 4 % w); Y[k] += q * (i / 4 / w | 0); N[k] += q; }
    }
    // Where each marker is. N then holds x + y, which is smallest for the marker at the top left of the photo.
    N.map((n, k) => N[k] = (X[k] /= n) + (Y[k] /= n));
    // The projective map from LED positions to the photo that takes the four markers to where they were found:
    // a point is a weighted mean of markers 0, 1 and 3, and g and k scale two of the weights so that marker 2 fits.
    const F = A => [A[1] - A[2], A[3] - A[2], A[0] - A[2]], U = F(X), V = F(Y), C = (i, j) => U[i] * V[j] - U[j] * V[i], D = C(0, 1), g = C(2, 1) / D, k = C(0, 2) / D;
    // Light at LED position (x, y): the green channel, which is closest to what the eye calls brightness.
    // Outside the photo there is no number.
    const S = (x, y) => {
      const u = (x - 1) / (W - 3), v = (y - 1) / (H - 3), a = 1 - u - v, b = u * g, c = v * k, P = A => Math.round((A[0] * a + A[1] * b + A[3] * c) / (a + b + c));
      return L[d[(P(Y) * w + P(X)) * 4 + 1]];
    };
    // Samples: the dark middle, and around every grey dot its centre, half an LED and one LED away on four sides.
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
      T[3].push(S(W / 2 - 2 + i, H / 2 - 2 + j));
      if (i % 3 || j % 3) for (let e = 0; e < 4; e++) for (let n = 0; n < 3; n++) T[n].push(S(at(W, i) + (e - 1) % 2 * n / 2, at(H, j) + (e - 2) % 2 * n / 2));
    }
    // Sorted, for the medians; a typed array sorts numbers and puts what is not a number last.
    const Q = T.map(v => Float64Array.from(v).sort()), [m0, mh, m1, a] = Q.map(v => v[v.length >> 1]), l0 = m0 - a, lh = mh - a;
    // The direct ratio, unless the centre is clipped. Then, for a bell-shaped spread, the fall-off from half an
    // LED to a whole one gives the same number; it is kept between the direct ratio, which is now too high, and half of it.
    const p = lh / l0, blur = clamp(m0 > .93 ? Math.max(p / 2, Math.min(p, Math.cbrt(Math.max(0, (m1 - a) / lh)))) : p, 0, 1) || 0;
    // The panel counts as found when every dot centre is clearly brighter than the dark middle.
    const why = lit < d.length / 2e4 ? 'The photo is too dark' : l0 > a / 3 + .01 && Q[0][0] - a > l0 / 3 ? mh > .93 ? 'The photo is overexposed' : '' : 'The panel was not found in the photo';
    return { ok: !why, why, blur, amb: a / (a + (blur ? lh / blur : l0)), turn: (D > 0) * 4 + N.indexOf(Math.min(...N)) };
  };
  // What a dot painter needs, as screen values: glow, how bright a dot's light still is halfway to its neighbours
  // (1 = as bright as the dot), and floor, how bright unlit LEDs are (1 = a white pixel; the grey dots of the
  // test picture give 0.22 of its light). Without a calibration: the usual look of the plate.
  const look = (c, soft) => c ? { glow: c.blur ** .45, floor: Math.max(.04, (c.amb * .22) ** .45) } : { glow: soft ? .8 : .3, floor: .08 };
  return { pattern, read, look };
})();
