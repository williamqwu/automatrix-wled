// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// Calibrate with a photo (experimental). The panel shows a test picture; a photo of it tells how far the front
// plate spreads the light and how bright the room is, and the previews are then drawn to match.
UI.cal = async () => {
  const c = Dev.ctx(), px = Cal.pattern(c.W, c.H);
  const forget = () => Prefs.get('cal') && UI.btn(t('Forget the calibration'), e => { Prefs.set('cal', null); e.target.remove(); });
  const out = el('div', { class: 'stack' }, forget()), file = el('input', { type: 'file', accept: 'image/*', capture: 'environment', onchange: UI.safe(async () => {
    // The photo, 640 pixels wide.
    const im = await createImageBitmap(file.files[0]), h = 640 * im.height / im.width | 0, g = el('canvas', { width: 640, height: h }).getContext('2d');
    g.drawImage(im, 0, 0, 640, h);
    const r = Cal.read({ w: 640, h, d: g.getImageData(0, 0, 640, h).data }, c.W, c.H), s = r.blur > .45;
    if (r.ok) Prefs.set('cal', { blur: r.blur, amb: r.amb });
    // The plate chosen in Settings is only called wrong when the photo is clearly on the other side.
    UI.fill(out, [r.ok ? t('The plate looks {0} and the room {1}.', t(s ? 'diffuse' : 'crisp'), t(r.amb > .05 ? 'bright' : 'dark')) + (r.turn ? ' ' + t('The panel looks turned or mirrored.') : '') : t(r.why),
      r.ok && s != (Prefs.get('panel') == 'soft') && Math.abs(r.blur - .45) > .15 && UI.btn(t('Settings say otherwise: switch'), e => { Prefs.set('panel', s ? 'soft' : 'grid'); e.target.remove(); }),
      forget()]);
  }) });
  UI.panel(async () => {
    await UI.put(px, Motion.rank(Motion.features([px], c), c, Dev.effects, Dev.fxdata).relevant.find(r => r.fx < 0), Power.fit(Power.led(px, c), c));
    return 1;
  });
  await dialog(t('Calibrate with a photo'), el('div', { class: 'stack' }, el('div', { class: 'hint' }, t('Photograph only the panel, straight on, without flash.')), file, out), { ok: t('Close'), cancel: null });
  UI.panel(() => { });
  UI.redo();
};
I18N.add({
  'Calibrate with a photo': '拍照校准', 'Forget the calibration': '清除校准',
  'Photograph only the panel, straight on, without flash.': '灯板正在显示测试图。请正对着它拍照，只拍灯板，不开闪光灯。',
  'The plate looks {0} and the room {1}.': '前板看起来{0}，房间{1}。', 'diffuse': '是柔光的', 'crisp': '每个点都清晰', 'bright': '偏亮', 'dark': '偏暗',
  'The panel looks turned or mirrored.': '照片里的灯板转了方向，或者是镜像的。', 'Settings say otherwise: switch': '和设置里的前板不一样：改过来',
  'The panel was not found in the photo': '照片里没有找到灯板', 'The photo is too dark': '照片太暗', 'The photo is overexposed': '照片过曝了',
});
