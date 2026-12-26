// @load 00-util.js 10-gif.js 40-analyze.js 41-reduce.js
// Stage 1 on the generated test pictures (tools/make_test_images.py): invariants as assertions, and a
// contact sheet in tests/out/ for the part only eyes can judge.
const CTX = { W: 16, H: 16, n: 256, panel: 'grid', power: 'usbc', limit: 850, ledma: 55, gamma: 2.2, base: 376, budget: 474 };
const PNG = Object.keys(__FILES).filter(n => n.endsWith('.png')).sort();
const cat = n => n.split('_')[0];
const of = (...cats) => PNG.filter(n => cats.includes(cat(n)));
// Pictures whose background is one flat colour.
const FLATBG = PNG.filter(n => ['icon', 'logo', 'text', 'pixel'].includes(cat(n)) || /avatar_(cat|robot|girl)|bottle/.test(n));
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
// The work image as the interface makes it: longer side at most 256, small sources untouched.
async function work(name) {
  const im = await img(name), m = Math.max(im.w, im.h);
  if (m <= 256) return im;
  const w = Math.round(im.w * 256 / m), h = Math.round(im.h * 256 / m), a = canvas(im.w, im.h), x = canvas(w, h).getContext('2d');
  a.getContext('2d').putImageData(new ImageData(im.d, im.w, im.h), 0, 0);
  x.imageSmoothingQuality = 'high';
  x.drawImage(a, 0, 0, w, h);
  return { w, h, d: x.getImageData(0, 0, w, h).data };
}
async function frames(name) {
  const g = GIF.decode(new Uint8Array(await (await blob(name)).arrayBuffer()));
  return g.frames.map(f => ({ w: g.width, h: g.height, d: f.rgba }));
}
const cache = {};
async function get(name) {
  if (!cache[name]) {
    const im = await work(name), feat = Analyze.image(im);
    cache[name] = { im, feat, res: Reduce.run(im, feat, CTX, Reduce.crop(im, feat, CTX)) };
  }
  return cache[name];
}
const lit = (d, c) => Math.max(d[c * 4], d[c * 4 + 1], d[c * 4 + 2]) > 16;
const count = (d, fn) => { let k = 0; for (let c = 0; c < d.length / 4; c++) if (fn(c)) k++; return k; };
const hex = (d, c) => [d[c * 4], d[c * 4 + 1], d[c * 4 + 2]].join(',');
const colours = d => { const s = new Set(); for (let c = 0; c < d.length / 4; c++) if (lit(d, c)) s.add(hex(d, c)); return s; };

test('every picture: sizes, alpha, ranges, order', async () => {
  for (const n of PNG) {
    const { im, feat, res } = await get(n);
    eq(feat.mask.length, im.w * im.h, n);
    ok(feat.colors.length >= 3 && feat.colors.length <= 5, n + ' colours ' + feat.colors.length);
    ok(feat.bgFlat >= 0 && feat.bgFlat <= 1 && feat.area >= 0 && feat.area <= 1, n);
    eq([...res.order].sort(), [...Reduce.STYLES].sort(), n);
    ok(['', 'nosubject', 'lowsep'].includes(res.note), n);
    ok(res.crop.s > 0 && isFinite(res.crop.x + res.crop.y), n);
    for (const s of Reduce.STYLES) {
      const o = res.out[s];
      ok(o.d instanceof Uint8ClampedArray && o.d.length == 1024, n + ' ' + s + ' d');
      ok(o.m instanceof Uint8Array && o.m.length == 256 && o.m.every(v => v < 2), n + ' ' + s + ' m');
      eq(count(o.d, c => o.d[c * 4 + 3] != 255), 0, n + ' ' + s + ' alpha');
      ok(o.mixed >= 0 && o.mixed <= 1 && o.sep >= 0 && o.sep <= 1, n + ' ' + s + ' mixed/sep');
    }
  }
});

test('kinds: pixel art, flat graphics, photographs', async () => {
  for (const n of PNG) {
    const k = (await get(n)).feat.kind, c = cat(n);
    if (c == 'pixel') eq(k, 'pixel', n);
    else if (c == 'photo' || c == 'scene') eq(k, 'photo', n);
    else if (n != 'avatar_bear_gradient.png') eq(k, 'flat', n);
  }
});

test('a flat background is found and becomes black; the subject fills the frame', async () => {
  for (const n of FLATBG) {
    const { feat, res } = await get(n);
    ok(feat.found && feat.bgFlat >= .7, n + ' flat ' + feat.bgFlat.toFixed(2));
    for (const s of ['pixel', 'poster', 'silhouette']) {
      const o = res.out[s];
      eq(count(o.d, c => !o.m[c] && lit(o.d, c)), 0, n + ' ' + s + ': lit background cells');
    }
    const f = res.out.faithful;
    eq(count(f.d, c => !f.m[c] && Math.max(f.d[c * 4], f.d[c * 4 + 1], f.d[c * 4 + 2]) > 80), 0, n + ' faithful: bright background cells');
    if (cat(n) == 'pixel') continue;
    const p = res.out.pixel;
    let x0 = 16, x1 = 0, y0 = 16, y1 = 0;
    for (let c = 0; c < 256; c++) if (p.m[c]) x0 = Math.min(x0, c % 16), x1 = Math.max(x1, c % 16), y0 = Math.min(y0, c >> 4), y1 = Math.max(y1, c >> 4);
    const span = Math.max(x1 - x0, y1 - y0) + 1;
    ok(span >= 12 && span <= 16, n + ' subject spans ' + span + ' cells');
  }
});

test('a white background leaves few lit pixels outside the subject', async () => {
  for (const n of PNG.filter(n => /white/.test(n))) {
    const { feat, res } = await get(n);
    ok(Math.min(...feat.bg) > 230, n + ' bg ' + feat.bg);
    for (const s of ['faithful', 'pixel', 'poster', 'silhouette']) {
      const o = res.out[s], out = count(o.d, c => !o.m[c] && lit(o.d, c)), on = count(o.d, c => lit(o.d, c));
      ok(out <= (s == 'faithful' ? 40 : 0), n + ' ' + s + ': ' + out + ' lit cells outside the subject');
      ok(on < 200, n + ' ' + s + ': ' + on + ' lit cells');
    }
  }
  // the heart is red: no white may be left anywhere
  const h = (await get('icon_heart_white.png')).res.out;
  for (const s of ['faithful', 'pixel', 'poster', 'silhouette']) eq(count(h[s].d, c => Math.min(h[s].d[c * 4], h[s].d[c * 4 + 1], h[s].d[c * 4 + 2]) > 150), 0, s);
});

test('a dark subject on a light background stays visible', async () => {
  for (const n of ['icon_note_white.png', 'text_ok_white.png', 'icon_home_alpha.png', 'icon_check_thin.png']) {
    const { res } = await get(n);
    for (const s of ['faithful', 'pixel', 'poster', 'silhouette']) ok(count(res.out[s].d, c => lit(res.out[s].d, c)) > 25, n + ' ' + s);
    ok(res.out.pixel.sep > .5, n + ' sep ' + res.out.pixel.sep);
  }
});

test('pixel art is preserved exactly', async () => {
  for (const [n, f] of [['pixel_mushroom16.png', 1], ['pixel_heart_x8.png', 8], ['pixel_key_alpha16.png', 1]]) {
    const { im, feat, res } = await get(n);
    eq(feat.kind, 'pixel', n);
    eq(res.crop, { x: 0, y: 0, s: 16 * f }, n);
    const want = new Uint8ClampedArray(1024);
    for (let c = 0; c < 256; c++) {
      const i = ((c >> 4) * f * im.w + (c % 16) * f) * 4, on = im.d[i + 3] > 127;
      for (let j = 0; j < 3; j++) want[c * 4 + j] = on ? im.d[i + j] : 0;
      want[c * 4 + 3] = 255;
    }
    eq(Array.from(res.out.faithful.d), Array.from(want), n + ' faithful');
    eq(Array.from(res.out.pixel.d), Array.from(want), n + ' pixel');
    ok(['pixel', 'faithful'].includes(res.order[0]), n + ' default ' + res.order[0]);
  }
  // 32x32: two art pixels per cell, flat background gone, only colours of the original
  const { im, res } = await get('pixel_ghost32.png');
  eq(res.crop, { x: 0, y: 0, s: 32 });
  const src = colours(im.d);
  for (const c of colours(res.out.pixel.d)) ok(src.has(c), 'new colour ' + c);
  eq(hex(res.out.pixel.d, 0), '0,0,0');
  ok(count(res.out.pixel.d, c => lit(res.out.pixel.d, c)) > 100);
});

test('small pixel art is enlarged by a whole factor; a picture of four flat blocks fills the panel', async () => {
  const mk = (w, h, fn) => { const d = new Uint8ClampedArray(w * h * 4); for (let p = 0; p < w * h; p++) d.set(fn(p % w, p / w | 0), p * 4); return { w, h, d }; };
  // an 8x8 plus sign on a transparent background: every art pixel becomes 2x2 cells
  const plus = mk(8, 8, (x, y) => (x >> 1) == 1 || (y >> 1) == 1 || (x == 6 && y == 6) ? [255, 40, 0, 255] : [0, 0, 0, 0]), f = Analyze.image(plus), r = Reduce.run(plus, f, CTX);
  eq([f.kind, f.found, f.f], ['pixel', true, 1]);
  eq(r.crop, { x: 0, y: 0, s: 8 });
  for (const s of ['faithful', 'pixel']) for (let c = 0; c < 256; c++) {
    const i = ((c >> 5) * 8 + (c % 16 >> 1)) * 4;
    eq(hex(r.out[s].d, c), plus.d[i + 3] ? '255,40,0' : '0,0,0', `plus ${s} cell ${c}`);
  }
  // the same sprite somewhere in a larger canvas
  const far = mk(40, 24, (x, y) => x >= 21 && x < 29 && y >= 9 && y < 17 ? plus.d.slice(((y - 9) * 8 + x - 21) * 4, ((y - 9) * 8 + x - 21) * 4 + 4) : [0, 0, 0, 0]), f2 = Analyze.image(far), r2 = Reduce.run(far, f2, CTX);
  eq(r2.crop, { x: 21, y: 9, s: 8 });
  eq([...r2.out.pixel.d], [...r.out.pixel.d]);
  // four flat quadrants, 256x256: nothing is background, each quadrant gets 8x8 cells
  const Q = [[230, 30, 40, 255], [30, 160, 60, 255], [40, 80, 220, 255], [250, 200, 0, 255]], quad = mk(256, 256, (x, y) => Q[(x >> 7) + (y >> 7) * 2]), f3 = Analyze.image(quad), r3 = Reduce.run(quad, f3, CTX);
  eq([f3.kind, f3.found, f3.f, r3.note, r3.order[0]], ['pixel', true, 128, '', 'pixel']);
  eq(r3.crop, { x: 0, y: 0, s: 256 });
  for (const s of ['faithful', 'pixel']) for (let c = 0; c < 256; c++) eq(hex(r3.out[s].d, c), Q[(c % 16 >> 3) + (c >> 7) * 2].slice(0, 3).join(), `quad ${s} cell ${c}`);
  // one flat colour
  const one = mk(100, 60, () => [10, 200, 180, 255]), f4 = Analyze.image(one), r4 = Reduce.run(one, f4, CTX);
  for (const s of Reduce.STYLES) ok(r4.out[s].d.every(v => v == v), 'flat colour ' + s);
  eq(hex(r4.out.pixel.d, 136), '10,200,180');
});

test('odd inputs and other matrix sizes: still a complete, finite answer', async () => {
  const mk = (w, h, fn) => { const d = new Uint8ClampedArray(w * h * 4); for (let p = 0; p < w * h; p++) d.set(fn(p % w, p / w | 0, p), p * 4); return { w, h, d }; };
  const odd = {
    'one pixel': mk(1, 1, () => [200, 10, 10, 255]), 'empty': mk(20, 20, () => [0, 0, 0, 0]), 'black': mk(64, 48, () => [0, 0, 0, 255]), 'white': mk(300, 200, () => [255, 255, 255, 255]),
    'thin': mk(200, 3, x => [x, 255 - x, 90, 255]), 'tall': mk(2, 150, (x, y) => [y, y, 40, 255]), 'half clear': mk(90, 90, (x, y, p) => [250, 120, 0, x > 44 ? 255 : 0]),
    'dither': mk(128, 128, (x, y) => (x + y) & 1 ? [255, 255, 255, 255] : [0, 0, 0, 255]), 'dot': mk(256, 256, (x, y) => x == 100 && y == 80 ? [255, 0, 0, 255] : [255, 255, 255, 255]),
    'photo': await work('photo_duck.png'), 'icon': await work('icon_note_white.png'), 'wide': await work('logo_bars_black.png'),
  };
  for (const [name, im] of Object.entries(odd)) for (const [W, H] of [[16, 16], [8, 8], [32, 8], [8, 32], [64, 64], [1, 1]]) {
    const ctx = { ...CTX, W, H, n: W * H }, what = `${name} on ${W}x${H}`, f = Analyze.image(im), r = Reduce.run(im, f, ctx);
    ok(f.mask.length == im.w * im.h && f.colors.length >= 3 && f.colors.length <= 5 && f.mean >= 0 && f.mean <= 255 && f.area >= 0 && f.area <= 1 && f.bgFlat >= 0 && f.bgFlat <= 1, what + ' feat');
    ok(f.colors.flat().every(v => v >= 0 && v <= 255) && f.bg.every(v => v >= 0 && v <= 255), what + ' colours');
    ok([r.crop.x, r.crop.y, r.crop.s].every(Number.isFinite) && r.crop.s > 0, what + ' crop ' + JSON.stringify(r.crop));
    eq([...r.order].sort(), [...Reduce.STYLES].sort(), what + ' order');
    for (const s of Reduce.STYLES) {
      const o = r.out[s];
      ok(o.d instanceof Uint8ClampedArray && o.d.length == W * H * 4 && o.m instanceof Uint8Array && o.m.length == W * H, what + ' ' + s + ' sizes');
      ok(o.d.every((v, i) => i % 4 < 3 || v == 255), what + ' ' + s + ' alpha');
      ok(o.mixed >= 0 && o.mixed <= 1 && o.sep >= 0 && o.sep <= 1, `${what} ${s} mixed ${o.mixed} sep ${o.sep}`);
    }
  }
});

test('scenes have no subject: blocks first, and the note says so', async () => {
  for (const n of of('scene')) {
    const { feat, res } = await get(n);
    eq(feat.found, false, n);
    eq(res.note, 'nosubject', n);
    eq(res.order[0], 'blocks', n);
    ok(res.out.blocks.m.every(v => v == 1), n + ' nothing to drop');
    ok(colours(res.out.blocks.d).size > 3, n + ' blocks is not one colour');
  }
});

test('defaults: graphics get pixel or faithful, photographs with a clear subject find it', async () => {
  for (const n of of('icon', 'logo', 'text', 'pixel').concat(PNG.filter(n => /avatar_(cat|robot|girl)/.test(n)))) {
    const { res } = await get(n);
    if (/shield/.test(n)) continue;
    ok(['pixel', 'faithful'].includes(res.order[0]), n + ' default ' + res.order[0]);
    eq(res.note, '', n);
  }
  for (const n of PNG.filter(n => /photo_(apple|mug|duck|bottle|flower|ball_checks)|bear/.test(n))) {
    const { feat, res } = await get(n);
    ok(feat.found, n + ' subject not found');
    ok(res.order[0] != 'blocks', n);
  }
});

test('no contrast to work with: the picture says so instead of inventing a subject', async () => {
  // dark on dark: found, but only the silhouette (at full strength) shows it
  const a = await get('logo_shield_dark.png');
  eq([a.feat.found, a.res.note, a.res.order[0]], [true, 'lowsep', 'silhouette']);
  ok(count(a.res.out.silhouette.d, c => Math.max(a.res.out.silhouette.d[c * 4], a.res.out.silhouette.d[c * 4 + 2]) > 200) > 60);
  // a ball that hardly differs from what it lies on
  const b = await get('photo_ball_lowcontrast.png');
  eq([b.feat.found, b.res.note, b.res.order[0]], [false, 'nosubject', 'blocks']);
});

test('the soft panel puts blocks first', async () => {
  for (const n of ['icon_heart_black.png', 'photo_apple.png', 'scene_hills.png', 'pixel_mushroom16.png']) {
    const { im, feat, res } = await get(n), r = Reduce.run(im, feat, { ...CTX, panel: 'soft' }, res.crop);
    eq(r.order[0], 'blocks', n);
    eq(r.order.slice(1), res.order.filter(s => s != 'blocks'), n);
  }
});

test('the crop is an argument; one() gives the same as run()', async () => {
  const { im, feat, res } = await get('avatar_cat.png'), c = { x: 40, y: 30, s: 120 };
  const r = Reduce.run(im, feat, CTX, c);
  eq(r.crop, c);
  ok(JSON.stringify(Array.from(r.out.pixel.d)) != JSON.stringify(Array.from(res.out.pixel.d)), 'crop ignored');
  for (const s of Reduce.STYLES) eq(Array.from(Reduce.one(im, feat, CTX, c, s).d), Array.from(r.out[s].d), s);
  // a crop that reaches outside the picture
  const o = Reduce.run(im, feat, CTX, { x: -100, y: -100, s: 500 });
  eq(hex(o.out.pixel.d, 0), '0,0,0');
});

test('same input, same output', async () => {
  for (const n of ['photo_duck.png', 'avatar_girl.png', 'scene_noise.png']) {
    const im = await work(n), sig = () => {
      const f = Analyze.image(im), r = Reduce.run(im, f, CTX, Reduce.crop(im, f, CTX));
      return JSON.stringify([f.box, f.colors, r.crop, r.order, r.note, Reduce.STYLES.map(s => [Array.from(r.out[s].d), r.out[s].mixed, r.out[s].sep])]);
    };
    ok(sig() === sig(), n);
  }
});

test('frames: one crop and one palette for the whole animation', async () => {
  for (const [n, max] of [['anim_ball.gif', 10], ['anim_spin.gif', 12]]) {
    const fr = await frames(n), feat = Analyze.image(fr[0]), crop = Reduce.crop(fr, feat, CTX);
    eq(fr.length, max, n);
    ok(feat.found, n);
    for (const [s, k] of [['pixel', 8], ['poster', 5], ['silhouette', 2], ['faithful', 1e9]]) {
      const out = Reduce.frames(fr, feat, CTX, crop, s), all = new Set();
      eq(out.length, fr.length, n + ' ' + s);
      out.forEach((d, i) => {
        ok(d instanceof Uint8ClampedArray && d.length == 1024, n + ' ' + s);
        const on = count(d, c => lit(d, c));
        ok(on >= 12 && on < 200, `${n} ${s} frame ${i}: ${on} lit`);
        eq([0, 15, 240, 255].map(c => hex(d, c)).join(' '), '0,0,0 0,0,0 0,0,0 0,0,0', `${n} ${s} frame ${i} corners`);
        colours(d).forEach(c => all.add(c));
      });
      ok(all.size <= k, `${n} ${s}: ${all.size} colours over all frames`);
    }
    // the ball must stay inside the crop in every frame: its lit area hardly changes
    const out = Reduce.frames(fr, feat, CTX, crop, 'silhouette'), on = out.map(d => count(d, c => lit(d, c)));
    if (n == 'anim_ball.gif') ok(Math.max(...on) - Math.min(...on) <= 6, 'ball area ' + on);
  }
  // a 16x16 pixel-art animation that fills its frame comes through unchanged
  const C = [[230, 30, 40], [30, 160, 60], [40, 80, 220], [250, 200, 0]];
  const fr = [0, 1, 2].map(k => { const d = new Uint8ClampedArray(1024); for (let p = 0; p < 256; p++) d.set([...C[((p % 16 >> 1) + (p >> 5) + k) % 4], 255], p * 4); return { w: 16, h: 16, d }; });
  const feat = Analyze.image(fr[0]), crop = Reduce.crop(fr, feat, CTX);
  eq([feat.kind, feat.found, feat.f], ['pixel', true, 2]);
  eq(crop, { x: 0, y: 0, s: 16 });
  for (const s of ['faithful', 'pixel']) Reduce.frames(fr, feat, CTX, crop, s).forEach((d, k) => eq([...d], [...fr[k].d], `pixel-art frame ${k} ${s}`));
});

test('speed: analysis and all five styles for 256x256 well under 200 ms', async () => {
  for (const n of ['photo_apple.png', 'avatar_cat.png', 'scene_noise.png']) {
    const im = await work(n), t = [];
    eq(Math.max(im.w, im.h), 256);
    for (let i = 0; i < 7; i++) {
      const t0 = performance.now(), f = Analyze.image(im);
      Reduce.run(im, f, CTX, Reduce.crop(im, f, CTX));
      t.push(performance.now() - t0);
    }
    t.sort((a, b) => a - b);
    log(`${n}: median ${t[3].toFixed(1)} ms, worst ${t[6].toFixed(1)} ms`);
    ok(t[3] < 200, n + ' median ' + t[3]);
  }
  // an animation: the default crop over all frames, then one style for every frame
  for (const n of ['anim_ball.gif', 'anim_spin.gif']) {
    const fr = await frames(n), t0 = performance.now(), f = Analyze.image(fr[0]), crop = Reduce.crop(fr, f, CTX), t1 = performance.now();
    Reduce.frames(fr, f, CTX, crop, 'pixel');
    const t2 = performance.now();
    log(`${n}: ${fr.length} frames of ${fr[0].w}x${fr[0].h}, crop ${(t1 - t0).toFixed(1)} ms, frames ${((t2 - t1) / fr.length).toFixed(1)} ms each`);
    ok((t2 - t1) / fr.length < 50, n);
  }
});

// ---- contact sheet ----
const DOT = 6, PW = 16 * DOT, COLW = PW + 12, ROWH = PW + 34, LEFT = 236;
function panel(x, px, ox, oy, mark) {
  x.fillStyle = '#000';
  x.fillRect(ox - 3, oy - 3, PW + 6, PW + 6);
  if (mark) { x.strokeStyle = '#6ea8fe'; x.lineWidth = 2; x.strokeRect(ox - 4, oy - 4, PW + 8, PW + 8); }
  for (let c = 0; c < 256; c++) {
    x.fillStyle = `rgb(${hex(px, c)})`;
    x.beginPath();
    x.arc(ox + (c % 16 + .5) * DOT, oy + ((c >> 4) + .5) * DOT, DOT * .42, 0, 7);
    x.fill();
  }
}
function thumb(x, im, ox, oy, crop) {
  const a = canvas(im.w, im.h), k = PW / Math.max(im.w, im.h);
  a.getContext('2d').putImageData(new ImageData(im.d, im.w, im.h), 0, 0);
  x.fillStyle = '#444';
  x.fillRect(ox, oy, PW, PW);
  x.imageSmoothingEnabled = Math.max(im.w, im.h) > 64;
  x.drawImage(a, ox, oy, im.w * k, im.h * k);
  if (crop) { x.strokeStyle = '#0f0'; x.lineWidth = 1; x.strokeRect(ox + crop.x * k + .5, oy + crop.y * k + .5, crop.s * k, crop.s * k); }
}
function sheet(rows) {
  const c = canvas(LEFT + 5 * COLW + 8, rows.length * ROWH + 8), x = c.getContext('2d');
  x.fillStyle = '#17191d';
  x.fillRect(0, 0, c.width, c.height);
  x.font = '10px monospace';
  rows.forEach((r, i) => {
    const y = 8 + i * ROWH;
    thumb(x, r.im, 8, y, r.crop);
    x.fillStyle = '#e6e8eb';
    r.text.forEach((s, j) => x.fillText(s, 8 + PW + 8, y + 10 + j * 13));
    r.cells.forEach((p, j) => {
      const ox = LEFT + j * COLW;
      panel(x, p.d, ox, y, p.mark);
      x.fillStyle = p.mark ? '#6ea8fe' : '#9aa3af';
      x.fillText(p.label, ox - 3, y + PW + 14);
      if (p.sub) x.fillText(p.sub, ox - 3, y + PW + 25);
    });
  });
  return c.toDataURL();
}
test('contact sheet', async () => {
  const rows = {};
  for (const n of PNG) {
    const { im, feat, res } = await get(n), f = res.out.faithful;
    (rows[cat(n)] = rows[cat(n)] || []).push({
      im, crop: res.crop,
      text: [n.replace('.png', '').slice(0, 20), `${feat.kind} ${feat.found ? 'found' : 'NOT FOUND'}`, `flat ${feat.bgFlat.toFixed(2)} area ${feat.area.toFixed(2)}`,
        `mixed ${f.mixed.toFixed(2)} sep ${f.sep.toFixed(2)}`, `note '${res.note}'`, feat.colors.map(c => (c[3] * 100 | 0) + '%').join(' ')],
      cells: res.order.map((s, j) => ({ d: res.out[s].d, mark: !j, label: s, sub: `m ${res.out[s].mixed.toFixed(2)} s ${res.out[s].sep.toFixed(2)}` })),
    });
  }
  for (const n of ['anim_ball.gif', 'anim_spin.gif']) {
    const fr = await frames(n), feat = Analyze.image(fr[0]), crop = Reduce.crop(fr, feat, CTX), res = Reduce.run(fr[0], feat, CTX, crop);
    const out = Reduce.frames(fr, feat, CTX, crop, res.order[0]);
    (rows.anim = rows.anim || []).push({
      im: fr[0], crop, text: [n, `${feat.kind} ${feat.found ? 'found' : 'NOT FOUND'}`, `${fr.length} frames`, 'style ' + res.order[0], `note '${res.note}'`],
      cells: [0, 2, 4, 6, 8].map(i => ({ d: out[i], label: 'frame ' + i })),
    });
  }
  emit('reduce_sheet.png', sheet(Object.values(rows).flat()));
  for (const k in rows) emit(`reduce_sheet_${k}.png`, sheet(rows[k]));
});
