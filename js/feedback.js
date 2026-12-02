/* "How did we do?" page. Everyone can leave a public Google review (Google doesn't allow hiding it
 * from unhappy customers); people who weren't happy are invited to tell the business privately first.
 * The rating is encrypted here so only the business's app can read it. */
(() => {
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
(async () => {
  let a;
  try { a = await BH.unpack(location.hash.slice(1)); } catch { a = null; }
  if (!a?.b) { app.innerHTML = '<div class="card sign-card"><h1>This link isn’t complete</h1></div>'; return; }
  document.title = `How did we do? · ${a.b}`;
  const review = /^https:\/\//.test(a.r || '') ? a.r : '';
  let stars = 0;
  const send = async (comment = '') => {
    const out = { k: 'feedback', j: a.j, c: a.c, rating: stars, comment, at: new Date().toISOString() };
    try { if (a.x?.t && a.x.pk) await BH.relaySend(a.x.u || 'https://ntfy.sh', a.x.t, 'feedback', await BH.sealFor(out, a.x.pk)); return true; } catch { return false; }
  };
  app.innerHTML = `<article class="card sign-card fb-card">
    <header class="req-head"><img src="icons/icon-180.png" alt="" width="52" height="52"><div><div class="sign-biz">${esc(a.b)}</div><div class="muted small">Thanks for choosing us${a.f ? ', ' + esc(a.f) : ''}!</div></div></header>
    <h1 class="fb-q">How did we do?</h1>
    <div class="fb-stars" role="radiogroup" aria-label="Rating">${[1, 2, 3, 4, 5].map(n => `<button type="button" class="fb-star" data-n="${n}" aria-label="${n} star${n > 1 ? 's' : ''}">★</button>`).join('')}</div>
    <div id="fbNext"></div></article>`;
  document.querySelectorAll('.fb-star').forEach(b => b.addEventListener('click', async () => {
    stars = +b.dataset.n;
    document.querySelectorAll('.fb-star').forEach(x => x.classList.toggle('on', +x.dataset.n <= stars));
    const next = $('#fbNext');
    if (stars >= 4) {
      send();
      next.innerHTML = `<div class="fb-thanks"><h2>Thank you! 🙌</h2><p>That means a lot to a small business.${review ? ' Would you share it on Google? It helps neighbours find us.' : ''}</p>
        ${review ? `<a class="btn btn-primary fb-big" href="${esc(review)}" target="_blank" rel="noopener">Leave a Google review</a>` : ''}
        <form id="fbForm" class="stack" style="gap:8px;margin-top:14px"><label class="muted small" for="fbC">Anything you’d like to tell us? (optional)</label><textarea id="fbC" rows="3"></textarea><button class="btn" type="submit">Send</button></form></div>`;
    } else {
      next.innerHTML = `<div class="fb-thanks"><h2>We’re sorry it wasn’t great</h2><p>Please tell us what went wrong. It goes straight to the owner, and we’ll make it right.</p>
        <form id="fbForm" class="stack" style="gap:8px"><textarea id="fbC" rows="4" required placeholder="What happened?"></textarea><button class="btn btn-primary fb-big" type="submit">Send to ${esc(a.b)}</button></form>
        ${review ? `<p class="muted small" style="margin-top:14px">You can also <a href="${esc(review)}" target="_blank" rel="noopener">leave a public review on Google</a>.</p>` : ''}</div>`;
    }
    $('#fbForm').addEventListener('submit', async e => {
      e.preventDefault();
      const ok = await send($('#fbC').value.trim());
      $('#fbForm').outerHTML = ok ? '<p><b>Thanks, we got it.</b></p>' : `<p>We couldn’t send that online.${a.p ? ` Please text us at <a href="sms:${esc(a.p)}">${esc(a.p)}</a>.` : ''}</p>`;
    });
  }));
})();
})();
