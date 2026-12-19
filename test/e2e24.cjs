// Positionskalkulation: Material (EK × Faktor) + Monteurstunden × Stundensatz
const { chromium } = require('playwright');
const U = 'http://localhost:4173/';
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errs = []; p.on('pageerror', (e) => errs.push(e.stack));
  p.on('dialog', (d) => d.accept());
  await p.goto(U); await p.click('text=Firma anlegen');
  await p.fill('[name=name]', 'Tinus Gebäudetechnik'); await p.fill('[name=city]', 'Oranienburg');
  await p.click('button:has-text("Speichern")'); await p.waitForURL(/einstellungen/);
  await p.click('.list a'); await p.waitForTimeout(500);
  await p.locator('[name="regie.rate"]').evaluate((e) => { let d = e.closest('details'); while (d) { d.open = true; d = d.parentElement.closest('details'); } });
  await p.fill('[name="regie.rate"]', '58');
  await p.click('form#f button:has-text("Speichern")'); await p.waitForTimeout(500);
  await p.click('nav >> text=Kunden'); await p.click('text=+ Neuer Kunde'); await p.fill('[name=name]', 'Erika Muster'); await p.fill('[name=city]', 'Berlin');
  await p.click('form#f button:has-text("Speichern")'); await p.waitForSelector('#nf');
  await p.click('text=+ Angebot');
  await p.click('#addItem'); await p.locator('[data-k=desc]').fill('Heizkörper liefern und montieren');
  await p.locator('[data-k=qty]').fill('2');
  await p.click('details.calc summary');
  await p.locator('[data-k=ek]').fill('100');
  await p.locator('[data-k=markup]').fill('1,5');
  const r1 = await p.locator('[data-k=price]').inputValue(); // 150
  await p.locator('[data-k=hours]').fill('1,5');
  const r2 = await p.locator('[data-k=price]').inputValue(); // 150 + 87 = 237
  await p.locator('[data-k=rate]').fill('62');
  const r3 = await p.locator('[data-k=price]').inputValue(); // 150 + 93 = 243
  await p.locator('[data-k=price]').fill('253');
  const r4 = await p.locator('[data-k=markup]').inputValue(); // (253-93)/100 = 1,6
  const sum = await p.textContent('.calc-sum');
  await p.waitForTimeout(500);
  const totals = await p.textContent('#totals');
  await p.locator('.item').first().screenshot({ path: 'test/shots/kalk-monteur.png' });
  await p.screenshot({ path: 'test/shots/kalk-monteur-voll.png' });
  // Nur Stunden, ohne Material
  await p.click('#addItem');
  await p.locator('.item').nth(1).locator('details.calc summary').click();
  await p.locator('.item').nth(1).locator('[data-k=hours]').fill('2');
  const r5 = await p.locator('.item').nth(1).locator('[data-k=price]').inputValue(); // 116
  // Vorlage
  await p.click('[data-tpl="0"]'); await p.waitForTimeout(500);
  await p.click('nav >> text=Vorlagen'); await p.waitForTimeout(500);
  await p.click('[data-edit]'); await p.waitForSelector('#tf');
  const tpl = { hours: await p.inputValue('#tf [name=hours]'), rate: await p.inputValue('#tf [name=rate]'), price: await p.inputValue('#tf [name=price]') };
  await p.fill('#tf [name=hours]', '2'); const tpl2 = await p.inputValue('#tf [name=price]'); // 160 + 124 = 284
  await p.locator('#tf').screenshot({ path: 'test/shots/kalk-vorlage.png' });
  await p.setViewportSize({ width: 412, height: 900 });
  await p.goBack(); await p.waitForTimeout(800);
  await p.locator('.item').first().screenshot({ path: 'test/shots/kalk-handy.png' });
  console.log(JSON.stringify({ r1, r2, r3, r4, r5, sum, totals, tpl, tpl2, errs }, null, 1));
  await b.close();
})();
