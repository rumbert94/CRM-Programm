const { chromium, devices } = require('playwright');
const U = 'http://localhost:5174/';
async function setup(p) {
  await p.goto(U); await p.click('text=Firma anlegen');
  await p.fill('[name=name]', 'Tinus Gebäudetechnik'); await p.fill('[name=city]', 'Oranienburg');
  await p.click('button:has-text("Speichern")'); await p.waitForURL(/einstellungen/);
  await p.evaluate(async () => {
    const db = await import('/src/db.js');
    const companyId = localStorage.getItem('companyId');
    const names = ['Rosa Sadowska', 'Bauhaus Wohnen GmbH', 'Peter Klein', 'WBG Oranienburg eG', 'Familie Neumann', 'Autohaus Kremer'];
    const cust = [];
    for (const [i, n] of names.entries()) cust.push(await db.put({ type: 'customer', companyId, name: n, city: 'Oranienburg', number: 'K-' + (1001 + i) }));
    let seed = 7; const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
    const pad = (n) => String(n).padStart(2, '0');
    for (const y of [2025, 2026]) for (let m = 1; m <= (y === 2026 ? 11 : 12); m++) {
      const n = 2 + Math.floor(rnd() * 4);
      for (let k = 0; k < n; k++) {
        const day = Math.min(28, 1 + Math.floor(rnd() * 27));
        if (y === 2026 && m === 11 && day > 18) continue;
        const date = `${y}-${pad(m)}-${pad(day)}`;
        const due = new Date(Date.parse(date) + 14 * 864e5).toISOString().slice(0, 10);
        const c = cust[Math.floor(rnd() * rnd() * cust.length)];
        const paid = y === 2025 || m < 9 || rnd() > 0.5;
        await db.put({ type: 'doc', kind: 'rechnung', companyId, customerId: c.id, customerSnapshot: { name: c.name }, number: `${String(y).slice(2)}${pad(m)}${k}`, date, dueDate: due, locked: true, status: paid ? 'Bezahlt' : 'Versendet',
          items: [{ id: 'i' + k, desc: 'Leistung', qty: '1', unit: 'LS', price: String(Math.round((400 + rnd() * 2600 * (y === 2026 ? 1.15 : 1)) * 100) / 100), vat: 19 }] });
      }
    }
    for (const [st, k] of [['Angenommen', 7], ['Abgelehnt', 3], ['Versendet', 2]]) for (let i = 0; i < k; i++)
      await db.put({ type: 'doc', kind: 'angebot', companyId, customerId: cust[0].id, date: '2026-0' + (1 + i % 9) + '-10', status: st, items: [{ id: 'a', desc: 'x', qty: '1', unit: 'LS', price: '1000', vat: 19 }] });
  });
}
(async () => {
  const b = await chromium.launch();
  const errs = [];
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.stack)); p.on('dialog', (d) => d.accept());
  await setup(p);
  // Übersicht ohne „Offene Rechnungen“, Fälligkeitsliste und Dashboard
  const check = async (name, pg, dark) => {
    await pg.emulateMedia({ colorScheme: dark ? 'dark' : 'light' }); await pg.goto(U + '#/'); await pg.waitForSelector('.stats3');
    await pg.waitForTimeout(3500); await pg.screenshot({ path: 'test/shots/' + name + '.png', fullPage: true });
    const text = await pg.locator('main').innerText();
    for (const w of ['Offene Rechnungen', 'Offene Posten', 'Dashboard', 'Umsatz', 'Angebotsquote']) if (text.includes(w)) errs.push(name + ': noch da: ' + w);
    for (const w of ['Zuletzt bearbeitet', 'Überfällig', 'Offene Angebote', 'Laufende Aufträge']) if (!text.includes(w)) errs.push(name + ': fehlt: ' + w);
    const rows = await pg.locator('main .list').first().locator('a').count(); if (rows !== 20) errs.push(name + ': Zeilen ' + rows);
    const over = await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (over > 0) errs.push(name + ': zu breit um ' + over);
  };
  await check('home-hell', p); await check('home-dunkel', p, true);
  const m = await b.newContext({ ...devices['Pixel 7'] }); const q = await m.newPage(); q.on('pageerror', (e) => errs.push(e.stack));
  await setup(q); await check('home-handy', q);
  await p.click('.stat[data-k="ueberfaellig"]'); await p.waitForURL(/f=ueberfaellig/);
  console.log(JSON.stringify({ errs }));
  await b.close();
  if (errs.length) process.exit(1);
})();
