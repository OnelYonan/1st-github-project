/* Crew app: one employee's own jobs and time clock. Talks only to the business's server,
 * using this employee's private link. Location is shared while clocked in and this page is open. */
(() => {
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
const pad = n => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmtTime = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${(h % 12) || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`; };
const fmtDay = d => { const t = todayStr(); if (d === t) return 'Today'; const x = new Date(d + 'T12:00'); const tm = new Date(); tm.setDate(tm.getDate() + 1);
  if (d === `${tm.getFullYear()}-${pad(tm.getMonth() + 1)}-${pad(tm.getDate())}`) return 'Tomorrow'; return x.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }); };
let cfg;
try { const raw = location.hash.slice(1); cfg = raw ? JSON.parse(decodeURIComponent(escape(atob(raw)))) : JSON.parse(localStorage.getItem('crew.cfg') || 'null'); if (raw) localStorage.setItem('crew.cfg', JSON.stringify(cfg)); } catch { cfg = null; }
if (!cfg?.s || !cfg?.t) { app.innerHTML = '<div class="card sign-card"><h1>This crew link isn’t complete</h1><p class="muted">Ask the office to send it again.</p></div>'; return; }
const api = (path, body) => fetch(cfg.s.replace(/\/+$/, '') + path, { method: body ? 'POST' : 'GET', headers: { 'X-Crew-Token': cfg.t, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
  .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Couldn’t reach the office'); return d; });
const where = () => new Promise(res => {
  if (!navigator.geolocation) return res({});
  navigator.geolocation.getCurrentPosition(p => res({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), acc: Math.round(p.coords.accuracy) }), () => res({}), { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 });
});
const send = async (type, extra = {}) => api('/crew/event', { type, ...extra, ...(await where()) });
let me = null, clockedIn = localStorage.getItem('crew.clockedIn') || '', locTimer = 0;
const toast = msg => { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.append(t); setTimeout(() => t.remove(), 2600); };
function startLoc() { clearInterval(locTimer); if (clockedIn) locTimer = setInterval(() => { if (document.visibilityState === 'visible') send('loc').catch(() => {}); }, 5 * 60e3); }
function render() {
  const jobs = me.jobs || [], t = todayStr();
  const days = [...new Set(jobs.filter(j => j.date >= t).map(j => j.date))];
  const job = j => `<div class="card crew-job ${j.status}" data-id="${esc(j.id)}">
      <div class="crew-job-top"><div><div class="crew-time">${j.start ? fmtTime(j.start) + (j.end ? ' – ' + fmtTime(j.end) : '') : 'Any time'}</div><h2>${esc(j.title)}</h2>
        <div class="muted">${esc(j.customer)}</div></div><span class="badge ${j.status === 'completed' ? 'good' : j.status === 'in_progress' ? 'warn' : 'info'}">${j.status === 'in_progress' ? 'In progress' : j.status === 'completed' ? 'Done' : 'Scheduled'}</span></div>
      ${j.address ? `<a class="crew-addr" href="https://maps.apple.com/?daddr=${encodeURIComponent(j.address)}" target="_blank" rel="noopener">📍 ${esc(j.address)}</a>` : ''}
      ${j.work?.length ? `<div class="crew-work">${j.work.map(w => `<span class="badge">${esc(w)}</span>`).join(' ')}</div>` : ''}
      ${j.notes ? `<div class="crew-notes">${esc(j.notes)}</div>` : ''}
      <div class="row crew-actions">
        ${j.phone ? `<a class="btn btn-sm" href="tel:${esc(j.phone)}">Call</a><a class="btn btn-sm" href="sms:${esc(j.phone)}">Text</a>` : ''}
        ${j.status === 'scheduled' && j.date === t ? `<button class="btn btn-sm js-act" data-s="in_progress">Start job</button>` : ''}
        ${j.status !== 'completed' && j.date <= t ? `<button class="btn btn-sm btn-primary js-act" data-s="completed">Complete</button>` : ''}
        <button class="btn btn-sm js-note">Add note</button></div></div>`;
  app.innerHTML = `<header class="crew-head"><div><div class="muted small">${esc(me.business || 'Crew')}</div><h1>Hi ${esc((me.name || cfg.n || '').split(' ')[0])}</h1></div></header>
    <button class="crew-clock ${clockedIn ? 'on' : ''}" id="clockBtn">${clockedIn ? `<b>Clock out</b><span>On the clock since ${new Date(clockedIn).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>` : '<b>Clock in</b><span>Start your day</span>'}</button>
    ${clockedIn ? '<p class="muted small crew-loc">📍 Your location is shared with the office while you’re clocked in and this app is open.</p>' : ''}
    ${days.length ? days.map(d => `<h3 class="group-label">${fmtDay(d)}</h3>${jobs.filter(j => j.date === d).map(job).join('')}`).join('') : '<div class="card"><p class="muted">No jobs scheduled for you in the next two weeks.</p></div>'}
    ${jobs.some(j => j.date < t && j.status !== 'completed') ? `<h3 class="group-label">Still open from before</h3>${jobs.filter(j => j.date < t && j.status !== 'completed').map(job).join('')}` : ''}
    <p class="muted small" style="text-align:center;margin-top:18px">Tip: Share → Add to Home Screen to open this like an app.</p>`;
  $('#clockBtn').addEventListener('click', async () => {
    const b = $('#clockBtn'); b.disabled = true;
    try {
      if (clockedIn) { await send('clockOut'); clockedIn = ''; localStorage.removeItem('crew.clockedIn'); toast('Clocked out. Have a good one!'); }
      else { const todayJob = jobs.find(j => j.date === t && j.status !== 'completed'); await send('clockIn', { jobId: todayJob?.id }); clockedIn = new Date().toISOString(); localStorage.setItem('crew.clockedIn', clockedIn); toast('Clocked in'); }
      startLoc(); render();
    } catch (e) { b.disabled = false; toast(e.message); }
  });
  document.querySelectorAll('.js-act').forEach(b => b.addEventListener('click', async () => {
    const id = b.closest('.crew-job').dataset.id, j = jobs.find(x => x.id === id); b.disabled = true;
    try { await send('jobStatus', { jobId: id, status: b.dataset.s }); j.status = b.dataset.s; toast(b.dataset.s === 'completed' ? 'Job complete ✓' : 'Job started'); render(); } catch (e) { b.disabled = false; toast(e.message); }
  }));
  document.querySelectorAll('.js-note').forEach(b => b.addEventListener('click', async () => {
    const id = b.closest('.crew-job').dataset.id, note = prompt('Note for the office (e.g. gate was locked, extra windows):'); if (!note) return;
    try { await send('note', { jobId: id, note }); toast('Note sent'); } catch (e) { toast(e.message); }
  }));
}
async function load() {
  try {
    me = await api('/crew/me');
    if (me.clockedIn && !clockedIn) { clockedIn = new Date(me.clockedIn).toISOString(); localStorage.setItem('crew.clockedIn', clockedIn); }
    if (!me.clockedIn && clockedIn && Date.now() - Date.parse(clockedIn) > 20 * 3600e3) { clockedIn = ''; localStorage.removeItem('crew.clockedIn'); } // stale
    render(); startLoc();
  } catch (e) { app.innerHTML = `<div class="card sign-card"><h1>Couldn’t load your jobs</h1><p>${esc(e.message)}</p><button class="btn" onclick="location.reload()">Try again</button></div>`; }
}
load();
setInterval(() => { if (document.visibilityState === 'visible') load(); }, 120000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { load(); if (clockedIn) send('loc').catch(() => {}); } });
})();
