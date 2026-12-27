// Kundenauswahl mit Suche (Beleg, Regiebericht, Kundenliste)
const { chromium, devices } = require('playwright');
const assert = require('assert');
const U = 'http://localhost:4173/';
const KUNDEN = [
  { name: 'Müller Haustechnik GmbH', contact: 'Sabine Krüger', street: 'Hauptstraße 12', zip: '16515', city: 'Oranienburg', phone: '03301 / 45 67-8', email: 'info@mueller-ht.de' },
  { name: 'Erika Muster', street: 'Berliner Str. 5', zip: '10115', city: 'Berlin', phone: '+49 171 2345678' },
  { name: 'Hans Beispiel', street: 'Am Müllerberg 3', zip: '16761', city: 'Hennigsdorf', phone: '0160 999' },
];
const FAELLE = [
  ['müller', ['Müller Haustechnik GmbH', 'Hans Beispiel']], ['Mueller haus', ['Müller Haustechnik GmbH']], ['muller h', null],
  ['krüger', ['Müller Haustechnik GmbH']], ['hauptstr. 12', ['Müller Haustechnik GmbH']], ['hauptstr.12', ['Müller Haustechnik GmbH']],
  ['Berliner Straße 5', ['Erika Muster']], ['berliner stra', ['Erika Muster']], ['16761', ['Hans Beispiel']], ['muster berlin', ['Erika Muster']],
  ['0171 23 45', ['Erika Muster']], ['+49 3301 4567', ['Müller Haustechnik GmbH']], ['mueller-ht.de', ['Müller Haustechnik GmbH']], ['gibtsnicht', []],
];
(async () => {
  const b = await chromium.launch();
  const errs = [];
  for (const [mode, opt] of [['desktop', { viewport: { width: 1280, height: 900 } }], ['handy', devices['Pixel 7']]]) {
    const p = await (await b.newContext(opt)).newPage();
    p.on('pageerror', (e) => errs.push(e.stack)); p.on('dialog', (d) => d.accept());
    await p.goto(U); await p.click('text=Firma anlegen');
    await p.fill('[name=name]', 'Testfirma'); await p.fill('[name=city]', 'Oranienburg');
    await p.click('button:has-text("Speichern")'); await p.waitForURL(/einstellungen/);
    for (const k of KUNDEN) {
      await p.goto(U + '#/kunde/neu'); await p.waitForSelector('#f [name=street]');
      for (const [n, v] of Object.entries(k)) await p.fill(`#f [name=${n}]`, v);
      await p.click('form#f button:has-text("Speichern")'); await p.waitForSelector('#nf');
    }
    const names = () => p.locator('#cpList [data-cust] b').allTextContents();
    // Beleg
    await p.goto(U + '#/beleg/neu/angebot'); await p.click('#f .cust-pick');
    assert.equal((await names()).length, 3);
    for (const [q, want] of FAELLE) {
      await p.fill('#cpQ', q);
      const got = await names();
      if (want) assert.deepEqual(got, want, q); else assert(got.includes('Müller Haustechnik GmbH'), q);
    }
    await p.fill('#cpQ', 'müller'); await p.screenshot({ path: `test/shots/kundensuche-${mode}.png` });
    await p.click('#cpList [data-cust] >> nth=1');
    assert.match(await p.textContent('#f .cust-pick'), /Hans Beispiel \(Hennigsdorf\)/);
    await p.waitForTimeout(1000); await p.reload(); await p.waitForSelector('#f .cust-pick');
    assert.match(await p.textContent('#f .cust-pick'), /Hans Beispiel/);
    await p.screenshot({ path: `test/shots/kundenfeld-${mode}.png` });
    // Enter nimmt den ersten Treffer, Esc bricht ab
    await p.click('#f .cust-pick'); await p.fill('#cpQ', 'erika'); await p.keyboard.press('Enter');
    assert.match(await p.textContent('#f .cust-pick'), /Erika Muster/);
    await p.click('#f .cust-pick'); await p.keyboard.press('Escape'); assert.equal(await p.locator('.overlay').count(), 0);
    assert.match(await p.textContent('#f .cust-pick'), /Erika Muster/);
    // Regiebericht: ohne Treffer direkt neu anlegen
    await p.goto(U + '#/bericht/neu'); await p.click('#rf .cust-pick'); await p.fill('#cpQ', 'Neumann'); await p.click('#cpNew');
    assert.equal(await p.inputValue('#qc [name=name]'), 'Neumann');
    await p.click('#qc button'); await p.waitForTimeout(500);
    assert.match(await p.textContent('#rf .cust-pick'), /Neumann/);
    await p.click('#rf .cust-pick'); await p.fill('#cpQ', '10115'); await p.click('#cpList [data-cust]'); await p.waitForTimeout(1000);
    await p.reload(); await p.waitForSelector('#rf .cust-pick'); assert.match(await p.textContent('#rf .cust-pick'), /Erika Muster/);
    // Kundenliste
    await p.goto(U + '#/kunden'); await p.fill('#q', 'Hauptstr'); await p.waitForTimeout(500);
    assert.deepEqual(await p.locator('.list .row-main b').allTextContents(), ['Müller Haustechnik GmbH']);
    assert.equal(await p.inputValue('#q'), 'Hauptstr');
  }
  assert.deepEqual(errs, []);
  await b.close();
  console.log('OK');
})().catch((e) => { console.error(e); process.exit(1); });
