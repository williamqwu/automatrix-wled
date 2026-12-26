// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// English is the source language. Chinese is a dictionary keyed by the English string; a missing
// entry falls back to English. The choice is kept in the browser, never on the device.
const I18N = (() => {
  const zh = {};
  let lang;
  try { lang = JSON.parse(localStorage.getItem('am.lang')); } catch (e) { /* private mode */ }
  if (lang !== 'en' && lang !== 'zh') lang = /^zh/i.test(navigator.language || '') ? 'zh' : 'en';
  return {
    lang, zh,
    add(d) { Object.assign(zh, d); },
    set(l) { try { localStorage.setItem('am.lang', JSON.stringify(l)); } catch (e) { /* private mode */ } location.reload(); },
  };
})();
// t('Saved preset {0}', 7)
const t = (s, ...a) => {
  const r = (I18N.lang === 'zh' && I18N.zh[s]) || s;
  return a.length ? r.replace(/\{(\d)\}/g, (m, i) => a[i]) : r;
};
