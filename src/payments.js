// Zahlungen und Mahnungen zu abgeschlossenen Rechnungen.
// Jede Zahlung (type 'payment') und jedes Mahnschreiben (type 'dunning') ist ein
// eigener Datensatz mit docId. So gehen beim Sync von zwei Geräten keine Einträge verloren.
import * as db from './db.js';
import { esc, eur, fmtDate, fmtNum, today, addDays, parseNum, round2, calcTotals, docTitle, docFileName, safeFile, download } from './util.js';
import { validIban } from './qr.js';

// ---------- Rechnen ----------
let index = null;
function byDoc() {
  if (!index) {
    index = new Map();
    for (const r of db.allRaw()) {
      if (r.deleted || (r.type !== 'payment' && r.type !== 'dunning')) continue;
      if (!index.has(r.docId)) index.set(r.docId, { payment: [], dunning: [] });
      index.get(r.docId)[r.type].push(r);
    }
    // nur innerhalb eines Zeichenvorgangs wiederverwenden
    queueMicrotask(() => (index = null));
  }
  return index;
}
const byDate = (a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || 0) - (b.createdAt || 0);
export const paymentsOf = (id) => [...(byDoc().get(id)?.payment || [])].sort(byDate);
export const dunningsOf = (id) => [...(byDoc().get(id)?.dunning || [])].sort((a, b) => a.level - b.level || byDate(a, b));

// due = zu zahlen, rest = rechnerisch offen, open = tatsächlich noch einzufordern
export function payInfo(d, c) {
  const due = round2(calcTotals(d, c).gross - parseNum(d.prepaid || 0));
  const list = paymentsOf(d.id);
  const paid = round2(list.reduce((s, p) => s + p.amount, 0));
  const skonto = round2(list.reduce((s, p) => s + (p.skonto || 0), 0));
  const rest = round2(due - paid - skonto);
  const open = d.kind === 'rechnung' && !d.isStorno && d.status === 'Versendet' ? Math.max(0, rest) : 0;
  return { due, paid, skonto, rest, open, list };
}
export const isOverdue = (d, c) => d.kind === 'rechnung' && d.status === 'Versendet' && !!d.dueDate && d.dueDate < today() && payInfo(d, c).open > 0;

// ---------- Mahnstufen ----------
export const LEVELS = [
  {
    title: 'Zahlungserinnerung',
    days: 7,
    text: 'Sehr geehrte Damen und Herren,\nsicher ist es Ihrer Aufmerksamkeit entgangen, dass unsere Rechnung Nr. {NUMMER} vom {DATUM} noch offen ist. Sie war am {FAELLIG} fällig.\n\nBitte überweisen Sie den Betrag von {BETRAG} bis zum {FRIST} auf unser Konto. Falls Sie inzwischen bezahlt haben, betrachten Sie dieses Schreiben bitte als gegenstandslos.\n\nMit freundlichen Grüßen',
  },
  {
    title: '1. Mahnung',
    days: 7,
    text: 'Sehr geehrte Damen und Herren,\nzu unserer Rechnung Nr. {NUMMER} vom {DATUM}, fällig am {FAELLIG}, konnten wir bisher keinen vollständigen Zahlungseingang feststellen.\n\nBitte überweisen Sie den Betrag von {BETRAG} bis spätestens {FRIST} auf unser Konto. Falls Sie inzwischen bezahlt haben, betrachten Sie dieses Schreiben bitte als gegenstandslos.\n\nMit freundlichen Grüßen',
  },
  {
    title: '2. Mahnung',
    days: 7,
    text: 'Sehr geehrte Damen und Herren,\ntrotz unserer bisherigen Schreiben ist unsere Rechnung Nr. {NUMMER} vom {DATUM}, fällig am {FAELLIG}, noch nicht vollständig bezahlt.\n\nWir fordern Sie letztmalig auf, den Betrag von {BETRAG} bis spätestens {FRIST} auf unser Konto zu überweisen. Geht bis dahin keine Zahlung ein, behalten wir uns vor, ohne weitere Ankündigung rechtliche Schritte einzuleiten.\n\nMit freundlichen Grüßen',
  },
];
export function levelCfg(c, level) {
  const def = LEVELS[level - 1];
  const own = c?.dunning?.['l' + level] || {};
  const days = String(own.days ?? '').trim();
  return { title: def.title, days: days === '' ? def.days : Number(days), fee: parseNum(own.fee), text: own.text?.trim() ? own.text : def.text };
}
const fillText = (t, v) => t.replace(/\{(NUMMER|DATUM|FAELLIG|BETRAG|FRIST)\}/g, (_, k) => v[k]);
const letterFile = (x, d) => safeFile(`${x.title} ${docFileName(d)}`) + '.pdf';

export const METHODS = ['Überweisung', 'Bar', 'EC-Karte', 'PayPal', 'Sonstiges'];
const pct = (part, whole) => (whole > 0 ? fmtNum(Math.round((part / whole) * 1000) / 10) + ' %' : '');
const inp = (v) => (v ? String(v.toFixed(2)).replace('.', ',') : '');

// Hinweis in der Rechnungsliste
export function rowHint(d, c) {
  if (d.kind !== 'rechnung' || !d.locked) return { note: '', letter: '' };
  const i = payInfo(d, c);
  const last = i.open > 0 ? dunningsOf(d.id).at(-1) : null;
  return { note: i.open > 0 && i.open < i.due ? `offen ${eur(i.open)}` : '', letter: last ? `${last.title} bis ${fmtDate(last.dueDate)}` : '' };
}

// ---------- Kasten in der Rechnung ----------
export function moneyBoxHtml(d, c) {
  if (d.kind !== 'rechnung' || !d.locked || d.isStorno || d.isCreditNote) return '';
  const i = payInfo(d, c);
  const letters = dunningsOf(d.id);
  const cancelled = d.status === 'Storniert';
  const late = isOverdue(d, c);
  const state = cancelled
    ? i.paid > 0 ? `Storniert. Bereits erhalten: <b>${eur(i.paid)}</b>` : 'Storniert, nichts mehr offen.'
    : i.open > 0
      ? `<span>Noch offen</span><b class="mb-open ${late ? 'late' : ''}">${eur(i.open)}</b>${d.dueDate ? `<small>${late ? 'überfällig seit' : 'fällig am'} ${fmtDate(d.dueDate)}</small>` : ''}`
      : `<b class="mb-done">✓ Bezahlt</b>${!i.list.length && d.status === 'Bezahlt' ? '<small>von Hand auf „Bezahlt“ gestellt, ohne Zahlungsdatum</small>' : ''}${i.rest < 0 ? `<small>${eur(-i.rest)} mehr als der Rechnungsbetrag</small>` : ''}`;
  const pays = i.list.map((p) => `<li><div><b>${fmtDate(p.date)}</b> · ${esc(p.method)}${p.note ? `<br><small>${esc(p.note)}</small>` : ''}</div><div class="right"><b>${eur(p.amount)}</b>${p.skonto ? `<br><small>+ ${eur(p.skonto)} Skonto</small>` : ''}</div><button type="button" class="link danger" data-pay-del="${esc(p.id)}" aria-label="Zahlung entfernen">✕</button></li>`).join('');
  const lets = letters.map((x) => `<li><div><b>${esc(x.title)}</b> vom ${fmtDate(x.date)}<br><small>Frist bis ${fmtDate(x.dueDate)}${x.fee ? ` · Mahngebühr ${eur(x.fee)}` : ''}</small></div><div class="right"><button type="button" class="link" data-let-open="${esc(x.id)}">Ansehen</button><button type="button" class="link" data-let-dl="${esc(x.id)}">Herunterladen</button></div><button type="button" class="link danger" data-let-del="${esc(x.id)}" aria-label="Schreiben entfernen">✕</button></li>`).join('');
  const next = Math.min((letters.at(-1)?.level || 0) + 1, LEVELS.length);
  return `<section class="money-box" id="moneyBox">
    <div class="mb-head"><div class="mb-state">${state}</div>
      <div class="mb-sum"><span>Rechnung <b>${eur(i.due)}</b></span><span>Gezahlt <b>${eur(i.paid)}</b></span>${i.skonto ? `<span>Skonto <b>${eur(i.skonto)}</b> (${pct(i.skonto, i.due)})</span>` : ''}</div></div>
    ${pays ? `<h3>Zahlungen</h3><ul class="mb-list">${pays}</ul>` : ''}
    ${lets ? `<h3>Mahnungen</h3><ul class="mb-list">${lets}</ul>` : ''}
    ${cancelled ? '' : `<div class="actions">${i.rest > 0 ? `<button type="button" class="btn primary" id="payAdd">+ Zahlung erfassen</button>` : ''}${i.open > 0 ? `<button type="button" class="btn" id="letAdd">${LEVELS[next - 1].title} erstellen</button>` : ''}</div>`}
  </section>`;
}

function openSheet(title, body) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="sheet"><div class="bar"><h2>${esc(title)}</h2><button type="button" class="link" data-close>Abbrechen</button></div>${body}</div>`;
  document.body.appendChild(ov);
  const close = () => {
    window.removeEventListener('hashchange', close);
    ov.remove();
  };
  window.addEventListener('hashchange', close);
  ov.addEventListener('click', (e) => (e.target === ov || e.target.closest('[data-close]')) && close());
  return { ov, close };
}

function paymentSheet(d, c, { toast, onSaved }) {
  const { due, rest } = payInfo(d, c);
  const { ov, close } = openSheet('Zahlung erfassen', `
    <p class="muted small">${esc(docTitle(d))} ${esc(d.number)} · offen ${eur(rest)}</p>
    <form class="grid" id="payForm">
      <label class="field"><span>Eingegangen am</span><input type="date" name="date" value="${today()}" required></label>
      <label class="field"><span>Eingegangener Betrag (€)</span><input name="amount" inputmode="decimal" value="${inp(rest)}" required></label>
      <label class="field"><span>Zahlungsart</span><select name="method">${METHODS.map((m) => `<option>${m}</option>`).join('')}</select></label>
      <label class="field"><span>Notiz (optional)</span><input name="note"></label>
      <div class="full" id="payRest"></div>
      <div class="full actions"><button class="btn primary">Zahlung speichern</button></div>
    </form>`);
  const f = ov.querySelector('#payForm');
  const box = ov.querySelector('#payRest');
  let asSkonto = false;
  const diff = () => round2(rest - parseNum(f.elements.amount.value));
  const showRest = () => {
    const x = diff();
    if (x > 0 && parseNum(f.elements.amount.value) > 0)
      box.innerHTML = `<div class="pay-rest"><b>Es fehlen ${eur(x)}</b>
        <label><input type="radio" name="restAs" value="open" ${asSkonto ? '' : 'checked'}> Teilzahlung, der Rest bleibt offen</label>
        <label><input type="radio" name="restAs" value="skonto" ${asSkonto ? 'checked' : ''}> Skonto (${pct(x, due)}), Rechnung ist damit bezahlt</label></div>`;
    else box.innerHTML = x < 0 ? `<p class="info">Das sind ${eur(-x)} mehr als offen, zum Beispiel durch eine Mahngebühr.</p>` : '';
  };
  f.elements.amount.oninput = showRest;
  box.onchange = (e) => (asSkonto = e.target.value === 'skonto');
  f.elements.amount.focus();
  f.elements.amount.select();
  let busy = false;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const amount = round2(parseNum(f.elements.amount.value));
    if (!(amount > 0)) return toast('Bitte einen Betrag größer als 0 eingeben.', 'err');
    if (busy) return;
    busy = true;
    const x = diff();
    await db.put({ type: 'payment', companyId: d.companyId, docId: d.id, date: f.elements.date.value, amount, skonto: x > 0 && asSkonto ? x : 0, method: f.elements.method.value, note: f.elements.note.value.trim(), createdAt: Date.now() });
    close();
    await onSaved();
    const now = payInfo(d, c);
    toast(now.rest > 0 ? `Zahlung gespeichert, noch offen: ${eur(now.rest)}` : 'Zahlung gespeichert, Rechnung ist bezahlt');
  };
}

function letterSheet(d, c, { toast, onSaved }) {
  const info = payInfo(d, c);
  const prev = dunningsOf(d.id).at(-1);
  let level = Math.min((prev?.level || 0) + 1, LEVELS.length);
  const warn = d.dueDate && d.dueDate >= today()
    ? `Die Rechnung ist erst am ${fmtDate(d.dueDate)} fällig.`
    : prev && prev.dueDate >= today() ? `Die Frist aus der letzten ${prev.title === 'Zahlungserinnerung' ? 'Zahlungserinnerung' : 'Mahnung'} läuft noch bis ${fmtDate(prev.dueDate)}.` : '';
  const qrOk = validIban(c.iban);
  const { ov, close } = openSheet('Zahlungserinnerung oder Mahnung', `
    <p class="muted small">${esc(docTitle(d))} ${esc(d.number)} · offen ${eur(info.open)}</p>
    ${warn ? `<p class="info">${warn}</p>` : ''}
    <form class="grid" id="letForm">
      <label class="field"><span>Art</span><select name="level">${LEVELS.map((l, i) => `<option value="${i + 1}" ${i + 1 === level ? 'selected' : ''}>${l.title}</option>`).join('')}</select></label>
      <label class="field"><span>Datum</span><input type="date" name="date" value="${today()}" required></label>
      <label class="field"><span>Neue Zahlungsfrist</span><input type="date" name="dueDate" required></label>
      <label class="field"><span>Mahngebühr (€)</span><input name="fee" inputmode="decimal" placeholder="0,00"><small id="feeHint"></small></label>
      <label class="field full"><span>Text</span><textarea name="text" rows="9"></textarea></label>
      <label class="field check full"><input type="checkbox" name="payQr" ${qrOk && c.payQr ? 'checked' : ''} ${qrOk ? '' : 'disabled'}><span>QR-Code zum Bezahlen aufdrucken${qrOk ? '' : ' (dafür fehlt eine gültige IBAN in den Firmeneinstellungen)'}</span></label>
      <div class="full actions"><button class="btn primary">Speichern und PDF herunterladen</button></div>
    </form>`);
  const f = ov.querySelector('#letForm');
  const el = f.elements;
  let auto = '';
  const fee = () => Math.max(0, round2(parseNum(el.fee.value)));
  // Text folgt Betrag und Frist, solange er nicht von Hand geändert wurde
  const fill = (force) => {
    const next = fillText(levelCfg(c, level).text, { NUMMER: d.number, DATUM: fmtDate(d.date), FAELLIG: fmtDate(d.dueDate || d.date), BETRAG: eur(round2(info.open + fee())), FRIST: fmtDate(el.dueDate.value) });
    if (force || el.text.value === auto) el.text.value = next;
    auto = next;
  };
  const setLevel = () => {
    const cfg = levelCfg(c, level);
    const edited = el.text.value !== auto;
    el.dueDate.value = addDays(el.date.value || today(), cfg.days);
    el.fee.value = inp(cfg.fee);
    ov.querySelector('#feeHint').textContent = level === 1 ? 'Für die erste Erinnerung darfst du in der Regel nichts verlangen.' : 'Nur echte Kosten wie Porto und Papier, keine Arbeitszeit.';
    fill(!edited || confirm('Deinen geänderten Text durch die Vorlage ersetzen?'));
  };
  setLevel();
  el.level.onchange = () => {
    level = Number(el.level.value);
    setLevel();
  };
  el.date.onchange = () => {
    if (!el.date.value) return;
    el.dueDate.value = addDays(el.date.value, levelCfg(c, level).days);
    fill();
  };
  el.dueDate.onchange = () => fill();
  el.fee.oninput = () => fill();
  let busy = false;
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    const { id, name, contact, street, street2, zip, city, country, number } = db.get(d.customerId) || d.customerSnapshot || {};
    const rec = await db.put({
      type: 'dunning', companyId: d.companyId, docId: d.id, level, title: LEVELS[level - 1].title,
      date: el.date.value, dueDate: el.dueDate.value, fee: fee(), text: el.text.value, payQr: el.payQr.checked, createdAt: Date.now(),
      customer: { id, name, contact, street, street2, zip, city, country, number },
      invoice: { number: d.number, title: docTitle(d), date: d.date, dueDate: d.dueDate, due: info.due, paid: info.paid, skonto: info.skonto, open: info.open },
    });
    close();
    await onSaved();
    await onSaved.download(rec);
  };
}

// Verdrahtet den Kasten. onStatus(status) speichert den Rechnungsstatus.
export function wireMoneyBox(d, { company: c, pdfCompany, toast, openPdf, offerArchive, onStatus }) {
  const root = document.getElementById('moneyBox');
  if (!root) return;
  const ctx = { company: c, pdfCompany, toast, openPdf, offerArchive, onStatus };
  const redraw = () => {
    const cur = document.getElementById('moneyBox');
    if (!cur || !document.body.contains(root)) return;
    cur.outerHTML = moneyBoxHtml(d, c);
    wireMoneyBox(d, ctx);
  };
  const syncStatus = async () => {
    await onStatus(payInfo(d, c).rest > 0 ? 'Versendet' : 'Bezahlt');
    redraw();
  };
  const make = async (x) => (await import('./dunningpdf.js')).buildDunningPdf(x, pdfCompany());
  const guard = (fn) => async (x) => {
    try {
      await fn(x);
    } catch (e) {
      console.error(e);
      toast('PDF-Fehler: ' + e.message, 'err');
    }
  };
  const view = guard(async (x) => openPdf(await make(x), letterFile(x, d)));
  const save = guard(async (x) => {
    const bytes = await make(x);
    await offerArchive(bytes, letterFile(x, d), 'application/pdf');
    download(bytes, letterFile(x, d), 'application/pdf');
  });
  const afterLetter = async () => redraw();
  afterLetter.download = save;
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'payAdd') return paymentSheet(d, c, { toast, onSaved: syncStatus });
    if (b.id === 'letAdd') return letterSheet(d, c, { toast, onSaved: afterLetter });
    if (b.dataset.letOpen) return view(db.get(b.dataset.letOpen));
    if (b.dataset.letDl) return save(db.get(b.dataset.letDl));
    if (b.dataset.payDel && confirm('Diese Zahlung entfernen?')) {
      await db.remove(b.dataset.payDel);
      return syncStatus();
    }
    if (b.dataset.letDel && confirm('Dieses Schreiben aus der Liste entfernen?')) {
      await db.remove(b.dataset.letDel);
      redraw();
    }
  });
}

// ---------- Firmeneinstellungen ----------
export const dunningSettingsHtml = (c) =>
  LEVELS.map((l, i) => {
    const own = c.dunning?.['l' + (i + 1)] || {};
    const p = `dunning.l${i + 1}.`;
    return `<h3 class="full">${l.title}</h3>
      <label class="field"><span>Zahlungsfrist (Tage)</span><input type="number" min="0" name="${p}days" value="${esc(own.days ?? l.days)}"></label>
      <label class="field"><span>Mahngebühr (€)</span><input name="${p}fee" inputmode="decimal" placeholder="0,00" value="${esc(own.fee ?? '')}"></label>
      <label class="field full"><span>Text</span><textarea name="${p}text" rows="7">${esc(own.text?.trim() ? own.text : l.text)}</textarea></label>`;
  }).join('');
