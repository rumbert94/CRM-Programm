// PDF für Zahlungserinnerungen und Mahnungen (gleicher Briefkopf wie die Belege)
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { fmtDate, fmt2, round2, LAYOUT_DEFAULTS } from './util.js';
import { assets, wrap, loadImage, loadLetterhead, drawLetterhead, footerLines, drawPayQr, PAY_QR_H } from './pdf.js';
import { payData } from './qr.js';

const MM = 72 / 25.4;
const W = 210 * MM;
const H = 297 * MM;

export async function buildDunningPdf(x, company) {
  const a = await assets();
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(a.regular, { subset: true });
  const bold = await pdf.embedFont(a.bold, { subset: true });
  const L = { ...LAYOUT_DEFAULTS, ...(company.layout2 || {}) };
  const lh = await loadLetterhead(pdf, company);
  const logo = lh ? null : await loadImage(pdf, company.logoFileId, globalThis.__crmLogo);
  const black = rgb(0, 0, 0);
  const left = L.marginLeft * MM;
  const right = W - L.marginRight * MM;
  const FS = 10;
  const LH = 12;
  const inv = x.invoice;
  const k = x.customer || {};
  const total = round2(inv.open + (x.fee || 0));

  let page;
  let y;
  const text = (s, tx, ty, { f = font, size = FS, align = 'left' } = {}) => {
    s = String(s ?? '');
    const w = f.widthOfTextAtSize(s, size);
    page.drawText(s, { x: align === 'right' ? tx - w : align === 'center' ? tx - w / 2 : tx, y: ty, size, font: f, color: black });
  };
  const hline = (ty, th = 0.5, x1 = left, x2 = right) => page.drawLine({ start: { x: x1, y: ty }, end: { x: x2, y: ty }, thickness: th, color: black });
  const newPage = (first) => {
    page = pdf.addPage([W, H]);
    drawLetterhead(page, lh, first, L);
    if (first && logo) page.drawImage(logo, { x: L.logoX * MM, y: H - (L.logoY + L.logoH) * MM, width: L.logoW * MM, height: L.logoH * MM });
    if (L.foldMarks) [105, 148.5, 210].forEach((v) => page.drawLine({ start: { x: 4 * MM, y: H - v * MM }, end: { x: (v === 148.5 ? 7 : 8) * MM, y: H - v * MM }, thickness: 0.4, color: black }));
    const lines = lh ? [] : footerLines(company);
    if (lines.length) {
      const fy = (L.footerBottom ?? 7) * MM + (lines.length - 1) * 10;
      const fr = right - 6 * MM;
      hline(fy + 15, 0.5, left, fr);
      lines.forEach((l, i) => text(l, (left + fr) / 2, fy - i * 10, { size: 8, align: 'center' }));
    }
    y = H - (first ? L.contentTop : L.followTop) * MM;
  };
  const ensure = (h) => {
    if (y - h < L.bottom * MM) newPage(false);
  };
  const para = (s) => {
    for (const l of wrap(s, font, FS, right - left)) {
      ensure(LH);
      text(l, left, y);
      y -= LH;
    }
  };

  newPage(true);
  const addrTop = H - L.addressTop * MM - 7;
  const sender = company.senderLine || [company.name, company.street, `${company.zip || ''} ${company.city || ''}`.trim()].filter(Boolean).join(' • ');
  text(sender, left, addrTop, { size: 8 });
  hline(addrTop - 1.5, 0.4, left, left + font.widthOfTextAtSize(sender, 8));
  const addr = [k.name, k.contact, k.street, k.street2, `${k.zip || ''} ${k.city || ''}`.trim(), k.country && k.country !== 'DE' ? k.country : ''].filter(Boolean);
  addr.forEach((l, i) => text(l, left, addrTop - 14 - i * LH));

  const info = [k.number && ['Kunden Nr.:', k.number], ['Datum:', fmtDate(x.date)], ['Rechnung Nr.:', inv.number]].filter(Boolean);
  const infoY = H - L.infoTop * MM - 7;
  const at = (v) => left + (v - 20) * MM;
  info.forEach(([label, v], i) => {
    text(label, at(138), infoY - i * LH);
    text(v, at(188), infoY - i * LH, { align: 'right' });
  });

  y = Math.min(y - 9, infoY - info.length * LH - 20, addrTop - 14 - addr.length * LH - 20);
  const title = `${x.title} zur ${inv.title} Nr. ${inv.number}`;
  text(title, left, y, { f: bold, size: 12 });
  y -= 26;

  // Aufstellung
  const rows = [
    [`${inv.title} Nr. ${inv.number} vom ${fmtDate(inv.date)}${inv.dueDate ? `, fällig am ${fmtDate(inv.dueDate)}` : ''}`, inv.due],
    inv.paid && ['abzüglich bereits gezahlt', -inv.paid],
    inv.skonto && ['abzüglich Skonto', -inv.skonto],
    x.fee && ['zuzüglich Mahngebühr', x.fee],
  ].filter(Boolean);
  const table = () => {
    ensure((rows.length + 2) * (LH + 5));
    text('Forderung', left + 2, y, { size: 9 });
    text('EUR', right - 2, y, { size: 9, align: 'right' });
    y -= 5;
    hline(y);
    y -= LH + 2;
    for (const [label, v] of rows) {
      text(label, left + 2, y);
      text(fmt2(v), right - 2, y, { align: 'right' });
      y -= LH + 4;
    }
    hline(y + LH);
    y -= 4;
    text(`Zu zahlen bis ${fmtDate(x.dueDate)}`, left + 2, y, { f: bold });
    text(fmt2(total), right - 2, y, { f: bold, align: 'right' });
    y -= 5;
    hline(y, 1.2);
    y -= LH + 12;
  };
  table();
  para(x.text);
  y -= 14;

  // Bankverbindung, auf Wunsch mit QR-Code
  const purpose = `Rechnung ${inv.number}`;
  const pay = x.payQr ? payData(company, total, purpose) : null;
  if (pay) {
    ensure(PAY_QR_H);
    y = drawPayQr({ page, text, left, y, bold, pay });
  } else if (company.iban) {
    ensure(LH * 5);
    text('Bankverbindung', left, y, { f: bold });
    y -= LH + 2;
    for (const l of [`Empfänger: ${company.accountHolder || company.name}`, `IBAN: ${company.iban}${company.bic ? `, BIC: ${company.bic}` : ''}`, `Verwendungszweck: ${purpose}`]) {
      text(l, left, y);
      y -= LH;
    }
  }

  pdf.setTitle(title);
  pdf.setAuthor(company.name || '');
  pdf.setCreator('Handwerk CRM');
  pdf.setProducer('Handwerk CRM (pdf-lib)');
  pdf.setLanguage('de-DE');
  return pdf.save();
}
