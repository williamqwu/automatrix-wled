// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// A WLED device behind a fake Web Serial port, for end-to-end tests of the hosted page. It speaks the
// byte protocol of docs/USB.md as far as the page uses it and keeps presets, which a real device keeps
// in a file that cannot be read over USB. tests/test_e2e.py loads this file into the page before the
// page's own script and sets __FAKE_SI to the state and info of the mock device.
//   __fake.port        the port that the page opened last
//   __fake.presets     { id: preset as it was saved, or { n } for the ones that were there }
(() => {
  const enc = s => new TextEncoder().encode(s), hex = c => [1, 3, 5].map(i => parseInt(c.slice(i - 1, i + 1), 16));
  const fake = window.__fake = { port: null, presets: { 1: { n: 'One' }, 2: { n: 'Two' }, 5: { n: 'Five' } } };
  class Port {
    constructor() {
      const si = JSON.parse(JSON.stringify(window.__FAKE_SI));
      this.state = si.state; this.info = si.info;
      this.n = this.info.leds.count;
      this.px = new Uint8Array(this.n * 3);
      this.state.ps = 1; this.state.pl = -1;
      this.rx = []; this.need = 0; this.cmds = []; this.closed = false;
      fake.port = this;
    }
    async open() {
      this.readable = new ReadableStream({ start: c => { this.out = c; } });
      this.writable = new WritableStream({ write: u => this.take(u) });
    }
    async close() { this.closed = true; }
    async setSignals() { }
    reply(u) { setTimeout(() => { if (!this.closed) this.out.enqueue(u); }, 5); }
    // The pixels of an "i" list: a number is a start, a second number a stop, a string a colour.
    pixels(list) {
      let at = 0, to = 0, seen = 0;
      for (const v of list) {
        if (typeof v == 'number') { if (seen++) to = v; else at = v; continue; }
        if (seen < 2 || to <= at) to = at + 1;
        for (; at < to; at++) this.px.set(hex(v), at * 3);
        seen = 0;
      }
    }
    show(id) {
      const p = fake.presets[id];
      if (!p) return;
      this.state.ps = id;
      this.state.seg = [{ id: 0, frz: false, fx: 0 }];
      this.px.fill(0);
      const i = p.seg && p.seg[0] && p.seg[0].i;
      if (i) this.pixels(i); else this.px.fill(id * 20 & 255);
      if (p.bri) this.state.bri = p.bri;
    }
    command(o) {
      this.cmds.push(o);
      for (const k of ['on', 'bri']) if (k in o) this.state[k] = o[k];
      // As on the device, a preset is saved or shown a moment after the request was answered.
      if ('psave' in o) setTimeout(() => { fake.presets[o.psave] = o; }, 30);
      else if (o.ps > 0) { if (o.ps != this.state.ps) setTimeout(() => this.show(o.ps), 30); }
      else if (o.seg) {
        const list = Array.isArray(o.seg) ? o.seg : [o.seg];
        if (Array.isArray(o.seg)) this.state.seg = list.filter(s => s.stop !== 0).map((s, id) => ({ id, frz: !!s.frz, fx: s.fx || 0 }));
        for (const s of list) if (s.i) { this.pixels(s.i); (this.state.seg[s.id || 0] || this.state.seg[0]).frz = true; }
        this.state.ps = -1;
      }
      if (o.v) this.reply(enc(JSON.stringify({ state: this.state, info: this.info }) + '\r\n'));
    }
    take(u) {
      this.rx.push(...u);
      while (this.rx.length) {
        if (this.need) {
          if (this.rx.length < this.need) return;
          this.px.set(this.rx.splice(0, this.need).slice(0, this.n * 3)); this.need = 0; continue;
        }
        const b = this.rx[0];
        if (b == 0xC9) {
          if (this.rx.length < 4) return;
          const [, , hi, lo] = this.rx.splice(0, 4);
          this.need = (Math.floor(hi * 256 / 3) + Math.floor(lo / 3)) * 3;
        } else if (b == 123) {
          const e = this.rx.indexOf(10);
          if (e < 0) return;
          this.command(JSON.parse(new TextDecoder().decode(Uint8Array.from(this.rx.splice(0, e + 1)))));
        } else {
          this.rx.shift();
          if (b == 76) {
            const len = this.n * 3, f = new Uint8Array(len + 6);
            f.set([0xC9, 0xDA, len >> 8, len & 255]); f.set(this.px, 4); f.set([0x36, 10], len + 4);
            this.reply(f);
          }
        }
      }
    }
  }
  Object.defineProperty(navigator, 'serial', { configurable: true, value: { requestPort: async () => new Port() } });
})();
