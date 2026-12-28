// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// The Monitor view, the first one shown: how the device is doing, in tiles with a short history, what
// happened lately, and what the device is.
(U => {
  // H: samples, oldest first, 120 at most. L: events, newest first, 60 at most. P: state and info of the
  // update before. hold: the limiter is holding the picture; n: since when the device says otherwise.
  // low: free memory is low. was: the preset or playlist last written to the events.
  const H = [], L = [], { fill, ext } = U;
  let P, hold = 0, n = 0, low = 0, was;
  // The same thing twice in a row is written once.
  const log = (s, c) => { if ((L[0] || [])[1] != s) L.unshift([new Date().toLocaleTimeString(), s, c]); L.splice(60); };
  // A plain line in the accent colour, which comes from the style sheet.
  const spark = (cv, k) => {
    const v = H.map(h => h[k]), r = devicePixelRatio, w = cv.width = cv.clientWidth * r, h = cv.height = 28 * r, c = cv.getContext('2d'), lo = Math.min(...v) - 1, hi = Math.max(...v) + 1;
    if (v.length < 2) return;
    c.beginPath();
    v.forEach((y, j) => c.lineTo(j / (v.length - 1) * w, h - r - (y - lo) / (hi - lo) * (h - 2 * r)));
    c.strokeStyle = getComputedStyle(cv).color; c.lineWidth = 1.5 * r; c.stroke();
  };
  // Two columns of small label and text, for the events and for the facts about the device. Drawn again
  // only when something changed, so that a selection (to copy an address, say) stays.
  const kv = (box, rows) => {
    const k = JSON.stringify(rows);
    if (box.k != k) fill(box, rows.flatMap(([a, b, c]) => [el('small', {}, a), el('span', { class: c || '' }, b)]));
    box.k = k;
  };

  // Runs on every update from the device: notes what changed, keeps a sample, and draws when the view is open.
  const mon = U.mon = () => {
    const s = Dev.state, i = Dev.info, l = i.leds, wf = i.wifi, up = i.uptime, lim = l.maxpwr, u = Dev.usage(), kb = i.freeheap >> 10, now = Date.now(), peg = lim > 0 && l.pwr >= .98 * lim;
    const sig = s.pl > 0 ? 'l' + s.pl : s.ps > 0 && s.ps;
    if (!P) log(t('Connected') + ': ' + i.name + ' · WLED ' + i.ver, 'ok');
    else {
      if (up < P[1].uptime - 5) log(t('The device restarted'), 'bad');
      if (s.on != P[0].on) log(s.on ? t('Power: on') : t('Power: off'));
      if (i.fs.pmt != P[1].fs.pmt || i.fs.u != P[1].fs.u) log(t('Presets or files changed'));
    }
    // A try-out is not a change of preset, and neither is the moment after it.
    if (!Dev.trial.on && sig && sig != was) { if (was) log(U.now()); was = sig; }
    // The limiter counts as holding after 3 s at the limit, and as done after 8 s below it.
    n = peg == hold ? 0 : n || now;
    if (n && now - n > (hold ? 8e3 : 3e3)) { hold = peg; n = 0; log(hold ? t('The limiter holds the picture at {0} mA', lim) : t('The limiter no longer holds the picture'), hold && 'bad'); }
    if (kb < 30 != low) { low = !low; if (low) log(t('Free memory is low: {0} KB', kb), 'bad'); }
    if (!H[0] || now - H[H.length - 1].t > 1500) { H.push({ t: now, fps: l.fps, pwr: l.pwr, kb, sig: wf.signal, peg }); H.splice(0, H.length - 120); }
    P = [s, i];
    if ($('#monitor').hidden) return;

    const weak = wf.signal < 35, slow = s.on && l.fps < 15, live = Dev.live && performance.now() - Dev.live.t < 3000 && Dev.live, d = live ? live.d : [];
    // The picture takes a moment to arrive after the start; only after that is its absence worth a word.
    const none = !live && H[2];
    let lit = 0, sum = 0;
    for (let k = 0; k < d.length; k += 3) { const v = d[k] + d[k + 1] + d[k + 2]; sum += v; lit += v > 8; }
    const rng = k => { const v = H.map(h => h[k]); return t('Lately {0}–{1}', Math.min(...v), Math.max(...v)); };
    const tile = (k, v, unit, sub, bad, key, bar) => {
      const cv = key ? el('canvas') : null;
      // Drawn once the tile is on the page and has a width.
      if (cv) setTimeout(() => spark(cv, key));
      return el('div', { class: 'box tile' }, el('small', {}, k), el('b', { class: bad ? 'bad' : '' }, v, ' ', el('small', {}, unit)), bar >= 0 && el('progress', { value: bar }), cv, el('small', {}, sub));
    };
    const bad = (s, p) => el('div', { class: 'bad' }, s, ' ', p && ext(p, t('Open in WLED')));
    // The most important thing first.
    const hl = [!Dev.online && bad(t('Connection lost')), U.checks(),
      low && bad(t('Free memory is low: {0} KB', kb)),
      hold && el('div', {}, t('The limiter holds the picture at {0} mA', lim) + t(', so it is dimmer than set. Lower the brightness; raise the limit only for a stronger power supply.'), ' ', ext('/settings/leds', t('Open in WLED'))),
      weak && bad(t('Weak Wi-Fi signal: {0} dBm', wf.rssi)), slow && bad(t('Low refresh rate: {0} fps', l.fps))].flat().filter(Boolean);
    fill($('#health'), hl[0] ? hl : [el('div', { class: 'ok' }, t('Running well'))]);
    fill($('#tiles'), [
      tile(t('Refresh rate'), l.fps, 'fps', rng('fps'), slow, 'fps'),
      tile(t('Current'), l.pwr, 'mA ≈ ' + (l.pwr / 200).toFixed(1) + ' W', lim ? t('{0} mA limit, {1} mA of it for the LEDs · held back {2} % of the time', lim, Dev.ctx().budget, Math.round(H.filter(h => h.peg).length / H.length * 100)) : '', hold, 'pwr', lim ? l.pwr / lim : -1),
      tile(t('Wi-Fi signal'), wf.signal, '%', t('{0} dBm · channel {1}', wf.rssi, wf.channel), weak, 'sig'),
      tile(t('Free memory'), kb, 'KB', rng('kb'), low, 'kb'),
      tile(t('Uptime'), (up > 86399 ? t('{0} d', up / 86400 | 0) + ' ' : '') + t('{0} h {1} min', up / 3600 % 24 | 0, up / 60 % 60 | 0), '', /^19/.test(i.time) ? t('The device has no clock time') : i.time),
      tile(t('Storage'), u.used, t('of {0} blocks', u.total), api.caps.files ? t('{0} free · {1} files', u.free, Dev.files.length) : '', u.free < 10, 0, u.total ? u.used / u.total : -1),
      tile(t('On the panel'), live ? lit : '–', t('of {0} lit', l.count), U.now() + (live ? ' · ' + t('average output {0} % · brightness {1}', Math.round(sum / d.length / 2.55), s.bri) : '')),
      tile(t('Preview stream'), live ? Math.round(live.fps) : '–', 'fps', live ? t('Pages connected: {0}', i.ws) : none ? t('No picture: another page may have taken it') : t('Waiting for the first picture'), none)]);
    kv($('#log'), L);
    kv($('#about'), [[t('Firmware'), 'WLED ' + i.ver + ' ' + i.cn + ' (' + i.vid + ') · ' + i.arch], [t('LEDs'), l.count + ' · ' + Dev.W() + '×' + Dev.H()],
      [t('Boot preset'), l.bootps ? '#' + l.bootps + ' ' + ((Dev.presets[l.bootps] || {}).n || '') : t('none')],
      ['MAC', i.mac], ['IP', i.ip]]);
  };

  U.monitor = () => {
    Dev.on('si', mon);
    Dev.on('conn', on => { log(on ? t('Connected') : t('Connection lost'), on ? 'ok' : 'bad'); mon(); });
    return el('section', { id: 'monitor' }, el('div', { id: 'health', class: 'box' }), el('div', { id: 'tiles', class: 'cards' }),
      el('div', { id: 'lists', class: 'cards' }, el('div', { class: 'box' }, el('h2', {}, t('Events')), el('div', { id: 'log', class: 'kv' })),
        el('div', { class: 'box' }, el('h2', {}, t('Device')), el('div', { id: 'about', class: 'kv' }))));
  };
})(UI);

I18N.add({
  'The device has no clock time': '设备没有对时',
  'Monitor': '监控', 'Events': '事件', 'Device': '设备', 'Running well': '运行正常',
  'The limiter holds the picture at {0} mA': '限流器把画面压在 {0} mA',
  ', so it is dimmer than set. Lower the brightness; raise the limit only for a stronger power supply.': '，所以比设定的暗。请调低亮度；换了更大的电源才调高上限。',
  'The limiter no longer holds the picture': '限流器不再压低画面', 'Free memory is low: {0} KB': '空闲内存偏低：{0} KB',
  'Weak Wi-Fi signal: {0} dBm': 'Wi-Fi 信号弱：{0} dBm', 'Low refresh rate: {0} fps': '刷新率偏低：{0} fps',
  'The device restarted': '设备重启过', 'Presets or files changed': '预设或文件有改动',
  'Refresh rate': '刷新率', 'Current': '电流', 'Wi-Fi signal': 'Wi-Fi 信号', 'Free memory': '空闲内存', 'Uptime': '连续运行', 'Storage': '存储',
  'On the panel': '灯板画面', 'Preview stream': '预览流', 'Lately {0}–{1}': '最近 {0}–{1}',
  '{0} mA limit, {1} mA of it for the LEDs · held back {2} % of the time': '上限 {0} mA，其中 {1} mA 给灯珠 · {2}% 的时间被限流',
  '{0} dBm · channel {1}': '{0} dBm · 信道 {1}', 'of {0} blocks': '/ {0} 格', '{0} free · {1} files': '空闲 {0} 格 · {1} 个文件',
  'of {0} lit': '/ {0} 颗亮', 'average output {0} % · brightness {1}': '平均输出 {0}% · 亮度 {1}', 'Pages connected: {0}': '连着的页面：{0}',
  'No picture: another page may have taken it': '没有画面：可能被别的页面占用', '{0} d': '{0} 天', '{0} h {1} min': '{0} 时 {1} 分',
  'Firmware': '固件', 'LEDs': '灯珠', 'Boot preset': '开机预设', 'none': '无',
});
