# Paths

Ask "what happens if I…?" about your money. Paths models your accounts, debts, and cash flows day
by day for up to 60 years, then shows what a change would do:

* *What if we sell the rental?* — near-term cash cushion vs long-term wealth.
* *What if I pay this loan off early?* — can I sustain it without dipping below my cash floor, and does it matter in 30 years?
* *What if I sell company stock as it vests?* — and does the answer hold in a bear market?

Live: https://timarnold192842.github.io/paths-planner/ (opens with a fictional demo household)

## How it works

Everything is on one screen: the answer on the left, the list you edit on the right.

* **Plan** — every account, debt, cash flow, and event lives here exactly once.
* **What-ifs** — named lists of changes on top of the plan: a different amount or date, something
  switched on or off, something added. They never copy the plan, so plan edits apply everywhere.
  Switch them on one at a time or together.
* **The what-if table** — every what-if always shows what it would do against your plan as it is:
  the difference at the end of the chart, the lowest cash on the way there, and the same
  difference under the other cases of an **outlook** (stock price Bear/Mid/Bull, returns, inflation).
* **The list** — the only place anything is edited. Amounts, dates and on/off are edited in the
  row, the full form opens in the same panel, and the chart follows as you type. Press *Edit* on a
  what-if and the same list edits that what-if instead of the plan; *Make it the plan* adopts it.

Borrowing is first-class: a home-equity line, a 0% intro card, a balance transfer or a loan is one
debt with terms (fees, rate changes, payment rules, payoff date, credit limit) instead of a string
of hand-built transactions; credit lines can act as a safety net when cash runs low.

Every result explains itself: the change in net worth is broken down into income, spending,
taxes, interest, fees, and growth — per year, and as the difference a what-if makes.
Check-ins keep the plan current while tracking actual vs. expected.

Also: funding waterfalls ("pay college from the 529 first, then cash"), account tax treatments
(401k, Roth, HSA, 529, brokerage, company stock, property) with back-of-the-envelope taxes and an
after-tax net-worth lens, paychecks with payroll taxes, withholding and deductions (Social
Security stops at the wage base, a 401(k) at its limit) trued up against the federal brackets
each April, equity grants (RSUs vesting in shares, ISOs exercised and sold at a chosen date), taxes on sales charged on the day or with the year's April 15 payment, dated amount changes, flows that stop when an asset is sold, and an importer for the
old Forecast app. The list can be reordered by dragging (mouse, touch or ↑/↓ on the grip),
cash flows can be dragged between groups, and groups fold. The chart can show any
account, loan, account-type total or plan total (“+ Add line…”); every line can be hidden or
moved to a right-hand axis (“R”), and its range can be nudged by
±1 week, month or year.

See [docs/DESIGN.md](docs/DESIGN.md) for the model and engine rules.

## Your data

Plans are saved in your browser (local storage). Use **Settings → Export backup** to move a plan
between devices; server sync is the next milestone. This repository contains no personal data.

## Emergency summary

The shield button in the top bar opens a printable "if something happens to me" guide for a spouse
or family member: what to do first, who to call, how to get into the logins, and one card per
account and debt (holder, account number, owner, beneficiary, what to do). Fill in what the plan
does not hold, check the Preview, then **Print / Save as PDF** (Letter, portrait). Sign-in is
recorded as a website, a username and the *name* of the password-manager item; there is no field
for passwords, PINs, security answers or full SSNs. The details are saved with the plan, unencrypted;
**Settings → Export without emergency details** makes a file that is safe to share, and importing
it later keeps the details already in the browser.

## Development

No build step — native ES modules with vendored [Preact](https://preactjs.com),
[htm](https://github.com/developit/htm), and [uPlot](https://github.com/leeoniya/uPlot) in `vendor/`.

```sh
python3 -m http.server 8000      # then open http://localhost:8000
node --test tests/*.test.mjs     # engine tests (Node 20+)
```

`tests/parity.test.mjs` checks the engine against the old Forecast app when `../budget-pages`
exists next to this repo (or `LEGACY_FORECAST_DIR` points at it); otherwise it is skipped.

GitHub Pages serves the repository root from `main`.

## Sync server (optional)

`server/` is a Cloudflare Worker + D1 database that serves the app and keeps one copy of the plan so every
device sees the same changes. The static GitHub Pages copy needs none of this and stays browser-only.

- Sign-in is a single passphrase held as a Worker secret (`APP_PASSPHRASE`, `SESSION_SECRET`); nothing secret is in the repo.
- The plan is saved with a revision number; a save from a stale copy is refused and the app asks which copy to keep.
  Earlier versions are listed under Settings → Sync between devices.
- Deploy: `node scripts/stage-server.mjs`, then `cd server && npx wrangler deploy`
  (first time only: `npx wrangler d1 execute paths --remote --file=schema.sql`).
- Local run: put `APP_PASSPHRASE` and `SESSION_SECRET` in `server/.dev.vars` (git-ignored), then `npx wrangler dev`.
