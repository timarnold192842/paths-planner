import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePlan } from '../src/engine/model.js';
import { runPlan } from '../src/engine/metrics.js';
import { upgradePlan } from '../src/engine/migrate.js';
import { createWhatIf, applyWhatIf, deleteWhatIf, setField } from '../src/engine/whatif.js';
import { normalizeEmergency, stripEmergency, keepEmergency, hasDetails, maskNumber, groupNumber, buildDoc, gaps, detailsFor, ownDetails } from '../src/engine/emergency.js';
import { demoPlan } from '../src/demo.js';

const NUM = '0000 1234 5678';
const plan = (extra = {}) => normalizePlan({
  name: 'T', asOf: '2026-01-01', horizonYears: 3,
  settings: { cashFloor: 0, inflation: 0, primaryCashId: 'chk', tax: { enabled: false } },
  units: [{ id: 'acme', name: 'ACME', price: 10 }],
  accounts: [
    { id: 'chk', name: 'Checking', kind: 'cash', balance: 20000 },
    { id: 'ira', name: 'Roth IRA', kind: 'roth', balance: 84321 },
    { id: 'shares', name: 'ACME shares', kind: 'equity', unitId: 'acme', balance: 500 },
    { id: 'house', name: 'House', kind: 'property', balance: 300000 }
  ],
  debts: [{ id: 'mort', name: 'Mortgage', balance: 150000, rate: 4, payment: 1500, securedBy: 'house' }],
  flows: [
    { id: 'pay', name: 'Paycheck', amount: 3000, schedule: { freq: 'monthly', start: '2025-01-01' }, to: 'chk', pay: { fica: false } },
    { id: 'food', name: 'Groceries', amount: 600, schedule: { freq: 'monthly', start: '2025-01-01' } },
    { id: 'tax', name: 'Property tax', amount: 4800, schedule: { freq: 'annual', start: '2025-01-01', month: 4, dayOfMonth: 1 }, whileOwned: 'house' },
    { id: 'later', name: 'Remodel loan fee', amount: 99, schedule: { freq: 'monthly', start: '2025-01-01' }, enabled: false, madeFor: 'w' }
  ],
  whatIfs: [{ id: 'w', name: 'Try it', changes: [] }],
  emergency: {
    preparedBy: 'Pat', preparedFor: 'Lee',
    items: {
      chk: { institution: 'Northfield Bank', accountNumber: NUM, username: 'pat.demo', vaultItem: 'Northfield', owner: 'Pat', titling: 'joint' },
      ira: { institution: 'Northfield Investments', accountNumber: '9999-8888-7777', beneficiary: 'Lee', instructions: 'Roll over to Lee’s IRA.' },
      house: { omit: false },
      gone: { institution: 'Deleted account', accountNumber: '1111 2222 3333' }
    },
    futureField: 'kept'
  },
  ...extra
});
const text = doc => JSON.stringify(doc);
const section = (doc, id) => doc.sections.find(s => s.id === id);

test('normalizeEmergency: defaults, dropped orphans, unknown fields survive', () => {
  const p = plan();
  assert.equal(normalizePlan({}).emergency.access.manager, '1Password');
  assert.deepEqual(Object.keys(p.emergency.items).sort(), ['chk', 'house', 'ira']);
  assert.equal(p.emergency.futureField, 'kept');
  assert.deepEqual(normalizeEmergency('nonsense', p).people, []);
});

test('a plan runs identically with and without emergency details, and what-ifs leave them alone', () => {
  const p = plan();
  const bare = normalizePlan({ ...JSON.parse(JSON.stringify(p)), emergency: undefined });
  assert.deepEqual(runPlan(p).accounts, runPlan(bare).accounts);
  const before = JSON.stringify(p.emergency);
  setField(p, 'w', 'accounts', 'chk', 'balance', 1);
  applyWhatIf(p, 'w');
  assert.equal(JSON.stringify(p.emergency), before);
  createWhatIf(p, { name: 'x' });
  deleteWhatIf(p, p.whatIfs[0].id);
  assert.equal(JSON.stringify(p.emergency), before);
});

test('upgradePlan passes emergency details through', () => {
  const p = plan();
  assert.equal(upgradePlan(JSON.parse(JSON.stringify(p))).plan.emergency.items.chk.accountNumber, NUM);
  const legacy = { ...JSON.parse(JSON.stringify(p)), schema: 'paths/1' };
  assert.equal(upgradePlan(legacy).plan.emergency.items.chk.accountNumber, NUM);
});

test('stripEmergency removes every detail; keepEmergency restores them and ignores gone ids', () => {
  const p = plan();
  const stripped = stripEmergency(p);
  const json = JSON.stringify(stripped);
  for (const secret of [NUM, 'pat.demo', 'Northfield', '9999-8888-7777', 'Lee', 'Pat']) assert.ok(!json.includes(secret), secret);
  assert.equal(stripped.emergencyStripped, true);
  assert.ok(hasDetails(p.emergency) && !hasDetails(stripped.emergency));
  const fixed = { ...stripped, accounts: stripped.accounts.filter(a => a.id !== 'ira') };
  const back = normalizePlan(keepEmergency(fixed, p));
  assert.equal(back.emergencyStripped, undefined);
  assert.equal(back.emergency.items.chk.accountNumber, NUM);
  assert.equal(back.emergency.items.ira, undefined);
  assert.equal(back.emergency.preparedBy, 'Pat');
});

test('maskNumber and groupNumber', () => {
  assert.equal(maskNumber('0000-1234 5678'), '•••• 5678');
  assert.equal(maskNumber('123456'), '••••');
  assert.equal(maskNumber('···1234'), '•••• 1234'); // last four copied from a linked bank
  assert.equal(maskNumber('1234'), '••••');
  assert.equal(maskNumber('···5030, ···0757'), '•••• 5030, •••• 0757'); // several linked accounts
  assert.equal(maskNumber(''), '');
  assert.equal(groupNumber('000012345678'), '0000 1234 5678');
  assert.equal(groupNumber('SL-000-12345'), 'SL-000-12345');
});

test('buildDoc: omitted, switched-off and what-if-only items are absent; values and groupings are right', () => {
  const p = plan();
  p.emergency.items.ira.omit = true;
  const doc = buildDoc(p, { today: '2026-01-15' });
  const t = text(doc);
  assert.ok(!t.includes('Roth IRA') && !t.includes('Remodel loan fee'));
  const glance = section(doc, 'glance').blocks.find(b => b.type === 'glance');
  const rows = glance.groups.flatMap(g => g.rows);
  assert.equal(rows.find(r => r.name === 'ACME shares').value, 'about $5,000');
  assert.equal(glance.groups.find(g => g.title === 'Cash').subtotal, 'about $20,000');
  const auto = section(doc, 'money').blocks.find(b => b.type === 'auto');
  assert.equal(auto.groups.length, 1);
  assert.equal(auto.groups[0].account, 'Checking');
  assert.equal(auto.groups[0].monthly, '$2,500');
  const house = section(doc, 'accounts').blocks.find(b => b.id === 'house');
  assert.deepEqual(house.linked.map(l => l.name), ['Mortgage', 'Property tax']);
});

test('buildDoc: empty sections are dropped and the rest renumbered', () => {
  const p = plan();
  p.emergency.access.manager = '1Password';
  const doc = buildDoc(p, { today: '2026-01-15' });
  assert.ok(!section(doc, 'people') && !section(doc, 'access'));
  assert.deepEqual(doc.sections.map(s => s.n), doc.sections.map((_, i) => i + 1));
  const crossRef = text(doc).match(/\(section (\d+)\)/g) || [];
  for (const r of crossRef) assert.ok(Number(r.match(/\d+/)[0]) <= doc.sections.length);
  assert.ok(!text(doc).includes('Call  '));
});

test('buildDoc: mask and no-balances options are honoured', () => {
  const p = plan();
  const masked = text(buildDoc(p, { mask: true, today: '2026-01-15' }));
  assert.ok(!masked.includes(NUM) && !masked.includes('5678 ') && masked.includes('•••• 5678'));
  const open = text(buildDoc(p, { today: '2026-01-15' }));
  assert.ok(open.includes(NUM));
  const noMoney = text(buildDoc(p, { balances: false, today: '2026-01-15' }));
  assert.ok(!/\$\d/.test(noMoney.replace(/\$10|\$5000/g, '')), noMoney.match(/\$[\d,]+/)?.[0]);
});

test('buildDoc: blank lines option adds empty fields', () => {
  const p = plan();
  const card = opts => section(buildDoc(p, { today: '2026-01-15', ...opts }), 'accounts').blocks.find(b => b.id === 'ira');
  assert.ok(card({}).fields.every(f => !f.blank));
  assert.ok(card({ blanks: true }).fields.some(f => f.blank && f.label === 'Phone'));
});

test('gaps counts match known holes', () => {
  const g = Object.fromEntries(gaps(plan()).map(x => [x.key, x]));
  assert.equal(g.institution.count, 1); // ACME shares
  assert.equal(g.number.count, 1);
  assert.equal(g.beneficiary, undefined); // checking is joint, the IRA has one
  assert.equal(g.debtInstitution.count, 1);
  assert.ok(g.attorney && g.access && g.papers);
});

test('the demo plan produces a full document', () => {
  const doc = buildDoc(normalizePlan(demoPlan()), { today: '2026-06-01' });
  assert.equal(doc.sections.length, 11);
  assert.equal(gaps(normalizePlan(demoPlan())).length, 0);
});

test('institution details fill blank sign-in fields, an account keeps its own, and stripping removes them', () => {
  const p = plan({ emergency: {
    institutions: { ' northfield  BANK ': { name: 'Northfield Bank', website: 'northfield.example', username: 'shared.user', vaultItem: 'Northfield login' } },
    items: { chk: { institution: 'northfield bank', username: 'own.user' }, ira: { institution: 'Northfield Bank' } }
  } });
  assert.deepEqual(Object.keys(p.emergency.institutions), ['northfield bank']);
  assert.equal(detailsFor(p, 'chk').username, 'own.user');
  assert.equal(detailsFor(p, 'chk').website, 'northfield.example');
  assert.equal(detailsFor(p, 'ira').vaultItem, 'Northfield login');
  assert.equal(ownDetails(p, 'ira').website, ''); // typed values only, so the editor shows placeholders
  assert.match(text(buildDoc(p, { today: '2026-01-02' })), /northfield\.example/);
  assert.equal(hasDetails(normalizeEmergency({ institutions: { a: { name: 'A', website: 'a.example' } } }, p)), true);
  assert.deepEqual(stripEmergency(p).emergency.institutions, {});
});
