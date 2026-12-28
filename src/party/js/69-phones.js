// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// Several phones on one panel. The phones do not know of each other: each writes only the dots that are
// drawn on it, and the panel shows them all. What has to be the same on every phone is told from person
// to person: which half is whose, and a passcode from which every phone works out the same words.
// Adds to Party.
(() => {
  const P = Party, O = P.opt, G = P.game;
  // Where other phones find this page. here: the page is on the device. Then it is where this page came
  // from, as long as that is a number: when the host opened the page by the name of the device, the
  // others get the address the device has in the network, because not every phone can look up a .local
  // name. On the device's own hotspot it reports no such address, and the page's own is the right one.
  const here = '__TARGET__' == 'party' && location.protocol == 'http:' && !/[?&]host=/.test(location.search),
    ip = () => Dev.info.ip && Dev.info.ip != '0.0.0.0' ? 'http://' + Dev.info.ip + '/party.htm' : '',
    url = () => here && (/^[\d.]+$/.test(location.hostname) || !ip()) ? location.origin + location.pathname : ip();
  // A QR code as a picture: dark on white, also in the dark theme, with the light margin a reader needs.
  P.qr = text => {
    const q = QR.make(text), k = 5, cv = el('canvas', { id: 'qr', width: q ? (q.n + 8) * k : 1, height: q ? (q.n + 8) * k : 1 }), g = cv.getContext('2d');
    if (!q) return '';
    g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#000';
    q.m.forEach((d, i) => d && g.fillRect((i % q.n + 4) * k, ((i / q.n | 0) + 4) * k, k, k));
    return cv;
  };
  // found: the page was opened while another phone has a party going on this panel.
  P.phones = found => {
    const u = url(), own = here, pass = () => { O.code = clamp(parseInt(code.value) || 0, 0, 999); G.n = 0; G.word = ''; P.apply(); ask(); },
      code = el('input', { id: 'code', inputmode: 'numeric', maxlength: 3, size: 4, value: O.code || '', onchange: pass }), inv = el('div', { class: 'stack', id: 'invite' });
    // The invitation carries what the phone that scans it would otherwise have to be told: the other
    // half when this phone has one, and the passcode.
    const ask = () => {
      const a = u + (O.share ? '?s=' + ({ left: 'right', right: 'left' }[O.share] || O.share) + (O.code ? '&c=' + O.code : '') : '');
      inv.replaceChildren(P.qr(a), el('code', {}, a),
        el('div', { class: 'hint' }, t('The other phones scan this or type the address. They must be in the same network as the panel.')
          + (O.share ? ' ' + t('The link tells them where they draw, and the passcode.') : '') + (own ? '' : ' ' + t('The page must be on the panel for that: see the install guide.'))));
    };
    ask();
    P.cover();
    dialog(t('Several phones'), el('div', { class: 'stack' },
      found && el('div', { class: 'hint', id: 'found' }, t('Another phone has a party going on this panel. Choose here how this phone joins in. If it does not, its first stroke takes the panel over.')),
      el('label', { class: 'f' }, el('span', {}, t('This phone draws on')),
        el('select', { id: 'o-share', onchange: e => { O.share = e.target.value; P.apply(); ask(); } },
          [['', t('The whole panel, alone')], ['all', t('The whole panel, together with others')], ['left', t('The left half')], ['right', t('The right half')]]
            .map(o => el('option', { value: o[0], selected: o[0] == O.share }, o[1])))),
      el('div', { class: 'hint' }, t('A phone shows only its own strokes; the panel shows them all. Next clears the half of this phone. The whole panel is cleared by the phone that began. Timer and score are kept by each phone for itself, and nothing plays behind the drawings.')),
      el('div', { class: 'row' }, el('label', { class: 'f' }, el('span', {}, t('Passcode for the same words')), code),
        P.btn(t('New passcode'), () => { code.value = 100 + Math.random() * 900 | 0; pass(); }, '', { id: 'newcode' })),
      el('div', { class: 'hint' }, t('Phones with the same passcode and the same word list get the same words in the same order. Empty: every phone has its own.')),
      u ? inv : el('div', { class: 'hint' }, t('The panel has no address in a network, so other phones cannot reach it.'))),
    { ok: t('Done'), cancel: null });
  };
})();
