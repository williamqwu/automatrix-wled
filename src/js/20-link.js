// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// The connection layer. Everything above talks to `api` (the active link) and never to fetch or
// WebSocket directly, so that Wi-Fi and USB are interchangeable. See docs/DEVELOPMENT.md.
let api = null;

// Wi-Fi: WLED's HTTP JSON API plus its WebSocket for pushes and the live view.
function HttpLink(host) {
  // A page served over https may only reach a device on the local network through Chrome's
  // local-network-access permission, and cannot open a ws:// socket at all: it polls instead.
  const secure = location.protocol === 'https:';
  const base = 'http://' + host;
  let chain = Promise.resolve(), ws = null, on = null, timer = 0, liveT = 0;
  const link = { kind: 'http', host, base, caps: { files: true, lists: true, cfg: true, gif: true }, seen: 0 };

  // The ESP32 web server handles very little in parallel: requests go one at a time, with retries.
  function http(path, opt = {}, tries = 3) {
    const job = async () => {
      let err;
      for (let i = 0; i < tries; i++) {
        const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), opt.timeout || 9000);
        try {
          const r = await fetch(base + path, { cache: 'no-store', ...(secure ? { targetAddressSpace: 'local' } : {}), ...opt, signal: ctl.signal });
          clearTimeout(tm);
          if (!r.ok) { const e = new Error(t('{0} answered HTTP {1}', path.split('?')[0], r.status)); e.status = r.status; throw e; }
          link.seen = Date.now();
          return r;
        } catch (e) {
          clearTimeout(tm); err = e.name === 'AbortError' ? new Error(t('The device did not answer in time')) : e;
          if (e.status && e.status < 500) break;
          await sleep(400 * (i + 1));
        }
      }
      throw err;
    };
    const p = chain.then(job);
    chain = p.catch(() => { });
    return p;
  }
  // Now and then the device sends only the first part of a long answer and says nothing of it (seen on
  // WLED 16.0.1 with the effect details, in one request of four). What cannot be read is asked again,
  // up to five times.
  link.json = async p => {
    for (let i = 0; ; i++) {
      const r = await http(p);
      try { return await r.json(); } catch (e) { if (i > 4) throw e; }
    }
  };
  link.blob = async p => (await http(p)).blob();
  link.post = async o => (await http('/json/state', { method: 'POST', body: JSON.stringify(o) })).json();
  link.cfg = async o => (await http('/json/cfg', { method: 'POST', body: JSON.stringify(o) })).json();
  link.upload = async (name, blob) => {
    const fd = new FormData(); fd.append('data', blob, '/' + name.replace(/^\//, ''));
    return (await http('/upload', { method: 'POST', body: fd, timeout: 25000 })).text();
  };
  link.del = name => http('/edit?func=delete&path=' + encodeURIComponent('/' + name), {}, 1);
  // For the moment the page closes: one request outside the queue that the browser finishes on its own.
  link.last = o => fetch(base + '/json/state', { method: 'POST', body: JSON.stringify(o), keepalive: true, ...(secure ? { targetAddressSpace: 'local' } : {}) }).catch(() => { });
  // Small frequent changes (sliders) go through the socket when there is one.
  link.send = o => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); else link.post(o).catch(() => { }); };
  // Is the socket open? And link.up counts how often one was opened: what went into an earlier one
  // shortly before it broke may never have arrived.
  link.fast = () => !!ws && ws.readyState === 1;

  function socket() {
    if (!on || secure) return;
    let s;
    try { s = new WebSocket('ws://' + host + '/ws'); } catch (e) { return; }
    s.binaryType = 'arraybuffer'; ws = s;
    s.onopen = () => { link.up = (link.up || 0) + 1; if (on && on.live) s.send('{"lv":true}'); };
    s.onmessage = ev => {
      link.seen = Date.now();
      if (typeof ev.data === 'string') {
        let j = null;
        try { j = JSON.parse(ev.data); } catch (e) { /* not JSON */ }
        if (j && (j.state || j.info)) on.si(j);
        return;
      }
      // Live view frame: 'L', version, [w, h,] then RGB triplets in matrix order.
      const u = new Uint8Array(ev.data);
      if (u[0] !== 76 || !on.live) return;
      const two = u[1] === 2, off = two ? 4 : 2, w = two ? u[2] : (u.length - 2) / 3 | 0, h = two ? u[3] : 1;
      if (u.length < off + w * h * 3) return;
      liveT = Date.now();
      on.live({ w, h, d: u.subarray(off, off + w * h * 3) });
    };
    s.onclose = () => { if (ws === s) { ws = null; if (on) setTimeout(socket, 2500); } };
    s.onerror = () => { try { s.close(); } catch (e) { /* already closed */ } };
  }
  // h.si gets the device's reports. h.live, when given, gets the live view; a page that does not look
  // at it leaves the device more time for everything else.
  link.open = h => {
    on = h; socket();
    timer = setInterval(() => {
      if (ws && ws.readyState === 1) {
        ws.send('{"v":true}');
        // The firmware serves one live client; ask again when another page took the stream, but only
        // while this page is the one being looked at.
        if (on.live && !document.hidden && Date.now() - liveT > 3000) ws.send('{"lv":true}');
      } else link.json('/json/si').then(on.si, () => { });
    }, 2500);
  };
  link.close = () => { on = null; clearInterval(timer); if (ws) ws.close(); ws = null; };
  return link;
}
