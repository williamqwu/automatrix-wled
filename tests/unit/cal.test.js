// @load 00-util.js 35-power.js 47-cal.js
// Calibration with a photo, on synthetic photos only: the test picture is drawn as LED dots with a known
// bell-shaped spread and a known room light, then photographed by a made-up camera (rotation, perspective,
// exposure, clipping, colour cast, noise, JPEG, scaling). No real phone photo is part of these tests.
const W = 16, H = 16, CTX = { W, H, n: 256, limit: 850, ledma: 55, gamma: 2.2, base: 376, budget: 474 };
const PAT = Cal.pattern(W, H), LIN = v => (v / 255) ** 2.2, WHITE = LIN(128);
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
// Deterministic noise.
function rng(seed) {
  let a = seed >>> 0;
  const u = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(6.2832 * u());
}
// Projective map of the unit square onto the quad q = [[x, y] × 4] (clockwise from top left), as a 3×3 matrix.
function square2quad(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q, ax = x1 - x2, bx = x3 - x2, sx = x0 - x1 + x2 - x3, ay = y1 - y2, by = y3 - y2, sy = y0 - y1 + y2 - y3;
  const D = ax * by - bx * ay, g = (sx * by - bx * sy) / D, h = (ax * sy - sx * ay) / D;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}
const inverse = m => [m[4] * m[8] - m[5] * m[7], m[2] * m[7] - m[1] * m[8], m[1] * m[5] - m[2] * m[4], m[5] * m[6] - m[3] * m[8], m[0] * m[8] - m[2] * m[6],
  m[2] * m[3] - m[0] * m[5], m[3] * m[7] - m[4] * m[6], m[1] * m[6] - m[0] * m[7], m[0] * m[4] - m[1] * m[3]];
// The truth for a spread of `sigma` LED pitches and room light `room` (linear, where a full channel is 1).
const blurOf = sigma => Math.exp(-.125 / sigma / sigma), ambOf = room => room / (room + WHITE);

// A photo of the panel. sigma: spread of one LED in LED pitches. room: light the plate reflects. back: light
// of what is around the panel. size: side of the panel as a share of the shorter side of the photo. rot:
// degrees. key, lean: perspective (the top edge shorter, the right edge shorter). expo: where the centre of a
// grey dot lands, 1 = just clipping. cast: camera gain per channel. noise: in 8-bit steps. quarter: the photo
// is turned by that many quarter turns. flip: the panel shows the picture mirrored. px: the picture on the panel.
function photo(o) {
  o = { w: 640, h: 480, sigma: .4, room: .004, back: .002, size: .8, rot: 0, key: 0, lean: 0, expo: .8, cast: [1, 1, 1], noise: 0, quarter: 0, flip: 0, px: PAT, seed: 1, dx: 0, dy: 0, ...o };
  const { w, h } = o, side = o.size * Math.min(w, h), cx = w / 2 + o.dx, cy = h / 2 + o.dy, r = o.rot * Math.PI / 180, cs = Math.cos(r), sn = Math.sin(r);
  let q = [[-.5 + o.key, -.5 + o.lean / 2], [.5 - o.key, -.5 + o.lean], [.5, .5 - o.lean], [-.5, .5 - o.lean / 2]].map(([x, y]) => [cx + side * (x * cs - y * sn), cy + side * (x * sn + y * cs)]);
  // Corner k of the panel is seen at corner (k + quarter) of the photo; flipped, the order runs the other way.
  q = [0, 1, 2, 3].map(k => q[(o.flip ? 4 - k + o.quarter : k + o.quarter) % 4]);
  const inv = inverse(square2quad(q)), gain = o.expo / (WHITE + o.room), d = new Uint8ClampedArray(w * h * 4), n = rng(o.seed), k2 = -.5 / o.sigma / o.sigma, reach = 4.5 * o.sigma;
  const lit = [];
  for (let i = 0; i < W * H; i++) if (o.px[i * 4] | o.px[i * 4 + 1] | o.px[i * 4 + 2]) lit.push([i % W, i / W | 0, LIN(o.px[i * 4]), LIN(o.px[i * 4 + 1]), LIN(o.px[i * 4 + 2])]);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    const z = inv[6] * x + inv[7] * y + inv[8], u = (inv[0] * x + inv[1] * y + inv[2]) / z, v = (inv[3] * x + inv[4] * y + inv[5]) / z;
    let c = [o.back, o.back, o.back];
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
      const px = u * W - .5, py = v * H - .5;
      c = [o.room, o.room, o.room];
      for (const l of lit) {
        const ex = px - l[0], ey = py - l[1];
        if (Math.abs(ex) < reach && Math.abs(ey) < reach) { const e = Math.exp(k2 * (ex * ex + ey * ey)); c[0] += l[2] * e; c[1] += l[3] * e; c[2] += l[4] * e; }
      }
    }
    for (let k = 0; k < 3; k++) d[i + k] = 255 * Math.min(1, c[k] * gain * o.cast[k]) ** (1 / 2.2) + (o.noise ? o.noise * n() : 0);
    d[i + 3] = 255;
  }
  return { w, h, d };
}
const toCanvas = im => { const c = canvas(im.w, im.h); c.getContext('2d').putImageData(new ImageData(im.d, im.w, im.h), 0, 0); return c; };
// What the interface does with a photo: scale it to a width of 640.
function scaled(im) {
  const c = canvas(640, 640 * im.h / im.w | 0), x = c.getContext('2d');
  x.drawImage(toCanvas(im), 0, 0, c.width, c.height);
  return { w: c.width, h: c.height, d: x.getImageData(0, 0, c.width, c.height).data };
}
async function jpeg(im, quality) {
  const e = new Image();
  e.src = toCanvas(im).toDataURL('image/jpeg', quality);
  await e.decode();
  const c = canvas(im.w, im.h), x = c.getContext('2d');
  x.drawImage(e, 0, 0);
  return { w: im.w, h: im.h, d: x.getImageData(0, 0, im.w, im.h).data };
}
// Paints a flat rectangle into a photo (something that covers part of it, or lies next to the panel).
function patch(im, x0, y0, w, h, rgb) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) im.d.set(rgb, (y * im.w + x) * 4);
  return im;
}
const flat = (w, h, v) => ({ w, h, d: new Uint8ClampedArray(w * h * 4).fill(v).map((x, i) => i % 4 > 2 ? 255 : x) });
const WHYS = ['The panel was not found in the photo', 'The photo is too dark', 'The photo is overexposed'];
const SHEET = [];
const f2 = v => v.toFixed(2), f3 = v => v.toFixed(3);
// Reads a photo and checks the result against the truth. tb, ta: allowed error of blur and amb.
function check(label, o, im, tb, ta, sheet) {
  const r = Cal.read(im, W, H), b = blurOf(o.sigma), a = ambOf(o.room);
  if (sheet) SHEET.push([label, im, r, b, a]);
  ok(r.ok, `${label}: not read, ${r.why}`);
  near(r.blur, b, tb, label + ': blur');
  near(r.amb, a, ta, label + ': amb');
  return r;
}
const fails = (label, im, why, sheet) => {
  const r = Cal.read(im, W, H);
  if (sheet) SHEET.push([label, im, r]);
  ok(r.ok === false && WHYS.includes(r.why), `${label}: expected a failure, got ${JSON.stringify(r)}`);
  if (why) eq(r.why, why, label);
};

test('the test picture: markers, dots, dark middle, low current', () => {
  eq(PAT.length, W * H * 4);
  const at = (x, y) => [...PAT.slice((y * W + x) * 4, (y * W + x) * 4 + 4)], lit = [];
  for (let i = 0; i < W * H; i++) { eq(PAT[i * 4 + 3], 255, 'alpha'); if (PAT[i * 4] | PAT[i * 4 + 1] | PAT[i * 4 + 2]) lit.push([i % W, i / W | 0]); }
  // Four markers one LED in from the corners, clockwise from the top left: red, yellow-green, cyan, violet.
  const marks = [at(1, 1), at(14, 1), at(14, 14), at(1, 14)];
  const hue = ([r, g, b]) => (Math.atan2(1.732 * (LIN(g) - LIN(b)), 2 * LIN(r) - LIN(g) - LIN(b)) * 180 / Math.PI + 360) % 360;
  marks.forEach((m, k) => { near(hue(m), k * 90, 2, 'hue of marker ' + k); ok(Math.max(...m.slice(0, 3)) - Math.min(...m.slice(0, 3)) > 150, 'marker ' + k + ' is saturated'); });
  // Twelve grey dots, every lit LED alone among dark ones, and a dark middle of 6 by 6.
  eq(lit.length, 16);
  eq(lit.filter(([x, y]) => at(x, y).slice(0, 3).join() == '128,128,128').length, 12);
  for (const [x, y] of lit) for (const [u, v] of lit) ok((x == u && y == v) || Math.max(Math.abs(x - u), Math.abs(y - v)) >= 3, 'lit LEDs are at least three apart');
  ok(!lit.some(([x, y]) => x > 4 && x < 11 || y > 4 && y < 11), 'dark middle');
  // Symmetric, so a turned or mirrored panel still shows dots where dots are expected.
  for (const [x, y] of lit) ok(lit.some(([u, v]) => u == W - 1 - x && v == y) && lit.some(([u, v]) => u == y && v == x), 'symmetric');
  const led = Power.led(PAT, CTX);
  log(`test picture: ${led.toFixed(1)} mA for the LEDs at brightness 255, ${Power.mA(PAT, 255, CTX).toFixed(0)} mA with the controller; brightness that fits 850 mA: ${Power.fit(led, CTX)}, 500 mA: ${Power.fit(led, { ...CTX, limit: 500 })}`);
  ok(led < 300, 'LED current ' + led);
  eq(Power.fit(led, CTX), 255, 'fits the usual limit at full brightness');
});

// Unclipped photos taken straight on: the numbers come back closely, whatever the spread and the room.
const SIG = [.15, .2, .3, .4, .5, .6, .8], ROOM = [0, .004, .02, .05, .1];
test('clean photos: blur within 0.03 and amb within 0.01 of the truth, both monotonic', () => {
  const B = {}, A = {};
  let eb = 0, ea = 0;
  for (const sigma of SIG) for (const room of ROOM) {
    const o = { sigma, room }, r = check(`sigma ${sigma} room ${room}`, o, photo(o), .03, .01, (sigma == .2 || sigma == .6) && (room == .004 || room == .1));
    (B[room] = B[room] || []).push(r.blur); (A[sigma] = A[sigma] || []).push(r.amb);
    eb = Math.max(eb, Math.abs(r.blur - blurOf(sigma))); ea = Math.max(ea, Math.abs(r.amb - ambOf(room)));
  }
  log(`clean: worst blur error ${f3(eb)}, worst amb error ${f3(ea)}`);
  // More spread reads as more blur; a brighter room reads as more amb.
  for (const room of ROOM) B[room].forEach((v, i) => ok(!i || v > B[room][i - 1] || (i == 1 && v >= B[room][0]), `blur rises with the spread (room ${room}): ${B[room].map(f3)}`));
  for (const sigma of SIG) A[sigma].forEach((v, i) => ok(!i || v > A[sigma][i - 1], `amb rises with the room light (sigma ${sigma}): ${A[sigma].map(f3)}`));
});

test('rotation, perspective, size and position: blur within 0.04, amb within 0.01', () => {
  const G = { 'rotated 6°': { rot: 6 }, 'rotated -8°': { rot: -8 }, 'top edge shorter': { key: .07 }, 'right edge shorter': { lean: .09, rot: 3 }, 'both': { key: .05, lean: .07, rot: -5 },
    'small, off centre': { size: .45, dx: 90, dy: -50 }, 'fills the frame': { size: .96 }, 'portrait': { w: 480, h: 640, rot: 2, key: .03 }, '320 px photo': { w: 320, h: 240, rot: -3 } };
  let eb = 0, ea = 0;
  for (const [name, g] of Object.entries(G)) for (const sigma of [.2, .35, .6]) {
    const o = { sigma, room: .02, ...g }, r = check(`${name}, sigma ${sigma}`, o, photo(o), .04, .01, sigma == .35 && /both|small|portrait/.test(name));
    eq(r.turn, 0, name + ': turn');
    eb = Math.max(eb, Math.abs(r.blur - blurOf(sigma))); ea = Math.max(ea, Math.abs(r.amb - ambOf(.02)));
  }
  log(`geometry: worst blur error ${f3(eb)}, worst amb error ${f3(ea)}`);
});

test('noise, colour cast, dim exposure, JPEG, scaling: blur within 0.05, amb within 0.02', async () => {
  const C = { 'noise 4': { noise: 4 }, 'noise 8': { noise: 8 }, 'warm cast': { cast: [1, .85, .6] }, 'cool cast': { cast: [.7, .9, 1] }, 'dim': { expo: .3 }, 'bright surroundings': { back: .06 },
    'everything at once': { rot: 4, key: .04, lean: .05, noise: 5, cast: [1, .9, .75], expo: .9, size: .7 } };
  let eb = 0, ea = 0;
  const one = (label, o, im, sheet) => { const r = check(label, o, im, .05, .02, sheet); eb = Math.max(eb, Math.abs(r.blur - blurOf(o.sigma))); ea = Math.max(ea, Math.abs(r.amb - ambOf(o.room))); };
  for (const [name, c] of Object.entries(C)) for (const sigma of [.2, .35, .6]) for (const room of [.004, .05]) {
    const o = { sigma, room, ...c };
    one(`${name}, sigma ${sigma}, room ${room}`, o, photo(o), sigma == .35 && room == .05 && /noise 8|warm|once/.test(name));
  }
  for (const sigma of [.2, .35, .6]) {
    const o = { sigma, room: .01, noise: 3, rot: 3 }, big = { ...o, w: 1600, h: 1200, noise: 6 };
    one(`JPEG, sigma ${sigma}`, o, await jpeg(photo(o), .7), sigma == .35);
    one(`1600 px photo scaled and JPEG, sigma ${sigma}`, big, await jpeg(scaled(photo(big)), .8), sigma == .6);
  }
  log(`camera: worst blur error ${f3(eb)}, worst amb error ${f3(ea)}`);
});

// A clipped dot centre hides how bright the dot is. While the light half an LED away is not clipped, the
// reading goes on, less exactly. A wide spread is then still read well, from the fall-off further out. For a
// narrow spread nothing tells how far the centre was over, and amb comes out too high by up to that factor.
// Once the light half an LED away is clipped too, the photo is refused.
test('clipped centres: blur within 0.15; amb within 0.03 for a wide spread, too high for a narrow one; refused when too much is clipped', () => {
  let eb = 0, ew = 0, fn = 1;
  const rows = [];
  for (const [sigma, expo, room] of [[.15, 3, .004], [.2, 1.5, .004], [.2, 1.5, .05], [.2, 3, .004], [.3, 1.5, .004], [.3, 1.5, .05], [.3, 2.5, .004], [.3, 2.5, .02],
    [.45, 1.3, .004], [.45, 1.3, .05], [.45, 1.6, .004], [.6, 1.25, .004], [.6, 1.15, .05]]) {
    const o = { sigma, room, expo, noise: 2 }, im = photo(o), r = Cal.read(im, W, H), a = ambOf(room), label = `sigma ${sigma} exposed ${expo}×, room ${room}`;
    if (sigma == .3 && expo == 2.5 && room == .02 || sigma == .45 && expo == 1.6 && room == .004) SHEET.push([label, im, r, blurOf(sigma), a]);
    ok(r.ok, `${label}: not read, ${r.why}`);
    near(r.blur, blurOf(sigma), .15, label + ': blur');
    eb = Math.max(eb, Math.abs(r.blur - blurOf(sigma)));
    if (sigma > .4) { near(r.amb, a, .03, label + ': amb'); ew = Math.max(ew, Math.abs(r.amb - a)); }
    else { ok(r.amb > a / 2 && r.amb < a * expo * 1.1, `${label}: amb ${f3(r.amb)} for ${f3(a)}`); fn = Math.max(fn, r.amb / a); }
    rows.push(`${sigma}/${expo}×/${room}: ${f2(r.blur - blurOf(sigma))}, ${f2(r.amb / a)}×`);
  }
  log(`clipped: worst blur error ${f3(eb)}; amb error ${f3(ew)} for a wide spread, up to ${f2(fn)} times too high for a narrow one`);
  log('clipped, sigma/exposure/room: blur error, amb against the truth: ' + rows.join('; '));
  for (const [sigma, expo] of [[.45, 2.5], [.6, 1.8], [.8, 1.5], [.8, 4]]) fails(`sigma ${sigma} exposed ${expo}×`, photo({ sigma, expo, room: .01 }), 'The photo is overexposed', sigma == .6);
});

test('turn: a photo upside down or on its side, and a mirrored panel', () => {
  // quarter: corner k of the panel is seen at corner k + quarter of the photo, so marker 4 - quarter is at the top left.
  for (const quarter of [0, 1, 2, 3]) for (const flip of [0, 1]) {
    const o = { sigma: .4, room: .02, quarter, flip, rot: 4, key: .03 }, want = flip ? 4 + quarter : (4 - quarter) % 4;
    const r = check(`quarter ${quarter} flip ${flip}`, o, photo(o), .04, .01, (quarter == 2 && !flip) || (quarter == 1 && flip));
    eq(r.turn, want, `quarter ${quarter} flip ${flip}`);
  }
  eq(Cal.read(photo({ quarter: 2 }), W, H).turn, 2, 'upside down');
  ok(Cal.read(photo({ flip: 1, quarter: 1 }), W, H).turn > 3, 'mirrored left to right');
});

test('what cannot be read is refused with a reason', () => {
  fails('black', flat(640, 480, 0), 'The photo is too dark', 1);
  fails('nearly black', photo({ expo: .04 }), 'The photo is too dark');
  fails('white', flat(640, 480, 255), 0, 1);
  fails('grey', flat(640, 480, 128), 'The panel was not found in the photo');
  // Every hue, but no panel: a colour wheel, and coloured blocks.
  const wheel = flat(640, 480, 0), blocks = flat(640, 480, 30), n = rng(7);
  for (let y = 0, i = 0; y < 480; y++) for (let x = 0; x < 640; x++, i += 4) { const a = Math.atan2(y - 240, x - 320); for (let k = 0; k < 3; k++) wheel.d[i + k] = 120 + 110 * Math.cos(a - k * 2.094); }
  for (let k = 0; k < 40; k++) patch(blocks, 320 + 280 * Math.tanh(n()) - 20 | 0, 240 + 200 * Math.tanh(n()) - 20 | 0, 40, 40, [0, 1, 2].map(() => 128 + 127 * Math.tanh(2 * n())));
  fails('colour wheel', wheel, 'The panel was not found in the photo', 1);
  fails('coloured blocks', blocks, 'The panel was not found in the photo', 1);
  // The panel with one marker covered, the panel showing another picture, and the panel dark.
  const im = photo({ sigma: .4, room: .02 });
  fails('a marker covered', patch(im, 100, 20, 110, 110, [20, 20, 20]), 'The panel was not found in the photo', 1);
  const other = new Uint8ClampedArray(W * H * 4).map((v, i) => i % 4 > 2 ? 255 : (i >> 2) % 5 || (i >> 6) % 3 ? 0 : [200, 60, 120][i % 4]);
  fails('another picture on the panel', photo({ px: other }), 0, 1);
  fails('the panel is off', photo({ px: new Uint8ClampedArray(W * H * 4), room: .05, expo: .2 }), 0);
});

// Not a promise, a record of a known weakness: the markers are found by colour over the whole photo, so a
// strongly coloured thing next to the panel pulls one of them away. The reading must then not pass as good.
test('a coloured object next to the panel: refused or still right, never silently wrong', () => {
  const seen = [];
  for (const [name, rgb, x, y, s] of [['red box, corner', [200, 30, 20], 10, 10, 60], ['red box, far side', [200, 30, 20], 570, 400, 60], ['small green thing', [90, 210, 20], 560, 30, 24],
    ['blue box', [70, 20, 210], 20, 380, 80], ['grey box', [150, 150, 150], 560, 200, 70], ['dull brown box', [120, 90, 70], 10, 200, 70]]) {
    const o = { sigma: .4, room: .02, size: .7 }, im = patch(photo(o), x, y, s, s, rgb), r = Cal.read(im, W, H), good = Math.abs(r.blur - blurOf(.4)) < .05 && Math.abs(r.amb - ambOf(.02)) < .02;
    seen.push(`${name}: ${r.ok ? good ? 'read right' : 'READ WRONG' : 'refused'}`);
    if (/red box, corner|blue/.test(name)) SHEET.push([name, im, r, blurOf(.4), ambOf(.02)]);
    ok(!r.ok || good, `${name}: read as blur ${f3(r.blur)} (true ${f3(blurOf(.4))}), amb ${f3(r.amb)} (true ${f3(ambOf(.02))})`);
  }
  log(seen.join('; '));
});

test('fast: a 640 px photo in under 100 ms', () => {
  const im = photo({ noise: 3 }), ms = [];
  for (let i = 0; i < 9; i++) { const t0 = performance.now(); Cal.read(im, W, H); ms.push(performance.now() - t0); }
  ms.sort((a, b) => a - b);
  log(`Cal.read on 640×480: median ${ms[4].toFixed(1)} ms, slowest ${ms[8].toFixed(1)} ms`);
  ok(ms[4] < 100, 'median ' + ms[4]);
  // Deterministic: the same photo gives the same answer.
  eq(Cal.read(im, W, H), Cal.read(im, W, H));
});

test('look: the two numbers for the dot painter', () => {
  eq(Cal.look(null), { glow: .3, floor: .08 });
  eq(Cal.look(undefined, true), { glow: .8, floor: .08 });
  let last = { glow: -1, floor: 0 };
  for (const v of [0, .01, .05, .2, .5, .8, 1]) {
    const k = Cal.look({ blur: v, amb: v / 2 });
    ok(k.glow >= 0 && k.glow <= 1 && k.floor >= .04 && k.floor <= .5, JSON.stringify(k));
    ok(k.glow > last.glow && k.floor >= last.floor, 'rises');
    last = k;
  }
  // The screen value of a share of light: glow for half the light is 0.73, and unlit LEDs that reflect as much
  // light as a grey dot of the test picture gives (amb 0.5) are drawn like a pixel of value 0.22 ** 0.45 * 0.73.
  near(Cal.look({ blur: .5, amb: .5 }).glow, .5 ** .45, 1e-9);
  near(Cal.look({ blur: .5, amb: .5 }).floor, .11 ** .45, 1e-9);
  // A spread of a quarter LED and one of 0.6 LED land near the fixed values used without a calibration,
  // and so does a room that gives the plate 1.7 % of the light of a grey dot.
  near(Cal.look({ blur: blurOf(.25), amb: .004 }).glow, .3, .12);
  near(Cal.look({ blur: blurOf(.6), amb: .004 }).glow, .8, .08);
  near(Cal.look({ blur: .2, amb: .017 }).floor, .08, .01);
});

test('contact sheet', () => {
  const cols = 4, tw = 320, th = 240, cap = 34, rows = Math.ceil(SHEET.length / cols), c = canvas(cols * tw, rows * (th + cap)), x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.font = '12px sans-serif'; x.textBaseline = 'top';
  SHEET.forEach(([label, im, r, b, a], i) => {
    const px = i % cols * tw, py = (i / cols | 0) * (th + cap), k = Math.min(tw / im.w, th / im.h);
    x.fillStyle = '#000'; x.fillRect(px, py, tw - 2, th);
    x.drawImage(toCanvas(im), px + (tw - 2 - im.w * k) / 2, py + (th - im.h * k) / 2, im.w * k, im.h * k);
    x.fillStyle = '#000'; x.fillText(label, px + 2, py + th + 2);
    x.fillStyle = r.ok ? '#060' : '#a00';
    x.fillText(r.ok ? `blur ${f2(r.blur)}` + (b == null ? '' : ` (true ${f2(b)})`) + `  amb ${f3(r.amb)}` + (a == null ? '' : ` (true ${f3(a)})`) + `  turn ${r.turn}` : r.why, px + 2, py + th + 17);
  });
  emit('cal_sheet.png', c.toDataURL('image/png'));
  emit('cal_photo.png', toCanvas(photo({ w: 1280, h: 960, sigma: .6, room: .02, rot: 4, key: .04, noise: 3 })).toDataURL('image/png'));
  ok(SHEET.length > 12);
});
