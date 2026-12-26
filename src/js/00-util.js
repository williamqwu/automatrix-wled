// SPDX-License-Identifier: Apache-2.0
// Copyright The Automatrix Authors
// DOM and small helpers shared by every module.
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
// el('div', {class: 'x', onclick: fn, title: '…'}, child, 'text', [more])
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(3)) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const store = {
  get(k, d) { try { const v = localStorage.getItem('am.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('am.' + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
};
// Runs fn at most once per ms; the last call always gets through.
function throttle(fn, ms) {
  let last = 0, timer = 0, pend;
  return (...a) => {
    const wait = ms - (Date.now() - last);
    pend = a; clearTimeout(timer);
    if (wait <= 0) { last = Date.now(); fn(...a); }
    else timer = setTimeout(() => { last = Date.now(); fn(...pend); }, wait);
  };
}
const stamp = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };
function download(blob, name) {
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const rgbHex = (d, i) => [0, 1, 2].map(k => d[i * 4 + k].toString(16).padStart(2, '0')).join('');

function toast(text, kind = '') {
  const n = el('div', { class: 'toast ' + kind, role: 'status' }, text);
  $('#toasts').append(n);
  setTimeout(() => n.remove(), kind === 'bad' ? 7000 : 3200);
}
// Modal dialog; resolves true when confirmed.
function dialog(title, body, { ok = t('OK'), cancel = t('Cancel'), danger = false } = {}) {
  return new Promise(res => {
    const d = $('#dlg'); d.innerHTML = '';
    const form = el('form', { method: 'dialog' }, el('h2', {}, title), body,
      el('div', { class: 'acts' },
        cancel ? el('button', { class: 'btn', type: 'button', onclick: () => d.close('') }, cancel) : null,
        ok ? el('button', { class: 'btn ' + (danger ? 'danger' : 'pri'), type: 'submit', value: 'ok' }, ok) : null));
    d.append(form); d.returnValue = '';
    d.onclose = () => res(d.returnValue === 'ok');
    d.showModal();
    const first = $('input,select,textarea', form);
    if (first) { first.focus(); if (first.select) first.select(); }
  });
}
// fields: [{key, label, type, value, min, max, maxlength, options: [[value, label]], hint}] -> {key: value} or null
async function ask(title, fields, opt) {
  const inputs = {};
  const body = el('div', { class: 'stack' }, fields.map(f => {
    if (f.type === 'note') return el('div', { class: 'hint' }, f.label);
    let inp;
    if (f.type === 'checkbox') {
      inp = inputs[f.key] = el('input', { type: 'checkbox', checked: !!f.value });
      return el('label', { class: 'chk' }, inp, f.label);
    }
    if (f.type === 'select') inp = el('select', {}, f.options.map(o => el('option', { value: String(o[0]), selected: String(o[0]) === String(f.value) }, o[1])));
    else inp = el('input', { type: f.type || 'text', value: f.value == null ? '' : String(f.value), min: f.min, max: f.max, maxlength: f.maxlength, required: f.required !== false });
    inputs[f.key] = inp;
    return el('label', { class: 'f' }, el('span', {}, f.label), inp, f.hint ? el('span', { class: 'hint' }, f.hint) : null);
  }));
  if (!await dialog(title, body, opt)) return null;
  const out = {};
  for (const [k, i] of Object.entries(inputs)) out[k] = i.type === 'checkbox' ? i.checked : i.type === 'number' ? +i.value : i.value.trim();
  return out;
}
const confirmBox = (title, text, opt) => dialog(title, el('div', { class: 'hint' }, text), opt);
