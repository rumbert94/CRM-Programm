// Regiebericht: Arbeitszeit in Viertelstunden, mindestens 0,25 Std
const { chromium } = require('playwright');
const U = 'http://localhost:4173/';
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = []; p.on('pageerror', (e) => errs.push(e.stack)); p.on('dialog', (d) => d.accept());
  await p.goto(U); await p.click('text=Firma anlegen');
  await p.fill('[name=name]', 'Tinus Gebäudetechnik'); await p.fill('[name=city]', 'Oranienburg');
  await p.click('button:has-text("Speichern")'); await p.waitForURL(/einstellungen/);
  await p.goto(U + '#/bericht/neu'); await p.waitForSelector('#rf');
  const out = { neu: [await p.inputValue('[name=start]'), await p.inputValue('[name=end]')] };
  const set = async (start, end, pause = '') => {
    await p.fill('[name=start]', start); await p.locator('[name=start]').blur();
    if (end !== null) { await p.fill('[name=end]', end); await p.locator('[name=end]').blur(); }
    await p.fill('[name=pause]', pause); await p.locator('[name=pause]').dispatchEvent('change');
    await p.waitForTimeout(200);
    return [await p.inputValue('[name=end]'), await p.textContent('#hTotal')];
  };
  out.a = await set('13:15', '13:15');       // → 13:30, 0,25
  out.b = await set('13:15', '13:31');       // 16 Min → 13:45, 0,5
  out.c = await set('13:15', '13:30');       // → 13:30, 0,25
  out.d = await set('08:00', '12:10', '30'); // 3h40 → 3h45 → 12:15
  out.e = await set('14:00', null);          // Ende 12:15 liegt davor → 14:15
  console.log(JSON.stringify({ ...out, errs }, null, 1));
  await b.close();
})();
