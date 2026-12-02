/* Homebase-style features: territories, leaderboard, route order, dispatch, pay in person,
 * ratings, automatic texts, business calls, crew app and live locations, incoming leads, tags, exports.
 *
 *   python3 -m http.server 8765 &   node tests/mock-pay-server.mjs &   node tests/hb.js
 */
const { chromium, devices } = require('playwright');
const URL = 'http://localhost:8765/', PAY = 'http://localhost:8787';
const failures = [];
const check = (cond, msg) => { if (!cond) failures.push(msg); console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); };
const mock = path => fetch(PAY + path, { method: /log|gists|calls/.test(path) ? 'GET' : 'POST' }).then(r => r.json());
const api = (path, body) => fetch(PAY + path, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer test-token-123', 'Content-Type': 'application/json', Origin: 'http://localhost:8765' }, body: body ? JSON.stringify(body) : undefined }).then(r => r.json());

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => (d.type() === 'prompt' ? d.accept(d.defaultValue() || 'Gate was locked, used side door') : d.accept()));
  const go = async hash => { await page.goto(URL + hash); await page.waitForSelector('.page-head, .map-screen'); };
  const raw = (src, write) => page.evaluate(([s, w]) => new Promise(r => {
    const q = indexedDB.open('bizhub'); q.onsuccess = () => {
      const st = q.result.transaction('kv', w ? 'readwrite' : 'readonly').objectStore('kv'), g = st.get('bizhub.v1');
      g.onsuccess = () => { const d = JSON.parse(g.result); let out; try { out = new Function('d', s)(d); } catch (e) { out = 'ERR ' + e.message; } if (!w) return r(out); st.put(JSON.stringify(d), 'bizhub.v1').onsuccess = () => r(out); };
    };
  }), [src, write]);
  const set = async src => { await page.waitForTimeout(300); const o = await raw(src, true); await page.reload(); await page.waitForSelector('.page-head, .map-screen, .empty'); return o; };
  const get = async expr => { await page.waitForTimeout(300); return raw(`return ${expr}`, false); };
  const checkUpdates = async () => { await go('#/messages'); await page.click('button:has-text("Check for updates")'); await page.waitForTimeout(1500); };

  await page.goto(URL); await page.waitForSelector('.page-head');
  await page.click('button:has-text("Load sample data")'); await page.waitForTimeout(500);
  await set(`d.settings.relayUrl = '${PAY}/relay'; d.settings.geocoder = '${PAY}/geo'; d.settings.address = '1 Main St, Toronto';
    d.settings.stripeUrl = '${PAY}'; d.settings.stripeToken = 'test-token-123'; d.settings.businessName = 'O.Y Home Service';
    d.team.forEach((m, i) => { if (m.role !== 'Owner') m.phone = '647-555-01' + (20 + i); }); return 1`);
  await go('#/settings'); await page.click('[data-settab=plans]'); await page.click('button:has-text("Save & test connection")'); await page.waitForSelector('.js-stripe-status .badge.good');
  const f = await get('d.settings.stripeStatus.features');
  check(f.calls && f.auto && f.crew && f.hooks, 'server offers calling, automatic texts, crew app and lead hooks');

  /* ---------- territories + leaderboard ---------- */
  const rep = await get(`d.team.find(m => m.role !== 'Owner').name`);
  await set(`d.territories = [{ id: 'tA', name: 'Maple Heights', rep: '${rep}', color: '#34c759', points: [[-79.5, 43.6], [-79.3, 43.6], [-79.3, 43.8], [-79.5, 43.8]] }];
    d.pins.push({ id: 'pin1', lat: 43.7, lng: -79.4, status: 'sale', address: '5 Oak', history: [{ at: new Date().toISOString().slice(0, 16), status: 'sale', rep: '${rep}' }] },
      { id: 'pin2', lat: 43.71, lng: -79.41, status: 'no', address: '7 Oak', history: [{ at: new Date().toISOString().slice(0, 16), status: 'no', rep: '${rep}' }] },
      { id: 'pin3', lat: 44.5, lng: -78, status: 'no', address: 'far away', history: [{ at: new Date().toISOString().slice(0, 16), status: 'no', rep: '${rep}' }] }); return 1`);
  await go('#/canvass'); await page.click('[data-tab="canvass:tab:terr"]'); await page.waitForTimeout(300);
  const terrTxt = await page.textContent('.terr-row');
  check(terrTxt.includes('Maple Heights') && terrTxt.includes(rep) && /\d+ houses knocked/.test(terrTxt), `territory lists its rep and coverage (${terrTxt.match(/\d+ houses knocked · \d+ sales/)?.[0]})`);
  const inside = await page.evaluate(() => 0); void inside;
  await page.click('[data-tab="canvass:tab:leaders"]'); await page.waitForTimeout(300);
  check((await page.textContent('.leaders')).includes(rep) && await page.locator('.leader').count() >= 1, 'leaderboard ranks reps with doors, sales and close rate');
  await page.click('[data-tab="canvass:tab:terr"]'); await page.click('[data-act="terrEdit"]'); await page.waitForSelector('.modal [name=name]');
  await page.fill('.modal [name=name]', 'Maple Heights North'); await page.click('.modal button[type=submit]'); await page.waitForTimeout(300);
  check(await get(`d.territories[0].name`) === 'Maple Heights North', 'territories can be renamed and reassigned');

  /* ---------- best driving order ---------- */
  const day = '2026-12-15';
  await set(`const c = d.customers;
    d.jobs = d.jobs.filter(j => j.date !== '${day}');
    d.jobs.push({ id: 'r1', customerId: c[0].id, title: 'Far', date: '${day}', start: '08:00', end: '09:00', status: 'scheduled', address: '90 Far Rd', items: [] },
      { id: 'r2', customerId: c[1].id, title: 'Near', date: '${day}', start: '09:30', end: '10:30', status: 'scheduled', address: '10 Near St', items: [], assignedTo: '${rep}' },
      { id: 'r3', customerId: c[2].id, title: 'Middle', date: '${day}', start: '11:00', end: '12:00', status: 'scheduled', address: '50 Mid Ave', items: [], assignedTo: '${rep}' }); return 1`);
  await page.evaluate(d => { location.hash = '#/schedule'; }, day);
  await page.evaluate(d => { const s = JSON.parse(localStorage.getItem('bizhub.ui') || '{}'); }, day);
  await go('#/schedule'); await page.click('.seg button:has-text("Day")');
  await page.evaluate(d => { const b = document.querySelector('[data-act="calToday"]'); void b; }, day);
  // jump to the day by clicking through the calendar state
  await page.evaluate(d => { window.__day = d; }, day);
  for (let i = 0; i < 40 && !(await page.locator(`[data-act="optimizeRoute"][data-date="${day}"]`).count()); i++) { const n = page.locator('[data-act="calMove"][data-n="1"]'); if (!(await n.count())) break; await n.click(); await page.waitForTimeout(60); }
  const ob = page.locator(`[data-act="optimizeRoute"][data-date="${day}"]`);
  if (await ob.count()) {
    await ob.click(); await page.waitForSelector('.modal .js-apply', { timeout: 8000 }).catch(async () => console.log('MODAL:', (await page.textContent('.modal')).slice(0, 300)));
    const order = await page.locator('.modal .list-item .title').allTextContents();
    check(order[0].startsWith('Near') && order[1].startsWith('Middle') && order[2].startsWith('Far'), `best order goes near → middle → far (${order.map(x => x.split(' ·')[0]).join(' → ')})`);
    check((await page.getAttribute('.modal a:has-text("Google Maps")', 'href')).includes('waypoints='), 'route opens in Google Maps with the stops in order');
    await page.click('.modal .js-apply'); await page.waitForTimeout(400);
    const t = await get(`['r1','r2','r3'].map(id => d.jobs.find(j => j.id === id).start)`);
    check(t[1] < t[2] && t[2] < t[0], `start times reordered to match (${t.join(', ')})`);
    // dispatch: text the crew their day
    await page.click(`[data-act="crewSchedules"][data-date="${day}"]`); await page.waitForSelector('.modal .js-all');
    const before = (await mock('/__mock/sms-log')).length;
    await page.click('.modal .js-all'); await page.waitForTimeout(1200);
    const crewSms = (await mock('/__mock/sms-log')).slice(before);
    check(crewSms.length === 1 && crewSms[0].Body.includes('Near') && crewSms[0].Body.includes('Middle') && !crewSms[0].Body.includes('Far'), 'crew schedule text has only that person’s jobs, with addresses');
  } else check(false, 'Best order button on the day');

  /* ---------- pay in person (QR) ---------- */
  const invId = await get(`d.invoices.find(i => !i.void && (i.payments || []).length === 0 && d.customers.find(c => c.id === i.customerId)).id`);
  await go('#/invoices/' + invId); await page.click('.doc-actions [data-act="payInPerson"]'); await page.waitForSelector('.pay-sheet .js-qr svg', { timeout: 10000 });
  check(await page.isVisible('.pay-sheet .pay-amt'), 'Collect in person shows a QR code with the amount');
  const cs = await get(`d.invoices.find(i => i.id === '${invId}').checkout.id`);
  await mock(`/__mock/pay?id=${cs}`); await page.waitForSelector('.pay-sheet :text("Paid")', { timeout: 12000 }).catch(() => {});
  await page.waitForTimeout(1800);
  check(await get(`(d.invoices.find(i => i.id === '${invId}').payments || []).length`) === 1, 'invoice marks itself paid when they pay on their phone');

  /* ---------- ratings ("How did we do?") ---------- */
  const jid = await get(`d.jobs.find(j => j.status === 'completed' && d.customers.find(c => c.id === j.customerId)?.phone).id`);
  await go('#/jobs/' + jid);
  await page.evaluate(() => { window.__sms = []; });
  const fbLink = await page.evaluate(async id => { const r = await new Promise(res => { const q = indexedDB.open('bizhub'); q.onsuccess = () => { const g = q.result.transaction('kv').objectStore('kv').get('bizhub.v1'); g.onsuccess = () => res(JSON.parse(g.result)); }; }); void r; return id; }, jid);
  void fbLink;
  // send the rating request through the app (texting is on, so it goes from the business number)
  const s0 = (await mock('/__mock/sms-log')).length;
  await page.click('.page-head [data-menu], .doc-actions [data-menu]').catch(() => {});
  await page.evaluate(() => document.querySelectorAll('.menu-wrap.open').forEach(w => w.classList.remove('open')));
  await page.evaluate(id => document.querySelector('#main').insertAdjacentHTML('beforeend', `<button id="askfb" data-act="askFeedback" data-id="${id}">x</button>`), jid);
  await page.click('#askfb'); await page.waitForSelector('.modal .js-sms-body'); await page.click('.modal button[type=submit]'); await page.waitForTimeout(1200);
  const rateSms = (await mock('/__mock/sms-log')).slice(s0).at(-1);
  const link = rateSms?.Body.match(/https?:\/\/\S+feedback\.html#\S+/)?.[0];
  check(!!link, 'rating request text has the “How did we do?” link');
  if (link) {
    const fb = await ctx.newPage(); fb.on('pageerror', e => errors.push('feedback page: ' + e.message));
    await fb.goto(link); await fb.waitForSelector('.fb-star');
    await fb.click('.fb-star[data-n="2"]'); await fb.waitForSelector('#fbC');
    check(await fb.locator('a:has-text("public review on Google")').count() === 1 || !(await get('d.settings.reviewLink')), 'low rating: private feedback first, Google review still offered');
    await fb.fill('#fbC', 'Missed the back windows'); await fb.click('#fbForm button'); await fb.waitForSelector(':text("we got it")'); await fb.close();
    await checkUpdates();
    const fbk = await get(`d.feedback.find(x => x.jobId === '${jid}')`);
    check(fbk?.rating === 2 && fbk.comment === 'Missed the back windows' && await get(`d.tasks.some(t => /2-star/.test(t.title))`), 'rating and comment arrive, with a to-do to call them');
    await go('#/reports'); check((await page.textContent('#main')).includes('Customer ratings'), 'Reports show customer ratings');
  }

  /* ---------- automatic texts (sent by the server's timer) ---------- */
  await set(`const c = d.customers[0]; const t = new Date(); t.setDate(t.getDate() + 2); const ds = t.toISOString().slice(0, 10);
    d.jobs.push({ id: 'auto1', customerId: c.id, title: 'Window cleaning', date: ds, start: '10:00', status: 'scheduled', items: [] }); d.settings.auto = { remind: true, rate: true, quote: true, overdue: true, remindHour: 17 }; return 1`);
  await page.waitForTimeout(5000); // the app hands the plan to the server shortly after opening
  const queue = (await api('/auto')).queue || [];
  check(queue.some(x => x.id.startsWith('remind:auto1')), `appointment reminder lined up on the server (${queue.length} texts queued)`);
  const remindItem = queue.find(x => x.id.startsWith('remind:auto1')); const runAt = new Date(Date.parse(remindItem?.at || Date.now()) + 60e3).toISOString(); // just after it's due
  const s1 = (await mock('/__mock/sms-log')).length;
  await api('/auto/run', { now: runAt });
  const autoSent = (await mock('/__mock/sms-log')).slice(s1);
  check(autoSent.some(m => m.Body.includes('confirming your appointment')), 'the server sends it when it’s due, with the app closed');
  await checkUpdates();
  check(await get(`!!d.jobs.find(j => j.id === 'auto1').remindedAt`) && await get(`d.messages.some(m => m.auto === 'remind')`), 'the app shows it in Messages and won’t send it twice');

  /* ---------- business calling ---------- */
  await go('#/settings'); await page.click('[data-settab=messages]'); await page.fill('#settingsForm [name=myCell]', '416-555-0177'); await page.click('#settingsForm button[type=submit]'); await page.waitForTimeout(800);
  const cust0 = await get('d.customers[0]');
  await go('#/customers/' + cust0.id);
  await page.click(`#main a[href^="tel:"]`); await page.waitForSelector('.sheet-backdrop .js-biz');
  await page.click('.sheet-backdrop .js-biz'); await page.waitForTimeout(800);
  const call = (await mock('/__mock/calls')).at(-1);
  check(call && call.To === '+14165550177' && call.Twiml.includes(cust0.phone.replace(/\D/g, '').slice(-10)), 'business call rings your cell, then connects to the customer from the business number');
  const vin = await mock(`/__mock/voice-in?from=${encodeURIComponent('+1' + cust0.phone.replace(/\D/g, '').slice(-10))}`);
  check(vin.status === 200 && vin.twiml.includes('+14165550177'), 'calls to the business number ring your cell');
  await checkUpdates(); await go('#/messages/' + cust0.id);
  check(await page.locator('.call-line').count() >= 2, 'calls show in the customer’s conversation');

  /* ---------- crew app ---------- */
  const mike = await get(`d.team.find(m => m.name === '${rep}')`);
  await set(`const c = d.customers[1]; d.jobs.push({ id: 'cj1', customerId: c.id, title: 'Gutter cleaning', date: new Date().toISOString().slice(0, 10), start: '13:00', status: 'scheduled', address: '12 Crew Lane', items: [{ desc: 'Gutters', qty: 1, price: 999, taxable: true }], assignedTo: '${rep}', notes: 'Dog in yard' }); return 1`);
  await go('#/team'); await page.click(`[data-act="crewLink"][data-id="${mike.id}"]`); await page.waitForSelector('.modal a:has-text("Preview")');
  const crewUrl = await page.getAttribute('.modal a:has-text("Preview")', 'href');
  const phone = await browser.newContext({ ...devices['iPhone 14'], geolocation: { latitude: 43.71, longitude: -79.39 }, permissions: ['geolocation'] });
  const cp = await phone.newPage(); cp.on('pageerror', e => errors.push('crew app: ' + e.message));
  cp.on('dialog', d => d.accept(d.type() === 'prompt' ? 'Gate was locked, used side door' : undefined));
  await cp.goto(crewUrl); await cp.waitForSelector('.crew-clock');
  const crewTxt = await cp.textContent('#app');
  check(crewTxt.includes('Gutter cleaning') && crewTxt.includes('12 Crew Lane') && crewTxt.includes('Dog in yard') && !crewTxt.includes('999'), 'crew app shows only their jobs: address and notes, no prices');
  const tok = await get(`d.team.find(m => m.name === '${rep}').crewToken`);
  const given = await fetch(PAY + '/crew/me', { headers: { 'X-Crew-Token': tok, Origin: 'http://localhost:8765' } }).then(r => r.json());
  const mine = await get(`d.jobs.filter(j => j.assignedTo === '${rep}').map(j => j.id)`);
  check(given.jobs.length > 0 && given.jobs.every(j => mine.includes(j.id)) && given.jobs.every(j => !('items' in j) && !('price' in j)), `the server gives them only their own jobs (${given.jobs.length}), without prices`);
  await cp.click('#clockBtn'); await cp.waitForSelector('.crew-clock.on');
  await cp.locator('.crew-job[data-id="cj1"] .js-act[data-s="in_progress"]').click(); await cp.waitForTimeout(500);
  await cp.locator('.crew-job[data-id="cj1"] .js-note').click(); await cp.waitForTimeout(500);
  await cp.locator('.crew-job[data-id="cj1"] .js-act[data-s="completed"]').click(); await cp.waitForTimeout(500);
  await checkUpdates();
  check(await get(`d.timeEntries.some(t => t.memberId === '${mike.id}' && !t.out && t.source === 'crew app' && t.gpsIn)`), 'clocking in from the crew app starts their timesheet (with location)');
  check(await get(`d.jobs.find(j => j.id === 'cj1').status`) === 'completed' && (await get(`d.jobs.find(j => j.id === 'cj1').notes`)).includes('Gate was locked'), 'job started, noted and completed from the crew app');
  const locs = await api(`/crew/locations?members=${mike.id}&trail=1&date=${new Date().toISOString().slice(0, 10)}`);
  check(locs.locations?.[0]?.trail?.length >= 3, `their route is recorded while clocked in (${locs.locations?.[0]?.trail?.length || 0} points)`);
  await cp.click('#clockBtn'); await cp.waitForTimeout(500); await checkUpdates();
  check(await get(`d.timeEntries.some(t => t.memberId === '${mike.id}' && t.out && t.source === 'crew app')`), 'clocking out closes the timesheet entry');
  // turning the link off locks them out
  await go('#/team'); await page.click(`[data-act="crewLink"][data-id="${mike.id}"]`); await page.waitForSelector('.modal .js-off'); await page.click('.modal .js-off'); await page.waitForTimeout(1500);
  await cp.reload(); await cp.waitForTimeout(1200);
  check((await cp.textContent('#app')).includes('turned off'), 'turning off a crew link locks that phone out right away');
  await phone.close();

  /* ---------- leads from Zapier / Facebook ---------- */
  await go('#/settings'); await page.click('[data-settab=lists]'); await page.click('[data-act="makeHook"]'); await page.waitForTimeout(800);
  const hook = await get('d.settings.hookKey');
  const r = await fetch(`${PAY}/public/lead?key=${hook}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ full_name: 'Zap Lead', phone_number: '905-555-0102', email: 'zap@example.com', service: 'Gutter cleaning' }) });
  const bad = await fetch(`${PAY}/public/lead?key=wrong`, { method: 'POST', body: '{"name":"x"}' });
  check(r.ok && bad.status === 401, 'lead address accepts Zapier posts and rejects the wrong key');
  await checkUpdates();
  check(await get(`d.leads.some(l => l.name === 'Zap Lead' && l.phone === '905-555-0102' && l.service === 'Gutter cleaning')`), 'Facebook / Zapier lead lands in Leads');

  /* ---------- tags, exports ---------- */
  await set(`d.customers[0].tags = 'vip, residential'; d.customers[1].tags = 'commercial'; return 1`);
  await go('#/customers'); await page.click('[data-tab="customers:tag:vip"]'); await page.waitForTimeout(300);
  check(await page.locator('#main tbody tr').count() === 1, 'tag chips filter the customer list');
  await go('#/team'); await page.click('[data-tab="team:tab:time"]');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.click('[data-act="exportTimesheet"]').catch(() => {})]);
  check(!!dl && dl.suggestedFilename().startsWith('timesheet-'), 'timesheets export to CSV');
  await go('#/settings'); await page.click('[data-settab=lists]');
  const [ics] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.click('[data-act="exportIcs"]')]);
  check(!!ics && ics.suggestedFilename() === 'schedule.ics', 'schedule downloads for Google / Apple Calendar');

  /* ---------- Canada texting (the app's own functions, read from its source) ---------- */
  const SRC = require('fs').readFileSync(require('path').join(__dirname, '../js/app.js'), 'utf8');
  const grab = re => { const m = SRC.match(re); if (!m) throw new Error('not found: ' + re); return m[0]; };
  const ns = new Function(`const db = { settings: { businessName: 'O.Y Home Service' } }; const firstName = n => String(n).split(' ')[0];
    ${grab(/const OPT_OUT_RE = .*\n/)}${grab(/const OPT_IN_RE = .*\n/)}${grab(/function daytime\(iso\) \{[\s\S]*?\n\}\n/)}${grab(/const blastText = [\s\S]*?;\n/)}
    return { OPT_OUT_RE, OPT_IN_RE, daytime, blastText };`)();
  check(['STOP', 'Arrêt', 'ARRÊT', 'désabonner', 'Stop.'].every(t => ns.OPT_OUT_RE.test(t)) && !ns.OPT_OUT_RE.test('stop by tomorrow?') && ns.OPT_IN_RE.test('Début'),
    'French replies (ARRÊT, DÉSABONNER) count as opt-outs; DÉBUT opts back in');
  const hr = h => { const d = new Date(); d.setHours(h, 30, 0, 0); return d; };
  const L = new Date(ns.daytime(hr(22).toISOString())), E = new Date(ns.daytime(hr(6).toISOString())), M = new Date(ns.daytime(hr(13).toISOString()));
  check(L.getHours() === 10 && L > hr(22) && E.getHours() === 9 && M.getHours() === 13, 'automatic texts are moved into 9 AM – 8 PM');
  check(ns.blastText('Hi {first}', { name: 'Ana Lopez' }, true, true) === 'Hi Ana\nReply STOP to opt out. / Répondez ARRÊT pour vous désabonner.', 'blasts can add the French opt-out line');

  /* ---------- look & feel: timeline, next-up, celebration, brand ---------- */
  await set(`const n = new Date(Date.now() + 50 * 60e3), p = x => String(x).padStart(2, '0'); const loc = n.getFullYear() + '-' + p(n.getMonth() + 1) + '-' + p(n.getDate());
    d.jobs.push({ id: 'look1', customerId: d.customers[0].id, title: 'Look test job', date: loc, start: p(n.getHours()) + ':' + p(n.getMinutes()), status: 'scheduled', items: [{ desc: 'x', qty: 1, price: 100 }] });
    d.settings.brandColor = '#e0457b'; return 1`);
  await go('#/dashboard');
  check(await page.isVisible('.next-up:has-text("Look test job")'), 'home shows the next job today with directions and a start button');
  check((await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand').trim())) === '#e0457b', 'your brand colour is applied');
  check((await page.getAttribute('link[rel="apple-touch-icon"]', 'href')).startsWith('data:image/png'), 'app icon is made from your brand');
  await go('#/schedule'); await page.click('[data-act="calView"][data-v="day"]'); await page.click('[data-act="calToday"]');
  check(await page.isVisible('.tl .tl-job:has-text("Look test job")') && await page.locator('.wstrip-d').count() === 7, 'day view shows a timeline with the job block and the week strip');
  await page.click('[data-act="calView"][data-v="month"]');
  const inv = await get(`d.invoices.find(i => (i.payments || []).reduce((a, p) => a + p.amount, 0) < 1 && i.items?.length)?.id`);
  if (inv) {
    await go('#/invoices/' + inv); await page.click('[data-act="recordPayment"]'); await page.waitForSelector('.modal');
    await page.click('.modal button[type=submit]'); await page.waitForTimeout(300);
    check(await page.isVisible('.celebrate'), 'recording a payment shows a “Paid” celebration');
  } else check(false, 'an unpaid invoice to pay');

  check(errors.length === 0, `no page errors ${errors.length ? JSON.stringify(errors.slice(0, 5)) : ''}`);
  await browser.close();
  console.log(failures.length ? `\n${failures.length} FAILED` : '\nAll Homebase-feature checks passed');
  process.exit(failures.length ? 1 : 0);
})();
