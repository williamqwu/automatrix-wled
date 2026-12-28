// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// Light charades: nobody draws. Whoever holds the phone picks one of six effects of the panel, a palette
// and how fast and how strong it plays, and the others guess what that light is meant to be. The effects
// run in the firmware; the page only sets them. Adds to Party.
(() => {
  const P = Party, G = P.game;
  // Palettes that differ at a glance, by the names the firmware gives them. The first stands for the
  // colours the effect has by itself.
  const PALS = ['Default', 'Fire', 'Lava', 'Sunset', 'Orangery', 'Party', 'Rainbow', 'Forest', 'Ocean', 'Icefire', 'Aurora', 'Sakura', 'Magenta'];
  let all;
  // The effects to choose from: those made for a matrix that do not listen to sound.
  const pool = () => all = all || Motion.pool(Dev.effects, Dev.fxdata).filter(e => e.dim.includes('2') && !/[vf]/.test(e.m[3] || ''));
  const mix = a => a.map(x => [Math.random(), x]).sort((x, y) => x[0] - y[0]).map(x => x[1]);
  // Six effects for a word: up to two that may suit it, the rest by chance, in any order. Not the whole
  // list: a choice among fifty is no fun on a phone.
  const deal = word => {
    const hint = (Words.FX[word] || '').split(','), fit = pool().filter(e => hint.includes(e.name)).slice(0, 2);
    return mix(fit.concat(mix(pool().filter(e => !fit.includes(e)))).slice(0, 6)).map(e => e.id);
  };
  const pals = () => PALS.filter((n, i) => !i || Dev.palettes.includes(n));
  const send = throttle(() => {
    const f = G.fx, e = f && pool().find(e => e.id == f.ids[f.sel]);
    if (e) Stage.light(e, { sx: f.sx, ix: f.ix, ...f.pal > 0 && { pal: Dev.palettes.indexOf(pals()[f.pal]) } });
  }, 120);
  function choose(i) {
    const f = G.fx, p = Motion.par(pool().find(e => e.id == f.ids[i]).m, 0);
    P.begin();
    f.sel = i; f.sx = p.sx; f.ix = p.ix;
    P.ui(); P.save(); send();
  }
  // Fills the place of the board with the six cards and the three sliders.
  P.cards = box => {
    if (!G.fx || !G.fx.ids.every(id => pool().some(e => e.id == id))) G.fx = { ids: deal(G.word), sel: -1, pal: 0, sx: 128, ix: 128 };
    const f = G.fx, pl = pals(), pct = v => Math.round(v / 2.55) + ' %';
    const slide = (k, label, max, show) => {
      const o = el('output', {}, show(f[k]));
      return el('label', { class: 'f sl' }, el('span', {}, label + ': ', o),
        el('input', { type: 'range', id: 'l-' + k, min: 0, max, value: f[k], disabled: f.sel < 0, oninput: e => { f[k] = +e.target.value; o.textContent = show(f[k]); P.save(); send(); } }));
    };
    box.replaceChildren(
      el('div', { class: 'fxs' }, f.ids.map((id, i) => P.btn(Dev.effects[id], () => choose(i), i == f.sel ? 'on' : '', { 'aria-pressed': '' + (i == f.sel) }))),
      slide('pal', t('Palette'), pl.length - 1, v => v ? pl[v] : t('Its own colours')), slide('sx', t('Speed'), 255, pct), slide('ix', t('Intensity'), 255, pct),
      P.btn(t('Six other effects'), () => { G.fx = null; P.ui(); P.save(); }, '', { id: 'l-more' }));
  };
})();
