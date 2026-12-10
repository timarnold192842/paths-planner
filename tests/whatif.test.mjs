import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePlan } from '../src/engine/model.js';
import { compile } from '../src/engine/compile.js';
import { runPlan } from '../src/engine/metrics.js';
import { setField, saveItem, addItem, removeItem, effectiveItem, createWhatIf, applyWhatIf, deleteWhatIf, duplicateWhatIf, enabledBy } from '../src/engine/whatif.js';
import { upgradePlan } from '../src/engine/migrate.js';

const plan = (extra = {}) => normalizePlan({
  name: 'T', asOf: '2026-01-01', horizonYears: 3,
  settings: { cashFloor: 0, inflation: 0, tax: { enabled: false } },
  accounts: [{ id: 'cash', name: 'Cash', kind: 'cash', balance: 20000 }],
  debts: [{ id: 'car', name: 'Car', balance: 9000, rate: 5, payment: 300 }],
  flows: [{ id: 'rent', name: 'Rent', amount: 1000, schedule: { freq: 'monthly', start: '2026-01-05' } }],
  whatIfs: [{ id: 'w', name: 'Try it', changes: [] }],
  ...extra
});
const changes = p => p.whatIfs[0].changes.map(c => [c.id, c.field, c.value]);

test('editing inside a what-if records changes instead of touching the plan, and undoing an edit clears it', () => {
  const p = plan();
  setField(p, 'w', 'flows', 'rent', 'amount', 1200);
  setField(p, 'w', 'flows', 'rent', 'schedule.end', '2027-01-01');
  setField(p, 'w', 'debts', 'car', 'enabled', false);
  assert.equal(p.flows[0].amount, 1000);
  assert.deepEqual(changes(p), [['rent', 'amount', 1200], ['rent', 'schedule.end', '2027-01-01'], ['car', 'enabled', false]]);
  assert.equal(effectiveItem(p.flows[0], p.whatIfs[0]).schedule.end, '2027-01-01');
  // Back to the plan's value (or cleared again) = no change left.
  setField(p, 'w', 'flows', 'rent', 'amount', 1000);
  setField(p, 'w', 'flows', 'rent', 'schedule.end', undefined);
  setField(p, 'w', 'debts', 'car', 'enabled', true);
  assert.deepEqual(changes(p), []);
  // With no what-if selected the same call edits the plan.
  setField(p, null, 'flows', 'rent', 'amount', 900);
  assert.equal(p.flows[0].amount, 900);
});

test('a field set inside an object the what-if already replaced stays one change', () => {
  const p = plan();
  setField(p, 'w', 'flows', 'rent', 'pay', { employer: 'X', fedPct: 10 });
  setField(p, 'w', 'flows', 'rent', 'pay.fedPct', 12);
  assert.deepEqual(changes(p), [['rent', 'pay', { employer: 'X', fedPct: 12 }]]);
  setField(p, 'w', 'flows', 'rent', 'schedule.start', '2026-02-05');
  setField(p, 'w', 'flows', 'rent', 'schedule', { freq: 'annual', start: '2026-03-01' });
  assert.deepEqual(changes(p).map(c => c[1]), ['pay', 'schedule']);
});

test('saving a whole edited item in a what-if stores only the fields that differ', () => {
  const p = plan();
  setField(p, 'w', 'flows', 'rent', 'growth', 3);
  const next = { ...effectiveItem(p.flows[0], p.whatIfs[0]), amount: 1500, growth: 0, schedule: { freq: 'monthly', start: '2026-01-05', end: '2026-12-31' } };
  saveItem(p, 'w', 'flows', next);
  assert.deepEqual(changes(p), [['rent', 'amount', 1500], ['rent', 'schedule.end', '2026-12-31']]);
});

test('items added in a what-if exist only there; removing a plan item there just switches it off', () => {
  const p = plan();
  addItem(p, 'w', 'flows', { id: 'gym', name: 'Gym', amount: 50, schedule: { freq: 'monthly', start: '2026-01-01' }, from: [], to: null });
  assert.deepEqual(compile(p).plan.flows.map(f => f.id), ['rent']);
  assert.deepEqual(compile(p, { whatIfs: ['w'] }).plan.flows.map(f => f.id), ['rent', 'gym']);
  assert.deepEqual(enabledBy(p, 'gym').map(w => w.id), ['w']);
  // Editing it inside its own what-if edits the item itself.
  setField(p, 'w', 'flows', 'gym', 'amount', 60);
  assert.equal(p.flows.find(f => f.id === 'gym').amount, 60);
  assert.equal(removeItem(p, 'w', 'flows', 'rent'), 'off');
  assert.deepEqual(compile(p, { whatIfs: ['w'] }).plan.flows.map(f => f.id), ['gym']);
  assert.equal(p.flows.length, 2);
  assert.equal(removeItem(p, 'w', 'flows', 'gym'), 'deleted');
  assert.deepEqual(changes(p), [['rent', 'enabled', false]]);
});

test('"make it the plan" writes the changes in; deleting a what-if removes its own items', () => {
  const p = plan();
  addItem(p, 'w', 'flows', { id: 'gym', name: 'Gym', amount: 50, schedule: { freq: 'monthly', start: '2026-01-01' }, from: [], to: null });
  setField(p, 'w', 'debts', 'car', 'payoffDate', '2026-06-01');
  const withIt = runPlan(p, { whatIfs: ['w'] }).run.series.netWorth.at(-1);
  const q = structuredClone(p);
  applyWhatIf(q, 'w');
  assert.equal(q.whatIfs.length, 0);
  assert.equal(q.debts[0].payoffDate, '2026-06-01');
  assert.ok(q.flows[1].enabled && !q.flows[1].madeFor);
  assert.equal(runPlan(q).run.series.netWorth.at(-1), withIt);

  const copy = duplicateWhatIf(p, 'w');
  const twin = p.flows.find(f => f.madeFor === copy.id);
  assert.ok(twin && twin.id !== 'gym');
  assert.ok(copy.changes.some(c => c.id === twin.id && c.field === 'enabled'));
  createWhatIf(p, { id: 'other', changes: [{ id: 'gym', field: 'amount', value: 70 }] });
  deleteWhatIf(p, 'w');
  assert.deepEqual(p.flows.map(f => f.id), ['rent', twin.id]);
  assert.deepEqual(p.whatIfs.find(w => w.id === 'other').changes, []);
});

// A plan saved before what-ifs: one decision whose default alternative owns a switched-off
// event, one whose other alternative does, and scenarios/comparisons on top.
const legacy = () => ({
  schema: 'paths/1', name: 'Old', asOf: '2026-01-01', horizonYears: 3,
  settings: { cashFloor: 0, inflation: 0, tax: { enabled: false } },
  accounts: [{ id: 'cash', name: 'Cash', kind: 'cash', balance: 50000 }, { id: 'condo', name: 'Condo', kind: 'property', balance: 300000 }],
  debts: [{ id: 'loan', name: 'Loan', balance: 9000, rate: 8, payment: 300 }],
  flows: [{ id: 'rent', name: 'Rent', amount: 1000, schedule: { freq: 'monthly', start: '2026-01-05' }, to: 'cash', when: { house: ['keep'] } }],
  events: [
    { id: 'sell', type: 'sell', name: 'Sell Condo', assetId: 'condo', date: '2026-06-01', costPct: 6, enabled: false, when: { house: ['sell'] } },
    { id: 'payoff', type: 'payoff', name: 'Pay off Loan', debtId: 'loan', date: '2026-03-01', when: { debt: ['early'] } }
  ],
  decisions: [
    { id: 'house', name: 'Condo: keep or sell?', defaultAlt: 'sell', alternatives: [{ id: 'keep', name: 'Keep Condo' }, { id: 'sell', name: 'Sell 2026-06-01' }] },
    { id: 'debt', name: 'Loan: pay off early?', defaultAlt: 'normal', alternatives: [{ id: 'normal', name: 'Keep the schedule' }, { id: 'early', name: 'Pay off 2026-03-01', patches: [{ id: 'loan', field: 'rate', value: 7 }] }] }
  ],
  scenarios: [
    { id: 'baseline', name: 'Baseline' },
    { id: 's1', name: 'Pay off 2026-03-01', basedOn: 'baseline', choices: { debt: 'early' } },
    { id: 's2', name: 'Cheaper loan', basedOn: 'baseline', patches: [{ id: 'loan', field: 'rate', value: 4 }] }
  ],
  comparisons: [{ id: 'c', name: 'x', scenarioIds: ['baseline', 's1'], referenceId: 'baseline' }]
});

test('old decisions and scenarios upgrade to what-ifs without changing how the plan runs', () => {
  const { plan: p, notes } = upgradePlan(legacy());
  assert.equal(p.schema, 'paths/2');
  assert.ok(!('decisions' in p) && !('scenarios' in p) && !('comparisons' in p));
  // The plan still does what Baseline did: the sale was switched off, rent was not part of "sell".
  assert.deepEqual(compile(p).plan.events, []);
  assert.deepEqual(compile(p).plan.flows, []);
  const names = p.whatIfs.map(w => w.name);
  assert.deepEqual(names, ['Keep Condo', 'Sell Condo', 'Pay off Loan', 'Cheaper loan']);
  const by = n => p.whatIfs.find(w => w.name === n);
  assert.deepEqual(by('Keep Condo').changes, [{ id: 'rent', field: 'enabled', value: true }]);
  assert.deepEqual(by('Sell Condo').changes, [{ id: 'sell', field: 'enabled', value: true }]);
  assert.deepEqual(by('Pay off Loan').changes, [{ id: 'payoff', field: 'enabled', value: true }, { id: 'loan', field: 'rate', value: 7 }]);
  assert.deepEqual(by('Cheaper loan').changes, [{ id: 'loan', field: 'rate', value: 4 }]);
  assert.ok(p.whatIfs.every(w => !w.on));
  assert.equal(p.events.find(e => e.id === 'payoff').madeFor, by('Pay off Loan').id);
  assert.ok(p.flows.concat(p.events).every(x => !x.when));
  assert.ok(notes.some(n => n.level === 'warn' && /Sell Condo/.test(n.message)), 'explains the switched-off sale');
  assert.equal(compile(p, { whatIfs: [by('Sell Condo').id] }).plan.events[0].id, 'sell');
  // Upgrading twice changes nothing.
  assert.deepEqual(upgradePlan(p), { plan: normalizePlan(p), notes: [] });
});
