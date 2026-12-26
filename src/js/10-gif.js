// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// Minimal GIF89a codec for tiny matrices: global palette + LZW, multi-frame.
// GIF.encode({width, height, frames: [{rgba, delay}], loop}) -> Uint8Array
// GIF.decode(bytes, maxFrames) -> {width, height, total, frames: [{rgba, delay}]}
const GIF = (() => {
  function lzw(idx, minCode) {
    const clear = 1 << minCode, eoi = clear + 1;
    let size = minCode + 1, next = eoi + 1, table = new Map();
    const out = []; let cur = 0, bits = 0;
    const emit = c => { cur |= c << bits; bits += size; while (bits >= 8) { out.push(cur & 255); cur >>>= 8; bits -= 8; } };
    emit(clear);
    let prefix = idx[0];
    for (let i = 1; i < idx.length; i++) {
      const k = idx[i], key = (prefix << 8) | k, hit = table.get(key);
      if (hit !== undefined) { prefix = hit; continue; }
      emit(prefix);
      if (next === 4096) { emit(clear); next = eoi + 1; size = minCode + 1; table = new Map(); }
      else { if (next >= (1 << size)) size++; table.set(key, next++); }
      prefix = k;
    }
    emit(prefix); emit(eoi);
    if (bits > 0) out.push(cur & 255);
    return out;
  }

  // Count the colours of all frames; keep them as they are up to 256, otherwise median-cut.
  function buildPalette(frames, max) {
    const counts = new Map();
    for (const f of frames) for (let i = 0; i < f.length; i += 4) {
      const k = (f[i] << 16) | (f[i + 1] << 8) | f[i + 2];
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const cols = [...counts].map(([k, n]) => ({ k, n, c: [k >> 16, (k >> 8) & 255, k & 255] }));
    const lut = new Map(), pal = [];
    if (cols.length <= max) { cols.forEach((o, i) => { lut.set(o.k, i); pal.push(o.c); }); return { pal, lut, exact: true }; }
    let boxes = [cols];
    while (boxes.length < max) {
      let bi = -1, best = -1, bch = 0;
      boxes.forEach((b, i) => {
        if (b.length < 2) return;
        for (let ch = 0; ch < 3; ch++) {
          let lo = 255, hi = 0;
          for (const o of b) { const v = o.c[ch]; if (v < lo) lo = v; if (v > hi) hi = v; }
          const score = (hi - lo) * Math.sqrt(b.length);
          if (score > best) { best = score; bi = i; bch = ch; }
        }
      });
      if (bi < 0) break;
      const b = boxes[bi].sort((x, y) => x.c[bch] - y.c[bch]);
      const total = b.reduce((s, o) => s + o.n, 0);
      let acc = 0, cut = 1;
      for (let i = 0; i < b.length - 1; i++) { acc += b[i].n; cut = i + 1; if (acc >= total / 2) break; }
      boxes.splice(bi, 1, b.slice(0, cut), b.slice(cut));
    }
    boxes.forEach((b, i) => {
      let r = 0, g = 0, bl = 0, n = 0;
      for (const o of b) { r += o.c[0] * o.n; g += o.c[1] * o.n; bl += o.c[2] * o.n; n += o.n; lut.set(o.k, i); }
      pal.push([Math.round(r / n), Math.round(g / n), Math.round(bl / n)]);
    });
    return { pal, lut, exact: false };
  }

  // frames: [{rgba: Uint8ClampedArray(w*h*4), delay: ms}] -> Uint8Array
  function encode({ width: w, height: h, frames, loop = 0 }) {
    const { pal, lut } = buildPalette(frames.map(f => f.rgba), 256);
    let bits = 1; while ((1 << bits) < pal.length) bits++;
    const out = [];
    const u16 = v => out.push(v & 255, (v >> 8) & 255);
    const str = s => { for (const ch of s) out.push(ch.charCodeAt(0)); };
    str('GIF89a'); u16(w); u16(h); out.push(0x80 | 0x70 | (bits - 1), 0, 0);
    for (let i = 0; i < (1 << bits); i++) { const c = pal[i] || [0, 0, 0]; out.push(c[0], c[1], c[2]); }
    const anim = frames.length > 1;
    // Same structure as the files the firmware's own image tool writes: loop extension even for one frame, disposal 2.
    out.push(0x21, 0xFF, 11); str('NETSCAPE2.0'); out.push(3, 1); u16(loop); out.push(0);
    const minCode = Math.max(2, bits);
    for (const f of frames) {
      out.push(0x21, 0xF9, 4, 0x08); u16(anim ? Math.max(2, Math.round((f.delay || 100) / 10)) : 0); out.push(0, 0);
      out.push(0x2C); u16(0); u16(0); u16(w); u16(h); out.push(0);
      const idx = new Uint8Array(w * h), d = f.rgba;
      for (let i = 0, p = 0; p < idx.length; i += 4, p++) idx[p] = lut.get((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
      out.push(minCode);
      const data = lzw(idx, minCode);
      for (let i = 0; i < data.length; i += 255) {
        const n = Math.min(255, data.length - i); out.push(n);
        for (let j = 0; j < n; j++) out.push(data[i + j]);
      }
      out.push(0);
    }
    out.push(0x3B);
    return new Uint8Array(out);
  }
  // ---- decoder (for importing animations) ----
  // The browser's ImageDecoder only exists on https/localhost, and this page is opened from the
  // device's http address, so GIFs are decoded here: LZW + compositing by disposal method.
  function unlzw(data, minCode, n) {
    const out = new Uint8Array(n), clear = 1 << minCode, eoi = clear + 1;
    const prefix = new Int16Array(4096), suffix = new Uint8Array(4096), stack = new Uint8Array(4097);
    let size = minCode + 1, mask = (1 << size) - 1, avail = eoi + 1, old = -1, first = 0, bits = 0, cur = 0, o = 0, sp = 0, i = 0;
    for (let c = 0; c < clear; c++) suffix[c] = c;
    while (o < n) {
      if (sp === 0) {
        if (bits < size) { if (i >= data.length) break; cur |= data[i++] << bits; bits += 8; continue; }
        let code = cur & mask; cur >>= size; bits -= size;
        if (code > avail || code === eoi) break;
        if (code === clear) { size = minCode + 1; mask = (1 << size) - 1; avail = eoi + 1; old = -1; continue; }
        if (old === -1) { stack[sp++] = suffix[code]; old = code; first = code; continue; }
        const inCode = code;
        if (code === avail) { stack[sp++] = first; code = old; }
        while (code > clear) { stack[sp++] = suffix[code]; code = prefix[code]; }
        first = suffix[code]; stack[sp++] = first;
        if (avail < 4096) {
          prefix[avail] = old; suffix[avail] = first; avail++;
          if ((avail & mask) === 0 && avail < 4096) { size++; mask = (1 << size) - 1; }
        }
        old = inCode;
      }
      out[o++] = stack[--sp];
    }
    return out;
  }
  // Decodes at most maxFrames frames (each a full canvas); the rest are only counted in `total`.
  function decode(buf, maxFrames = 80) {
    const d = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (d[0] !== 71 || d[1] !== 73 || d[2] !== 70) throw new Error('not a GIF');
    let p = 6;
    const u16 = () => { const v = d[p] | (d[p + 1] << 8); p += 2; return v; };
    const skipSub = () => { while (p < d.length && d[p]) p += d[p] + 1; p++; };
    const W = u16(), H = u16(), pk = d[p++]; p += 2;
    let gct = null;
    if (pk & 0x80) { const n = 3 << ((pk & 7) + 1); gct = d.subarray(p, p + n); p += n; }
    // Take fewer frames from large animations so that memory stays bounded.
    maxFrames = Math.max(2, Math.min(maxFrames, Math.floor(60e6 / (W * H * 4))));
    const canvas = new Uint8ClampedArray(W * H * 4), frames = [];
    let gce = { delay: 100, transp: -1, disp: 0 }, total = 0;
    while (p < d.length) {
      const b = d[p++];
      if (b === 0x3B) break;
      if (b === 0x21) {
        if (d[p++] === 0xF9) { const fl = d[p + 1]; gce = { disp: (fl >> 2) & 7, transp: (fl & 1) ? d[p + 4] : -1, delay: (d[p + 2] | (d[p + 3] << 8)) * 10 }; }
        skipSub();
      } else if (b === 0x2C) {
        const x = u16(), y = u16(), w = u16(), h = u16(), fl = d[p++];
        let pal = gct;
        if (fl & 0x80) { const n = 3 << ((fl & 7) + 1); pal = d.subarray(p, p + n); p += n; }
        const minCode = d[p++]; total++;
        if (frames.length >= maxFrames || !pal) { skipSub(); continue; }
        let len = 0; for (let q = p; q < d.length && d[q]; q += d[q] + 1) len += d[q];
        const data = new Uint8Array(len); let o = 0;
        while (p < d.length && d[p]) { data.set(d.subarray(p + 1, p + 1 + d[p]), o); o += d[p]; p += d[p] + 1; }
        p++;
        const idx = unlzw(data, minCode, w * h), keep = gce.disp === 3 ? canvas.slice() : null, rows = [];
        if (fl & 0x40) { for (const [s, st] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let r = s; r < h; r += st) rows.push(r); }
        else for (let r = 0; r < h; r++) rows.push(r);
        for (let i = 0; i < h; i++) {
          const yy = y + rows[i]; if (yy >= H) continue;
          for (let c = 0; c < w; c++) {
            const k = idx[i * w + c]; if (k === gce.transp || x + c >= W) continue;
            const t = (yy * W + x + c) * 4;
            canvas[t] = pal[k * 3]; canvas[t + 1] = pal[k * 3 + 1]; canvas[t + 2] = pal[k * 3 + 2]; canvas[t + 3] = 255;
          }
        }
        frames.push({ rgba: canvas.slice(), delay: gce.delay < 20 ? 100 : gce.delay });
        if (gce.disp === 2) for (let r = y; r < Math.min(H, y + h); r++) canvas.fill(0, (r * W + x) * 4, (r * W + Math.min(W, x + w)) * 4);
        else if (gce.disp === 3) canvas.set(keep);
        gce = { delay: 100, transp: -1, disp: 0 };
      } else break;
    }
    return { width: W, height: H, total, frames };
  }
  return { encode, decode };
})();
