// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// The Party page beyond one drawing: Options, the drawings of tonight (kept on the phone, saved to the
// panel only when asked), and ready-made pictures to guess. Adds to Party.
(() => {
  const P = Party, O = P.opt, G = P.game, btn = P.btn;
  // What goes wrong is told to the user.
  const safe = f => async (...a) => { try { return await f(...a); } catch (e) { toast(e.message, 'bad'); } };
  // A button in a dialog that opens something else: the dialog goes first.
  const leave = f => (...a) => { $('#dlg').close(); return f(...a); };

  // ---- pictures to guess ----
  // Any picture as one of the panel's size, the way the main page reduces it, with a number that says
  // how hard it is to recognise: the share of cells that mix several colours, less the contrast between
  // subject and background.
  function shrink(src) {
    const c = Dev.ctx(), k = Math.min(1, 256 / Math.max(src.width, src.height)), cv = el('canvas'),
      w = cv.width = Math.round(src.width * k) || 1, h = cv.height = Math.round(src.height * k) || 1, g = cv.getContext('2d', { willReadFrequently: true });
    g.drawImage(src, 0, 0, w, h);
    const im = { w, h, ms: 100, cv, d: g.getImageData(0, 0, w, h).data }, R = Reduce.run(im, Analyze.image(im), c), o = R.out[R.order[0]];
    return { px: Tune.run([o.d], c, o.m)[0].out[0], hard: o.mixed - o.sep };
  }
  P.shrink = shrink;
  // Photos from the phone. They are reduced in the browser; the panel gets 256 dots of each, and nothing
  // is stored. The easiest come first, the ones that are hard to recognise last.
  async function photos(files) {
    const list = [];
    for (const f of files) {
      try { list.push(shrink(await createImageBitmap(f))); } catch (e) { toast(t('{0} is not a picture this browser can read', f.name), 'bad'); }
    }
    if (!list[0]) return;
    list.sort((a, b) => a.hard - b.hard).forEach((q, i) => { q.label = t('Picture {0} of {1}', i + 1, list.length); });
    P.play(list);
  }
  // Emoji, by number. The pictures belong to whoever made the phone: nothing of them is in this page,
  // the browser draws them from its own font, so they look different from phone to phone. [untested on
  // a panel: whether sixteen by sixteen dots are enough to recognise them]
  const EMOJI = ('1f34e 1f34c 1f352 1f347 1f349 1f353 1f34b 1f350 1f955 1f33d 1f344 1f345 1f383 1f36a 1f369 1f382 1f355 1f354 1f35f 1f366 1f36d 1f9c0 '
    + '1f431 1f436 1f430 1f43c 1f438 1f435 1f437 1f42e 1f981 1f98a 1f419 1f420 1f41d 1f98b 1f422 1f40d 1f427 1f424 1f989 1f433 1f980 1f41e '
    + '1f31e 1f319 2b50 1f308 2601 26a1 1f525 1f4a7 2744 1f30b 1f335 1f332 1f334 1f33b 1f339 1f340 '
    + '1f680 1f697 1f68c 1f6b2 2708 26f5 1f681 1f682 1f3e0 1f3f0 1f3a1 26fa '
    + '2764 1f511 1f514 1f4a1 1f388 1f381 1f3b8 1f941 1f3ba 2602 1f451 1f48e 1f453 1f45f 1f3a9 26bd 1f3c0 1f3b2 1f47b 1f916 1f47d 2693').split(' ');
  function emoji() {
    const cv = el('canvas', { width: 160, height: 160 }), g = cv.getContext('2d', { willReadFrequently: true }), list = [];
    g.font = '120px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const x of EMOJI.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).slice(0, 16)) {
      const label = String.fromCodePoint(parseInt(x[1], 16), 0xFE0F);
      g.clearRect(0, 0, 160, 160); g.fillText(label, 80, 86);
      // a phone without a picture for this one draws nothing, or an empty box in one colour
      const d = g.getImageData(0, 0, 160, 160).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) n += d[i + 3] > 128 && Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 60;
      if (n > 800) list.push({ ...shrink(cv), label });
    }
    if (!list[0]) return toast(t('This browser has no emoji pictures.'), 'bad');
    P.play(list.sort((a, b) => a.hard - b.hard).slice(0, 8));
  }
  P.emoji = emoji;

  // ---- the drawings of tonight ----
  // A drawing as an animated GIF of its strokes, twelve times the size, for the phone.
  function film(p) {
    const c = Dev.ctx(), b = Board.make(c.W, c.H, p.c || 1), k = 12, W = c.W * k, H = c.H * k;
    b.load(p.s || []);
    // a flipbook: its pictures, four times round. Else the strokes, where they are known.
    const loop = p.f ? [0, 1, 2, 3].flatMap(() => p.f.map(Board.unhex)) : null, fr = loop || (b.strokes[0] && Board.hex(b.px) == p.h ? Board.replay(b, 40) : [Board.unhex(p.h)]);
    const up = px => {
      const o = new Uint8ClampedArray(W * H * 4);
      for (let i = 0; i < o.length; i += 4) o.set([11, 12, 14, 255], i);
      for (let i = 0; i < c.n; i++) {
        if (!(px[i * 4] | px[i * 4 + 1] | px[i * 4 + 2])) continue;
        for (let v = 1; v < k - 1; v++) for (let u = 1; u < k - 1; u++) o.set(px.subarray(i * 4, i * 4 + 3), (((i / c.W | 0) * k + v) * W + i % c.W * k + u) * 4);
      }
      return o;
    };
    return GIF.encode({ width: W, height: H, frames: fr.map((px, i) => ({ rgba: up(px), delay: loop ? 380 : i == fr.length - 1 ? 3000 : 90 })) });
  }
  P.film = film;
  // Saves drawings to the panel as presets, and as a playlist when there are several. This is the one
  // place where the Party page writes to the device, and it ends the party: the panel is given back first.
  async function keep(list, motion) {
    const c = Dev.ctx(), ids = [];
    await P.stop();
    for (const [k, p] of list.entries()) {
      toast(t('Saving drawing {0} of {1}…', k + 1, list.length));
      // a flipbook moves by itself and gets no effect
      const pics = (p.f || [p.h]).map(Board.unhex), f = Motion.features(pics, c), rk = Motion.rank(f, c, Dev.effects, Dev.fxdata, Dev.palettes).relevant,
        r = motion && !p.f && rk.find(r => r.fx >= 0) || rk.find(r => r.fx < 0), file = 'party_' + stamp().slice(4) + '_' + k + '.gif',
        bri = Motion.bri(r, f.led, Math.min(Tune.want(c), Power.fit(f.led, c)), c), name = (p.w ? t(p.w) : t('Drawing {0}', k + 1)).slice(0, 32);
      ids.push(...(await Dev.save({ file, gif: GIF.encode({ width: c.W, height: c.H, frames: pics.map(px => ({ rgba: px, delay: p.f ? 380 : 100 })) }),
        presets: [Motion.preset(r, file, name, bri, c, Dev.info.leds.maxseg)] })).ids);
    }
    if (ids[1]) await Dev.makePlaylist(ids, 20, t('Tonight'));
    toast(ids[1] ? t('Saved {0} drawings and a playlist of them. The panel is playing it.', ids.length) : t('Saved the drawing as preset {0}.', ids[0]), 'ok');
  }
  function gallery() {
    P.cover();
    const c = Dev.ctx(), u = Dev.usage(), sel = new Set(), msg = el('div', { class: 'hint', id: 'gmsg' }),
      motion = el('input', { type: 'checkbox', checked: true, id: 'gmotion' });
    const say = () => {
      msg.textContent = !P.pics[0] ? t('No drawings yet. Every finished drawing is kept here, on this phone.')
        : !sel.size ? t('Tap the drawings you want.')
          : api.caps.files ? t('{0} chosen. On the panel they stay until somebody deletes them, and everybody on the network can see them. They take about {1} KB; {2} of {3} storage blocks are free.', sel.size, (sel.size * 1.5).toFixed(1), u.free, u.total)
            : t('{0} chosen.', sel.size);
    };
    const cards = P.pics.map((p, i) => {
      const cv = el('canvas', { width: 96, height: 96 });
      P.render(cv, Board.unhex(p.h), c.W);
      return el('button', { class: 'card', type: 'button', 'aria-pressed': 'false', onclick: e => {
        sel.has(i) ? sel.delete(i) : sel.add(i);
        e.currentTarget.setAttribute('aria-pressed', '' + sel.has(i)); say();
      } }, cv, el('small', {}, p.w ? t(p.w) : ''));
    });
    const act = f => safe(async () => {
      const list = [...sel].sort((a, b) => a - b).map(i => P.pics[i]);
      if (list[0]) await f(list);
    });
    say();
    dialog(t('Drawings of tonight'), el('div', { class: 'stack' }, el('div', { class: 'cards' }, cards), msg,
      api.caps.files && el('label', { class: 'chk' }, motion, t('With a gentle effect behind the drawing')),
      el('div', { class: 'row' },
        api.caps.files && btn(t('Save to the panel'), act(leave(list => keep(list, motion.checked))), 'pri', { id: 'gsave' }),
        btn(t('Download as GIF'), act(async list => { for (const p of list) { download(new Blob([film(p)], { type: 'image/gif' }), 'party-' + stamp() + '.gif'); await sleep(1100); } }), '', { id: 'ggif' }),
        btn(t('Delete'), act(list => { P.pics = P.pics.filter(p => !list.includes(p)); store.set('party.pics', P.pics); $('#dlg').close(); gallery(); }), '', { id: 'gdel' }))),
    { ok: t('Done'), cancel: null });
  }
  P.gallery = gallery;

  // ---- Options ----
  // Where the main page is: next to this one on the hosted site, and on the device when it is there.
  const home = () => '__TARGET__' == 'party-site' ? './' : (Dev.files || []).some(f => f.name.startsWith('automatrix.htm')) && 'automatrix.htm';
  P.home = () => home() && el('a', { id: 'home', href: home() + location.search }, t('Automatrix: pictures and presets'));
  P.options = () => {
    const sel = (id, label, v, list, f) => el('label', { class: 'f' }, el('span', {}, label),
      el('select', { id, onchange: e => { f(e.target.value); P.apply(); sync(); } }, list.map(o => el('option', { value: '' + o[0], selected: '' + o[0] == '' + v }, o[1]))));
    const chk = (k, label, v = O[k]) => el('label', { class: 'chk' }, el('input', { type: 'checkbox', id: 'o-' + k, checked: !!v, onchange: e => { O[k] = e.target.checked; P.apply(); sync(); } }), label);
    const mine = el('textarea', { id: 'mine', rows: 3, placeholder: t('One word per line'), onchange: () => { O.mine = mine.value; G.word = ''; P.apply(); } });
    const file = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, id: 'qfile', onchange: safe(async () => { const f = [...file.files]; $('#dlg').close(); await photos(f); }) });
    const own = el('label', { class: 'f' }, el('span', {}, t('Our own words. They stay in this browser.')), mine), zero = btn(t('Reset the score'), () => { G.score = [0, 0]; P.apply(); }, '', { id: 'o-reset' });
    // What belongs to a switch shows while the switch is on.
    const sync = () => { own.hidden = O.words != 'mine'; zero.hidden = !O.score; };
    mine.value = O.mine;
    sync();
    P.cover();
    dialog(t('Options'), el('div', { class: 'stack' },
      el('div', { class: 'hint' }, t('Everything here is off until you turn it on. Who draws, who guessed it and whose turn it is, you settle by talking.')),
      btn(t('Quick game: easy words, 60 seconds, score'), leave(() => { O.words = 'easy'; O.timer = 60; O.score = true; G.word = ''; P.apply(); }), '', { id: 'o-quick' }),
      sel('o-words', t('Give a word to draw'), O.words, [['off', t('Off: we think of one ourselves')], ['easy', t('Easy words')], ['medium', t('Medium words')], ['hard', t('Hard words')], ['all', t('All words')],
        ['mine', t('Our own words')]], v => { O.words = v; G.word = ''; }),
      own,
      sel('o-timer', t('Timer, from the first stroke'), O.timer, [[0, t('Off')], ...[45, 60, 90, 120].map(s => [s, t('{0} seconds', s)])], v => { O.timer = +v; }),
      el('div', { class: 'row' }, chk('score', t('Score for two teams')), zero),
      chk('reveal', t('Draw first, then reveal it step by step')),
      chk('replay', t('At the end, play the strokes again')),
      chk('alive', t('At the end, let the drawing move')),
      el('details', { id: 'o-more', open: O.rule != 'off' || O.flip || O.light }, el('summary', {}, t('More ways to play')), el('div', { class: 'stack' },
        sel('o-rule', t('Rule card: a drawing with a twist'), O.rule, [['off', t('Off')], ['any', t('Another one for every drawing')], ...Rules.CARDS.map(r => [r, t(P.CARD[r][0])])], v => { O.rule = v; }),
        chk('flip', t('Flipbook: two to four pictures that the panel plays in turn')),
        chk('light', t('Light charades: no drawing, an effect of the panel shows the word')),
        chk('big', t('Large cells (8×8), for a soft front plate'), P.big()),
        el('div', { class: 'row' }, btn(t('Photos to guess'), () => file.click(), '', { id: 'o-photos' }), file, btn(t('Emoji to guess'), leave(safe(emoji)), '', { id: 'o-emoji' })))),
      el('div', { class: 'row' }, btn(t('Several phones'), leave(() => P.phones()), '', { id: 'o-phones' }), btn(t('Drawings of tonight ({0})', P.pics.length), leave(gallery), '', { id: 'o-pics' }),
        btn(t('End the party'), leave(safe(P.end)), '', { id: 'o-end' })),
      el('div', { class: 'row' }, btn('English', () => { P.save(); I18N.set('en'); }, I18N.lang == 'en' ? 'on' : ''), btn('\u4e2d\u6587', () => { P.save(); I18N.set('zh'); }, I18N.lang == 'zh' ? 'on' : ''), P.home()),
      el('small', {}, 'Automatrix for WLED __VERSION__')), { ok: t('Done'), cancel: null });
  };
})();
