// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// Stage 3: which effects suit this picture. Every effect that passes the hard filter is scored against its
// measured fingerprint (44-fp.js) and sorted into relevant / close / not shown. A recommendation is a
// recipe: effect + the parameter set that was measured + colours of the picture + a layer arrangement.
//
// How layers compose, measured on WLED 16.0.1 with two segments that both cover the matrix:
//   The higher segment id is on top and its `bm` decides the mix; `bm` of the bottom segment does nothing.
//   bm 0 replaces (a black pixel on top is opaque), bm 6 multiplies, and bm 16 shows the top pixel
//   wherever it is not exactly black and the bottom layer elsewhere, pixel by pixel.
//   Segment brightness is the opacity of the top layer: out = bottom + (mix - bottom) * (bri / 255)^(1 / 2.2).
//   On the bottom layer it only dims, and the LED current is then linear in `bri`.
//   The Image effect and a frozen layer written through `seg.i` compose identically.
//   bm 12 is hard light with the top layer as the light, channel by channel:
//       top < 128 ? 2 * bottom * top / 255 : 255 - 2 * (255 - bottom) * (255 - top) / 255
//   A black top pixel gives black, a white one white, and 128 leaves the bottom as it is. Where the bottom is
//   black the top shows as max(0, 2 * top - 255). (bm 11 is the same with the layers swapped, bm 10 is screen,
//   bm 13 a soft light: (1 - 2 * top / 255) * bottom^2 / 255 + 2 * top * bottom / 255.)
// Three arrangements follow from that:
//   'b' behind: effect in segment 0, picture in segment 1 with bm 16. The effect is seen only where the
//       picture is black; no pixel of the subject changes.
//   's' shade: picture in segment 0, effect in segment 1 with bm 6 at reduced opacity. The effect can only
//       darken the picture, so the current never rises.
//   'w' wash: picture in segment 0, effect in segment 1 with bm 12. Fields of colour move over the picture
//       and recolour it. The current can rise; see the estimate in rank().
const Motion = (() => {
  // Reasons shown next to a recipe. 0-8, 14, 15: the weakest point of a recipe; 9-13, 16: what a good one does.
  const WHY = ['Changes quickly', 'Shows very little', 'Fills most of the background', 'Keeps its own colours',
    'Fine detail blurs behind the soft plate', 'Dimmed to stay under {0} mA', 'Busy pattern over the picture',
    'Darkens much of the picture', 'Does not move', 'A few points of light behind the subject',
    'Slow, soft shapes behind the subject', 'Gentle motion in the black area behind the subject',
    'The whole picture slowly dims and brightens', 'Soft shadows drift slowly over the picture',
    'Made for LED strips; may look odd on a matrix', 'Not measured on this firmware version',
    'Colour fields move across the picture'];
  // Fingerprint assumed for an effect that was not measured (newer firmware).
  const UNK = [100, 140, 90, 128, 255, 60];
  // The two palettes a recipe uses, at the ids they have on WLED 16, for a caller without a palette list.
  const PAL = 'Default,,,* Colors 1&2'.split(',');
  const light = c => c.map(v => v + 255 >> 1);
  // The colours of tools/fingerprint.py.
  const HUES = [[255, 96, 0], [0, 96, 255], [255, 0, 128]];
  const K0 = [0, 0, 0];

  // Hard filter: no reserved slots, and not the three effects that need a file, another segment or a text.
  // An audio-reactive effect is in only when it was measured: without a microphone the firmware feeds it a
  // simulated sound, and the ones in 44-fp.js move with that. Those that are not 2D run as bars, as measured.
  // dim is the dimension flags of the effect: '1', '2', '12', or '01' for one colour on all pixels.
  const pool = (effects, fxdata) => effects.map((name, id) => {
    const m = (fxdata[id] || '').split(';');
    // one effect of WLED 16.0.1 has no flags field: its defaults sit in that place
    if (/=/.test(m[3])) m.splice(3, 0, '');
    const fl = m[3] || '', au = /[vf]/.test(fl);
    return /^(RSVD|-|Image|Copy Segment|Scrolling Text|)$/.test(name) || au && !FP[name] ? 0
      : { id, name, dim: fl.replace(/[^012]/g, '') || '1', m, bars: au && !/2/.test(fl) };
  }).filter(Boolean);

  // Parameter set 0 (the effect's defaults) or 1 (slow and calm), exactly as tools/fingerprint.py ran them.
  function par(m, set, bars) {
    const p = { sx: 128, ix: 128, c1: 128, c2: 128, c3: 16, o1: 0, o2: 0, o3: 0, m12: 0, si: 0 };
    for (const kv of (m[4] || '').split(',')) { const [k, v] = kv.split('='); if (k in p) p[k] = +v; }
    if (bars) p.m12 = 1;
    if (set) { p.sx >>= 2; p.ix = Math.min(p.ix, 96); }
    for (const k of ['o1', 'o2', 'o3']) p[k] = !!p[k];
    return p;
  }

  // Colour slots: background slots stay black, the others take the colours in order. Without a background
  // slot the palette is the one that follows colours 1 and 2. With one it is Default, where the effect colour
  // is colour 1: any other palette would also paint the background of many effects. No palette file is needed.
  function tint(m, c, pals) {
    const lab = (m[1] || '').split(',');
    let k = 0;
    const col = [0, 1, 2].map(i => lab[i] == 'Bg' || i == 1 && lab[1] == '!' ? K0 : c[k++ % c.length]);
    const n = col.includes(K0) ? PAL[0] : PAL[3], i = (pals || PAL).indexOf(n);
    return { col, pal: i < 0 ? PAL.indexOf(n) : i };
  }

  function features(list, ctx) {
    const H = [], n = list.length * ctx.n;
    let black = 0, lit = 0, mean = 0, led = 0;
    for (const d of list) {
      led = Math.max(led, Power.led(d, ctx));
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), c = mx - Math.min(r, g, b);
        mean += (r * 2 + g * 5 + b) / 8;
        if (!mx) black++;
        if (mx < 24) continue;
        lit++;
        // twelve hue buckets and one for greys, weighted by brightness
        const h = c * 4 < mx ? 12 : Math.round((mx == r ? (g - b) / c + 6 : mx == g ? (b - r) / c + 2 : (r - g) / c + 4) * 2) % 12;
        const a = H[h] || (H[h] = [0, 0, 0, 0]);
        a[0] += r; a[1] += g; a[2] += b; a[3] += mx;
      }
    }
    // dominant colours at full brightness: the effect layer has its own brightness
    const colors = H.filter(Boolean).sort((a, b) => b[3] - a[3]).filter((a, i, l) => i < 3 && a[3] * 8 > l[0][3])
      .map(a => a.slice(0, 3).map(v => Math.round(v * 255 / Math.max(a[0], a[1], a[2]))));
    black /= n;
    return { black, lit: lit / n, mean: mean / n, colors: colors[0] ? colors : [[255, 255, 255]], animated: !!list[1], full: black < 0.12, led };
  }

  function rank(f, ctx, effects, fxdata, pals) {
    const soft = ctx.panel == 'soft', G = Power.lut(ctx.gamma), all = ctx.ledma * ctx.n;
    // What an effect may add (mA at 255): the picture keeps at least 3/4 of the brightness it has alone, and
    // both together still fit at global brightness 20. Zero or less: nothing fits.
    const room = ctx.limit ? ctx.limit * 0.92 - ctx.base : 1e9, spare = Math.min(Math.max(room, f.led) / 0.75, room * 12.75) - f.led;
    // The picture layer: the Image effect with its second slider, the blur, at zero.
    const pic = { fx: effects.indexOf('Image'), ...par([], 0), ix: 0 }, sol = effects.indexOf('Solid');
    // A picture of one colour gets a lighter shade of it as the second colour, so that palettes have a range.
    // Behind the subject the second colour leads, so that the effect does not merge with the subject.
    const fc = f.colors, cs = fc[1] ? [fc[1], fc[0], ...fc.slice(2)] : [light(fc[0]), fc[0]], cand = [];
    for (const e of pool(effects, fxdata)) {
      const fp = FP[e.name];
      let best;
      // A wash is not for a picture that moves by itself, and needs bytes 13 and 14 of the fingerprint.
      for (let set = 0; set < (fp ? 2 : 1); set++) for (const lay of (f.full ? 's' : 'bs') + (f.animated || !fp || !fp[12] ? '' : 'w')) {
        // B brightness, L lit share, R change rate (1 = eight turnovers a second), S blob size, O obedience,
        // C * C current as a share of full white
        const v = (fp || UNK).slice(set * 6, set * 6 + 6).map(x => x / 255), [B, l, r, S, O, C] = v, L = l * l, R = r * r, b = lay == 'b', w = lay == 'w';
        const slow = clamp(f.animated ? 1.1 - 4 * R : 1.15 - 1.5 * R, 0, 1);
        // A wash is there to change the colours of the picture, so it does not take them: an effect that keeps
        // its own colours anyway gets the firmware's white, black, black, the others the three hues they were
        // measured with.
        const c = w ? tint(O ? e.m : [0, ',Bg,Bg'], O ? HUES : [[255, 255, 255]], pals) : tint(e.m, b ? cs : fc.concat(cs).map(light), pals);
        // Factors [value, reason]. A wash may move faster and keep its own colours. A 1D-only effect that is
        // not stretched to bars and one that was not measured reach "close" at best.
        const fs = [[w ? clamp(2.2 - 2.5 * R, 0, 1) : b ? slow : slow * slow, 0], [w ? 1 : 0.45 + 0.55 * O, 3], [r ? 1 : 0.45, 8],
          [e.dim == '1' && !e.bars ? 0.49 : 1, 14], [fp ? 1 : 0.49, 15]];
        // Current of the effect alone at full layer brightness. The fingerprint was taken with colours whose
        // share of full white is 0.37; rescale to the colours it gets here. A quarter is added, because single
        // frames of a random effect go well above the measured level.
        const used = c.col.filter(x => x != K0), share = used.reduce((a, x) => a + G[x[0]] + G[x[1]] + G[x[2]], 0) / 765 / (used.length || 1);
        const sc = all * (1 + O * (share / 0.37 - 1)), x = 1.25 * sc * C * C * (b ? f.black : 1) + 1e-6, keep = () => Math.max(room, f.led) / Math.max(room, f.led + led);
        let bri, led = 0;
        if (b) {
          // Only the black part of the picture shows the effect. Aim for a background that stays well below
          // the subject, then make it fit the budget.
          const q0 = Math.min(soft ? 0.5 : 0.3, (soft ? 0.125 : 0.075) * all * f.black / x), q = Math.min(q0, spare / x);
          bri = Math.max(1, Math.round(255 * q));
          led = x * q;
          // The budget costs twice: the effect layer is dimmer than wanted, and the picture gives up brightness.
          fs.push([L < 0.03 ? L * 20 : clamp(1.2 - 0.8 * L, 0, 1), L < 0.03 ? 1 : 2], [soft ? clamp(S * 1.4, 0.15, 1) : 1, 4],
            [q < 0.03 ? 0 : Math.sqrt(clamp(q / Math.min(q0, 0.25), 0, 1)) * clamp(2.5 * keep() - 1.125, 0, 1), 5]);
        } else if (w) {
          // What the mix draws above the picture alone at full opacity. In the recordings of all effects, mixed
          // with fourteen pictures, the worst frame stayed below the larger of the two currents plus 0.35 of
          // the smaller one. The current of the effect is that of its worst frame: byte 13, and byte 14 for
          // the black part of the picture, where hard light leaves much less of it.
          const pk = sc * ((1 - f.black) * fp[12] ** 2 + f.black * fp[13] ** 2) / 65025, top = Math.max(f.led, pk) + Math.min(f.led, pk) * 0.35 - f.led;
          // Hard light keeps the picture where the effect is of medium brightness, so a very bright or very dark
          // effect gets less opacity; so does one that would otherwise not fit at global brightness 15, or at
          // 3/4 of the brightness of the picture alone if that is less. The three pure hues at full opacity
          // would wipe out whole colour channels: half at most for them.
          const a = clamp(Math.min(O ? 0.5 : 1, 0.4 / (0.001 + Math.abs(2 * B - 1)), (Math.max(room * 17, f.led / 0.75) - f.led) / top), 0, 1);
          bri = Math.round(255 * Math.pow(a, ctx.gamma));
          led = top * a;
          // Large fields that cover the frame: where the effect is black or dim, so is the picture. One flat
          // colour over the whole frame is no field. A bright effect also lights the black around a subject.
          fs.push([S > 0.97 ? 0 : clamp(S * 2 - 0.6, 0, 1), 6], [clamp(L / 0.3 - 1.67, 0, 1) * clamp(B * 5 - 0.4, 0, 1), 7],
            [a < 0.35 ? 0 : Math.sqrt(keep()), 5], [clamp(1.6 - 2 * B * f.black, 0, 1), 2]);
        } else {
          // Opacity of the shade; a dark effect gets less so that the picture keeps about 70 % on average.
          bri = Math.round(255 * Math.pow(Math.min(soft ? 0.65 : 0.5, 0.3 / (1.001 - B)), ctx.gamma));
          // Only a flat shade leaves the picture readable. One that is bright everywhere does nothing, and one
          // that is dark in many places hides the picture.
          fs.push([clamp(S * 2 - 0.9, 0, 1), 6], [clamp(B / 0.45, 0, 1) * clamp(L / 0.8, 0, 1), 7], [clamp(3 - 3.5 * B, 0, 1), 1]);
        }
        // A wash is the better for colours of its own.
        const score = fs.reduce((a, x) => a * x[0], b ? Math.sqrt(clamp(f.black / 0.4, 0, 1)) : w ? 1 - O / 4 : f.full ? 1 : 0.6);
        if (best && best.score >= score) continue;
        const tier = score < 0.3 ? 2 : score < 0.5 ? 1 : 0;
        // A relevant recipe says what it does, the others what holds them back most.
        best = { key: e.name + '|' + set, fx: e.id, name: e.name, score, set, led, lay, tier, v, pic, sol,
          why: tier ? [WHY[fs.sort((x, y) => x[0] - y[0])[0][1]], ctx.limit] : [WHY[b ? L < 0.3 ? 9 : S > 0.6 ? 10 : 11 : w ? 16 : S > 0.95 ? 12 : 13]],
          seg: { fx: e.id, ...par(e.m, set, e.bars), ...c, bri } };
      }
      if (best.tier < 2) cand.push(best);
    }
    cand.sort((a, b) => b.score - a.score);
    // Diverse, not six of the same: skip a recipe that looks like one already listed. Shades are few and
    // differ less in their numbers than to the eye, so they are compared more narrowly. The relevant ones
    // mix the arrangements: at most three behind, one shade and two washes.
    const rel = [], close = [], calm = f.full || f.animated;
    const wash = o => o.lay == 'w', hold = cand.some(wash);
    for (const r of cand) {
      const same = rel.concat(close).filter(o => o.lay == r.lay);
      if (FP[r.name] && same.some(o => o.v.reduce((a, x, i) => a + (i < 4 ? Math.abs(x - r.v[i]) : 0), 0) < (r.lay == 's' ? 0.15 : 0.3))) continue;
      // Where an effect can go behind the subject, one shade over the picture is enough.
      if (!f.full && r.lay == 's' && same[0]) continue;
      // The last place is kept for a wash while there is none.
      if (!r.tier && rel.length < (f.animated ? 2 : f.full ? 3 : 5) - (hold && !wash(r) && !rel.some(wash))
        && rel.filter(o => o.lay == r.lay).length < { b: 3, s: 1, w: 2 }[r.lay]) rel.push(r);
      else if (close.length < 12) close.push(r);
    }
    // A still picture always gets the best wash there is, even one that is only close.
    const k = close.findIndex(wash);
    if (k >= 0 && !rel.some(wash)) rel.push(close.splice(k, 1)[0]);
    while (rel.length < 2 && close[0]) rel.push(close.shift());
    const none = { key: 'none', fx: -1, name: 'No effect', score: 0, set: 0, led: 0, lay: '', pic, sol, seg: {},
      why: [f.animated ? 'The picture already moves' : f.full ? 'The picture fills the frame and is best left alone' : 'Just the picture'] };
    return { relevant: calm ? [none, ...rel] : [...rel, none], close };
  }

  // Segment list for a recipe. file = null gives a frozen picture layer that the caller fills through `seg.i`.
  function segs(r, file, ctx) {
    const S = (id, o) => ({ id, start: 0, stop: ctx.W, startY: 0, stopY: ctx.H, grp: 1, spc: 0, of: 0, on: true, frz: false, bri: 255,
      bm: 0, sel: false, rev: false, mi: false, rY: false, mY: false, tp: false, set: 0, n: '', ...o });
    const pic = file ? { ...r.pic, n: file } : { fx: r.sol, frz: true, col: [K0, K0, K0] };
    if (r.fx < 0) return { seg: [S(0, pic), { id: 1, stop: 0 }], img: 0 };
    const b = r.lay == 'b', fx = S(+!b, { ...r.seg, sel: true, bm: b ? 0 : r.lay == 'w' ? 12 : 6 });
    return b ? { seg: [fx, S(1, { ...pic, bm: 16 })], img: 1 } : { seg: [S(0, pic), fx], img: 0 };
  }

  function preset(r, file, name, bri, ctx, maxseg) {
    const seg = segs(r, file, ctx).seg;
    while (seg.length < maxseg) seg.push({ stop: 0 });
    return { on: true, bri, mainseg: +(r.lay > 'b'), seg, n: name };
  }

  // Global brightness for picture and effect together: never above what the picture alone was given.
  const bri = (r, led, b, ctx) => Math.min(b, Power.fit(led + r.led, ctx));

  // A calmer variant of a recipe, or null when there is none: half the brightness of the effect layer. For a
  // layer on top that is about 3/4 of its opacity.
  const soften = r => r.fx < 0 || r.seg.bri < 16 ? null : { ...r, led: r.led * (r.lay == 'b' ? 0.5 : 0.75), seg: { ...r.seg, bri: r.seg.bri >> 1 } };

  return { features, pool, rank, segs, preset, bri, soften, par, tint };
})();
I18N.add({
  'No effect': '不叠加效果',
  'Just the picture': '只显示图片',
  'The picture already moves': '图片本身已经在动',
  'The picture fills the frame and is best left alone': '图片占满画面，最好保持原样',
  'Changes quickly': '变化较快',
  'Shows very little': '几乎看不到内容',
  'Fills most of the background': '会铺满大部分背景',
  'Keeps its own colours': '颜色不跟随图片',
  'Fine detail blurs behind the soft plate': '细节在柔光前板后会糊掉',
  'Dimmed to stay under {0} mA': '为了不超过 {0} mA 已调暗',
  'Busy pattern over the picture': '图案较碎，会干扰图片',
  'Darkens much of the picture': '会让图片大面积变暗',
  'Does not move': '画面不会动',
  'A few points of light behind the subject': '主体后面有几点亮光',
  'Slow, soft shapes behind the subject': '主体后面是缓慢柔和的色块',
  'Gentle motion in the black area behind the subject': '在主体后面的黑色区域里缓缓流动',
  'The whole picture slowly dims and brightens': '整幅图片缓慢地明暗呼吸',
  'Soft shadows drift slowly over the picture': '柔和的阴影在图片上缓缓移动',
  'Made for LED strips; may look odd on a matrix': '为灯带设计，在矩阵上可能不好看',
  'Not measured on this firmware version': '这个固件版本的效果还没有测量过',
  'Colour fields move across the picture': '色块在图片上流动变化',
});
