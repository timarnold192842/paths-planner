import { test } from 'node:test';
import assert from 'node:assert/strict';
import { occurrences } from '../src/engine/schedule.js';
import { parseYMD, toYMD } from '../src/engine/dates.js';
import { pricePath } from '../src/engine/prices.js';
import { compile } from '../src/engine/compile.js';
import { conflicts } from '../src/engine/whatif.js';
import { simulate, amountAt } from '../src/engine/simulate.js';
import { normalizePlan } from '../src/engine/model.js';
import { runPlan, effect, deltaSeries, crossovers, stressTest } from '../src/engine/metrics.js';

const D = parseYMD;
const ymds = list => list.map(toYMD);
const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `expected ${a} ≈ ${b} (±${tol})`);

// ---------- schedules ----------
test('monthly schedules clamp to month end and respect the window', () => {
  assert.deepEqual(ymds(occurrences({ freq: 'monthly', start: '2026-01-31' }, D('2026-01-01'), D('2026-04-30'))),
    ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  assert.deepEqual(ymds(occurrences({ freq: 'monthly', start: '2026-01-10', dayOfMonth: 1 }, D('2026-01-01'), D('2026-03-31'))),
    ['2026-02-01', '2026-03-01']);
});

test('twice-a-month, weekly, every-2-weeks, quarterly, yearly and daily', () => {
  assert.deepEqual(ymds(occurrences({ freq: 'semimonthly', start: '2026-02-01', days: [15, 'last'] }, D('2026-02-01'), D('2026-03-31'))),
    ['2026-02-15', '2026-02-28', '2026-03-15', '2026-03-31']);
  assert.deepEqual(ymds(occurrences({ freq: 'weekly', start: '2026-11-04', weekday: 5 }, D('2026-11-01'), D('2026-11-20'))),
    ['2026-11-06', '2026-11-13', '2026-11-20']);
  assert.deepEqual(ymds(occurrences({ freq: 'biweekly', start: '2026-01-02' }, D('2026-01-20'), D('2026-02-28'))),
    ['2026-01-30', '2026-02-13', '2026-02-27']);
  assert.deepEqual(ymds(occurrences({ freq: 'quarterly', start: '2026-01-01' }, D('2026-01-01'), D('2026-12-31'))),
    ['2026-01-01', '2026-04-01', '2026-07-01', '2026-10-01']);
  assert.deepEqual(ymds(occurrences({ freq: 'annual', start: '2026-03-22', month: 10, dayOfMonth: 1 }, D('2026-01-01'), D('2028-12-31'))),
    ['2026-10-01', '2027-10-01', '2028-10-01']);
  assert.equal(occurrences({ freq: 'daily', start: '2026-01-01', end: '2026-01-10' }, D('2026-01-05'), D('2027-01-01')).length, 6);
  assert.deepEqual(ymds(occurrences({ freq: 'once', start: '2026-05-05' }, D('2026-01-01'), D('2026-12-31'))), ['2026-05-05']);
});

test('amount steps and annual escalation', () => {
  const f = { amount: 2000, growth: 10, schedule: { start: '2026-01-01' }, steps: [{ date: '2027-09-01', amount: 500 }] };
  assert.equal(amountAt(f, D('2026-01-01')), 2000);
  near(amountAt(f, D('2027-01-01')), 2200);
  assert.equal(amountAt(f, D('2027-09-01')), 500);
  near(amountAt(f, D('2028-09-01')), 550);
});

// ---------- prices ----------
test('price paths interpolate between targets and compound after the last one', () => {
  const unit = { price: 10, growth: 10, paths: { mid: [{ date: '2027-01-01', price: 20 }, { date: '2028-01-01', price: 40 }] } };
  const p = pricePath(unit, 'mid', '2026-01-01');
  assert.equal(p(D('2026-01-01')), 10);
  near(p(D('2026-07-02')), 15, 0.05);
  near(p(D('2027-07-02')), 30, 0.1);
  near(p(D('2029-01-01')), 44, 0.05);
  assert.equal(pricePath({ price: 7 }, null, '2026-01-01')(D('2040-01-01')), 7);
});

// ---------- fixtures ----------
function basePlan(extra = {}) {
  return normalizePlan({
    name: 'Test',
    asOf: '2026-01-01',
    horizonYears: 5,
    settings: { cashFloor: 10000, inflation: 0, tax: { enabled: true, ordinary: 20, ltcg: 10, state: 0, birthDate: '1980-01-01', residenceExclusion: 0, propertySellingCostPct: 0 } },
    accounts: [{ id: 'cash', name: 'Cash', kind: 'cash', balance: 50000 }],
    ...extra
  });
}
const valueOn = (run, id, ymd) => run.accounts[id][Math.round((D(ymd) - D(run.start)) / 86400000)];
const seriesOn = (run, key, ymd) => run.series[key][Math.round((D(ymd) - D(run.start)) / 86400000)];

// ---------- compile ----------
test('what-ifs switch items on and off and change values; the plan itself is untouched', () => {
  const plan = basePlan({
    flows: [
      { id: 'tax', name: 'Property tax', amount: 100, schedule: { freq: 'monthly', start: '2026-01-15' } },
      { id: 'rent', name: 'Rent income', amount: 900, schedule: { freq: 'monthly', start: '2026-01-01' }, to: 'cash', enabled: false }
    ],
    whatIfs: [
      { id: 'sell', name: 'Sell', changes: [{ id: 'tax', field: 'enabled', value: false }] },
      { id: 'let', name: 'Rent it out', changes: [{ id: 'rent', field: 'enabled', value: true }, { id: 'tax', field: 'amount', value: 150 }, { id: 'tax', field: 'schedule.end', value: '2027-01-01' }] }
    ]
  });
  assert.deepEqual(compile(plan).plan.flows.map(f => f.id), ['tax']);
  assert.deepEqual(compile(plan, { whatIfs: ['sell'] }).plan.flows.map(f => f.id), []);
  const c = compile(plan, { whatIfs: ['let'] }).plan;
  assert.deepEqual(c.flows.map(f => [f.id, f.amount, f.schedule.end]), [['tax', 150, '2027-01-01'], ['rent', 900, undefined]]);
  assert.equal(plan.flows[0].amount, 100);
});

test('what-ifs that disagree are reported and the later one wins; missing items are flagged', () => {
  const plan = basePlan({
    debts: [{ id: 'mort', name: 'Mortgage', balance: 1000, rate: 0, payment: 10 }],
    whatIfs: [
      { id: 'a', name: 'A', changes: [{ id: 'mort', field: 'payoffDate', value: '2027-01-01' }] },
      { id: 'b', name: 'B', changes: [{ id: 'mort', field: 'payoffDate', value: '2028-01-01' }, { id: 'gone', field: 'amount', value: 1 }, { id: 'mort', field: 'payment', value: 99 }] }
    ]
  });
  const c = compile(plan, { whatIfs: ['a', 'b'] });
  assert.equal(c.plan.debts[0].payoffDate, '2028-01-01');
  assert.equal(c.plan.debts[0].payment, 99);
  assert.ok(c.diagnostics.some(d => d.code === 'conflict'));
  assert.ok(c.diagnostics.some(d => d.code === 'stale-change'));
  assert.deepEqual(conflicts(plan, ['a', 'b']).map(x => x.field), ['payoffDate']);
  assert.equal(compile(plan, { whatIfs: ['a'] }).diagnostics.length, 0);
});

// ---------- simulate ----------
test('cash grows daily-compounded and expenses reduce it', () => {
  const plan = basePlan({
    accounts: [{ id: 'cash', name: 'Cash', kind: 'cash', balance: 10000, growth: 10 }],
    flows: [{ id: 'rent', name: 'Rent', amount: 1000, schedule: { freq: 'monthly', start: '2026-01-01' } }]
  });
  const run = simulate(compile(plan).plan);
  near(valueOn(run, 'cash', '2026-01-01'), 10000);
  // 12 payments in 2026 after Jan 1 (Feb..Dec = 11) plus growth; just sanity-check direction and magnitude.
  const v = valueOn(run, 'cash', '2026-12-31');
  assert.ok(v < 10000 * 1.1 - 11000 + 600 && v > 10000 * 1.1 - 11000 - 600, `cash ${v}`);
});

test('waterfall: college paid from the 529 first, then cash; qualified withdrawals are tax-free; money is conserved', () => {
  const plan = basePlan({
    accounts: [
      { id: 'cash', name: 'Cash', kind: 'cash', balance: 100000 },
      { id: '529', name: 'Kid 529', kind: 'education', balance: 30000, costBasis: 20000 }
    ],
    flows: [{ id: 'college', name: 'College', amount: 25000, schedule: { freq: 'annual', start: '2026-09-01' }, from: ['529'], qualified: 'education' }]
  });
  const run = simulate(compile(plan).plan);
  near(valueOn(run, '529', '2026-09-01'), 5000);
  near(valueOn(run, 'cash', '2026-09-01'), 100000);
  near(valueOn(run, '529', '2027-09-01'), 0);
  near(valueOn(run, 'cash', '2027-09-01'), 80000);
  assert.equal(run.totals.taxes, 0);
  // The 529 never goes negative.
  assert.ok(Math.min(...run.accounts['529']) >= -1e-6);
});

test('non-qualified traditional withdrawals are grossed up for income tax and the early penalty', () => {
  const plan = basePlan({
    accounts: [
      { id: 'cash', name: 'Cash', kind: 'cash', balance: 0 },
      { id: 'ira', name: 'IRA', kind: 'traditional', balance: 100000 }
    ],
    flows: [{ id: 'roof', name: 'Roof', amount: 7000, schedule: { freq: 'once', start: '2026-06-01' }, from: ['ira'] }]
  });
  const run = simulate(compile(plan).plan);
  // age 46 → 20% ordinary + 10% penalty → need 7000 / 0.7 = 10000 gross
  near(valueOn(run, 'ira', '2026-06-01'), 90000);
  near(valueOn(run, 'cash', '2026-06-01'), 0);
  near(run.totals.taxes, 3000);
});

test('selling a property pays its mortgage, taxes the gain, and stops its carrying costs', () => {
  const plan = basePlan({
    accounts: [
      { id: 'cash', name: 'Cash', kind: 'cash', balance: 10000 },
      { id: 'house', name: 'House', kind: 'property', balance: 400000, costBasis: 300000 }
    ],
    debts: [{ id: 'mort', name: 'Mortgage', balance: 250000, rate: 0, payment: 0, securedBy: 'house' }],
    flows: [{ id: 'ptax', name: 'Property tax', amount: 500, schedule: { freq: 'monthly', start: '2026-01-15' }, whileOwned: 'house' }],
    events: [{ id: 'sale', type: 'sell', assetId: 'house', date: '2026-06-01', costPct: 6 }]
  });
  const run = simulate(compile(plan).plan);
  // costs 24,000 → proceeds 376,000; mortgage 250,000; gain 400k−24k−300k = 76,000 → tax 7,600
  const before = valueOn(run, 'cash', '2026-05-31');
  near(valueOn(run, 'cash', '2026-06-01') - before, 376000 - 250000 - 7600);
  assert.equal(valueOn(run, 'house', '2026-06-01'), 0);
  assert.equal(run.debts.mort[Math.round((D('2026-06-01') - D('2026-01-01')) / 86400000)], 0);
  const ptax = run.ledger.filter(l => l.item === 'ptax').map(l => l.date);
  assert.deepEqual(ptax, ['2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15', '2026-05-15']);
});

test('equity: vests add shares at vest-price basis (net of withholding); dollar liquidations tax only the gain', () => {
  const plan = basePlan({
    units: [{ id: 'aur', name: 'AUR', price: 10, paths: { base: [{ date: '2027-01-01', price: 20 }] }, assumptionId: 'px' }],
    assumptions: [{ id: 'px', name: 'AUR price', defaultCase: 'base', cases: [{ id: 'base', name: 'Base' }] }],
    accounts: [
      { id: 'cash', name: 'Cash', kind: 'cash', balance: 0 },
      { id: 'stock', name: 'AUR', kind: 'equity', unitId: 'aur', balance: 1000, costBasis: 10000 }
    ],
    flows: [{ id: 'vest', name: 'RSU', amount: 100, unitId: 'aur', withholdPct: 30, schedule: { freq: 'once', start: '2026-07-02' }, to: 'stock' }],
    events: [{ id: 'pull', type: 'liquidate', assetId: 'stock', mode: 'usd', amount: 4000, schedule: { freq: 'once', start: '2027-01-01' } }]
  });
  const run = simulate(compile(plan).plan);
  // Vest on ~Jul 2 at ≈ $15: 70 shares, basis += ~1,050
  const sharesAfterVest = valueOn(run, 'stock', '2026-07-02') / run.units.aur[Math.round((D('2026-07-02') - D('2026-01-01')) / 86400000)];
  near(sharesAfterVest, 1070, 0.001);
  // Sell $4,000 at $20 = 200 shares. Avg basis ≈ (10000+1050)/1070 ≈ 10.33/share → gain ≈ 1934 → tax ≈ 193
  const cashGot = valueOn(run, 'cash', '2027-01-01');
  assert.ok(cashGot > 3790 && cashGot < 3820, `net proceeds ${cashGot}`);
  near(valueOn(run, 'stock', '2027-01-01') / 20, 870, 0.001);
});

test('debts amortize with payments, stop at zero, and pay off on the payoff date', () => {
  const plan = basePlan({
    debts: [
      { id: 'small', name: 'Small', balance: 250, rate: 0, payment: 100, paymentDay: 5 },
      { id: 'big', name: 'Big', balance: 10000, rate: 0, payment: 100, paymentDay: 1, payoffDate: '2026-04-01' }
    ]
  });
  const run = simulate(compile(plan).plan);
  const i = ymd => Math.round((D(ymd) - D('2026-01-01')) / 86400000);
  assert.equal(run.debts.small[i('2026-04-01')], 0);
  near(valueOn(run, 'cash', '2026-04-01'), 50000 - 250 - 10000);
  assert.equal(run.debts.big[i('2026-04-01')], 0);
});

test('a buy event activates a pre-declared asset and mortgage', () => {
  const plan = basePlan({
    accounts: [
      { id: 'cash', name: 'Cash', kind: 'cash', balance: 200000 },
      { id: 'newhome', name: 'New home', kind: 'property', balance: 0, growth: 0 }
    ],
    debts: [{ id: 'newmort', name: 'New mortgage', balance: 0, rate: 0, payment: 1000, paymentDay: 1 }],
    flows: [{ id: 'ins', name: 'Insurance', amount: 100, schedule: { freq: 'monthly', start: '2026-01-10' }, whileOwned: 'newhome' }],
    events: [{ id: 'b', type: 'buy', assetId: 'newhome', debtId: 'newmort', date: '2026-03-01', price: 500000, closingPct: 2, loanAmount: 400000 }]
  });
  const run = simulate(compile(plan).plan);
  assert.equal(valueOn(run, 'newhome', '2026-02-28'), 0);
  near(valueOn(run, 'newhome', '2026-03-01'), 500000);
  near(valueOn(run, 'cash', '2026-03-01'), 200000 - 110000);
  assert.deepEqual(run.ledger.filter(l => l.item === 'ins').map(l => l.date).slice(0, 2), ['2026-03-10', '2026-04-10']);
  near(valueOn(run, 'cash', '2026-04-10'), 90000 - 1000 - 100 - 100);
});

test('only the primary cash account can go negative; shortfalls are measured', () => {
  const plan = basePlan({
    accounts: [{ id: 'cash', name: 'Cash', kind: 'cash', balance: 1000 }, { id: 'b', name: 'Brokerage', kind: 'brokerage', balance: 500 }],
    flows: [{ id: 'x', name: 'Big bill', amount: 5000, schedule: { freq: 'once', start: '2026-02-01' }, from: ['b'] }]
  });
  const r = runPlan(plan);
  near(valueOn(r.run, 'b', '2026-02-01'), 0);
  near(valueOn(r.run, 'cash', '2026-02-01'), 1000 - 4500);
  assert.equal(r.metrics.firstNegative, '2026-02-01');
  near(r.metrics.minCash.value, -3500);
});

// ---------- compare ----------
test('crossovers report sign changes; effects are measured against the plan and under other outlook cases', () => {
  const dates = [0, 1, 2, 3, 4].map(n => D(`2026-01-0${n + 1}`));
  const cross = crossovers([0, 0, 0, 0, 0], [-5000, 5000, -5000, 5000, 5000], dates);
  assert.deepEqual(cross.map(c => c.direction), ['ahead', 'behind', 'ahead']);

  const plan = basePlan({
    accounts: [{ id: 'cash', name: 'Cash', kind: 'cash', balance: 20000, growth: 4 }],
    flows: [{ id: 'pay', name: 'Paycheck', amount: 600, schedule: { freq: 'monthly', start: '2026-01-15' }, to: 'cash' }],
    debts: [{ id: 'loan', name: 'Loan', balance: 15000, rate: 12, payment: 500 }],
    assumptions: [{ id: 'r', name: 'Rates', defaultCase: 'lo', cases: [{ id: 'lo', name: 'Low', patches: [] }, { id: 'hi', name: 'High', patches: [{ id: 'cash', field: 'growth', value: 15 }] }] }],
    whatIfs: [{ id: 'early', name: 'Pay off now', changes: [{ id: 'loan', field: 'payoffDate', value: '2026-01-02' }] }]
  });
  const a = runPlan(plan);
  const b = runPlan(plan, { whatIfs: ['early'] });
  const e = effect(a.run, b.run, plan, 'netWorth');
  assert.ok(e.delta > 0, 'paying off a 12% loan with 4% cash wins long-term');
  assert.ok(e.lowDelta < 0, 'but the lowest cash is lower');
  const oneYear = effect(a.run, b.run, plan, 'netWorth', 365);
  assert.equal(oneYear.date, '2027-01-01');
  assert.ok(oneYear.delta > 0 && oneYear.delta < e.delta, 'the effect is measured at the chosen day');
  assert.equal(deltaSeries(a.run, b.run, plan, 'netWorth').delta.at(-1), e.delta);
  const st = stressTest(plan, [{ whatIfs: ['early'] }], 'r', 'netWorth');
  assert.equal(st.rows.length, 2);
  assert.ok(st.rows[1].cells[0].delta < st.rows[0].cells[0].delta, 'early payoff wins by less when cash earns 15%');
});

// ---------- tax timing for sales ----------
const taxSettings = tax => ({ cashFloor: 10000, inflation: 0, tax: { enabled: true, ordinary: 20, ltcg: 10, state: 0, birthDate: '1980-01-01', residenceExclusion: 0, propertySellingCostPct: 0, ...tax } });
const houseSale = (extra = {}, ev = {}) => basePlan({
  accounts: [
    { id: 'cash', name: 'Cash', kind: 'cash', balance: 10000 },
    { id: 'house', name: 'House', kind: 'property', balance: 400000, costBasis: 300000 }
  ],
  events: [{ id: 'sale', type: 'sell', assetId: 'house', date: '2026-06-01', costPct: 6, ...ev }],
  ...extra
});

test('tax on a sale can wait for April 15 of the next year, joining that year’s tax payment', () => {
  const plan = houseSale({}, { taxTiming: 'taxTime' });
  const run = simulate(compile(plan).plan);
  // gain 400k − 24k costs − 300k basis = 76k → tax 7.6k, not taken on the day
  near(valueOn(run, 'cash', '2026-06-01') - valueOn(run, 'cash', '2026-05-31'), 376000);
  // ...but it is owed, so net worth already reflects it
  near(seriesOn(run, 'taxOwed', '2026-06-01'), 7600);
  near(seriesOn(run, 'netWorth', '2026-06-01') - seriesOn(run, 'netWorth', '2026-05-31'), -24000 - 7600);
  near(valueOn(run, 'cash', '2027-04-14') - valueOn(run, 'cash', '2027-04-15'), 7600);
  near(seriesOn(run, 'taxOwed', '2027-04-15'), 0);
  near(seriesOn(run, 'netWorth', '2027-04-15') - seriesOn(run, 'netWorth', '2027-04-14'), 0);
  near(run.totals.taxes, 7600);
  const bill = run.ledger.find(l => l.kind === 'tax');
  assert.equal(bill.date, '2027-04-15');
  assert.equal(bill.name, '2026 income tax due');
  near(bill.amount, 7600);
  assert.equal(run.taxYears.length, 1);
  near(run.taxYears[0].deferred, 7600);
});

test('a later tax year pushes the payment out; the plan-wide setting applies unless an event overrides it', () => {
  const shifted = simulate(compile(houseSale({}, { taxTiming: 'taxTime', taxYearShift: 1 })).plan);
  assert.equal(shifted.ledger.find(l => l.kind === 'tax').date, '2028-04-15');
  assert.equal(shifted.taxYears[0].year, 2027);

  const bySetting = houseSale({ settings: taxSettings({ saleTiming: 'taxTime' }) });
  const a = simulate(compile(bySetting).plan);
  assert.equal(a.ledger.find(l => l.kind === 'tax').date, '2027-04-15');
  const b = simulate(compile(houseSale({ settings: taxSettings({ saleTiming: 'taxTime' }) }, { taxTiming: 'event' })).plan);
  assert.equal(b.ledger.find(l => l.kind === 'tax'), undefined);
  near(valueOn(b, 'cash', '2026-06-01') - valueOn(b, 'cash', '2026-05-31'), 376000 - 7600);
});

test('tax still owed when the plan ends stays counted against net worth', () => {
  const plan = houseSale({ horizonYears: 1 }, { date: '2026-12-01', taxTiming: 'taxTime' });
  const run = simulate(compile(plan).plan);
  assert.equal(run.ledger.find(l => l.kind === 'tax'), undefined);
  near(run.series.taxOwed.at(-1), 7600);
});

test('a sale’s own basis replaces the account’s; ISO strike price sets the basis of shares added', () => {
  const plan = houseSale({}, { basis: 350000 });
  near(simulate(compile(plan).plan).totals.taxes, 2600);

  const iso = basePlan({
    units: [{ id: 'aur', name: 'AUR', price: 10 }],
    accounts: [{ id: 'cash', name: 'Cash', kind: 'cash', balance: 0 }, { id: 'stock', name: 'AUR', kind: 'equity', unitId: 'aur', balance: 0 }],
    flows: [{ id: 'iso', name: 'ISO', amount: 100, unitId: 'aur', strike: 2, schedule: { freq: 'once', start: '2026-02-01' }, to: 'stock' }],
    events: [{ id: 'out', type: 'liquidate', assetId: 'stock', mode: 'percent', amount: 100, schedule: { freq: 'once', start: '2026-03-01' } }]
  });
  // 100 shares at $10, basis 100 × $2 → gain 800 → tax 80
  const run = simulate(compile(iso).plan);
  near(run.totals.taxes, 80);
  const perShare = simulate(compile({ ...iso, events: [{ ...iso.events[0], basisPerShare: 5 }] }).plan);
  near(perShare.totals.taxes, 50);
  const deferred = simulate(compile({ ...iso, events: [{ ...iso.events[0], taxTiming: 'taxTime' }] }).plan);
  near(valueOn(deferred, 'cash', '2026-03-01'), 1000);
  near(deferred.ledger.find(l => l.kind === 'tax').amount, 80);
});

test('withdrawals follow the plan-wide timing too', () => {
  const plan = basePlan({
    settings: taxSettings({ saleTiming: 'taxTime' }),
    accounts: [
      { id: 'cash', name: 'Cash', kind: 'cash', balance: 0 },
      { id: 'ira', name: 'IRA', kind: 'traditional', balance: 100000 }
    ],
    flows: [{ id: 'bill', name: 'Bill', amount: 10000, from: ['ira'], schedule: { freq: 'once', start: '2026-03-01' } }]
  });
  const run = simulate(compile(plan).plan);
  // 20% ordinary + 10% early-withdrawal penalty on the full 10,000, paid in April 2027 rather than grossed up now
  near(valueOn(run, 'ira', '2026-03-02'), 90000, 5);
  near(run.ledger.find(l => l.kind === 'tax').amount, 3000);
});

// ---------- equity grants ----------
const grantPlan = (grants, extra = {}) => basePlan({
  settings: taxSettings({ ordinary: 30 }),
  units: [{ id: 'aur', name: 'AUR', price: 10, paths: { base: [{ date: '2027-01-01', price: 20 }] }, assumptionId: 'px' }],
  assumptions: [{ id: 'px', name: 'AUR price', defaultCase: 'base', cases: [{ id: 'base', name: 'Base' }] }],
  accounts: [
    { id: 'cash', name: 'Cash', kind: 'cash', balance: 0 },
    { id: 'stock', name: 'AUR', kind: 'equity', unitId: 'aur', balance: 100 }
  ],
  grants,
  ...extra
});

test('an RSU grant vests shares on its schedule, taxed as wages, until its end date', () => {
  const plan = grantPlan([{ id: 'g1', type: 'rsu', name: 'RSU', accountId: 'stock', amount: 50, fedPct: 22, statePct: 0, employer: 'Co', schedule: { freq: 'quarterly', start: '2026-02-01', end: '2026-11-01' } }]);
  const c = compile(plan);
  assert.equal(c.plan.flows.length, 1);
  const run = simulate(c.plan);
  const vests = run.ledger.filter(l => l.kind === 'income').map(l => l.date);
  assert.deepEqual(vests, ['2026-02-01', '2026-05-01', '2026-08-01', '2026-11-01']);
  assert.ok(run.taxYears[0].wages > 0, 'vests count as wages for the tax year');
  const shares = valueOn(run, 'stock', '2026-12-01') / run.units.aur[Math.round((D('2026-12-01') - D('2026-01-01')) / 86400000)];
  assert.ok(shares > 100 && shares < 300, `shares ${shares}`);
  // switching the grant off removes it
  assert.equal(compile({ ...plan, grants: [{ ...plan.grants[0], enabled: false }] }).plan.flows.length, 0);
});

test('ISO options: vested ones count at price − strike, exercise-and-sell pays the spread less ordinary tax', () => {
  const plan = grantPlan([{ id: 'o1', type: 'iso', name: 'ISO', accountId: 'stock', strike: 4, vested: 1000, amount: 100, exerciseDate: '2027-01-01', schedule: { freq: 'monthly', start: '2026-02-01', end: '2027-03-01' } }]);
  const run = simulate(compile(plan).plan);
  // before any vest: 1,000 × ($10 − $4)
  near(run.grants.o1[0], 6000);
  assert.equal(valueOn(run, 'cash', '2026-12-31'), 0, 'nothing is paid before the exercise date');
  // exercise day: 1,000 + 12 vests × 100 = 2,200 options at ($20 − $4); 30% tax
  const sales = run.ledger.filter(l => /exercise/.test(l.name));
  assert.deepEqual(sales.map(l => l.date), ['2027-01-01', '2027-02-01', '2027-03-01']);
  near(sales[0].amount, 35200, 5);
  near(valueOn(run, 'cash', '2027-01-01'), 35200 * 0.7, 5);
  near(run.grants.o1.at(-1), 0);
  near(run.totals.taxes, sales.reduce((n, l) => n + l.tax, 0));
});

test('a share sale can draw from one ISO grant: dollars are spread, tax is ordinary', () => {
  const plan = grantPlan([{ id: 'o1', type: 'iso', name: 'ISO', accountId: 'stock', strike: 4, vested: 1000 }], {
    events: [{ id: 'pull', type: 'liquidate', grantId: 'o1', mode: 'usd', amount: 8000, schedule: { freq: 'once', start: '2027-01-01' } }]
  });
  const run = simulate(compile(plan).plan);
  // $20 price − $4 strike = $16 per option → 500 options for an $8,000 spread
  near(valueOn(run, 'cash', '2027-01-01'), 8000 * 0.7, 1);
  near(run.grants.o1.at(-1), 500 * 16, 1);
  assert.equal(valueOn(run, 'stock', '2027-01-01'), 100 * 20, 'the shares you already hold are untouched');
});

test('ISO exercise tax can wait for April, and options below their strike are left alone', () => {
  const late = grantPlan([{ id: 'o1', type: 'iso', name: 'ISO', accountId: 'stock', strike: 4, vested: 1000, exerciseDate: '2027-01-01', taxTiming: 'taxTime' }]);
  const run = simulate(compile(late).plan);
  near(valueOn(run, 'cash', '2027-01-01'), 16000);
  near(run.ledger.find(l => l.kind === 'tax').amount, 4800);
  const under = simulate(compile(grantPlan([{ id: 'o2', type: 'iso', name: 'ISO', accountId: 'stock', strike: 30, vested: 1000, exerciseDate: '2027-01-01' }])).plan);
  assert.equal(under.ledger.filter(l => /exercise/.test(l.name)).length, 0);
  near(under.grants.o2.at(-1), 0); // price 20 → worth nothing at strike 30
});

test('a fully vested RSU grant is just a balance: shares join the account with their own cost per share', () => {
  const plan = grantPlan([{ id: 'g1', type: 'rsu', name: 'Old RSU', accountId: 'stock', vested: 400, basisPerShare: 6 }]);
  const c = compile(plan);
  assert.equal(c.plan.flows.length, 0);
  assert.equal(c.diagnostics.length, 0);
  const stock = c.plan.accounts.find(a => a.id === 'stock');
  assert.equal(stock.balance, 500);
  near(stock.costBasis, 100 * 10 + 400 * 6);
  assert.equal(plan.accounts[1].balance, 100, 'the plan itself is untouched');
  near(simulate(c.plan).accounts.stock[0], 500 * 10);
});

test('RSU withholding is worked out in dollars at the vest-day price and paid in shares, including local taxes', () => {
  const plan = grantPlan([{ id: 'g1', type: 'rsu', name: 'RSU', accountId: 'stock', amount: 100, fedPct: 22, statePct: 3.07, otherTaxes: [{ name: 'SUI', pct: 0.07 }, { name: 'School', pct: 2 }, { name: 'City', pct: 1 }], employer: 'Co', schedule: { freq: 'once', start: '2026-02-01' } }], { settings: taxSettings({ state: 3.07 }) });
  const run = simulate(compile(plan).plan);
  const vest = run.ledger.find(l => l.kind === 'income');
  const gross = 100 * run.units.aur[31]; // price on Feb 1
  // 22% + 6.2% + 1.45% + 3.07% + 3.07% = 35.79% withheld → 64.21% of the shares are delivered
  near(vest.tax, gross * 0.3579, 0.01);
  near(vest.amount, gross * (1 - 0.3579), 0.01);
  assert.match(vest.note, /shares withheld/);
  const shares = ymd => valueOn(run, 'stock', ymd) / run.units.aur[Math.round((D(ymd) - D('2026-01-01')) / 86400000)];
  near(shares('2026-02-02') - shares('2026-01-31'), 100 * (1 - 0.3579), 0.001);
});

test('grant totals: vested value (shares + options at price − strike) and what is still to vest', async () => {
  const { grantTotals } = await import('../src/engine/grants.js');
  const plan = grantPlan([
    { id: 'r', type: 'rsu', name: 'RSU', accountId: 'stock', vested: 50, amount: 10, schedule: { freq: 'quarterly', start: '2026-02-01', end: '2026-11-01' } },
    { id: 'o', type: 'iso', name: 'ISO', accountId: 'stock', strike: 4, vested: 100, amount: 20, schedule: { freq: 'monthly', start: '2026-02-01', end: '2026-04-01' } }
  ]);
  const [t] = grantTotals(plan, plan.grants);
  // price $10: held 100 + 50 RSU shares; 100 options × $6; 4 RSU vests × 10 sh; 3 option vests × 20 × $6
  near(t.vested, (100 + 50) * 10 + 100 * 6);
  near(t.unvested, 4 * 10 * 10 + 3 * 20 * 6);
});
