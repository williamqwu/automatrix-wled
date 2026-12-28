// @load 00-util.js 05-i18n.js 20-link.js 30-device.js 35-power.js 43-motion.js 44-fp.js party/js/60-board.js party/js/61-rules.js party/js/62-words.js party/js/63-qr.js party/js/64-stage.js
// The pure parts of the Party page: the board, the words, and how changed pixels are written.
const lit = (px, x, y, W = 16) => rgbHex(px, y * W + x);

test('a line has both ends, no gaps and no detours', () => {
  for (const [x0, y0, x1, y1] of [[0, 0, 15, 15], [3, 9, 3, 2], [12, 4, 1, 6], [5, 5, 5, 5], [0, 15, 15, 0], [2, 3, 9, 14]]) {
    const L = Board.line(x0, y0, x1, y1);
    eq(L[0], [x0, y0]); eq(L[L.length - 1], [x1, y1]);
    eq(L.length, Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) + 1, 'length');
    for (let i = 1; i < L.length; i++) ok(Math.abs(L[i][0] - L[i - 1][0]) <= 1 && Math.abs(L[i][1] - L[i - 1][1]) <= 1, 'gap in ' + JSON.stringify(L));
  }
});

test('a fast stroke leaves no holes, and undo takes back one stroke', () => {
  const b = Board.make(16, 16);
  b.begin(0, 1, 1); b.to(12, 1); b.end();
  for (let x = 1; x <= 12; x++) eq(lit(b.px, x, 1), 'ff0000', 'x ' + x);
  eq(Board.lit(b.px), 12);
  b.begin(3, 4, 0); b.to(4, 9); b.end();
  eq(lit(b.px, 4, 1), '00ff00', 'the later stroke is on top');
  eq(Board.lit(b.px), 12 + 10 - 1);
  b.undo();
  eq(lit(b.px, 4, 1), 'ff0000', 'undo brings back what was below');
  eq(Board.lit(b.px), 12);
  b.undo(); b.undo();
  eq(Board.lit(b.px), 0, 'undo on an empty board does nothing');
});

test('black is the eraser, and strokes outside the board are pulled in', () => {
  const b = Board.make(16, 16);
  b.begin(8, 0, 5); b.to(15, 5); b.end();
  b.begin(9, 4, 5); b.to(6, 5); b.end();
  eq(Board.lit(b.px), 13);
  eq(lit(b.px, 5, 5), '000000');
  b.begin(1, -4, 20); b.to(40, 20); b.end();
  for (let x = 0; x < 16; x++) eq(lit(b.px, x, 15), 'ff6000', 'bottom row, x ' + x);
});

test('the picture can be built up again cell by cell', () => {
  const b = Board.make(16, 16);
  b.begin(0, 0, 0); b.to(9, 0); b.end();
  b.begin(5, 0, 2); b.to(0, 7); b.end();
  eq(b.count(), 16);
  eq(Board.lit(b.frame(0)), 0);
  eq(Board.lit(b.frame(4)), 4);
  eq(Board.lit(b.frame(12)), 12);
  eq(Board.hex(b.frame()), Board.hex(b.px));
  const r = Board.replay(b, 5);
  ok(r.length <= 5 && r.length >= 4, 'frames ' + r.length);
  eq(Board.hex(r[r.length - 1]), Board.hex(b.px), 'the last frame is the picture');
  for (let i = 1; i < r.length; i++) ok(Board.lit(r[i]) >= Board.lit(r[i - 1]), 'grows');
  eq(Board.replay(Board.make(16, 16), 5).length, 1, 'an empty board is one frame');
});

test('large cells light four LEDs each', () => {
  const b = Board.make(16, 16, 2);
  eq([b.cw, b.ch], [8, 8]);
  b.begin(2, 3, 1); b.to(4, 1); b.end();
  eq(Board.lit(b.px), 8);
  for (const [x, y] of [[6, 2], [7, 2], [6, 3], [9, 3]]) eq(lit(b.px, x, y), 'ffc800');
  eq(lit(b.px, 5, 2), '000000');
});

test('strokes lie over a ready-made picture', () => {
  const b = Board.make(16, 16), base = Board.blank(256);
  base.set([10, 20, 30], 0); base.set([200, 100, 0], 17 * 4);
  b.load([], base);
  eq(Board.lit(b.px), 2);
  b.begin(8, 1, 1); b.end();
  eq(lit(b.px, 1, 1), 'ffffff');
  b.undo();
  eq(lit(b.px, 1, 1), 'c86400', 'undo shows the picture again');
  b.clear();
  eq(Board.lit(b.px), 0, 'clear removes the picture too');
});

test('kept strokes come back, and cells of another grid are dropped', () => {
  const a = Board.make(16, 16);
  a.begin(4, 3, 3); a.to(6, 8); a.end();
  const b = Board.make(16, 16);
  b.load(JSON.parse(JSON.stringify(a.strokes)));
  eq(Board.hex(b.px), Board.hex(a.px));
  const c = Board.make(16, 16, 2);
  c.load([{ c: 0, p: [0, 63, 64, 255] }]);
  eq(c.strokes[0].p, [0, 63]);
});

test('a picture as text and back', () => {
  const b = Board.make(16, 16);
  b.begin(6, 2, 2); b.to(13, 9); b.end();
  const s = Board.hex(b.px);
  eq(s.length, 256 * 6);
  eq(Board.hex(Board.unhex(s)), s);
});

test('blocks keep the light of what they replace', () => {
  const px = Board.blank(256);
  // four red LEDs in the first 4×4 block, one full block of green
  for (const i of [0, 1, 16, 17]) px.set([255, 0, 0], i * 4);
  for (let y = 4; y < 8; y++) for (let x = 4; x < 8; x++) px.set([0, 255, 0], (y * 16 + x) * 4);
  const b = Board.blocks(px, 16, 16, 4, 2.2), want = Math.round(255 * Math.pow(4 / 16, 1 / 2.2));
  eq(b[0], want, 'a quarter of the light is ' + want + ', not 64');
  eq([b[1], b[2]], [0, 0]);
  eq(lit(b, 3, 3), lit(b, 0, 0), 'the block has one colour');
  eq(lit(b, 5, 6), '00ff00');
  eq(lit(b, 8, 8), '000000');
  const light = d => { let s = 0; for (let i = 0; i < d.length; i += 4) s += Math.pow(d[i] / 255, 2.2) + Math.pow(d[i + 1] / 255, 2.2) + Math.pow(d[i + 2] / 255, 2.2); return s; };
  near(light(b), light(px), 0.2, 'total light');
  eq(Board.hex(Board.blocks(px, 16, 16, 16)), Board.hex(px), '16 blocks a side is the picture');
  const c = Board.make(16, 16, 2);
  c.begin(1, 1, 1); c.to(6, 5); c.end();
  eq(Board.hex(Board.blocks(c.px, 16, 16, 8)), Board.hex(c.px), 'a picture in large cells is its own 8×8');
});

test('every word has a Chinese name and occurs once', () => {
  const all = [...Words.L.easy, ...Words.L.medium, ...Words.L.hard];
  eq(new Set(all).size, all.length, 'a word twice: ' + all.filter((w, i) => all.indexOf(w) != i));
  const none = all.filter(w => !I18N.zh[w]);
  eq(none, [], 'without Chinese');
  ok(Words.L.easy.length >= 100 && Words.L.medium.length >= 100, `${Words.L.easy.length} easy, ${Words.L.medium.length} medium`);
  const zh = all.map(w => I18N.zh[w]);
  eq(zh.filter((w, i) => zh.indexOf(w) != i), [], 'two words with the same Chinese name');
});

test('a word does not come twice in an evening', () => {
  const used = [];
  for (let i = 0; i < Words.L.easy.length; i++) { const w = Words.pick('easy', [], used); ok(!used.includes(w), w + ' again'); used.push(w); }
  ok(Words.L.easy.includes(Words.pick('easy', [], used)), 'when all were used, any of them');
  eq(Words.pick('mine', ['only one'], []), 'only one');
  ok(Words.L.easy.includes(Words.pick('mine', [], [])), 'without own words: easy ones');
  eq(Words.lines(' a cat \n\n  the office printer\n'), ['a cat', 'the office printer']);
  eq(Words.pick('all', ['zz'], [...Words.L.easy, ...Words.L.medium, ...Words.L.hard]), 'zz', 'all includes the own words');
  eq(Words.pick('medium', [], [], () => 0), Words.L.medium[0], 'the random source can be given');
});

// What the firmware does with an "i" list: a number sets the start, a second one the end of a range,
// a colour fills from the start (one LED, or the range) and the next colour goes on behind it.
function write(px, items) {
  let start = 0, stop = 0, seen = 0;
  for (const v of items) {
    if (typeof v == 'number') { if (seen++) stop = v; else start = v; continue; }
    if (seen < 2 || stop <= start) stop = start + 1;
    for (; start < stop; start++) px.set(hexRgb('#' + v), start * 4);
    seen = 0;
  }
}
test('changed pixels are written exactly, in messages that fit one packet', () => {
  let seed = 7;
  const rnd = () => (seed = seed * 1103515245 + 12345 >>> 0) / 4294967296;
  for (let round = 0; round < 60; round++) {
    const old = Board.blank(256), px = Board.blank(256), idx = [];
    for (let i = 0; i < 256; i++) if (rnd() < [0.05, 0.3, 0.9, 1][round % 4]) {
      // runs of one colour and single LEDs
      px.set(rnd() < 0.6 ? Board.INK[round % 9] : Board.INK[Math.floor(rnd() * 10)], i * 4);
      idx.push(i);
    }
    for (let i = 0; i < 256; i++) old.set([1, 2, 3], i * 4);
    const lists = Stage.pack(px, idx), got = old.slice();
    for (const l of lists) {
      ok(l.filter(v => typeof v == 'string').length <= 60, 'colours in one list');
      ok(JSON.stringify({ seg: { id: 1, i: l } }).length < 900, 'bytes in one message: ' + JSON.stringify(l).length);
      write(got, l);
    }
    for (let i = 0; i < 256; i++) eq(rgbHex(got, i), idx.includes(i) ? rgbHex(px, i) : '010203', `round ${round}, LED ${i}`);
  }
});
test('a cleared board is one short message', () => {
  const px = Board.blank(256);
  eq(Stage.pack(px, [...Array(256).keys()]), [[0, 256, '000000']]);
  eq(Stage.pack(px, []), []);
  px.set([255, 0, 0], 40);
  eq(Stage.pack(px, [10, 11]), [[10, 'ff0000', '000000']]);
});

// ---- rule cards ----
test('the board reports what is drawn, and a stroke can be shortened', () => {
  const b = Board.make(16, 16, 2), seen = [];
  b.hook = (k, c) => seen.push([k, c]);
  b.begin(3, 1, 1); b.to(3, 1);
  eq(seen, [[9, 3], [10, 3], [11, 3]], 'cells of 2×2 LEDs, as they are drawn');
  eq(b.leds(9), [34, 35, 50, 51]);
  eq(Board.lit(b.px), 12);
  ok(b.cut()); eq(Board.lit(b.px), 8, 'the last cell is taken back');
  ok(b.cut()); ok(b.cut()); ok(!b.cut(), 'an empty stroke has nothing to take back');
  eq(Board.lit(b.px), 0);
  b.end(); ok(!b.cut(), 'and neither has a finished one');
});

test('flashlight: only the window stays lit', () => {
  const b = Board.make(16, 16);
  b.begin(0, 0, 5); b.to(15, 5); b.end();
  const v = Rules.lamp(b.px, 16, 4, 2, 6);
  eq(Board.lit(v), 6);
  for (let x = 0; x < 16; x++) eq(lit(v, x, 5), x >= 4 && x < 10 ? 'ff0000' : '000000', 'x ' + x);
  eq(Board.lit(Rules.lamp(b.px, 16, 4, 6, 6)), 0, 'a window beside the line shows nothing');
  eq(Board.lit(b.px), 16, 'the drawing itself is untouched');
});

test('vanishing ink: what is older than the limit is dark', () => {
  const b = Board.make(4, 4), born = new Float64Array(16);
  b.begin(3, 0, 0); b.to(3, 0); b.end();
  [1000, 2000, 3000, 4000].forEach((v, i) => { born[i] = v; });
  eq(Board.lit(Rules.recent(b.px, born, 2500)), 2);
  eq(lit(Rules.recent(b.px, born, 2500), 2, 0, 4), '00ff00');
  eq(lit(Rules.recent(b.px, born, 2500), 1, 0, 4), '000000');
  eq(Board.lit(Rules.recent(b.px, born, 5000)), 0);
  eq(Board.lit(b.px), 4);
});

test('quicksand: dots fall, pile up, and none is lost', () => {
  const W = 8, H = 8, px = Board.blank(64), born = new Float64Array(64), set = (x, y, c, t0) => { px.set(c, (y * W + x) * 4); born[y * W + x] = t0; };
  set(3, 0, [255, 0, 0], 1); set(3, 1, [0, 255, 0], 1); set(5, 0, [0, 0, 255], 99);
  eq(Rules.fall(px, born, W, H, 50, () => .9), 2, 'the two old dots move');
  eq(lit(px, 3, 1, W), 'ff0000'); eq(lit(px, 3, 2, W), '00ff00'); eq(lit(px, 5, 0, W), '0000ff', 'a young dot stays');
  for (let i = 0; i < 20; i++) Rules.fall(px, born, W, H, 50, () => .9);
  eq(lit(px, 3, 7, W), '00ff00', 'the lower dot lies on the ground');
  // the upper one cannot rest on a single dot: it slides off, here to the left
  eq(lit(px, 3, 6, W), '000000'); eq(lit(px, 2, 7, W), 'ff0000');
  eq(Board.lit(px), 3);
  eq(Rules.fall(px, born, W, H, 50), 0, 'and then nothing moves any more');
  // a full row of sand stays where it is, and what falls on it slides no further than the row allows
  const q = Board.blank(64), b2 = new Float64Array(64).fill(1);
  for (let x = 0; x < W; x++) q.set([255, 255, 255], (7 * W + x) * 4);
  q.set([255, 0, 0], (2 * W + 0) * 4);
  for (let i = 0; i < 20; i++) Rules.fall(q, b2, W, H, 50);
  eq(lit(q, 0, 6, W), 'ff0000'); eq(Board.lit(q), 9);
});

// ---- several phones ----
test('a passcode gives every phone the same words', () => {
  const a = Words.series('medium', [], 482), b = Words.series('medium', [], 482), c = Words.series('medium', [], 483);
  eq(a, b);
  ok(a.join() != c.join(), 'another passcode, another order');
  ok(a.join() != Words.L.medium.join(), 'not the order of the list');
  eq(a.slice().sort(), Words.L.medium.slice().sort(), 'every word once');
  eq(Words.series('mine', ['x', 'y', 'z'], 7).slice().sort(), ['x', 'y', 'z']);
});

test('the lists for the flipbook and for light charades', () => {
  const zh = I18N.zh;
  for (const k of ['move', 'light']) {
    ok(Words.L[k].length >= 40, k + ': ' + Words.L[k].length);
    eq(new Set(Words.L[k]).size, Words.L[k].length, k + ' has a word twice');
    for (const w of Words.L[k]) ok(zh[w], 'no Chinese for ' + w);
  }
  for (const w in Words.FX) ok(Words.L.light.includes(w), w + ' is not a word of light charades');
});

const bitsOf = q => { let s = ''; for (let i = 0; i < q.m.length; i += 4) s += (q.m[i] << 3 | q.m[i + 1] << 2 | q.m[i + 2] << 1 | q.m[i + 3]).toString(16); return s; };
test('QR codes are the ones a reference encoder makes', () => {
  // made with the python package qrcode 8 (level L, bytes, the same mask) and read back with a decoder
  { const q = QR.make("http://4.3.2.1/party.htm"); eq(q.n, 25); eq(q.mask, 6); eq(bitsOf(q), 'fef43fc10d506e956bb74695dba38aec129507faaafe019c00da4b20e012a799b2f92f1063fc762f0fe558cbc98d5f79553593ddfb004ac4bf83ab304ed11badbfc5d441aee8c22f0520f7fea9c48'); }
  { const q = QR.make("http://example.org/automatrix-wled/party.html?host=192.0.2.200&lang=zh"); eq(q.n, 33); eq(q.mask, 2); eq(bitsOf(q), 'fe42793fc16e82506e9c23ebb75a8945dba2a7b2ec15082507faaaaafe00104800fbedf0550e612c90c2f6519e0e8e13dd4225452d862b43bbad2b9ca81582524c44b60fdbd90c823c92c4eed1955c3611adc239e4b9976440e93e3d259bdd50542ceca33fcafc807a0ec47fb3e3ead04724b1dbab6e0f95d682ce52eb1e0e9d05460e0cfeb5ebc90'); }
});

test('QR codes: the fixed parts, the sizes, and what is too long', () => {
  for (const [len, n] of [[1, 21], [17, 21], [18, 25], [32, 25], [33, 29], [53, 29], [54, 33], [78, 33], [79, 37], [106, 37]]) {
    const q = QR.make('a'.repeat(len)), at = (x, y) => q.m[y * q.n + x];
    eq(q.n, n, len + ' bytes');
    // the three finder patterns, the timing lines, the dark module
    for (const [fx, fy] of [[0, 0], [n - 7, 0], [0, n - 7]]) for (let i = 0; i < 7; i++) {
      eq([at(fx + i, fy), at(fx + i, fy + 6), at(fx, fy + i), at(fx + 6, fy + i)], [1, 1, 1, 1], 'finder');
      if (i > 0 && i < 6) eq(at(fx + i, fy + 1), +(i == 0 || i == 6), 'light ring');
      if (i > 1 && i < 5) eq([at(fx + i, fy + 2), at(fx + i, fy + 3), at(fx + i, fy + 4)], [1, 1, 1], 'core');
    }
    for (let i = 8; i < n - 8; i++) eq([at(i, 6), at(6, i)], [+(i % 2 == 0), +(i % 2 == 0)], 'timing');
    eq(at(8, n - 8), 1, 'dark module');
  }
  eq(QR.make('a'.repeat(107)), null);
  // two bytes for a character outside ASCII
  eq(QR.make('\u00e9'.repeat(8)).n, 21); eq(QR.make('\u00e9'.repeat(9)).n, 25);
  // every mask can be forced, and the chosen one is among them
  const all = [0, 1, 2, 3, 4, 5, 6, 7].map(k => bitsOf(QR.make('http://192.0.2.1/party.htm', k)));
  eq(new Set(all).size, 8);
  ok(all.includes(bitsOf(QR.make('http://192.0.2.1/party.htm'))));
});
