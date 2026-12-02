# Business Hub

A booking and business app for a home-services business (window cleaning, gutters, pressure washing, lawn care and similar). It runs in any browser and installs on an iPhone like a normal app.

**Live app:** https://onelyonan.github.io/1st-github-project/

## What it does

**Work**
- **Dashboard**: income, expenses, profit after commissions, paid to team, and money owed, plus a "Needs attention" list, today's schedule, to-dos and the time clock.
- **Schedule**: month, week and day views with team colours. Drag a job to another day to reschedule it. One-tap route for the day in Google Maps.
- **Jobs**: price, cleaner and sales-rep commission, photos, job timer, quick texts (confirm, on my way, review request) and job profit.
- **Finishing a job**: one tap to create the invoice, ask “How did we do?” or go to the next job.
- **Best driving order** for a day's jobs (opens in Google Maps, can set the times), and **Text crew** their schedules with addresses and map links. Assigning a job offers to text that person.
- **Ratings**: a “How did we do?” page. Happy customers are invited to post a Google review; unhappy ones can tell you privately first (the Google link stays available, as Google requires). Ratings show in Reports.
- **Collect in person**: a QR code the customer scans to pay with Apple Pay, Google Pay or a card; the invoice marks itself paid.
- **Crew app**: each employee gets a private link with only their own jobs (no prices or other customers), clock in/out, start/complete and notes. **Live map** of the crew and their route for any day.
- **Automatic texts** sent by your server even when the app is closed: appointment reminders, rating requests, quote follow-ups, overdue reminders.
- **Business calling**: calls show your business number; calls to it ring your cell and appear in each customer's history.
- **Integrations**: leads from Zapier / Facebook Lead Ads, events out to Zapier, Google Calendar (per job, or download the schedule), timesheet CSV export, customer tag filters.
- **Batch texts**: remind tomorrow's customers, chase all overdue invoices (with pay links) and follow up all waiting quotes in one go.
- **Repeat visits**: weekly, monthly or custom schedules (every N days, weeks or months on chosen weekdays, ending after a number of visits or on a date).
- **To-dos** and a **time clock** with weekly timesheets.

**Sales**
- **Door knocking**: a full-screen satellite map like Apple Maps that you can rotate and tilt.
  - **Territories**: draw areas on the map, assign each to a rep, and see coverage (houses knocked, sales, close rate, what hasn't been visited in 60 days). Filter the map by rep or territory.
  - **Leaderboard**: doors, conversations, sales, close rate and revenue sold per rep, by week, month, year or all time.
  - Tap a house to pin it: ✓ yes, ✗ no, quoted, come back later or not home, with notes and a full knock history.
  - Show pins from today, this week, month, year or all time (today by default; come-backs that are due always show).
  - Stats by day, week, month and year, with a per-rep breakdown.
- **Leads**: a pipeline board with stages you can rename.
- **Online booking form**: a link (and QR code for door hangers) where new customers pick services, address and times. Requests arrive in Leads by themselves, encrypted so only your phone can read them.
- **Customers**: activity timeline, notes, cards on file, statements and CSV import.
- **Quotes and invoices**: deposits, reminders, pay-online links and PDF.
- **Online quote approval**: customers get a link to their quote, tick any optional extras, sign and approve, or ask for changes. Approvals and signed agreements arrive in the app automatically (checked every 30 seconds while it's open), end-to-end encrypted through the free ntfy.sh relay, or through your own server if you connected one. A deposit invoice is created when needed. If the relay can't be reached, the customer gets a link to text back instead.
- **Messages**: a conversation for each customer, quick templates, and **promo blasts** to all customers, plan customers, lapsed customers or a tag, with STOP opt-outs handled for you. With Twilio connected, texts go from your business number and replies show up in the app.
- **Service plans**: signed agreements.
  - Templates with a main service plus add-ons (every visit or once a term).
  - Terms and conditions covering damage, liability and early cancellation.
  - Sign in person or send a signing link.
  - The cancellation fee is applied automatically.
- **Stripe (optional)**: save cards securely, charge them in one tap, pay-online links, refunds, and auto-charging plan visits. Set up in the app with a step-by-step guide and a one-tap Deploy to Cloudflare button. See [STRIPE-SETUP.md](STRIPE-SETUP.md).

**Money and team**
- **Income, expenses** (receipt photos, recurring expenses) and a **mileage log**.
- **Reports**: profit and loss, sales tax, aging, lead sources and team, plus CSV exports.
- **Team and time**: roles, pay rates, commission rates, timesheets, and a commission payout tab with "Mark paid".

**Everywhere**
- On iPhone: ☰ menu top left (or swipe in from the left edge), ••• for each screen's options, swipe rows left for Edit / Delete / Done, pull down to refresh, Messages button with unread badge.
- Address auto-complete.
- Search (Ctrl/Cmd + K).
- Undo after deleting.
- Dark mode.
- Works offline (except maps and address look-up).

## Using it on your iPhone

1. Open the live link in **Safari**.
2. Tap **Share → Add to Home Screen**.
3. Open it from the new icon. It runs full-screen like an app.

## Your data

- Everything is stored **privately on your device** (in the browser's storage). Nothing is sent to a server, except card charges if you connect Stripe.
- Photos and receipts are stored separately, so saving stays fast even with hundreds of photos.
- The app keeps **automatic daily copies of the last 7 days**. Roll back from **Settings → Data & backup**.
- **Download a backup** regularly (photos included). Use **Restore from backup** to move to a new phone. Backups never include your Stripe app token.
- **Sync between your phone and computer** (Settings → Data & backup → Turn on sync): uses a free private gist on your GitHub account. Data is encrypted on your device first and only your devices hold the key. Changes from every device are combined record by record, photos included. Add a device with the pairing link (email it to yourself, or scan the QR code).

## For developers

No build step: plain HTML, CSS and JavaScript.

| Path | What it is |
|---|---|
| `index.html`, `js/app.js`, `css/styles.css` | The app |
| `js/shared.js` | Helpers shared with the signing page (link packing, signature pad, default terms) |
| `sign.html`, `js/sign.js` | The page customers use to sign service agreements |
| `paid.html` | Thank-you page after a customer saves a card or pays |
| `stripe-worker/` | Optional server for Cloudflare Workers: Stripe, texting (Twilio) and the inbox for approvals and replies. Has a Deploy to Cloudflare setup |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline support and home-screen app |

Run all tests (needs Node, Playwright and Python 3):

```bash
bash tests/run-all.sh
```

This runs the main end-to-end test, Stripe (against a fake Stripe), commissions, photos, daily copies, quote approval / texting / blasts / booking form / batch texts / map filters (against a fake Twilio and relay), two-device sync (against a fake GitHub), a "tap every button" test on phone and desktop, and an iPhone layout audit that checks every main screen for anything off-screen.
