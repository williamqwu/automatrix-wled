// @load 00-util.js 05-i18n.js 10-gif.js 20-link.js 30-device.js
// The device model against an in-memory link that behaves like the firmware where it matters.
function fakeLink() {
  const fs = { 'presets.json': JSON.stringify({ 0: {}, 3: { n: 'Demo', on: true, bri: 128, seg: [{ id: 0, fx: 2, n: 'demo.gif', stop: 16 }, { id: 1, fx: 5, stop: 16, bm: 8 }] } }), 'demo.gif': 'GIF89a' + 'x'.repeat(900), 'stray.gif': 'GIF89a' + 'y'.repeat(5000), 'cfg.json': '{}' };
  const cfg = { hw: { led: { total: 256, maxpwr: 850, fps: 80, rgbwm: 255, ins: [{ ledma: 55 }], matrix: { mpc: 1 } } }, light: { gc: { bri: 1, col: 2.2, val: 2.2 } }, def: { ps: 3 } };
  const state = { on: true, bri: 200, ps: 3, pl: -1, seg: [{ id: 0, fx: 2, n: 'demo.gif', start: 0, stop: 16, frz: false }, { id: 1, fx: 5, start: 0, stop: 16, frz: false }] };
  const used = () => Math.ceil(Object.values(fs).reduce((s, v) => s + (v.length <= 512 ? 0 : Math.ceil(v.length / 4096) * 4096), 8192) / 1000);
  const info = () => ({ ver: '16.0.1', name: 'T', leds: { count: 256, maxpwr: cfg.hw.led.maxpwr, pwr: L.pwr, matrix: { w: 16, h: 16 }, maxseg: 16 }, fs: { u: used(), t: 983, pmt: L.pmt } });
  const merge = (a, b) => { for (const [k, v] of Object.entries(b)) if (v && typeof v === 'object' && !Array.isArray(v)) merge(a[k] = a[k] || {}, v); else a[k] = v; };
  const L = { kind: 'http', host: 'fake', caps: { files: true, lists: true, cfg: true, gif: true }, seen: Date.now(), posts: [], cfgPosts: [], pwr: 500, pmt: 1, fs, cfgObj: cfg, state, corrupt: false,
    async json(p) {
      L.seen = Date.now();
      if (p === '/json') return { state: JSON.parse(JSON.stringify(state)), info: info(), effects: ['Solid', 'Blink', 'Image', 'Noise'], palettes: ['Default'] };
      if (p === '/json/info') return info();
      if (p === '/json/si') return { state, info: info() };
      if (p === '/json/state') return JSON.parse(JSON.stringify(state));
      if (p === '/json/fxdata') return ['', '', ';;;12', ';;;2'];
      if (p === '/json/cfg') return JSON.parse(JSON.stringify(cfg));
      if (p === '/presets.json') return JSON.parse(fs['presets.json']);
      if (p === '/edit?list=/') return Object.entries(fs).map(([name, v]) => ({ name, type: 'file', size: v.length }));
      throw new Error('404 ' + p);
    },
    async blob(p) { const n = decodeURIComponent(p.slice(1)); if (!(n in fs)) throw new Error('404'); const v = fs[n]; return new Blob([typeof v === 'string' ? v : (L.corrupt ? v.slice(1) : v)]); },
    async post(o) {
      L.posts.push(o); if (o.ps) { state.ps = o.ps; } if (o.bri) state.bri = o.bri;
      if (Array.isArray(o.seg)) for (const s of o.seg) if ('fx' in s && !('n' in s)) Object.assign(state.seg.find(x => x.id === s.id) || {}, { fx: s.fx });
      return { success: true };
    },
    send(o) { L.posts.push(o); },
    // Like 16.0.1: a config write that does not carry hw.led.fps resets it to 42.
    async cfg(o) { L.cfgPosts.push(o); const fps = o.hw && o.hw.led && 'fps' in o.hw.led; merge(cfg, o); if (!fps) cfg.hw.led.fps = 42; if (L.wander) { cfg.light.gc.val = 9; L.wander = false; } return { success: true }; },
    async upload(name, b) { fs[name] = name.endsWith('.json') ? await b.text() : new Uint8Array(await b.arrayBuffer()); if (name === 'presets.json') L.pmt++; },
    // Like 16.0.1: a picture that an Image layer shows cannot be deleted.
    async del(name) { if (state.seg.some(s => s.fx === 2 && s.n === name)) throw new Error('/edit answered HTTP 500'); delete fs[name]; },
    open(h) { L.h = h; }, close() { },
  };
  return L;
}
const fresh = async () => { localStorage.clear(); api = fakeLink(); await Dev.init(); return api; };

test('init loads lists, presets, files', async () => {
  await fresh();
  eq(Dev.fxId('Image'), 2); eq(Dev.fxId('Nope'), -1);
  eq(Dev.list().map(x => [x.id, x.name, x.img, x.pl]), [[3, 'Demo', 'demo.gif', false]]);
  eq(Dev.orphans().map(f => f.name), ['stray.gif']);
  eq([Dev.W(), Dev.H()], [16, 16]);
});
test('ctx carries the power model', async () => {
  await fresh();
  const c = Dev.ctx();
  eq([c.limit, c.ledma, c.gamma, c.base, c.budget, c.panel, c.power], [850, 55, 2.2, 376, 474, 'grid', 'usbc']);
  Prefs.set('panel', 'soft'); eq(Dev.ctx().panel, 'soft');
});
test('storage is counted in blocks', async () => {
  await fresh();
  eq([Dev.blocksOf(300), Dev.blocksOf(513), Dev.blocksOf(4096), Dev.blocksOf(4097)], [0, 1, 1, 2]);
  const u = Dev.usage(); eq(u.total, 240); ok(u.used > 0 && u.free === u.total - u.used);
});
test('checks pass on a good device and name the problem on a bad one', async () => {
  const L = await fresh();
  ok(Dev.check().every(c => c.ok), JSON.stringify(Dev.check().filter(c => !c.ok)));
  Dev.info.ver = '0.15.0'; Dev.info.leds.maxpwr = 0; Dev.info.leds.matrix = null;
  eq(Dev.check().filter(c => !c.ok).map(c => c.id), ['fw', 'matrix', 'limit']);
  Dev.info.leds.matrix = { w: 8, h: 32 };
  eq(Dev.check().filter(c => !c.ok).map(c => c.id), ['fw', 'size', 'limit']);
});
test('writePresets keeps a snapshot and rollback restores it', async () => {
  const L = await fresh();
  await Dev.writePresets(p => { p[7] = { n: 'Seven', on: true }; }, 'add');
  eq(Dev.list().map(x => x.id), [3, 7]);
  eq(Dev.snaps().length, 1); eq(Dev.snaps()[0].n, 1);
  await Dev.rollback(Dev.snaps()[0]);
  eq(Dev.list().map(x => x.id), [3]);
  eq(Dev.snaps().length, 2);
});
test('save uploads, verifies, writes presets and a playlist, then shows it', async () => {
  const L = await fresh();
  const gif = GIF.encode({ width: 16, height: 16, frames: [{ rgba: new Uint8ClampedArray(1024).fill(255), delay: 100 }] });
  const r = await Dev.save({ file: 'new.gif', gif, presets: [{ n: 'A', seg: [{ id: 0, fx: 2, n: 'new.gif' }] }, { n: 'B', seg: [{ id: 0, fx: 2, n: 'new.gif' }] }], playlist: { name: 'A mix', sec: 30 } });
  eq(r, { ids: [4, 5], pl: 6 });
  eq(Dev.presets[6].playlist.ps, [4, 5]); eq(Dev.presets[6].playlist.dur, [300, 300]);
  ok(Dev.files.some(f => f.name === 'new.gif'));
  eq(L.posts.filter(o => o.ps).pop().ps, 6);
  eq(Dev.list().find(x => x.id === 6).thumb, 'new.gif');
});
test('save refuses to write presets when the upload came back different', async () => {
  const L = await fresh(); L.corrupt = true;
  const gif = GIF.encode({ width: 16, height: 16, frames: [{ rgba: new Uint8ClampedArray(1024).fill(9), delay: 100 }] });
  let err = null;
  try { await Dev.save({ file: 'bad.gif', gif, presets: [{ n: 'A', seg: [] }] }); } catch (e) { err = e; }
  ok(err, 'must throw'); eq(Dev.list().map(x => x.id), [3]);
});
test('save into an existing preset replaces it', async () => {
  const L = await fresh();
  const gif = GIF.encode({ width: 16, height: 16, frames: [{ rgba: new Uint8ClampedArray(1024).fill(40), delay: 100 }] });
  const r = await Dev.save({ file: 'demo.gif', gif, presets: [{ n: 'Demo 2', seg: [{ id: 0, fx: 2, n: 'demo.gif' }] }], into: 3 });
  eq(r.ids, [3]); eq(Dev.presets[3].n, 'Demo 2');
  ok(L.posts.some(o => Array.isArray(o.seg) && o.seg[0].fx === 0), 'released the file that was on screen');
});
test('remove deletes the preset and its unused picture', async () => {
  const L = await fresh();
  await Dev.remove(3, true);
  eq(Dev.list().length, 0); ok(!('demo.gif' in L.fs)); ok('stray.gif' in L.fs);
});
test('drop takes a picture off the panel before it deletes it', async () => {
  const L = await fresh();
  // demo.gif is on the panel (preset 3); the device would answer 500 to a plain delete
  let err = null;
  try { await L.del('demo.gif'); } catch (e) { err = e; }
  ok(err && 'demo.gif' in L.fs, 'the fake refuses like the firmware');
  await Dev.drop(['demo.gif', 'stray.gif']);
  ok(!('demo.gif' in L.fs) && !('stray.gif' in L.fs), 'both files are gone');
  ok(L.posts.some(o => Array.isArray(o.seg) && o.seg.every(s => s.fx === 0)), 'the layers were switched off first');
  eq(Dev.files.some(f => /demo|stray/.test(f.name)), false, 'the file list was read again');
});
test('remove right after a try-out still leaves the preset that the panel returns to', async () => {
  const L = await fresh(), px = new Uint8ClampedArray(1024);
  L.fs['presets.json'] = JSON.stringify({ 0: {}, 3: JSON.parse(L.fs['presets.json'])[3], 4: { n: 'Other', seg: [{ id: 0, fx: 3, stop: 16 }] } });
  await Dev.loadPresets();
  await Dev.trial.show(px, [{ id: 0, fx: 0, frz: true }, { id: 1, stop: 0 }], 0, 90);
  // the device reports the try-out, as it does while one runs
  L.h.si({ state: { on: true, bri: 90, ps: -1, pl: -1, seg: [{ id: 0, fx: 0, frz: true, start: 0, stop: 16 }] }, info: await L.json('/json/info') });
  eq(Dev.state.ps, -1);
  L.posts.length = 0;
  await Dev.remove(3, true);
  const ps = L.posts.filter(o => o.ps).map(o => o.ps);
  eq(ps[ps.length - 1], 4, 'the panel ends on the other preset, not on the one that was deleted: ' + JSON.stringify(ps));
  ok(!Dev.presets[3] && !('demo.gif' in L.fs), 'preset and picture are gone');
});
test('guardedCfg changes one value and nothing else', async () => {
  const L = await fresh();
  const r = await Dev.guardedCfg({ hw: { led: { maxpwr: 1700 } } });
  eq(r, { ok: true, stray: [] });
  eq([L.cfgObj.hw.led.maxpwr, L.cfgObj.hw.led.fps, L.cfgObj.hw.led.rgbwm], [1700, 80, 255]);
  ok(!('ins' in L.cfgPosts[0].hw.led) && !('matrix' in L.cfgPosts[0].hw.led), 'does not resend bus or matrix definitions');
});
test('guardedCfg puts back a value the firmware moved', async () => {
  const L = await fresh(); L.wander = true;
  const r = await Dev.guardedCfg({ def: { ps: 5 } });
  eq(r, { ok: true, stray: ['light.gc.val'] });
  eq([L.cfgObj.light.gc.val, L.cfgObj.def.ps, L.cfgObj.hw.led.fps], [2.2, 5, 80]);
});
test('trial shows pixels and puts the preset back', async () => {
  const L = await fresh();
  const px = Dev.pattern();
  await Dev.trial.show(px, [{ id: 0, fx: 0, frz: true }, { id: 1, stop: 0 }], 0, 90);
  ok(Dev.trial.on);
  const push = L.posts.filter(o => o.seg && o.seg.i);
  eq(push.length, 2); eq(push[0].seg.i.length, 129); eq(push[0].seg.i[0], 0); eq(push[1].seg.i[0], 128);
  eq(push[0].seg.i[1], '960000');
  await Dev.trial.stop();
  ok(!Dev.trial.on); eq(L.posts.filter(o => o.ps).pop().ps, 3);
});
test('a second try-out right after the first still returns to the preset', async () => {
  const L = await fresh(), px = new Uint8ClampedArray(1024), segs = [{ id: 0, fx: 0, frz: true }, { id: 1, stop: 0 }];
  await Dev.trial.show(px, segs, 0, 90);
  await Dev.trial.stop();
  // The page has not heard of the restored state yet: it still sees the try-out.
  Dev.state = { on: true, bri: 90, ps: -1, pl: -1, seg: [{ id: 0, fx: 0, frz: true, start: 0, stop: 16 }] };
  await Dev.trial.show(px, segs, 0, 90);
  eq(Dev.trial.keep.ps, 3);
  await Dev.trial.stop();
  eq(L.posts.filter(o => o.ps).pop().ps, 3);
  // Once the device has reported the preset again, the next try-out starts from what it reports,
  // also when the user has changed something since.
  L.h.si({ state: { on: true, bri: 77, ps: 3, pl: -1, seg: [{ id: 0, fx: 2, frz: false, start: 0, stop: 16 }] } });
  L.h.si({ state: { on: false, bri: 77, ps: -1, pl: -1, seg: [{ id: 0, fx: 2, frz: false, start: 0, stop: 16 }] } });
  await Dev.trial.show(px, segs, 0, 90);
  eq([Dev.trial.keep.bri, Dev.trial.keep.on], [77, false]);
  await Dev.trial.stop();
  // A preset the user picked in between is never overridden by the earlier memory.
  await Dev.apply(3);
  Dev.state = { on: true, bri: 60, ps: -1, pl: -1, seg: [{ id: 0, fx: 5, frz: false, start: 0, stop: 16 }] };
  await Dev.trial.show(px, segs, 0, 90);
  eq(Dev.trial.keep.bri, 60);
  await Dev.trial.stop();
});
test('closing the page sends the whole way back at once', async () => {
  const L = await fresh(), px = new Uint8ClampedArray(1024), sent = [];
  L.last = o => { sent.push(o); };
  await Dev.trial.show(px, [{ id: 0, fx: 0, frz: true }, { id: 1, stop: 0 }], 0, 90);
  const n = L.posts.length;
  Dev.trial.stop(1);
  await sleep(0);
  eq(sent.length, 2); eq(sent[1].ps, 3); eq(L.posts.length, n);
});
test('restore lets go of a picture that is on the panel before replacing it', async () => {
  const L = await fresh();
  const bundle = { type: 'automatrix-backup', taken: Date.now(), files: [{ name: 'demo.gif', b64: btoa('GIF89a' + 'z'.repeat(40)) }] };
  setTimeout(() => { document.querySelector('#dlg form button[value=ok], #dlg .pri, #dlg button:last-child').click(); }, 200);
  const done = await Dev.restore(new File([JSON.stringify(bundle)], 'b.json'));
  ok(done);
  const let_go = L.posts.findIndex(o => o.seg && o.seg.every(s => s.fx === 0));
  ok(let_go >= 0, 'the Image layer was released');
  eq(L.posts.filter(o => o.ps).pop().ps, 3);
  ok(String.fromCharCode(...L.fs['demo.gif']).endsWith('zzzz'));
});
test('pattern marks the four corners differently', async () => {
  await fresh();
  const p = Dev.pattern(), at = (x, y) => [p[(y * 16 + x) * 4], p[(y * 16 + x) * 4 + 1], p[(y * 16 + x) * 4 + 2]];
  eq([at(0, 0), at(15, 0), at(0, 15), at(15, 15)], [[150, 0, 0], [0, 150, 0], [0, 0, 150], [90, 90, 90]]);
});
test('backup bundles every file', async () => {
  await fresh();
  const made = [], real = URL.createObjectURL;
  URL.createObjectURL = b => { made.push(b); return real.call(URL, b); };
  const n = await Dev.backup();
  URL.createObjectURL = real;
  eq(n, 4);
  const b = JSON.parse(await made[0].text());
  eq([b.type, b.files.length, 'host' in b], ['automatrix-backup', 4, false]);
});
test('t() falls back to English and fills placeholders', () => {
  eq(t('Preset {0} of {1}', 3, 9), 'Preset 3 of 9');
  I18N.add({ 'Hello {0}': '\u4f60\u597d {0}' });
  eq(t('Hello {0}', 'x'), I18N.lang === 'zh' ? '\u4f60\u597d x' : 'Hello x');
});
