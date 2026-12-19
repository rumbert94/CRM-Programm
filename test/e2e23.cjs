// Rechnung mit Datum im Folgejahr bekommt Nummer mit neuer Jahreszahl (z. B. 2701)
const { chromium } = require('playwright');
const U = 'http://localhost:4173/';
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  p.on('dialog', (d) => d.accept());
  await p.goto(U); await p.click('text=Firma anlegen');
  await p.fill('[name=name]', 'Tinus Gebäudetechnik'); await p.fill('[name=city]', 'Oranienburg');
  await p.click('button:has-text("Speichern")'); await p.waitForURL(/einstellungen/);
  await p.click('.list a'); await p.waitForTimeout(500);
  await p.locator('[name="numbering.rechnung.start"]').evaluate((e) => { e.closest('details') && (e.closest('details').open = true); });
  await p.fill('[name="numbering.rechnung.start"]', '9');
  await p.click('form#f button:has-text("Speichern")'); await p.waitForTimeout(500);
  await p.click('.list a'); await p.waitForTimeout(500);
  const settingsHint = await p.locator('text=bekommt beim Abschließen').first().textContent();
  await p.click('nav >> text=Kunden'); await p.click('text=+ Neuer Kunde'); await p.fill('[name=name]', 'Erika Muster'); await p.fill('[name=city]', 'Berlin');
  await p.click('form#f button:has-text("Speichern")'); await p.waitForSelector('#nf');
  const mk = async (date) => {
    await p.click('nav >> text=Kunden'); await p.click('text=Erika Muster'); await p.waitForSelector('#nf');
    await p.click('text=+ Rechnung');
    await p.click('#addItem'); await p.locator('[data-k=desc]').fill('Wartung'); await p.locator('[data-k=price]').fill('100');
    const h0 = await p.textContent('#nrHint');
    if (date) await p.fill('[name=date]', date);
    await p.locator('[name=date]').dispatchEvent('change');
    const h1 = await p.textContent('#nrHint');
    await p.waitForTimeout(1200);
    await p.click('#finalize'); await p.waitForTimeout(1500);
    return { h0, h1, title: await p.textContent('h1') };
  };
  const r1 = await mk('2027-01-04');
  const r2 = await mk('2027-01-05');
  const r3 = await mk(null);
  console.log(JSON.stringify({ settingsHint, r1, r2, r3, errs }, null, 1));
  await b.close();
})();
