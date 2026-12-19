// Monteur-Vorschläge erscheinen direkt unter dem Feld (iPad)
const { chromium, devices } = require('playwright');
const U = 'http://localhost:4173/';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPad Pro 11 landscape'] });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.stack)); p.on('dialog', (d) => d.accept());
  await p.goto(U); await p.click('text=Firma anlegen');
  await p.fill('[name=name]', 'Tinus Gebäudetechnik'); await p.fill('[name=city]', 'Oranienburg');
  await p.click('button:has-text("Speichern")'); await p.waitForURL(/einstellungen/);
  await p.goto(U + '#/monteure'); await p.waitForSelector('#newW');
  for (const [n, r] of [['Max Meister', '68'], ['Tom Azubi', '']]) {
    await p.click('#newW'); await p.fill('#wf [name=name]', n); await p.fill('#wf [name=rate]', r); await p.click('#wf button.primary'); await p.waitForTimeout(300);
  }
  await p.goto(U + '#/bericht/neu'); await p.waitForSelector('#rf');
  await p.click('#addW'); await p.waitForTimeout(300);
  const inp = await p.locator('.w-name').nth(1).boundingBox();
  const box = await p.locator('.suggest').boundingBox();
  await p.screenshot({ path: 'test/shots/monteur-vorschlag-ipad.png' });
  await p.locator('.w-name').nth(1).fill('to'); await p.waitForTimeout(200);
  const filtered = await p.locator('.suggest button').allTextContents();
  await p.locator('.suggest button').first().click(); await p.waitForTimeout(300);
  const val = await p.inputValue('.w-name >> nth=1');
  const open = await p.locator('.suggest').count();
  console.log(JSON.stringify({ inp, box, filtered, val, open, errs }, null, 1));
  await b.close();
})();
