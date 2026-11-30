/* Speed test with a very large business: times opening the app and every screen on a phone.
 *
 *   python3 -m http.server 8765 &   then   node tests/perf.js [maxMs]
 * Fails if any screen takes longer than maxMs (default 400 ms) on this machine.
 */
const { chromium, devices } = require('playwright');
const URL = 'http://localhost:8765/';
const LIMIT = +process.argv[2] || 400;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 14'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(URL); await page.waitForSelector('.page-head');
  // build a big business directly in storage
  await page.evaluate(() => new Promise(res => {
    const pick = a => a[Math.floor(Math.random() * a.length)], pad = n => String(n).padStart(2, '0');
    const day = i => { const d = new Date(2024, 0, 1); d.setDate(d.getDate() + (i % 1100)); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
    const first = ['Maria', 'David', 'Aisha', 'James', 'Priya', 'Kevin', 'Sarah', 'Tom', 'Linda', 'Omar', 'Chen', 'Lucia'], last = ['Rossi', 'Chen', 'Khan', 'Wilson', 'Patel', 'O’Brien', 'Mitchell', 'Becker', 'Park', 'Haddad'];
    const d = { settings: { businessName: 'O.Y Home Service', taxName: 'HST', taxRate: 13, currency: 'CAD', invoicePrefix: 'INV-', quotePrefix: 'Q-', nextInvoiceNo: 20000, nextQuoteNo: 5000, hideSetup: true, hideInstall: true },
      customers: [], jobs: [], invoices: [], quotes: [], expenses: [], pins: [], messages: [], leads: [], tasks: [], team: [{ id: 't1', name: 'Mike', color: '#f47230', role: 'Technician' }, { id: 't2', name: 'Alex', color: '#257de0', role: 'Owner' }],
      services: [{ id: 's1', name: 'Window cleaning', price: 240, taxable: true }], subscriptions: [], timeEntries: [], incomes: [], mileage: [], planTemplates: [], blasts: [] };
    for (let i = 0; i < 5000; i++) d.customers.push({ id: 'c' + i, name: `${pick(first)} ${pick(last)} ${i}`, phone: `416-555-${String(i).padStart(4, '0')}`, email: `c${i}@example.com`, address: `${i} Main St, Toronto, ON`, createdAt: day(i) });
    for (let i = 0; i < 20000; i++) d.jobs.push({ id: 'j' + i, customerId: 'c' + (i % 5000), title: pick(['Window cleaning', 'Gutter cleaning', 'Pressure washing']), date: day(i), start: '09:00', status: i % 7 === 0 ? 'scheduled' : 'completed', assignedTo: pick(['Mike', 'Alex']), items: [{ desc: 'Window cleaning', qty: 1, price: 240, taxable: true }], price: 240, invoiceId: i < 10000 ? 'i' + i : '' });
    for (let i = 0; i < 10000; i++) d.invoices.push({ id: 'i' + i, number: 'INV-' + (10000 + i), customerId: 'c' + (i % 5000), date: day(i), dueDate: day(i + 14), items: [{ desc: 'Window cleaning', qty: 1, price: 240, taxable: true }], taxRate: 13, sent: true, payments: i % 5 ? [{ id: 'p' + i, amount: 271.2, date: day(i + 3), method: 'Card' }] : [] });
    for (let i = 0; i < 3000; i++) d.quotes.push({ id: 'q' + i, number: 'Q-' + (1000 + i), customerId: 'c' + (i % 5000), date: day(i), validUntil: day(i + 30), status: pick(['sent', 'approved', 'draft', 'declined']), sentAt: day(i), items: [{ desc: 'Gutter cleaning', qty: 1, price: 180, taxable: true }], taxRate: 13 });
    for (let i = 0; i < 5000; i++) d.expenses.push({ id: 'e' + i, date: day(i), vendor: pick(['Home Depot', 'Shell', 'Canadian Tire']), category: pick(['Supplies', 'Fuel', 'Equipment']), amount: 20 + (i % 200) });
    for (let i = 0; i < 20000; i++) d.pins.push({ id: 'p' + i, lat: 43.6 + (i % 200) / 1000, lng: -79.5 + Math.floor(i / 200) / 1000, status: pick(['sale', 'no', 'quote', 'comeback', 'nothome']), address: `${i} Oak Ave`, history: [{ at: day(i) + 'T10:00', status: 'no' }], createdAt: day(i) });
    for (let i = 0; i < 3000; i++) d.messages.push({ id: 'm' + i, customerId: 'c' + (i % 800), phone: `416-555-${String(i % 800).padStart(4, '0')}`, dir: i % 3 ? 'out' : 'in', body: 'Thanks, see you Friday!', via: 'sms', read: true, at: new Date(2026, 10, 1 + (i % 28), 9 + (i % 9)).toISOString() });
    for (let i = 0; i < 400; i++) d.leads.push({ id: 'l' + i, name: `Lead ${i}`, phone: '647-555-' + String(i).padStart(4, '0'), stage: pick(['new', 'contacted', 'quoted', 'won', 'lost']), createdAt: day(i) });
    const q = indexedDB.open('bizhub'); q.onsuccess = () => { q.result.transaction('kv', 'readwrite').objectStore('kv').put(JSON.stringify(d), 'bizhub.v1').onsuccess = res; };
  }));
  const t0 = Date.now(); await page.reload(); await page.waitForSelector('.page-head'); const loadMs = Date.now() - t0;
  const size = await page.evaluate(() => new Promise(r => { const q = indexedDB.open('bizhub'); q.onsuccess = () => { const g = q.result.transaction('kv').objectStore('kv').get('bizhub.v1'); g.onsuccess = () => r(g.result.length); }; }));
  console.log(`Data: ${(size / 1024 / 1024).toFixed(1)} MB · open app: ${loadMs} ms`);
  const time = hash => page.evaluate(h => new Promise(r => { const t = performance.now(); location.hash = h; requestAnimationFrame(() => requestAnimationFrame(() => r(Math.round(performance.now() - t)))); }), hash);
  const routes = ['#/dashboard', '#/schedule', '#/jobs', '#/messages', '#/tasks', '#/leads', '#/customers', '#/quotes', '#/plans', '#/invoices', '#/income', '#/expenses', '#/reports', '#/team', '#/services', '#/settings',
    '#/customers/c42', '#/jobs/j42', '#/invoices/i42', '#/quotes/q42', '#/messages/c42'];
  const slow = [];
  for (const r of routes) {
    await time('#/services'); const ms = await time(r);
    console.log(`${ms > LIMIT ? '✗' : '✓'} ${r.padEnd(18)} ${ms} ms`); if (ms > LIMIT) slow.push(r);
  }
  // typing in search boxes
  await page.goto(URL + '#/customers'); await page.waitForTimeout(300);
  const typeMs = await page.evaluate(() => new Promise(r => { const i = document.querySelector('[data-filter="customers:q"]'); const t = performance.now(); i.value = 'Rossi 12'; i.dispatchEvent(new Event('input', { bubbles: true })); requestAnimationFrame(() => requestAnimationFrame(() => r(Math.round(performance.now() - t)))); }));
  console.log(`${typeMs > LIMIT ? '✗' : '✓'} search customers  ${typeMs} ms`); if (typeMs > LIMIT) slow.push('customer search');
  // a save after an edit (what every change costs)
  const saveMs = await page.evaluate(() => new Promise(r => { const t = performance.now(); document.querySelector('.fab')?.click(); requestAnimationFrame(() => r(Math.round(performance.now() - t))); }));
  console.log(`  open new-customer form ${saveMs} ms`);
  await browser.close();
  if (errors.length) console.log('Page errors: ' + JSON.stringify(errors));
  console.log(slow.length || errors.length ? `\nSLOW: ${slow.join(', ')}` : `\nAll screens under ${LIMIT} ms: all checks passed`);
  process.exit(slow.length || errors.length ? 1 : 0);
})();
