// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// The device model: what the panel is, what is on it, and the few careful ways we write to it.
// Settings that only matter to this page live in the browser (Prefs), not on the device.
const Prefs = {
  get: k => store.get('p.' + k, { panel: 'grid', power: 'usbc1' }[k]),
  set: (k, v) => store.set('p.' + k, v),
};

const Dev = (() => {
  const D = { info: null, state: null, cfg: null, presets: {}, files: [], effects: [], fxdata: [], palettes: [], live: null, online: false };
  const IMG = /\.(gif|png|jpe?g|bmp)$/i, BLOCK = 4096, RESERVE = 8;
  const subs = {}, thumbs = new Map();
  const emit = (e, a) => (subs[e] || []).forEach(f => f(a));
  const clone = o => JSON.parse(JSON.stringify(o));
  const real = p => p && Object.keys(p).length > 0;
  let fpsWin = [];
  // Reads a list again shortly after the device said that it changed. When the device is away at that
  // moment, the read is tried again until it works, so that the list does not stay behind.
  const tm = {}, later = (f, ms = 900) => { clearTimeout(tm[f]); tm[f] = setTimeout(() => D[f]().catch(() => later(f, 5000)), ms); };
  D.on = (e, f) => { (subs[e] = subs[e] || []).push(f); };
  D.W = () => (D.info && D.info.leds.matrix && D.info.leds.matrix.w) || 16;
  D.H = () => (D.info && D.info.leds.matrix && D.info.leds.matrix.h) || 16;
  D.fxId = name => D.effects.indexOf(name);

  function onSI(j) {
    const old = D.info;
    if (j.state) D.state = j.state;
    if (j.info) D.info = j.info;
    if (!D.state || !D.info) return;
    // The device has reported what a try-out gave back: from here on its reports are the truth again.
    if (j.state && D.trial.was && isBack(D.trial.was, j.state)) D.trial.was = null;
    if (old && j.info && old.fs) {
      // The firmware bumps `pmt` when presets change and `u` when files change, whoever did it.
      if (old.fs.pmt !== j.info.fs.pmt && api.caps.lists) later('loadPresets');
      if (old.fs.u !== j.info.fs.u && api.caps.files) later('loadFiles');
    }
    emit('si');
  }
  const isBack = (k, s) => k.pl > 0 ? s.pl === k.pl : k.ps > 0 ? s.ps === k.ps : !s.seg.some(x => x.frz);
  function onLive(f) {
    const now = performance.now();
    fpsWin.push(now); while (now - fpsWin[0] > 2000) fpsWin.shift();
    D.live = { w: f.w, h: f.h, d: f.d, t: now, fps: fpsWin.length > 1 ? (fpsWin.length - 1) / ((now - fpsWin[0]) / 1000) : 0 };
    emit('live', D.live);
  }
  // live = false: the page does not show the live view and does not ask the device for it.
  D.init = async live => {
    const all = await api.json('/json');
    D.effects = all.effects || []; D.palettes = all.palettes || [];
    onSI(all);
    D.fxdata = await api.json('/json/fxdata').catch(() => []);
    D.cfg = api.caps.cfg ? await api.json('/json/cfg').catch(() => null) : null;
    if (api.caps.files) await D.loadFiles();
    if (api.caps.lists) await D.loadPresets();
    api.open({ si: onSI, live: live !== false && onLive });
    D.online = true; emit('conn', true);
    setInterval(() => {
      const on = Date.now() - api.seen < 8000;
      if (on !== D.online) { D.online = on; emit('conn', on); }
    }, 2500);
  };

  // ---- power and set-up ----
  D.ctx = () => {
    const L = D.info.leds, c = D.cfg, n = L.count, limit = L.maxpwr || 0, base = 120 + n;
    const ins = c && c.hw.led.ins[0], gc = c && c.light.gc;
    return { W: D.W(), H: D.H(), n, panel: Prefs.get('panel'), power: Prefs.get('power').replace(/\d/, ''), limit,
      ledma: (ins && ins.ledma) || 55, gamma: gc ? (gc.col > 1 ? gc.col : 1) : 2.2, base, budget: limit ? limit - base : Infinity };
  };
  D.limitFor = power => ({ usbc1: 850, usbc2: 1700, usbc3: 2500, pc: 500 }[power] || null);
  D.check = () => {
    const i = D.info, v = parseFloat(i.ver), m = i.leds.matrix, u = D.usage();
    const r = (id, ok, yes, no) => ({ id, ok, text: ok ? yes : no });
    return [
      r('fw', v >= 16, t('WLED {0}', i.ver), t('WLED {0} is too old. Version 16.0 or later is needed.', i.ver)),
      r('matrix', !!m, t('2D matrix is set up'), t('The 2D matrix is not set up in WLED.')),
      r('size', !m || (m.w === 16 && m.h === 16), t('Matrix is 16×16'), t('The matrix is {0}×{1}. Only 16×16 is tested.', D.W(), D.H())),
      r('image', D.fxId('Image') >= 0, t('Image effect is available'), t('This firmware has no Image effect, so it cannot show pictures.')),
      r('limit', i.leds.maxpwr > 0, t('Current limit {0} mA', i.leds.maxpwr), t('The current limiter is off. Set a limit that matches your power supply.')),
      r('space', !u.total || u.free >= RESERVE + 2, t('{0} of {1} storage blocks free', u.free, u.total), t('Storage is almost full: {0} of {1} blocks free.', u.free, u.total)),
    ];
  };
  const diff = (a, b, path = [], out = []) => {
    const obj = v => v && typeof v === 'object' && !Array.isArray(v);
    if (obj(a) && obj(b)) for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], path.concat(k), out);
    else if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ path, was: a });
    return out;
  };
  const leaves = (o, path = [], out = []) => {
    for (const [k, v] of Object.entries(o)) v && typeof v === 'object' && !Array.isArray(v) ? leaves(v, path.concat(k), out) : out.push(path.concat(k).join('.'));
    return out;
  };
  const put = (o, path, v) => { path.slice(0, -1).forEach(k => { o = o[k] = o[k] || {}; }); o[path[path.length - 1]] = v; };
  // A partial config write makes this firmware reset unrelated values (the LED refresh rate, for one).
  // So: send the plain values of hw.led along with the change, read the config back, and put back
  // anything else that moved.
  D.guardedCfg = async patch => {
    const before = await api.json('/json/cfg'), want = leaves(patch);
    const write = async body => {
      body.hw = body.hw || {}; body.hw.led = body.hw.led || {};
      for (const [k, v] of Object.entries(before.hw.led)) if (typeof v !== 'object' && !(k in body.hw.led)) body.hw.led[k] = v;
      await api.cfg(body); await sleep(1200);
      return api.json('/json/cfg');
    };
    let after = await write(clone(patch));
    const stray = diff(before, after).filter(d => !want.includes(d.path.join('.')) && typeof d.was !== 'object');
    if (stray.length) {
      const fix = {};
      for (const d of stray) put(fix, d.path, d.was);
      for (const k of want) put(fix, k.split('.'), k.split('.').reduce((o, p) => o[p], patch));
      after = await write(fix);
    }
    D.cfg = after;
    const ok = want.every(k => JSON.stringify(k.split('.').reduce((o, p) => o && o[p], after)) === JSON.stringify(k.split('.').reduce((o, p) => o[p], patch)));
    api.json('/json/info').then(info => onSI({ info }), () => { });
    return { ok, stray: stray.map(d => d.path.join('.')) };
  };

  // ---- presets ----
  const imgOf = p => { const s = (p.seg || []).find(s => s && s.n && IMG.test(s.n) && s.stop !== 0); return s ? String(s.n).replace(/^\//, '') : null; };
  D.list = () => {
    const all = Object.entries(D.presets).filter(([id, p]) => +id > 0 && real(p))
      .map(([id, p]) => ({ id: +id, p, name: p.n || t('Preset {0}', id), img: imgOf(p), pl: !!p.playlist }));
    for (const x of all) {
      const first = x.pl && (x.p.playlist.ps || []).map(id => all.find(a => a.id === id)).find(a => a && a.img);
      x.thumb = x.pl ? (first ? first.img : null) : x.img;
    }
    return all.sort((a, b) => a.id - b.id);
  };
  // New presets go after the highest id; when that is full, into the first gap.
  const freeId = p => {
    const used = Object.keys(p).map(Number).filter(i => i > 0 && real(p[i])), top = used.length ? Math.max(...used) + 1 : 1;
    if (top <= 250) return top;
    for (let i = 1; i <= 250; i++) if (!used.includes(i)) return i;
    throw new Error(t('All 250 preset slots are in use'));
  };
  D.nextId = () => freeId(D.presets);
  D.loadPresets = async () => { D.presets = await api.json('/presets.json'); emit('presets'); };
  D.apply = async id => {
    const st = D.state;
    D.trial.was = null;
    if (st && st.pl > 0 && st.ps === id) {
      // A playlist that happens to rest on this preset ignores "switch to the same preset": step away first.
      const other = D.list().find(x => !x.pl && x.id !== id);
      if (other) { await api.post({ ps: other.id }); await sleep(250); }
    }
    await api.post({ ps: id });
    api.send({ v: true });
  };
  D.snaps = () => store.get('snaps', []);
  // The one way presets.json is changed: read the latest, keep a snapshot, change, write the whole file.
  D.writePresets = async (mutate, why) => {
    const cur = await api.json('/presets.json');
    let snaps = [{ t: Date.now(), why, n: Object.keys(cur).filter(k => +k > 0).length, json: JSON.stringify(cur) }].concat(D.snaps()).slice(0, 12);
    while (!store.set('snaps', snaps) && snaps.length > 1) snaps = snaps.slice(0, -1);
    mutate(cur);
    if (!cur[0]) cur[0] = {};
    await api.upload('presets.json', new Blob([JSON.stringify(cur)], { type: 'application/json' }));
    await sleep(300);
    await D.loadPresets();
  };
  const replaceAll = obj => p => { for (const k of Object.keys(p)) delete p[k]; Object.assign(p, obj); };
  D.rollback = snap => D.writePresets(replaceAll(JSON.parse(snap.json)), 'roll back');
  D.playlist = (ids, sec, name) => ({ playlist: { ps: ids, dur: ids.map(() => Math.round(sec * 10)), transition: ids.map(() => 7), repeat: 0, end: 0, r: false }, on: true, n: name });
  // id: the playlist that is written again, when it exists already.
  D.makePlaylist = async (ids, sec, name, id) => {
    await D.writePresets(p => { id = id || freeId(p); p[id] = D.playlist(ids, sec, name); }, 'playlist');
    await D.apply(id);
    return id;
  };
  D.remove = async (id, withImage) => {
    if (D.trial.on) await D.trial.stop();
    // What the panel shows, or is on its way back to after a try-out.
    const x = D.list().find(o => o.id === id), st = D.trial.was || D.state;
    if (st && (st.pl === id || st.ps === id)) {
      const other = D.list().find(o => !o.pl && o.id !== id);
      if (other) await D.apply(other.id);
    }
    await D.writePresets(p => { delete p[id]; }, 'delete ' + id);
    if (withImage && x && x.img && !D.list().some(o => o.img === x.img) && D.files.some(f => f.name === x.img)) await D.drop([x.img]);
  };

  // ---- files and storage ----
  D.loadFiles = async () => {
    D.files = (await api.json('/edit?list=/')).filter(f => f.type !== 'dir').map(f => ({ name: f.name.replace(/^\//, ''), size: f.size }));
    emit('files');
  };
  // The file system has 4 KB blocks; a very small file is stored inline and takes none.
  D.blocksOf = bytes => bytes <= 512 ? 0 : Math.ceil(bytes / BLOCK);
  D.usage = () => {
    const fs = D.info && D.info.fs || { u: 0, t: 0 }, total = Math.round(fs.t * 1000 / BLOCK), used = Math.round(fs.u * 1000 / BLOCK);
    return { used, total, free: total - used };
  };
  D.orphans = () => { const used = new Set(D.list().map(x => x.img)); return D.files.filter(f => IMG.test(f.name) && !used.has(f.name)); };
  D.thumb = name => {
    const f = D.files.find(f => f.name === name), key = name + ':' + (f ? f.size : '');
    if (!thumbs.has(key)) thumbs.set(key, api.blob('/' + encodeURIComponent(name)).then(b => URL.createObjectURL(b)));
    return thumbs.get(key);
  };
  const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(blob); });
  D.backup = async () => {
    await D.loadFiles();
    const b = { type: 'automatrix-backup', version: 1, taken: new Date().toISOString(), wled: D.info.ver, files: [] };
    for (const f of D.files) { const blob = await api.blob('/' + encodeURIComponent(f.name)); b.files.push({ name: f.name, size: blob.size, b64: await b64(blob) }); }
    download(new Blob([JSON.stringify(b)], { type: 'application/json' }), `automatrix-backup-${stamp()}.json`);
    return b.files.length;
  };
  // Accepts a bundle from backup() (or from the earlier tool) or a plain presets.json.
  // Configuration is deliberately not restored here: that reboots the device (use tools/restore.py).
  // The panel keeps playing its loaded copy of a file that is overwritten while it is on screen, until the
  // effect starts again, and it refuses to delete such a file (HTTP 500): let go of the file first. What
  // is on screen is asked from the device, because its last report can be older than a try-out.
  // Resolves true when it had to.
  const release = async names => {
    const seg = (await api.json('/json/state')).seg;
    if (!seg.some(s => names.includes(String(s.n).replace(/^\//, '')))) return false;
    await api.post({ seg: seg.map(s => ({ id: s.id, fx: 0 })) });
    await sleep(250);
    return true;
  };
  // Deletes files. A picture that is on screen is taken off the panel first.
  D.drop = async names => { await release(names); for (const n of names) await api.del(n); await D.loadFiles(); };
  D.restore = async file => {
    let b;
    try { b = JSON.parse(await file.text()); } catch (e) { throw new Error(t('This is not a JSON file')); }
    if (b && Array.isArray(b.files) && /-backup$/.test(b.type || '')) {
      const imgs = b.files.filter(f => IMG.test(f.name)), pre = b.files.find(f => f.name === 'presets.json');
      const r = await ask(t('Restore from backup'), [
        { type: 'note', label: t('Backup of {0} with {1} files', new Date(b.taken).toLocaleString(), b.files.length) },
        { key: 'imgs', type: 'checkbox', label: t('Restore {0} pictures (same names are replaced)', imgs.length), value: true },
        { key: 'pre', type: 'checkbox', label: t('Restore all presets (replaces presets.json)'), value: !!pre }], { ok: t('Restore') });
      if (!r) return false;
      const blob = f => new Blob([Uint8Array.from(atob(f.b64), c => c.charCodeAt(0))]);
      const st = D.state, back = st.pl > 0 ? st.pl : st.ps, shown = r.imgs && await release(imgs.map(f => f.name));
      if (r.imgs) for (const f of imgs) await api.upload(f.name, blob(f));
      if (r.pre && pre) await D.writePresets(replaceAll(JSON.parse(await blob(pre).text())), 'restore');
      await D.loadFiles();
      if (shown && real(D.presets[back])) await D.apply(back);
      return true;
    }
    if (b && typeof b === 'object' && Object.keys(b).length && Object.keys(b).every(k => /^\d+$/.test(k))) {
      if (!await confirmBox(t('Restore presets?'), t('This file holds {0} presets. It replaces every preset on the device.', Object.keys(b).filter(k => +k > 0).length), { ok: t('Restore') })) return false;
      await D.writePresets(replaceAll(b), 'restore');
      return true;
    }
    throw new Error(t('Not a backup made by this page and not a presets.json'));
  };

  // ---- showing things on the panel ----
  // Orientation test picture: red top-left, green top-right, blue bottom-left, white bottom-right, and an F.
  D.pattern = () => {
    const W = D.W(), H = D.H(), px = new Uint8ClampedArray(W * H * 4);
    const dot = (x, y, c) => { if (x >= 0 && y >= 0 && x < W && y < H) px.set(c, (y * W + x) * 4); };
    for (let i = 3; i < px.length; i += 4) px[i] = 255;
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
      dot(x, y, [150, 0, 0]); dot(W - 1 - x, y, [0, 150, 0]); dot(x, H - 1 - y, [0, 0, 150]); dot(W - 1 - x, H - 1 - y, [90, 90, 90]);
    }
    const x0 = (W >> 1) - 2, y0 = (H >> 1) - 3;
    for (let y = 0; y < 7; y++) for (let x = 0; x < 4; x++) if (x === 0 || y === 0 || (y === 3 && x < 3)) dot(x0 + x, y0 + y, [150, 120, 0]);
    return px;
  };
  // Writes a W×H picture into a segment (this freezes the segment). 128 colours per request.
  D.push = async (px, seg) => {
    const n = px.length / 4;
    for (let s = 0; s < n; s += 128) {
      const i = [s];
      for (let k = s; k < Math.min(n, s + 128); k++) i.push(rgbHex(px, k));
      await api.post({ seg: { id: seg, i } });
    }
  };
  D.trial = {
    on: false, keep: null, was: null, till: 0,
    async start() {
      if (this.on) return;
      const s = D.state;
      // For a moment after a try-out the last state the device reported can still be that try-out. Until it
      // reports what was restored, what the panel showed before the earlier try-out is still the way back.
      this.keep = Date.now() < this.till && this.was || { ps: s.ps, pl: s.pl, bri: s.bri, on: s.on, seg: clone(s.seg) };
      this.on = true;
    },
    async show(px, segs, img, bri) {
      await this.start();
      await api.post({ on: true, bri, transition: 0, seg: segs });
      // The firmware clears a segment on the frame after its geometry or effect changed: write pixels after that.
      await sleep(80);
      await D.push(px, segs[img].id);
    },
    // `now`: the page is closing. Nothing can be awaited then, so the requests go out at once on their own.
    async stop(now) {
      if (!this.on) return;
      const k = this.keep, ids = k.seg.map(s => s.id), post = now && api.last ? o => void api.last(o) : api.post;
      this.on = false; this.was = k; this.till = Date.now() + 4000;
      if (k.pl > 0 || k.ps > 0) {
        await post({ seg: k.seg.map(s => ({ id: s.id, frz: false })) });
        await post({ ps: k.pl > 0 ? k.pl : k.ps, on: k.on });
      } else await post({ on: k.on, bri: k.bri, seg: k.seg.concat([0, 1].filter(i => !ids.includes(i)).map(id => ({ id, stop: 0 }))) });
      if (!now) api.send({ v: true });
    },
  };
  D.grab = ms => new Promise(res => {
    const out = [], f = l => out.push({ d: l.d.slice(), t: l.t });
    D.on('live', f);
    setTimeout(() => { subs.live.splice(subs.live.indexOf(f), 1); res(out); }, ms);
  });
  D.safeName = s => String(s).normalize('NFKD').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'img_' + stamp().slice(9);
  // Upload the GIF, check that it arrived intact, write the preset(s), check them, show the result.
  // `into` overwrites an existing preset id with the first preset (used by "Replace picture").
  D.save = async ({ file, gif, presets, playlist, into }) => {
    const had = D.files.find(f => f.name === file);
    if (D.usage().total && D.usage().free - D.blocksOf(gif.length) + (had ? D.blocksOf(had.size) : 0) < RESERVE) throw new Error(t('Not enough storage on the device. Remove unused pictures first.'));
    if (D.trial.on) await D.trial.stop();
    if (had) await release([file]);
    await api.upload(file, new Blob([gif], { type: 'image/gif' }));
    const back = new Uint8Array(await (await api.blob('/' + encodeURIComponent(file))).arrayBuffer());
    if (back.length !== gif.length || back.some((v, i) => v !== gif[i])) throw new Error(t('The picture did not arrive intact. No preset was changed.'));
    const ids = [];
    let pl = null;
    await D.writePresets(p => {
      presets.forEach((x, k) => { const id = k === 0 && into ? into : freeId(p); p[id] = x; ids.push(id); });
      if (playlist && ids.length > 1) { pl = freeId(p); p[pl] = D.playlist(ids, playlist.sec, playlist.name); }
    }, 'save ' + file);
    for (const id of ids.concat(pl || [])) if (!real(D.presets[id])) throw new Error(t('The device did not keep preset {0}', id));
    await D.loadFiles();
    await D.apply(pl || ids[0]);
    return { ids, pl };
  };
  // Is the firmware's limiter holding the picture down?
  D.verify = async () => {
    await sleep(1500);
    const L = (await api.json('/json/info')).leds;
    return { pwr: L.pwr, limit: L.maxpwr, pegged: L.maxpwr > 0 && L.pwr >= L.maxpwr * 0.98 };
  };
  return D;
})();
