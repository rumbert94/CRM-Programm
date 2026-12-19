// Positionen aus einem anderen Beleg übernehmen (alle oder ausgewählte)
const { chromium } = require('playwright');
const U = 'http://localhost:4173/';
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errs = []; p.on('pageerror', (e) => errs.push(e.stack)); p.on('dialog', (d) => d.accept());
  await p.goto(U); await p.click('text=Firma anlegen');
  await p.fill('[name=name]', 'Tinus Gebäudetechnik'); await p.fill('[name=city]', 'Oranienburg');
  await p.click('button:has-text("Speichern")'); await p.waitForURL(/einstellungen/);
  await p.click('nav >> text=Kunden'); await p.click('text=+ Neuer Kunde'); await p.fill('[name=name]', 'Erika Muster'); await p.fill('[name=city]', 'Berlin');
  await p.click('form#f button:has-text("Speichern")'); await p.waitForSelector('#nf');
  await p.click('text=+ Angebot');
  await p.fill('[name=subject]', 'Bad Sanierung');
  await p.click('#addTitle'); await p.locator('.title-item [data-k=title]').fill('Heizung');
  for (const [t, pr] of [['Heizkörper Typ 22', '253'], ['Thermostatventil', '45'], ['Anfahrt', '30']]) {
    await p.click('#addItem'); await p.locator('.item:not(.title-item) [data-k=desc]').last().fill(t); await p.locator('.item:not(.title-item) [data-k=price]').last().fill(pr);
  }
  await p.waitForTimeout(1200);
  await p.click('nav >> text=Kunden'); await p.click('text=Erika Muster'); await p.waitForSelector('#nf');
  await p.click('text=+ Rechnung');
  await p.click('#fromDoc'); await p.waitForSelector('[data-doc]');
  const docRow = await p.textContent('[data-doc]');
  await p.screenshot({ path: 'test/shots/uebernehmen-liste.png' });
  await p.click('[data-doc]'); await p.waitForSelector('#pdTake');
  await p.locator('[data-pi="3"]').uncheck(); // Thermostatventil abwählen
  const btn = await p.textContent('#pdTake');
  await p.screenshot({ path: 'test/shots/uebernehmen-auswahl.png' });
  await p.click('#pdTake'); await p.waitForTimeout(300);
  const descs = await p.locator('#items [data-k=desc]').evaluateAll((els) => els.map((e) => e.value));
  const titles = await p.locator('#items .title-item [data-k=title]').evaluateAll((els) => els.map((e) => e.value));
  const net = await p.textContent('#netLive');
  console.log(JSON.stringify({ docRow, btn, descs, titles, net, errs }, null, 1));
  await b.close();
})();
