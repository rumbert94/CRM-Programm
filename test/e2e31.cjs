// Regiebericht löschen (auch direkt nach dem Anlegen und nach Unterschrift)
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
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = []; const dialogs = [];
  p.on('pageerror', (e) => errs.push(e.stack)); p.on('dialog', (d) => { dialogs.push(d.message().slice(0, 60)); d.accept(); });
  await p.goto(U); await p.click('text=Firma anlegen');
  await p.fill('[name=name]', 'Tinus Gebäudetechnik'); await p.fill('[name=city]', 'Oranienburg');
  await p.click('button:has-text("Speichern")'); await p.waitForURL(/einstellungen/);
  await p.click('nav >> text=Kunden'); await p.click('text=+ Neuer Kunde'); await p.fill('[name=name]', 'Erika Muster'); await p.fill('[name=city]', 'Berlin');
  await p.click('form#f button:has-text("Speichern")'); await p.waitForSelector('#nf');
  const mk = async (sign) => {
    await p.goto(U + '#/bericht/neu'); await p.waitForSelector('#rf');
    await p.selectOption('#rf [name=customerId]', { label: 'Erika Muster (Berlin)' });
    await p.locator('.i-desc').first().fill('Heizung entlüftet'); await p.waitForTimeout(900);
    if (sign) { await p.click('#signCust'); await p.waitForSelector('#sgPad'); await draw(p); await p.click('#sgOk'); await p.waitForTimeout(600); }
  };
  const cnt = async () => { await p.goto(U + '#/berichte'); await p.waitForTimeout(400); return p.locator('.list li a').count(); };
  await mk(false); const c1 = await cnt(); await mk(true); const c2 = await cnt();
  const before = [c1, c2];
  await mk(false);
  const btnNew = await p.locator('#rDel').count();
  await p.click('#rDel'); await p.waitForTimeout(500);
  await p.click('.list a >> nth=0'); await p.waitForSelector('#rf'); await p.click('#rDel'); await p.waitForTimeout(500);
  await p.click('.list a >> nth=0'); await p.waitForSelector('#rf'); await p.click('#rDel'); await p.waitForTimeout(500);
  const after = await p.locator('.list li a').count();
  console.log(JSON.stringify({ before, btnNew, dialogs, after, errs }, null, 1));
  await b.close();
})();
