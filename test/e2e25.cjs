// Positionen duplizieren/kopieren/einfügen, Vorlagen duplizieren und aus Kopie anlegen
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
  const paste0 = await p.locator('#pasteItems').isHidden();
  await p.click('#addItem'); await p.locator('[data-k=desc]').fill('Heizkörper Typ 22'); await p.locator('[data-k=price]').fill('253');
  await p.click('details.calc summary'); await p.locator('[data-k=ek]').fill('100'); await p.locator('[data-k=markup]').fill('2,53');
  await p.click('[data-dup="0"]');
  const n1 = await p.locator('.item').count();
  const d2 = await p.locator('.item').nth(1).locator('[data-k=desc]').inputValue();
  const ek2 = await p.locator('.item').nth(1).locator('[data-k=ek]').inputValue();
  await p.locator('.item').nth(1).locator('[data-k=desc]').fill('Heizkörper Typ 33');
  const d1 = await p.locator('.item').nth(0).locator('[data-k=desc]').inputValue();
  await p.click('[data-copy="1"]');
  const pasteLbl = await p.textContent('#pasteItems');
  await p.locator('.item').first().screenshot({ path: 'test/shots/dup-item.png' });
  await p.waitForTimeout(1000);
  // in neuem Beleg einfügen
  await p.click('nav >> text=Kunden'); await p.click('text=Erika Muster'); await p.waitForSelector('#nf');
  await p.click('text=+ Rechnung');
  await p.click('#pasteItems');
  const pasted = await p.locator('[data-k=desc]').first().inputValue();
  const net = await p.textContent('#netLive');
  await p.click('#copyAll'); // 1 Position
  await p.waitForTimeout(1000);
  // Vorlagen
  await p.click('nav >> text=Vorlagen'); await p.waitForTimeout(500);
  await p.click('#pasteTpl'); await p.waitForTimeout(500);
  const tplCount1 = await p.locator('[data-edit]').count();
  await p.click('[data-edit]'); await p.waitForSelector('#tf');
  await p.click('#tplDup'); await p.waitForTimeout(500);
  const dupDesc = await p.inputValue('#tf [name=desc]');
  const dupEk = await p.inputValue('#tf [name=ek]');
  await p.click('#tplCancel'); await p.waitForTimeout(300);
  const tplCount2 = await p.locator('[data-edit]').count();
  await p.screenshot({ path: 'test/shots/dup-vorlagen.png' });
  console.log(JSON.stringify({ paste0, n1, d1, d2, ek2, pasteLbl, pasted, net, tplCount1, dupDesc, dupEk, tplCount2, errs }, null, 1));
  await b.close();
})();
