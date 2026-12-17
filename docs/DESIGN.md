# Paths — design

A planning tool for one household that answers one kind of question well:

> "What happens if I do **this**? To my cash in the next few years, to my wealth in the long
> run — and does the answer survive a bad market?"

The old Forecast app (budget-pages) models cash flows well but treats scenarios as an
afterthought: each scenario is a full copy of the plan, copies drift apart, and the only
comparison is a price-path overlay for one stock. The first version of Paths fixed the copies
but split one question across three screens (decisions and their alternatives, scenarios that
pick alternatives, comparisons that pick scenarios). This version keeps the engine and folds
all of that into one idea on one screen.

---

## 1. Core concepts

| Concept | What it is | Example |
|---|---|---|
| **Plan** | The single model of the world. Everything lives here exactly once. | Accounts, debts, cash flows, events, price models. |
| **What-if** | A named list of **changes** on top of the plan: set a field of an item, switch an item on or off. Switch what-ifs on singly or together. | *Sell Goodman* (switches the sale on) · *Pay off the car early* · *Spend $500 less a month* (changes one amount). |
| **Outlook** | Something you *don't* control, with **cases**. One case of each is in use at a time. | *ACME price*: Bear · Mid · Bull. *Inflation*: 2.5% · 4%. |

Why this shape:

* **No copies.** A what-if stores only its changes (`{ id, field, value }`), so fixing a typo
  in a paycheck, adding a repair, or updating a balance instantly applies to every what-if.
* **One mechanism.** "This sale exists only in that what-if" is not a separate kind of
  ownership: the sale is an ordinary plan item that is switched off, and the what-if switches
  it on. Parked, switched-off items are a natural staging area.
* **The comparison is always on.** There is nothing to set up: every what-if always shows what
  it would do against the plan as it is, and under the other cases of an outlook.
* **Adopting is one step.** "Make it the plan" writes a what-if's changes into the plan.
* **IDs, not names.** Every reference is by id, so renaming never breaks anything.

## 2. The plan model

All money is USD unless an item is denominated in a **unit** (e.g. ACME shares).

### Accounts (things you own)

`kind` drives defaults, liquidity, and the tax lens:

| kind | Liquid? | Back-of-envelope tax on withdrawal / liquidation |
|---|---|---|
| `cash` | yes | none |
| `brokerage` (taxable) | yes | LTCG on gain over cost basis |
| `equity` (unit-denominated, e.g. ACME) | yes (sellable) | LTCG on gain over average cost basis |
| `traditional` (401k / Trad IRA) | no | ordinary income (+10% penalty before 59½) |
| `roth` | no | none (assumes qualified) |
| `hsa` | no | none for qualified medical; ordinary (+20% before 65) otherwise |
| `education` (529) | no | none for qualified education; ordinary + 10% on earnings otherwise |
| `property` | no | selling costs + LTCG on gain (minus primary-residence exclusion) |
| `other` (watches, cars…) | no | none |

Fields: `name, kind, balance` (in its unit), `unitId?`, `growth` (annual %), `costBasis?`,
`liquid?` (override), `tags`.

### Debts

`name, balance, rate, payment, paymentDay, payoffDate?, securedBy?` (an account id: when the
asset is sold, the debt is paid from proceeds), `payFrom` (a funding waterfall).

### Cash flows (recurring or one-time)

`name, category, amount, unitId?, schedule, start, end?, growth (annual escalation), from, to`.

* **Schedules** — `once, daily, weekly, biweekly (every 14 days), semimonthly (chosen days,
  e.g. 15 & last), monthly, quarterly, annual`, plus a custom `every N months`.
* **Direction** — `from` empty = income; `to` empty = expense; both = transfer.
* **Funding waterfall** — `from` is an **ordered list**: "pay college from *Maya's 529* until it
  is empty, then from *Cash*." Each source is drained in order; the last source is allowed to
  go negative (that is the "can I sustain it?" signal). Withdrawals from tax-advantaged sources
  are grossed up for the estimated tax/penalty, and a flow can be marked *qualified*
  (education, medical) so 529 / HSA withdrawals stay tax-free.
* **While owned** — `whileOwned: accountId` stops the flow automatically when that asset is
  sold (property tax, insurance, HOA, repairs, rent income). First-class version of the old
  "contingent" link.
* **Share-denominated flows** — an RSU vest is a flow of ACME shares into the ACME account; its
  cost basis is the price on the vest date.

### Events (one-off structural changes)

| Event | Parameters | What the engine does |
|---|---|---|
| `sell` | asset, date, price (model or fixed), selling costs %, fixed costs, primary-residence exclusion, proceeds to | Zeroes the asset, pays off debts `securedBy` it, applies costs and estimated tax on the gain, deposits net proceeds, and ends every `whileOwned` flow. |
| `buy` | new asset (name, kind, price, growth), date, down payment from, closing costs %, mortgage (rate, years) | Creates the asset and an amortizing debt on that date. |
| `payoff` | debt, date, from (waterfall) | Pays the remaining balance in one lump sum. |
| `liquidate` | equity account, schedule, amount (shares, dollars, or % of holding), tax rate, to | Sells units at the modeled price on each date, books the gain against average basis, deposits after-tax proceeds. Models "sell $14k of ACME every vest" and "sell 50% at vest". |

### Price models (units)

A unit (ACME) has a current price and, **per case of an assumption**, a list of dated targets.
The price is linear between targets and grows at a configurable rate after the last one — the
same behaviour as the old app's price targets, but tied to an outlook instead of a hidden
"active scenario" flag.

### Borrowing (debts as instruments)

Any borrowing — a home-equity line, a 0% intro card or balance transfer, a personal loan, a
refinance — is one debt with terms, not a string of transactions:

| Term | Meaning |
|---|---|
| `start` + `balance` | Borrow this amount on this date (empty start = a debt you already have). |
| `proceedsTo` | Where the money goes: an account, or **another debt** it pays off (balance transfer, consolidation, refinance). `transferAll` sizes the loan to whatever that debt owes on the day. |
| `feePct` / `feeFixed` | Upfront fee, added to the balance. |
| `rate` + `rateSteps` | Rate over time (0% for 18 months, then 24.99%). |
| `paymentRule` | `fixed` payment · `amortize` over `termMonths` (recomputed when the rate changes) · `interestOnly` · `minimum` (greater of the $ floor or `minPct`% of balance + interest). |
| `payoffDate` | Pay the rest in full on a date (e.g. the day before a promo ends). |
| `creditLimit` | Makes it a line of credit: transfers and funding orders can **draw** from it. |
| `settings.safetyNet` | Credit lines to draw automatically when cash would otherwise go negative. |

## 3. Engine semantics

* Daily simulation from the plan's *as-of* date to the horizon (default 30 years).
* Per day, in a fixed order so results are deterministic:
  1. growth on accounts (daily-compounded annual rate) and interest on debts;
  2. events (buy → sell → payoff → liquidate);
  3. income flows, then transfers, then expenses (so a paycheck on the 15th covers bills on the 15th);
  4. scheduled debt payments (capped at the remaining balance).
* Every movement is written to a **ledger** (date, item, from, to, amount, tax, note) so any
  point on any chart can be explained.
* Outputs per run: daily series for every account and debt (USD), **net worth**, **after-tax
  net worth** (what you would keep if everything were liquidated that day), **liquid cash**,
  plus metrics:
  * net worth and after-tax net worth at 1, 3, 5, 10, 20 years and at the horizon — nominal
    and in today's dollars (inflation assumption);
  * lowest liquid balance and its date, first date below zero, days below the safety floor;
  * total interest, taxes, and transaction costs paid.
* Pure functions, no DOM. Run in the page (tens of milliseconds per run) and testable in Node.

* **Attribution.** Every day's change in net worth is split into income (by group), spending
  (by group), taxes, interest, fees and transaction costs, and growth (by asset type). Anything
  not explained explicitly goes to an "other" bucket, so the buckets always add up exactly —
  and a test keeps "other" at zero for ordinary plans. Summed per year it is an annual income
  statement; differenced between the plan and a what-if it explains *why* one beats the other.

## 4. One screen

Everything happens on one page with two halves.

**Left: the answer.**

1. **What-if table.** One row per what-if, always showing its effect *on its own* against the
   plan as it is, whether or not it is switched on:
   * the difference in the chosen measure (default: after tax, today's dollars) **at the end
     of the visible chart range** — the range buttons are the only horizon control;
   * the **lowest operating cash** up to that date and when, flagged when it is below the
     cash floor or below zero;
   * the same difference under the **other cases of an outlook** (e.g. ACME Bear / Bull), so
     "does it still win if the market doesn't cooperate?" is answered in the same row.
   A first row shows the plan itself; a last row shows everything that is switched on
   **together**. Opening a row lists its changes in plain words, each removable, with
   *Make it the plan*, *Duplicate* and *Delete*.
2. **Chart.** The plan as it is (dashed) against the plan with the switched-on what-ifs.
   *Difference* plots the gap against a zero line; *Each on its own* draws one line per
   what-if instead of the combination (for alternatives that exclude each other). Outlook cases
   are picked here.
3. **Details**, folded away: what drives the difference (attribution buckets), the next 90
   days, year by year, paychecks and taxes — for whatever is switched on.

**Right: the list.** The whole plan (cash flows, accounts, debts, events, prices), and the only
place anything is edited. Every edit applies as you type and the chart follows.

* Each row says what the item does: its schedule and end date, growth, where the money comes
  from and goes to, and tags for links that are easy to forget ("While I own Goodman",
  "Paycheck", "Secured by…"; a sale says how many cash flows it stops and loans it pays off).
  Group headers show a yearly total.
* The amount and on/off are edited in the row. **⋯** adds the fields changed most often
  (dates, "until sold", growth, rate, payment). The name, or "All options", opens the full
  form *in the same panel*; nothing in it is hidden behind a collapsed section.
* A cash flow can end on a date, or **when an asset is sold** (`whileOwned`), or both; the two
  sit side by side in the form.

* With no what-if selected, edits change the plan.
* Press **Edit** on a what-if and the same list edits *that what-if*: every edit is recorded
  as one of its changes, changed rows are marked and can be reset, and new items exist only
  there. Setting a value back to the plan's value removes the change.

**New what-if.** Start blank and change anything, or use a short form for the common ones
(sell an asset, pay off a debt early, borrow, sell stock on a schedule, buy a home, drop a
group of cash flows); the form creates the what-if with everything it needs.

**Check-ins.** "Update balances" shows what the plan expected each balance to be today next to
your actual numbers, re-baselines the plan to today, and records actual vs. expected net worth
so you can see whether you're running ahead of or behind plan over time.

## 5. UX principles

* **One place for each thing.** One list edits everything; one table answers everything.
  Nothing has to be remembered from another screen.
* **Scope is explicit.** While a what-if is being edited the list is tinted in its color and
  says so; changed rows are marked; an item that only a what-if switches on says which.
* **Nothing shifts while you type.** Messages that come and go sit below the chart.
* **Progressive disclosure.** Common fields first; tax, growth, waterfall, and ownership links
  in "More"; details under the chart are folded.
* **Mobile is first-class.** The list is a bottom drawer on a phone.
* **Local-first.** Autosave in the browser, JSON export/import, and (phase 2) server sync.

## 6. Back-of-envelope taxes

Settings: ordinary income rate, long-term capital-gains rate, state rate, owner birth date (for
the 59½ / 65 penalty ages), primary-residence exclusion. Used for:

* grossing up withdrawals from traditional / HSA / 529 accounts in funding waterfalls;
* tax on gains at sale and liquidation (average-cost basis);
* the **after-tax net worth** lens, which makes "$100k in a 401k" and "$100k in cash" honestly
  comparable.

### Paychecks and the April true-up

An income flow can be marked **a paycheck** (`flow.pay`). Its amount is then *gross* pay, and
each occurrence withholds, in order:

* **payroll deductions** — % of gross or $ per paycheck, optionally into an account (401(k),
  Roth 401(k), HSA) or nowhere (insurance), optionally pre-tax (and, for cafeteria-plan items like
  HSA and health premiums, also exempt from Social Security/Medicare), with an annual limit after which
  the deduction stops for the rest of the year, and an optional employer contribution (% of pay,
  while you contribute);
* **Social Security** 6.2% until the calendar year's wages from that employer reach the wage
  base ($184,500 in 2026), **Medicare** 1.45% always, plus 0.9% on wages above $200k;
* **federal and state withholding** as a % of taxable pay (gross − pre-tax deductions).

Counters reset every January 1st and are shared by every paycheck with the same `employer` name
(salary, bonus and stock vests), which is what makes take-home pay step up late in the year.
A stock vest marked as a paycheck withholds its taxes in shares. `pay.ytdGross` (wages paid
earlier in the as-of year) seeds the counters, assuming the same withholding; check-ins roll it
forward.

Each calendar year's wages are then taxed with the federal brackets and standard deduction for
the filing status (`settings.tax.filing`, MFJ or single), the 0.9% Additional Medicare tax over
the filing threshold, and the flat state rate. Estimated tax − withholding is settled on April 15
of the next year: a payment from, or a refund into, primary cash. The as-of year is skipped when
it started after January and no earlier wages were entered, and the last year is shown as
partial when the horizon ends mid-year (neither can be estimated). Dollar
thresholds are 2026 figures indexed by `settings.inflation`.

Deliberately out of scope for now: credits, itemizing, AMT, NIIT, RMDs, depreciation recapture,
wash sales, state brackets. Non-wage income (rent, withdrawals, gains) keeps the flat rates
above rather than joining the bracket calculation. The goal is directional accuracy for
decisions, not tax filing.

## 7. Persistence and sync

* **Phase 1 (now):** the whole plan is one JSON document (`schema: "paths/2"`) autosaved to
  local storage (plans saved as `paths/1`, with decisions and scenarios, are upgraded to
  what-ifs on load; the old copy is left untouched under its old key), with export/import and an importer for the old Forecast format (accounts,
  loans, transactions, units/price targets, fees, groups, contingent links, sale dates). The
  importer keeps list order, folded groups, plotted accounts/debts and the chart range, and by
  default upgrades old workarounds: net pay that steps up ≈6.2% of gross each year becomes a
  paycheck (gross and withholding inferred so take-home matches, with the bonus and RSU vests as
  wages from the same employer), a card balance plus its same-named "cash from card" deposit
  becomes one borrowing item with the difference as a fee, and college bills are paid from the
  matching 529 first. Its notes are grouped as upgraded / please check / good to know / not
  carried over; `modernize: false` gives a literal import.
* **Phase 2 (built, live at https://paths.tarnold.workers.dev):** one Cloudflare Worker + D1 database
  (`server/`) serves the app and `/api`. Sign-in is a single passphrase (Worker secrets
  `APP_PASSPHRASE`, `SESSION_SECRET`; session token = expiry + HMAC, kept in `paths.sync.v1`); there
  is no Zero Trust or other account service. The browser copy stays the working copy. `src/sync.js`
  pushes after 2 s with `If-Match: rev` and pulls every 30 s / on focus / when back online. A stale
  save gets a 409 and the app asks "use the saved copy" or "keep this device's version" (it never
  merges silently). The server keeps the last 50 revisions plus the last of each day (Settings →
  "Show earlier versions"). Offline edits retry every 8 s. GitHub Pages stays a browser-only copy
  (`/api/ping` is not JSON there, so sync stays off).
* **Linked banks (Plaid):** `server/src/bank.js` holds Link token creation, public-token exchange,
  balances, per-item refresh and removal. Access tokens are AES-GCM encrypted with the `ENC_KEY`
  secret and never leave the server; D1 is also encrypted at rest. Balances refresh daily (cron
  12:00 UTC), when the app opens, and on demand. `PLAID_ENV` (a var in `wrangler.toml`) is
  `production`; the Trial plan's keys are Production keys. OAuth banks return to `/?oauth_state_id=…`
  and `resumeOAuth` reopens Link; the redirect URI must be listed in Plaid's dashboard.
  `server/src/bridge.js` serves `/api/internal/investments[/items]` to the sibling "heresy" Worker
  (service binding, no Bearer session): auth is the `x-bridge-key` header compared with the
  `BRIDGE_KEY` secret (unset or wrong → 404). It returns raw Plaid Investments holdings and
  transactions for items that have investment accounts; tokens and balances never leave Paths.
  `bank_log` (14 days) records connection steps for debugging. The plan stores only
  `link: { refs: [bankAccountId…], auto? }` on accounts and debts (opaque ids; older `link.ref` is
  read too). Several bank accounts may feed one plan item (balances add); one bank account feeds one
  item. Balances reach the plan only by check-in ("Fill from linked banks"), "Use as balance", or the
  per-item "Always use the bank balance" (applied on every load/sync without an undo step; the
  balance box is disabled while it is on). Emergency details can copy or follow the bank's
  institution and last four digits (`autoInstitution` / `autoLastFour`), and `emergency.institutions`
  holds website / phone / username / password-manager item shared by every account at an institution
  (an account's own value wins). Exports without emergency details drop `link` and institutions.

### Emergency summary

A printable household guide for a non-finance reader (spouse / family), at `#/emergency`.

* **Data.** `plan.emergency` (no schema bump) holds what the plan lacks: cover text, a letter,
  `access` (where the password manager, Emergency Kit and device passcodes are kept), `people`,
  `items` (per account / debt id: institution, account number, website, username, password-manager
  item name, owner, titling, beneficiaries, instructions…), `extras` (insurance, benefits, safes,
  online accounts), `documents` and the first-steps checklist. Keyed by item id so exporting
  without details is one reset, what-ifs cannot touch it and the engine never reads it.
  `normalizeEmergency` drops details for items that no longer exist and keeps unknown fields.
* **Hard rule.** No field exists for passwords, PINs, security answers or full SSNs.
* **Document.** `buildDoc(plan, { mask, balances, blanks, today })` in `src/engine/emergency.js`
  returns plain data (cover, numbered sections, blocks); empty sections are dropped and the rest
  renumbered, with cross-references resolved to the final numbers. `src/ui/emergencydoc.js` is a
  thin renderer. Values are "about" figures rounded to $100 as of `plan.asOf`; flows and debts in
  a what-if (`madeFor`) or switched off are left out.
* **Print.** Browser Print → Save as PDF; no library. The sheets are always light, US Letter, and
  use rules and type rather than backgrounds, so they read with "Print backgrounds" off (Safari's
  default). No running headers or CSS page numbers (Safari has neither); sections are numbered.
* **Sharing.** `stripEmergency` (Settings → Export without emergency details) empties the block and
  sets `emergencyStripped`; the importer then calls `keepEmergency` so details already in the
  browser survive a fixed-and-returned shareable file. Not built: encryption at rest, PDF
  passwords, scans, 1Password integration, review reminders, a separate executor edition,
  state-specific legal text.

## 8. What else makes this a killer app (roadmap)

1. **Actuals history chart** — plot past check-ins against what each plan predicted (check-ins themselves are done).
2. **Equity grants** — RSU and ISO grants as first-class items: a number of shares, a vesting
   schedule (quarterly or not), a strike price for options, and a strategy (sell at vest,
   exercise and hold, exercise and sell) that feeds each year's April tax calculation.
   Strategies are ordinary fields, so comparing them is an ordinary what-if.
3. **Monte Carlo** on market assumptions — probability of a cash shortfall and P10/P50/P90
   wealth bands instead of three hand-picked paths.
4. **Sensitivity (tornado)** — which assumptions move end wealth the most.
5. **Goals** — "college fully funded", "financial independence date", "$X cushion by Y".
6. **Spending timeline** — how expenses step up and down over life stages (kids leave, house
   paid off) and what each step is worth over 30 years.
7. **Retirement mechanics** — Social Security estimate, RMDs, Roth conversion ladders.
8. **Plaid balance sync** — reuse the portfolio app's server to refresh balances automatically.

## 9. Architecture

* Static site on GitHub Pages; **no build step** (native ES modules).
* UI: Preact + htm (vendored, ~15 KB). Charts: uPlot (vendored, fast with 10k-point series).
* `src/engine/` — pure modules: schedules, prices, simulate, compile, what-ifs, metrics, payroll,
  upgrade from older plans, legacy import.
* `src/ui/` — components; `src/store.js` — state, undo, persistence.
* Tests: `node --test` against the engine, including a parity test that imports the old app's
  embedded plan and checks the new engine lands close to the old engine's numbers.
* The repo contains **no personal data**; the default plan is a fictional demo. Your plan
  lives in your browser (and later on your sync server).

## 10. Precise rules (from design review)

**Compilation.** `compile(plan, { whatIfs, cases }) → { plan', diagnostics }`:

1. Pick one case per outlook (override → the outlook's case in use → its first case) and
   apply that case's value changes.
2. Apply the changes of each selected what-if, in plan order. A change sets one field
   (`"amount"`, `"schedule.end"`, `"enabled"`…); a null value clears the field. Two selected
   what-ifs setting the same field to different values is reported as a **conflict** (the
   later one wins); a change to an item that no longer exists is reported as **stale**.
   Nothing is silently dropped.
3. Only then drop switched-off items, so a what-if can switch things on as well as off.

**Editing inside a what-if.** Setting a field records a change, or removes it when the value
equals the plan's. A change to a whole object (e.g. `pay`) absorbs later edits inside it. An
item added inside a what-if is stored switched off with `madeFor: <what-if>` plus a change
that switches it on; deleting the what-if deletes those items, and "Make it the plan" keeps
them.

**Ownership.** Assets have explicit `ownedFrom` (default: as-of date) and end at their sale
date. `whileOwned` flows run on days `ownedFrom ≤ d < saleDate`. A `buy` event activates an
asset and a debt that already exist in the plan (with pre-assigned ids), so flows, overrides,
and later events can reference them.

**Day order** (dependency-aware, not by type):
1. growth and interest accrue;
2. income and unit grants (an RSU vest lands before anything can sell it);
3. transfers between accounts;
4. events: buy → sell → liquidate (proceeds are now available) → payoff;
5. expenses;
6. scheduled debt payments.

**Funding waterfall (money is conserved).** For each source in order: compute the net
fraction it yields after estimated tax and penalty, withdraw `min(available, need / netFraction)`,
and book the tax. After the listed sources, any remainder is drawn from the plan's **primary
cash account**, the only account allowed to go negative. A negative primary cash balance is
the shortfall signal and is tracked in metrics; no other account ever goes below zero.

**Sale settlement.** Price − selling costs → pays secured debts first. If the sale is
underwater, the rest of the debt is paid from primary cash. Taxable gain = price − selling
costs − cost basis − exclusion; paying off a mortgage never changes the gain.

**Equity.** Grants can be paychecks (§6) or withhold a flat % of shares (sell-to-cover); vested shares get
the vest-date price as cost basis (average-cost). Liquidations are specified in shares, gross
dollars, or % of holding, are capped at the shares held, and pay capital-gains tax (rate
overridable per event, e.g. short-term). Lot-level tracking is on the roadmap.

**Taxable income flows.** A flow can be marked as taxed at the ordinary rate (e.g. rental
income), so its net amount lands in the account.

**Lenses and effects.** Three balances are reported separately: *operating cash* (cash
accounts), *accessible* (cash + after-tax value of brokerage/equity), and *after-tax net
worth*. A what-if's effect is the difference in the chosen lens on the last day of the visible
range, together with the lowest operating cash up to that day (never one without the other).
Checking against an outlook varies exactly that outlook, for the plan and the what-if alike.

**Changing expenses over time.** Flows support dated **amount steps** (`$2,000/mo until Sep
2027, then $500`) in addition to annual escalation.
