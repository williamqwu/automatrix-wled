// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// USB connection through the Web Serial API: a second implementation of the link object described in
// docs/DEVELOPMENT.md. The bytes on the wire are described in docs/USB.md.
const SerialLink = (() => {
  // Milliseconds on the wire per byte at 115200 baud, 8N1. Faster rates made the device stop answering.
  const BAUD = 115200, WIRE = 10000 / BAUD;
  // The device blanks the first frame when it enters realtime mode, and leaves the mode 2.5 s after the
  // last frame by default. After a pause this long the next frame is sent twice.
  const REPRIME = 1000;
  const PALETTES = ['Default', '* Random Cycle', '* Color 1', '* Colors 1&2', '* Color Gradient', '* Colors Only'];
  const supported = !!(navigator.serial && window.isSecureContext);
  const fail = (code, text) => Object.assign(new Error(text), { code });
  const refuse = async () => { throw fail('unsupported', t('This is not possible over USB')); };
  const line = o => new TextEncoder().encode(JSON.stringify(o) + '\n');

  // One TPM2 data frame. The firmware divides the two length bytes by 3 separately, so the declared
  // length is raised until it counts the right number of pixels; the data itself stays n * 3 bytes.
  function tpm2(px) {
    const n = px.length >> 2, f = new Uint8Array(n * 3 + 5);
    let len = n * 3;
    while (Math.floor((len >> 8) * 256 / 3) + Math.floor((len & 255) / 3) < n) len++;
    f.set([0xC9, 0xDA, len >> 8, len & 255]);
    for (let i = 0; i < n; i++) f.set(px.subarray(i * 4, i * 4 + 3), 4 + i * 3);
    f[f.length - 1] = 0x36;
    return f;
  }
  // Pixels as a WLED "i" array: colours in order, runs of four or more as start, stop, colour.
  function runs(px) {
    const out = [], n = px.length >> 2;
    for (let i = 0, e; i < n; i = e) {
      const c = rgbHex(px, i);
      for (e = i + 1; e < n && rgbHex(px, e) === c;) e++;
      if (e - i > 3) out.push(i, e, c);
      else for (let k = i; k < e; k++) out.push(c);
    }
    return out;
  }

  // T: times in ms, see connect().
  function make(port, T) {
    let buf = new Uint8Array(0), want = null, tail = Promise.resolve(), depth = 0, busy = 0, rx = 0;
    let si = null, on = null, dead = null, closing = null, next = null, last = 0, reader = null;
    const writer = port.writable.getWriter();
    const link = { kind: 'serial', host: 'USB', caps: { files: false, lists: false, cfg: false, gif: false }, seen: 0 };

    // ---- receiving ----
    const got = (kind, v) => {
      link.seen = Date.now();
      if (want && want.kind === kind) { want.ok(v); want = null; }
    };
    // Anything that is not a complete state reply (boot log, error notes) is noise.
    function text(u) {
      const s = new TextDecoder().decode(u), i = s.indexOf('{"state"');
      if (i < 0) return;
      let j;
      try { j = JSON.parse(s.slice(i)); } catch (e) { return; }
      if (j.info) { si = j; got('state', j); }
    }
    const size = () => { const L = si.info.leds, m = L.matrix; return m ? [m.w, m.h] : [L.count, 1]; };
    // The stream mixes text lines with binary frames C9 DA len len data 36 0A. C9 DA is never valid
    // UTF-8, so it cannot be part of a text line.
    function feed(chunk) {
      rx = Date.now();
      const all = new Uint8Array(buf.length + chunk.length);
      all.set(buf); all.set(chunk, buf.length); buf = all;
      for (;;) {
        const nl = buf.indexOf(10);
        let s = buf.indexOf(0xC9);
        while (s >= 0 && buf[s + 1] !== 0xDA) s = buf.indexOf(0xC9, s + 1);
        if (nl >= 0 && (s < 0 || nl < s)) { text(buf.subarray(0, nl)); buf = buf.subarray(nl + 1); continue; }
        if (s < 0) return;
        buf = buf.subarray(s);
        if (buf.length < 4) return;
        const len = buf[2] << 8 | buf[3];
        if (!si || len !== si.info.leds.count * 3) { buf = buf.subarray(2); continue; }
        if (buf.length < len + 6) return;
        if (buf[len + 4] !== 0x36 || buf[len + 5] !== 10) { buf = buf.subarray(2); continue; }
        const [w, h] = size();
        got('leds', { w, h, d: buf.slice(4, 4 + w * h * 3) });
        buf = buf.subarray(len + 6);
      }
    }
    function die(e) {
      dead = dead || e;
      if (want) { want.no(dead); want = null; }
    }
    // After a line error the port offers a fresh stream; when it does not, the device is gone.
    const reading = (async () => {
      for (let st; !dead && port.readable && port.readable !== st;) {
        st = port.readable; reader = st.getReader();
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            feed(value);
          }
        } catch (e) { /* the loop condition decides */ }
        reader.releaseLock();
      }
      die(fail('lost', t('The USB connection was lost')));
    })();

    // ---- sending: one job at a time, spaced by the time its bytes need on the wire ----
    async function write(u) {
      const ms = busy - Date.now();
      if (ms > 0) await sleep(ms);
      if (dead) throw dead;
      busy = Date.now() + u.length * WIRE + 4;
      await writer.write(u);
    }
    function job(fn) {
      next = null; depth++;
      const p = tail.then(() => { if (dead) throw dead; return fn(); }), done = () => { depth--; };
      tail = p.then(done, done);
      return p;
    }
    async function quiet() { for (let i = 0; i < 20 && Date.now() - rx < 200; i++) await sleep(50); }
    // bytes() is called when the request's turn has come. A lost request is sent once more, so
    // do not send relative changes (toggle, next preset). Before that, zeros complete a frame the device
    // may still be waiting for; on their own they mean nothing to it.
    const request = (kind, bytes, ms) => job(async () => {
      const reply = new Promise((ok, no) => { want = { kind, ok, no }; });
      reply.catch(() => { });
      try {
        const data = bytes();
        for (let i = 0; i < 2; i++) {
          if (i) {
            buf = new Uint8Array(0);
            await write(new Uint8Array(si ? si.info.leds.count * 3 : 768));
            if (!want) return await reply;
          }
          await write(data);
          const v = await Promise.race([reply, sleep(ms + data.length * WIRE)]);
          // The first answer may still be under way: do not let it answer the next request.
          if (v) { if (i) await quiet(); return v; }
        }
        throw fail('timeout', t('The device did not answer in time'));
      } finally { want = null; }
    });
    const state = (ms = T.reply) => request('state', () => line({ v: true }), ms);
    // Nothing but pushed frames is shown in realtime mode, so a new picture or preset has to end it.
    const change = (o, v) => {
      const x = { ...o };
      if (last && (o.seg || o.ps || o.playlist) && !('live' in o || 'psave' in o)) x.live = false;
      if (x.live === false) last = 0;
      if (v) x.v = true;
      return line(x);
    };

    link.json = async path => {
      const p = path.split('?')[0], names = () => Array.from({ length: si.info.fxcount }, (_, i) => (FXLIST[i] || 'RSVD').split('|'));
      if (p === '/json/effects') return names().map(x => x[0]);
      if (p === '/json/fxdata') return names().map(x => ';;;' + (x[1] || ''));
      if (p === '/json/palettes') return PALETTES.slice();
      if (!['/json', '/json/si', '/json/state', '/json/info'].includes(p)) return refuse();
      const j = await state();
      if (p === '/json') return { ...j, effects: names().map(x => x[0]), palettes: PALETTES.slice() };
      return p === '/json/state' ? j.state : p === '/json/info' ? j.info : j;
    };
    link.post = o => request('state', () => change(o, true), 'psave' in o ? T.save : T.reply).then(j => j.state);
    link.send = o => {
      if (o.v) request('state', () => change(o, true), T.reply).then(j => on && on.si(j)).catch(() => { });
      else job(() => write(change(o))).catch(() => { });
    };
    link.blob = link.cfg = link.upload = link.del = refuse;

    link.read = () => request('leds', () => Uint8Array.of(0x4C), T.read);
    // Resolves when the frame has been handed over. A frame that is still waiting is replaced by a newer
    // one, so that a fast caller gets fewer frames instead of a growing delay.
    link.frame = px => {
      if (next) { next.px = px; return next.p; }
      const n = { px };
      n.p = job(async () => {
        if (next === n) next = null;
        const f = tpm2(n.px);
        if (Date.now() - last > REPRIME) await write(f);
        await write(f);
        last = Date.now();
      });
      next = n;
      return n.p;
    };
    // A preset that carries its pixels, stored by the firmware exactly as sent ("o"). It replaces what
    // was under that id. The segment is prepared first and "fx" is left out of the preset: a change of
    // geometry or effect makes the firmware clear the segment on its next frame, pixels included.
    link.savePixels = async (id, name, px, bri) => {
      const [w, h] = size(), i = runs(px);
      if (i.length * 23 > 22000) throw fail('toobig', t('This picture is too large for a preset'));
      while (new TextEncoder().encode(name).length > 32) name = [...name].slice(0, -1).join('');
      const base = { id: 0, start: 0, stop: w, startY: 0, stopY: h, grp: 1, spc: 0, of: 0, on: true, bri: 255, bm: 0, rev: false, mi: false, rY: false, mY: false, tp: false };
      const rest = Array.from({ length: si.info.leds.maxseg - 1 }, () => ({ stop: 0 }));
      await link.post({ live: false, on: true, bri, tt: 0, seg: [{ ...base, fx: 0 }, ...rest] });
      await sleep(100);
      const st = await link.post({ psave: id, n: name, o: true, on: true, bri, seg: [{ ...base, i }, ...rest] });
      if (st.error === 11 || st.error === 19) throw fail('device', t('The device could not save the preset (error {0})', st.error));
      return st;
    };

    link.open = h => {
      on = h;
      (async () => {
        for (let due = 0; on === h && !dead;) {
          try {
            if (depth) { /* somebody is using the line */ }
            else if (Date.now() >= due) { due = Date.now() + 2500; const j = await state(); if (on === h) h.si(j); }
            else if (h.live && Date.now() - last > REPRIME) { const f = await link.read(); if (on === h) h.live(f); }
          } catch (e) { /* api.seen tells how long the device has been silent */ }
          await sleep(T.poll);
        }
      })();
    };
    link.close = () => closing = closing || (async () => {
      on = null;
      die(fail('closed', t('The USB connection is closed')));
      try { await reader.cancel(); } catch (e) { /* already gone */ }
      await reading; await tail;
      writer.releaseLock();
      // RTS before DTR: the other order passes through the combination that resets many ESP32 boards.
      try { await port.setSignals({ requestToSend: false }); await port.setSignals({ dataTerminalReady: false }); } catch (e) { /* already gone */ }
      try { await port.close(); } catch (e) { /* already gone */ }
    })();
    // Opening the port may have rebooted the device: ask until it answers.
    link.ready = async () => {
      for (const end = Date.now() + T.wait; ;) {
        try { return await state(T.boot); } catch (e) { if (dead || Date.now() > end) throw e; }
      }
    };
    return link;
  }

  // Must be called from a click. Tests pass their own port and shorter times (ms).
  async function connect(port, times) {
    if (!port) {
      if (!supported) return refuse();
      try { port = await navigator.serial.requestPort(); } catch (e) { throw e.name === 'NotFoundError' ? fail('cancelled', t('No device was chosen')) : e; }
    }
    try { await port.open({ baudRate: BAUD, bufferSize: 8192 }); } catch (e) { throw fail('busy', t('The USB port could not be opened. Is another program using it?')); }
    const link = make(port, { reply: 2000, read: 1000, save: 6000, boot: 800, wait: 12000, poll: 250, ...times });
    try { await link.ready(); } catch (e) { await link.close(); throw e; }
    delete link.ready;
    return link;
  }
  return { supported, connect };
})();
I18N.add({
  'This is not possible over USB': 'USB 连接做不到这一项',
  'The device did not answer in time': '设备没有及时应答',
  'The USB connection was lost': 'USB 连接断开了',
  'The USB connection is closed': 'USB 连接已关闭',
  'This picture is too large for a preset': '这张图太大，存不进预设',
  'The device could not save the preset (error {0})': '设备没能保存预设（错误 {0}）',
  'No device was chosen': '没有选择设备',
  'The USB port could not be opened. Is another program using it?': '打不开 USB 串口。是不是有别的程序正在用它？',
});
