// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// What only the hosted page needs. It has a first screen of its own, which says what the page is for
// and names the ways to use it, the complete one first: the page on the device. Here it can do less,
// and says so: on that screen, and in a line above the views while it runs. Both lead back to the
// repository. Without a panel the page can be tried with a sample picture. Over USB the list of
// presets cannot be read, so presets are switched by number here.
(U => {
  const { btn, safe } = U, REPO = 'https://github.com/williamqwu/automatrix-wled';
  // The places in the repository that the links name; tests/test_e2e.py checks that the headings exist.
  const out = (at, s) => el('a', { href: REPO + at, target: '_blank' }, s + ' ↗');
  const doc = () => [out('#quick-start', t('Get the full version on GitHub')), ' · ', out('#ways-to-connect', t('What each connection can do'))];
  // Back to the first screen, from whatever is connected.
  const home = () => { store.set('host', ''); location.href = location.pathname; };

  // ---- the sample ----
  // A picture that is drawn here, so that the page carries no picture file: a toadstool on a plain sky.
  const sample = () => {
    const cv = el('canvas', { width: 256, height: 256 }), c = cv.getContext('2d', { willReadFrequently: true });
    const blob = (x, y, rx, ry, col, from) => { c.fillStyle = col; c.beginPath(); c.ellipse(x, y, rx, ry, 0, from || 0, 2 * Math.PI); c.fill(); };
    c.fillStyle = '#8fd0ea'; c.fillRect(0, 0, 256, 256);
    c.fillStyle = '#f1e2bd'; c.fillRect(98, 120, 60, 104);
    blob(128, 224, 30, 12, '#f1e2bd');
    blob(128, 132, 104, 92, '#d92b2b', Math.PI);
    for (const [x, y, r] of [[82, 100, 17], [146, 76, 21], [192, 112, 13], [112, 58, 11]]) blob(x, y, r, r, '#fff');
    return cv;
  };
  // What the panel would make of it: the first two steps with their defaults, for a panel as the
  // reference device is set up.
  const shrink = cv => {
    const c = { W: 16, H: 16, n: 256, panel: 'grid', power: 'usbc', limit: 850, ledma: 55, gamma: 2.2, base: 376, budget: 474 };
    const im = { w: 256, h: 256, ms: 100, cv, d: cv.getContext('2d').getImageData(0, 0, 256, 256).data }, R = Reduce.run(im, Analyze.image(im), c), o = R.out[R.order[0]];
    return Tune.run([o.d], c, o.m)[0].out[0];
  };
  // Nothing is connected: a stand-in for a panel that takes what it is sent, plays no effect and keeps
  // nothing. Saving hands the 16×16 picture to the browser as a file.
  const Demo = () => {
    const fx = () => FXLIST.map(x => x.split('|')), st = { on: true, bri: 128, ps: -1, pl: -1, mainseg: 0, seg: [{ id: 0, start: 0, stop: 16, fx: 0, frz: false }] };
    const info = { ver: '16.0.1', name: t('Sample panel'), mac: 'demo', leds: { count: 256, pwr: 376, maxpwr: 850, fps: 42, maxseg: 32, bootps: 0, matrix: { w: 16, h: 16 } },
      fs: { u: 0, t: 983, pmt: 0 }, wifi: { signal: 100, rssi: -40, channel: 1 }, freeheap: 2e5, uptime: 0, time: '', ws: 1, cn: '', vid: 0, arch: '', ip: '' };
    const link = { kind: 'demo', host: info.name, caps: {}, seen: Date.now(),
      json: async p => p == '/json/fxdata' ? fx().map(x => ';;;' + (x[1] || '')) : p == '/json/info' ? info : p == '/json/state' ? st : { state: st, info, effects: fx().map(x => x[0]), palettes: ['Default'] },
      post: async o => { for (const k of ['on', 'bri']) if (k in o) st[k] = o[k]; return st; },
      send: o => { link.post(o); },
      open: h => { setInterval(() => { link.seen = Date.now(); info.uptime += 2; h.si({ state: st, info }); }, 2000); },
      savePixels: async (id, name, px) => {
        download(new Blob([GIF.encode({ width: 16, height: 16, frames: [{ rgba: px, delay: 100 }] })], { type: 'image/gif' }), Dev.safeName(name) + '.gif');
        return t('Nothing is connected, so nothing was saved to a panel. The 16×16 picture was downloaded as {0}: WLED can show it with its Image effect.', Dev.safeName(name) + '.gif');
      } };
    return link;
  };

  // ---- the first screen ----
  U.land = (msg, connect) => {
    const pic = sample(), cv = el('canvas', { class: 'led', width: 256, height: 256, role: 'img', 'aria-label': t('The sample picture on a 16×16 panel') });
    const inp = el('input', { value: store.get('host', ''), required: true, placeholder: 'wled-<xxxxxx>.local', 'aria-label': t('Address of the device (IP address or name)') });
    const way = (title, tag, ok, ...kids) => el('div', { class: 'box' }, el('h2', {}, title, ' ', el('span', { class: 'tag ' + (ok ? 'ok' : '') }, tag)), kids);
    // The stand-in panel asks no questions about itself: whether they were answered is put back afterwards.
    const demo = safe(async () => {
      const had = Prefs.get('setup');
      Prefs.set('setup', true);
      await connect(Demo());
      Prefs.set('setup', !!had);
      if (!$('#create')) return;
      U.go('create');
      pic.toBlob(b => U.take([new File([b], 'sample.png', { type: 'image/png' })]));
    });
    U.led(cv, shrink(pic));
    $('#top').replaceChildren(el('b', {}, 'Automatrix'), el('span', { id: 'stat' }), el('a', { href: 'party.html' }, t('Party')), out('', 'GitHub'));
    $('#main').replaceChildren(el('div', { id: 'land', class: 'stack' },
      el('div', { class: 'box hero' },
        el('div', { class: 'stack' }, el('h1', {}, 'Automatrix for WLED'), el('p', { class: 'lead' }, t('Drop in a picture. Get a tuned preset for your 16×16 LED panel.')),
          el('p', { class: 'hint' }, t('Automatrix reduces a picture to 16×16, tunes it for the panel and its current limit, and tries matching WLED effects on the panel itself. It is one file on your WLED controller; the firmware stays as it is.')),
          el('div', { class: 'row' }, el('a', { class: 'btn pri', href: REPO + '#quick-start', target: '_blank' }, t('Get it for your panel') + ' ↗'), btn(t('Try it with this sample'), demo, '', { id: 'demo' }))),
        el('figure', { class: 'fig' }, pic, el('span', { class: 'hint' }, '→'), cv, el('figcaption', { class: 'hint' }, t('A picture, and what the panel makes of it.')))),
      el('div', { class: 'ways' },
        way(t('On your panel'), t('everything works'), 1,
          el('p', { class: 'hint' }, t("Upload the page to the controller and open it from there, over your Wi-Fi or over the panel's own hotspot. Animations, effects measured on the panel, the preset list, backup and settings.")),
          el('ol', {}, el('li', {}, t('Download {0} from the latest release.', 'automatrix.htm.gz')), el('li', {}, t('Upload it with the file editor of WLED, at {0}.', 'http://<device>/edit')), el('li', {}, t('Open {0}.', 'http://<device>/automatrix.htm'))),
          el('div', {}, out('/releases/latest', t('Latest release')), ' · ', doc())),
        way(t('Here, over USB'), t('limited'), 0,
          el('p', { class: 'hint' }, SerialLink.supported ? t('Still pictures only, saved without an effect; presets are switched by number. No animations, no preset list, no backup, no settings on the device. Opening the port can restart the controller.')
            : t('Only in Chrome or Edge on a computer.')),
          el('div', {}, btn(t('Connect over USB'), safe(async () => connect(await SerialLink.connect())), '', { disabled: !SerialLink.supported }))),
        el('form', { class: 'box', onsubmit: e => { e.preventDefault(); store.set('host', inp.value.trim()); connect(HttpLink(inp.value.trim())); } },
          el('h2', {}, t('Here, with the address'), ' ', el('span', { class: 'tag' }, t('limited'))),
          el('p', { class: 'hint' }, t('For a panel on your network, in a browser that lets this page reach it; Chrome and Edge ask for it. There is no live preview, so effects are not measured on the panel.')),
          msg && el('div', { class: 'bad' }, msg),
          el('div', { class: 'row' }, inp, el('button', { class: 'btn' }, msg ? t('Retry') : t('Connect'))))),
      el('div', { class: 'box' }, el('h2', {}, t('Party')), el('p', { class: 'hint' }, t('A drawing game for the same panel: one person draws on a phone, the panel shows the picture stroke by stroke, and the others guess.')),
        el('div', {}, el('a', { href: 'party.html' }, t('Open Party')), ' · ', out('/blob/main/docs/PARTY.md', t('How to play and install')))),
      el('div', { class: 'row hint' }, 'Automatrix for WLED __VERSION__ · Apache-2.0 ·', out('', 'GitHub'), '·',
        btn('English', () => I18N.set('en'), I18N.lang == 'en' ? 'on' : ''), btn('\u4e2d\u6587', () => I18N.set('zh'), I18N.lang == 'zh' ? 'on' : ''))));
  };

  // Presets this browser knows on this device: the ones it saved, with their names, and the numbers
  // it found. Kept in the browser under the address of the controller.
  const key = () => 'usb.' + Dev.info.mac;
  const known = () => store.get(key(), {});
  const keep = (id, name) => {
    const k = known();
    if (name == null) delete k[id]; else k[id] = name || k[id] || '';
    store.set(key(), k);
    Dev.presets = Object.fromEntries(Object.entries(k).map(([i, n]) => [i, { n: n || '#' + i }]));
  };
  // Asks for a preset by number. The device says afterwards whether it shows it; a number without a
  // preset changes nothing on the panel. Resolves true when the preset is showing.
  const call = async id => {
    await Dev.apply(id);
    for (const ms of [150, 350]) {
      await sleep(ms);
      const s = await api.json('/json/state');
      if (s.ps == id || s.pl == id) return true;
    }
    return false;
  };
  // Looks for a preset from `id` on in direction d (0: only this one), over at most twelve numbers.
  // Resolves its number, or 0.
  U.seek = async (id, d, say = () => { }) => {
    for (let n = 0; n < (d ? 12 : 1) && id > 0 && id < 251; n++, id += d) {
      say(id);
      if (await call(id)) { keep(id, ''); api.send({ v: true }); return id; }
      keep(id);
    }
    return 0;
  };

  // Called once the interface is up.
  U.more = () => {
    const usb = api.kind == 'serial', demo = api.kind == 'demo';
    // Without a panel there is nothing to try on or to read back, and nothing of a device to show.
    if (demo) { document.documentElement.className = 'demo'; Dev.grab = async () => []; }
    // The way to Party: the device's own page when it has one (the top bar names it then), else the hosted one.
    else if (!$(`#top a[href$="party.htm"]`)) $('#top').lastChild.before(el('a', { href: 'party.html' + (usb ? '' : '?host=' + api.host) }, t('Party')));
    if (usb || demo || location.protocol == 'https:') $('#app').prepend(el('div', { id: 'lim', class: 'box', style: 'grid-column:1/-1' }, el('div', {},
      demo ? t('Sample mode: no panel is connected. The steps work as they do on a panel, but effects are named without being played or measured, and Save downloads the 16×16 picture instead of storing a preset.')
        : usb ? t('USB connection: functionality is limited. A still picture is saved as a preset without its effect, and presets are switched by number. Animations, the preset list, backup and the settings of the device need the page on the device.')
          : t('Hosted page: there is no live preview here, so effects are not measured on the panel. The page on the device does everything.'), ' ', doc(), ' · ',
      el('a', { href: '#', onclick: e => { e.preventDefault(); home(); } }, t('Back to the first page')))));
    if (!usb) return;
    const no = el('input', { id: 'pno', type: 'number', min: 1, max: 250, value: 1, 'aria-label': t('Preset number') }), msg = el('div', { id: 'pmsg', class: 'hint' }), list = el('div', { id: 'pknown', class: 'row' });
    // One search at a time: the buttons are off while one runs.
    let busy = 0;
    const lock = on => { busy = on; for (const x of $$('#psw button')) x.disabled = on; };
    // The known presets as buttons. A new picture is offered the number after the highest known one, so
    // that it does not replace one of them unasked.
    let top = -1;
    const draw = () => {
      const k = Object.entries(known()), hi = Math.max(0, ...k.map(x => x[0]));
      U.fill(list, k.map(([id, n]) => btn(id + (n ? ' ' + n : ''), () => go(+id, 0))));
      if (top != hi) $('#pid').value = Math.min(250, (top = hi) + 1);
    };
    // d: 0 shows the number in the field, 1 and -1 look for the next preset above or below what is showing.
    const go = safe(async (id, d) => {
      if (busy) return;
      lock(1);
      try {
        // What is showing is asked from the device: its last report may be older than the last switch.
        const ps = d && (await api.json('/json/state')).ps, from = ps > 0 ? ps : +no.value || 0;
        const hit = await U.seek(clamp(d ? from + d : id, 1, 250), d, i => { msg.textContent = t('Looking for preset {0}…', i); });
        if (hit) no.value = hit;
        msg.textContent = hit ? '' : d ? t('No preset found in the next twelve numbers.') : t('There is no preset {0} on the device.', id);
        draw();
      } finally { lock(0); }
    });
    $('#side').append(el('div', { id: 'psw', class: 'stack' }, el('label', { class: 'f' }, el('span', {}, t('Preset by number')), el('div', { class: 'row' }, btn('−', () => go(0, -1), '', { 'aria-label': t('Previous preset') }), no,
      btn('+', () => go(0, 1), '', { 'aria-label': t('Next preset') }), btn(t('Show'), () => go(+no.value, 0)))), msg, list));
    // A picture saved from here is remembered by name, and the next one goes to the number after it
    // instead of replacing it. Whether a number is free cannot be read over USB, so it is tried: a
    // number that turns out to hold a preset shows it on the panel, and is only replaced when the
    // user says so. Asking takes its turn with a search for a preset: two questions at once would
    // each read the other's answer.
    const save = api.savePixels;
    api.savePixels = async (id, name, ...a) => {
      let has;
      while (busy) await sleep(50);
      lock(1);
      try { has = await call(id); } finally { lock(0); }
      if (has && !await confirmBox(t('Replace preset {0}?', id), t('The controller already has a preset under this number; the panel shows it now. Saving replaces it.'), { ok: t('Replace'), danger: true }))
        throw Error(t('Not saved. Choose another preset number.'));
      const r = await save(id, name, ...a);
      keep(id, name); top = -1; draw();
      return r;
    };
    keep(0);
    if (Dev.state.ps > 0) no.value = Dev.state.ps;
    draw();
  };
})(UI);
I18N.add({
  'Get the full version on GitHub': '到 GitHub 获取完整版', 'What each connection can do': '各种连接方式能做什么', 'Back to the first page': '回到首页',
  'Sample panel': '示例灯板', 'The sample picture on a 16×16 panel': '示例图片在 16×16 灯板上的样子',
  'Nothing is connected, so nothing was saved to a panel. The 16×16 picture was downloaded as {0}: WLED can show it with its Image effect.':
    '现在没有连接灯板，所以没有存到灯板上。16×16 的图片已下载为 {0}，WLED 的 Image 效果可以显示它。',
  'Drop in a picture. Get a tuned preset for your 16×16 LED panel.': '放进一张图片，得到一个为你的 16×16 灯板调好的预设。',
  'Automatrix reduces a picture to 16×16, tunes it for the panel and its current limit, and tries matching WLED effects on the panel itself. It is one file on your WLED controller; the firmware stays as it is.':
    'Automatrix 把图片缩成 16×16，按灯板和电流上限调好，再把合适的 WLED 效果放到灯板上实际试播。它只是 WLED 控制器上的一个文件，固件原样不动。',
  'Get it for your panel': '装到你的灯板上', 'Try it with this sample': '用这张示例图试试', 'A picture, and what the panel makes of it.': '一张图片，和它在灯板上的样子。',
  'On your panel': '放在灯板上', 'everything works': '功能齐全', 'limited': '功能有限', 'Here, over USB': '在这里，用 USB', 'Here, with the address': '在这里，填设备地址',
  "Upload the page to the controller and open it from there, over your Wi-Fi or over the panel's own hotspot. Animations, effects measured on the panel, the preset list, backup and settings.":
    '把页面上传到控制器，再从它的地址打开，走家里的 Wi-Fi 或灯板自己的热点都行。动图、在灯板上实测的效果、预设列表、备份和设置都有。',
  'Download {0} from the latest release.': '从最新发布里下载 {0}。', 'Upload it with the file editor of WLED, at {0}.': '用 WLED 的文件编辑器上传，地址是 {0}。', 'Open {0}.': '打开 {0}。',
  'Latest release': '最新发布',
  'Still pictures only, saved without an effect; presets are switched by number. No animations, no preset list, no backup, no settings on the device. Opening the port can restart the controller.':
    '只能存静态图片，不带效果；预设按编号切换。没有动图，没有预设列表，不能备份，也不能改设备上的设置。打开串口可能会让控制器重启。',
  'Only in Chrome or Edge on a computer.': '只能在电脑上的 Chrome 或 Edge 里用。',
  'For a panel on your network, in a browser that lets this page reach it; Chrome and Edge ask for it. There is no live preview, so effects are not measured on the panel.':
    '用于同一网络里的灯板，并且浏览器要允许这个页面访问它，Chrome 和 Edge 会先问你。没有实时预览，所以效果不会在灯板上读回测量。',
  'A drawing game for the same panel: one person draws on a phone, the panel shows the picture stroke by stroke, and the others guess.': '同一块灯板上的你画我猜：一个人在手机上画，灯板一笔一笔显示，其他人来猜。',
  'Open Party': '打开派对', 'How to play and install': '玩法和安装',
  'Sample mode: no panel is connected. The steps work as they do on a panel, but effects are named without being played or measured, and Save downloads the 16×16 picture instead of storing a preset.':
    '示例模式：没有连接灯板。各个步骤和在灯板上一样，但效果只列出名字，不会播放也不会测量；保存时下载 16×16 的图片，而不是存成预设。',
  'USB connection: functionality is limited. A still picture is saved as a preset without its effect, and presets are switched by number. Animations, the preset list, backup and the settings of the device need the page on the device.':
    'USB 连接，功能有限。静态图片存成预设时不带效果，预设按编号切换。动图、预设列表、备份和设备上的设置，要用放在设备上的页面。',
  'Hosted page: there is no live preview here, so effects are not measured on the panel. The page on the device does everything.': '托管页面：这里没有实时预览，所以效果不会在灯板上读回测量。放在设备上的页面功能齐全。',
  'Replace preset {0}?': '覆盖预设 {0}？', 'The controller already has a preset under this number; the panel shows it now. Saving replaces it.': '控制器上这个编号已经有预设，灯板现在显示的就是它。保存会把它覆盖。',
  'Replace': '覆盖', 'Not saved. Choose another preset number.': '没有保存。请换一个预设编号。',
  'Preset number': '预设编号', 'Preset by number': '按编号切换预设', 'Previous preset': '上一个预设', 'Next preset': '下一个预设',
  'Looking for preset {0}…': '正在找预设 {0}…', 'No preset found in the next twelve numbers.': '往后十二个编号里没有找到预设。',
  'There is no preset {0} on the device.': '设备上没有预设 {0}。',
});
