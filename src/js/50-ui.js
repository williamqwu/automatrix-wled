// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// The interface frame: LED preview, top bar, side panel, Presets and Settings. The Monitor view is in
// 52-monitor.js, the Create view in 55-create.js.
const UI = (() => {
  const U = {}, tiny = el('canvas'), anims = new Set();
  let tk = 0, q = Promise.resolve(), sig;
  const btn = U.btn = (s, f, c, o) => el('button', { class: 'btn ' + (c || ''), type: 'button', onclick: f, ...o }, s);
  const cvs = U.cvs = () => el('canvas', { class: 'led', width: 160, height: 160 * Dev.H() / Dev.W() });
  const ext = U.ext = (p, s) => api.base && el('a', { href: api.base + p, target: '_blank' }, s + ' ↗');
  // Wraps a handler: what goes wrong is told to the user.
  const safe = U.safe = f => async (...a) => { try { return await f(...a); } catch (e) { toast(e.message, 'bad'); } };

  // The LED preview: black, a soft underlay for the diffusion, one round dot per pixel. d is RGB or RGBA.
  // How far the light spreads and how grey an unlit LED looks come from the front plate, or from a
  // photo of the panel once one was measured (Settings, Calibrate with a photo).
  const led = U.led = (cv, d) => {
    const w = Dev.W(), h = Dev.H(), n = d.length / w / h, k = cv.width / w, c = cv.getContext('2d'), im = new ImageData(w, h);
    const q = Cal.look(Prefs.get('cal'), Prefs.get('panel') == 'soft'), f = q.floor * 255 | 0;
    for (let i = 0, j = 0; j < d.length; j += n, i += 4) { im.data[i] = d[j]; im.data[i + 1] = d[j + 1]; im.data[i + 2] = d[j + 2]; im.data[i + 3] = 255; }
    tiny.width = w; tiny.height = h; tiny.getContext('2d').putImageData(im, 0, 0);
    c.fillStyle = '#000'; c.fillRect(0, 0, cv.width, cv.height);
    c.globalAlpha = q.glow; c.drawImage(tiny, 0, 0, cv.width, cv.height); c.globalAlpha = 1;
    for (let y = 0, j = 0; y < h; y++) for (let x = 0; x < w; x++, j += n) {
      const lit = d[j] + d[j + 1] + d[j + 2] > 8;
      c.fillStyle = lit ? `rgb(${d[j]},${d[j + 1]},${d[j + 2]})` : `rgb(${f},${f},${f})`;
      c.beginPath(); c.arc((x + .5) * k, (y + .5) * k, k * (lit ? .37 : .2), 0, 7); c.fill();
    }
  };
  // Shows frames (a list of pixel arrays) with their delays in a preview; one timer animates them all.
  const show = U.show = (cv, fr, ms) => { cv.a = { fr, ms, i: 0, at: 0 }; led(cv, fr[0]); fr[1] ? anims.add(cv) : anims.delete(cv); };
  setInterval(() => {
    const now = performance.now();
    for (const cv of anims) {
      const a = cv.a;
      if (!cv.isConnected) anims.delete(cv);
      else if (now >= a.at) { a.i = (a.i + 1) % a.fr.length; a.at = now + (a.ms[a.i] || 100); led(cv, a.fr[a.i]); }
    }
  }, 40);
  // One card for styles, candidates, recipes and presets: a real button with a picture, a title and a line of text.
  U.card = (pic, title, sub, on, click) => el('button', { class: 'card', type: 'button', 'aria-pressed': '' + !!on, onclick: click }, pic, el('b', {}, title), sub && el('small', {}, sub));
  // Replaces the children of a box (empty entries are left out) and keeps the keyboard focus where it was.
  const fill = U.fill = (box, kids) => {
    const i = [...box.children].findIndex(k => k.contains(document.activeElement));
    box.replaceChildren(...kids.filter(Boolean));
    const k = box.children[i];
    if (k) (k.querySelector('button') || k).focus();
  };
  // Whatever borrows the panel goes through one queue and gives the panel back at the end, unless a
  // later job has taken over or the job asks to keep its picture up (returns true).
  const panel = U.panel = f => {
    const my = ++tk;
    return q = q.then(async () => {
      let hold;
      try { hold = await f(() => my != tk); } finally { if (!hold && my == tk) await Dev.trial.stop(); }
    }).catch(e => toast(e.message, 'bad'));
  };

  // Puts a picture with the layers of a recipe on the panel.
  const put = U.put = async (px, r, bri) => {
    const g = Motion.segs(r, null, Dev.ctx());
    await Dev.trial.show(px, g.seg, g.img, bri);
  };

  // ---- top bar and side panel ----
  const go = U.go = v => {
    for (const s of $$('#main>section')) s.hidden = s.id != v;
    for (const b of $$('.tab')) b.setAttribute('aria-pressed', b.value == v);
    if (v != 'create') U.rest();
    if (v == 'presets') presets();
    if (v == 'monitor') U.mon();
  };
  // What the panel shows, in words.
  const now = U.now = () => {
    const s = Dev.state, nm = id => (Dev.list().find(x => x.id == id) || { name: '#' + id }).name;
    return Dev.trial.on ? t('Showing: try-out') : s.pl > 0 ? t('Showing: playlist {0}', nm(s.pl)) : s.ps > 0 ? t('Showing: preset {0}', nm(s.ps))
      : t('Showing: effect {0}', Dev.effects[(s.seg[s.mainseg] || s.seg[0]).fx]);
  };
  function frame() {
    const tab = (v, s) => el('button', { class: 'tab', value: v, onclick: () => go(v) }, s);
    const bri = el('input', { id: 'bri', type: 'range', min: 1, max: 255, oninput: throttle(() => api.send({ bri: +bri.value }), 150) });
    fill($('#top'), [el('b', {}, 'Automatrix'), el('nav', {}, tab('monitor', t('Monitor')), tab('create', t('Create')), api.caps.lists && tab('presets', t('Presets'))),
      el('span', { id: 'dev' }), el('span', { id: 'stat', class: 'hint' }), ext('/', 'WLED'), ext('/pixelforge.htm', 'PixelForge'),
      // The drawing game is a page of its own, and only there when its file is on the device.
      Dev.files.some(f => /^party\.htm/.test(f.name)) && el('a', { href: api.base + '/party.htm' }, t('Party')), btn(t('Settings'), () => settings())]);
    fill($('#side'), [el('canvas', { id: 'live', class: 'led', width: 220, height: 220 * Dev.H() / Dev.W(), role: 'img', 'aria-label': t('Live view of the panel') }),
      btn('', safe(() => api.post({ on: !Dev.state.on }))), el('label', { class: 'f' }, el('span', {}, t('Panel brightness')), bri), el('div', { id: 'now', class: 'hint' })]);
  }
  function stat() {
    const s = Dev.state, L = Dev.info.leds, u = Dev.usage(), b = $('#side .btn');
    $('#dev').className = Dev.online ? '' : 'off';
    $('#dev').textContent = Dev.info.name;
    $('#stat').textContent = [u.total && t('Storage {0}/{1} blocks', u.used, u.total), t('Now') + ' ' + (L.maxpwr ? t('{0} of {1} mA', L.pwr, L.maxpwr) : t('{0} mA', L.pwr)),
      Dev.online ? t('Connected') : t('Connection lost')].filter(Boolean).join(' · ');
    b.textContent = s.on ? t('Power: on') : t('Power: off');
    b.setAttribute('aria-pressed', s.on);
    if (document.activeElement != $('#bri')) $('#bri').value = s.bri;
    $('#now').textContent = now();
    if (sig != (sig = s.ps + ',' + s.pl) && !$('#presets').hidden) presets();
  }

  // ---- presets ----
  function presets() {
    // Opens a picture that is on the device in the Create steps. `rep` says what saving replaces.
    const open = (name, rep) => safe(async () => U.take([new File([await api.blob('/' + encodeURIComponent(name))], name, { type: 'image/gif' })], rep));
    const s = Dev.state, file = el('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => U.take(file.files, file.x) });
    // Deleting says what else leans on the preset: the playlists it is in, and the start of the panel.
    const del = async x => await confirmBox(t('Delete preset {0}?', x.name), [t('Its picture is deleted too when no other preset uses it.'),
      ...Dev.list().filter(p => p.pl && p.p.playlist.ps.includes(x.id)).map(p => t('The playlist {0} uses it.', p.name)), Dev.info.leds.bootps == x.id && t('The panel starts with it.')].filter(Boolean).join(' '),
    { ok: t('Delete'), danger: true }) && (await q, Dev.remove(x.id, true));
    fill($('#plist'), Dev.list().map(x => {
      const im = x.thumb ? el('img', { class: 'led', alt: '' }) : cvs(), on = s.pl > 0 ? s.pl == x.id : s.ps == x.id, go = safe(async () => { await q; await Dev.apply(x.id); });
      if (x.thumb) Dev.thumb(x.thumb).then(u => { im.src = u; }, () => { });
      // One tile per preset: the card that shows it on the panel, and under it the actions that belong to
      // it, showing it first. A preset without a picture says what it is instead: a playlist of so many, or an effect.
      return el('div', { class: 'pre' + (on ? ' on' : '') }, U.card(im, x.name, ['#' + x.id, x.pl ? t('Playlist') + ' (' + x.p.playlist.ps.length + ')' : !x.img && Dev.effects[((x.p.seg || [])[0] || {}).fx]].filter(Boolean).join(' · '), on, go),
        el('div', { class: 'row' }, btn(on ? t('Showing now') : t('Show'), go, on ? '' : 'pri', { disabled: on }),
          /\.gif$/i.test(x.img) && [btn(t('Edit'), open(x.img, x)), btn(t('Replace picture'), () => { file.x = x; file.click(); })], btn(t('Delete'), safe(() => del(x)), 'danger')));
    }).concat(file));
    // Pictures that are on the device without a preset, such as ones drawn in PixelForge, can enter the steps from here.
    const lone = api.caps.files ? Dev.orphans().filter(f => /\.gif$/i.test(f.name)) : [];
    $('#lone').hidden = !lone[0];
    fill($('#olist'), lone.map(f => {
      const im = el('img', { class: 'led', alt: '' }), mk = open(f.name, { img: f.name, name: f.name.replace(/\.gif$/i, '') });
      Dev.thumb(f.name).then(u => { im.src = u; }, () => { });
      return el('div', { class: 'pre' }, U.card(im, f.name, '', 0, mk), el('div', { class: 'row' }, btn(t('Make a preset'), mk)));
    }));
    fill($('#snaps'), Dev.snaps().map(x => el('div', { class: 'row' }, el('span', { class: 'hint' }, new Date(x.t).toLocaleString() + ' · ' + x.why + ' · ' + t('{0} presets', x.n)),
      btn(t('Roll back'), safe(async () => {
        if (!await confirmBox(t('Roll back?'), t('The presets go back to how they were before this change. Pictures are not touched: one that was deleted since does not come back.'), { ok: t('Roll back') })) return;
        await Dev.rollback(x);
        // A snapshot holds the presets, not their pictures.
        const lost = Dev.list().filter(p => p.img && !Dev.files.some(f => f.name == p.img)).map(p => p.name);
        if (lost[0]) toast(t('These presets have lost their picture: {0}', lost.join(', ')), 'bad');
      })))));
  }

  // ---- settings and first-run set-up ----
  // The start-up checks in plain words, each with the WLED page that fixes it.
  const checks = U.checks = all => Dev.check().filter(x => all || !x.ok).map(x => el('div', { class: x.ok ? 'ok' : 'bad' }, x.text, ' ',
    !x.ok && ext({ fw: '/update', image: '/update', matrix: '/settings/2D', size: '/settings/2D', limit: '/settings/leds' }[x.id] || '/edit', t('Open in WLED'))));
  const settings = U.settings = async first => {
    let next;
    const later = f => () => { next = f; $('#dlg').close(); }, ok = !checks()[0], c = Dev.ctx(), u = Dev.usage(), o = api.caps.files ? Dev.orphans() : [], cv = cvs(), lim = el('div', { class: 'row' }), un = t('Remove unused pictures') + ' (' + o.length + ')';
    const sel = (label, val, opts, set) => el('label', { class: 'f' }, el('span', {}, label),
      el('select', { onchange: e => set(e.target.value) }, opts.map(([v, s]) => el('option', { value: v, selected: v == val }, s))));
    const file = el('input', { type: 'file', accept: '.json', hidden: true, onchange: later(async () => await Dev.restore(file.files[0]) && toast(t('Restored'), 'ok')) });
    const limit = () => {
      const mA = Dev.limitFor(Prefs.get('power')), now = Dev.info.leds.maxpwr;
      fill(lim, [el('span', { class: 'hint' }, (mA ? t('Suggested limit {0} mA.', mA) + ' ' : '') + (now ? t('The device is set to {0} mA.', now) : t('The device has no limit set.'))),
        mA && mA != now && api.caps.cfg && btn(t('Apply limit'), safe(async e => {
          e.target.disabled = true;
          toast((await Dev.guardedCfg({ hw: { led: { maxpwr: mA } } })).ok ? t('Current limit set to {0} mA', mA) : t('The device did not take the new limit'));
          limit();
        }))]);
    };
    limit(); led(cv, Dev.pattern());
    // Each language is listed under its own name; the second is written with escapes to keep this file plain ASCII.
    await dialog(first ? t('Set up') : t('Settings'), el('div', { class: 'stack' },
      first ? el('div', { class: 'hint' }, t('Three things about your panel, asked once. You can change them later in Settings.'))
        : [sel(t('Language'), I18N.lang, [['en', 'English'], ['zh', '\u4e2d\u6587']], I18N.set),
          // On the device the Chinese texts are a file of their own; without it the page stays English.
          I18N.miss && el('div', { class: 'bad' }, t('The Chinese texts are in a second file, {0}, which is not on the device. Upload it next to the page.', 'automatrix-zh.js.gz'), ' ', ext('/edit', t('Open in WLED')))],
      sel(t('Front plate'), c.panel, [['grid', t('Grid (every pixel crisp)')], ['soft', t('Soft (diffused)')]], v => { Prefs.set('panel', v); Prefs.set('cal', null); }),
      sel(t('Power source'), Prefs.get('power'), [['usbc1', t('USB-C supply, 1 A')], ['usbc2', t('USB-C supply, 2 A')], ['usbc3', t('USB-C supply, 3 A or more')],
        ['pc', t('USB port of a computer')], ['battery', t('Battery')]], v => { Prefs.set('power', v); limit(); }),
      lim,
      el('div', { class: 'two' }, cv, el('div', { class: 'stack' }, el('b', {}, t('Does the panel look like this?')),
        el('span', { class: 'hint' }, t('Red top left, green top right, blue bottom left, white bottom right, and a letter F the right way round.')),
        btn(t('Show test picture on the panel'), () => panel(async () => {
          const px = Dev.pattern();
          await put(px, Motion.rank(Motion.features([px], c), c, Dev.effects, Dev.fxdata).relevant.find(r => r.fx < 0), 60);
          return 1;
        })),
        ext('/settings/2D', t('No: fix it in the 2D settings')))),
      !first && [el('div', {}, btn(t('Calibrate with a photo'), later(() => U.cal()))), el('details', { open: !ok }, el('summary', { class: ok ? 'ok' : 'bad' }, t('Set-up check')), checks(1)), api.caps.files && el('div', { class: 'row' }, btn(t('Back up'), safe(async () => toast(t('Backup saved: {0} files', await Dev.backup()), 'ok'))),
        btn(t('Restore'), () => file.click()), file,
        btn(un, later(async () => {
          if (!await confirmBox(un, o.map(f => f.name).join(', '), { ok: t('Remove'), danger: true })) return;
          await Dev.drop(o.map(f => f.name));
        }), 'danger', { disabled: !o[0] })),
      // A page that is not served by the device remembers the address: this is the way back to the first screen.
      location.host != api.host && btn(t('Connect to another device'), () => { store.set('host', ''); location.href = location.pathname; }),
      el('div', { class: 'hint' }, 'Automatrix for WLED __VERSION__ · Apache-2.0 · ' + t('{0} of {1} storage blocks free', u.free, u.total))]),
    { ok: first ? t('Done') : t('Close'), cancel: null });
    Prefs.set('setup', true);
    panel(() => { });
    U.redo();
    // A panel that is ready goes straight to its first picture; one that is not stays where the fix is named.
    if (first && ok) go('create');
    if (next) await safe(next)();
  };

  // Called once the device has answered.
  U.start = () => {
    frame();
    fill($('#main'), [U.monitor(), U.create(), el('section', { id: 'presets', hidden: true },
      el('div', { id: 'plist', class: 'cards' }), el('div', { class: 'hint' }, t('Rename, reorder, playlists and the boot preset: use the WLED interface.'), ' ', ext('/', 'WLED')),
      el('div', { id: 'lone', class: 'stack' }, el('h2', {}, t('Pictures without a preset')), el('div', { id: 'olist', class: 'cards' })),
      el('h2', {}, t('Snapshots')), el('div', { class: 'hint' }, t('Taken in this browser before every change to the presets.')), el('div', { id: 'snaps', class: 'stack' }))]);
    go('monitor'); stat();
    // The hosted page adds what belongs to its connection (58-site.x.js).
    if (U.more) U.more();
    Dev.on('si', stat); Dev.on('conn', stat); for (const k of ['presets', 'files']) Dev.on(k, () => { sig = 0; stat(); });
    Dev.on('live', throttle(l => led($('#live'), l.d), 60));
    addEventListener('pagehide', () => { Dev.trial.stop(1); });
    if (!Prefs.get('setup')) settings(1);
  };
  return U;
})();
