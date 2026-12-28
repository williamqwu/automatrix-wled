// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// The Create view: a picture goes in, three automatic steps run, a preset comes out.
(U => {
  const { show, card, cvs, btn, fill, panel, safe, put } = U, wk = el('canvas');
  const N = { faithful: 'Faithful', pixel: 'Pixel art', poster: 'Poster', silhouette: 'Silhouette', blocks: 'Colour blocks', std: 'Standard', hi: 'High contrast', eco: 'Power saver',
    nosubject: 'No clear subject was found, so this picture will not be recognisable at this size. Colour blocks keeps its mood. A picture with one large subject works better.',
    lowsep: 'The subject is hard to tell from its background at this size, so a simpler style is suggested.' };
  // S: the picture being worked on. B: a batch is running. Q: its pictures. lo: first step the pending
  // recalculation starts at. T: what the try-out is doing, as text. halt: ends the wait of the try-out
  // that is running. In S, by recipe key: rec the recording of the try-out, sc what Check measured on it,
  // (0 when the panel sent no frames back), rd set once the recipe had its second, calmer round.
  let S, B = 0, Q, lo = 9, dt, T, halt = () => { };
  // Most pictures one batch takes: a playlist holds 100 entries, and every preset makes presets.json longer.
  const MANY = 50;
  // Global brightness of a recipe: what the estimate allows, and no more than the read-back found to fit.
  const lvl = (s, r) => Math.min(Motion.bri(r, s.f.led, s.bri, Dev.ctx()), (s.sc[r.key] || {}).fit || 255);
  const pv = (fr, ms) => { const cv = cvs(); show(cv, fr, ms); return cv; };
  const fxn = r => r.fx < 0 ? t('No effect') : r.name;
  // What is going on, under the Save button and, while a batch runs, in its box.
  const say = (s, c) => { $('#msg').textContent = $('#bst').textContent = s; $('#msg').className = c || ''; };

  // The work image: the longer side at most `max` pixels, smaller sources as they are.
  function work(src, ms, keep, max) {
    const k = Math.min(1, max / Math.max(src.width, src.height)), cv = keep ? el('canvas') : wk;
    const w = cv.width = Math.round(src.width * k) || 1, h = cv.height = Math.round(src.height * k) || 1, c = cv.getContext('2d', { willReadFrequently: true });
    c.drawImage(src, 0, 0, w, h);
    return { w, h, ms, cv, d: c.getImageData(0, 0, w, h).data };
  }
  // Stills in any format the browser reads. Animated GIFs go through our own decoder (the browser's is
  // not available on plain http), with as many frames as a quarter of the free storage can hold at
  // about 0.3 KB each, 48 at most. Every frame is analysed again on each change, so frames are kept small.
  async function decode(f) {
    let g, im = [];
    try { g = GIF.decode(new Uint8Array(await f.arrayBuffer()), Math.min(48, (Dev.usage().free - 8) * 3.4)); } catch (e) { g = 0; }
    if (g && g.frames[1]) for (const x of g.frames) im.push(work(await createImageBitmap(new ImageData(x.rgba, g.width)), x.delay, !im[0], 96));
    else im = [work(await createImageBitmap(f), 100, 1, 256)];
    im.tot = g ? g.total : 1;
    return im;
  }
  async function load(f, rep) {
    let im;
    stopTry();
    try { im = await decode(f); } catch (e) { throw Error(t('{0} is not a picture this browser can read', f.name)); }
    const feat = Analyze.image(im[0]), crop = Reduce.crop(im[1] ? im : im[0], feat, Dev.ctx());
    // An edited preset starts on what it has now: its effect layer and how that is laid over the picture.
    const now = rep && rep.id && [(Dev.presets[rep.id].seg || []).find(s => s.stop !== 0 && s.fx != Dev.fxId('Image')) || { fx: -1 }].map(s => [s.fx, { 12: 'w', 6: 's' }[s.bm] || 'b'])[0];
    S = { im, feat, crop, rep, now, s0: crop.s, rec: {}, sel: [], cid: 'std' };
    $('#nm').value = rep ? rep.name : f.name.replace(/\.\w+$/, '').slice(0, 24);
    $('#info').textContent = f.name + (im[1] ? ' · ' + t('{0} of {1} frames', im.length, im.tot) : '');
    $('#save').textContent = rep && rep.id ? t('Save changes') : t('Save preset');
    $('#work').hidden = B; $('#batch').hidden = !B; $('#zoom').value = 1;
    say(rep ? rep.id ? t('Saving updates preset {0} and its picture.', rep.id) : t('Saving stores the tuned picture under the same file name, {0}.', rep.img) : '');
    B || U.go('create'); calc(1);
    $('#more').open = S.rk.close.some(r => r.key == S.sel[0]);
  }

  // ---- the three steps: n is the first one that has to run again ----
  function calc(n) {
    const c = Dev.ctx(), im = S.im, ms = im.map(x => x.ms);
    if (n < 2) S.red = Reduce.run(im[0], S.feat, c, S.crop);
    const R = S.red, sty = S.sty || R.order[0], o = R.out[sty];
    if (n < 3) { S.list = im[1] ? Reduce.frames(im, S.feat, c, S.crop, sty) : [o.d]; S.cands = Tune.run(S.list, c, o.m); S.p = 0; }
    const cd = S.cands.find(x => x.id == S.cid);
    if (S.p) { S.out = Tune.apply(S.list, S.p, o.m); Object.assign(S, Tune.fit(S.out, c, Tune.want(c, S.cid))); }
    else { S.out = cd.out; S.bri = cd.bri; S.mA = cd.mA; }
    S.f = Motion.features(S.out, c);
    S.rk = Motion.rank(S.f, c, Dev.effects, Dev.fxdata, Dev.palettes);
    S.all = S.rk.relevant.concat(S.rk.close);
    S.sel = S.sel.filter(k => S.all.some(r => r.key == k));
    if (!S.sel[0]) S.sel = [(S.now && (S.all.find(r => r.fx == S.now[0] && r.lay == S.now[1]) || S.all.find(r => r.fx == S.now[0])) || S.all[0]).key];
    S.rec = {}; S.sc = {}; S.rd = {};
    // An effect that plays behind the picture shows through its exactly black pixels. Black inside the subject
    // is stored one step above black, which the LEDs do not light, so that the subject stays whole.
    const m = !im[1] && o.m, hole = m && m.some(v => !v);
    S.px = S.out.map(d => {
      d = d.slice();
      if (hole) for (let i = 0; i < m.length; i++) if (m[i] && !(d[i * 4] | d[i * 4 + 1] | d[i * 4 + 2])) d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 1;
      return d;
    });
    S.gif = GIF.encode({ width: c.W, height: c.H, frames: S.px.map((rgba, i) => ({ rgba, delay: ms[i] })) });

    drawSrc();
    fill($('#sty'), Reduce.STYLES.map(s => card(pv([R.out[s].d]), t(N[s]), s == R.order[0] && t('Suggested'), s == sty, () => { S.sty = s; soon(2); })));
    $('#note').textContent = R.note ? t(N[R.note]) : '';
    fill($('#cand'), S.cands.map(x => {
      const on = x == cd;
      return card(pv(on ? S.out : x.out, ms), t(N[x.id]), t('{0} mA', Math.round(on ? S.mA : x.mA)), on, () => { S.cid = x.id; S.p = 0; soon(3); });
    }));
    for (const k in cd.p) $('#p-' + k).value = (S.p || cd.p)[k];
    $('#cur').textContent = c.limit ? t('Estimate for this picture: {0} mA of {1} mA', Math.round(S.mA), c.limit) : t('Estimate for this picture: {0} mA', Math.round(S.mA));
    $('#size').textContent = t('Picture file: {0} KB, {1} storage blocks ({2} free)', (S.gif.length / 1024).toFixed(1), Dev.blocksOf(S.gif.length), Dev.usage().free);
    recipes();
    if (!B && !S.quiet && !$('#create').hidden) tryOut();
  }
  const soon = n => { lo = Math.min(lo, n); clearTimeout(dt); dt = setTimeout(safe(() => { n = lo; lo = 9; calc(n); }), 120); };
  U.redo = () => S && soon(1);

  function recipes() {
    const ms = S.im.map(x => x.ms);
    S.cv = {};
    const rc = r => card(S.cv[r.key] = pv(...S.rec[r.key] || [S.out, ms]), fxn(r), t(...r.why), S.sel.includes(r.key), () => {
      const i = S.sel.indexOf(r.key);
      if (!$('#pl').checked) S.sel = [r.key]; else if (i < 0) S.sel.push(r.key); else if (S.sel[1]) S.sel.splice(i, 1);
      recipes();
    });
    fill($('#rel'), S.rk.relevant.map(rc));
    fill($('#close'), S.rk.close.map(rc));
    $('#more').hidden = !S.rk.close[0];
    $('#nclose').textContent = t('{0} more that are close', S.rk.close.length);
    note();
  }
  // What will be saved, next to the Save button: the picture with its first chosen effect as the panel
  // showed it, and the choices in words. Then what the read-back found for that recipe, in plain
  // words first, and what was done about it.
  function note() {
    const rs = S.all.filter(x => S.sel.includes(x.key)), r = rs.find(x => x.key == S.sel[0]), k = S.sc[r.key], b = lvl(S, r), e = $('#rb');
    show($('#out'), ...S.rec[r.key] || [S.out, S.im.map(x => x.ms)]);
    $('#sum').textContent = [t(N[S.sty || S.red.order[0]]), t(N[S.cid]), rs.map(fxn).join(', ')].join(' · ');
    e.className = k && k.bad ? 'bad' : 'hint';
    e.textContent = k ? [k.bad ? k.bad == 'like' ? t('The effect still covers much of the picture.') : t('The effect still darkens the picture a lot.')
      : S.rd[r.key] ? t('The first try hid too much of the picture, so the effect was made calmer.') : t('On the panel the picture stays clear under this effect.'),
      t('From the frames the panel sent back: {0}% like the picture, {1}% of the LEDs lit, {2} mA at the peak.', Math.round(k.like * 100), Math.round(k.lit * 100), Math.round(Dev.ctx().base + b / 255 * k.led)),
      b == k.fit && t('The brightness is lowered to {0} to stay under the limit.', b)].filter(Boolean).join(' ')
      : k === 0 ? t('The panel sent no frames back, so this effect was not measured. Another page may have the preview.') : '';
  }

  // ---- try-out on the panel ----
  const trying = s => { T = s; $('#try').textContent = s ? t('Stop') : t('Try on the panel'); $('#st3').textContent = $('#bst').textContent = s || ''; };
  const stopTry = U.rest = () => { halt(); return panel(() => trying()); };
  // Plays the recipes not yet shown, one after another, and records each effect from the live view.
  // Each recording is measured. A recipe that hides the picture gets one second round in a calmer form,
  // which then takes its place. `sel` limits the round to the chosen recipes.
  function tryOut(sel) {
    const s = S;
    halt();
    return panel(async gone => {
      try {
        for (let rs = sel ? s.all.filter(r => s.sel.includes(r.key)) : ($('#more').open ? s.all : s.rk.relevant).slice(), r, calm; r = rs.shift();) {
          if (gone()) return;
          if (s.rec[r.key]) continue;
          trying(r.fx < 0 ? t('Showing the picture on the panel…') : r == calm ? t('Trying {0} again, calmer…', r.name) : t('Trying {0} on the panel…', r.name));
          const b = lvl(s, r);
          await put(s.px[0], r, b);
          if (gone()) return;
          // Leave out the first 0.3 s, while the layers settle; a still effect may send a single frame.
          const g = await Promise.race([Dev.grab(r.fx < 0 ? 1200 : 2200), new Promise(f => { halt = () => f([]); })]), fr = g.slice(g.findIndex(x => x.t > g[0].t + 300));
          if (gone()) return;
          // The picture alone keeps the preview worked out here, which also plays an animation.
          if (r.fx < 0) s.rec[r.key] = [s.out, s.im.map(x => x.ms)];
          else if (fr[0]) {
            const k = Check.run(fr.map(x => x.d), s.px[0], b, Dev.ctx()), r2 = k.bad && !s.rd[r.key] && Motion.soften(r);
            if (r2) {
              s.rd[r.key] = 1;
              for (const l of [s.all, s.rk.relevant, s.rk.close]) if (l.includes(r)) l[l.indexOf(r)] = r2;
              rs.unshift(calm = r2);
              continue;
            }
            s.sc[r.key] = k;
            show(s.cv[r.key], ...s.rec[r.key] = [fr.map(x => x.d), fr.map((x, i) => i ? x.t - fr[i - 1].t : 70)]);
          } else s.sc[r.key] = 0;
          if (s == S) note();
        }
      } finally { if (!gone()) trying(); }
    });
  }

  // ---- save ----
  async function save() {
    const c = Dev.ctx(), name = $('#nm').value.trim() || 'Automatrix', rs = S.all.filter(r => S.sel.includes(r.key)), rep = S.rep, id = +$('#pid').value;
    const bri = r => lvl(S, r), base = Dev.safeName(name);
    let file = rep ? rep.img : base + '.gif', ids = [id];
    say(t('Saving…'));
    await stopTry();
    // A link that keeps no files stores the pixels in its own way, and may say itself what became of them.
    if (!api.caps.gif) { const m = await api.savePixels(id, name, S.px[0], bri(rs[0])); if (typeof m == 'string') return say(m); }
    else {
      for (let i = 2; !rep && Dev.files.some(f => f.name == file); i++) file = base.slice(0, 20) + '_' + i + '.gif';
      ids = (await Dev.save({ file, gif: S.gif, into: rep && rep.id, playlist: rs[1] && { name, sec: +$('#sec').value || 30 },
        presets: rs.map(r => Motion.preset(r, file, rs[1] ? (name + ' ' + r.name).slice(0, 32) : name, bri(r), c, Dev.info.leds.maxseg)) })).ids;
    }
    let v = await Dev.verify(), b = 0;
    if (v.pegged && !rs[1] && api.caps.lists) {
      // Closing the loop: the estimate was too low for this picture with this effect. Step the brightness
      // down on the panel until the limiter lets go, then store that brightness in the preset.
      b = bri(rs[0]);
      for (let i = 0; i < 5 && v.pegged && b > 8; i++) { b = Math.round(b * .82); await api.post({ bri: b }); v = await Dev.verify(); }
      await Dev.writePresets(p => { p[ids[0]].bri = b; }, 'dim ' + file);
      await Dev.apply(ids[0]);
    }
    say(t('Saved as preset {0}.', ids.join(', ')) + ' ' + (v.pegged
      ? t('The current reaches the limit of {0} mA, so the firmware dims the picture. Choose Power saver or lower the brightness, then save again.', v.limit)
      : b ? t('The brightness was lowered to {0} to stay under the limit of {1} mA.', b, v.limit) : t('The panel draws {0} mA.', v.pwr)), v.pegged ? 'bad' : 'ok');
    return ids;
  }
  // ---- several pictures at once ----
  // Every picture of Q runs through the steps with the defaults, out of sight, is tried on the panel
  // with its first recipe, measured and saved; a card each says what became of it. Then the presets are
  // joined in a playlist. What counts as saved is read from the device: a preset is the picture's when
  // it is new there, also when the answer to the request that wrote it was lost. A batch that stopped
  // (Cancel, the device away, a picture that failed) can go on with the pictures that have no preset
  // yet. In Q: f the file, c its card, id its preset; Q.n the name of the playlist, by which it is found
  // again when the batch goes on.
  const batch = safe(async () => {
    const [hd, , pg, row, list] = $('#batch').children, n = Q.length, ids = () => Dev.list().map(x => x.id), got = () => Q.filter(x => x.id).map(x => x.id);
    const pl = () => (Dev.list().find(x => x.name == Q.n) || {}).id;
    // Cancel while it runs; afterwards the way to the presets, and the way on while something is left to do.
    const act = () => { [...row.children].forEach((b, i) => { b.hidden = i ? B || i < 2 && got().length == n && pl() : !B; }); };
    B = 1; S = 0; $('#work').hidden = true; $('#batch').hidden = false; act();
    try {
      for (const [i, x] of Q.entries()) {
        if (x.id) continue;
        if (!B) break;
        hd.textContent = t('Picture {0} of {1}: {2}', i + 1, n, x.f.name); pg.value = got().length / n;
        if (!x.c) list.append(x.c = el('div', { class: 'card' }, cvs(), el('b', {}, x.f.name.replace(/\.\w+$/, '')), el('small')));
        const was = ids(), cv = x.c.firstChild, m = x.c.lastChild;
        let bad = '';
        try {
          await load(x.f);
          show(cv, S.out, S.im.map(y => y.ms));
          await tryOut(1);
          if (S.rec[S.sel[0]]) show(cv, ...S.rec[S.sel[0]]);
          if (B) await save();
        } catch (e) { bad = e.message; await Dev.loadPresets().catch(() => { }); }
        x.id = ids().find(k => !was.includes(k));
        m.textContent = x.id ? '#' + x.id + ' · ' + fxn(S.all.find(r => r.key == S.sel[0])) : bad || t('Stopped.');
        m.className = x.id ? '' : 'bad';
        // Without the device the rest would only fail one by one.
        if (bad && !Dev.online) B = 0;
      }
      let s = t('{0} of {1} pictures are saved as presets.', got().length, n);
      if (B && got()[1]) try { await Dev.makePlaylist(got(), 30, Q.n, pl()); s += ' ' + t('The panel plays them as the playlist {0}.', Q.n); } catch (e) { s += ' ' + e.message; await Dev.loadPresets().catch(() => { }); }
      hd.textContent = (B ? '' : t('Stopped.') + ' ') + s;
    } finally { B = S = 0; pg.value = got().length / n; say(''); act(); }
  });
  // One picture opens in the steps; several at once are a batch.
  U.take = safe(async (fs, rep) => {
    fs = [...fs].filter(f => /^image/.test(f.type)).sort((a, b) => a.name.localeCompare(b.name, 0, { numeric: true }));
    if (B || !fs[0]) return B || toast(t('That is not a picture file'), 'bad');
    if (rep || !fs[1] || !api.caps.gif) return load(fs[0], rep);
    if (fs[MANY]) { toast(t('Only the first {0} of {1} pictures are used', MANY, fs.length)); fs.length = MANY; }
    Q = fs.map(f => ({ f })); Q.n = t('Batch {0}', stamp());
    $('#batch').lastChild.replaceChildren();
    U.go('create');
    return batch();
  });

  // ---- crop ----
  // The picture is drawn at 200 of the 256 pixels, so that a crop that reaches outside it stays visible.
  function drawSrc() {
    const c = $('#src').getContext('2d'), im = S.im[0], r = S.crop, k = 200 / Math.max(im.w, im.h), x = (256 - im.w * k) / 2, y = (256 - im.h * k) / 2;
    c.clearRect(0, 0, 256, 256);
    c.imageSmoothingEnabled = k < 3;
    c.drawImage(im.cv, x, y, im.w * k, im.h * k);
    c.fillStyle = 'rgba(0,0,0,.6)'; c.strokeStyle = '#fff';
    c.beginPath(); c.rect(0, 0, 256, 256); c.rect(x + r.x * k, y + r.y * k, r.s * k, r.s * k); c.fill('evenodd');
    c.strokeRect(x + r.x * k + .5, y + r.y * k + .5, r.s * k - 1, r.s * k - 1);
  }
  // Moves the crop by (dx, dy) picture pixels and gives it the side s, around its centre.
  function move(dx, dy, s) {
    const c = S.crop, im = S.im[0], fit = (v, max) => Math.round(clamp(v + (c.s - s) / 2, -s / 2, max - s / 2));
    s = Math.round(clamp(s, 4, 2 * Math.max(im.w, im.h)));
    c.x = fit(c.x + dx, im.w); c.y = fit(c.y + dy, im.h); c.s = s;
    $('#zoom').value = S.s0 / s;
    drawSrc(); soon(1);
  }

  U.create = () => {
    const pick = o => { const f = el('input', { type: 'file', hidden: true, ...o, onchange: () => { U.take(f.files); f.value = ''; } }); return f; };
    const file = pick({ accept: 'image/*', multiple: api.caps.gif }), dir = pick({ webkitdirectory: true });
    // The pictures of a drop. A dropped folder gives the pictures in it, with those of its sub-folders.
    // The entries have to be taken before the first wait: the browser empties the drop after that.
    const dropped = async d => {
      const es = [...d.items].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean), fs = [];
      if (!api.caps.gif || !es.some(e => e.isDirectory)) return d.files;
      const walk = async e => {
        if (e.isFile) fs.push(await new Promise((ok, no) => e.file(ok, no)));
        else for (let rd = e.createReader(), l; (l = await new Promise((ok, no) => rd.readEntries(ok, no)))[0];) for (const x of l) await walk(x);
      };
      for (const e of es) await walk(e);
      return fs;
    };
    const step = (n, s, ...kids) => el('div', { class: 'box' }, el('h2', {}, el('i', {}, n), s), kids);
    const sl = (k, s, min, max) => el('label', { class: 'f' }, el('span', {}, s), el('input', { id: 'p-' + k, type: 'range', min, max, oninput: e => {
      S.p = S.p || { ...S.cands.find(x => x.id == S.cid).p }; S.p[k] = +e.target.value; soon(3);
    } }));
    const src = el('canvas', { id: 'src', width: 256, height: 256, tabindex: 0, role: 'img', 'aria-label': t('Crop: drag or use the arrow keys to move, scroll or use the slider to zoom'),
      onpointerdown: e => src.setPointerCapture(e.pointerId),
      onpointermove: e => { const k = 1.28 * Math.max(S.im[0].w, S.im[0].h) / src.clientWidth; if (e.buttons) move(e.movementX * k, e.movementY * k, S.crop.s); },
      onwheel: e => { e.preventDefault(); move(0, 0, S.crop.s * (e.deltaY < 0 ? .9 : 1.1)); },
      onkeydown: e => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], s = S.crop.s; if (d) { e.preventDefault(); move(d[0] * s / 16, d[1] * s / 16, s); } } });
    const pl = el('input', { id: 'pl', type: 'checkbox', onchange: () => { if (!pl.checked) S.sel.length = 1; recipes(); } });
    document.ondragover = e => { e.preventDefault(); document.body.className = 'over'; };
    document.ondragleave = document.ondrop = safe(async e => { e.preventDefault(); document.body.className = ''; const fs = e.type == 'drop' && await dropped(e.dataTransfer); if (fs && fs[0]) U.take(fs); });
    document.onpaste = e => e.clipboardData.files[0] && U.take(e.clipboardData.files);
    return el('section', { id: 'create' },
      el('button', { id: 'drop', type: 'button', onclick: () => file.click() }, t('Drop a picture or a folder here, paste a picture, or click to choose a file. Several pictures at once become a playlist.')), file, dir,
      api.caps.gif && 'webkitdirectory' in dir && el('div', {}, btn(t('Choose a folder'), () => dir.click())),
      el('div', { id: 'batch', class: 'box', hidden: true }, el('b'), el('div', { id: 'bst', class: 'hint' }), el('progress'),
        el('div', { class: 'row' }, btn(t('Cancel'), () => { B = 0; halt(); }), btn(t('Go on with the rest'), batch, 'pri'), btn(t('Presets'), () => U.go('presets'))), el('div', { class: 'cards' })),
      el('div', { id: 'work', class: 'stack', hidden: true },
        // What will be saved, and the button that saves it, before the steps that lead there.
        el('div', { class: 'box two' }, el('canvas', { id: 'out', class: 'led', width: 160, height: 160 }),
          el('div', { class: 'stack' }, el('div', { class: 'row' }, el('label', { class: 'f' }, el('span', {}, t('Preset name')), el('input', { id: 'nm', maxlength: 24 })),
            el('label', { class: 'f', hidden: api.caps.gif }, el('span', {}, t('Preset number (replaces what is stored there)')), el('input', { id: 'pid', type: 'number', value: 1, min: 1, max: 250 })),
            btn('', async e => { e.target.disabled = true; try { await save(); } catch (x) { say(x.message, 'bad'); } e.target.disabled = false; }, 'pri', { id: 'save' })),
            el('b', { id: 'sum' }), el('div', { id: 'rb' }), el('div', { id: 'size', class: 'hint' }), el('div', { id: 'msg' }))),
        step(1, t('Reduce'), el('div', { class: 'two' },
          el('div', { class: 'stack' }, src, el('input', { id: 'zoom', type: 'range', min: .25, max: 4, step: .05, 'aria-label': t('Zoom'), oninput: e => move(0, 0, S.s0 / e.target.value) }), el('div', { id: 'info', class: 'hint' })),
          el('div', { class: 'stack' }, el('div', { id: 'sty', class: 'cards' }), el('div', { id: 'note' })))),
        step(2, t('Tune'), el('div', { class: 'two' },
          el('div', { class: 'stack' }, sl('bri', t('Picture brightness'), -100, 100), sl('con', t('Contrast'), -100, 100), sl('sat', t('Saturation'), -100, 100), sl('cut', t('Dark cutoff'), 0, 120)),
          el('div', { class: 'stack' }, el('div', { id: 'cand', class: 'cards' }), el('div', { id: 'cur' })))),
        step(3, t('Motion'), el('div', { class: 'row' }, btn('', () => { S.quiet = T; if (T) { trying(); stopTry(); } else { S.rec = {}; tryOut(); } }, '', { id: 'try' }), el('span', { id: 'st3', class: 'hint' })),
          el('div', { id: 'rel', class: 'cards' }),
          el('details', { id: 'more', ontoggle: e => e.target.open && !B && !S.quiet && tryOut() }, el('summary', { id: 'nclose' }), el('div', { id: 'close', class: 'cards' })),
          el('div', { class: 'row', hidden: !api.caps.gif }, el('label', { class: 'chk' }, pl, t('Playlist: pick two or more')), el('label', { class: 'chk' }, t('Seconds per effect'), el('input', { id: 'sec', type: 'number', value: 30, min: 1, max: 3600 }))))));
  };
})(UI);
