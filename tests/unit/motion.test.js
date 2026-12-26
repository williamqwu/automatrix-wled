// @load 00-util.js 05-i18n.js 35-power.js 43-motion.js 44-fp.js 45-fxlist.x.js
// Stage 3 on a small made-up effect list with made-up fingerprints, then on the generated table.
const CTX = { W: 16, H: 16, n: 256, panel: 'grid', power: 'pc', limit: 850, ledma: 55, gamma: 2.2, base: 376, budget: 474 };
// Index = effect id. Image and Solid are deliberately not where a real device has them.
const FX = ['T Fast', 'Solid', 'RSVD', 'T Sparse', 'Image', 'T Blobs', '-', 'T Audio', 'T Noise', 'Copy Segment', 'T Breath', 'T Own',
  'Scrolling Text', 'T Strip', 'T New', 'T Twin', 'T Freq', 'T Both', 'T Bright'];
// sliders ; colour slots ; palette ; flags ; defaults
const FD = ['Speed,Amount;Fx,Bg;!;2', '', '', 'Speed,Amount;!,!;!;2;sx=40,ix=200,c1=7,o2=1,pal=9', 'Speed;;;12;sx=128,ix=0', 'Speed;;!;2;sx=64', '',
  'Speed;;!;2v', 'Speed;;!;2', ';;;12', 'Speed;!,!;!;01', 'Speed;;;2', 'Speed;;;2', 'Speed,Amount;!,!;!;;m12=1', 'Speed;;!;2', 'Speed;;!;2',
  'Speed;;!;1f', 'Speed;;!;12', 'Speed;;!;2'];
// [brightness, lit share, change rate, blob size, palette obedience, current] for set 0 and set 1, all linear
// in 0..255 here; FP stores lit share and change rate as square roots.
const LINEAR = {
  'T Sparse': [15, 15, 20, 0, 255, 40, 15, 15, 8, 0, 255, 40],
  'T Blobs': [80, 110, 30, 190, 255, 70, 80, 110, 12, 190, 255, 70],
  'T Twin': [80, 110, 30, 190, 255, 70, 80, 110, 12, 190, 255, 70],
  'T Fast': [220, 255, 250, 60, 255, 230, 220, 255, 250, 60, 255, 230],
  'T Noise': [90, 200, 40, 10, 255, 120, 90, 200, 40, 10, 255, 120],
  'T Breath': [150, 255, 60, 255, 255, 200, 150, 255, 30, 255, 255, 200],
  'T Own': [20, 20, 20, 60, 0, 40, 20, 20, 20, 60, 0, 40],
  'T Strip': [60, 60, 10, 250, 255, 60, 60, 60, 10, 250, 255, 60],
  'T Both': [40, 45, 25, 130, 255, 70, 40, 45, 25, 130, 255, 70],
  'T Bright': [200, 140, 20, 200, 255, 220, 200, 140, 20, 200, 255, 220],
  // audio-reactive, own colours, large fields at a moderate pace; bytes 13 and 14 make it a possible wash
  'T Freq': [85, 200, 110, 200, 0, 120, 85, 200, 110, 200, 0, 120, 140, 70],
};
for (const n in LINEAR) FP[n] = LINEAR[n].map((v, i) => i < 12 && (i % 6 == 1 || i % 6 == 2) ? Math.round(255 * Math.sqrt(v / 255)) : v);
const pic = fn => { const d = new Uint8ClampedArray(1024); for (let i = 0; i < 256; i++) d.set([...fn(i % 16, i >> 4), 255], i * 4); return d; };
// a red block with a yellow corner on black; a full-frame gradient
const SUBJECT = pic((x, y) => x > 4 && x < 11 && y > 4 && y < 11 ? (x < 8 && y < 8 ? [255, 200, 40] : [255, 20, 40]) : [0, 0, 0]);
const PHOTO = pic((x, y) => [60 + y * 12, 40 + x * 8, 150 - y * 6]);
const names = l => l.map(r => r.name), all = rk => rk.relevant.concat(rk.close);
const rank = (list, ctx = CTX, pals) => { const f = Motion.features(list, ctx); return { f, ...Motion.rank(f, ctx, FX, FD, pals) }; };

test('pool applies the hard filter and reads the dimension', () => {
  const p = Motion.pool(FX, FD);
  eq(names(p), ['T Fast', 'Solid', 'T Sparse', 'T Blobs', 'T Noise', 'T Breath', 'T Own', 'T Strip', 'T New', 'T Twin', 'T Freq', 'T Both', 'T Bright'],
    'an audio-reactive effect is in only when it was measured: T Freq is, T Audio is not');
  eq([p.find(e => e.name == 'T Freq').bars, p.find(e => e.name == 'T Strip').bars], [true, false], 'a 1D audio effect runs as bars');
  const dim = n => p.find(e => e.name == n).dim;
  eq([dim('T Sparse'), dim('T Breath'), dim('T Strip'), dim('T Both'), dim('Solid')], ['2', '01', '1', '12', '1']);
  eq(p.find(e => e.name == 'T Sparse').id, 3);
  eq(Motion.pool(['T X'], ['Speed;;!;sx=40,ix=1'])[0].dim, '1', 'defaults in the place of a missing flags field are not flags');
});

test('features: subject on black, full frame, animation', () => {
  const f = Motion.features([SUBJECT], CTX);
  near(f.black, 220 / 256, 1e-9); near(f.lit, 36 / 256, 1e-9);
  ok(!f.full && !f.animated);
  eq(f.colors[0], [255, 20, 40], 'dominant colour at full brightness');
  near(f.led, Power.led(SUBJECT, CTX), 1e-9);
  const g = Motion.features([PHOTO], CTX);
  ok(g.full && g.black == 0 && g.colors.length >= 1 && g.mean > 60);
  ok(Motion.features([SUBJECT, PHOTO], CTX).animated);
  // a dark pixel is not black (it blocks the effect) and not lit
  const d = Motion.features([pic(() => [10, 10, 10])], CTX);
  eq([d.black, d.lit], [0, 0]);
});

test('subject on black: calm effects behind the subject', () => {
  const rk = rank([SUBJECT]), rel = names(rk.relevant), close = names(rk.close);
  log('subject:', all(rk).map(r => `${r.name} ${r.lay}${r.set} ${r.score.toFixed(2)} t${r.tier}`).join(' | '));
  ok(rel.length >= 3 && rel.length <= 6, 'relevant: ' + rel);
  ok(close.length <= 12);
  eq(rk.relevant[rel.length - 1].fx, -1, 'no effect is listed, last');
  eq(rk.relevant[0].lay, 'b');
  for (const n of ['T Sparse', 'T Blobs', 'T Both']) ok(rel.includes(n), n + ' should be relevant: ' + rel);
  const w = rk.relevant.filter(r => r.lay == 'w');
  eq([w.length, w[0].name, w[0].why[0]], [1, 'T Freq', 'Colour fields move across the picture'], 'one wash among the relevant ones');
  ok(rk.relevant.filter(r => r.lay == 'b').length >= 2, 'the arrangements are mixed: ' + rk.relevant.map(r => r.lay));
  for (const n of ['T Fast', 'T Strip', 'T New', 'T Own']) ok(!rel.includes(n), n + ' should not be relevant');
  ok(!names(all(rk)).includes('T Fast'), 'fast and bright is not shown at all');
  ok(close.includes('T Strip'), '1D-only goes down one tier: ' + close);
  eq(rk.close.find(r => r.name == 'T New').why[0], 'Not measured on this firmware version');
  eq(rk.close.find(r => r.name == 'T Strip').why[0], 'Made for LED strips; may look odd on a matrix');
  ok(!names(all(rk)).includes('T Twin'), 'a look-alike of a listed recipe is skipped');
  for (const n of ['T Audio', 'Image', 'RSVD']) ok(!names(all(rk)).includes(n));
  const keys = all(rk).map(r => r.key);
  eq(new Set(keys).size, keys.length, 'keys are unique');
  for (const r of all(rk)) {
    eq(r.fx, r.fx < 0 ? -1 : FX.indexOf(r.name));
    ok(I18N.zh[r.why[0]], 'Chinese for: ' + r.why[0]);
    ok(r.score >= 0 && r.score <= 1 && r.led >= 0);
  }
});

test('a recipe carries the measured parameter set and colours of the picture', () => {
  const pals = ['x', 'y', 'z', '* Color 1', '* Colors 1&2', 'Default'];
  const r = rank([SUBJECT], CTX, pals).relevant.find(r => r.name == 'T Sparse'), s = r.seg;
  eq([s.fx, s.sx, s.ix, s.c1, s.c2, s.c3, s.o1, s.o2, s.m12], r.set ? [3, 10, 96, 7, 128, 16, false, true, 0] : [3, 40, 200, 7, 128, 16, false, true, 0]);
  eq(s.col, [[255, 200, 40], [0, 0, 0], [255, 20, 40]], 'second colour of the picture leads, background slot stays black');
  eq(s.pal, 5, 'palette found by name');
  eq(rank([SUBJECT]).relevant.find(r => r.name == 'T Sparse').seg.pal, 0, 'without a list: the fixed id');
  const r2 = rank([SUBJECT], CTX, pals).relevant.find(r => r.name == 'T Blobs'), b = r2.seg;
  eq([b.sx, b.col[1], b.pal], [r2.set ? 16 : 64, [255, 20, 40], 4], 'no background slot: two colours and the two-colour palette');
  ok(s.bri >= 1 && s.bri <= 255);
});

test('full-frame picture: no effect first, then a gentle shade and a wash', () => {
  const rk = rank([PHOTO]), rel = rk.relevant;
  eq(rel[0].fx, -1);
  ok(rel.length <= 4, names(rel));
  ok(all(rk).every(r => r.fx < 0 || r.lay == 's' || r.lay == 'w'), 'nothing can hide behind a full frame');
  ok(names(rel).includes('T Breath'));
  ok(all(rk).every(r => r.lay != 's' || r.led == 0), 'a shade never adds current');
  ok(!names(rel).includes('T Sparse') && !names(all(rk)).includes('T Fast'));
  const w = rel.find(r => r.lay == 'w');
  eq([w.name, w.seg.m12, w.seg.si, w.seg.col, w.seg.pal], ['T Freq', 1, 0, [[255, 255, 255], [0, 0, 0], [0, 0, 0]], 0], 'own colours: white, black, black');
  ok(w.led > 0 && w.seg.bri > 100, 'a wash can add current');
  ok(all(rk).every(r => r.lay != 'w' || FP[r.name].length == 14), 'no wash without the two extra bytes');
});

test('soften: a calmer variant with the same key', () => {
  const sub = rank([SUBJECT]), ph = rank([PHOTO]);
  for (const r of all(sub).concat(all(ph))) {
    const q = Motion.soften(r);
    if (r.fx < 0 || r.seg.bri < 16) { eq(q, null, r.name); continue; }
    eq([q.key, q.fx, q.lay, q.name], [r.key, r.fx, r.lay, r.name]);
    ok(q.seg.bri < r.seg.bri && q.seg.bri >= 8, `${r.name}: ${r.seg.bri} -> ${q.seg.bri}`);
    ok(r.led ? q.led < r.led : q.led == 0, 'the current follows');
    eq([r.seg.bri, { ...q.seg, bri: 0 }], [r.seg.bri, { ...r.seg, bri: 0 }], 'nothing else changes, and the recipe itself is untouched');
    const g = Motion.segs(q, 'pic.gif', CTX), fx = g.seg[1 - g.img];
    eq([fx.bri, fx.fx, Motion.preset(q, 'pic.gif', 'P', 9, CTX, 4).seg.length], [q.seg.bri, r.fx, 4]);
    ok(Motion.bri(q, sub.f.led, 99, CTX) >= Motion.bri(r, sub.f.led, 99, CTX), 'never dimmer as a whole');
  }
  const w = ph.relevant.find(r => r.lay == 'w'), b = sub.relevant[0];
  near(Motion.soften(w).led, w.led * 0.75, 1e-9); near(Motion.soften(b).led, b.led / 2, 1e-9);
  let r = w, k = 0;
  while ((r = Motion.soften(r))) k++;
  ok(k >= 1 && k <= 5, 'softening ends: ' + k);
});

test('animated picture: no effect first, only very slow company', () => {
  const rk = rank([SUBJECT, SUBJECT]);
  eq(rk.relevant[0].fx, -1);
  ok(rk.relevant.length <= 3);
  ok(all(rk).every(r => r.fx < 0 || r.v[2] ** 2 < 0.2), 'nothing that changes quickly');
  ok(all(rk).every(r => r.lay != 'w'), 'no wash over a picture that moves');
});

test('soft plate: large slow shapes, no fine detail', () => {
  const rk = rank([SUBJECT], { ...CTX, panel: 'soft' }), rel = names(rk.relevant);
  ok(rel.includes('T Blobs'), rel);
  ok(!rel.includes('T Sparse') && !rel.includes('T Noise'), rel);
  ok(!names(all(rk)).includes('T Noise'), 'fine noise is rejected');
});

test('budget: picture and effect fit under the limit at a usable brightness', () => {
  for (const limit of [850, 600, 520, 0]) {
    const ctx = { ...CTX, limit, budget: limit ? limit - 376 : Infinity }, rk = rank([SUBJECT], ctx), alone = Power.fit(rk.f.led, ctx);
    for (const r of all(rk)) {
      const b = Motion.bri(r, rk.f.led, alone, ctx);
      ok(b <= alone && b >= 1);
      if (limit) ok(ctx.base + b / 255 * (rk.f.led + r.led) <= limit * 0.92 + 0.5, r.name + ' at limit ' + limit);
      if (r.led && limit && r.lay == 'b') ok(b >= Math.min(20, alone) - 1 && b >= 0.74 * alone - 1, `${r.name}: ${b} of ${alone} at limit ${limit}`);
      if (limit && r.lay == 'w') ok(b >= Math.min(15, 0.75 * alone) - 1, `${r.name}: wash at ${b} of ${alone} at limit ${limit}`);
    }
  }
  // without a limit a bright, wide effect may sit behind the subject; with one it may not, a sparse one may
  const lay = (limit, n) => (all(rank([SUBJECT], { ...CTX, limit })).find(r => r.name == n) || {}).lay;
  eq([lay(0, 'T Bright'), lay(850, 'T Bright') == 'b', lay(0, 'T Sparse'), lay(850, 'T Sparse')], ['b', false, 'b', 'b']);
});

test('segs: complete segments for every arrangement', () => {
  const rk = rank([SUBJECT]), b = rk.relevant[0], none = rk.relevant.find(r => r.fx < 0), s = rank([PHOTO]).relevant[1];
  const geo = x => [x.start, x.stop, x.startY, x.stopY, x.on];
  let g = Motion.segs(b, null, CTX);
  eq([g.img, g.seg.length, g.seg[0].id, g.seg[1].id], [1, 2, 0, 1]);
  eq([geo(g.seg[0]), geo(g.seg[1])], [[0, 16, 0, 16, true], [0, 16, 0, 16, true]]);
  eq([g.seg[0].fx, g.seg[0].bm, g.seg[0].frz, g.seg[1].bm, g.seg[1].frz, g.seg[1].fx], [b.fx, 0, false, 16, true, FX.indexOf('Solid')]);
  eq(g.seg[0].bri, b.seg.bri);
  g = Motion.segs(b, 'pic.gif', CTX);
  eq([g.seg[1].fx, g.seg[1].n, g.seg[1].frz, g.seg[1].sx, g.seg[1].ix, g.seg[1].bm], [FX.indexOf('Image'), 'pic.gif', false, 128, 0, 16]);
  g = Motion.segs(s, 'pic.gif', CTX);
  eq([g.img, g.seg[0].fx, g.seg[0].n, g.seg[0].bm, g.seg[1].fx, g.seg[1].bm], [0, FX.indexOf('Image'), 'pic.gif', 0, s.fx, 6]);
  ok(g.seg[1].bri < 255 && g.seg[1].bri > 20, 'shade opacity ' + g.seg[1].bri);
  const w = rk.relevant.find(r => r.lay == 'w');
  g = Motion.segs(w, 'pic.gif', CTX);
  eq([g.img, g.seg[0].fx, g.seg[0].n, g.seg[0].bm, g.seg[0].ix, g.seg[1].fx, g.seg[1].bm, g.seg[1].bri], [0, FX.indexOf('Image'), 'pic.gif', 0, 0, w.fx, 12, w.seg.bri],
    'wash: picture below, effect on top with hard light');
  g = Motion.segs(w, null, CTX);
  eq([g.img, g.seg[0].frz, g.seg[1].frz, g.seg[1].bm], [0, true, false, 12]);
  g = Motion.segs(none, null, CTX);
  eq([g.img, g.seg[0].frz, g.seg[1]], [0, true, { id: 1, stop: 0 }]);
  eq(Motion.segs(none, 'a.gif', CTX).seg[0].fx, FX.indexOf('Image'));
});

test('preset: padded to maxseg, named, brightness set', () => {
  const rk = rank([SUBJECT]), p = Motion.preset(rk.relevant[0], 'pic.gif', 'Heart', 77, CTX, 32);
  eq([p.on, p.bri, p.n, p.seg.length, p.mainseg], [true, 77, 'Heart', 32, 0]);
  eq([p.seg[1].n, p.seg[2], p.seg[31]], ['pic.gif', { stop: 0 }, { stop: 0 }]);
  const q = Motion.preset(rk.relevant.find(r => r.fx < 0), 'pic.gif', 'Heart', 77, CTX, 32);
  eq([q.seg.length, q.seg[0].n, q.seg[1].stop], [32, 'pic.gif', 0]);
  const ph = rank([PHOTO]).relevant, v = Motion.preset(ph.find(r => r.lay == 'w'), 'pic.gif', 'P', 9, CTX, 16);
  eq(Motion.preset(ph.find(r => r.lay == 's'), 'pic.gif', 'P', 9, CTX, 16).mainseg, 1);
  eq([v.mainseg, v.seg.length, v.seg[0].n, v.seg[0].fx, v.seg[1].fx, v.seg[1].bm, v.seg[2]], [1, 16, 'pic.gif', FX.indexOf('Image'), FX.indexOf('T Freq'), 12, { stop: 0 }]);
});

test('generated fingerprints: twelve or fourteen bytes per effect, and they rank', () => {
  const real = Object.keys(FP).filter(n => !/^T /.test(n));
  ok(real.length > 200, real.length + ' effects in FP');
  for (const n of real) ok((FP[n].length == 12 || FP[n].length == 14) && FP[n].every(v => v >= 0 && v <= 255 && v == Math.round(v)), n);
  // PS Sonic Boom shows nothing on simulated sound and was left out
  for (const n of ['Image', 'Copy Segment', 'Scrolling Text', 'RSVD', 'PS Sonic Boom']) ok(!FP[n], n);
  ok(FP['DJ Light'].length == 14 && FP['DJ Light'][4] == 0 && FP.GEQ, 'audio-reactive effects that move on simulated sound are measured');
  ok(real.every(n => FP[n].length == 12 || FP[n][13] <= FP[n][12]), 'hard light leaves no more on black than the effect alone');
  // the bundled list knows names and flags only, like a link that cannot read the effect metadata
  const fx = FXLIST.map(s => s.split('|')[0]), fd = FXLIST.map(s => ';;;' + (s.split('|')[1] || '')), out = {};
  ok(Motion.pool(fx, fd).filter(e => !FP[e.name]).length < 6, 'nearly every candidate is measured');
  for (const [k, list, panel] of [['subject', [SUBJECT], 'grid'], ['photo', [PHOTO], 'grid'], ['subject_soft', [SUBJECT], 'soft'], ['anim', [SUBJECT, SUBJECT], 'grid']]) {
    const ctx = { ...CTX, panel }, f = Motion.features(list, ctx), rk = Motion.rank(f, ctx, fx, fd);
    ok(rk.relevant.length >= 3 && rk.relevant.length <= 6, k + ': ' + names(rk.relevant));
    ok(rk.close.length <= 12);
    ok(all(rk).every(r => r.fx < 0 || fx[r.fx] == r.name));
    eq([rk.relevant[0].pic.fx, rk.relevant[0].pic.ix], [fx.indexOf('Image'), 0], 'the picture layer is not blurred when the metadata is unknown');
    ok(!names(all(rk)).includes('PS Sonic Boom'));
    eq(rk.relevant.some(r => r.lay == 'w'), k != 'anim', k + ': a still picture gets a wash');
    ok(k == 'anim' || new Set(rk.relevant.map(r => r.lay)).size >= 3, k + ': arrangements are mixed: ' + rk.relevant.map(r => r.lay));
    out[k] = { relevant: rk.relevant.map(r => [r.name, r.set, r.lay, +r.score.toFixed(2), r.why[0]]), close: rk.close.map(r => [r.name, r.set, r.lay, +r.score.toFixed(2), r.why[0]]) };
    log(k, 'relevant:', names(rk.relevant).join(', '));
  }
  emit('motion_real.json', JSON.stringify(out, null, 1));
  // A warm full-frame picture, like the one the wash was asked for: DJ Light is among the relevant ones, and its
  // preset has the layers of a hand-made one: Image below, the effect above with hard light, white, as bars.
  const warm = pic((x, y) => [255 - y * 4, 60 + x * 8, 10]), f = Motion.features([warm], CTX), dj = Motion.rank(f, CTX, fx, fd).relevant.find(r => r.name == 'DJ Light');
  ok(dj && dj.lay == 'w', 'DJ Light is a relevant wash');
  const p = Motion.preset(dj, 'a.gif', 'A', Motion.bri(dj, f.led, Power.fit(f.led, CTX), CTX), CTX, 32), [s0, s1] = p.seg;
  eq([s0.fx, s0.n, s0.bm, s0.bri], [fx.indexOf('Image'), 'a.gif', 0, 255]);
  eq([s1.fx, s1.bm, s1.bri, s1.sx, s1.ix, s1.m12, s1.si, s1.pal, s1.col, s1.on], [fx.indexOf('DJ Light'), 12, 255, 128, 128, 1, 0, 0, [[255, 255, 255], [0, 0, 0], [0, 0, 0]], true]);
  ok(CTX.base + p.bri / 255 * (f.led + dj.led) <= CTX.limit * 0.92 + 0.5 && p.bri >= 15, 'and fits: ' + p.bri);
});
