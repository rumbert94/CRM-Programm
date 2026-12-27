// QR-Code zum Bezahlen (EPC-QR-Code / „GiroCode“ nach EPC069-12, Version 002):
// Banking-Apps lesen daraus Empfänger, IBAN, Betrag und Verwendungszweck.
import qrcode from 'qrcode-generator';
import { round2 } from './util.js';

qrcode.stringToBytes = (s) => [...new TextEncoder().encode(s)];

export const cleanIban = (v) => String(v || '').replace(/\s/g, '').toUpperCase();

// IBAN-Prüfziffer (Modulo 97) und Länge (Deutschland: 22 Stellen)
export function validIban(v) {
  const s = cleanIban(v);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s) || (s.startsWith('DE') && s.length !== 22)) return false;
  const digits = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55));
  let rest = 0;
  for (const ch of digits) rest = (rest * 10 + Number(ch)) % 97;
  return rest === 1;
}

const oneLine = (s, max) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);

// Daten für den Code oder null, wenn kein gültiger Code möglich ist
export function payData(company, amount, purpose) {
  const name = oneLine(company.accountHolder || company.name, 70);
  const value = round2(amount);
  if (!name || !validIban(company.iban) || !(value >= 0.01) || value > 999999999.99) return null;
  const bic = cleanIban(company.bic);
  return { name, iban: cleanIban(company.iban), bic: /^([A-Z0-9]{8}|[A-Z0-9]{11})$/.test(bic) ? bic : '', amount: value, purpose: oneLine(purpose, 140) };
}

export const payload = (p) =>
  ['BCD', '002', '1', 'SCT', p.bic, p.name, p.iban, 'EUR' + p.amount.toFixed(2), '', '', p.purpose].join('\n');

// SVG-Pfad (1 Einheit = 1 Modul), Zeilen zusammengefasst, damit im Druck keine Fugen entstehen
export function qrPath(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let x = 0; x < n; x++) {
      if (!qr.isDark(r, x)) continue;
      let e = x;
      while (e < n && qr.isDark(r, e)) e++;
      d += `M${x} ${r}H${e}V${r + 1}H${x}Z`;
      x = e;
    }
  }
  return { n, d };
}
