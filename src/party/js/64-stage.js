// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// The panel during a party. Two layers cover the matrix: an effect layer below (segment 0) and the
// picture above it (segment 1), which shows wherever it is not exactly black. This is the arrangement
// that Motion calls "behind". The picture is true in the phone: the panel only shows it, nothing is
// read back, and after a lost connection or a change from elsewhere the whole picture is sent again.
const Stage = (() => {
  // S.on: the page has taken the panel. S.lost: somebody else changed it since. S.bri: the brightness
  // the panel has now. S.cap: the brightness a drawing starts with.
  // S.share: other phones draw on the panel too. Then this page writes only what it draws itself and
  // clears nothing of the others, nothing plays behind the pictures, and the brightness is one fixed
  // value that every phone works out alike, so that the phones do not pull it up and down between them.
  // S.zone: [first column, one past the last] that are this phone's, or null for all of them.
  // S.guest: another phone set the panel up for its party, so the panel is not ours to give back.
  const K = [0, 0, 0], HUES = [[255, 96, 0], [0, 60, 255], [255, 40, 120]],
    S = { on: false, lost: false, scale: 1, bri: 0, cap: 0, share: false, zone: null, guest: false };
  // own: our layers are on the panel. sent: what the picture layer holds as far as we know (RGB), or
  // null. want: the picture to show. low: the lowest brightness of this drawing. back: the layer behind
  // the picture, as its segment fields and its LED current at full brightness. till: until then a report
  // of the device may be older than our last set-up. calm: what Motion suggests for a black picture.
  // sock, up: the socket and the uptime of the device as last seen, to notice a new socket and a restart.
  // top: a layer over the picture, like `back`, or null. entering: the taking of the panel, once begun.
  let own = false, sent = null, want = null, low = 255, back = { seg: {}, led: 0 }, till = 0, busy = Promise.resolve(), calm, sock, up = 0, top = null, entering;
  // To the device. Through the socket nothing is awaited. Without one (it is not open yet, or the page
  // came over https) requests go one after the other, and what changes meanwhile goes out with the next.
  const out = async o => { if (!api.fast || api.fast()) api.send(o); else await api.post(o); };
  // What the device does with messages on the socket, measured on WLED 16.0.1 on an ESP32:
  //  - one pixel message is on the LEDs after about 30 ms, with a median of 80 ms from the end of a
  //    stroke on the page; messages 10 ms apart are all applied, a hundred at once are all dropped;
  //  - six connections that each send one message every 30 ms are all served;
  //  - it answers only some messages (none while a report is due), so an answer tells nothing, and a
  //    message it could not read is dropped with no more than an error number.
  //  - of the messages of a fast scribble about one in a thousand never shows on the LEDs, and the
  //    device says nothing of it.
  // So the page paces itself: one round of messages every 30 ms, 10 ms between the messages of a
  // round. And since nothing says whether a message arrived, everything is sent again when the panel
  // has stood still: the layers, the brightness and the whole picture, after 0.4 s, and once more
  // 1.6 s later in case that was lost as well.
  // stale: how often everything is still to be sent again. settle: the timer for that.
  // whole: the next round is such a repeat.
  let stale = 0, settle, whole = false;
  const arm = n => {
    stale = n; clearTimeout(settle);
    if (n > 0) settle = setTimeout(() => run(() => { if (stale && own && !S.lost) { sent = null; whole = true; kick(); } }), n > 1 ? 400 : 1600);
  };
  const sol = () => Dev.fxId('Solid');
  // The effect layer when it shows nothing.
  const plain = () => ({ fx: sol(), col: [K, K, K], pal: 0, bri: 255 });
  const lay = (c, id, o) => ({ id, start: 0, stop: c.W, startY: 0, stopY: c.H, grp: 1, spc: 0, of: 0, on: true, frz: false, bri: 255, bm: 0, sel: false,
    rev: false, mi: false, rY: false, mY: false, tp: false, set: 0, n: '', ...o });
  const over = c => top ? lay(c, 2, { ...plain(), ...top.seg, bm: 16 }) : { id: 2, stop: 0 };
  const layers = c => [lay(c, 0, { ...plain(), ...back.seg, sel: true }), lay(c, 1, { fx: sol(), frz: true, col: [K, K, K], bm: 16 }), over(c),
    ...Dev.state.seg.filter(s => s.id > 2).map(s => ({ id: s.id, stop: 0 }))];
  // Where a drawing starts: the brightness at which eighty LEDs in one pure colour reach the limit.
  // A fuller picture gets less. Choosing it here beats the firmware's limiter, which works frame by
  // frame and makes the picture flicker.
  // On a shared panel: the brightness for half the panel in one pure colour, whatever is drawn.
  const cap = c => S.cap = Math.max(1, Math.round(Power.fit((S.share ? 128 : 80) * c.ledma / 3, c) * S.scale));
  const level = (px, c) => S.share ? cap(c) : Math.max(1, Math.min(cap(c), Power.fit(Power.led(px, c) + back.led + (top ? top.led : 0), c)));

  // The "i" lists that set the pixels idx (ascending) to their colours in px. Three or more equal
  // neighbours are written as start, stop, colour; a pixel that follows the one before needs no index.
  // A list holds 60 colours at most, so that every message fits into one packet of the socket.
  function pack(px, idx) {
    const out = [];
    let cur = [], n = 0, pos = -1;
    for (let k = 0, e; k < idx.length; k = e) {
      const i = idx[k], c = rgbHex(px, i);
      for (e = k + 1; e < idx.length && idx[e] == idx[e - 1] + 1 && rgbHex(px, idx[e]) == c;) e++;
      if (n++ >= 60) { out.push(cur); cur = []; n = 1; pos = -1; }
      if (e - k > 2) cur.push(i, i + e - k, c);
      else { e = k + 1; if (i != pos) cur.push(i); cur.push(c); }
      pos = i + e - k;
    }
    if (cur[0] != null) out.push(cur);
    return out;
  }

  async function setup() {
    const c = Dev.ctx();
    S.bri = S.bri || cap(c);
    await api.post({ on: true, bri: S.bri, transition: 0, seg: layers(c) });
    // the firmware clears a segment on the frame after its geometry or effect changed
    await sleep(80);
    own = true; sent = null; S.lost = false; till = Date.now() + 2500;
  }
  // Brings the panel to the wanted picture: only the pixels that differ are sent, through the socket.
  async function flush() {
    if (!want || !Dev.online) return;
    if (!S.on) await S.enter();
    // The party that this phone joined is over: from here on it is a party of its own.
    if (S.lost && S.guest) { entering = null; S.on = false; await S.enter(); }
    if (!own || S.lost) await setup();
    const c = Dev.ctx(), px = want, idx = [], z = S.zone || [0, c.W];
    // all: the whole picture goes out, not only what changed.
    const all = !sent, again = whole, msgs = [];
    // Where others draw on the whole panel too, "everything" is what is lit here: black would wipe theirs.
    if (all && S.share && !S.zone) sent = new Uint8Array(c.n * 3);
    for (let i = 0; i < c.n; i++) if (i % c.W >= z[0] && i % c.W < z[1] && (!sent || px[i * 4] != sent[i * 3] || px[i * 4 + 1] != sent[i * 3 + 1] || px[i * 4 + 2] != sent[i * 3 + 2])) idx.push(i);
    // Within one drawing the brightness only goes down, so that the picture does not pump. It goes down
    // before more LEDs are lit, and a large step is taken in two.
    // The picture may change while requests are under way: what is sent is what it was at this moment.
    const b = low = Math.min(low, level(px, c)), was = S.bri, lists = pack(px, idx), now = idx.map(i => [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]]);
    S.bri = b;
    sent = sent || new Uint8Array(c.n * 3);
    idx.forEach((i, k) => sent.set(now[k], i * 3));
    if (again && !S.share) msgs.push({ seg: [{ id: 0, ...plain(), ...back.seg }, over(c)] });
    if (b < was && was - b > was / 5) msgs.push({ bri: was + b >> 1 });
    if (b < was || again && b == was) msgs.push({ bri: b });
    for (const i of lists) msgs.push({ seg: { id: 1, i } });
    if (b > was) msgs.push({ bri: b });
    whole = false;
    for (const [k, m] of msgs.entries()) { if (k) await sleep(10); await out(m); }
    if (again) arm(stale - 1);
    else if (msgs[0]) arm(2);
  }
  // Changes come in bursts while a finger moves: at most one message every 30 ms goes out.
  // A request that failed: nothing is known about the panel any more, so everything is sent again soon.
  const run = f => busy = busy.then(f).catch(e => { own = false; S.err = e; if (S.on) setTimeout(kick, 1500); });
  const kick = throttle(() => run(flush), 30);

  // Shows a picture (Px). The array may go on changing; call again after each change.
  S.paint = px => { want = px; kick(); };
  // A new drawing begins: the brightness may go up again, and nothing plays behind or over it.
  S.fresh = () => { low = 255; S.over(); S.back(); };
  // Sets the layer behind the picture: fields of a segment, and its LED current at full brightness.
  // Not on a shared panel.
  S.back = (seg, led = 0) => {
    if (!S.share) {
      back = { seg: seg || {}, led };
      if (S.on && own && !S.lost && Dev.online) run(() => { arm(2); return out({ seg: [{ id: 0, ...plain(), ...back.seg }] }); });
    }
    kick();
  };
  // Sets or removes (no argument) a layer over the picture. It shows wherever it is not black.
  S.over = (seg, led = 0) => {
    if (S.share || !seg && !top) return;
    top = seg ? { seg, led } : null;
    if (S.on && own && !S.lost && Dev.online) run(() => { arm(2); return out({ seg: [over(Dev.ctx())] }); });
    kick();
  };
  // Clears the whole picture layer, also what other phones drew. Said twice, in case the first is lost.
  S.wipe = () => run(async () => {
    const m = { seg: { id: 1, i: [0, Dev.ctx().n, '000000'] } };
    if (sent) sent.fill(0);
    if (S.on && own && !S.lost && Dev.online) { await out(m); await sleep(120); await out(m); }
  });
  // Another phone has cleared the panel: what this one sent is no longer there.
  S.forget = () => run(() => { if (sent) sent.fill(0); });
  // Several phones on one panel. mode: '' this phone alone, 'all' the whole panel together with others,
  // 'left' or 'right' one half of it.
  S.together = mode => {
    const W = Dev.ctx().W;
    if (mode && !S.share) { S.over(); S.back(); }
    if (!mode != !S.share) low = 255;
    S.share = !!mode;
    S.zone = mode == 'left' ? [0, W >> 1] : mode == 'right' ? [W >> 1, W] : null;
  };
  // One colour behind the picture that takes about `share` of what the LEDs may draw.
  S.glow = (col, share) => {
    const c = Dev.ctx(), G = Power.lut(c.gamma), one = (G[col[0]] + G[col[1]] + G[col[2]]) * c.ledma / 765 * c.n;
    const room = c.limit ? (c.limit * 0.92 - c.base) * 255 / (S.bri || cap(c)) : one / 4, v = clamp(Math.round(255 * share * room / one), 1, 255);
    S.back({ col: [col, K, K], bri: v }, one * v / 255);
  };
  // The whole panel lights up once behind the picture, white, for a moment; after it the picture stands
  // on black again. Too short to be worth a lower brightness: the current is not counted.
  S.flash = async () => {
    S.glow([255, 255, 255], 0.3);
    back.led = 0;
    await sleep(350);
    S.back();
  };
  // Nobody draws: the picture layer is empty and a calm effect plays, the one that Motion would put
  // behind a black picture in the colours of the two teams.
  const quiet = () => {
    const c = Dev.ctx(), f = Motion.features([Board.blank(c.n)], c);
    f.colors = [HUES[1], HUES[2], HUES[0]];
    return calm = calm || Motion.rank(f, c, Dev.effects, Dev.fxdata, Dev.palettes);
  };
  S.idle = () => {
    const amb = quiet().relevant.find(r => r.lay == 'b');
    low = 255; want = Board.blank(Dev.ctx().n); S.over();
    S.back(amb && amb.seg, amb ? amb.led : 0);
  };
  // What an effect draws on the whole panel at full brightness (mA), from its fingerprint, for colours
  // somewhat brighter than the ones it was measured with. On the device this came out about twice what
  // the firmware reckons, which is the safe side.
  const amps = (e, c) => { const C = (FP[e.name] ? FP[e.name][5] : 150) / 255; return 1.7 * c.ledma * c.n * C * C; };
  // Effects for heavy interference, best first. Measured on a 16×16 panel with WLED 16.0.1, each laid
  // over a drawing of 32 LEDs: with these every dot of the drawing shows between one and nine tenths of
  // the time (Lissajous: every dot half to three quarters), and changes several times a second. Most
  // other effects hide a drawing for good or hardly touch it.
  const OVER = ['Lissajous', 'PS Attractor', 'DNA Spiral', 'PS Impact', 'Drift Rose', 'Game Of Life'];
  // Interference, for the rule cards. Light: an effect behind the drawing that is a little too lively
  // to be ignored: the first that Motion calls "close" for a black picture and that does not listen to
  // sound. Heavy: one of the first four of OVER, over the drawing, where it covers whatever it lights;
  // it gets the current of 24 LEDs in one colour. [untested by eye: whether a drawing can still be
  // guessed through either]
  S.noise = heavy => {
    const c = Dev.ctx(), q = quiet(), all = Motion.pool(Dev.effects, Dev.fxdata), deaf = id => all.some(e => e.id == id && !/[vf]/.test(e.m[3] || '')),
      r = q.close.concat(q.relevant).find(r => r.lay == 'b' && deaf(r.fx)), list = OVER.map(n => all.find(e => e.name == n)).filter(Boolean),
      e = list[Math.random() * Math.min(4, list.length) | 0];
    if (!heavy) return r && S.back(r.seg, r.led);
    if (!e) return;
    const full = amps(e, c), bri = clamp(Math.round(255 * 24 * c.ledma / 3 / full), 40, 255);
    S.over({ fx: e.id, ...Motion.par(e.m, 0, e.bars), ...Motion.tint(e.m, HUES, Dev.palettes), bri }, full * bri / 255);
  };
  // Light charades: one effect on the whole panel and no picture. e: an entry of Motion.pool; o: fields
  // that replace the effect's own (palette, speed, intensity).
  S.light = (e, o) => {
    const c = Dev.ctx();
    low = 255; want = Board.blank(c.n);
    S.back({ fx: e.id, ...Motion.par(e.m, 0, e.bars), ...Motion.tint(e.m, HUES, Dev.palettes), ...o }, amps(e, c));
  };
  // The effect that suits a picture best, as Motion ranks it; null when it suggests none.
  S.recipe = px => {
    const c = Dev.ctx(), f = Motion.features([px], c);
    return Motion.rank(f, c, Dev.effects, Dev.fxdata, Dev.palettes).relevant.find(r => r.fx >= 0) || null;
  };
  // A finished picture comes alive: it is shown with that effect. Resolves once it is on the panel.
  S.alive = px => run(async () => {
    const c = Dev.ctx(), r = S.recipe(px), f = Motion.features([px], c);
    if (!r || !Dev.online) return;
    if (r.lay == 'b' && S.on && own && !S.lost) {
      // our own arrangement: only the layer behind the picture changes
      want = px; back = { seg: r.seg, led: r.led };
      await out({ seg: [{ id: 0, ...plain(), ...r.seg }] });
      return flush();
    }
    // the effect lies over the picture: other layers, which the next drawing replaces again
    const g = Motion.segs(r, null, c);
    if (!S.on) await enter();
    S.bri = Math.min(S.bri || cap(c), Motion.bri(r, f.led, level(px, c), c));
    want = null; own = false;
    await Dev.trial.show(px, g.seg.concat(Dev.state.seg.filter(s => s.id > 1).map(s => ({ id: s.id, stop: 0 }))), g.img, S.bri);
  });
  S.dim = k => { S.scale = k; low = 255; kick(); };

  // Takes the panel: remembers what it shows, so that leave() can put it back. The memory is also kept
  // in the browser, because a phone may load the page again in the middle of a party.
  // It happens by itself with the first picture that is shown. What the panel shows is asked from the
  // device, because its last report can be older than what happened a moment ago. Resolves to S.guest.
  const isBack = (k, s) => k.pl > 0 ? s.pl == k.pl : k.ps > 0 ? s.ps == k.ps : !s.seg.some(x => x.frz);
  const enter = async () => {
    const T = Dev.trial, k = store.get('party.keep'), fresh = k && Date.now() - k.t < 432e5, left = fresh && Date.now() - (k.left || 0) < 8000;
    let s = await api.json('/json/state');
    // This page was closed a moment ago and gave the panel back, and now it is loaded again. Giving back
    // may still be under way: wait for it, so that it does not land on top of what is set up next.
    for (let i = 0; left && i < 8 && !isBack(k.k, s); i++) { await sleep(200); s = await api.json('/json/state'); }
    // ours: the panel is set up for a party. With the memory of this browser it is our own party, which
    // goes on; without, it is the party of another phone, and the panel is not ours to give back.
    const ours = !(s.ps > 0 || s.pl > 0) && s.seg[1] && s.seg[1].frz && s.seg[1].bm == 16, mine = fresh && (ours || left);
    T.keep = mine ? k.k : Date.now() < T.till && T.was ? T.was : ours ? null : { ps: s.ps, pl: s.pl, bri: s.bri, on: s.on, seg: JSON.parse(JSON.stringify(s.seg)) };
    S.guest = !T.keep; T.on = !S.guest;
    if (!S.guest) store.set('party.keep', { t: mine ? k.t : Date.now(), k: T.keep });
    // A guest finds the layers in place and leaves them as they are.
    S.on = true; own = S.guest; sent = null; S.lost = false; S.bri = S.guest ? s.bri : 0; till = Date.now() + 2500;
    return S.guest;
  };
  S.enter = () => entering = entering || enter().catch(e => { entering = null; throw e; });
  // Gives the panel back: it shows again what it showed before. `now`: the page is closing, nothing
  // can be awaited; the memory is kept for a moment, in case the page is only being loaded again.
  // A phone that joined the party of another phone leaves the panel as it is.
  S.leave = now => {
    const f = async () => {
      const k = store.get('party.keep');
      entering = null;
      if (!S.on) return;
      want = null; own = false; S.on = false;
      store.set('party.keep', now && k ? { ...k, left: Date.now() } : null);
      if (!S.guest) await Dev.trial.stop(now);
    };
    return now ? f() : run(f);
  };
  // Resolves when everything asked for so far has been sent.
  S.sync = async () => { await sleep(40); await busy; };

  // Somebody else changed the panel: a preset, another effect, off and on again. The page does not
  // fight for it; the next stroke takes it back.
  Dev.on('si', () => {
    const s = Dev.state, u = Dev.info.uptime, again = u < up || sock && api.up != sock;
    up = u; sock = api.up;
    if (!S.on) return;
    // The device started again, or the socket is a new one: what was sent last may be lost, and nobody
    // chose this. The picture goes up again by itself.
    if (again) { own = false; kick(); }
    else if (own && Date.now() > till && (s.ps > 0 || s.pl > 0 || !s.on || !(s.seg[1] && s.seg[1].frz))) S.lost = true;
  });
  // After an outage nothing is known about the panel.
  Dev.on('conn', on => { if (on && S.on) { own = false; kick(); } });
  S.pack = pack;
  return S;
})();
