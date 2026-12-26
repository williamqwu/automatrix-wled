// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// Start-up: find the device, connect, hand over to the interface.
(() => {
  const site = '__TARGET__' == 'site';
  async function connect(link) {
    $('#main').replaceChildren(el('div', { class: 'box' }, t('Connecting to {0}…', link.host)));
    api = link;
    try { await Dev.init(); } catch (e) { return gate(t('Cannot reach a WLED device at {0}. Check the address and that the device is switched on.', link.host) + ' (' + e.message + ')'); }
    UI.start();
  }
  // No device yet: say why and ask for the address. There is no default address.
  function gate(msg) {
    const inp = el('input', { value: api && api.base ? api.host : store.get('host', ''), required: true });
    $('#main').replaceChildren(el('form', { class: 'box', onsubmit: e => { e.preventDefault(); store.set('host', inp.value.trim()); connect(HttpLink(inp.value.trim())); } },
      el('h2', {}, t('Connect to your WLED device')), msg && el('div', { class: 'bad' }, msg),
      el('label', { class: 'f' }, el('span', {}, t('Address of the device (IP address or name)')), inp),
      el('div', { class: 'row' }, el('button', { class: 'btn pri' }, msg ? t('Retry') : t('Connect')),
        site && SerialLink.supported && UI.btn(t('Connect over USB'), UI.safe(async () => connect(await SerialLink.connect()))))));
    inp.focus();
  }
  function boot() {
    const host = new URLSearchParams(location.search).get('host') || (site || location.protocol == 'file:' ? store.get('host') : location.host);
    if (host) connect(HttpLink(host)); else gate();
  }
  document.documentElement.lang = I18N.lang;
  // On the device the Chinese dictionary is a file of its own next to the page, so that the page stays
  // within its storage budget. Without that file the page stays English, and Settings says why.
  if (I18N.lang == 'zh' && !I18N.zh.OK) document.head.append(el('script', { src: 'automatrix-zh.js', onload: boot, onerror: () => { I18N.miss = 1; boot(); } }));
  else boot();
})();
