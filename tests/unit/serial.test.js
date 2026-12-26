// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// @load 00-util.js 05-i18n.js 21-serial.x.js 45-fxlist.x.js
// SerialLink against a fake port that plays the device: same byte protocol, same quirks.
const enc = s => new TextEncoder().encode(s);
class FakePort {
  constructor(o = {}) {
    Object.assign(this, { noise: '', delay: 5, bootMs: 0, mute: 0, w: 16, h: 16, split: null }, o);
    this.n = this.w * this.h;
    this.px = new Uint8Array(this.n * 3);
    this.state = { on: true, bri: 40, ps: 3, seg: [{ id: 0 }] };
    // cmds: JSON received, in order. log: everything received, one letter each.
    this.cmds = []; this.log = ''; this.frames = 0; this.live = false; this.rx = []; this.need = 0; this.closed = false;
  }
  async open(opt) {
    this.opt = opt; this.t0 = Date.now();
    this.readable = new ReadableStream({ start: c => { this.out = c; } });
    this.writable = new WritableStream({ write: u => this.take(u) });
    if (this.noise) this.emit(enc(this.noise));
  }
  async close() {
    if (this.readable.locked || this.writable.locked) throw new TypeError('locked');
    this.closed = true;
  }
  async setSignals(s) { (this.signals = this.signals || []).push(s); }
  unplug() { const r = this.out; this.readable = null; r.error(new DOMException('lost', 'NetworkError')); }
  emit(u) { if (!this.closed && this.readable) this.out.enqueue(u); }
  // Replies leave in order after `delay`; `split` cuts them into that many pieces.
  reply(u) {
    this.q = (this.q || Promise.resolve()).then(async () => {
      await sleep(this.delay);
      const k = this.split || 1, step = Math.ceil(u.length / k);
      for (let i = 0; i < u.length; i += step) { this.emit(u.slice(i, i + step)); if (k > 1) await sleep(5); }
    });
  }
  info() { return { ver: '16.0.1', live: this.live, fxcount: 220, name: 'Fake \u00c9\u0250', leds: { count: this.n, maxseg: 4, matrix: { w: this.w, h: this.h } } }; }
  sendState() { this.reply(enc(JSON.stringify({ state: this.state, info: this.info() }) + '\r\n')); }
  ledReply() {
    const u = new Uint8Array(this.n * 3 + 6), len = this.n * 3;
    u.set([0xC9, 0xDA, len >> 8, len & 255]); u.set(this.px, 4); u.set([0x36, 10], len + 4);
    return u;
  }
  take(u) {
    if (Date.now() - this.t0 < this.bootMs) return;
    this.rx.push(...u);
    while (this.rx.length) {
      if (this.need) {
        if (this.rx.length < this.need) return;
        this.frame(this.rx.splice(0, this.need)); this.need = 0; continue;
      }
      const b = this.rx[0];
      if (b === 0xC9) {
        if (this.rx.length < 4) return;
        const [, , hi, lo] = this.rx.splice(0, 4);
        this.need = (Math.floor(hi * 256 / 3) + Math.floor(lo / 3)) * 3;
      } else if (b === 123) {
        const e = this.rx.indexOf(10);
        if (e < 0) return;
        const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(this.rx.splice(0, e + 1))));
        this.log += 'J';
        if (this.mute) { this.mute--; continue; }
        this.cmds.push(o);
        if (o.live === false) this.live = false;
        for (const k of ['on', 'bri', 'ps']) if (k in o) this.state[k] = o[k];
        if (o.v) this.sendState();
      } else {
        this.rx.shift();
        if (b === 76) { this.log += 'L'; if (this.mute) this.mute--; else this.reply(this.ledReply()); }
      }
    }
  }
  // The first frame of realtime mode is swallowed.
  frame(d) {
    this.frames++; this.log += 'F';
    if (!this.live) { this.live = true; this.px.fill(0); return; }
    this.px.set(d);
  }
}
const FAST = { reply: 300, read: 300, save: 300, boot: 300, wait: 1500, poll: 20 };
const link = async (o, times) => { const p = new FakePort(o), l = await SerialLink.connect(p, { ...FAST, ...times }); return [l, p]; };
const picture = (seed, n = 256) => { const d = new Uint8ClampedArray(n * 4); for (let i = 0; i < n; i++) d.set([i & 255, (i * 7 + seed) & 255, seed, 255], i * 4); return d; };
const rgb = px => { const o = []; for (let i = 0; i < px.length; i += 4) o.push(px[i], px[i + 1], px[i + 2]); return o; };
const code = async p => { try { await p; } catch (e) { return e.code; } return 'resolved'; };
// Expands an "i" array the way the firmware documentation describes it.
const expand = (a, n) => {
  const o = Array(n).fill('000000'); let pos = 0, nums = [];
  for (const x of a) {
    if (typeof x === 'number') { nums.push(x); continue; }
    if (nums.length) pos = nums[0];
    const end = nums.length > 1 ? nums[1] : pos + 1;
    while (pos < end) o[pos++] = x;
    nums = [];
  }
  return o;
};

test('connect ignores boot noise and opens at 115200', async () => {
  const [l, p] = await link({ noise: 'ets Jul 29 2019\r\nrst:0x1 (POWERON_RESET)\r\n\xc9 junk {"state": broken\r\nAda\r\n{"error":3}\nhalf a line ' });
  eq([p.opt.baudRate, l.kind, l.host, l.caps], [115200, 'serial', 'USB', { files: false, lists: false, cfg: false, gif: false }]);
  ok(l.seen > 0); await l.close();
});
test('connect waits for a rebooting device', async () => {
  const [l] = await link({ bootMs: 700 });
  eq((await l.json('/json/info')).ver, '16.0.1'); await l.close();
});
test('connect gives up, reports a timeout and closes the port', async () => {
  const p = new FakePort({ mute: 1e9 });
  eq(await code(SerialLink.connect(p, { ...FAST, reply: 60, boot: 60, wait: 200 })), 'timeout');
  ok(p.closed);
});
test('state queries are shaped like the HTTP answers', async () => {
  const [l] = await link();
  const all = await l.json('/json/si'), j = await l.json('/json');
  eq(Object.keys(all), ['state', 'info']);
  eq([all.info.name, j.effects.length, j.palettes[2]], ['Fake \u00c9\u0250', 220, '* Color 1']);
  eq((await l.json('/json/state')).bri, 40);
  await l.close();
});
test('effect list keeps names and flags', async () => {
  const [l] = await link(), fx = await l.json('/json/effects'), d = await l.json('/json/fxdata');
  eq([fx.length, d.length, fx[0], fx.includes('Image')], [220, 220, 'Solid', true]);
  eq(d[fx.indexOf('Blink')], ';;;01'); eq(d[0], ';;;');
  await l.close();
});
test('post resolves with the new state; send expects no reply', async () => {
  const [l, p] = await link();
  eq((await l.post({ bri: 77 })).bri, 77);
  eq(p.cmds.at(-1), { bri: 77, v: true });
  l.send({ bri: 12 });
  eq((await l.json('/json/state')).bri, 12);
  eq(p.cmds.at(-2), { bri: 12 });
  await l.close();
});
test('frame then read returns the same pixels; the first frame is primed', async () => {
  const [l, p] = await link(), a = picture(9), b = picture(50);
  await l.frame(a);
  const f = await l.read();
  eq([f.w, f.h, f.d.length, p.frames], [16, 16, 768, 2]);
  eq([...f.d], rgb(a));
  await l.frame(b);
  eq([...(await l.read()).d], rgb(b)); eq(p.frames, 3);
  await l.close();
});
test('a new picture or preset ends realtime mode, a brightness change does not', async () => {
  const [l, p] = await link();
  await l.frame(picture(1)); await l.post({ bri: 5 }); eq(p.live, true);
  await l.post({ ps: 4 }); eq([p.live, p.cmds.at(-1).live], [false, false]);
  await l.post({ ps: 3 }); ok(!('live' in p.cmds.at(-1)));
  await l.frame(picture(2)); eq([...(await l.read()).d], rgb(picture(2)));
  await l.close();
});
test('frames keep to the line rate and a waiting frame is replaced', async () => {
  const [l, p] = await link(); await l.frame(picture(0));
  const t0 = performance.now(), n0 = p.frames;
  for (let i = 1; i <= 8; i++) await l.frame(picture(i));
  const ms = (performance.now() - t0) / 8;
  log('ms per frame', Math.round(ms)); ok(ms >= 66, 'too fast: ' + ms); eq(p.frames - n0, 8);
  await Promise.all([20, 21, 22, 23].map(i => l.frame(picture(i))));
  eq(p.frames - n0, 9); eq([...(await l.read()).d], rgb(picture(23)));
  await l.close();
});
test('frame length survives the firmware rounding (16x8)', async () => {
  const [l] = await link({ h: 8 }), a = picture(3, 128);
  await l.frame(a); eq([...(await l.read()).d], rgb(a));
  eq((await l.json('/json/info')).leds.count, 128); await l.close();
});
test('concurrent calls run one at a time, in order', async () => {
  const [l, p] = await link({ delay: 30 }); p.log = '';
  const done = [];
  await Promise.all([l.post({ bri: 1 }).then(s => done.push('a' + s.bri)), l.read().then(f => done.push('b' + f.w)),
    l.post({ bri: 2 }).then(s => done.push('c' + s.bri)), l.json('/json/info').then(i => done.push('d' + i.leds.count))]);
  eq(done, ['a1', 'b16', 'c2', 'd256']); eq(p.log, 'JLJJ'); await l.close();
});
test('replies in pieces, and a binary reply glued to a JSON line', async () => {
  const [l, p] = await link({ split: 3 });
  eq((await l.json('/json/state')).ps, 3);
  p.px[5] = 10; p.px[6] = 0xC9; p.px[7] = 0xDA;
  eq((await l.read()).d[7], 0xDA);
  p.split = null; p.emit(Uint8Array.of(...enc('{"state":{"ps":9},"info":' + JSON.stringify(p.info()) + '}\r\n'), ...p.ledReply().slice(0, 100)));
  await sleep(20); p.emit(p.ledReply().slice(100));
  await sleep(20);
  const json = enc('{"state":{"ps":8},"info":' + JSON.stringify(p.info()) + '}\r\n'), led = p.ledReply();
  p.reply = u => p.emit(Uint8Array.of(...(u[0] === 123 ? led : json), ...u));
  eq((await l.json('/json/state')).ps, 3);
  eq([...(await l.read()).d.slice(5, 8)], [10, 0xC9, 0xDA]);
  await l.close();
});
test('a lost request is repeated once, then times out; the link recovers', async () => {
  const [l, p] = await link();
  p.mute = 1; p.log = ''; eq((await l.json('/json/state')).bri, 40); eq(p.log, 'JJ');
  p.mute = 2; p.log = ''; eq(await code(l.read()), 'timeout'); eq(p.log, 'LL');
  eq((await l.post({ bri: 9 })).bri, 9);
  await l.close();
});
test('a device stuck in the middle of a frame is freed by the retry', async () => {
  const [l, p] = await link();
  p.need = 768;
  eq((await l.json('/json/state')).bri, 40); await l.close();
});
test('unsupported calls reject', async () => {
  const [l] = await link();
  for (const c of [() => l.json('/presets.json'), () => l.json('/json/cfg'), () => l.json('/edit?list=/'), () => l.blob('/x.gif'), () => l.upload('x', new Blob()), () => l.del('x'), () => l.cfg({})]) eq(await code(c()), 'unsupported');
  await l.close();
});
test('savePixels sends a preset with its own pixels', async () => {
  const [l, p] = await link(), px = picture(5);
  for (let i = 20; i < 60; i++) px.set([255, 0, 0, 255], i * 4);
  await l.frame(px); p.cmds.length = 0;
  await l.savePixels(12, 'Heart', px, 60);
  const [prep, save] = p.cmds;
  eq(p.cmds.length, 2);
  eq([prep.live, prep.bri, prep.seg[0].fx, prep.seg.length, 'psave' in prep], [false, 60, 0, 4, false]);
  eq([save.psave, save.n, save.o, save.on, save.bri, save.v, 'live' in save], [12, 'Heart', true, true, 60, true, false]);
  eq([save.seg.length, save.seg[0].id, save.seg[0].stop, save.seg[0].stopY, 'fx' in save.seg[0], save.seg[1]], [4, 0, 16, 16, false, { stop: 0 }]);
  const i = save.seg[0].i;
  eq(expand(i, 256), Array.from({ length: 256 }, (_, k) => rgbHex(px, k)));
  ok(i.includes(60) && i.length < 230, 'runs are packed: ' + i.length);
  log('save command bytes', JSON.stringify(save).length);
  p.state.error = 11; eq(await code(l.savePixels(12, 'x', px, 60)), 'device');
  await l.close();
});
test('open polls state and pixels, and leaves the line alone while frames are pushed', async () => {
  const [l, p] = await link(); let si = 0, live = 0;
  l.open({ si: j => { si += !!j.info; }, live: f => { live += f.w === 16; } });
  await sleep(400); eq(si, 1); ok(live >= 2, 'live ' + live);
  await l.frame(picture(1)); await sleep(50); p.log = ''; const n = live;
  await sleep(300); eq([p.log, live], ['', n]);
  await l.close();
});
test('close releases the port and rejects what is waiting; losing the device rejects too', async () => {
  const [l, p] = await link(); p.mute = 1;
  const waiting = code(l.json('/json')); await sleep(20);
  await l.close(); await l.close();
  eq([await waiting, p.closed, await code(l.post({ on: false }))], ['closed', true, 'closed']);
  eq(p.signals, [{ requestToSend: false }, { dataTerminalReady: false }]);
  const [m, q] = await link(); q.mute = 1;
  const lost = code(m.read()); await sleep(20); q.unplug();
  eq([await lost, await code(m.json('/json'))], ['lost', 'lost']); await m.close();
});
