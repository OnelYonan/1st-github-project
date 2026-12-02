/**
 * Business Hub server (Cloudflare Worker).
 *
 * Keeps your secret keys private and lets the Business Hub app:
 *  - Stripe: save customers' cards (Stripe-hosted page), charge them, pay-online links, refunds
 *  - Texting (optional, Twilio): send texts and promo blasts from the app, receive replies
 *  - Inbox: customers' quote approvals and signed agreements arrive in the app automatically
 *
 * Settings (Cloudflare → your Worker → Settings → Variables and Secrets):
 *   STRIPE_SECRET_KEY  (secret)  sk_test_… while testing, sk_live_… when you go live
 *   APP_TOKEN          (secret)  a long random password; the app makes one for you
 *   ALLOWED_ORIGINS    (text)    where your app lives, e.g. https://onelyonan.github.io
 *   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN (secrets), TWILIO_FROM (text, e.g. +14165550100)  optional, for texting
 * Storage: a KV namespace bound as INBOX (created for you by the Deploy button).
 *
 * See STRIPE-SETUP.md for step-by-step instructions.
 */

const STRIPE = 'https://api.stripe.com/v1';

/** Stripe wants form encoding with brackets for nested values: metadata[invoice]=INV-1. */
function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null || v === '') continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') form(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

async function stripe(env, method, path, params, idempotencyKey) {
  const headers = { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` };
  let url = STRIPE + path, body;
  if (method === 'GET') { const q = params ? form(params).toString() : ''; if (q) url += '?' + q; }
  else { headers['Content-Type'] = 'application/x-www-form-urlencoded'; body = form(params || {}).toString(); }
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const res = await fetch(url, { method, headers, body });
  const data = await res.json();
  if (!res.ok) { const e = new Error(data.error?.message || 'Stripe error'); e.stripe = data.error || {}; e.status = res.status; throw e; }
  return data;
}

/** Constant-time comparison so the token can't be guessed by timing. */
function sameToken(a = '', b = '') {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const cardOut = pm => ({ id: pm.id, brand: pm.card?.brand, last4: pm.card?.last4, exp_month: pm.card?.exp_month, exp_year: pm.card?.exp_year, wallet: pm.card?.wallet?.type || '' });
const cents = amount => { const c = Math.round(Number(amount) * 100); if (!Number.isFinite(c) || c < 50) { const e = new Error('Amount must be at least 0.50'); e.status = 400; throw e; } return c; };

const smsOn = env => /^AC\w{8,}/.test(env.TWILIO_ACCOUNT_SID || '') && !!env.TWILIO_AUTH_TOKEN && /^\+?\d{10,15}$/.test(String(env.TWILIO_FROM || '').replace(/[\s()-]/g, ''));
const e164 = n => { const d = String(n || '').replace(/[^\d+]/g, ''); return d.startsWith('+') ? d : d.length === 10 ? '+1' + d : d ? '+' + d : ''; };
const twilioFrom = env => String(env.TWILIO_FROM).replace(/[\s()-]/g, '');
async function twilio(env, path, params) {
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/${path}`, {
    method: 'POST', body: new URLSearchParams(params),
    headers: { Authorization: 'Basic ' + btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`), 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  const d = await res.json().catch(() => ({}));
  return res.ok ? { id: d.sid, status: d.status } : { error: d.message || 'Twilio error', code: d.code || '' };
}
const sendSms = (env, to, text) => twilio(env, 'Messages.json', { To: e164(to), From: twilioFrom(env), Body: String(text).slice(0, 1600) });
const xml = s => String(s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const kvJSON = async (env, k, def = null) => { try { const v = await env.INBOX?.get(k); return v ? JSON.parse(v) : def; } catch { return def; } };
const stripeKeyOn = env => /^(sk|rk)_/.test(env.STRIPE_SECRET_KEY || '');
const DAY = 86400;

/** Keep something for the app to collect (60 days). */
async function toInbox(env, kind, data) {
  if (!env.INBOX) throw Object.assign(new Error('Inbox storage is not set up on this server.'), { status: 501 });
  const key = `in:${Date.now().toString(36)}:${crypto.randomUUID().slice(0, 8)}`;
  await env.INBOX.put(key, JSON.stringify({ kind, at: new Date().toISOString(), ...data }), { expirationTtl: 60 * DAY });
  return key;
}

/** Twilio signs its webhooks: HMAC-SHA1 of the URL plus the sorted form fields, keyed with the auth token. */
async function twilioSigned(req, env, params) {
  const sig = req.headers.get('X-Twilio-Signature') || '';
  const data = new URL(req.url).href + Object.keys(params).sort().map(k => k + params[k]).join('');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.TWILIO_AUTH_TOKEN), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
  return sameToken(btoa(String.fromCharCode(...mac)), sig);
}

/** Routes anyone may call: customers sending back a signed quote or agreement, and Twilio delivering a reply. */
async function publicRoute(req, env, url) {
  const p = url.pathname.replace(/\/+$/, '');
  if (p === '/public/submit' && req.method === 'POST') {
    const text = await req.text();
    if (text.length > 150000) throw Object.assign(new Error('Too large'), { status: 413 });
    let b; try { b = JSON.parse(text); } catch { throw Object.assign(new Error('Bad request'), { status: 400 }); }
    if (!['quote', 'plan'].includes(b.k) || typeof b.id !== 'string' || b.id.length > 40) throw Object.assign(new Error('Bad request'), { status: 400 });
    await toInbox(env, 'response', { data: b }); // the app checks it against the real quote before using it
    return { ok: true };
  }
  if (p.startsWith('/crew/me') || p === '/crew/event') { // the crew app, with that employee's own link
    const tok = req.headers.get('X-Crew-Token') || '';
    const crew = /^[\w-]{20,}$/.test(tok) ? await kvJSON(env, 'crew:' + tok) : null;
    if (!crew) return new Response(JSON.stringify({ error: 'This crew link was turned off. Ask the office for a new one.' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
    if (p === '/crew/me') return crew;
    const b = await req.json().catch(() => ({}));
    if (!['clockIn', 'clockOut', 'jobStatus', 'note', 'loc'].includes(b.type)) throw Object.assign(new Error('Bad request'), { status: 400 });
    const ev = { type: b.type, memberId: crew.memberId, jobId: String(b.jobId || '').slice(0, 40), status: String(b.status || '').slice(0, 20), note: String(b.note || '').slice(0, 1000),
      lat: +b.lat || null, lng: +b.lng || null, acc: +b.acc || null, at: new Date().toISOString() };
    if (ev.lat && ev.lng) { // where they are now, plus today's trail (kept 30 days)
      const k = `trail:${crew.memberId}:${ev.at.slice(0, 10)}`, trail = await kvJSON(env, k, []);
      trail.push({ lat: ev.lat, lng: ev.lng, at: ev.at, type: ev.type }); await env.INBOX.put(k, JSON.stringify(trail.slice(-600)), { expirationTtl: 30 * DAY });
    }
    if (b.type !== 'loc') await toInbox(env, 'crew', ev);
    return { ok: true };
  }
  if (p === '/twilio/voice' && req.method === 'POST') { // someone calls your business number: it rings your cell
    const params = Object.fromEntries(new URLSearchParams(await req.text()));
    if (!smsOn(env) || !(await twilioSigned(req, env, params))) return new Response('Forbidden', { status: 403 });
    const cfg = await kvJSON(env, 'cfg', {});
    await toInbox(env, 'call', { dir: 'in', from: params.From || '', sid: params.CallSid || '' });
    const twiml = cfg.forwardTo ? `<Response><Dial timeout="25" callerId="${xml(params.From || twilioFrom(env))}">${xml(e164(cfg.forwardTo))}</Dial><Say>Sorry, we missed your call. Please leave a message after the beep.</Say><Record maxLength="120"/></Response>`
      : `<Response><Say>Thanks for calling ${xml(cfg.business || 'us')}. Please leave a message after the beep, or send us a text.</Say><Record maxLength="120"/></Response>`;
    return new Response('<?xml version="1.0" encoding="UTF-8"?>' + twiml, { headers: { 'Content-Type': 'text/xml' } });
  }
  if (p === '/public/lead' && req.method === 'POST') { // Zapier / Facebook Lead Ads / your website: new leads come in here
    const cfg = await kvJSON(env, 'cfg', {});
    if (!cfg.hookKey || !sameToken(url.searchParams.get('key') || '', cfg.hookKey)) return new Response(JSON.stringify({ error: 'Wrong key' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
    const text = await req.text(); if (text.length > 20000) throw Object.assign(new Error('Too large'), { status: 413 });
    let b; try { b = JSON.parse(text); } catch { b = Object.fromEntries(new URLSearchParams(text)); }
    const pick = (...ks) => { for (const k of ks) { const v = b[k] ?? b[k.toLowerCase()]; if (v) return String(v).slice(0, 300); } return ''; };
    const lead = { name: pick('name', 'full_name', 'fullName') || [pick('first_name'), pick('last_name')].filter(Boolean).join(' '), phone: pick('phone', 'phone_number'), email: pick('email'),
      address: pick('address', 'street_address'), service: pick('service', 'interest'), notes: pick('notes', 'message', 'comments'), source: pick('source') || 'Facebook / Instagram' };
    if (!lead.name && !lead.phone && !lead.email) throw Object.assign(new Error('A name, phone or email is required'), { status: 400 });
    await toInbox(env, 'lead', { lead });
    return { ok: true };
  }
  if (p === '/twilio/inbound' && req.method === 'POST') {
    const params = Object.fromEntries(new URLSearchParams(await req.text()));
    if (!smsOn(env) || !(await twilioSigned(req, env, params))) return new Response('Forbidden', { status: 403 });
    await toInbox(env, 'sms', { from: params.From || '', body: String(params.Body || '').slice(0, 2000), sid: params.MessageSid || '', media: +params.NumMedia || 0 });
    return new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', { headers: { 'Content-Type': 'text/xml' } });
  }
  return null;
}

async function route(req, env, url) {
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
  const q = Object.fromEntries(url.searchParams);
  const cur = String(body.currency || q.currency || 'cad').toLowerCase();

  if (p === '/health') {
    const cfg = await kvJSON(env, 'cfg', {});
    const features = { stripe: stripeKeyOn(env), sms: smsOn(env), inbox: !!env.INBOX, smsFrom: smsOn(env) ? env.TWILIO_FROM : '', calls: smsOn(env), auto: !!env.INBOX && smsOn(env), crew: !!env.INBOX, hooks: !!env.INBOX, forwardTo: cfg.forwardTo || '' };
    if (!stripeKeyOn(env)) return { ok: true, features };
    const acct = await stripe(env, 'GET', '/account');
    return { ok: true, features, mode: env.STRIPE_SECRET_KEY.startsWith('sk_live') ? 'live' : 'test', account: acct.business_profile?.name || acct.settings?.dashboard?.display_name || acct.email || acct.id,
      chargesEnabled: !!acct.charges_enabled, payoutsEnabled: !!acct.payouts_enabled, country: acct.country, currency: acct.default_currency };
  }
  if (p === '/sms' && req.method === 'POST') {
    if (!smsOn(env)) throw Object.assign(new Error('Texting is not set up on the server (Twilio settings missing).'), { status: 501 });
    const to = String(body.to || '').replace(/[^\d+]/g, ''), text = String(body.body || '').slice(0, 1600);
    if (!to || !text) throw Object.assign(new Error('A phone number and message are required.'), { status: 400 });
    return sendSms(env, to, text); // an error with code 21610 means they replied STOP
  }
  /* settings kept on the server (your cell for calls, the key for incoming lead webhooks) */
  if (p === '/config' && req.method === 'POST') {
    if (!env.INBOX) throw Object.assign(new Error('Storage is not set up on this server.'), { status: 501 });
    const cfg = { ...(await kvJSON(env, 'cfg', {})), ...Object.fromEntries(['forwardTo', 'hookKey', 'business'].filter(k => k in body).map(k => [k, String(body[k] || '').slice(0, 200)])) };
    await env.INBOX.put('cfg', JSON.stringify(cfg));
    return { ok: true };
  }
  /* automations: the app hands over the texts to send in the next days; a timer sends each when due */
  if (p === '/auto' && req.method === 'POST') {
    if (!env.INBOX) throw Object.assign(new Error('Storage is not set up on this server.'), { status: 501 });
    const now = Date.now(), items = (body.items || []).filter(x => x && x.id && x.to && x.body && Date.parse(x.at) > now - 3600e3 && Date.parse(x.at) < now + 9 * DAY * 1000).slice(0, 2000)
      .map(x => ({ id: String(x.id).slice(0, 80), to: e164(x.to), body: String(x.body).slice(0, 1600), at: new Date(x.at).toISOString(), kind: String(x.kind || '').slice(0, 30), ref: String(x.ref || '').slice(0, 80) }));
    await env.INBOX.put('auto:queue', JSON.stringify(items));
    return { ok: true, queued: items.length };
  }
  if (p === '/auto' && req.method === 'GET') return { queue: await kvJSON(env, 'auto:queue', []) };
  if (p === '/auto/run' && req.method === 'POST') return { sent: await runAutomations(env, body.now ? Date.parse(body.now) : Date.now()) }; // also runs by itself every 10 minutes
  /* business calling: Twilio rings your cell first, then connects you to the customer from your business number */
  if (p === '/call' && req.method === 'POST') {
    if (!smsOn(env)) throw Object.assign(new Error('Calling needs your Twilio number set up on the server.'), { status: 501 });
    const me = e164(body.me || (await kvJSON(env, 'cfg', {})).forwardTo), to = e164(body.to);
    if (!me || !to) throw Object.assign(new Error('Add your cell number in Settings → Messages → Calling.'), { status: 400 });
    const r = await twilio(env, 'Calls.json', { To: me, From: twilioFrom(env), Twiml: `<Response><Say>Connecting your call.</Say><Dial callerId="${xml(twilioFrom(env))}" timeout="30">${xml(to)}</Dial></Response>` });
    if (!r.error) await toInbox(env, 'call', { dir: 'out', to, sid: r.id });
    return r;
  }
  /* crew: what each employee may see (only their own jobs), and their live locations */
  if (p === '/crew/publish' && req.method === 'POST') {
    if (!env.INBOX) throw Object.assign(new Error('Storage is not set up on this server.'), { status: 501 });
    for (const m of (body.crew || []).slice(0, 50)) {
      if (!/^[\w-]{20,}$/.test(m.token || '')) continue;
      await env.INBOX.put('crew:' + m.token, JSON.stringify({ memberId: m.memberId, name: m.name, business: body.business || '', phone: body.phone || '', jobs: (m.jobs || []).slice(0, 300), at: new Date().toISOString() }));
    }
    for (const t of (body.revoke || []).slice(0, 50)) await env.INBOX.delete('crew:' + t);
    return { ok: true };
  }
  if (p === '/crew/locations' && req.method === 'GET') {
    const out = [];
    for (const id of String(q.members || '').split(',').filter(Boolean).slice(0, 50)) { const v = await kvJSON(env, `trail:${id}:${q.date || new Date().toISOString().slice(0, 10)}`, []); if (v.length) out.push({ memberId: id, last: v.at(-1), trail: q.trail ? v : undefined }); }
    return { locations: out };
  }
  if (p === '/inbox' && req.method === 'GET') {
    if (!env.INBOX) return { items: [], inbox: false };
    const list = await env.INBOX.list({ prefix: 'in:', limit: 100 });
    const items = [];
    for (const k of list.keys) { const v = await env.INBOX.get(k.name); if (v) items.push({ key: k.name, ...JSON.parse(v) }); }
    return { items, more: !list.list_complete };
  }
  if (p === '/inbox/ack' && req.method === 'POST') {
    for (const k of (body.keys || []).slice(0, 100)) if (String(k).startsWith('in:')) await env.INBOX?.delete(k);
    return { ok: true };
  }
  if (!stripeKeyOn(env)) throw Object.assign(new Error('Stripe is not set up on this server (STRIPE_SECRET_KEY missing).'), { status: 501 });
  if (p === '/customers' && req.method === 'POST') {
    const c = await stripe(env, 'POST', '/customers', { name: body.name, email: body.email, phone: body.phone, metadata: { app_customer: body.appCustomerId } },
      body.appCustomerId ? `cust-${body.appCustomerId}` : undefined);
    return { id: c.id };
  }
  if (p === '/card-link' && req.method === 'POST') {
    const s = await stripe(env, 'POST', '/checkout/sessions', { mode: 'setup', customer: body.customer, currency: cur, payment_method_types: ['card'],
      success_url: body.successUrl, cancel_url: body.cancelUrl || body.successUrl, metadata: { purpose: 'save_card' } });
    return { id: s.id, url: s.url };
  }
  if (p === '/cards' && req.method === 'GET') {
    if (!q.customer) throw Object.assign(new Error('customer is required'), { status: 400 });
    const [list, cust] = await Promise.all([
      stripe(env, 'GET', '/payment_methods', { customer: q.customer, type: 'card', limit: 20 }),
      stripe(env, 'GET', `/customers/${encodeURIComponent(q.customer)}`),
    ]);
    return { cards: list.data.map(cardOut), defaultCard: cust.invoice_settings?.default_payment_method || '' };
  }
  if (p === '/cards/remove' && req.method === 'POST') {
    await stripe(env, 'POST', `/payment_methods/${encodeURIComponent(body.paymentMethod)}/detach`, {});
    return { ok: true };
  }
  if (p === '/charge' && req.method === 'POST') {
    try {
      const pi = await stripe(env, 'POST', '/payment_intents', {
        amount: cents(body.amount), currency: cur, customer: body.customer, payment_method: body.paymentMethod,
        off_session: 'true', confirm: 'true', description: body.description, receipt_email: body.receiptEmail,
        metadata: { invoice: body.invoice, app_invoice: body.appInvoiceId }, expand: ['latest_charge'],
      }, body.idempotencyKey);
      return { id: pi.id, status: pi.status, amount: pi.amount_received / 100, receiptUrl: pi.latest_charge?.receipt_url || '' };
    } catch (e) {
      // Declines and "needs the customer to approve" come back here; the app offers a pay link instead.
      return { error: e.message, code: e.stripe?.decline_code || e.stripe?.code || 'error', paymentIntent: e.stripe?.payment_intent?.id || '' };
    }
  }
  if (p === '/pay-link' && req.method === 'POST') {
    const s = await stripe(env, 'POST', '/checkout/sessions', {
      mode: 'payment', customer: body.customer, customer_email: body.customer ? undefined : body.email, success_url: body.successUrl, cancel_url: body.cancelUrl || body.successUrl,
      line_items: [{ quantity: 1, price_data: { currency: cur, unit_amount: cents(body.amount), product_data: { name: body.description || 'Invoice' } } }],
      payment_intent_data: { description: body.description, metadata: { invoice: body.invoice, app_invoice: body.appInvoiceId }, setup_future_usage: body.saveCard ? 'off_session' : undefined },
      customer_creation: body.customer ? undefined : 'always', metadata: { invoice: body.invoice, app_invoice: body.appInvoiceId },
    });
    return { id: s.id, url: s.url };
  }
  if (p === '/session' && req.method === 'GET') {
    const s = await stripe(env, 'GET', `/checkout/sessions/${encodeURIComponent(q.id)}`, { expand: ['payment_intent.latest_charge'] });
    return { status: s.status, paymentStatus: s.payment_status, amount: (s.amount_total || 0) / 100, customer: s.customer || '',
      paymentIntent: s.payment_intent?.id || '', receiptUrl: s.payment_intent?.latest_charge?.receipt_url || '' };
  }
  if (p === '/refund' && req.method === 'POST') {
    const r = await stripe(env, 'POST', '/refunds', { payment_intent: body.paymentIntent, amount: body.amount ? cents(body.amount) : undefined, reason: 'requested_by_customer' },
      body.idempotencyKey);
    return { id: r.id, status: r.status, amount: r.amount / 100 };
  }
  throw Object.assign(new Error('Not found'), { status: 404 });
}

/** Send the automated texts that are due (reminders, review requests, follow-ups). */
async function runAutomations(env, now = Date.now()) {
  if (!env.INBOX || !smsOn(env)) return 0;
  const queue = await kvJSON(env, 'auto:queue', []), keep = []; let sent = 0;
  for (const x of queue) {
    if (Date.parse(x.at) > now) { keep.push(x); continue; }
    if (Date.parse(x.at) < now - 6 * 3600e3) continue; // too late now (e.g. the server was down): skip rather than text at a strange time
    if (await env.INBOX.get('auto:sent:' + x.id)) continue;
    const r = await sendSms(env, x.to, x.body);
    await env.INBOX.put('auto:sent:' + x.id, '1', { expirationTtl: 40 * DAY });
    await toInbox(env, 'autosent', { id: x.id, to: x.to, body: x.body, autoKind: x.kind, ref: x.ref, ok: !r.error, error: r.error || '', code: r.code || '' }); // not "kind": that names the inbox item
    sent++;
  }
  if (keep.length !== queue.length) await env.INBOX.put('auto:queue', JSON.stringify(keep));
  return sent;
}

export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(runAutomations(env)); },
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin') || '';
    const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const cors = {
      'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : allowed[0] || 'null',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Crew-Token', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Max-Age': '86400', Vary: 'Origin',
    };
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (origin && !allowed.includes(origin) && url.pathname !== '/public/lead') return json({ error: 'This website is not allowed to use this server.' }, 403);
    if (url.pathname.startsWith('/public/') || url.pathname.startsWith('/twilio/') || url.pathname.startsWith('/crew/me') || url.pathname === '/crew/event') {
      try {
        const r = await publicRoute(req, env, url);
        if (r instanceof Response) { const h = new Headers(r.headers); for (const [k, v] of Object.entries(cors)) h.set(k, v); return new Response(r.body, { status: r.status, headers: h }); }
        if (r) return json(r);
      }
      catch (e) { return json({ error: e.message || 'Something went wrong' }, e.status || 500); }
      return json({ error: 'Not found' }, 404);
    }
    if (!env.APP_TOKEN) return json({ error: 'The server is missing APP_TOKEN.' }, 500);
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!sameToken(token, env.APP_TOKEN)) return json({ error: 'Wrong app token.' }, 401);
    try { return json(await route(req, env, url)); }
    catch (e) { return json({ error: e.message || 'Something went wrong', code: e.stripe?.code || '' }, e.status && e.status < 500 ? e.status : 502); }
  },
};
