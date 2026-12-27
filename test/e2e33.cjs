// Zahlungen (Teilzahlung, Skonto, Rest), Zahlungserinnerung/Mahnung als PDF, QR-Code an/aus
const { chromium, devices } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const U = 'http://localhost:4173/';
(async () => {
  const b = await chromium.launch();
  const errs = [];
  for (const [mode, opt] of [['desktop', { viewport: { width: 1280, height: 950 }, deviceScaleFactor: 2 }], ['handy', devices['Pixel 7']]].filter(([m]) => !process.argv[2] || m === process.argv[2])) {
    const p = await (await b.newContext({ ...opt, acceptDownloads: true })).newPage();
    p.setDefaultTimeout(8000);
    p.on('pageerror', (e) => errs.push(e.stack)); p.on('dialog', (d) => d.accept());
    const shot = (n) => p.screenshot({ path: `test/shots/${n}-${mode}.png` });
    const dl = async (sel, file) => {
      const [x] = await Promise.all([p.waitForEvent('download'), p.click(sel)]);
      await x.saveAs('test/out/' + file);
      return x.suggestedFilename();
    };
    await p.goto(U); await p.click('text=Firma anlegen');
    for (const [k, v] of Object.entries({ name: 'Muster Gebäudetechnik', owner: 'Max Muster', street: 'Werkstraße 5', zip: '16515', city: 'Oranienburg', taxNumber: '12/345/67890', bankName: 'Musterbank', iban: 'DE02 1203 0000 0000 2020 51', bic: 'BYLADEM1001' })) await p.fill(`[name=${k}]`, v);
    await p.click('button:has-text("Speichern")'); await p.waitForURL(/einstellungen/);
    await p.goto(U + '#/kunde/neu'); await p.waitForSelector('#f [name=street]');
    for (const [k, v] of Object.entries({ name: 'Jörg Müller', street: 'Hauptstraße 12', zip: '16515', city: 'Oranienburg' })) await p.fill(`#f [name=${k}]`, v);
    await p.click('form#f button:has-text("Speichern")'); await p.waitForSelector('#nf');

    const invoice = async (price, qr) => {
      await p.goto(U + '#/'); await p.goto(U + '#/beleg/neu/rechnung'); await p.waitForSelector('#f .cust-pick');
      assert.equal(await p.locator('#moneyBox').count(), 0, 'Entwurf hat keinen Zahlungskasten');
      await p.click('#f .cust-pick'); await p.click('#cpList [data-cust]');
      await p.fill('#f [name=date]', '2026-11-20'); await p.fill('#f [name=dueDate]', '2026-12-04');
      await p.click('#addItem'); await p.fill('#items [data-k=title]', 'Heizkörper getauscht'); await p.fill('#items [data-k=price]', price);
      assert.equal(await p.isChecked('[name=payQr]'), false, 'QR-Code ist ohne Einstellung aus');
      if (qr) await p.check('[name=payQr]');
      await p.waitForTimeout(900);
      await p.click('#finalize'); await p.waitForSelector('#moneyBox');
    };
    const state = async () => (await p.textContent('.mb-state')).replace(/\s+/g, ' ');
    const pay = async (amount, skonto) => {
      await p.click('#payAdd'); if (amount) await p.fill('#payForm [name=amount]', amount);
      if (skonto) await p.check('[value=skonto]');
      if (amount) await shot(skonto ? 'zahlung-skonto' : 'zahlung-teil');
      await p.click('#payForm button.primary'); await p.waitForSelector('#payForm', { state: 'detached' });
    };

    // Rechnung 1: 1.190 €, QR-Code an, Teilzahlung, Erinnerung, Mahnung, Rest
    await invoice('1000', true);
    assert.match(await state(), /1\.190,00.*überfällig seit 04\.12\.2026/);
    assert.equal(await dl('#zugferd', `rechnung-qr-${mode}.pdf`), 'R2601.pdf');
    await pay('500'); assert.match(await state(), /690,00/);
    await p.click('#letAdd'); await p.waitForSelector('#letForm');
    assert.match(await p.inputValue('#letForm [name=text]'), /Rechnung Nr\. 2601 vom 20\.11\.2026[\s\S]*690,00/);
    await p.check('#letForm [name=payQr]'); await shot('mahnung');
    assert.equal(await dl('#letForm button.primary', `erinnerung-${mode}.pdf`), 'Zahlungserinnerung R2601.pdf');
    assert.match(await p.textContent('#letAdd'), /1\. Mahnung/);
    await p.click('#letAdd'); await p.fill('#letForm [name=fee]', '2,50');
    assert.match(await p.inputValue('#letForm [name=text]'), /692,50/);
    assert.equal(await dl('#letForm button.primary', `mahnung-${mode}.pdf`), '1. Mahnung R2601.pdf');
    await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(3800); await shot('rechnung-zahlungen');
    // bleibt nach Neuladen und späterem Speichern erhalten
    await p.reload(); await p.waitForSelector('#moneyBox');
    assert.equal(await p.locator('.mb-list li').count(), 3); assert.match(await state(), /690,00/);
    await p.goto(U + '#/belege/rechnung?f=ueberfaellig'); await p.waitForSelector('.amount-box small');
    assert.match(await p.textContent('.amount-box'), /offen 690,00/); assert.match(await p.textContent('.row-main small'), /1\. Mahnung bis/);
    assert.match(await p.textContent('.sum'), /davon offen: 690,00/); await shot('rechnungsliste');
    await p.goto(U + '#/'); assert.match(await p.textContent('.stat[data-k=ueberfaellig] b'), /690,00/);
    await p.goto(U + '#/belege/rechnung'); await p.click('.list a.row'); await p.waitForSelector('#moneyBox');
    await pay(''); assert.match(await state(), /Bezahlt/); assert.equal(await p.inputValue('[name=status]'), 'Bezahlt');
    // Zahlung entfernen öffnet die Rechnung wieder
    await p.click('[data-pay-del] >> nth=1'); await p.waitForSelector('.mb-open');
    assert.equal(await p.inputValue('[name=status]'), 'Versendet'); assert.match(await state(), /690,00/);
    // Von Hand auf Bezahlt
    await p.selectOption('[name=status]', 'Bezahlt'); assert.match(await state(), /von Hand|Bezahlt/);
    await p.waitForTimeout(900); await p.reload(); await p.waitForSelector('#moneyBox'); assert.match(await state(), /Bezahlt/);

    // Rechnung 2: ohne QR-Code, 2 % Skonto
    await invoice('100');
    await dl('#zugferd', `rechnung-ohne-${mode}.pdf`);
    await pay('116,62', true); assert.match(await state(), /Bezahlt/); assert.match(await p.textContent('.mb-sum'), /2,38.*\(2 %\)/);
    // Storno: nichts mehr einzufordern, erhaltenes Geld wird angezeigt
    await p.click('#storno'); await p.waitForSelector('#finalize'); assert.equal(await p.locator('[name=payQr]').count(), 0);
    await p.goto(U + '#/belege/rechnung?f=storniert'); await p.click('.list a.row:has(.badge.Storniert)'); await p.waitForSelector('#moneyBox');
    assert.match(await state(), /Storniert. Bereits erhalten: 116,62/); assert.equal(await p.locator('#payAdd').count(), 0);

    // Einstellung: QR-Code für neue Rechnungen an, eigene Mahnvorgaben
    await p.goto(U + '#/einstellungen'); await p.click('a[href^="#/firma/"]:not([href$=neu])'); await p.waitForSelector('#f [name=payQr]', { state: 'attached' });
    for (const s of ['Bank', 'Zahlungserinnerung und Mahnung']) await p.click(`summary:text-is("${s}")`);
    await p.check('#f [name=payQr]'); await p.fill('[name="dunning.l1.days"]', '10');
    await p.locator('summary:text-is("Bank")').scrollIntoViewIfNeeded(); await shot('mahn-einstellungen');
    await p.click('.actions.sticky button.primary'); await p.waitForURL(/einstellungen/);
    await p.goto(U + '#/beleg/neu/rechnung'); await p.waitForSelector('[name=payQr]'); assert.equal(await p.isChecked('[name=payQr]'), true);
    await p.goto(U + '#/belege/rechnung'); await p.click('.list a.row:has-text("2601")'); await p.waitForSelector('#moneyBox');
    assert.equal(await p.locator('[name=payQr]').isDisabled(), true);
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Seite zu breit');
  }
  assert.deepEqual(errs, []);
  await b.close();
  console.log('OK');
})().catch((e) => { console.error(e); process.exit(1); });
