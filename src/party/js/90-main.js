// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// Start-up of the Party page. The script may arrive inside a complete page or be loaded by the small
// entry page on the device, so it builds everything itself: style, frame, and the way to the device.
(() => {
  // 'party-site': the page on the hosted site, which also connects over USB. 'party': on the device.
  const site = '__TARGET__' == 'party-site', box = el('div', { id: 'gate' });
  document.documentElement.lang = I18N.lang;
  document.title = t('Party');
  document.head.append(el('style', {}, __CSS__));
  document.body.append(box, el('div', { id: 'toasts' }), el('dialog', { id: 'dlg' }));
  async function connect(link) {
    box.replaceChildren(t('Connecting to {0}…', link.host));
    api = link;
    // no live view: the picture is in this page, and the device has more time for the strokes
    try { await Dev.init(false); } catch (e) { return gate(t('Cannot reach a WLED device at {0}. Check the address and that the device is switched on.', link.host) + ' (' + e.message + ')'); }
    const bad = Dev.check().find(r => !r.ok && /fw|matrix/.test(r.id));
    if (bad) return gate(bad.text);
    box.remove();
    Party.start();
  }
  // No device yet: say why and ask for the address.
  function gate(msg) {
    const inp = el('input', { value: api && api.base ? api.host : store.get('host', ''), required: true });
    box.replaceChildren(el('form', { class: 'stack', onsubmit: e => { e.preventDefault(); store.set('host', inp.value.trim()); connect(HttpLink(inp.value.trim())); } },
      el('h2', {}, t('Party: connect to your WLED device')), msg && el('div', { class: 'bad' }, msg),
      el('label', { class: 'f' }, el('span', {}, t('Address of the device (IP address or name)')), inp),
      el('div', { class: 'row' }, el('button', { class: 'btn pri' }, t('Connect')),
        site && SerialLink.supported && Party.btn(t('Connect over USB'), async () => { try { connect(await SerialLink.connect()); } catch (e) { toast(e.message, 'bad'); } })),
      site && el('div', { class: 'hint' }, t('A phone opens Party from the device itself: http://<address of the device>/party.htm. This hosted page is for a computer, over USB or with the address.')),
      site && Party.home()));
  }
  // On the device the page talks to the device it came from. Elsewhere it asks.
  const host = new URLSearchParams(location.search).get('host') || (!site && location.protocol == 'http:' ? location.host : '');
  if (host) connect(HttpLink(host)); else gate();
})();
