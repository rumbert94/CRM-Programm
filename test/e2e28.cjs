// Neuen Kunden direkt aus der Kundenauswahl anlegen (Regiebericht und Beleg)
const { chromium } = require('playwright');
const U = 'http://localhost:4173/';
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errs = []; p.on('pageerror', (e) => errs.push(e.stack)); p.on('dialog', (d) => d.accept());
  await p.goto(U); await p.click('text=Firma anlegen');
  await p.fill('[name=name]', 'Tinus Gebäudetechnik'); await p.fill('[name=city]', 'Oranienburg');
  await p.click('button:has-text("Speichern")'); await p.waitForURL(/einstellungen/);
  // Regiebericht: über die Auswahlliste
  await p.goto(U + '#/bericht/neu'); await p.waitForSelector('#rf');
  await p.selectOption('#rf [name=customerId]', '__neu'); await p.waitForSelector('#qc');
  await p.screenshot({ path: 'test/shots/neuer-kunde-bericht.png' });
  await p.fill('#qc [name=name]', 'Rosa Sadowska'); await p.fill('#qc [name=city]', 'Oranienburg');
  await p.click('#qc button.primary'); await p.waitForTimeout(800);
  const r1 = await p.locator('#rf [name=customerId] option:checked').textContent();
  await p.locator('.i-desc').first().fill('Heizung entlüftet'); await p.waitForTimeout(1000);
  await p.reload(); await p.waitForSelector('#rf');
  const r2 = await p.locator('#rf [name=customerId] option:checked').textContent();
  // Abbrechen lässt die Auswahl unverändert
  await p.selectOption('#rf [name=customerId]', '__neu'); await p.waitForSelector('#qc');
  await p.click('.sheet [data-close]'); await p.waitForTimeout(300);
  const r3 = await p.locator('#rf [name=customerId] option:checked').textContent();
  // Beleg: über den Link
  await p.goto(U + '#/beleg/neu/angebot'); await p.waitForTimeout(800);
  await p.waitForSelector('#f [name=customerId]');
  await p.click('#f [data-newcust]'); await p.waitForSelector('#qc');
  await p.fill('#qc [name=name]', 'Hans Beispiel'); await p.click('#qc button.primary'); await p.waitForTimeout(1500);
  const d1 = await p.locator('#f [name=customerId] option:checked').textContent();
  const url = p.url();
  await p.goto(U + '#/kunden'); await p.waitForTimeout(500);
  const kunden = await p.locator('.list li').allTextContents();
  console.log(JSON.stringify({ r1, r2, r3, d1, url, kunden: kunden.map((k) => k.trim().slice(0, 40)), errs }, null, 1));
  await b.close();
})();
