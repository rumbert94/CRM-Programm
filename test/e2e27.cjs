// Fertige Rechnung / Regiebericht als neuen Beleg kopieren (Schnellvorlage)
const { chromium } = require('playwright');
const U = 'http://localhost:4173/';
const draw = async (p) => {
  const c = await p.locator('#sgPad').boundingBox();
  await p.mouse.move(c.x + 40, c.y + c.height * 0.6); await p.mouse.down();
  for (let i = 0; i <= 30; i++) await p.mouse.move(c.x + 40 + i * 8, c.y + c.height * 0.6 + Math.sin(i / 3) * 30);
  await p.mouse.up();
};
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errs = []; p.on('pageerror', (e) => errs.push(e.stack)); p.on('dialog', (d) => d.accept());
  await p.goto(U); await p.click('text=Firma anlegen');
  await p.fill('[name=name]', 'Tinus Gebäudetechnik'); await p.fill('[name=city]', 'Oranienburg');
  await p.click('button:has-text("Speichern")'); await p.waitForURL(/einstellungen/);
  for (const n of ['Erika Muster', 'Hans Beispiel']) {
    await p.click('nav >> text=Kunden'); await p.click('text=+ Neuer Kunde'); await p.fill('[name=name]', n); await p.fill('[name=city]', 'Berlin');
    await p.click('form#f button:has-text("Speichern")'); await p.waitForSelector('#nf');
  }
  await p.click('text=+ Rechnung');
  await p.fill('[name=subject]', 'Wartung Heizung');
  await p.fill('[name=intro]', 'Eigener Einleitungstext');
  await p.click('#addItem'); await p.locator('[data-k=desc]').fill('Jahreswartung Gastherme'); await p.locator('[data-k=price]').fill('189');
  await p.waitForTimeout(1200);
  await p.click('#finalize'); await p.waitForTimeout(1500);
  const h1 = await p.textContent('h1');
  await p.click('#copy'); await p.waitForTimeout(800);
  const c = {
    h1: await p.textContent('h1'),
    subject: await p.inputValue('[name=subject]'),
    intro: await p.inputValue('[name=intro]'),
    desc: await p.inputValue('[data-k=desc]'),
    date: await p.inputValue('[name=date]'),
    hint: await p.textContent('#nrHint'),
  };
  await p.selectOption('[name=customerId]', { label: 'Hans Beispiel (Berlin)' });
  await p.waitForTimeout(1200);
  // Regiebericht
  await p.goto(U + '#/bericht/neu'); await p.waitForSelector('#rf');
  await p.selectOption('[name=customerId]', { label: 'Erika Muster (Berlin)' });
  await p.fill('[name=start]', '08:00'); await p.fill('[name=end]', '10:00');
  await p.locator('.i-desc').first().fill('Rohrbruch notdicht');
  await p.waitForTimeout(800);
  await p.click('#signCust'); await p.waitForSelector('#sgPad'); await draw(p); await p.click('#sgOk'); await p.waitForTimeout(600);
  const rh1 = await p.textContent('h1');
  await p.click('#rCopy'); await p.waitForTimeout(800);
  const rc = {
    h1: await p.textContent('h1'),
    cust: await p.locator('[name=customerId] option:checked').textContent(),
    desc: await p.inputValue('.i-desc'),
    end: await p.inputValue('[name=end]'),
    signBtn: await p.locator('#signCust').count(),
  };
  await p.screenshot({ path: 'test/shots/bericht-kopie.png' });
  console.log(JSON.stringify({ h1, c, rh1, rc, errs }, null, 1));
  await b.close();
})();
