// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// A QR code for a short text, so that the phone of the host can show the others where the page is.
// Written from the standard, ISO/IEC 18004: bytes, error correction level L, versions 1 to 5, which is
// up to 106 bytes. Pure.
const QR = (() => {
  // by version: data codewords, error correction codewords. All of them are in one block.
  const DATA = [19, 34, 55, 80, 108], EC = [7, 10, 15, 20, 26], EXP = [], LOG = [];
  // the field of 256 elements, polynomial x^8 + x^4 + x^3 + x^2 + 1
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = x * 2 ^ (x > 127 ? 285 : 0); }
  const mul = (a, b) => a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0;
  // The n error correction codewords of `data`: the remainder of a division by the product of
  // (x + 2^0) … (x + 2^(n-1)).
  function rs(data, n) {
    let g = [1];
    for (let i = 0; i < n; i++) g = [...g, 0].map((c, k) => c ^ mul(k ? g[k - 1] : 0, EXP[i]));
    const r = new Array(n).fill(0);
    for (const d of data) {
      const f = d ^ r.shift();
      r.push(0);
      for (let k = 0; k < n; k++) r[k] ^= mul(g[k + 1], f);
    }
    return r;
  }
  // The eight masks: a data module at row i, column j is inverted where the value is 0.
  const MASK = [(i, j) => (i + j) % 2, i => i % 2, (i, j) => j % 3, (i, j) => (i + j) % 3, (i, j) => ((i >> 1) + (j / 3 | 0)) % 2,
    (i, j) => i * j % 2 + i * j % 3, (i, j) => (i * j % 2 + i * j % 3) % 2, (i, j) => ((i + j) % 2 + i * j % 3) % 2];
  // { n: modules per side, m: n * n values, 1 = dark, row by row, mask: the mask that was chosen };
  // null when the text is too long. `mask` forces one of the eight.
  function make(text, mask) {
    const bytes = [...new TextEncoder().encode(text)], v = DATA.findIndex(c => c - 2 >= bytes.length);
    if (v < 0) return null;
    const s = 21 + 4 * v, m = new Uint8Array(s * s), fn = new Uint8Array(s * s);
    // The codewords: four bits "bytes", eight bits length, the bytes, four bits zero; padding; correction.
    const all = [bytes.length, ...bytes, 0], cw = all.map((b, i) => ((i ? all[i - 1] : 4) << 4 | b >> 4) & 255);
    for (let i = 0; cw.length < DATA[v]; i++) cw.push(i & 1 ? 17 : 236);
    const code = cw.concat(rs(cw, EC[v])), set = (x, y, d) => { m[y * s + x] = d; fn[y * s + x] = 1; };
    // the three finder patterns with the light line around them
    for (const [fx, fy] of [[0, 0], [s - 7, 0], [0, s - 7]]) for (let y = -1; y < 8; y++) for (let x = -1; x < 8; x++) {
      const X = fx + x, Y = fy + y, d = Math.max(Math.abs(x - 3), Math.abs(y - 3));
      if (X >= 0 && Y >= 0 && X < s && Y < s) set(X, Y, d != 2 && d < 4);
    }
    // the alignment pattern, from version 2 on
    if (v) for (let y = -2; y < 3; y++) for (let x = -2; x < 3; x++) set(s - 7 + x, s - 7 + y, Math.max(Math.abs(x), Math.abs(y)) != 1);
    // the timing lines
    for (let i = 8; i < s - 8; i++) { set(i, 6, i % 2 == 0); set(6, i, i % 2 == 0); }
    // the places of the format information
    for (let i = 0; i < 9; i++) fn[8 * s + i] = fn[i * s + 8] = 1;
    for (let i = 0; i < 8; i++) fn[8 * s + s - 1 - i] = fn[(s - 1 - i) * s + 8] = 1;
    // The data: two columns at a time from the right, up and down in turn; the timing column is skipped.
    for (let x = s - 1, up = 1, k = 0; x > 0; x -= 2, up ^= 1) {
      if (x == 6) x--;
      for (let i = 0; i < s; i++) for (const X of [x, x - 1]) {
        const y = up ? s - 1 - i : i;
        if (!fn[y * s + X]) { m[y * s + X] = k < code.length * 8 && code[k >> 3] >> (7 - (k & 7)) & 1; k++; }
      }
    }
    // Format information for mask k: level L and the mask, ten check bits, a fixed pattern over all.
    const fmt = k => {
      let r = 8 | k;
      for (let i = 0; i < 10; i++) r = r << 1 ^ (r >> 9) * 1335;
      return ((8 | k) << 10 | r) ^ 21522;
    };
    const put = (q, bits) => {
      const b = i => bits >> i & 1, S = (x, y, d) => { q[y * s + x] = d; };
      for (let i = 0; i < 6; i++) S(8, i, b(i));
      S(8, 7, b(6)); S(8, 8, b(7)); S(7, 8, b(8));
      for (let i = 9; i < 15; i++) S(14 - i, 8, b(i));
      for (let i = 0; i < 8; i++) S(s - 1 - i, 8, b(i));
      for (let i = 8; i < 15; i++) S(8, s - 15 + i, b(i));
      S(8, s - 8, 1);
    };
    // How hard a code is to read: long runs, blocks of one colour, patterns that look like a finder,
    // and a share of dark modules far from one half.
    const score = q => {
      let p = 0, dark = 0;
      for (let i = 0; i < s; i++) {
        let r = '', c = '';
        for (let j = 0; j < s; j++) { r += q[i * s + j]; c += q[j * s + i]; }
        for (const l of [r, c]) {
          for (const x of l.match(/0{5,}|1{5,}/g) || []) p += x.length - 2;
          p += 40 * (l.split('10111010000').length + l.split('00001011101').length - 2);
        }
      }
      for (let i = 0; i < s - 1; i++) for (let j = 0; j < s - 1; j++) {
        const a = q[i * s + j];
        p += 3 * (a == q[i * s + j + 1] && a == q[i * s + s + j] && a == q[i * s + s + j + 1]);
      }
      for (const x of q) dark += x;
      return p + 10 * (Math.ceil(Math.abs(dark * 20 - s * s * 10) / (s * s)) - 1);
    };
    let best, low = 1e9;
    for (let k = 0; k < 8; k++) {
      if (mask != null && mask != k) continue;
      const q = m.map((d, i) => fn[i] ? d : d ^ !MASK[k](i / s | 0, i % s));
      put(q, fmt(k));
      const p = score(q);
      if (p < low) { low = p; best = { n: s, m: q, mask: k }; }
    }
    return best;
  }
  return { make };
})();
