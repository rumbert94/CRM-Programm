import './style.css';
import * as db from './db.js';
import * as sync from './sync.js';
const buildPdf = async (...a) => (await import('./pdf.js')).buildPdf(...a);
import { buildCII, checkEInvoice } from './einvoice.js';
import { initReports, REGIE_LEGAL_DEFAULT, TRAVEL } from './report.js';
import { getAiKey, setAiKey } from './ai-key.js';
import { quickMemo, memoPage, openCount as memoOpen } from './memo.js';
import { taskBoxHtml, wireTaskBox, runningJobs, progress, progressBar, toggleTask, jobItemRow } from './tasks.js';
import { payInfo, isOverdue, rowHint, moneyBoxHtml, wireMoneyBox, dunningSettingsHtml } from './payments.js';
import { validIban } from './qr.js';
import {
  LAYOUT_DEFAULTS, OLD_PREFIXES, docTitle, shortTitle, round2, unitLabel, numberPrefix, docFileName, numberItems, esc, uid, eur, fmtDate, fmtDateTime, today, addDays, calcTotals, parseNum, hasEk, sellPrice, markupFrom, normMarkup, hasHours, laborRate, laborPrice, calcActive, calcPrice, UNITS, KINDS, STATUS, debounce, download, safeFile, fmtNum, searchCustomers,
} from './util.js';

const app = document.getElementById('app');

// Darstellung: auto / hell / dunkel (pro Gerät)
const getTheme = () => {
  try { return localStorage.getItem('theme') || 'auto'; } catch { return 'auto'; }
};
function applyTheme(t = getTheme()) {
  if (t === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
  const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#12161c' : '#1f4e79');
}
function setTheme(t) {
  try { localStorage.setItem('theme', t); } catch {}
  applyTheme(t);
}
const isDark = () => getTheme() === 'dark' || (getTheme() === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
applyTheme();

// Umsatzsteuersätze je Firma einstellbar (z. B. "19; 7; 0")
function vatRates(c, current) {
  const list = String(c?.vatRates ?? '19; 7; 0')
    .split(/[;\s]+/)
    .map((x) => parseNum(x))
    .filter((x) => Number.isFinite(x) && x >= 0);
  const uniq = [...new Set(list.length ? list : [19, 7, 0])];
  if (current !== undefined && current !== '' && !uniq.includes(Number(current))) uniq.push(Number(current));
  return uniq;
}

// Standardtexte: einzeln ein-/ausschaltbar
const textOn = (c, key) => c?.textsOn?.[key] !== false;
// Auf welchen Belegarten ein Standardtext erscheint
const TEXT_KIND_DEFAULTS = { paymentTerms: ['rechnung'], outro: ['angebot', 'auftrag', 'rechnung'], privateNotice: ['rechnung'], extraText: ['angebot', 'auftrag', 'rechnung'] };
const textForKind = (c, key, kind) => {
  if (!textOn(c, key)) return false;
  const v = c?.textsKinds?.[key]?.[kind];
  return v === undefined ? TEXT_KIND_DEFAULTS[key]?.includes(kind) ?? true : !!v;
};
let companyId = localStorage.getItem('companyId') || '';

// ---------- Hilfen ----------
const company = () => db.get(companyId);
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const go = (hash) => (location.hash = hash);

function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => (t.classList.remove('show'), setTimeout(() => t.remove(), 300)), 3500);
}

// Nummer richtet sich nach dem Jahr des Belegdatums: eine Rechnung mit Datum
// im Jahr 2027 bekommt 2701, 2702 … – auch wenn sie schon 2026 erstellt wird.
function nextNumber(kind, c, date) {
  const dt = date ? new Date(String(date).slice(0, 10) + 'T12:00:00') : new Date();
  const when = Number.isNaN(dt.getTime()) ? new Date() : dt;
  const { prefix, digits } = numberPrefix(kind, c, when);
  const cfg = c.numbering?.[kind] || {};
  const startApplies = !cfg.startYear || Number(cfg.startYear) === when.getFullYear();
  let max = startApplies ? Number(cfg.start || 1) - 1 : 0;
  for (const d of db.allRaw()) {
    if (d.type !== 'doc' || d.companyId !== c.id || !d.number) continue;
    if ((d.isStorno ? 'storno' : d.kind) !== kind) continue;
    // auch alte Nummern wie A2601 / AB2601 berücksichtigen
    const num = d.number.startsWith(prefix) ? d.number : d.number.replace(/^[A-Za-z]+-?/, '');
    if (!num.startsWith(prefix)) continue;
    const rest = num.slice(prefix.length);
    if (!/^\d+$/.test(rest)) continue;
    const n = parseInt(rest, 10);
    if (n > max) max = n;
  }
  return prefix + String(max + 1).padStart(digits, '0');
}

// Zwischenablage für Positionen (pro Gerät): Kopieren in einem Beleg,
// Einfügen in einem anderen oder als Vorlage
const CLIP = 'crmItemClip';
const clipGet = () => {
  try { return JSON.parse(localStorage.getItem(CLIP) || '[]'); } catch { return []; }
};
const clipSet = (items) => {
  try { localStorage.setItem(CLIP, JSON.stringify(items.map((x) => structuredClone(x)))); } catch {}
};
const clipItems = () => clipGet().map((x) => ({ ...x, id: uid() }));
const clipLabel = () => {
  const n = clipGet().filter((x) => x.type !== 'title').length;
  return n ? `+ Einfügen (${n})` : '';
};

// Kundenauswahl: „＋ Neuen Kunden anlegen …“ direkt in der Liste und als
// Knopf daneben. Öffnet ein kurzes Formular, ohne die Seite zu verlassen.
function quickCustomerSheet(onCreated, name = '') {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="sheet"><div class="bar"><h2>Neuer Kunde</h2><button type="button" class="link" data-close>Abbrechen</button></div>
    <form id="qc" class="grid">
      ${field('Name / Firma *', 'name', name, { attrs: 'required' })}
      ${field('Ansprechpartner', 'contact', '')}
      ${field('Straße, Nr.', 'street', '')}
      ${field('PLZ', 'zip', '', { attrs: 'inputmode="numeric"' })}
      ${field('Ort', 'city', '')}
      ${field('Telefon', 'phone', '', { type: 'tel' })}
      ${field('E-Mail', 'email', '', { type: 'email' })}
      <div class="full actions"><button class="btn primary">Kunde anlegen</button></div>
    </form><p class="muted small">Weitere Angaben kannst du später unter Kunden ergänzen.</p></div>`;
  document.body.appendChild(ov);
  const close = () => ov.remove();
  $('[data-close]', ov).onclick = close;
  ov.addEventListener('click', (e) => e.target === ov && close());
  $('[name=name]', ov).focus();
  $('#qc', ov).onsubmit = async (e) => {
    e.preventDefault();
    const data = formData(e.target);
    const k = await db.put({ id: uid(), type: 'customer', companyId, number: nextCustomerNumber(company()), country: 'DE', ...data, name: data.name.trim() });
    close();
    toast('Kunde angelegt');
    onCreated(k);
  };
}

const NEW_CUST = '__neu';
const newCustOption = `<option value="${NEW_CUST}">＋ Neuen Kunden anlegen …</option>`;

// Kunde suchen und antippen: Name, Straße, Ort, PLZ, Telefon, E-Mail …
function pickCustomerSheet(customers, currentId, onPick, onNew) {
  const ov = document.createElement('div');
  ov.className = 'overlay top';
  ov.innerHTML = `<div class="sheet cust-sheet"><div class="bar"><h2>Kunde wählen</h2><button type="button" class="link" data-close>Abbrechen</button></div>
    <input class="search" id="cpQ" type="search" enterkeyhint="search" autocomplete="off" autocorrect="off" spellcheck="false" aria-label="Kunde suchen" placeholder="Name, Straße, Ort, Telefon …">
    <ul class="list" id="cpList"></ul>
    <div class="actions"><button type="button" class="btn" id="cpNew"></button></div></div>`;
  document.body.appendChild(ov);
  // Höhe an die Bildschirmtastatur anpassen, damit Treffer nicht dahinter liegen
  const vv = window.visualViewport;
  const fit = () => {
    ov.style.height = vv.height + 'px';
    ov.style.top = vv.offsetTop + 'px';
  };
  if (vv) {
    fit();
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
  }
  const close = () => {
    vv?.removeEventListener('resize', fit);
    vv?.removeEventListener('scroll', fit);
    window.removeEventListener('hashchange', close);
    ov.remove();
  };
  window.addEventListener('hashchange', close);
  const qi = $('#cpQ', ov);
  let hits = [];
  const render = () => {
    const q = qi.value.trim();
    hits = searchCustomers(customers, q);
    $('#cpList', ov).innerHTML = hits.length
      ? hits.slice(0, 100).map((k) => {
        const addr = [k.street, `${k.zip || ''} ${k.city || ''}`].map((x) => x?.trim()).filter(Boolean).join(', ');
        return `<li><a class="row ${k.id === currentId ? 'on' : ''}" href="javascript:void 0" data-cust="${esc(k.id)}">${avatar(k.name)}<div class="row-main"><b>${esc(k.name)}</b><small>${esc([addr, k.contact].filter(Boolean).join(' · ') || k.number || '')}</small></div><small class="muted">${esc(k.phone || k.mobile || '')}</small></a></li>`;
      }).join('') + (hits.length > 100 ? '<li class="empty more">Weitere Kunden: bitte Suche eingrenzen.</li>' : '')
      : `<li class="empty more">${q ? 'Kein Kunde gefunden.' : 'Noch keine Kunden angelegt.'}</li>`;
    $('#cpNew', ov).textContent = q && !hits.length ? `+ „${q}“ als neuen Kunden anlegen` : '+ Neuen Kunden anlegen';
  };
  const take = (id) => {
    close();
    onPick(id);
  };
  render();
  qi.oninput = () => {
    render();
    $('.cust-sheet', ov).scrollTop = 0;
  };
  ov.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'Enter' && e.target === qi) {
      e.preventDefault();
      if (qi.value.trim() && hits.length) take(hits[0].id);
    }
  });
  ov.addEventListener('click', (e) => {
    const row = e.target.closest('[data-cust]');
    if (row) {
      e.preventDefault();
      take(row.dataset.cust);
    } else if (e.target === ov) close();
  });
  $('[data-close]', ov).onclick = close;
  $('#cpNew', ov).onclick = () => {
    const name = hits.length ? '' : qi.value.trim();
    close();
    onNew(name);
  };
  qi.focus();
}

function wireCustomerSelect(sel, onCreated) {
  if (!sel || sel.disabled) return;
  let prev = sel.value;
  // Statt der einfachen Auswahlliste öffnet ein Feld die Kundensuche.
  // Das <select> bleibt unsichtbar im Formular und hält den gewählten Kunden.
  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = 'cust-pick';
  sel.classList.add('cust-native');
  sel.tabIndex = -1;
  sel.setAttribute('aria-hidden', 'true');
  sel.before(pick);
  const showPick = () => {
    const chosen = sel.value && sel.value !== NEW_CUST;
    pick.innerHTML = `<span>${chosen ? esc(sel.selectedOptions[0].textContent) : 'Kunde suchen …'}</span>${icon('search')}`;
    pick.classList.toggle('none', !chosen);
  };
  showPick();
  pick.onclick = () =>
    pickCustomerSheet([...sel.options].map((o) => db.get(o.value)).filter(Boolean), sel.value, (id) => {
      sel.value = id;
      sel.dispatchEvent(new Event('input', { bubbles: true }));
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      pick.focus();
    }, open);
  const open = (name) =>
    quickCustomerSheet((k) => {
      const o = document.createElement('option');
      o.value = k.id;
      o.textContent = k.name + (k.city ? ` (${k.city})` : '');
      sel.querySelector(`option[value="${NEW_CUST}"]`)?.after(o);
      sel.value = k.id;
      prev = k.id;
      showPick();
      if (onCreated) onCreated(k);
      else {
        sel.dispatchEvent(new Event('input', { bubbles: true }));
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, name);
  sel.addEventListener('input', (e) => sel.value === NEW_CUST && e.stopImmediatePropagation());
  sel.addEventListener('change', (e) => {
    if (sel.value === NEW_CUST) {
      e.stopImmediatePropagation();
      sel.value = prev;
      open();
    } else {
      prev = sel.value;
      showPick();
    }
  });
  const btn = sel.closest('label')?.querySelector('[data-newcust]');
  if (btn) btn.onclick = (e) => {
    e.preventDefault();
    open();
  };
}

function nextCustomerNumber(c) {
  const prefix = c.customerPrefix ?? 'K-';
  let max = 1000;
  for (const k of db.all('customer', (x) => x.companyId === c.id)) {
    const n = parseInt(String(k.number || '').slice(prefix.length), 10);
    if (n > max) max = n;
  }
  return prefix + (max + 1);
}

const field = (label, name, value, { type = 'text', attrs = '', full = false, hint = '' } = {}) => `
  <label class="field ${full ? 'full' : ''}"><span>${esc(label)}</span>
  ${type === 'textarea'
    ? `<textarea name="${name}" rows="3" ${attrs}>${esc(value)}</textarea>`
    : `<input type="${type}" name="${name}" value="${esc(value)}" ${attrs}>`}
  ${hint ? `<small>${hint}</small>` : ''}</label>`;

const select = (label, name, value, options, attrs = '') => `
  <label class="field"><span>${esc(label)}</span><select name="${name}" ${attrs}>
  ${options.map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
  </select></label>`;

function formData(form) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    o[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return o;
}

function customerName(id) {
  return db.get(id)?.name || '–';
}

// ---------- Rahmen ----------
const ICON_PATHS = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  kunden: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c1.8.8 3 2.6 3.5 5.2"/>',
  vorlagen: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  angebot: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M8.5 13h7M8.5 17h5"/>',
  auftrag: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 13l2 2 4-4"/>',
  rechnung: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  merkliste: '<path d="M5 3h10l4 4v14H5z"/><path d="M15 3v4h4"/><path d="M9 12h6M9 16h4"/>',
  aufgaben: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3.5 6 1.2 1.2L7 5"/><path d="m3.5 12 1.2 1.2L7 11"/><path d="m3.5 18 1.2 1.2L7 17"/>',
  monteure: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
  bericht: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
};
const icon = (k, cls = 'ic') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[k] || ''}</svg>`;
const initials = (name) =>
  String(name || '')
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || '–';
const avatarHue = (name) => [...String(name || '')].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 997, 7) % 6;
const avatar = (name) => `<span class="avatar av${avatarHue(name)}">${esc(initials(name))}</span>`;
// Seitenkopf: Titel, Firma darunter, Aktionen rechts
const pageHead = (title, actions = '', sub = company()?.name || '') =>
  `<div class="page-head"><div><h1>${esc(title)}</h1>${sub ? `<p class="sub">${esc(sub)}</p>` : ''}</div>${actions ? `<div class="head-actions">${actions}</div>` : ''}</div>`;
const searchBox = (id, value, placeholder) => `<label class="searchbox">${icon('search')}<input id="${id}" type="search" placeholder="${esc(placeholder)}" value="${esc(value)}"></label>`;

function applyColors(c = company()) {
  document.documentElement.dataset.colors = c?.uiColors === 'klassisch' ? 'klassisch' : 'farbig';
}
// Seitenleiste schmal (nur Symbole) oder breit – je Gerät gemerkt
const navCollapsed = () => {
  try { return localStorage.getItem('navCollapsed') === '1'; } catch { return false; }
};
const applyNavCollapsed = () => document.documentElement.classList.toggle('nav-collapsed', navCollapsed());
applyNavCollapsed();
function shell(content, active = '') {
  applyColors();
  const companies = db.all('company').sort((a, b) => a.name.localeCompare(b.name));
  const cur = company();
  const s = sync.getState();
  const docs = companyId ? db.all('doc', (d) => d.companyId === companyId) : [];
  const cnt = {
    kunden: companyId ? db.all('customer', (k) => k.companyId === companyId).length : 0,
    angebot: docs.filter((d) => d.kind === 'angebot' && ['Entwurf', 'Versendet'].includes(d.status)).length,
    auftrag: docs.filter((d) => d.kind === 'auftrag' && d.status !== 'Erledigt').length,
    rechnung: docs.filter((d) => d.kind === 'rechnung' && d.status === 'Versendet').length,
  };
  const overdue = docs.some((d) => isOverdue(d, cur));
  // Seitenleiste: Übersicht, Stammdaten (Kunden, Vorlagen), Verkauf (Angebote, Aufträge, Rechnungen), Einstellungen
  const nav = [
    ['#/', 'Übersicht', 'home'],
    ['Stammdaten', [
      ['#/kunden', 'Kunden', 'kunden'],
      ['#/vorlagen', 'Vorlagen', 'vorlagen'],
      ['#/monteure', 'Monteure', 'monteure'],
    ]],
    ['Verkauf', [
      ['#/belege/angebot', 'Angebote', 'angebot'],
      ['#/belege/auftrag', 'Aufträge', 'auftrag'],
      ['#/berichte', 'Regieberichte', 'bericht'],
      ['#/belege/rechnung', 'Rechnungen', 'rechnung'],
    ]],
    ['Projekte', [
      ['#/aufgaben', 'Aufgaben', 'aufgaben'],
      ['#/merkliste', 'Merkliste', 'merkliste'],
    ]],
    ['#/einstellungen', 'Einstellungen', 'settings'],
  ];
  const badge = (k) => {
    if (!cnt[k]) return '';
    const cls = k === 'kunden' ? 'plain' : k === 'rechnung' && overdue ? 'alert' : '';
    return `<span class="count ${cls}">${cnt[k]}</span>`;
  };
  const link = ([h, l, k], sub = false) => `<a href="${h}" data-k="${k}" title="${l}" class="${sub ? 'sub' : ''} ${active === k ? 'active' : ''}">${icon(k)}<span class="lbl">${l}</span></a>`;
  // Gruppen (Stammdaten, Verkauf, Projekte) einzeln ein-/ausklappbar; die Gruppe mit der offenen Seite bleibt offen
  let closed = [];
  try { closed = JSON.parse(localStorage.getItem('navClosed') || '[]'); } catch {}
  const navHtml = nav
    .map((n) => {
      if (!Array.isArray(n[1])) return link(n);
      const isOpen = !closed.includes(n[0]) || n[1].some((x) => x[2] === active);
      return `<button type="button" class="nav-group" data-grp="${esc(n[0])}" aria-expanded="${isOpen}"><span>${esc(n[0])}</span>${icon('chevron', 'ic gchev')}</button>
        <div class="nav-sub ${isOpen ? "" : "closed"}">${n[1].map((x) => link(x, true)).join('')}</div>`;
    })
    .join('');
  app.innerHTML = `
  <header class="top">
    <button class="menu-btn" id="menuBtn" aria-label="Menü öffnen" aria-expanded="false">☰</button>
    <div class="brand">${esc(cur?.name || 'Handwerk CRM')}</div>
    <button class="sync ${esc(s.status)}" title="${esc(s.message)}">${syncIcon(s.status)}</button>
  </header>
  <div class="layout">
    <nav class="side" id="sideNav">
      <div class="side-company">
        ${avatar(cur?.name || 'Handwerk CRM')}
        <div class="side-company-txt">
          <select id="companySel" aria-label="Firma wählen">
            ${companies.map((c) => `<option value="${c.id}" ${c.id === companyId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
            <option value="__new">+ Neue Firma …</option>
          </select>
          <small>${esc(cur?.city || 'Handwerk CRM')}</small>
        </div>
      </div>
      <div class="side-tools">
        <button class="collapse-btn" id="collapseBtn" title="Navigation ein-/ausklappen" aria-label="Navigation ein-/ausklappen">${navCollapsed() ? '»' : '«'}</button>
        <button class="sync ${esc(s.status)}" id="syncBtn" title="${esc(s.message)}" aria-label="Synchronisieren">${syncIcon(s.status)}</button>
        <button class="theme-btn" id="themeBtn" title="Hell / Dunkel umschalten" aria-label="Hell / Dunkel umschalten">${themeIcon()}</button>
      </div>
      ${navHtml}
    </nav>
    <div class="nav-backdrop" id="navBackdrop"></div>
    <main>${content}</main>
  </div>`;
  const setNav = (open) => {
    document.body.classList.toggle('nav-open', open);
    $('#menuBtn').setAttribute('aria-expanded', String(open));
  };
  setNav(false);
  $('#menuBtn').onclick = () => setNav(!document.body.classList.contains('nav-open'));
  $('#navBackdrop').onclick = () => setNav(false);
  $('#collapseBtn').onclick = () => {
    const v = !navCollapsed();
    try { localStorage.setItem('navCollapsed', v ? '1' : ''); } catch {}
    applyNavCollapsed();
    $('#collapseBtn').textContent = v ? '»' : '«';
  };
  $$('.nav-group[data-grp]').forEach((b) => (b.onclick = () => {
    const sub = b.nextElementSibling;
    const open = sub.classList.contains('closed');
    sub.classList.toggle('closed', !open);
    b.setAttribute('aria-expanded', String(open));
    let list = [];
    try { list = JSON.parse(localStorage.getItem('navClosed') || '[]'); } catch {}
    list = list.filter((g) => g !== b.dataset.grp);
    if (!open) list.push(b.dataset.grp);
    try { localStorage.setItem('navClosed', JSON.stringify(list)); } catch {}
  }));
  $('#sideNav').onclick = (e) => e.target.closest('a') && setNav(false);
  $('#companySel').onchange = (e) => {
    if (e.target.value === '__new') return go('#/firma/neu');
    companyId = e.target.value;
    localStorage.setItem('companyId', companyId);
    route();
  };
  $('#themeBtn').onclick = (e) => {
    setTheme(isDark() ? 'light' : 'dark');
    e.currentTarget.innerHTML = themeIcon();
  };
  $$('.sync').forEach((b) => (b.onclick = () => (sync.isConnected() ? sync.sync() : go('#/einstellungen'))));
}

// Sync-Symbol: große Wolke im Hintergrund, davor grüner Haken (synchronisiert), rotes X (nicht möglich) oder Pfeile (läuft)
function syncIcon(status) {
  const mark = {
    ok: '<circle cx="17" cy="17" r="6.2" fill="#16a34a"/><path d="m14.2 17.1 2 2 3.8-4" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    fehler: '<circle cx="17" cy="17" r="6.2" fill="#dc2626"/><path d="m14.6 14.6 4.8 4.8m0-4.8-4.8 4.8" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/>',
    'läuft': '<circle cx="17" cy="17" r="6.2" fill="#2563eb"/><g class="spin"><path d="M14.3 17a2.7 2.7 0 0 1 4.6-1.9" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/><path d="m19.3 13.6-.2 1.8-1.8-.3" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M19.7 17a2.7 2.7 0 0 1-4.6 1.9" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/></g>',
  };
  mark.offline = mark.fehler;
  mark.aus = mark.fehler;
  return `<svg class="sync-ic" viewBox="0 0 24 24" aria-hidden="true"><path class="cloud" d="M7 19h10.5a4.5 4.5 0 0 0 .9-8.9A6 6 0 0 0 6.6 9.2 5 5 0 0 0 7 19z"/>${mark[status] || ''}</svg>`;
}
// Hell/Dunkel: lila Mond (zu Dunkel wechseln) bzw. gelbe Sonne (zu Hell wechseln)
function themeIcon() {
  return isDark()
    ? '<svg class="theme-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.6" fill="#facc15"/><g stroke="#f59e0b" stroke-width="2" stroke-linecap="round"><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></g></svg>'
    : '<svg class="theme-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14.6A8.5 8.5 0 1 1 9.4 3.5a7 7 0 0 0 11.1 11.1z" fill="#8b5cf6"/></svg>';
}

// ---------- Übersicht ----------
function viewHome() {
  const c = company();
  const docs = db.all('doc', (d) => d.companyId === companyId);
  const ueberfaellig = docs.filter((d) => isOverdue(d, c));
  const angebote = docs.filter((d) => d.kind === 'angebot' && ['Entwurf', 'Versendet'].includes(d.status));
  const auftraege = docs.filter((d) => d.kind === 'auftrag' && d.status !== 'Erledigt');
  const sum = (arr) => arr.reduce((s, d) => s + calcTotals(d, c).gross, 0);
  const recent = [...docs].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 20);
  shell(`
  ${pageHead('Übersicht')}
  <div class="tiles tiles6">
    <a class="tile" data-k="angebot" href="#/beleg/neu/angebot">${icon('angebot')}<span>+ Neues Angebot</span></a>
    <a class="tile" data-k="kunden" href="#/kunde/neu">${icon('kunden')}<span>+ Neuer Kunde</span></a>
    <a class="tile" data-k="auftrag" href="#/beleg/neu/auftrag">${icon('auftrag')}<span>+ Neuer Auftrag</span></a>
    <a class="tile" data-k="bericht" href="#/bericht/neu">${icon('bericht')}<span>Regiebericht</span></a>
    <a class="tile" data-k="rechnung" href="#/beleg/neu/rechnung">${icon('rechnung')}<span>+ Neue Rechnung</span></a>
    <button type="button" class="tile tile-memo" data-k="merkliste" id="memoQuick">${icon('merkliste')}<span>Notiz / Bestellung${memoOpen(companyId) ? `<small>${memoOpen(companyId)} offen</small>` : ''}</span></button>
  </div>
  <h2 class="sec">Zuletzt bearbeitet</h2>
  ${docList(recent)}
  <div class="cards stats3">
    <a class="stat ${ueberfaellig.length ? 'warn' : ''}" data-k="ueberfaellig" href="#/belege/rechnung?f=ueberfaellig"><span>Überfällig</span><b>${eur(ueberfaellig.reduce((s, d) => s + payInfo(d, c).open, 0))}</b><small>${ueberfaellig.length} ${ueberfaellig.length === 1 ? 'Rechnung' : 'Rechnungen'}</small></a>
    <a class="stat" data-k="angebot" href="#/belege/angebot?f=offen"><span>Offene Angebote</span><b>${eur(sum(angebote))}</b><small>${angebote.length} ${angebote.length === 1 ? 'Angebot' : 'Angebote'}</small></a>
    <a class="stat" data-k="auftrag" href="#/belege/auftrag"><span>Laufende Aufträge</span><b>${eur(sum(auftraege))}</b><small>${auftraege.length} ${auftraege.length === 1 ? 'Auftrag' : 'Aufträge'}</small></a>
  </div>
  ${jobsCard()}`, 'home');
  $('#memoQuick').onclick = () => quickMemo({ companyId, toast, onSaved: () => viewHome() });
}

// ---------- Aufgaben ----------
const jobName = (d) => `Auftrag${d.number ? ' ' + d.number : ''} · ${d.customerSnapshot?.name || customerName(d.customerId) || 'ohne Kunde'}`;
function jobsCard() {
  const jobs = runningJobs(companyId);
  if (!jobs.length) return '';
  const withTasks = jobs.filter((j) => j.items.length);
  const open = withTasks.reduce((s, j) => s + progress(j.items).open, 0);
  const rows = jobs.slice(0, 6).map((j) => {
    const p = progress(j.items);
    return `<a class="tk-job" href="#/aufgaben"><div class="hb-lbl"><span>${esc(jobName(j.d))}</span><b>${p.n ? `${p.done}/${p.n} · ${p.pct} %` : '<span class="muted">keine Aufgaben</span>'}</b></div>${progressBar(p)}</a>`;
  }).join('');
  return `<section class="dash-card"><div class="dc-head"><h3>Laufende Aufträge · ${open} offene ${open === 1 ? 'Aufgabe' : 'Aufgaben'}</h3><a class="link" href="#/aufgaben">Alle Aufgaben →</a></div>
    <div class="hbars">${rows}</div>${jobs.length > 6 ? `<p class="muted"><small>und ${jobs.length - 6} weitere</small></p>` : ''}</section>`;
}

function viewMemos() {
  memoPage({ companyId, shell, pageHead, toast, rerender: () => {
    const y = scrollY;
    viewMemos();
    scrollTo(0, y);
  } });
}

function viewTasks() {
  const only = sessionStorage.getItem('tkOnly') !== 'alle';
  const jobs = runningJobs(companyId);
  const shown = only ? jobs.filter((j) => progress(j.items).open) : jobs;
  const total = jobs.reduce((s, j) => s + progress(j.items).open, 0);
  shell(`
  ${pageHead('Aufgaben', '', `${total} offene ${total === 1 ? 'Aufgabe' : 'Aufgaben'} in ${jobs.length} laufenden ${jobs.length === 1 ? 'Auftrag' : 'Aufträgen'}`)}
  <p class="muted">Aufgaben gehören immer zu einem Auftrag. Anlegen und mit KI vorschlagen lassen kannst du sie im Auftrag selbst. Hier hakst du sie schnell ab.</p>
  <div class="toolbar"><div class="segs"><button type="button" class="seg ${only ? 'on' : ''}" data-tk-f="offen">Mit offenen Aufgaben</button><button type="button" class="seg ${only ? '' : 'on'}" data-tk-f="alle">Alle laufenden Aufträge</button></div></div>
  ${shown.length ? shown.map((j) => {
    const p = progress(j.items);
    return `<section class="group tk-group" data-doc="${j.d.id}">
      <div class="group-head"><div class="gh-date"><b>${esc(jobName(j.d))}</b>${j.d.subject ? `<small>${esc(j.d.subject.split('\n')[0])}</small>` : ''}</div>
        <div class="gh-pills"><span class="pill">${p.n ? `${p.done} von ${p.n} · ${p.pct} %` : 'keine Aufgaben'}</span><a class="link" href="#/beleg/${j.d.id}">Auftrag öffnen</a></div></div>
      ${p.n ? progressBar(p) : ''}
      ${p.n ? `<ul class="tk-list">${j.items.map((t) => jobItemRow(t, false)).join('')}</ul>` : `<p class="muted tk-empty">Noch keine Aufgaben. <a href="#/beleg/${j.d.id}">Im Auftrag anlegen oder mit KI vorschlagen lassen →</a></p>`}
    </section>`;
  }).join('') : `<p class="empty">${jobs.length ? 'Alles erledigt. 👍' : 'Keine laufenden Aufträge.'}</p>`}
  `, 'aufgaben');
  $$('[data-tk-f]').forEach((b) => (b.onclick = () => {
    sessionStorage.setItem('tkOnly', b.dataset.tkF);
    viewTasks();
  }));
  $$('.tk-group [data-tk-done]').forEach((cb) => (cb.onchange = async () => {
    const docId = cb.closest('[data-doc]').dataset.doc;
    await toggleTask(docId, cb.closest('[data-tid]').dataset.tid, cb.checked);
    const y = scrollY;
    viewTasks();
    scrollTo(0, y);
  }));
}

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
function docRow(d, c) {
  const overdue = isOverdue(d, c);
  const hint = rowHint(d, c);
  const cust = d.customerSnapshot?.name || customerName(d.customerId);
  return `<li><a class="row" href="#/beleg/${d.id}">
    <span class="row-ic" data-k="${d.kind}">${icon(d.kind)}</span>
    ${avatar(cust === '–' ? '' : cust)}
    <div class="row-main"><b>${esc(cust === '–' ? 'Ohne Kunde' : cust)}</b>
      <small>${esc(shortTitle(d))} ${esc(d.number || '(Entwurf)')}${hint.letter ? ' · ' + esc(hint.letter) : ''}${d.subject ? ' · ' + esc(d.subject.split('\n')[0]) : ''}</small></div>
    <span class="badge ${overdue ? 'warn' : esc(d.status)}">${overdue ? 'überfällig' : esc(d.status)}</span>
    <span class="amount-box"><b class="amount">${eur(calcTotals(d, c).gross)}</b>${hint.note ? `<small>${hint.note}</small>` : ''}</span>${icon('chevron', 'chev')}
  </a></li>`;
}
// Belegliste, optional nach Monaten gruppiert (wie Karten mit Kopfzeile)
function docList(docs, { group = false } = {}) {
  if (!docs.length) return '<p class="empty">Keine Belege gefunden.</p>';
  const c = company();
  if (!group) return `<ul class="list">${docs.map((d) => docRow(d, c)).join('')}</ul>`;
  const groups = new Map();
  for (const d of docs) {
    const key = (d.date || '').slice(0, 7) || 'ohne';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(d);
  }
  return [...groups]
    .map(([key, arr]) => {
      const [y, m] = key.split('-');
      const sum = arr.reduce((s, d) => s + calcTotals(d, c).gross, 0);
      return `<section class="group">
      <div class="group-head"><div class="gh-date">${key === 'ohne' ? '–' : `<b>${MONTHS[Number(m) - 1]}</b><small>${y}</small>`}</div>
        <div class="gh-pills"><span class="pill">${arr.length} ${arr.length === 1 ? 'Beleg' : 'Belege'}</span><span class="pill"><b>${eur(sum)}</b></span></div></div>
      <ul class="list flat">${arr.map((d) => docRow(d, c)).join('')}</ul></section>`;
    })
    .join('');
}

// ---------- Kunden ----------
function viewCustomers() {
  const q = sessionStorage.getItem('custQ') || '';
  const list = searchCustomers(db.all('customer', (k) => k.companyId === companyId), q);
  shell(`
  ${pageHead('Kunden', '<a class="btn primary" href="#/kunde/neu">+ Neuer Kunde</a>')}
  <div class="toolbar"><span></span>${searchBox('q', q, 'Name, Straße, Ort, Telefon …')}</div>
  ${list.length ? `<ul class="list">${list.map((k) => `<li><a class="row" href="#/kunde/${k.id}">${avatar(k.name)}<div class="row-main"><b>${esc(k.name)}</b><small>${esc([k.number, `${k.zip || ''} ${k.city || ''}`].filter((x) => x?.trim()).join(' · '))}</small></div><small class="muted">${esc(k.phone || k.mobile || '')}</small>${icon('chevron', 'chev')}</a></li>`).join('')}</ul>` : '<p class="empty">Keine Kunden gefunden.</p>'}
  `, 'kunden');
  const qi = $('#q');
  qi.oninput = debounce(() => {
    sessionStorage.setItem('custQ', qi.value);
    viewCustomers();
    const n = $('#q');
    n.focus();
    n.setSelectionRange(n.value.length, n.value.length);
  }, 250);
}

function viewCustomer(id) {
  const isNew = id === 'neu';
  const c = company();
  const k = isNew ? { id: uid(), type: 'customer', companyId, number: nextCustomerNumber(c), country: 'DE' } : db.get(id);
  if (!k) return go('#/kunden');
  const notes = isNew ? [] : db.all('note', (n) => n.customerId === k.id).sort((a, b) => b.createdAt - a.createdAt);
  const docs = isNew ? [] : db.all('doc', (d) => d.customerId === k.id).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  shell(`
  <div class="bar"><h1>${isNew ? 'Neuer Kunde' : esc(k.name)}</h1>
    ${isNew ? '' : `<div class="actions"><a class="btn" href="#/beleg/neu/angebot?kunde=${k.id}">+ Angebot</a><a class="btn" href="#/beleg/neu/auftrag?kunde=${k.id}">+ Auftrag</a><a class="btn" href="#/beleg/neu/rechnung?kunde=${k.id}">+ Rechnung</a></div>`}
  </div>
  <form id="f" class="grid">
    ${field('Kundennummer', 'number', k.number)}
    ${field('Name / Firma *', 'name', k.name, { attrs: 'required' })}
    ${field('Ansprechpartner', 'contact', k.contact)}
    ${field('Straße, Nr.', 'street', k.street)}
    ${field('Adresszusatz', 'street2', k.street2)}
    ${field('PLZ', 'zip', k.zip)}
    ${field('Ort', 'city', k.city)}
    ${field('Land (ISO)', 'country', k.country || 'DE', { attrs: 'maxlength="2"' })}
    ${field('Telefon', 'phone', k.phone, { type: 'tel' })}
    ${field('Mobil', 'mobile', k.mobile, { type: 'tel' })}
    ${field('E-Mail', 'email', k.email, { type: 'email' })}
    ${field('USt-IdNr.', 'vatId', k.vatId, { hint: 'für Firmenkunden / §13b' })}
    ${field('Leitweg-ID', 'leitwegId', k.leitwegId, { hint: 'nur bei öffentlichen Auftraggebern' })}
    ${field('Info', 'info', k.info, { type: 'textarea', full: true })}
    <div class="full actions"><button class="btn primary">Speichern</button>
    ${isNew ? '' : '<button type="button" class="btn danger" id="del">Löschen</button>'}</div>
  </form>
  ${isNew ? '' : `
  <h2>Notizen</h2>
  <form id="nf" class="note-form"><textarea name="text" rows="2" placeholder="Neue Notiz, z. B. Telefonat, Aufmaß, Termin …"></textarea><button class="btn primary">Hinzufügen</button></form>
  <ul class="notes">${notes.map((n) => `<li><small>${fmtDateTime(n.createdAt)}</small><button class="link" data-del-note="${n.id}">entfernen</button><p>${esc(n.text).replace(/\n/g, '<br>')}</p></li>`).join('') || '<p class="empty">Noch keine Notizen.</p>'}</ul>
  <h2>Belege</h2>${docList(docs)}`}
  `, 'kunden');

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const data = formData(e.target);
    const saved = await db.put({ ...k, ...data, country: (data.country || 'DE').toUpperCase() });
    toast('Kunde gespeichert');
    if (isNew) go('#/kunde/' + saved.id);
  };
  if (!isNew) {
    $('#del').onclick = async () => {
      if (docs.length) return toast('Kunde hat Belege und kann nicht gelöscht werden.', 'err');
      if (!confirm('Kunde wirklich löschen?')) return;
      await db.remove(k.id);
      go('#/kunden');
    };
    $('#nf').onsubmit = async (e) => {
      e.preventDefault();
      const text = e.target.text.value.trim();
      if (!text) return;
      await db.put({ type: 'note', companyId, customerId: k.id, text, createdAt: Date.now() });
      viewCustomer(k.id);
    };
    $$('[data-del-note]').forEach((b) => (b.onclick = async () => {
      if (confirm('Notiz entfernen?')) {
        await db.remove(b.dataset.delNote);
        viewCustomer(k.id);
      }
    }));
  }
}

// ---------- Belege ----------
function viewDocs(kind, params) {
  const c = company();
  const f = params.get('f') || '';
  const q = (sessionStorage.getItem('docQ' + kind) || '').toLowerCase();
  const all = db.all('doc', (d) => d.companyId === companyId && d.kind === kind);
  const chips = {
    angebot: [['', 'Alle'], ['entwurf', 'Entwürfe', (d) => d.status === 'Entwurf'], ['offen', 'Offen', (d) => d.status === 'Versendet'], ['angenommen', 'Angenommen', (d) => d.status === 'Angenommen'], ['abgelehnt', 'Abgelehnt', (d) => d.status === 'Abgelehnt']],
    auftrag: [['', 'Alle'], ['offen', 'Offen', (d) => d.status === 'Offen'], ['inarbeit', 'In Arbeit', (d) => d.status === 'In Arbeit'], ['erledigt', 'Erledigt', (d) => d.status === 'Erledigt']],
    rechnung: [['', 'Alle'], ['entwurf', 'Entwürfe', (d) => d.status === 'Entwurf'], ['offen', 'Offen', (d) => d.status === 'Versendet'], ['ueberfaellig', 'Überfällig', (d) => isOverdue(d, c)], ['bezahlt', 'Bezahlt', (d) => d.status === 'Bezahlt'], ['storniert', 'Storniert', (d) => d.status === 'Storniert' || d.isStorno]],
  }[kind];
  const pred = chips.find((x) => x[0] === f)?.[2];
  let list = pred ? all.filter(pred) : all;
  const chipHtml = `<div class="segs">${chips
    .map(([k, l, p]) => {
      const n = p ? all.filter(p).length : 0;
      return `<a class="seg ${k === f ? 'on' : ''}" href="#/belege/${kind}${k ? '?f=' + k : ''}">${l}${n && k !== 'bezahlt' && k !== 'erledigt' && k !== 'angenommen' ? ` <span class="count ${k === 'ueberfaellig' ? 'alert' : ''}">${n}</span>` : ''}</a>`;
    })
    .join('')}</div>`;
  if (q) list = list.filter((d) => [d.number, d.subject, customerName(d.customerId), d.status].join(' ').toLowerCase().includes(q));
  list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.number || '').localeCompare(a.number || ''));
  shell(`
  ${pageHead(KINDS[kind].plural, `<a class="btn primary" href="#/beleg/neu/${kind}">+ ${KINDS[kind].label}</a>`)}
  <div class="toolbar">${chipHtml}${searchBox('q', q, 'Kunde, Nummer, Betreff …')}</div>
  ${docList(list, { group: true })}
  <p class="sum">Summe: <b>${eur(list.reduce((s, d) => s + calcTotals(d, c).gross, 0))}</b>${kind === 'rechnung' ? ` · davon offen: <b>${eur(list.reduce((s, d) => s + payInfo(d, c).open, 0))}</b>` : ''}</p>`, kind);
  const qi = $('#q');
  qi.oninput = debounce(() => {
    sessionStorage.setItem('docQ' + kind, qi.value);
    viewDocs(kind, params);
    const n = $('#q');
    n.focus();
    n.setSelectionRange(n.value.length, n.value.length);
  }, 250);
}

function newDoc(kind, fields = {}) {
  const c = company();
  const date = today();
  const d = {
    id: uid(),
    type: 'doc',
    kind,
    companyId,
    date,
    status: STATUS[kind][0],
    items: [],
    intro: textOn(c, kind + 'Intro') ? c.texts?.[kind + 'Intro'] ?? defaultIntro(kind) : '',
    outro: textForKind(c, 'outro', kind) ? c.texts?.outro ?? 'Mit freundlichen Grüßen' : '',
    ...fields,
  };
  if (kind === 'angebot') d.validUntil = addDays(date, c.offerValidDays || 30);
  if (kind === 'rechnung') {
    d.dueDate = addDays(date, c.paymentDays ?? 14);
    d.serviceDate = d.serviceDate || date;
    d.paymentTerms = paymentText(c, d.dueDate, 'rechnung');
  } else {
    d.number = nextNumber(kind, c, date);
    d.paymentTerms = paymentText(c, null, kind);
  }
  return d;
}

const defaultIntro = (kind) =>
  ({
    angebot: 'Sehr geehrte Damen und Herren,\nvielen Dank für Ihre Anfrage. Gerne bieten wir Ihnen folgende Leistungen an:',
    auftrag: 'Sehr geehrte Damen und Herren,\nvielen Dank für Ihren Auftrag, den wir hiermit wie folgt bestätigen:',
    rechnung: 'Sehr geehrte Damen und Herren,\nfür die ausgeführten Arbeiten berechnen wir Ihnen:',
  })[kind];

// {FAELLIG} = Datum (nur Rechnung), {ZIEL} = "14 Tage"; auf Angebot/Auftrag wird
// "bis zum {FAELLIG}" zu "innerhalb von 14 Tagen nach Rechnungsdatum"
function paymentText(c, due, kind = 'rechnung') {
  if (!textForKind(c, 'paymentTerms', kind)) return '';
  const days = c.paymentDays ?? 14;
  let t = c.texts?.paymentTerms || 'Bitte überweisen Sie den Rechnungsbetrag bis zum {FAELLIG} ohne Abzug auf unser Konto.';
  t = t.replace(/\{ZIEL\}/g, `${days} Tage`);
  if (due) return t.replace(/\{FAELLIG\}/g, fmtDate(due));
  return t.replace(/bis (zum|spätestens) \{FAELLIG\}/g, `innerhalb von ${days} Tagen nach Rechnungsdatum`).replace(/\{FAELLIG\}/g, `${days} Tage nach Rechnungsdatum`);
}

// ---------- Abschläge ----------
const relatedAbschlaege = (src) =>
  db.all('doc', (x) => x.kind === 'rechnung' && x.invoiceType === 'abschlag' && x.sourceId === src.id && x.status !== 'Storniert')
    .sort((a, b) => (a.abschlagNo || 0) - (b.abschlagNo || 0));

function abschlagCandidates(d) {
  const used = new Set(
    db.all('doc', (x) => x.id !== d.id && x.invoiceType === 'schluss' && x.status !== 'Storniert').flatMap((x) => (x.deductions || []).map((y) => y.id))
  );
  return db
    .all('doc', (x) => x.kind === 'rechnung' && x.invoiceType === 'abschlag' && x.locked && x.status !== 'Storniert' && x.customerId === d.customerId && x.companyId === d.companyId && !used.has(x.id))
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
}

function deductionOf(x) {
  const t = calcTotals(x, x.companySnapshot || company());
  return { id: x.id, number: x.number, date: x.date, title: docTitle(x), net: t.net, tax: t.tax, gross: t.gross };
}

function abschlagOverview(d) {
  const ab = relatedAbschlaege(d);
  if (!ab.length) return '';
  const c = company();
  const total = calcTotals(d, c).net;
  const sum = round2(ab.reduce((s, x) => s + calcTotals(x, c).net, 0));
  return `<h2>Abschlagsrechnungen</h2><ul class="list">${ab
    .map((x) => `<li><a href="#/beleg/${x.id}"><div><b>${esc(shortTitle(x))}</b> · ${esc(x.number || 'Entwurf')}<br><small>${fmtDate(x.date)} · ${esc(x.status)}</small></div><div class="right"><b>${eur(calcTotals(x, c).net)}</b><br><small>netto</small></div></a></li>`)
    .join('')}</ul><p class="sum">Abgerechnet: <b>${eur(sum)}</b> von ${eur(total)} netto (${total ? fmtNum(Math.round((sum / total) * 1000) / 10) : 0} %)</p>`;
}

// Belegkette: Angebot -> Auftrag -> Rechnung
function flowHtml(d) {
  const chain = [];
  let cur = d;
  const seen = new Set();
  while (cur?.sourceId && !seen.has(cur.sourceId)) {
    seen.add(cur.sourceId);
    cur = db.get(cur.sourceId);
    if (cur) chain.unshift(cur);
  }
  chain.push(d);
  let next = d;
  for (;;) {
    const n = db.all('doc', (x) => x.sourceId === next.id && !x.isCreditNote && x.invoiceType !== 'abschlag' && !String(x.subject || '').startsWith('Storno'))[0];
    if (!n || seen.has(n.id)) break;
    seen.add(n.id);
    chain.push(n);
    next = n;
  }
  if (chain.length < 2) return '';
  return `<div class="flow">${chain
    .map((x) => (x.id === d.id ? `<span class="cur">${esc(shortTitle(x))} ${esc(x.number || 'Entwurf')}</span>` : `<a href="#/beleg/${x.id}">${esc(shortTitle(x))} ${esc(x.number || 'Entwurf')}</a>`))
    .join(' → ')}</div>`;
}

function convert(src, kind) {
  return newDoc(kind, {
    customerId: src.customerId,
    subject: src.subject,
    items: structuredClone(src.items || []).map((i) => ({ ...i, id: uid() })),
    taxMode: src.taxMode,
    orderReference: src.orderReference,
    sourceId: src.id,
    sourceNumber: src.number,
  });
}

// Entwürfe: Zahlungsbedingungen/Schlusstext an die aktuellen Einstellungen angleichen,
// solange sie nicht im Beleg von Hand geändert wurden
function stdTextsFor(d, c) {
  return {
    paymentTerms: d.kind === 'rechnung' ? paymentText(c, d.dueDate, 'rechnung') : paymentText(c, null, d.kind),
    outro: textForKind(c, 'outro', d.kind) ? c.texts?.outro ?? 'Mit freundlichen Grüßen' : '',
  };
}
function refreshStdTexts(d, c) {
  if (d.locked || d.isCreditNote || d.isStorno) return;
  const want = stdTextsFor(d, c);
  const auto = d.autoTexts;
  for (const k of Object.keys(want)) {
    const cur = d[k] || '';
    const legacyStd = !auto && (k === 'outro' ? [c.texts?.outro, 'Mit freundlichen Grüßen'].includes(cur) : false);
    if (auto ? cur === (auto[k] || '') : !cur || legacyStd) d[k] = want[k];
  }
  d.autoTexts = want;
}

async function viewDoc(id, params, kindForNew) {
  let c = company();
  let d;
  if (id === 'neu') {
    d = newDoc(kindForNew, { customerId: params.get('kunde') || '' });
  } else {
    d = db.get(id);
    if (!d) return go('#/');
    if (d.companyId !== companyId) {
      companyId = d.companyId;
      localStorage.setItem('companyId', companyId);
      c = company();
    }
  }
  refreshStdTexts(d, c);
  if (d.kind === 'rechnung' && !d.locked && d.payQr === undefined) d.payQr = !!c.payQr;
  const isNew = id === 'neu';
  const locked = !!d.locked;
  const customers = db.all('customer', (k) => k.companyId === companyId).sort((a, b) => a.name.localeCompare(b.name));
  const kind = KINDS[d.kind];
  const dis = locked ? 'disabled' : '';
  const reverseAllowed = !c.smallBusiness;

  shell(`
  <div class="doc-layout ${previewOpen() ? 'pv-on' : ''}"><div class="editor">
  <div class="bar"><h1>${d.isCreditNote ? 'Storno' : esc(docTitle(d))} ${d.number ? 'Nr. ' + esc(d.number) : '(Entwurf)'}</h1>
    <span><span class="badge ${esc(d.status)}" id="docStatus">${esc(d.status)}</span>${locked ? ' <span class="badge einv">✓ E-Rechnung (ZUGFeRD)</span>' : ''}</span></div>
  ${flowHtml(d)}
  ${locked ? `<p class="info">Diese Rechnung ist abgeschlossen und kann nicht mehr geändert werden (GoBD). Für Korrekturen bitte stornieren.</p>` : ''}
  ${moneyBoxHtml(d, c)}
  <form id="f" class="grid">
    <label class="field"><span>Kunde *</span><select name="customerId" ${dis} required>
      <option value="">– bitte wählen –</option>${locked ? '' : newCustOption}
      ${customers.map((k) => `<option value="${k.id}" ${k.id === d.customerId ? 'selected' : ''}>${esc(k.name)}${k.city ? ' (' + esc(k.city) + ')' : ''}</option>`).join('')}
    </select>${locked ? '' : '<small><button type="button" class="link" data-newcust>+ neuen Kunden anlegen</button></small>'}</label>
    ${field('Datum', 'date', d.date, { type: 'date', attrs: dis, hint: d.kind === 'rechnung' && !locked ? `Nummer beim Abschließen: <b id="nrHint">${esc(nextNumber(d.isStorno ? 'storno' : 'rechnung', c, d.date))}</b>` : '' })}
    ${d.kind === 'angebot' ? field('Gültig bis', 'validUntil', d.validUntil, { type: 'date', attrs: dis }) : ''}
    ${d.kind !== 'angebot' ? select('Leistung', 'serviceMode', d.serviceMode || 'date', [{ value: 'date', label: 'Leistungsdatum' }, { value: 'period', label: 'Leistungszeitraum' }], dis + ' id="serviceMode"') : ''}
    ${d.kind !== 'angebot' ? `<span class="svc-date" ${d.serviceMode === 'period' ? 'hidden' : ''}>${field('Leistungsdatum', 'serviceDate', d.serviceDate, { type: 'date', attrs: dis })}</span>
      <span class="svc-period" ${d.serviceMode === 'period' ? '' : 'hidden'}>${field('Leistung von', 'serviceFrom', d.serviceFrom, { type: 'date', attrs: dis })}</span>
      <span class="svc-period" ${d.serviceMode === 'period' ? '' : 'hidden'}>${field('Leistung bis', 'serviceTo', d.serviceTo, { type: 'date', attrs: dis })}</span>` : ''}
    ${d.kind === 'rechnung' ? field('Fällig am', 'dueDate', d.dueDate, { type: 'date', attrs: dis }) : ''}
    ${select('Status', 'status', d.status, STATUS[d.kind].map((s) => ({ value: s, label: s })))}
    ${field('Betreff / Bauvorhaben (mehrzeilig möglich)', 'subject', d.subject, { type: 'textarea', full: true, attrs: dis })}
    ${field('Bestellnummer des Kunden', 'orderReference', d.orderReference, { attrs: dis })}
    ${reverseAllowed ? select('Umsatzsteuer', 'taxMode', d.taxMode || 'normal', [{ value: 'normal', label: 'normal' }, { value: 'reverse', label: '§13b – Kunde schuldet USt (Bauleistung)' }], dis) : '<p class="muted">Kleinunternehmer: keine USt.</p>'}
    ${d.kind === 'rechnung' ? select('Rechnungsart', 'invoiceType', d.invoiceType || 'normal', [{ value: 'normal', label: 'Rechnung' }, { value: 'abschlag', label: 'Abschlagsrechnung' }, { value: 'schluss', label: 'Schlussrechnung' }], dis + ' id="invType"') : ''}
    ${d.kind === 'rechnung' && d.invoiceType === 'abschlag' ? field('Nr. des Abschlags', 'abschlagNo', d.abschlagNo || 1, { type: 'number', attrs: dis }) : ''}
    ${d.kind === 'rechnung' && d.invoiceType !== 'schluss' ? field('Bereits gezahlt / Anzahlung (€)', 'prepaid', d.prepaid ? fmtNum(d.prepaid) : '', { attrs: dis + ' inputmode="decimal"' }) : ''}
    ${field('Einleitung', 'intro', d.intro, { type: 'textarea', full: true, attrs: dis })}
  </form>

  <div class="bar"><h2>Positionen</h2><button class="link" id="copyAll" type="button">Alle Positionen kopieren</button></div>
  <div id="items"></div>
  ${locked ? '' : `<div class="actions"><button class="btn" id="addItem">+ Position</button><button class="btn" id="addTitle">+ Titel</button><button class="btn" id="fromTpl">+ Aus Vorlagen</button><button class="btn" id="fromDoc">+ Aus anderem Beleg</button><button class="btn" id="pasteItems" ${clipLabel() ? '' : 'hidden'}>${clipLabel()}</button><button class="btn ai" id="aiFill">✨ Mit KI ausfüllen</button></div>`}
  <div id="totals" class="totals"></div>
  ${d.kind === 'rechnung' && d.invoiceType === 'schluss' ? `<h2>Abzuziehende Abschlagsrechnungen</h2><div id="deductions"></div>` : ''}
  ${d.kind !== 'rechnung' ? abschlagOverview(d) : ''}
  ${d.kind === 'auftrag' ? taskBoxHtml(d) : ''}

  <form id="f2" class="grid">
    ${field('Zahlungsbedingungen', 'paymentTerms', d.paymentTerms, { type: 'textarea', full: true, attrs: dis })}
    ${d.kind === 'rechnung' && !d.isStorno && !d.isCreditNote && (!locked || d.payQr) ? `<label class="field check full"><input type="checkbox" name="payQr" ${d.payQr ? 'checked' : ''} ${dis}><span>QR-Code zum Bezahlen aufdrucken${validIban(c.iban) ? '' : ` <small>(erscheint erst, wenn in den <a href="#/firma/${esc(c.id)}">Firmeneinstellungen</a> eine gültige IBAN steht)</small>`}</span></label>` : ''}
    ${field('Schlusstext', 'outro', d.outro, { type: 'textarea', full: true, attrs: dis })}
    ${(() => {
      const kOn = (key, def) => c.textsOn?.[key] !== false && (c.textsKinds?.[key]?.[d.kind] ?? def.includes(d.kind));
      const extra = [];
      if (c.texts?.extraText && kOn('extraText', ['angebot', 'auftrag', 'rechnung'])) extra.push('Zusatztext');
      for (const ct of c.customTexts || []) if (ct.on !== false && ct.text?.trim() && ct.kinds?.[d.kind] !== false) extra.push(ct.label || 'eigenes Textfeld');
      return extra.length ? `<p class="muted small full">Außerdem unten auf dem Beleg (aus den <a href="#/firma/${esc(c.id)}">Firmeneinstellungen</a>): ${extra.map(esc).join(', ')}</p>` : '';
    })()}
  </form>

  <div class="actions sticky">
    <span class="net-live" title="Nettosumme des Belegs">Netto <b id="netLive">${eur(calcTotals(d, c).net)}</b></span>
    ${d.kind === 'rechnung' && d.locked
      ? '<button class="btn primary" id="zugferd">E-Rechnung (PDF) herunterladen</button><button class="btn" id="pdf">Ansehen</button><button class="btn" id="xrechnung">XRechnung (nur XML, für Behörden)</button>'
      : d.kind === 'rechnung'
        ? '<button class="btn" id="pdf">Vorschau (Entwurf)</button>'
        : '<button class="btn primary" id="pdfDl">PDF herunterladen</button><button class="btn" id="pdf">Ansehen</button>'}
    ${d.kind === 'rechnung' && !d.locked ? `<button class="btn primary" id="finalize">${d.isStorno ? 'Stornorechnung' : 'Rechnung'} abschließen</button>` : ''}
    ${d.kind === 'angebot' ? '<button class="btn primary" id="toAuftrag">In Auftrag überführen →</button><button class="btn" id="toRechnung">Direkt in Rechnung →</button>' : ''}
    ${d.kind === 'auftrag' ? `<button class="btn primary" id="toRechnung">${relatedAbschlaege(d).length ? 'Schlussrechnung erstellen →' : 'In Rechnung überführen →'}</button>` : ''}
    ${d.kind !== 'rechnung' ? '<button class="btn" id="toAbschlag">Abschlagsrechnung</button>' : ''}
    ${!d.isCreditNote && !d.isStorno && d.kind === 'rechnung' && d.locked && d.status !== 'Storniert' ? '<button class="btn danger" id="storno">Stornieren</button>' : ''}
    ${!d.locked ? '<button class="btn danger" id="del">Löschen</button>' : ''}
    <button class="btn" id="copy" title="Neuer Entwurf mit denselben Positionen und Texten, neuer Nummer und heutigem Datum">⧉ Als neuen Beleg kopieren</button>
    <button class="btn" id="pvToggle">${previewOpen() ? 'Schnellansicht aus' : 'Schnellansicht'}</button>
  </div>
  <p class="muted" id="saveState"></p>
  </div>
  <aside class="preview" id="pvPane">
    <div class="pv-head"><b>Schnellansicht</b><span class="muted small" id="pvState"></span><button class="link" id="pvClose">Schließen ✕</button></div>
    <div class="pv-body" id="pvBody"><p class="muted">Wird erstellt …</p></div>
  </aside></div>
  <button class="pv-fab" id="pvFab" aria-label="Schnellansicht">👁 Vorschau</button>`, d.kind);
  document.querySelector('main').classList.add('wide');

  const fEl = $('#f');
  const f2El = $('#f2');
  const save = async (fromFlush = false) => {
    // Formularfelder nur übernehmen, solange dieser Beleg noch angezeigt wird
    // (verzögertes Speichern nach Seitenwechsel darf keine fremden Felder lesen)
    if (document.body.contains(fEl)) Object.assign(d, formData(fEl), f2El ? formData(f2El) : {});
    d.prepaid = d.invoiceType === 'schluss' ? round2((d.deductions || []).reduce((s, x) => s + x.gross, 0)) : parseNum(d.prepaid);
    d.abschlagNo = Number(d.abschlagNo) || undefined;
    const empty = !d.customerId && !d.items.length && !d.subject;
    if (empty && !db.get(d.id)) return false; // leeren neuen Beleg nicht anlegen
    if (!d.locked) {
      await db.put(d, { silent: true });
      sync.scheduleSync();
      // Adresse nur anpassen, solange dieser Beleg angezeigt wird (nicht beim Speichern während eines Seitenwechsels)
      if (!fromFlush && document.body.contains(fEl) && location.hash.includes('/neu/')) history.replaceState(null, '', '#/beleg/' + d.id);
    } else {
      await db.put(d, { silent: true }); // nur Status u. Ä. änderbar
    }
    const st = $('#saveState');
    if (!d.customerId) {
      schedulePreview();
      if (st) st.textContent = 'Entwurf gespeichert – bitte noch einen Kunden wählen.';
      return false;
    }
    if (st) st.textContent = 'Automatisch gespeichert ' + new Date().toLocaleTimeString('de-DE');
    schedulePreview();
    return true;
  };
  const autosaveDebounced = debounce(save, 700);
  let dirty = false;
  const autosave = () => {
    dirty = true;
    if (st0()) st0().textContent = 'Speichert …';
    autosaveDebounced();
  };
  const st0 = () => $('#saveState');
  // Beim Verlassen der Seite oder App-Wechsel sofort speichern
  pendingSave = async () => {
    if (dirty) await save(true);
    dirty = false;
  };

  const showPaste = () => {
    const b = $('#pasteItems');
    if (b) {
      b.textContent = clipLabel();
      b.hidden = !clipLabel();
    }
  };
  const tools = (i) => locked ? '' : `<span class="item-tools"><button class="link" data-up="${i}" ${i === 0 ? 'disabled' : ''} title="nach oben">▲</button><button class="link" data-down="${i}" ${i === d.items.length - 1 ? 'disabled' : ''} title="nach unten">▼</button><button class="link" data-dup="${i}" title="Darunter duplizieren">⧉ Duplizieren</button><button class="link" data-copy="${i}" title="Kopieren, um sie in einem anderen Beleg einzufügen">Kopieren</button>${d.items[i].type === 'title' ? '' : `<button class="link" data-tpl="${i}" title="Als Vorlage speichern">☆ Vorlage</button>`}<button class="link danger" data-rm="${i}" title="entfernen">✕</button></span>`;
  const renderItems = () => {
    const box = $('#items');
    const nums = numberItems(d.items);
    box.innerHTML = d.items.length
      ? d.items.map((it, i) => it.type === 'title' ? `
      <div class="item title-item" data-i="${i}">
        <div class="item-head"><b>Titel ${nums[i].pos}</b>${tools(i)}</div>
        <input data-k="title" placeholder="Titel, z. B. Abbrucharbeiten" value="${esc(it.title)}" ${dis}>
      </div>` : `
      <div class="item" data-i="${i}">
        <div class="item-head"><b>Pos. ${nums[i].pos}</b>${tools(i)}</div>
        <input data-k="title" placeholder="Kurztext (optional)" value="${esc(it.title)}" ${dis}>
        <textarea data-k="desc" rows="3" placeholder="Beschreibung" ${dis}>${esc(it.desc)}</textarea>
        <div class="item-row">
          <label>Menge<input data-k="qty" inputmode="decimal" value="${esc(String(it.qty ?? '').replace('.', ','))}" ${dis}></label>
          <label>Einheit<select data-k="unit" ${dis}>${UNITS.map((u) => `<option value="${u.code}" ${u.code === it.unit ? 'selected' : ''}>${u.label}</option>`).join('')}</select></label>
          <label>Einzelpreis €<input data-k="price" inputmode="decimal" value="${esc(String(it.price ?? '').replace('.', ','))}" ${dis}></label>
          ${c.smallBusiness ? '' : `<label>USt<select data-k="vat" ${dis}>${vatRates(c, it.vat).map((v) => `<option value="${v}" ${Number(it.vat) === v ? 'selected' : ''}>${fmtNum(v)} %</option>`).join('')}</select></label>`}
          <div class="line-total">${eur(calcTotals({ items: [it] }, c).net)}</div>
        </div>
        ${calcRow(it, dis, c)}
      </div>`).join('')
      : '<p class="empty">Noch keine Positionen.</p>';
    renderTotals();
  };
  const renderTotals = () => {
    const t = calcTotals(d, c);
    if ($('#netLive')) $('#netLive').textContent = eur(t.net);
    const hrs = d.items.filter((it) => it.type !== 'title' && hasHours(it)).reduce((a, it) => a + parseNum(it.qty) * parseNum(it.hours), 0);
    const ekSum = d.items.filter((it) => it.type !== 'title' && hasEk(it)).reduce((a, it) => a + parseNum(it.qty) * parseNum(it.ek), 0);
    const ekNet = d.items.filter((it) => it.type !== 'title' && hasEk(it)).reduce((a, it) => a + parseNum(it.qty) * parseNum(it.price), 0);
    $('#totals').innerHTML = `<div><span>Netto</span><b>${eur(t.net)}</b></div>
      ${t.groups.filter((g) => g.rate > 0).map((g) => `<div><span>USt ${fmtNum(g.rate)} %</span><b>${eur(g.tax)}</b></div>`).join('')}
      <div class="grand"><span>Gesamt</span><b>${eur(t.gross)}</b></div>
      ${hrs ? `<div class="ek-sum muted small"><span>Monteurstunden gesamt</span><b>${fmtNum(round2(hrs))} h</b></div>` : ''}
      ${ekSum ? `<div class="ek-sum muted small"><span>Einkauf (intern)</span><b>${eur(ekSum)}</b></div><div class="ek-sum muted small"><span>Rohertrag auf diese Positionen</span><b>${eur(ekNet - ekSum)}</b></div>` : ''}`;
  };
  renderItems();

  $('#copyAll') && ($('#copyAll').onclick = () => {
    if (!d.items.length) return toast('Noch keine Positionen.', 'err');
    clipSet(d.items);
    showPaste();
    toast(`${d.items.length} Positionen kopiert – in einem Beleg mit „+ Einfügen“ einsetzen`);
  });
  if (!locked) {
    $('#items').addEventListener('input', (e) => {
      const el = e.target;
      const i = el.closest('.item')?.dataset.i;
      if (i === undefined || !el.dataset.k) return;
      const k = el.dataset.k;
      const it = d.items[i];
      it[k] = k === 'vat' ? Number(el.value) : el.value;
      const box = el.closest('.item');
      const setVal = (key, v) => {
        it[key] = String(v).replace('.', ',');
        const f = box.querySelector(`[data-k="${key}"]`);
        if (f) f.value = it[key];
      };
      // Aufschlag so nachziehen, dass Material + Lohn = Einzelpreis
      const backMarkup = () => setVal('markup', markupFrom(it.ek, parseNum(it.price) - laborPrice(it, c), it.markupType));
      if (k === 'worker') {
        const w = db.get(it.worker);
        setVal('rate', w && String(w.rate ?? '').trim() !== '' ? parseNum(w.rate) : '');
      }
      if (k === 'markupType' && hasEk(it)) {
        // Art gewechselt (Faktor ↔ €): Preis bleibt, Aufschlag wird umgerechnet
        backMarkup();
      } else if (['ek', 'markup', 'hours', 'rate', 'worker'].includes(k)) {
        // Einzelpreis = EK × Faktor (bzw. + €) + Stunden × Stundensatz
        if (calcActive(it)) setVal('price', calcPrice(it, c));
      } else if (k === 'price' && hasEk(it)) {
        // Einzelpreis von Hand geändert → Aufschlag passend nachziehen
        backMarkup();
      }
      if (k === 'rate' && it.worker) {
        const w = db.get(it.worker);
        if (!w || parseNum(w.rate) !== parseNum(it.rate)) {
          it.worker = '';
          box.querySelector('[data-k="worker"]').value = '';
        }
      }
      const cs = box.querySelector('.calc-sum');
      if (cs) cs.innerHTML = calcSummary(it, c);
      const lt = box.querySelector('.line-total');
      if (lt) lt.textContent = eur(calcTotals({ items: [d.items[i]] }, c).net);
      renderTotals();
      autosave();
    });
    $('#items').addEventListener('change', (e) => e.target.tagName === 'SELECT' && e.target.dispatchEvent(new Event('input', { bubbles: true })));
    $('#items').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      e.preventDefault();
      const mv = (from, to) => d.items.splice(to, 0, d.items.splice(from, 1)[0]);
      if (b.dataset.tpl !== undefined) {
        const it = d.items[Number(b.dataset.tpl)];
        if (!(it.title || it.desc)) return toast('Position ist leer.', 'err');
        saveTemplate(it);
        return;
      }
      if (b.dataset.copy !== undefined) {
        clipSet([d.items[Number(b.dataset.copy)]]);
        showPaste();
        toast('Position kopiert – in einem Beleg mit „+ Einfügen“ einsetzen');
        return;
      }
      if (b.dataset.dup !== undefined) {
        const i = Number(b.dataset.dup);
        d.items.splice(i + 1, 0, { ...structuredClone(d.items[i]), id: uid() });
        toast('Position dupliziert');
      }
      if (b.dataset.rm !== undefined) d.items.splice(Number(b.dataset.rm), 1);
      if (b.dataset.up !== undefined) mv(Number(b.dataset.up), Number(b.dataset.up) - 1);
      if (b.dataset.down !== undefined) mv(Number(b.dataset.down), Number(b.dataset.down) + 1);
      renderItems();
      autosave();
    });
    $('#fromDoc').onclick = () =>
      pickFromDoc(d.id, (items) => {
        d.items.push(...items);
        renderItems();
        autosave();
      });
    $('#pasteItems').onclick = () => {
      const items = clipItems();
      if (!items.length) return;
      d.items.push(...items);
      renderItems();
      autosave();
      toast(items.length === 1 ? 'Position eingefügt' : `${items.length} Positionen eingefügt`);
    };
    $('#addTitle').onclick = () => {
      d.items.push({ id: uid(), type: 'title', title: '' });
      renderItems();
      $$('#items .item').at(-1).querySelector('input').focus();
    };
    $('#aiFill').onclick = () =>
      aiSheet(d, c, (items) => {
        d.items.push(...items);
        renderItems();
        autosave();
      });
    $('#fromTpl').onclick = () =>
      pickTemplate((tpl) => {
        d.items.push({ id: uid(), title: tpl.title || '', desc: tpl.desc || '', qty: '1', unit: tpl.unit || 'H87', price: tpl.price ?? '', vat: tpl.vat ?? c.defaultVat ?? 19, ...(hasEk(tpl) ? { ek: tpl.ek, ...normMarkup({ markup: tpl.markup ?? '', markupType: tpl.markupType }) } : {}), ...(hasHours(tpl) ? { hours: tpl.hours, rate: tpl.rate ?? '' } : {}) });
        db.put({ ...tpl, usage: (tpl.usage || 0) + 1 }, { silent: true });
        renderItems();
        autosave();
      });
    $('#addItem').onclick = () => {
      d.items.push({ id: uid(), title: '', desc: '', qty: '1', unit: 'H87', price: '', vat: c.defaultVat ?? 19 });
      renderItems();
      $$('#items .item').at(-1).querySelector('input').focus();
    };
  }
  wireCustomerSelect($('#f [name=customerId]'));
  // Zahlungen und Mahnungen (nur abgeschlossene Rechnungen)
  const redrawMoney = () => {
    const b = $('#moneyBox');
    if (!b) return;
    b.outerHTML = moneyBoxHtml(d, c);
    wireMoney();
  };
  const wireMoney = () =>
    wireMoneyBox(d, {
      company: c, pdfCompany: () => companyForDoc(), toast, openPdf, offerArchive,
      onStatus: async (status) => {
        d.status = status;
        await db.put(d, { silent: true });
        sync.scheduleSync();
        if (!document.body.contains(fEl)) return;
        fEl.elements.status.value = status;
        showStatus();
      },
    });
  const showStatus = () => {
    const b = $('#docStatus');
    b.className = 'badge ' + d.status;
    b.textContent = d.status;
  };
  if (locked) {
    wireMoney();
    fEl.elements.status.addEventListener('change', (e) => {
      d.status = e.target.value;
      showStatus();
      redrawMoney();
    });
  }
  for (const f of ['#f', '#f2']) {
    $(f).addEventListener('input', autosave);
    $(f).addEventListener('change', autosave);
    $(f).onsubmit = (e) => e.preventDefault();
  }
  $('#nrHint') && $('[name=date]').addEventListener('change', (e) => {
    $('#nrHint').textContent = nextNumber(d.isStorno ? 'storno' : 'rechnung', c, e.target.value);
  });
  $('[name=dueDate]')?.addEventListener('change', (e) => {
    const pt = $('[name=paymentTerms]');
    if (pt && !locked && pt.value === (d.autoTexts?.paymentTerms || '')) {
      pt.value = paymentText(c, e.target.value, 'rechnung');
      d.autoTexts = { ...d.autoTexts, paymentTerms: pt.value };
    }
  });

  const customer = () => d.customerSnapshot || db.get(d.customerId);
  const fileBase = () => safeFile(docFileName(d));
  const renderTasks = () => {
    const b = $('#tkBox');
    if (!b) return;
    b.outerHTML = taskBoxHtml(d);
    wireTaskBox(d, { company: c, customer: customer(), toast, rerender: renderTasks });
  };
  if (d.kind === 'auftrag') wireTaskBox(d, { company: c, customer: customer(), toast, rerender: renderTasks });
  $('#serviceMode')?.addEventListener('change', (e) => {
    const p = e.target.value === 'period';
    $$('.svc-period').forEach((x) => (x.hidden = !p));
    $$('.svc-date').forEach((x) => (x.hidden = p));
  });

  $('#pdf').onclick = async () => {
    if (!(await save())) return;
    try {
      const bytes = await buildPdf(d, d.locked ? companyForDoc() : c, customer(), { zugferd: !!d.locked });
      openPdf(bytes, fileBase() + '.pdf');
    } catch (e) {
      console.error(e);
      toast('PDF-Fehler: ' + e.message, 'err');
    }
  };
  $('#pdfDl') && ($('#pdfDl').onclick = async () => {
    if (!(await save())) return toast('Bitte zuerst einen Kunden wählen.', 'err');
    try {
      const bytes = await buildPdf(d, c, customer());
      const name = fileBase() + '.pdf';
      await offerArchive(bytes, name, 'application/pdf');
      download(bytes, name, 'application/pdf');
    } catch (e) {
      console.error(e);
      toast('PDF-Fehler: ' + e.message, 'err');
    }
  });
  const convertTo = (kind) => async () => {
    if (!(await save())) return;
    const n = convert(d, kind);
    if (kind === 'rechnung') {
      const ab = relatedAbschlaege(d).filter((x) => x.locked);
      if (ab.length) {
        n.invoiceType = 'schluss';
        n.deductions = ab.map(deductionOf);
        n.prepaid = round2(n.deductions.reduce((s, x) => s + x.gross, 0));
      }
    }
    await db.put(n);
    if (d.kind === 'angebot') await db.put({ ...d, status: 'Angenommen' });
    if (d.kind === 'auftrag') await db.put({ ...d, status: 'Erledigt' });
    toast(`${KINDS[kind].label} erstellt`);
    go('#/beleg/' + n.id);
  };
  $('#toAuftrag') && ($('#toAuftrag').onclick = convertTo('auftrag'));
  $('#toAbschlag') && ($('#toAbschlag').onclick = async () => {
    if (!(await save())) return;
    const t = calcTotals(d, c);
    const input = prompt(`Abschlag für ${KINDS[d.kind].label} ${d.number} (Auftragssumme netto ${eur(t.net)}).\nProzent (z. B. 30 %) oder Nettobetrag in € (z. B. 2500):`, '30 %');
    if (!input) return;
    const isPct = input.includes('%');
    const val = parseNum(input.replace('%', '').replace('€', ''));
    if (!(val > 0)) return toast('Ungültige Eingabe', 'err');
    const nr = relatedAbschlaege(d).length + 1;
    const groups = t.groups.length ? t.groups : [{ rate: c.defaultVat ?? 19, base: 0 }];
    const ref = `gemäß ${KINDS[d.kind].pdfTitle || KINDS[d.kind].label} Nr. ${d.number} vom ${fmtDate(d.date)}`;
    let items;
    if (isPct) {
      items = groups.map((g) => ({ id: uid(), desc: `${nr}. Abschlag: ${fmtNum(val)} % der Leistungen ${ref}${groups.length > 1 ? ` (Anteil ${fmtNum(g.rate)} % USt.)` : ''}`, qty: 1, unit: 'LS', price: round2((g.base * val) / 100), vat: g.rate }));
    } else {
      const main = [...groups].sort((a, b) => b.base - a.base)[0];
      items = [{ id: uid(), desc: `${nr}. Abschlag ${ref}`, qty: 1, unit: 'LS', price: round2(val), vat: main.rate }];
    }
    const n = newDoc('rechnung', {
      customerId: d.customerId,
      subject: d.subject,
      items,
      taxMode: d.taxMode,
      orderReference: d.orderReference,
      sourceId: d.id,
      sourceNumber: d.number,
      invoiceType: 'abschlag',
      abschlagNo: nr,
      intro: `Sehr geehrte Damen und Herren,\nfür die bisher erbrachten Leistungen ${ref} berechnen wir Ihnen folgenden Abschlag:`,
    });
    await db.put(n);
    toast(`${nr}. Abschlagsrechnung erstellt`);
    go('#/beleg/' + n.id);
  });
  $('#invType')?.addEventListener('change', async () => {
    await save();
    viewDoc(d.id, params);
  });
  if ($('#deductions')) {
    const renderDed = () => {
      const cands = abschlagCandidates(d);
      const sel = new Set((d.deductions || []).map((x) => x.id));
      $('#deductions').innerHTML = cands.length
        ? `<ul class="list">${cands.map((x) => `<li><label class="ded"><input type="checkbox" data-ded="${x.id}" ${sel.has(x.id) ? 'checked' : ''} ${dis}><span><b>${esc(shortTitle(x))} Nr. ${esc(x.number)}</b> vom ${fmtDate(x.date)}<br><small>netto ${eur(calcTotals(x, c).net)} · brutto ${eur(calcTotals(x, c).gross)}</small></span></label></li>`).join('')}</ul>
           <div class="totals"><div><span>Abschläge brutto</span><b>${eur(d.prepaid || 0)}</b></div><div class="grand"><span>Noch zu zahlen</span><b>${eur(calcTotals(d, c).gross - (d.prepaid || 0))}</b></div></div>`
        : '<p class="empty">Keine abgeschlossenen Abschlagsrechnungen für diesen Kunden gefunden.</p>';
    };
    renderDed();
    $('#deductions').addEventListener('change', async (e) => {
      const cb = e.target.closest('[data-ded]');
      if (!cb) return;
      const x = db.get(cb.dataset.ded);
      d.deductions = (d.deductions || []).filter((y) => y.id !== x.id);
      if (cb.checked) d.deductions.push(deductionOf(x));
      d.deductions.sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.number || '').localeCompare(b.number || ''));
      await save();
      renderDed();
    });
  }
  $('#toRechnung') && ($('#toRechnung').onclick = convertTo('rechnung'));
  $('#copy') && ($('#copy').onclick = async () => {
    if (!(await save())) return;
    // Schnellvorlage: gleiche Positionen und Texte, neue Nummer, heutiges Datum.
    // Den Kunden kann man im neuen Entwurf oben wechseln.
    const n = newDoc(d.kind, {
      customerId: d.customerId,
      subject: d.subject,
      intro: d.intro,
      outro: d.outro,
      items: structuredClone(d.items).map((i) => ({ ...i, id: uid() })),
      taxMode: d.taxMode,
      serviceMode: d.serviceMode === 'period' ? 'period' : 'date',
    });
    await db.put(n);
    go('#/beleg/' + n.id);
    toast('Kopie erstellt – Kunde und Datum kannst du oben anpassen');
  });
  $('#del') && ($('#del').onclick = async () => {
    if (!confirm('Beleg wirklich löschen?')) return;
    if (db.get(d.id)) await db.remove(d.id);
    go('#/belege/' + d.kind);
  });
  $('#finalize') && ($('#finalize').onclick = async () => {
    if (!(await save())) return;
    if (!d.items.length) return toast('Bitte mindestens eine Position erfassen.', 'err');
    const k = db.get(d.customerId);
    const problems = checkEInvoice({ ...d, number: 'x' }, c, k, 'zugferd');
    if (problems.length && !confirm('Für eine gültige E-Rechnung fehlt noch:\n• ' + problems.join('\n• ') + '\n\nTrotzdem abschließen?')) return;
    if (!confirm(`${d.isStorno ? 'Stornorechnung' : 'Rechnung'} jetzt abschließen? Danach erhält sie eine feste Nummer und kann nicht mehr geändert werden.`)) return;
    d.number = nextNumber(d.isStorno ? 'storno' : 'rechnung', c, d.date);
    d.locked = true;
    d.lockedAt = Date.now();
    d.status = 'Versendet';
    d.customerSnapshot = { ...k };
    d.companySnapshot = { ...c };
    await db.put(d);
    toast(docTitle(d) + ' ' + d.number + ' abgeschlossen');
    viewDoc(d.id, params);
  });
  const companyForDoc = () => ({ ...(d.companySnapshot || {}), ...c, letterheadFileId: c.letterheadFileId });

  // ---- Schnellansicht (live) ----
  const layoutEl = $('.doc-layout');
  const pvVisible = () => layoutEl.classList.contains('pv-on') || layoutEl.classList.contains('pv-mobile');
  let pvBusy = false;
  let pvAgain = false;
  const setPvState = (t) => { const el = $('#pvState'); if (el) el.textContent = t; };
  const refreshPreview = async () => {
    if (!pvVisible() || !document.body.contains(layoutEl)) return;
    if (pvBusy) return void (pvAgain = true);
    pvBusy = true;
    setPvState('aktualisiere …');
    try {
      const bytes = await buildPdf(d, d.locked ? companyForDoc() : c, customer() || {});
      const { renderPreview } = await import('./preview.js');
      if (!$('#pvBody')) return;
      await renderPreview($('#pvBody'), bytes);
      setPvState('Stand ' + new Date().toLocaleTimeString('de-DE'));
    } catch (e) {
      console.error(e);
      setPvState('Fehler: ' + e.message);
    } finally {
      pvBusy = false;
      if (pvAgain) {
        pvAgain = false;
        refreshPreview();
      }
    }
  };
  schedulePreview = debounce(refreshPreview, 400);
  const setPv = (on) => {
    setPreviewOpen(on);
    layoutEl.classList.toggle('pv-on', on);
    $('#pvToggle').textContent = on ? 'Schnellansicht aus' : 'Schnellansicht';
    if (on) refreshPreview();
  };
  $('#pvToggle').onclick = () => {
    if (matchMedia('(max-width: 1099px)').matches) {
      layoutEl.classList.add('pv-mobile');
      refreshPreview();
    } else setPv(!layoutEl.classList.contains('pv-on'));
  };
  $('#pvFab').onclick = () => {
    layoutEl.classList.add('pv-mobile');
    refreshPreview();
  };
  $('#pvClose').onclick = () => {
    if (layoutEl.classList.contains('pv-mobile')) layoutEl.classList.remove('pv-mobile');
    else setPv(false);
  };
  if (pvVisible() && matchMedia('(min-width: 1100px)').matches) refreshPreview();
  $('#zugferd') && ($('#zugferd').onclick = async () => {
    const problems = checkEInvoice(d, companyForDoc(), customer(), 'zugferd');
    if (problems.length) toast('Hinweis: ' + problems.join(', '), 'err');
    try {
      const bytes = await buildPdf(d, companyForDoc(), customer(), { zugferd: true });
      const name = fileBase() + '.pdf';
      await offerArchive(bytes, name, 'application/pdf');
      download(bytes, name, 'application/pdf');
    } catch (e) {
      console.error(e);
      toast('Fehler: ' + e.message, 'err');
    }
  });
  $('#xrechnung') && ($('#xrechnung').onclick = async () => {
    const problems = checkEInvoice(d, companyForDoc(), customer(), 'xrechnung');
    if (problems.length && !confirm('Für XRechnung fehlt:\n• ' + problems.join('\n• ') + '\n\nTrotzdem erzeugen?')) return;
    const xml = buildCII(d, companyForDoc(), customer(), 'xrechnung');
    const name = fileBase() + '.xml';
    await offerArchive(new TextEncoder().encode(xml), name, 'application/xml');
    download(xml, name, 'application/xml');
  });
  $('#storno') && ($('#storno').onclick = async () => {
    if (!confirm(`Rechnung ${d.number} stornieren? Es wird eine Stornorechnung (eigene Nummer, Datei S…) mit negativen Beträgen erstellt.`)) return;
    const s = newDoc('rechnung', {
      customerId: d.customerId,
      isStorno: true,
      title: d.title,
      serviceMode: d.serviceMode,
      serviceFrom: d.serviceFrom,
      serviceTo: d.serviceTo,
      subject: `Storno zu Rechnung ${d.number} vom ${fmtDate(d.date)}`,
      items: d.items.map((i) => ({ ...i, id: uid(), qty: -parseNum(i.qty) })),
      taxMode: d.taxMode,
      sourceId: d.id,
      sourceNumber: d.number,
      sourceDate: d.date,
      serviceDate: d.serviceDate,
      isCreditNote: false,
      intro: `Hiermit wird die Rechnung Nr. ${d.number} vom ${fmtDate(d.date)} vollständig storniert.`,
      paymentTerms: '',
      dueDate: '',
    });
    await db.put({ ...d, status: 'Storniert' });
    await db.put(s);
    go('#/beleg/' + s.id);
  });
}

async function offerArchive(bytes, name, mime) {
  if (!sync.isConnected()) return;
  try {
    const path = await sync.archive(company().name, name, bytes, mime);
    toast('In OneDrive abgelegt: ' + path);
  } catch (e) {
    toast(e.message, 'err');
  }
}

function openPdf(bytes, name) {
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const w = window.open(url, '_blank');
  if (!w) download(blob, name);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Eigene Textfelder (Bezeichnung, Text, ein/aus, Belegarten)
function ctBlock(ct) {
  const kinds = ct.kinds || { angebot: true, auftrag: true, rechnung: true };
  return `<div class="field full ct ${ct.on === false ? 'off' : ''}" data-ct="${ct.id}" data-textfield>
    <div class="switch-row"><input class="ct-label" placeholder="Bezeichnung, z. B. Gewährleistung" value="${esc(ct.label || '')}">
      <label class="switch"><input type="checkbox" class="ct-on" ${ct.on === false ? '' : 'checked'}><span class="track"></span><span class="sw-label">${ct.on === false ? 'aus' : 'ein'}</span></label></div>
    <div class="kind-checks"><span>erscheint auf:</span>${Object.keys(KINDS)
      .map((k) => `<label class="chip"><input type="checkbox" class="ct-kind" data-kind="${k}" ${kinds[k] ? 'checked' : ''}><span>${KINDS[k].label}</span></label>`)
      .join('')}</div>
    <textarea class="ct-text" rows="3" placeholder="Text, der unten auf dem Beleg erscheint">${esc(ct.text || '')}</textarea>
    <div><button type="button" class="link danger ct-del">Textfeld entfernen</button></div>
  </div>`;
}

function textField(c, label, key, name, value, hint = '') {
  const on = textOn(c, key);
  const kinds = TEXT_KIND_DEFAULTS[key]
    ? `<div class="kind-checks"><span>erscheint auf:</span>${Object.keys(KINDS)
        .map((k) => {
          const v = c?.textsKinds?.[key]?.[k];
          const checked = v === undefined ? TEXT_KIND_DEFAULTS[key].includes(k) : !!v;
          return `<label class="chip"><input type="checkbox" name="textsKinds.${key}.${k}" ${checked ? 'checked' : ''}><span>${KINDS[k].label}</span></label>`;
        })
        .join('')}</div>`
    : '';
  return `<div class="field full ${on ? '' : 'off'}" data-textfield>
    <div class="switch-row"><span>${esc(label)}</span>
      <label class="switch"><input type="checkbox" name="textsOn.${key}" ${on ? 'checked' : ''}><span class="track"></span><span class="sw-label">${on ? 'ein' : 'aus'}</span></label></div>
    ${kinds}
    <textarea name="${name}" rows="3">${esc(value)}</textarea>
    ${hint ? `<small>${hint}</small>` : ''}
  </div>`;
}

// Abschnitte (h2 + Inhalt) auf-/zuklappbar machen, Zustand pro Gerät merken
function makeCollapsible(form, openAll = false) {
  let state = {};
  try { state = JSON.parse(localStorage.getItem('openSections') || '{}'); } catch {}
  const kids = [...form.children];
  let det = null;
  for (const el of kids) {
    if (el.tagName === 'H2') {
      det = document.createElement('details');
      det.className = 'section';
      const key = el.textContent.trim();
      det.open = openAll || !!state[key];
      const sum = document.createElement('summary');
      sum.textContent = key;
      det.appendChild(sum);
      el.replaceWith(det);
      const d = det;
      // nur echte Klicks merken (programmatisches Öffnen löst auch "toggle" aus)
      sum.addEventListener('click', () =>
        setTimeout(() => {
          state[key] = d.open;
          try { localStorage.setItem('openSections', JSON.stringify(state)); } catch {}
        }, 0)
      );
    } else if (det && !el.classList.contains('sticky')) {
      det.appendChild(el);
    } else {
      det = null;
    }
  }
}

// Positionen aus einem anderen Beleg (Angebot, Auftrag, Rechnung) übernehmen:
// 1. Beleg wählen, 2. Positionen anhaken, 3. übernehmen
function pickFromDoc(curId, onPick) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  document.body.appendChild(ov);
  const c = company();
  const real = (it) => it.type !== 'title';
  const docs = db
    .all('doc', (x) => x.companyId === companyId && x.id !== curId && (x.items || []).some(real))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (b.updatedAt || 0) - (a.updatedAt || 0));
  let kind = sessionStorage.getItem('pickDocKind') || '';
  let q = '';
  const close = () => ov.remove();
  const label = (x) => `${x.isStorno ? 'Stornorechnung' : KINDS[x.kind]?.label || x.kind} ${x.number ? 'Nr. ' + x.number : '(Entwurf)'}`;
  const firstLine = (t) => String(t || '').split('\n')[0];
  const showList = () => {
    ov.innerHTML = `<div class="sheet"><div class="bar"><h2>Aus anderem Beleg übernehmen</h2><button class="link" data-close>Schließen</button></div>
      <div class="segs" style="margin-bottom:0.5rem">${[['', 'Alle'], ['angebot', 'Angebote'], ['auftrag', 'Aufträge'], ['rechnung', 'Rechnungen']].map(([k, l]) => `<button type="button" class="seg ${kind === k ? 'on' : ''}" data-kind="${k}">${l}</button>`).join('')}</div>
      <input class="search" placeholder="Kunde, Nummer oder Betreff suchen …" id="pdQ" value="${esc(q)}"><ul class="list" id="pdList"></ul></div>`;
    const render = () => {
      const ql = q.trim().toLowerCase();
      const list = docs.filter((x) => (!kind || x.kind === kind) && (!ql || [x.number, customerName(x.customerId), x.subject].join(' ').toLowerCase().includes(ql))).slice(0, 100);
      $('#pdList', ov).innerHTML = list.length
        ? list.map((x) => `<li><a href="javascript:void 0" data-doc="${x.id}"><div><b>${esc(label(x))}</b><br><small>${esc(customerName(x.customerId))} · ${esc(fmtDate(x.date))}${x.subject ? ' · ' + esc(firstLine(x.subject).slice(0, 60)) : ''}</small></div><div class="right">${eur(calcTotals(x, c).net)}<br><small>${x.items.filter(real).length} Pos.</small></div></a></li>`).join('')
        : '<li class="empty" style="padding:1rem">Keine passenden Belege gefunden.</li>';
    };
    render();
    $('#pdQ', ov).oninput = (e) => { q = e.target.value; render(); };
    $$('[data-kind]', ov).forEach((b) => (b.onclick = () => {
      kind = b.dataset.kind;
      sessionStorage.setItem('pickDocKind', kind);
      showList();
    }));
  };
  const showItems = (src) => {
    const nums = numberItems(src.items);
    ov.innerHTML = `<div class="sheet"><div class="bar"><h2>${esc(label(src))}</h2><button class="link" data-close>Schließen</button></div>
      <p class="muted small">${esc(customerName(src.customerId))} · ${esc(fmtDate(src.date))}. Hake an, was du übernehmen willst.</p>
      <label class="sel-row" style="display:flex;align-items:center;margin:0.4rem 0"><input type="checkbox" id="pdAll" checked> Alle auswählen</label>
      <ul class="list">${src.items.map((it, i) => it.type === 'title'
        ? `<li><label class="row sel-row pd-row"><input type="checkbox" data-pi="${i}" checked><div class="row-main"><b>Titel ${esc(nums[i].pos)}: ${esc(it.title || '')}</b></div></label></li>`
        : `<li><label class="row sel-row pd-row"><input type="checkbox" data-pi="${i}" checked><div class="row-main"><b>${esc(nums[i].pos)}. ${esc(it.title || firstLine(it.desc).slice(0, 80))}</b><small>${esc(fmtNum(parseNum(it.qty)))} ${esc(unitLabel(it.unit))} × ${eur(parseNum(it.price))}</small></div><div class="right"><b class="amount">${eur(calcTotals({ items: [it] }, c).net)}</b></div></label></li>`).join('')}</ul>
      <div class="actions"><button type="button" class="btn" id="pdBack">← Anderer Beleg</button><button type="button" class="btn primary" id="pdTake">Übernehmen</button></div></div>`;
    const boxes = () => $$('[data-pi]', ov);
    const upd = () => {
      const n = boxes().filter((b) => b.checked).length;
      $('#pdTake', ov).textContent = n ? `${n} übernehmen` : 'Übernehmen';
      $('#pdAll', ov).checked = n === boxes().length;
    };
    $('#pdAll', ov).onchange = (e) => { boxes().forEach((b) => (b.checked = e.target.checked)); upd(); };
    boxes().forEach((b) => (b.onchange = upd));
    upd();
    $('#pdBack', ov).onclick = showList;
    $('#pdTake', ov).onclick = () => {
      const items = boxes().filter((b) => b.checked).map((b) => ({ ...structuredClone(src.items[Number(b.dataset.pi)]), id: uid() }));
      if (!items.length) return toast('Bitte mindestens eine Position anhaken', 'err');
      onPick(items);
      close();
      toast(items.length === 1 ? 'Position übernommen' : `${items.length} Positionen übernommen`);
    };
  };
  ov.addEventListener('click', (e) => {
    if (e.target === ov || e.target.closest('[data-close]')) return close();
    const a = e.target.closest('[data-doc]');
    if (a) showItems(db.get(a.dataset.doc));
  });
  showList();
  $('#pdQ', ov)?.focus();
}

// Kalkulationszeile einer Position: Material (EK × Faktor bzw. + €)
// + Monteurstunden × Stundensatz → Einzelpreis
function calcSummary(it, c) {
  if (!calcActive(it)) return 'Faktor 1,5 = 50 % Aufschlag. Ergibt den Einzelpreis. Nur intern, erscheint nicht auf dem Beleg.';
  const parts = [];
  if (hasEk(it)) parts.push(`Material ${eur(sellPrice(it.ek, it.markup, it.markupType))}`);
  if (hasHours(it)) parts.push(`Lohn ${fmtNum(parseNum(it.hours))} h × ${eur(laborRate(it, c))} = ${eur(laborPrice(it, c))}`);
  return `${parts.join(' + ')} → <b>${eur(calcPrice(it, c))}</b> je Einheit. Nur intern.`;
}

function calcRow(it, dis, c) {
  const nf = (v) => esc(String(v ?? '').replace('.', ','));
  normMarkup(it);
  const t = it.markupType;
  const workers = db.all('worker', (w) => w.companyId === companyId).sort((a, b) => a.name.localeCompare(b.name));
  const defRate = parseNum(c.regie?.rate);
  return `<details class="calc"${calcActive(it) ? ' open' : ''}><summary>Kalkulation (Material + Monteurstunden)</summary>
    <div class="calc-row">
      <label>Einkaufspreis €<input data-k="ek" inputmode="decimal" placeholder="EK netto" value="${nf(it.ek)}" ${dis}></label>
      <label>Aufschlag<span class="mk-pair"><input data-k="markup" inputmode="decimal" placeholder="${t === '€' ? 'z. B. 25' : 'z. B. 1,5'}" value="${nf(it.markup)}" ${dis}><select data-k="markupType" ${dis}><option value="x" ${t === 'x' ? 'selected' : ''}>Faktor</option><option value="€" ${t === '€' ? 'selected' : ''}>€</option></select></span></label>
      <label>Monteurstunden<input data-k="hours" inputmode="decimal" placeholder="Std. je Einheit" value="${nf(it.hours)}" ${dis}></label>
      <label>Stundensatz €<span class="mk-pair"><input data-k="rate" inputmode="decimal" placeholder="${defRate ? fmtNum(defRate) + ' (Standard)' : 'Satz €/h'}" value="${nf(it.rate)}" ${dis}>${workers.length ? `<select data-k="worker" ${dis} title="Satz eines Monteurs übernehmen"><option value="">Standard</option>${workers.map((w) => `<option value="${w.id}" ${it.worker === w.id ? 'selected' : ''}>${esc(w.name)}${String(w.rate ?? '').trim() !== '' ? ' (' + fmtNum(parseNum(w.rate)) + ' €)' : ''}</option>`).join('')}</select>` : ''}</span></label>
      <small class="muted calc-sum">${calcSummary(it, c)}</small>
    </div></details>`;
}

// ---------- Positionsvorlagen ----------
async function saveTemplate(it, { asNew = false, quiet = false } = {}) {
  const dup = asNew ? [] : db.all('article', (a) => a.companyId === companyId && a.title === it.title && a.desc === it.desc);
  const base = dup[0] || { type: 'article', companyId, usage: 0 };
  await db.put({ ...base, title: it.title || '', desc: it.desc || '', unit: it.unit || 'H87', price: parseNum(it.price), vat: Number(it.vat ?? 19), ek: hasEk(it) ? parseNum(it.ek) : '', markup: hasEk(it) ? parseNum(it.markup) : '', markupType: it.markupType || 'x', hours: hasHours(it) ? parseNum(it.hours) : '', rate: hasHours(it) && String(it.rate ?? '').trim() !== '' ? parseNum(it.rate) : '' });
  if (!quiet) toast(dup.length ? 'Vorlage aktualisiert' : 'Als Vorlage gespeichert');
}

const tplMatches = (a, q) => !q || [a.title, a.desc, a.group].join(' ').toLowerCase().includes(q.toLowerCase());
const tplLabel = (a) => a.title || (a.desc || '').split('\n')[0].slice(0, 80);

// KI-Assistent: Beschreibung (Text oder Sprache) → Positionsvorschläge zum Prüfen
function aiSheet(d, c, onApply) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  const hasKey = !!getAiKey();
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  ov.innerHTML = `<div class="sheet ai-sheet"><div class="bar"><h2>✨ Mit KI ausfüllen</h2><button class="link" data-close>Schließen</button></div>
    ${hasKey ? '' : '<p class="info">Noch kein API-Schlüssel auf diesem Gerät. Bitte zuerst unter <a href="#/firma/' + c.id + '" data-close>Einstellungen → KI-Assistent</a> eintragen.</p>'}
    <label>Was wurde gemacht bzw. soll angeboten werden?
      <textarea id="aiText" rows="5" placeholder="z. B. Heizkörper im Bad getauscht, 2 Monteure je 3 Stunden, 25 km Anfahrt, Thermostatkopf und 2 Ventile verbaut"></textarea></label>
    <div class="actions">
      ${SR ? '<button type="button" class="btn" id="aiMic">🎤 Sprechen</button>' : '<small class="muted">Tipp: Mit dem Mikrofon der Tastatur kannst du auch diktieren.</small>'}
      <button type="button" class="btn primary" id="aiGo" ${hasKey ? '' : 'disabled'}>Vorschläge holen</button>
    </div>
    <div id="aiOut"></div></div>`;
  document.body.appendChild(ov);
  const close = () => {
    rec?.stop();
    ov.remove();
  };
  ov.addEventListener('click', (e) => {
    if (e.target === ov || e.target.closest('[data-close]')) close();
  });
  const ta = $('#aiText', ov);
  ta.focus();

  let rec;
  if (SR) {
    const mic = $('#aiMic', ov);
    mic.onclick = () => {
      if (rec) return rec.stop();
      rec = new SR();
      rec.lang = 'de-DE';
      rec.continuous = true;
      rec.interimResults = false;
      const base = ta.value ? ta.value.trimEnd() + ' ' : '';
      let said = '';
      rec.onresult = (ev) => {
        said = Array.from(ev.results).map((r) => r[0].transcript).join(' ');
        ta.value = base + said;
      };
      rec.onerror = (ev) => toast('Spracheingabe: ' + (ev.error === 'not-allowed' ? 'Mikrofon nicht erlaubt' : ev.error), 'err');
      rec.onend = () => {
        rec = null;
        mic.textContent = '🎤 Sprechen';
        mic.classList.remove('rec');
      };
      rec.start();
      mic.textContent = '⏹ Stopp';
      mic.classList.add('rec');
    };
  }

  let result = [];
  $('#aiGo', ov).onclick = async () => {
    const text = ta.value.trim();
    if (!text) return toast('Bitte zuerst beschreiben, was gemacht wurde', 'err');
    rec?.stop();
    const go = $('#aiGo', ov);
    const out = $('#aiOut', ov);
    go.disabled = true;
    go.textContent = 'KI denkt nach …';
    out.innerHTML = '<p class="muted">Das dauert meist 10 bis 30 Sekunden.</p>';
    try {
      const { suggestPositions } = await import('./ai.js');
      const templates = db.all('article', (a) => a.companyId === companyId);
      const res = await suggestPositions({ text, kind: d.kind, templates, company: c, customer: d.customerSnapshot || db.get(d.customerId) });
      result = res.positions;
      out.innerHTML = result.length
        ? `${res.note ? `<p class="info">${esc(res.note)}</p>` : ''}
          <ul class="ai-list">${result
            .map(
              (p, i) => `<li><label><input type="checkbox" data-i="${i}" checked>
                <div><b>${esc(p.title || p.desc.split('\n')[0])}</b>${p.template ? ' <span class="badge">Vorlage</span>' : ''}${p.estimated ? ' <span class="badge warn">Preis geschätzt</span>' : ''}
                <br><small>${esc(p.desc).slice(0, 220)}</small></div>
                <div class="right">${fmtNum(p.qty)} ${esc(unitLabel(p.unit))}<br><b>${eur(p.qty * p.price)}</b><br><small>je ${eur(p.price)}</small></div></label></li>`,
            )
            .join('')}</ul>
          <div class="actions"><button type="button" class="btn primary" id="aiTake">Ausgewählte übernehmen</button></div>
          <p class="muted"><small>Bitte Mengen und Preise prüfen. Du kannst alles danach noch ändern.</small></p>`
        : `<p class="info">Keine Positionen gefunden. ${esc(res.note || '')}</p>`;
      $('#aiTake', ov) &&
        ($('#aiTake', ov).onclick = () => {
          const picked = $$('[data-i]', ov).filter((cb) => cb.checked).map((cb) => result[Number(cb.dataset.i)]);
          if (!picked.length) return toast('Nichts ausgewählt', 'err');
          onApply(
            picked.map((p) => ({
              id: uid(),
              title: p.title || '',
              desc: p.desc || '',
              qty: fmtNum(p.qty),
              unit: p.unit || 'H87',
              price: p.price,
              vat: p.template?.vat ?? c.defaultVat ?? 19,
            })),
          );
          for (const p of picked) if (p.template) db.put({ ...p.template, usage: (p.template.usage || 0) + 1 }, { silent: true });
          close();
          toast(picked.length + ' Position(en) übernommen');
        });
    } catch (e) {
      console.error(e);
      out.innerHTML = `<p class="info err">${esc(e.message)}</p>`;
    } finally {
      go.disabled = false;
      go.textContent = 'Vorschläge holen';
    }
  };
}

function pickTemplate(onPick) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="sheet"><div class="bar"><h2>Vorlage einfügen</h2><button class="link" data-close>Schließen</button></div>
    <div id="tplGrps"></div><input class="search" placeholder="Suchen …" id="tplQ"><ul class="list" id="tplList"></ul></div>`;
  document.body.appendChild(ov);
  const all = db.all('article', (a) => a.companyId === companyId).sort((a, b) => (b.usage || 0) - (a.usage || 0) || tplLabel(a).localeCompare(tplLabel(b)));
  const groups = tplGroups();
  let grp = sessionStorage.getItem('pickGrp') || '';
  if (grp && grp !== NO_GROUP && !groups.includes(grp)) grp = '';
  let lastQ = '';
  const renderGrps = () => {
    $('#tplGrps', ov).innerHTML = groups.length ? groupChips(groups, grp, 'data-pg') : '';
    $$('[data-pg]', ov).forEach((b) => (b.onclick = () => {
      grp = b.dataset.pg;
      sessionStorage.setItem('pickGrp', grp);
      renderGrps();
      render(lastQ);
    }));
  };
  const item = (a) => `<li><a href="javascript:void 0" data-id="${a.id}"><div><b>${esc(tplLabel(a))}</b><br><small>${esc((a.title ? a.desc : '') || '').slice(0, 120)}</small></div><div class="right">${eur(a.price)}<br><small>je ${esc(unitLabel(a.unit))}</small></div></a></li>`;
  const render = (q) => {
    lastQ = q;
    const list = all.filter((a) => tplMatches(a, q) && inGroup(a, grp));
    $('#tplList', ov).innerHTML = !list.length
      ? '<li class="empty" style="padding:1rem">Keine Vorlagen gefunden. Speichere Positionen mit „☆ Vorlage“.</li>'
      : !grp && groups.length
        ? byGroup(list).map(([g, arr]) => `<li class="subhead">${esc(g || 'Ohne Gruppe')}</li>${arr.map(item).join('')}`).join('')
        : list.map(item).join('');
  };
  renderGrps();
  render('');
  const close = () => ov.remove();
  ov.addEventListener('click', (e) => {
    if (e.target === ov || e.target.closest('[data-close]')) return close();
    const a = e.target.closest('[data-id]');
    if (a) {
      onPick(db.get(a.dataset.id));
      close();
      toast('Position eingefügt');
    }
  });
  $('#tplQ', ov).oninput = (e) => render(e.target.value);
  $('#tplQ', ov).focus();
}

const NO_GROUP = '__none';
const tplGroups = () => [...new Set(db.all('article', (a) => a.companyId === companyId).map((a) => (a.group || '').trim()).filter(Boolean))].sort((x, y) => x.localeCompare(y, 'de'));
const inGroup = (a, g) => !g || (g === NO_GROUP ? !(a.group || '').trim() : (a.group || '').trim() === g);
// Liste nach Gruppen gliedern: [[Gruppenname|'', Vorlagen], …], „Ohne Gruppe“ zuletzt
const byGroup = (list) => {
  const m = new Map();
  for (const a of list) {
    const g = (a.group || '').trim();
    if (!m.has(g)) m.set(g, []);
    m.get(g).push(a);
  }
  return [...m].sort(([x], [y]) => (!x ? 1 : !y ? -1 : x.localeCompare(y, 'de')));
};
const groupChips = (groups, cur, attr) =>
  `<div class="segs tpl-segs">${[['', 'Alle'], ...groups.map((g) => [g, g]), [NO_GROUP, 'Ohne Gruppe']]
    .map(([k, l]) => `<button type="button" class="seg ${k === cur ? 'on' : ''}" ${attr}="${esc(k)}">${esc(l)}</button>`)
    .join('')}</div>`;

function viewTemplates() {
  const ss = (k, v) => (v === undefined ? sessionStorage.getItem(k) || '' : v ? sessionStorage.setItem(k, v) : sessionStorage.removeItem(k));
  const q = ss('tplQ');
  const groups = tplGroups();
  let grp = ss('tplGroup');
  if (grp && grp !== NO_GROUP && !groups.includes(grp)) grp = '';
  const sel = ss('tplSel') === '1';
  const list = db
    .all('article', (a) => a.companyId === companyId)
    .filter((a) => tplMatches(a, q) && inGroup(a, grp))
    .sort((a, b) => tplLabel(a).localeCompare(tplLabel(b), 'de'));
  const editId = ss('tplEdit');
  const ed = editId === 'neu' ? { type: 'article', companyId, unit: 'H87', vat: company().defaultVat ?? 19, group: grp && grp !== NO_GROUP ? grp : '' } : editId ? db.get(editId) : null;
  const dl = `<datalist id="grpList">${groups.map((g) => `<option value="${esc(g)}">`).join('')}</datalist>`;
  const row = (a) =>
    sel
      ? `<li><label class="row sel-row"><input type="checkbox" data-sel="${a.id}"><div class="row-main"><b>${esc(tplLabel(a))}</b><small>${esc(a.group || 'Ohne Gruppe')}</small></div><div class="right"><b class="amount">${eur(a.price)}</b></div></label></li>`
      : `<li><a class="row" href="javascript:void 0" data-edit="${a.id}"><span class="row-ic" data-k="${'vorlagen'}">${icon('vorlagen')}</span><div class="row-main"><b>${esc(tplLabel(a))}</b><small>${esc((a.title ? a.desc : '') || '').slice(0, 140)}</small></div><div class="right"><b class="amount">${eur(a.price)}</b><br><small class="muted">je ${esc(unitLabel(a.unit))}</small></div>${icon('chevron', 'chev')}</a></li>`;
  const section = ([g, arr]) => `<section class="group">
      <div class="group-head"><div class="gh-date"><b>${esc(g || 'Ohne Gruppe')}</b></div>
        <div class="gh-pills"><span class="pill">${arr.length} ${arr.length === 1 ? 'Vorlage' : 'Vorlagen'}</span>${g && !sel ? `<button type="button" class="link" data-ren="${esc(g)}">Umbenennen</button><button type="button" class="link danger" data-ungroup="${esc(g)}">Auflösen</button>` : ''}</div></div>
      <ul class="list flat">${arr.map(row).join('')}</ul></section>`;
  shell(`
  ${pageHead('Positionsvorlagen', `<button class="btn" id="selMode">${sel ? 'Fertig' : 'Gruppen zuordnen'}</button>${clipLabel() ? `<button class="btn" id="pasteTpl">${clipLabel().replace('+ Einfügen', '+ Kopierte als Vorlage')}</button>` : ''}<button class="btn primary" id="newTpl">+ Neue Vorlage</button>`)}
  <p class="muted">Häufige Leistungen hier ablegen oder im Beleg bei einer Position auf „☆ Vorlage“ tippen. Im Beleg fügst du sie mit „+ Aus Vorlagen“ ein. Mit Gruppen (z. B. Heizung, Sanitär, Material) behältst du den Überblick.</p>
  ${dl}
  ${ed ? (normMarkup(ed), '') : ''}
  ${ed ? `<form id="tf" class="grid card">
    ${field('Kurztext', 'title', ed.title, { full: true })}
    ${field('Beschreibung', 'desc', ed.desc, { type: 'textarea', full: true })}
    ${field('Gruppe', 'group', ed.group || '', { attrs: 'list="grpList" autocomplete="off" placeholder="z. B. Heizung – neue Gruppe einfach eintippen"' })}
    ${select('Einheit', 'unit', ed.unit, UNITS.map((u) => ({ value: u.code, label: u.label })))}
    ${field('Einkaufspreis netto € (intern)', 'ek', hasEk(ed) ? String(ed.ek).replace('.', ',') : '', { attrs: 'inputmode="decimal" placeholder="optional"' })}
    <label class="field"><span>Aufschlag</span><span class="mk-pair"><input name="markup" inputmode="decimal" value="${esc(String(ed.markup ?? '').replace('.', ','))}" placeholder="z. B. 1,5"><select name="markupType"><option value="x" ${ed.markupType !== '€' ? 'selected' : ''}>Faktor</option><option value="€" ${ed.markupType === '€' ? 'selected' : ''}>€</option></select></span></label>
    ${field('Monteurstunden je Einheit', 'hours', hasHours(ed) ? String(ed.hours).replace('.', ',') : '', { attrs: 'inputmode="decimal" placeholder="optional"' })}
    ${field('Stundensatz €', 'rate', String(ed.rate ?? '').replace('.', ','), { attrs: `inputmode="decimal" placeholder="${parseNum(company().regie?.rate) ? fmtNum(parseNum(company().regie.rate)) + ' (Standard)' : 'leer = Standard'}"` })}
    ${field('Einzelpreis netto € (Verkauf)', 'price', ed.price != null ? String(ed.price).replace('.', ',') : '', { attrs: 'inputmode="decimal"' })}
    ${select('USt', 'vat', ed.vat ?? company().defaultVat ?? 19, vatRates(company(), ed.vat).map((v) => ({ value: v, label: fmtNum(v) + ' %' })))}
    <div class="actions full"><button class="btn primary">Speichern</button><button type="button" class="btn" id="tplCancel">Abbrechen</button>${ed.id ? '<button type="button" class="btn" id="tplDup">Duplizieren</button><button type="button" class="btn danger" id="tplDel">Löschen</button>' : ''}</div>
  </form>` : ''}
  ${sel ? `<div class="card sel-bar"><span id="selN">0 ausgewählt</span><input id="selGrp" list="grpList" autocomplete="off" placeholder="Gruppe wählen oder neu eintippen"><button type="button" class="btn primary" id="selApply">Zuordnen</button><button type="button" class="btn" id="selNone">Aus Gruppe nehmen</button></div>` : ''}
  <div class="toolbar">${groupChips(groups, grp, 'data-grp')}${searchBox('q', q, 'Vorlagen suchen …')}</div>
  ${list.length ? (grp ? `<ul class="list">${list.map(row).join('')}</ul>` : byGroup(list).map(section).join('')) : '<p class="empty">Keine Vorlagen.</p>'}
  `, 'vorlagen');
  const reopen = (id) => {
    ss('tplEdit', id || '');
    viewTemplates();
  };
  $('#newTpl').onclick = () => reopen('neu');
  $('#pasteTpl') && ($('#pasteTpl').onclick = async () => {
    const items = clipGet().filter((x) => x.type !== 'title' && (x.title || x.desc));
    for (const it of items) await saveTemplate(it, { asNew: true, quiet: true });
    toast(items.length === 1 ? 'Als Vorlage eingefügt' : `${items.length} Vorlagen eingefügt`);
    viewTemplates();
  });
  $('#selMode').onclick = () => {
    ss('tplSel', sel ? '' : '1');
    reopen(null);
  };
  $$('[data-grp]').forEach((b) => (b.onclick = () => {
    ss('tplGroup', b.dataset.grp);
    viewTemplates();
  }));
  $$('[data-edit]').forEach((a) => (a.onclick = () => reopen(a.dataset.edit)));
  const setGroup = async (ids, g) => {
    for (const id of ids) {
      const a = db.get(id);
      if (a) await db.put({ ...a, group: g });
    }
  };
  $$('[data-ren]').forEach((b) => (b.onclick = async () => {
    const old = b.dataset.ren;
    const nu = prompt(`Gruppe „${old}“ umbenennen in:`, old)?.trim();
    if (!nu || nu === old) return;
    await setGroup(db.all('article', (a) => a.companyId === companyId && (a.group || '').trim() === old).map((a) => a.id), nu);
    toast('Gruppe umbenannt');
    viewTemplates();
  }));
  $$('[data-ungroup]').forEach((b) => (b.onclick = async () => {
    const g = b.dataset.ungroup;
    if (!confirm(`Gruppe „${g}“ auflösen? Die Vorlagen bleiben erhalten und stehen dann unter „Ohne Gruppe“.`)) return;
    await setGroup(db.all('article', (a) => a.companyId === companyId && (a.group || '').trim() === g).map((a) => a.id), '');
    toast('Gruppe aufgelöst');
    viewTemplates();
  }));
  if (sel) {
    const picked = () => $$('[data-sel]').filter((c) => c.checked).map((c) => c.dataset.sel);
    $$('[data-sel]').forEach((c) => (c.onchange = () => ($('#selN').textContent = picked().length + ' ausgewählt')));
    const apply = async (g) => {
      const ids = picked();
      if (!ids.length) return toast('Bitte zuerst Vorlagen anhaken', 'err');
      await setGroup(ids, g);
      toast(g ? `${ids.length} Vorlage(n) → ${g}` : `${ids.length} Vorlage(n) ohne Gruppe`);
      viewTemplates();
    };
    $('#selApply').onclick = () => {
      const g = $('#selGrp').value.trim();
      if (!g) return toast('Bitte eine Gruppe eintippen oder wählen', 'err');
      apply(g);
    };
    $('#selNone').onclick = () => apply('');
  }
  if (ed) {
    $('#tf').onsubmit = async (e) => {
      e.preventDefault();
      const f = formData(e.target);
      const ekOn = hasEk(f);
      await db.put({ ...ed, ...f, group: (f.group || '').trim(), price: parseNum(f.price), vat: Number(f.vat), ek: ekOn ? parseNum(f.ek) : '', markup: ekOn ? parseNum(f.markup) : '', markupType: f.markupType || 'x', hours: hasHours(f) ? parseNum(f.hours) : '', rate: String(f.rate ?? '').trim() !== '' ? parseNum(f.rate) : '' });
      toast('Vorlage gespeichert');
      reopen(null);
    };
    // Verkaufspreis aus EK + Aufschlag live errechnen
    const tf = $('#tf');
    tf.addEventListener('input', (e) => {
      const n = e.target.name;
      const v = { ek: tf.ek.value, markup: tf.markup.value, markupType: tf.markupType.value, price: tf.price.value, hours: tf.hours.value, rate: tf.rate.value };
      if (!calcActive(v)) return;
      const back = () => (tf.markup.value = String(markupFrom(v.ek, parseNum(v.price) - laborPrice(v, company()), v.markupType)).replace('.', ','));
      if (n === 'markupType') hasEk(v) && back();
      else if (['ek', 'markup', 'hours', 'rate'].includes(n)) tf.price.value = String(calcPrice(v, company())).replace('.', ',');
      else if (n === 'price' && hasEk(v)) back();
    });
    tf.markupType.addEventListener('change', () => tf.markupType.dispatchEvent(new Event('input', { bubbles: true })));
    $('#tplDup') && ($('#tplDup').onclick = async () => {
      const f = formData($('#tf'));
      const ekOn = hasEk(f);
      const copy = { ...ed, ...f, id: uid(), usage: 0, title: f.title ? f.title + ' (Kopie)' : '', desc: f.title ? f.desc : (f.desc || '') + ' (Kopie)', group: (f.group || '').trim(), price: parseNum(f.price), vat: Number(f.vat), ek: ekOn ? parseNum(f.ek) : '', markup: ekOn ? parseNum(f.markup) : '', markupType: f.markupType || 'x', hours: hasHours(f) ? parseNum(f.hours) : '', rate: String(f.rate ?? '').trim() !== '' ? parseNum(f.rate) : '' };
      await db.put(copy);
      toast('Vorlage dupliziert – du bearbeitest jetzt die Kopie');
      reopen(copy.id);
    });
    $('#tplCancel').onclick = () => reopen(null);
    $('#tplDel') && ($('#tplDel').onclick = async () => {
      if (!confirm('Vorlage löschen?')) return;
      await db.remove(ed.id);
      reopen(null);
    });
  }
  const qi = $('#q');
  qi.oninput = debounce(() => {
    ss('tplQ', qi.value);
    viewTemplates();
    const n = $('#q');
    n.focus();
    n.setSelectionRange(n.value.length, n.value.length);
  }, 250);
}

// ---------- Firma ----------
async function viewCompany(id) {
  const isNew = id === 'neu';
  const c = isNew
    ? { id: uid(), type: 'company', country: 'DE', paymentDays: 14, defaultVat: 19, layout2: { ...LAYOUT_DEFAULTS } }
    : db.get(id);
  if (!c) return go('#/einstellungen');
  const L = { ...LAYOUT_DEFAULTS, ...(c.layout2 || {}) };
  const lh = c.letterheadFileId ? await db.getFile(c.letterheadFileId) : null;
  const logoF = c.logoFileId ? await db.getFile(c.logoFileId) : null;
  const pfx = (k) => {
    const v = n[k]?.prefix;
    return !v || OLD_PREFIXES.includes(v) ? KINDS[k].prefix : v;
  };
  const n = c.numbering || {};
  const t = c.texts || {};
  shell(`
  <h1>${isNew ? 'Neue Firma' : esc(c.name)}</h1>
  <form id="f">
    <h2>Stammdaten</h2>
    <div class="grid">
      ${field('Firmenname *', 'name', c.name, { attrs: 'required' })}
      ${field('Inhaber / Geschäftsführer', 'owner', c.owner)}
      ${field('Straße, Nr. *', 'street', c.street)}
      ${field('PLZ *', 'zip', c.zip)}
      ${field('Ort *', 'city', c.city)}
      ${field('Land (ISO)', 'country', c.country || 'DE', { attrs: 'maxlength="2"' })}
      ${field('Ansprechpartner (E-Rechnung)', 'contactName', c.contactName)}
      ${field('Telefon', 'phone', c.phone, { type: 'tel' })}
      ${field('E-Mail', 'email', c.email, { type: 'email' })}
      ${field('Webseite', 'web', c.web)}
      ${field('Steuernummer', 'taxNumber', c.taxNumber)}
      ${field('USt-IdNr.', 'vatId', c.vatId)}
      ${field('Handelsregister / HWK', 'register', c.register, { hint: 'z. B. „Amtsgericht X HRB 123“ oder „Handwerkskammer X“' })}
      <label class="field check"><input type="checkbox" name="smallBusiness" ${c.smallBusiness ? 'checked' : ''}><span>Kleinunternehmer (§ 19 UStG)</span></label>
    </div>
    <h2>Bank</h2>
    <div class="grid">
      ${field('Bank', 'bankName', c.bankName)}
      ${field('IBAN', 'iban', c.iban)}
      ${field('BIC', 'bic', c.bic)}
      ${field('Kontoinhaber (falls abweichend)', 'accountHolder', c.accountHolder)}
      <label class="field check full"><input type="checkbox" name="payQr" ${c.payQr ? 'checked' : ''}><span>QR-Code zum Bezahlen auf neue Rechnungen und Mahnungen drucken</span></label>
      <p class="muted small full">Der Kunde scannt den Code mit seiner Banking-App, Empfänger, IBAN, Betrag und Rechnungsnummer sind dann ausgefüllt. Bei jeder Rechnung kannst du ihn einzeln an- oder abschalten.</p>
    </div>
    <h2>Zahlungserinnerung und Mahnung</h2>
    <p class="muted">Vorgaben für neue Schreiben. Im einzelnen Schreiben kannst du alles noch ändern. Platzhalter: {NUMMER}, {DATUM} und {FAELLIG} der Rechnung, {BETRAG} = offener Betrag samt Mahngebühr, {FRIST} = neue Zahlungsfrist.</p>
    <div class="grid">${dunningSettingsHtml(c)}</div>
    <h2>Logo & Fußzeile</h2>
    <p class="muted">Lade dein Logo hoch (PNG oder JPG). Es steht oben rechts auf der ersten Seite. Die Fußzeile wird aus deinen Stammdaten erzeugt oder du schreibst sie selbst (eine Zeile pro Zeile).</p>
    <div class="letterhead">
      ${logoF ? `<p>Logo: <b>${esc(logoF.name)}</b> <button type="button" class="link danger" id="logoRemove">entfernen</button></p>` : '<p>Kein Logo hinterlegt.</p>'}
      <input type="file" id="logoFile" accept="image/png,image/jpeg">
    </div>
    <div class="grid">
      ${field('Logo links (mm)', 'layout2.logoX', L.logoX, { type: 'number' })}
      ${field('Logo oben (mm)', 'layout2.logoY', L.logoY, { type: 'number' })}
      ${field('Logo Breite (mm)', 'layout2.logoW', L.logoW, { type: 'number' })}
      ${field('Logo Höhe (mm)', 'layout2.logoH', L.logoH, { type: 'number' })}
      ${field('Zusatz in der Fußzeile', 'footerExtra', c.footerExtra, { hint: 'z. B. „Meisterbetrieb“' })}
      ${field('Fußzeile (frei, optional)', 'footerText', c.footerText, { type: 'textarea', full: true, hint: 'leer = automatisch: Firma • Inhaber • Adresse / Bank • IBAN • BIC • USt-ID / Tel. • Mail • Web' })}
    </div>
    <h2>Briefbogen (Alternative zu Logo & Fußzeile)</h2>
    <p class="muted">Hast du einen fertigen Briefbogen als PDF (Seite 2 = Folgeseite) oder Bild, kannst du ihn hier hinterlegen. Dann werden Logo und Fußzeile von oben nicht gedruckt.</p>
    <div class="letterhead">
      ${lh ? `<p>Aktuell: <b>${esc(lh.name)}</b> <button type="button" class="link danger" id="lhRemove">entfernen</button></p>` : '<p>Kein Briefbogen hinterlegt.</p>'}
      <input type="file" id="lhFile" accept="application/pdf,image/png,image/jpeg">
    </div>
    <h2>Seitenaufbau</h2>
    <div class="grid">
      ${field('Absenderzeile über der Anschrift', 'senderLine', c.senderLine, { full: true, hint: 'leer = automatisch, z. B. „Firma • Straße • PLZ Ort“' })}
      ${field('Absenderzeile ab (mm von oben)', 'layout2.addressTop', L.addressTop, { type: 'number' })}
      ${field('Kundennr./Datum ab (mm)', 'layout2.infoTop', L.infoTop, { type: 'number' })}
      ${field('Überschrift ab (mm)', 'layout2.contentTop', L.contentTop, { type: 'number' })}
      ${field('Folgeseiten beginnen ab (mm)', 'layout2.followTop', L.followTop, { type: 'number' })}
      ${field('Rand unten frei (mm)', 'layout2.bottom', L.bottom, { type: 'number' })}
      ${field('Fußzeile Abstand unten (mm)', 'layout2.footerBottom', L.footerBottom ?? 7, { type: 'number', hint: 'kleiner = weiter nach unten' })}
      ${field('Rand links (mm)', 'layout2.marginLeft', L.marginLeft, { type: 'number' })}
      ${field('Rand rechts (mm)', 'layout2.marginRight', L.marginRight, { type: 'number' })}
      <label class="field check"><input type="checkbox" name="layout2.foldMarks" ${L.foldMarks ? 'checked' : ''}><span>Falz- und Lochmarken</span></label>
      <label class="field check"><input type="checkbox" name="layout2.letterheadAllPages" ${L.letterheadAllPages ? 'checked' : ''}><span>Briefbogen auf allen Seiten</span></label>
    </div>
    <h2>Nummern & Vorgaben</h2>
    <div class="grid">
      ${field('Rechnungsnummer: Vorsatz', 'numbering.rechnung.prefix', pfx('rechnung'), { hint: '{JJ} = Jahr zweistellig (26), {JAHR} = 2026' })}
      ${field('Rechnungsnummer: Stellen der lfd. Nr.', 'numbering.rechnung.digits', n.rechnung?.digits ?? KINDS.rechnung.digits, { type: 'number', hint: `nächste Rechnung: <b>${esc(isNew ? '' : nextNumber('rechnung', c))}</b>` })}
      ${field('Nächste lfd. Rechnungsnr. in diesem Jahr', 'numbering.rechnung.start', n.rechnung?.startYear == new Date().getFullYear() ? n.rechnung?.start ?? '' : '', { type: 'number', hint: 'z. B. 9 → 2609, wenn du bisher bis 2608 geschrieben hast' })}
      ${isNew ? '' : `<p class="muted small full">Die Jahreszahl richtet sich nach dem <b>Rechnungsdatum</b>: Eine Rechnung mit Datum im Jahr ${new Date().getFullYear() + 1} bekommt beim Abschließen <b>${esc(nextNumber('rechnung', c, (new Date().getFullYear() + 1) + '-01-01'))}</b>. So kannst du Rechnungen fürs neue Jahr schon jetzt vorbereiten.</p>`}
      ${isNew ? '' : `<p class="muted small full">Stornorechnungen haben einen eigenen Nummernkreis, nächste: <b>${esc(nextNumber('storno', c))}</b> (Datei S${esc(nextNumber('storno', c))}.pdf)</p>`}
      ${field('Angebotsnummer: Vorsatz', 'numbering.angebot.prefix', pfx('angebot'))}
      ${field('Angebotsnummer: Stellen', 'numbering.angebot.digits', n.angebot?.digits ?? KINDS.angebot.digits, { type: 'number' })}
      ${field('Auftragsnummer: Vorsatz', 'numbering.auftrag.prefix', pfx('auftrag'))}
      ${field('Auftragsnummer: Stellen', 'numbering.auftrag.digits', n.auftrag?.digits ?? KINDS.auftrag.digits, { type: 'number' })}
      ${field('Präfix Kundennummer', 'customerPrefix', c.customerPrefix ?? 'K-')}
      ${field('Zahlungsziel (Tage)', 'paymentDays', c.paymentDays ?? 14, { type: 'number' })}
      ${field('Angebot gültig (Tage)', 'offerValidDays', c.offerValidDays ?? 30, { type: 'number' })}
      ${field('Umsatzsteuersätze in %', 'vatRates', c.vatRates ?? '19; 7; 0', { hint: 'mit Semikolon getrennt, z. B. „19; 7; 0“. Bei einer Steueränderung hier anpassen und Standard-USt. neu wählen. Alte Belege behalten ihren Satz.' })}
      ${select('Standard-USt.', 'defaultVat', c.defaultVat ?? 19, vatRates(c, c.defaultVat).map((v) => ({ value: v, label: fmtNum(v) + ' %' })))}
    </div>
    <h2>Darstellung</h2>
    <div class="grid">
      ${select('Farbschema', 'uiColors', c.uiColors === 'klassisch' ? 'klassisch' : 'farbig', [{ value: 'farbig', label: 'Farbig (Bereiche in eigenen Farben)' }, { value: 'klassisch', label: 'Klassisch (ruhig, grün/grau)' }])}
      <p class="muted full">Gilt für diese Firma auf allen Geräten. Hell/Dunkel stellst du unten links in der Seitenleiste um.</p>
    </div>
    <h2>KI-Assistent</h2>
    <div class="grid">
      <label class="full">Anthropic API-Schlüssel (nur auf diesem Gerät gespeichert)
        <input type="password" id="aiKey" autocomplete="off" spellcheck="false" placeholder="sk-ant-…" value="${esc(getAiKey())}">
        <small class="muted">Der Schlüssel wird nicht synchronisiert und nicht in Belegen gespeichert. Auf jedem Gerät einmal eintragen. Schlüssel erstellen unter <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a>.</small>
      </label>
    </div>
    <h2>Regiebericht</h2>
    <div class="grid">
      ${field('Standard-Stundensatz (netto €)', 'regie.rate', c.regie?.rate ?? '', { attrs: 'inputmode="decimal"', hint: 'gilt für Monteure ohne eigenen Stundensatz (Stammdaten → Monteure)' })}
      ${TRAVEL.filter((t) => t.km).map((t) => field(`Fahrtkosten bis ${t.km} km (netto €)`, 'regie.travel' + t.km, c.regie?.['travel' + t.km] ?? t.def, { attrs: 'inputmode="decimal"' })).join('')}
      ${field('Hinweise und Bestätigung über der Unterschrift', 'regie.legalText', c.regie?.legalText ?? REGIE_LEGAL_DEFAULT, { type: 'textarea', full: true })}
    </div>
    <h2>Standardtexte</h2>
    <p class="muted">Mit dem Schalter legst du fest, ob ein Text automatisch in neue Belege übernommen wird.</p>
    <div class="grid">
      ${textField(c, 'Einleitung Angebot', 'angebotIntro', 'texts.angebotIntro', t.angebotIntro ?? defaultIntro('angebot'))}
      ${textField(c, 'Einleitung Auftrag', 'auftragIntro', 'texts.auftragIntro', t.auftragIntro ?? defaultIntro('auftrag'))}
      ${textField(c, 'Einleitung Rechnung', 'rechnungIntro', 'texts.rechnungIntro', t.rechnungIntro ?? defaultIntro('rechnung'))}
      ${textField(c, 'Zahlungsbedingungen', 'paymentTerms', 'texts.paymentTerms', t.paymentTerms ?? 'Bitte überweisen Sie den Rechnungsbetrag bis zum {FAELLIG} ohne Abzug auf unser Konto.', '{FAELLIG} = Fälligkeitsdatum der Rechnung, {ZIEL} = Zahlungsziel („14 Tage“). Auf Angeboten/Aufträgen wird „bis zum {FAELLIG}“ automatisch zu „innerhalb von 14 Tagen nach Rechnungsdatum“.')}
      ${textField(c, 'Schlusstext', 'outro', 'texts.outro', t.outro ?? 'Mit freundlichen Grüßen')}
      ${textField(c, 'Hinweis auf Rechnungen an Privatkunden', 'privateNotice', 'privateNotice', c.privateNotice ?? 'Bei Leistungen an einem Grundstück: Sie sind gesetzlich verpflichtet, diese Rechnung zwei Jahre aufzubewahren (§ 14b UStG).', 'wird nur gedruckt, wenn der Kunde keine USt-IdNr. hat')}
      ${textField(c, 'Zusatztext (z. B. AGB, Eigentumsvorbehalt)', 'extraText', 'texts.extraText', t.extraText ?? '')}
      <div id="customTexts" class="full">${(c.customTexts || []).map(ctBlock).join('')}</div>
      <div class="actions full"><button type="button" class="btn" id="addCt">+ Eigenes Textfeld</button></div>
    </div>
    <div class="actions sticky"><button class="btn primary">Speichern</button>
      <button type="button" class="btn" id="preview">Probe-PDF (nur Layout, keine E-Rechnung)</button>
      <label class="btn">Firmenprofil laden<input type="file" id="profileIn" accept="application/json,.json" hidden></label>
      ${isNew ? '' : '<button type="button" class="btn" id="profileOut">Firmenprofil sichern</button>'}
      ${isNew ? '' : '<button type="button" class="btn danger push-right" id="del">Firma löschen</button>'}</div>
  </form>`, 'settings');

  makeCollapsible($('#f'), isNew);
  $('#aiKey')?.addEventListener('change', (e) => {
    setAiKey(e.target.value);
    toast(e.target.value.trim() ? 'API-Schlüssel auf diesem Gerät gespeichert' : 'API-Schlüssel entfernt');
  });

  const collect = () => {
    const data = formData($('#f'));
    const out = { ...c, layout2: { ...L }, numbering: structuredClone(c.numbering || {}), texts: { ...(c.texts || {}) }, textsOn: { ...(c.textsOn || {}) }, textsKinds: structuredClone(c.textsKinds || {}), dunning: structuredClone(c.dunning || {}) };
    out.customTexts = $$('#customTexts [data-ct]').map((el) => ({
      id: el.dataset.ct,
      label: $('.ct-label', el).value.trim(),
      text: $('.ct-text', el).value,
      on: $('.ct-on', el).checked,
      kinds: Object.fromEntries($$('.ct-kind', el).map((cb) => [cb.dataset.kind, cb.checked])),
    }));
    for (const [k, v] of Object.entries(data)) {
      const parts = k.split('.');
      let o = out;
      while (parts.length > 1) o = o[parts[0]] ||= {}, parts.shift();
      o[parts[0]] = v;
    }
    for (const [k, v] of Object.entries(LAYOUT_DEFAULTS)) if (typeof v === 'number') out.layout2[k] = Number(out.layout2[k]);
    for (const k of Object.keys(KINDS)) {
      const nk = (out.numbering[k] ||= {});
      nk.digits = Number(nk.digits) || KINDS[k].digits;
    }
    const st = out.numbering.rechnung;
    if (st.start) {
      st.start = Number(st.start);
      st.startYear = new Date().getFullYear();
    }
    out.paymentDays = Number(out.paymentDays);
    out.offerValidDays = Number(out.offerValidDays);
    out.defaultVat = Number(out.defaultVat);
    out.country = (out.country || 'DE').toUpperCase();
    return out;
  };

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const saved = await db.put(collect());
    if (isNew || !companyId) {
      companyId = saved.id;
      localStorage.setItem('companyId', companyId);
    }
    toast('Firma gespeichert');
    go('#/einstellungen');
  };
  $('#lhFile').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) return toast('Datei zu groß (max. 8 MB)', 'err');
    const f = await db.putFile({ name: file.name, mime: file.type, data: file });
    const saved = await db.put({ ...collect(), letterheadFileId: f.id });
    if (!companyId) companyId = saved.id;
    toast('Briefkopf gespeichert');
    viewCompany(saved.id);
  };
  $('#f').addEventListener('change', (e) => {
    const cb = e.target.closest('.switch input');
    if (!cb) return;
    cb.closest('[data-textfield]').classList.toggle('off', !cb.checked);
    cb.parentElement.querySelector('.sw-label').textContent = cb.checked ? 'ein' : 'aus';
  });
  $('#addCt').onclick = () => {
    $('#customTexts').insertAdjacentHTML('beforeend', ctBlock({ id: uid() }));
    $('#customTexts [data-ct]:last-child .ct-label').focus();
  };
  $('#customTexts').addEventListener('click', (e) => {
    if (e.target.closest('.ct-del') && confirm('Textfeld entfernen?')) e.target.closest('[data-ct]').remove();
  });
  $('#logoFile').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) return toast('Datei zu groß (max. 4 MB)', 'err');
    const f = await db.putFile({ name: file.name, mime: file.type, data: file });
    const saved = await db.put({ ...collect(), logoFileId: f.id });
    if (!companyId) companyId = saved.id;
    toast('Logo gespeichert');
    viewCompany(saved.id);
  };
  $('#logoRemove') && ($('#logoRemove').onclick = async () => {
    await db.put({ ...collect(), logoFileId: null });
    viewCompany(c.id);
  });
  $('#lhRemove') && ($('#lhRemove').onclick = async () => {
    await db.put({ ...collect(), letterheadFileId: null });
    viewCompany(c.id);
  });
  // Firmenprofil: Stammdaten, Texte, Layout und Logo als Datei übernehmen/sichern
  const toB64 = async (blob) => {
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(bin);
  };
  $('#profileIn').onchange = async (e) => {
    try {
      const prof = JSON.parse(await e.target.files[0].text());
      if (prof.app !== 'handwerk-crm-profile' || !prof.company) throw new Error('Keine gültige Firmenprofil-Datei.');
      if (!isNew && !confirm(`Daten aus „${prof.company.name}“ in diese Firma übernehmen? Vorhandene Einstellungen werden überschrieben.`)) return;
      const { id, type, updatedAt, _dirty, deleted, ...fields } = prof.company;
      const merged = { ...collect(), ...fields };
      if (prof.logo?.b64) {
        const bin = atob(prof.logo.b64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        const f = await db.putFile({ name: prof.logo.name || 'logo.png', mime: prof.logo.mime || 'image/png', data: new Blob([arr], { type: prof.logo.mime || 'image/png' }) });
        merged.logoFileId = f.id;
      }
      const saved = await db.put(merged);
      companyId = saved.id;
      localStorage.setItem('companyId', companyId);
      toast('Firmenprofil übernommen');
      history.replaceState(null, '', '#/firma/' + saved.id);
      viewCompany(saved.id);
    } catch (err) {
      toast(err.message, 'err');
    }
  };
  $('#profileOut') && ($('#profileOut').onclick = async () => {
    const cc = collect();
    const logo = cc.logoFileId ? await db.getFile(cc.logoFileId) : null;
    const prof = { app: 'handwerk-crm-profile', version: 1, company: cc, logo: logo ? { name: logo.name, mime: logo.mime, b64: await toB64(logo.data) } : null };
    download(JSON.stringify(prof, null, 1), `Firmenprofil ${safeFile(cc.name)}.json`, 'application/json');
  });

  $('#preview').onclick = async () => {
    const cc = collect();
    const demo = {
      kind: 'rechnung', number: nextNumber('rechnung', { ...cc, id: c.id }), date: today(), serviceDate: today(), dueDate: addDays(today(), cc.paymentDays),
      payQr: cc.payQr, subject: 'Musterrechnung zur Layoutprüfung', intro: cc.texts.rechnungIntro, outro: cc.texts.outro, paymentTerms: paymentText(cc, addDays(today(), cc.paymentDays), 'rechnung'),
      items: [
        { title: 'Arbeitszeit Geselle', desc: 'Montagearbeiten vor Ort', qty: 4, unit: 'HUR', price: 58, vat: 19 },
        { title: 'Material', desc: 'Kleinmaterial, Befestigungen', qty: 1, unit: 'LS', price: 42.5, vat: 19 },
      ],
    };
    try {
      openPdf(await buildPdf(demo, cc, { name: 'Max Mustermann', street: 'Musterweg 1', zip: '12345', city: 'Musterstadt', number: 'K-1001' }), 'Probe.pdf');
    } catch (e) {
      toast('PDF-Fehler: ' + e.message, 'err');
    }
  };
  $('#del') && ($('#del').onclick = async () => {
    if (db.all('doc', (d) => d.companyId === c.id).length) return toast('Firma hat Belege und kann nicht gelöscht werden.', 'err');
    if (!confirm(`Firma „${c.name}“ wirklich löschen?`)) return;
    const typed = prompt(`Zur Sicherheit: Bitte tippe LÖSCHEN ein, um „${c.name}“ endgültig zu entfernen.`);
    if ((typed || '').trim().toUpperCase() !== 'LÖSCHEN') return toast('Abgebrochen – Firma wurde nicht gelöscht.');
    await db.remove(c.id);
    companyId = db.all('company')[0]?.id || '';
    localStorage.setItem('companyId', companyId);
    go('#/einstellungen');
  });
}

// ---------- Einstellungen ----------
async function viewSettings() {
  const companies = db.all('company');
  const s = sync.getState();
  const clientId = await sync.getClientId();
  shell(`
  <h1>Einstellungen</h1>
  <h2>Firmen</h2>
  <ul class="list">${companies.map((c) => `<li><a href="#/firma/${c.id}"><div><b>${esc(c.name)}</b><br><small>${esc([c.street, c.zip + ' ' + c.city].filter(Boolean).join(', '))}</small></div><div class="right">${c.id === companyId ? '<span class="badge">aktiv</span>' : ''}</div></a></li>`).join('')}</ul>
  <div class="actions"><a class="btn" href="#/firma/neu">+ Firma hinzufügen</a></div>

  <h2>OneDrive</h2>
  <p>Status: <b>${esc(s.message)}</b>${s.lastSync ? ` · zuletzt ${fmtDateTime(s.lastSync)}` : ''}</p>
  <div class="actions">
    ${sync.isConnected() ? '<button class="btn" id="syncNow">Jetzt synchronisieren</button><button class="btn" id="logout">Trennen</button>' : `<button class="btn primary" id="login" ${clientId ? '' : 'disabled'}>Mit OneDrive verbinden</button>`}
  </div>
  <details ${clientId ? '' : 'open'}><summary>Einrichtung (einmalig)</summary>
    <ol class="howto">
      <li>Öffne <a href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade" target="_blank" rel="noopener">Microsoft Entra – App-Registrierungen</a> und melde dich mit deinem Microsoft-Konto an.</li>
      <li>„Neue Registrierung“: Name z. B. <i>Handwerk CRM</i>, Kontotypen: <i>Konten in allen Organisationsverzeichnissen und persönliche Microsoft-Konten</i>.</li>
      <li>Umleitungs-URI: Plattform <b>Single-Page-Anwendung (SPA)</b>, Adresse: <code>${esc(sync.appUrl())}</code></li>
      <li>Nach dem Anlegen die <b>Anwendungs-ID (Client-ID)</b> kopieren und hier eintragen.</li>
    </ol>
    <form id="cid" class="grid">${field('Client-ID', 'clientId', clientId, { full: true })}<div class="actions full"><button class="btn">Speichern</button></div></form>
  </details>

  <h2>Darstellung</h2>
  <div class="grid">${select('Farbschema (dieses Gerät)', 'theme', getTheme(), [{ value: 'auto', label: 'Automatisch (wie Gerät)' }, { value: 'light', label: 'Hell' }, { value: 'dark', label: 'Dunkel' }], 'id="themeSel"')}</div>

  <h2>Datensicherung</h2>
  <p class="muted">Zusätzlich zu OneDrive kannst du jederzeit eine komplette Sicherungsdatei herunterladen oder einspielen.</p>
  <div class="actions"><button class="btn" id="export">Sicherung herunterladen</button>
  <label class="btn">Sicherung einspielen<input type="file" id="import" accept="application/json" hidden></label></div>
  <p class="muted small">Version ${__APP_VERSION__}</p>
  `, 'settings');

  $('#themeSel').onchange = (e) => {
    setTheme(e.target.value);
    viewSettings();
  };
  $('#cid').onsubmit = async (e) => {
    e.preventDefault();
    await db.setMeta('msClientId', e.target.clientId.value.trim());
    toast('Gespeichert');
    await sync.init();
    viewSettings();
  };
  $('#login') && ($('#login').onclick = () => sync.login().catch((e) => toast(e.message, 'err')));
  $('#logout') && ($('#logout').onclick = () => sync.logout());
  $('#syncNow') && ($('#syncNow').onclick = () => sync.sync());
  $('#export').onclick = async () => download(JSON.stringify(await db.exportAll()), `crm-sicherung-${today()}.json`, 'application/json');
  $('#import').onchange = async (e) => {
    try {
      const n = await db.importAll(JSON.parse(await e.target.files[0].text()));
      toast(n + ' Datensätze übernommen');
      sync.scheduleSync();
      viewSettings();
    } catch (err) {
      toast(err.message, 'err');
    }
  };
}

// ---------- Erststart ----------
function viewWelcome() {
  app.innerHTML = `<main class="welcome">
    <h1>Willkommen bei Handwerk CRM</h1>
    <p>Lege zuerst deine Firma an. Weitere Firmen kannst du jederzeit hinzufügen.</p>
    <div class="actions"><a class="btn primary" href="#/firma/neu">Firma anlegen</a></div>
    <p class="muted">Du nutzt die App schon auf einem anderen Gerät? Dann verbinde zuerst OneDrive, deine Daten werden übernommen.</p>
    <div class="actions"><a class="btn" href="#/einstellungen">OneDrive verbinden</a></div>
  </main>`;
}

// ---------- Router ----------
let pendingSave = null;
let schedulePreview = () => {};
const previewOpen = () => {
  try { return localStorage.getItem('previewOpen') !== '0'; } catch { return true; }
};
const setPreviewOpen = (on) => {
  try { localStorage.setItem('previewOpen', on ? '1' : '0'); } catch {}
};
async function flushSave() {
  const f = pendingSave;
  pendingSave = null;
  if (f) {
    try { await f(); } catch (e) { console.error(e); }
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && pendingSave) pendingSave();
});
window.addEventListener('pagehide', () => pendingSave && pendingSave());

// Eigene Vorschlagsliste statt <datalist>: Safari auf dem iPad zeigt die
// Vorschläge sonst an falscher Stelle (z. B. links in der Navigation).
// Gilt für alle Eingabefelder mit list="…": die Liste erscheint direkt unter dem Feld.
let suggestBox = null;
function closeSuggest() {
  suggestBox?.remove();
  suggestBox = null;
}
function openSuggest(el) {
  const dl = document.getElementById(el.dataset.list);
  if (!dl) return closeSuggest();
  const all = [...dl.querySelectorAll('option')].map((o) => o.value).filter(Boolean);
  const q = el.value.trim().toLowerCase();
  const list = all.filter((v) => !q || (v.toLowerCase().includes(q) && v.toLowerCase() !== q)).slice(0, 12);
  if (!list.length) return closeSuggest();
  if (!suggestBox) {
    suggestBox = document.createElement('ul');
    suggestBox.className = 'suggest';
    document.body.appendChild(suggestBox);
  }
  suggestBox.innerHTML = list.map((v) => `<li><button type="button" data-v="${esc(v)}">${esc(v)}</button></li>`).join('');
  const r = el.getBoundingClientRect();
  Object.assign(suggestBox.style, { top: r.bottom + window.scrollY + 4 + 'px', left: r.left + window.scrollX + 'px', width: Math.max(r.width, 200) + 'px' });
  // pointerdown statt click: kommt vor dem blur des Eingabefelds
  suggestBox.onpointerdown = (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    e.preventDefault();
    el.value = b.dataset.v;
    closeSuggest();
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
}
document.addEventListener('focusin', (e) => {
  const el = e.target;
  if (el.tagName !== 'INPUT') return closeSuggest();
  if (el.getAttribute('list')) {
    el.dataset.list = el.getAttribute('list');
    el.removeAttribute('list');
    el.setAttribute('autocomplete', 'off');
  }
  if (el.dataset.list) openSuggest(el);
  else closeSuggest();
});
document.addEventListener('input', (e) => e.target.dataset?.list && document.activeElement === e.target && openSuggest(e.target));
document.addEventListener('focusout', (e) => e.target.dataset?.list && setTimeout(() => document.activeElement !== e.target && closeSuggest(), 150));
window.addEventListener('hashchange', closeSuggest);
window.addEventListener('resize', closeSuggest);

// Regieberichte (eigene Datei, bekommt die gemeinsamen Bausteine übergeben)
let reportsApi;
const reports = () =>
  (reportsApi ||= initReports({
    $, $$, shell, field, select, go, toast, company, pickTemplate, newDoc, icon, avatar, pageHead, searchBox, debounce, offerArchive,
    getCompanyId: () => companyId,
    setPending: (fn) => (pendingSave = fn),
    newCustomer: () => ({ id: uid(), type: 'customer', companyId, number: nextCustomerNumber(company()), country: 'DE' }),
    wireCustomerSelect,
    newCustOption,
  }));

async function route() {
  await flushSave();
  schedulePreview = () => {};
  const [path, qs] = location.hash.slice(1).split('?');
  const params = new URLSearchParams(qs || '');
  const parts = (path || '/').split('/').filter(Boolean);
  if (!db.get(companyId)) {
    companyId = db.all('company')[0]?.id || '';
    if (companyId) localStorage.setItem('companyId', companyId);
  }
  const needsCompany = !['firma', 'einstellungen'].includes(parts[0]);
  if (!companyId && needsCompany) return viewWelcome();
  if (!companyId && parts[0] === 'einstellungen') {
    // Einstellungen ohne Firma (z. B. OneDrive verbinden)
    return viewSettings();
  }
  window.scrollTo(0, 0);
  switch (parts[0]) {
    case 'kunden': return viewCustomers();
    case 'kunde': return viewCustomer(parts[1]);
    case 'belege': return viewDocs(parts[1], params);
    case 'beleg': return parts[1] === 'neu' ? viewDoc('neu', params, parts[2]) : viewDoc(parts[1], params);
    case 'firma': return viewCompany(parts[1]);
    case 'einstellungen': return viewSettings();
    case 'vorlagen': return viewTemplates();
    case 'aufgaben': return viewTasks();
    case 'merkliste': return viewMemos();
    case 'berichte': return reports().viewReports(params);
    case 'monteure': return reports().viewWorkers();
    case 'bericht': return reports().viewReport(parts[1] || 'neu');
    default: return viewHome();
  }
}

// Änderungen von anderen Geräten: Listen neu zeichnen, Editoren in Ruhe lassen
db.onChange((info) => {
  if (!info.fromSync) sync.scheduleSync();
  else if (!/beleg\/|kunde\/|firma\/|bericht\//.test(location.hash) || !document.activeElement || document.activeElement === document.body) route();
});
sync.onStatus((s) => {
  $$('.sync').forEach((b) => {
    b.className = 'sync ' + s.status;
    b.title = s.message;
    b.innerHTML = syncIcon(s.status);
  });
});
window.addEventListener('online', () => sync.sync());
window.addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && sync.sync());

(async () => {
  await db.openDb();
  if (navigator.storage?.persist) navigator.storage.persist();
  await route();
  await sync.init();
  if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('sw.js');
})();
