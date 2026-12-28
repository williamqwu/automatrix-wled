// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// The Party page. Opening it gives a drawing board: one person draws on the phone, the picture appears
// on the panel stroke by stroke, and the others call out what it is. Who draws, what, for how long and
// who was right is settled by talking; the page only looks after the picture. Everything beyond that is
// a switch in Options that is off until somebody turns it on, and a drawing takes one tap from start to
// handing the phone on. Nothing is written to the device while people play.
const Party = (() => {
  const P = {}, TEAM = [[0, 60, 255], [255, 96, 0]], DOT = '#2a2d33', NIGHT = '#0b0c0e';
  // The switches. They are kept in the browser, like everything else here.
  // rule: a rule card, 'off', 'any' or one of Rules.CARDS. flip: flipbook. light: light charades.
  // share: '' or how this phone shares the panel with others ('all', 'left', 'right'). code: the passcode
  // that gives several phones the same words, 0 for none.
  const O = P.opt = { words: 'off', mine: '', timer: 0, score: false, reveal: false, replay: false, alive: false, big: null, rule: 'off', flip: false, light: false,
    share: '', code: 0, ...store.get('party.opt', {}) };
  // The evening so far, so that loading the page again loses nothing. step: how far a veiled picture
  // has been revealed (0 not at all, 1 in 4×4 blocks, 2 in 8×8, 3 as it is). t0: when the clock started.
  // rule: the rule card of this drawing. frames, fi: the pictures of a flipbook as { s: strokes, b: base },
  // and which of them is on the board; empty while there is only one. n: how many words of the passcode's
  // series were given. lvl: the list the word came from. fx: the cards of light charades.
  const G = P.game = { score: [0, 0], used: [], word: '', strokes: [], base: '', t0: 0, step: 0, at: 0, rule: '', frames: [], fi: 0, n: 0, lvl: '', fx: null,
    ...store.get('party.game', {}) };
  // The rule cards: name and what it does.
  const CARD = P.CARD = {
    torch: ['Flashlight', 'The panel shows only a small window around your finger. Lift the finger and the window wanders.'],
    flash: ['Flash', 'The panel stays dark. Flash shows the drawing for a moment, each time a little longer.'],
    fade: ['Vanishing ink', 'Every dot goes out after five seconds. Keep redrawing.'],
    ink: ['Ink', 'The ink runs out. White costs three times as much as red; erasing gives ink back.'],
    noise: ['Interference', 'An effect plays behind the drawing.'],
    storm: ['Heavy interference', 'An effect plays over the drawing and covers parts of it.'],
    sand: ['Quicksand', 'After four seconds the dots fall and pile up. Undo stands the drawing up again, without its last stroke.'],
  };
  // Finished drawings, the newest first: { t: time, w: word, h: picture as text, s: strokes, c: cell size }.
  P.pics = store.get('party.pics', []);
  // A list of ready-made pictures to guess, and where in it we are: { list: [{ px, label }], i }.
  P.quiz = null;
  // B the board. state: 'draw' from the first stroke to Next, else 'idle'. tok: counts what the panel was
  // asked to show after a drawing; a show that finds another number has been overtaken and stops.
  // R: what a rule card keeps for one drawing. born: for each LED, when it was last drawn. sand: the
  // picture as the sand lies. win: top left LED of the flashlight's window, goal: where it wanders to,
  // hold: when the finger last led it. lit: until when a flash shows, k: flashes so far. f: the picture
  // of the flipbook that the panel shows, t: steps counted. dry: the last stroke ran out of ink.
  // was: the way of playing when it was last looked at. hid: the word is covered, because the phone may
  // have changed hands or is being shown around. last: the round that Next ended, until the next stroke:
  // [the game as it was, whether its drawing went to the drawings of tonight].
  let B, R, pad, lens, ink = 0, tok = 0, pid = null, state = 'idle', over = false, glow = -1, rev = 0, was, hid = 1, last;

  const big = P.big = () => O.big == null ? Prefs.get('panel') == 'soft' : O.big;
  // What the page is busy with: 'q' ready-made pictures to guess, 'l' light charades, 'f' a flipbook,
  // 'd' a drawing. Light charades need the panel for themselves.
  const mode = P.mode = () => P.quiz ? 'q' : O.light && !O.share ? 'l' : O.flip ? 'f' : 'd';
  const rule = () => mode() == 'd' ? G.rule : '';
  // Draw first, show later: until Reveal is tapped the panel does not show the picture.
  const veiled = () => (mode() == 'q' || mode() == 'd' && O.reveal && !G.rule) && !G.step;
  const cur = () => ({ s: B.strokes, b: B.base ? Board.hex(B.base) : '' });
  const save = P.save = () => {
    G.strokes = B.strokes; G.base = cur().b; G.at = Date.now();
    if (G.frames[1]) G.frames[G.fi] = cur();
    store.set('party.opt', O); store.set('party.game', G);
  };
  // A board, and the state of the rule cards for a drawing on it. again: the drawing was there before.
  const reset = again => {
    const n = B.W * B.H;
    R = { born: new Float64Array(n), sand: Board.blank(n), win: [B.W - 6 >> 1, B.H - 6 >> 1], goal: null, hold: 0, lit: 0, k: 0, f: 0, t: 0 };
    if (again) { R.sand.set(B.px); R.born.fill(Date.now()); }
  };
  const board = () => {
    B = Board.make(Dev.ctx().W, Dev.ctx().H, big() ? 2 : 1);
    B.hook = (k, c) => { for (const i of B.leds(k)) { R.born[i] = Date.now(); R.sand.set(Board.INK[c], i * 4); } };
    reset();
  };
  // A picture as dots, the way the panel shows it. W: LEDs per row. on, when given: what of it the panel
  // shows now; the rest is drawn faint.
  const render = P.render = (cv, px, W, on) => {
    const g = cv.getContext('2d'), k = cv.width / W;
    g.fillStyle = NIGHT; g.fillRect(0, 0, cv.width, cv.height);
    for (let i = 0; i < px.length / 4; i++) {
      const lit = px[i * 4] | px[i * 4 + 1] | px[i * 4 + 2];
      g.globalAlpha = lit && on && !(on[i * 4] | on[i * 4 + 1] | on[i * 4 + 2]) ? .3 : 1;
      g.fillStyle = lit ? `rgb(${px[i * 4]},${px[i * 4 + 1]},${px[i * 4 + 2]})` : DOT;
      g.beginPath(); g.arc((i % W + .5) * k, ((i / W | 0) + .5) * k, k * (lit ? .44 : .18), 0, 7); g.fill();
    }
    g.globalAlpha = 1;
  };
  // The pictures of the flipbook. The one on the board is taken from the board.
  const memo = new WeakMap();
  const pic = f => {
    if (!memo.has(f)) { const b = Board.make(B.W, B.H, B.cell); b.load(f.s, f.b ? Board.unhex(f.b) : null); memo.set(f, b.px); }
    return memo.get(f);
  };
  const frames = () => G.frames[1] ? G.frames.map((f, i) => i == G.fi ? B.px : pic(f)) : [B.px];
  // What the panel shows of the board now.
  const view = () => {
    const r = rule(), g = Dev.ctx().gamma, fr = frames();
    return r == 'torch' ? Rules.lamp(B.px, B.W, R.win[0], R.win[1], 6) : r == 'fade' ? Rules.recent(B.px, R.born, Date.now() - 5000) : r == 'sand' ? R.sand
      : r == 'flash' ? Date.now() < R.lit ? B.px : Board.blank(B.W * B.H) : mode() == 'f' ? fr[R.f % fr.length]
        : G.step == 1 ? Board.blocks(B.px, B.W, B.H, 4, g) : G.step == 2 ? Board.blocks(B.px, B.W, B.H, 8, g) : B.px;
  };
  // Ink: a drawing may take as much current as eighty LEDs in one pure colour. The share that is left.
  const tank = () => 1 - Power.led(B.px, Dev.ctx()) / (80 * Dev.ctx().ledma / 3);
  // The board on the phone. Under a rule card it shows faintly what the panel does not show; with
  // quicksand it shows the sand. On a shared panel the half of the others is greyed.
  const draw = v => {
    const r = rule(), z = Stage.zone, g = pad.getContext('2d'), k = pad.width / B.W;
    render(pad, r == 'sand' ? R.sand : B.px, B.W, r == 'torch' || r == 'fade' ? v || view() : null);
    if (z) { g.fillStyle = 'rgba(128,128,128,.35)'; g.fillRect(z[0] ? 0 : z[1] * k, 0, (B.W - z[1] + z[0]) * k, pad.height); }
    if (r == 'ink') $('#tank').firstChild.style.width = clamp(tank(), 0, 1) * 100 + '%';
  };
  const show = v => { if (state == 'draw' && !veiled()) Stage.paint(v || view()); };
  const changed = () => { const v = view(); draw(v); show(v); };

  // The panel is made ready for a drawing: nothing behind it, unless a rule card puts interference there.
  const arm = () => { Stage.fresh(); if (rule() == 'noise' || rule() == 'storm') Stage.noise(rule() == 'storm'); };

  // ---- drawing ----
  // The first stroke of a drawing: the clock starts, and what the panel was showing ends.
  function begin() {
    if (state == 'draw') return;
    state = 'draw'; G.step = 0; over = false; glow = -1; last = 0;
    G.t0 = O.timer ? Date.now() : 0;
    reset();
    if (!veiled()) { tok++; arm(); }
    ui();
  }
  P.begin = begin;
  // The cell under a finger. On a shared panel a finger in the half of the others is pulled into ours.
  const at = e => {
    const r = pad.getBoundingClientRect(), z = Stage.zone || [0, B.W];
    return [clamp(Math.floor((e.clientX - r.left) / r.width * B.cw), z[0] / B.cell, z[1] / B.cell - 1), Math.floor((e.clientY - r.top) / r.height * B.ch)];
  };
  // Something was drawn. With the ink card, what the ink does not pay for is taken back; with the
  // flashlight, the window follows the finger.
  function drawn(e) {
    const [x, y] = at(e);
    R.dry = false;
    if (rule() == 'ink' && ink != 9) while (tank() < 0 && B.cut()) R.dry = true;
    if (rule() == 'torch') { R.win = [clamp(x * B.cell - 2, 0, B.W - 6), clamp(y * B.cell - 2, 0, B.H - 6)]; R.hold = Date.now(); R.goal = null; }
    changed(); loupe(e);
  }
  // A finger hides the cell it is on. A small enlarged view of the spot appears above the finger.
  function loupe(e) {
    if (e.pointerType == 'mouse') return;
    const [x, y] = at(e), n = 5, k = lens.width / n, g = lens.getContext('2d'), r = pad.getBoundingClientRect(), s = lens.offsetWidth || 92;
    g.fillStyle = NIGHT; g.fillRect(0, 0, lens.width, lens.height);
    for (let v = 0; v < n; v++) for (let u = 0; u < n; u++) {
      const cx = x + u - 2, cy = y + v - 2, i = (cy * B.cell * B.W + cx * B.cell) * 4, d = B.px;
      if (cx < 0 || cy < 0 || cx >= B.cw || cy >= B.ch) continue;
      g.fillStyle = d[i] | d[i + 1] | d[i + 2] ? `rgb(${d[i]},${d[i + 1]},${d[i + 2]})` : DOT;
      g.beginPath(); g.arc((u + .5) * k, (v + .5) * k, k * .42, 0, 7); g.fill();
    }
    g.strokeStyle = '#fff'; g.lineWidth = 3; g.strokeRect(2 * k + 1.5, 2 * k + 1.5, k - 3, k - 3);
    lens.hidden = false;
    lens.style.left = clamp(e.clientX - r.left - s / 2, 0, r.width - s) + 'px';
    lens.style.top = Math.max(4 - r.top, e.clientY - r.top - s - 40) + 'px';
  }
  function down(e) {
    if (pid != null || e.button > 0) return;
    e.preventDefault();
    pid = e.pointerId;
    try { pad.setPointerCapture(pid); } catch (x) { /* a pointer that is already gone */ }
    begin(); B.begin(ink, ...at(e)); drawn(e);
  }
  function move(e) {
    if (e.pointerId !== pid) return;
    // the positions between two reports, where the browser has them
    const L = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const x of L[0] ? L : [e]) B.to(...at(x));
    drawn(e);
  }
  function up(e) {
    if (e.pointerId !== pid) return;
    pid = null; B.end(); lens.hidden = true; save();
  }
  // Takes Next back: the drawing is on the board and on the panel again, with its word, and the point
  // it gave is gone. For a tap on the wrong button.
  function back() {
    const [g, kept] = last;
    last = 0; tok++;
    Object.assign(G, JSON.parse(g));
    if (kept) { P.pics.shift(); store.set('party.pics', P.pics); state = 'draw'; }
    B.load(G.strokes, G.base ? Board.unhex(G.base) : null);
    reset(true);
    if (kept && !veiled()) arm(); else Stage.idle();
    changed(); ui(); save();
  }
  // Undo takes back a stroke; between two drawings it takes back Next.
  const undo = () => { if (state == 'idle' && last) return back(); B.undo(); if (rule() == 'sand') reset(true); changed(); save(); };

  // ---- rule cards, flipbook ----
  // The rule card of the next drawing. other: not the one of this drawing. The two that need a layer of
  // their own are left out on a shared panel.
  function deal(other) {
    const list = Rules.CARDS.filter(r => r != (other && G.rule) && !(O.share && (r == 'noise' || r == 'storm')));
    G.rule = O.rule == 'any' ? list[Math.random() * list.length | 0] : O.rule == 'off' ? '' : O.rule;
  }
  function flash() {
    if (state != 'draw') return;
    R.lit = Date.now() + 500 * Math.pow(1.5, R.k++);
    changed();
  }
  // What changes the panel by itself, eight times a second: sand falls, ink vanishes, a flash ends, the
  // flashlight wanders from one lit place to another, the flipbook turns its pages.
  function pulse() {
    const r = rule(), now = Date.now();
    let ch = r == 'fade';
    if (state != 'draw') return;
    R.t++;
    if (r == 'flash' && R.lit && now >= R.lit) { R.lit = 0; ch = true; }
    if (r == 'sand') ch = Rules.fall(R.sand, R.born, B.W, B.H, now - 4000) > 0;
    if (r == 'torch' && pid == null && now - R.hold > 1000 && R.t % 2 == 0) {
      const lit = [], w = R.win;
      for (let i = 0; i < B.W * B.H; i++) if (B.px[i * 4] | B.px[i * 4 + 1] | B.px[i * 4 + 2]) lit.push(i);
      if (!R.goal || w[0] == R.goal[0] && w[1] == R.goal[1]) {
        const i = lit[0] == null ? 0 : lit[Math.random() * lit.length | 0];
        R.goal = [clamp(i % B.W - 2, 0, B.W - 6), clamp((i / B.W | 0) - 2, 0, B.H - 6)];
      }
      R.win = [w[0] + Math.sign(R.goal[0] - w[0]), w[1] + Math.sign(R.goal[1] - w[1])];
      ch = true;
    }
    if (mode() == 'f' && G.frames[1] && R.t % 3 == 0) { R.f++; ch = true; }
    if (ch) changed();
  }
  // Flipbook: puts picture i on the board.
  function turn(i) {
    const f = G.frames[G.fi = i];
    B.load(f.s, f.b ? Board.unhex(f.b) : null);
    changed(); ui(); save();
  }
  // A further picture. It starts as a copy of the one before, to be changed where something moves.
  function page() {
    begin();
    G.frames[G.fi] = cur();
    G.frames.push({ s: [], b: Board.hex(B.frame()) });
    turn(G.frames.length - 1);
  }

  // ---- the three switches ----
  // The list that words come from: light charades and the flipbook have their own.
  const lvl = () => O.words == 'off' || O.words == 'mine' ? O.words : mode() == 'l' ? 'light' : mode() == 'f' ? 'move' : O.words;
  function word() {
    const l = G.lvl = lvl(), mine = Words.lines(O.mine), s = O.code && Words.series(l, mine, O.code);
    G.word = l == 'off' ? '' : s ? s[G.n++ % s.length] : Words.pick(l, mine, G.used);
    if (G.word && !s) G.used = G.used.concat(G.word).slice(-400);
  }
  // The score as a picture: a bar for each team, up to 14 LEDs high on a 16×16 panel, on a base line
  // that is always lit. Past 14 points the bars are scaled.
  function bars() {
    const c = Dev.ctx(), px = Board.blank(c.n), w = c.W * 5 >> 4 || 1, top = c.H - 2, most = Math.max(top, ...G.score);
    TEAM.forEach((col, k) => {
      const h = Math.round(G.score[k] * top / most), x0 = k ? c.W - 2 - w : 2;
      for (let y = 0; y <= h; y++) for (let x = x0; x < x0 + w; x++) px.set(col, ((c.H - 1 - y) * c.W + x) * 4);
    });
    return px;
  }
  P.bars = bars;
  // The clock only reminds: in the last ten seconds the unlit part of the panel slowly turns red, at
  // the end the whole panel flashes once. The board is never locked.
  function tick() {
    const T = $('#time'), rem = G.t0 ? Math.max(0, O.timer - (Date.now() - G.t0) / 1000) : O.timer, s = Math.ceil(rem), dark = veiled() || mode() == 'l';
    $('#dev').className = Dev.online ? '' : 'off';
    $('#note').textContent = !Dev.online ? t('No connection to the panel. The drawing is kept and sent again when it is back.')
      : state == 'draw' && rule() == 'ink' && R.dry ? t('The ink is used up. Erase something, or go on in a cheaper colour.')
        : state == 'draw' && !dark && Stage.bri && Stage.bri < Stage.cap * .35 ? t('The panel dims as the picture fills up. White costs three times as much as red.')
          : state == 'draw' || mode() != 'd' ? '' : last ? t('Undo brings the last drawing back.') : P.pics[0] ? '' : t('Draw here. The others guess what appears on the panel.');
    if (state == 'draw' && G.step > 0 && G.step < 3 && Date.now() - rev > 5000) step();
    if (!O.timer) return;
    T.textContent = (s / 60 | 0) + ':' + String(s % 60).padStart(2, '0');
    T.className = G.t0 && rem <= 10 ? 'bad' : '';
    if (!G.t0 || over || state != 'draw') return;
    // not while the panel does not show the drawing, and not over an effect that is the answer
    if (rem <= 0) { over = true; if (!dark) Stage.flash(); }
    else if (rem <= 10 && glow != s && !dark) { glow = s; Stage.glow([255, 0, 0], (11 - s) * .03); }
  }
  // Reveal: 4×4 blocks first, then 8×8, then the picture itself. A step every five seconds, or at once
  // on a tap. With large cells the 8×8 step is the picture already.
  function step() {
    if (state != 'draw' || G.step > 2) return;
    if (!G.step) { tok++; Stage.fresh(); }
    G.step += G.step == 1 && B.cell > 1 ? 2 : 1;
    rev = Date.now(); show(); ui(); save();
  }
  // A ready-made picture on the board. It is drawn over like any other.
  function stamp(q) {
    B.load([], q.px);
    state = 'draw'; G.step = 0; G.word = q.label; G.frames = []; G.fi = 0; over = false; glow = -1; G.t0 = O.timer ? Date.now() : 0;
  }
  P.play = list => { P.quiz = { list, i: 0 }; was = 'q'; last = 0; tok++; Stage.idle(); stamp(list[0]); draw(); ui(); save(); };

  // ---- from one drawing to the next ----
  // pics: the picture, or the pictures of a flipbook.
  function remember(pics) {
    P.pics.unshift({ t: Date.now(), w: G.word, h: Board.hex(pics[0]), s: pics[1] ? [] : B.strokes, c: B.cell, ...pics[1] && { f: pics.map(Board.hex) } });
    P.pics.length = Math.min(P.pics.length, 48);
    while (!store.set('party.pics', P.pics) && P.pics.pop());
  }
  // Waits unless the panel is asked for something else meanwhile; resolves false when it was.
  const pause = async (ms, my) => { for (const e = Date.now() + ms; Date.now() < e && my == tok;) await sleep(Math.min(40, e - Date.now())); return my == tok; };
  // The one button of a drawing. The phone is free at once for the next person. The panel may first show
  // the strokes again, let the picture move, or show the score; a new stroke ends all of that.
  // On a shared panel there is none of that. A half is cleared by the phone that draws on it. The whole
  // panel is cleared by the phone that began the party; the others only forget what they sent.
  async function next(team) {
    const my = ++tok, m = mode(), pics = frames().map(p => p.slice()), px = pics[0], had = state == 'draw' && m != 'l' && pics.some(p => Board.lit(p) > 0), seen = had && !veiled(),
      solo = !O.share, fr = had && O.replay && solo && m != 'f' ? Board.replay(B, 40) : [], q = P.quiz;
    save();
    last = !q && m != 'l' && (had || team != null) && [JSON.stringify(G), had];
    hid = 1;
    if (had && !q) remember(pics);
    if (team != null) G.score[team]++;
    B.clear(); G.frames = []; G.fi = 0; G.fx = null; G.step = G.t0 = 0; state = 'idle';
    if (q && ++q.i < q.list.length) stamp(q.list[q.i]);
    else { P.quiz = null; word(); deal(true); }
    was = mode();
    draw(); ui(); tick(); save();
    if (!solo) {
      if (!Stage.zone) Stage.guest ? Stage.forget() : Stage.wipe();
      return Stage.idle();
    }
    if (fr[1]) {
      if (!seen) Stage.fresh();
      for (const f of fr) { Stage.paint(f); if (!await pause(2400 / fr.length, my)) return; }
      if (!await pause(700, my)) return;
    }
    if (had && O.alive && m != 'f') {
      await Stage.alive(px);
      if (!await pause(5000, my)) return;
    }
    if (team != null) {
      Stage.fresh(); Stage.paint(bars());
      if (!await pause(3500, my)) return;
    }
    if (my == tok) Stage.idle();
  }
  // Another card, while cards are dealt at random.
  function redeal() {
    if (O.rule != 'any') return;
    deal(true); reset(true);
    if (state == 'draw' && !veiled()) arm();
    changed(); ui(); save();
  }
  // Gives the panel back. The board stays; the next stroke takes the panel again.
  P.stop = () => { tok++; return Stage.leave(); };
  // The end of the evening is when its drawings are looked at, and kept by who wants them.
  P.end = async () => {
    await P.stop();
    toast(t('The panel shows again what it showed before the party.'), 'ok');
    if (P.pics[0]) P.gallery();
  };

  // ---- the page ----
  const btn = P.btn = (s, f, c, o) => el('button', { class: 'btn ' + (c || ''), type: 'button', onclick: f, ...o }, s);
  // The score stands in the header, apart from the buttons that change it.
  const hue = k => 'background:rgb(' + TEAM[k] + ');color:' + (k ? '#000' : '#fff');
  const tally = () => { $('#score').replaceChildren(...O.score ? [0, 1].map(k => el('b', { style: hue(k), title: t(k ? 'Orange' : 'Blue') }, G.score[k])) : []); };
  // A team's button: a tap gives a point and is "Next" at the same time, a long press takes a point back.
  function team(k) {
    let tm, long = 0;
    return btn(t(k ? 'Orange +1' : 'Blue +1'), () => long ? long = 0 : next(k), 'team', { id: 'team' + k, style: hue(k),
      onpointerdown: () => { long = 0; tm = setTimeout(() => { long = 1; G.score[k] = Math.max(0, G.score[k] - 1); tally(); save(); }, 600); },
      onpointerup: () => clearTimeout(tm), onpointerleave: () => clearTimeout(tm) });
  }
  function ui() {
    const w = $('#word'), q = P.quiz, m = mode(), r = rule(), on = state == 'draw', rv = (m == 'q' || m == 'd' && O.reveal && !r) && on && G.step < 3, n = G.frames.length || 1;
    w.hidden = !G.word;
    // The word is for one pair of eyes: it stays covered until the person who draws taps it.
    w.replaceChildren(el('b', {}, q ? G.word : hid ? t('Tap to see your word') : t(m == 'l' ? 'Show: {0}' : 'Draw: {0}', t(G.word))),
      q || hid ? '' : el('small', {}, O.code ? t('Word {0}. Tap for the next', G.n) : t('Tap to change')));
    tally();
    $('#card').hidden = !r;
    if (r) $('#card').replaceChildren(el('b', {}, t('Rule: {0}', t(CARD[r][0]))), el('small', {}, t(CARD[r][1])));
    $('#time').hidden = !O.timer;
    $('#sq').hidden = $('#ink').hidden = m == 'l';
    $('#cards').hidden = m != 'l';
    if (m == 'l') P.cards($('#cards'));
    $('#tank').hidden = r != 'ink';
    $('#film').hidden = m != 'f';
    $('#film').replaceChildren(...[...Array(n)].map((_, i) => btn(i + 1, () => { if (i != G.fi) { G.frames[G.fi] = cur(); turn(i); } }, i == G.fi ? 'on' : '', { 'aria-pressed': '' + (i == G.fi) })),
      ...n < 4 ? [btn(t('Add a picture'), page, '', { id: 'page' })] : []);
    $('#acts').className = O.score ? 'sc' : '';
    $('#acts').replaceChildren(...[m != 'l' && btn(t('Undo'), undo, '', { id: 'undo' }), rv && btn(G.step ? t('Sharper') : t('Reveal'), step, '', { id: 'reveal' }),
      r == 'flash' && on && btn(t('Flash'), flash, '', { id: 'reveal' })].filter(Boolean),
      ...O.score ? [team(0), btn(t('No point'), () => next(), '', { id: 'next' }), team(1)] : [btn(t('Next'), () => next(), 'pri', { id: 'next' })]);
  }
  P.ui = ui;
  // A switch was changed.
  P.apply = () => {
    last = 0;
    Stage.together(O.share);
    if ((B.cell > 1) != big()) { board(); state = 'idle'; G.step = G.t0 = 0; G.frames = []; G.fi = 0; P.quiz = null; tok++; Stage.idle(); }
    // Another way of playing: the further pictures of a flipbook go, and light charades do not mix
    // with a drawing.
    if (mode() != was) {
      if (mode() == 'l' || was == 'l') { B.clear(); G.fx = null; G.step = G.t0 = 0; state = 'idle'; tok++; Stage.idle(); }
      G.frames = []; G.fi = 0; was = mode();
    }
    if (!P.quiz && ((O.words == 'off') == !!G.word || lvl() != G.lvl)) word();
    if (O.rule == 'any' ? !G.rule : G.rule != (O.rule == 'off' ? '' : O.rule)) {
      deal();
      // a drawing that is under way goes on under the new rule
      if (state == 'draw' && mode() == 'd') { reset(true); if (!veiled()) arm(); }
    }
    if (!O.timer) G.t0 = 0;
    draw(); ui(); tick(); save();
  };
  // A tap on the word: shows it when it is covered, else gives another one.
  P.reword = () => { if (!P.quiz) { if (hid) hid = 0; else word(); ui(); save(); } };
  // The page is about to be shown around.
  P.cover = () => { hid = 1; ui(); };
  // On a computer the buttons have keys.
  function key(e) {
    const k = e.key.toLowerCase(), f = { n: () => next(), enter: () => next(), u: undo, z: undo, backspace: undo, r: () => rule() == 'flash' ? flash() : step(), w: P.reword,
      1: () => O.score && next(0), 2: () => O.score && next(1) }[k];
    if (!f || e.ctrlKey || e.metaKey || e.altKey || $('#dlg').open || /INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName) && k == 'enter') return;
    e.preventDefault(); f();
  }
  P.start = async () => {
    const names = [t('Red'), t('Orange'), t('Yellow'), t('Green'), t('Cyan'), t('Blue'), t('Purple'), t('Pink'), t('White'), t('Eraser')];
    board();
    // an evening that ended more than twelve hours ago: its words may come again
    if (Date.now() - G.at > 432e5) { G.used = []; G.t0 = G.n = 0; }
    try { B.load(G.strokes || [], G.base ? Board.unhex(G.base) : null); } catch (e) { B.clear(); }
    pad = el('canvas', { id: 'pad', width: 640, height: 640, onpointerdown: down, onpointermove: move, onpointerup: up, onpointercancel: up });
    lens = el('canvas', { id: 'lens', width: 200, height: 200, hidden: true });
    const inks = Board.INK.map((v, i) => el('button', { type: 'button', role: 'radio', 'aria-checked': '' + (i == ink), 'aria-label': names[i], title: names[i], class: i == 9 ? 'rub' : '',
      style: 'background:rgb(' + v + ')', onclick: () => { ink = i; inks.forEach((b, k) => b.setAttribute('aria-checked', '' + (k == i))); } }));
    document.body.append(el('div', { id: 'party' },
      el('header', {}, el('b', { id: 'dev' }, t('Party')), el('span', { id: 'score' }), el('span', { id: 'time', hidden: true }), btn(t('Options'), () => P.options(), '', { id: 'opt' })),
      el('button', { id: 'word', type: 'button', hidden: true, onclick: P.reword }),
      el('button', { id: 'card', type: 'button', hidden: true, onclick: redeal }),
      el('div', { id: 'wrap' }, el('div', { id: 'sq' }, pad, lens), el('div', { id: 'cards', hidden: true })),
      el('div', { id: 'tank', hidden: true, title: t('Ink') }, el('i')),
      el('div', { id: 'film', hidden: true }),
      el('div', { id: 'ink', role: 'radiogroup', 'aria-label': t('Colour') }, inks),
      el('div', { id: 'acts' }),
      el('div', { id: 'note', class: 'hint', role: 'status' })));
    document.addEventListener('keydown', key);
    // A page that is closed gives the panel back; a page that is only put aside keeps it.
    addEventListener('pagehide', () => { save(); Stage.leave(true); });
    if (!G.frames[1]) { G.frames = []; G.fi = 0; }
    if (B.strokes[0] || B.base || G.frames[1]) { state = 'draw'; reset(true); }
    else { G.step = G.t0 = 0; if ((O.words != 'off') != !!G.word) word(); }
    // An invitation names how this phone joins in, and the passcode for the same words. It is taken
    // once: the address loses it, so that loading the page again changes nothing.
    const q = new URLSearchParams(location.search), s = q.get('s');
    if (['all', 'left', 'right'].includes(s)) {
      O.share = s; O.code = clamp(+q.get('c') || 0, 0, 999); G.n = 0; G.word = '';
      q.delete('s'); q.delete('c');
      history.replaceState(0, '', location.pathname + (q + '' ? '?' + q : ''));
      word();
      toast(t('This phone draws on') + ': ' + t(s == 'all' ? 'The whole panel, together with others' : s == 'left' ? 'The left half' : 'The right half'), 'ok');
    }
    was = mode();
    Stage.together(O.share);
    draw(); ui();
    setInterval(tick, 250); setInterval(pulse, 125); tick();
    // Another phone may have a party going on this panel. Then this one touches nothing until it is told
    // how to join, or until somebody draws on it.
    const guest = await Stage.enter().catch(() => false);
    if (state == 'draw' && !veiled()) { Stage.fresh(); show(); } else if (!guest || O.share) Stage.idle();
    if (guest && !O.share) P.phones(true);
  };
  return P;
})();
