// Compilation: plan + a selection (which what-ifs are on, which outlook cases apply) -> one
// concrete plan the simulator can run, plus diagnostics. What-ifs never copy the plan; they
// only store changes, so plan edits reach every what-if automatically.

import { clone, setPath, COLLECTIONS } from './model.js';
import { applyChange } from './whatif.js';
import { rsuFlow, addVestedShares } from './grants.js';

export const activeWhatIfs = plan => (plan.whatIfs || []).filter(w => w.on).map(w => w.id);

// The case in force for each outlook: an override, else its default, else its first case.
export function selectedCases(plan, overrides = {}) {
  const cases = {};
  for (const a of plan.assumptions || []) {
    const want = overrides[a.id] ?? a.defaultCase;
    cases[a.id] = a.cases.some(c => c.id === want) ? want : a.cases[0]?.id;
  }
  return cases;
}

function applyChanges(out, changes, source, owners, diagnostics) {
  for (const c of changes || []) {
    if (c.id === 'settings') {
      setPath(out.settings, c.field, clone(c.value));
      continue;
    }
    let target = null;
    for (const coll of COLLECTIONS) {
      target = out[coll].find(x => x.id === c.id);
      if (target) break;
    }
    if (!target) {
      diagnostics.push({ level: 'warn', code: 'stale-change', message: `"${source}" changes an item that no longer exists; ignored.`, ref: c.id });
      continue;
    }
    if (String(c.field).startsWith('pay.') && !target.pay) {
      diagnostics.push({ level: 'warn', code: 'not-paycheck', message: `"${source}" changes ${c.field} on "${target.name}", which isn't a paycheck; ignored.`, ref: c.id });
      continue;
    }
    if (owners) {
      const key = `${c.id}::${c.field}`;
      const prev = owners.get(key);
      if (prev && prev.source !== source && JSON.stringify(prev.value) !== JSON.stringify(c.value)) {
        diagnostics.push({
          level: 'warn',
          code: 'conflict',
          message: `"${prev.source}" and "${source}" both change ${target.name || target.type} (${c.field}); "${source}" wins. Switch one off to see them one at a time.`,
          ref: c.id
        });
      }
      owners.set(key, { source, value: c.value });
    }
    applyChange(target, c);
  }
}

// sel.whatIfs: ids of the what-ifs to apply (in plan order). sel.cases: { outlookId: caseId }
// overrides, used to check an answer against other outlook cases.
export function compile(plan, sel = {}) {
  const diagnostics = [];
  const ids = sel.whatIfs || [];
  const cases = selectedCases(plan, sel.cases);
  const out = {
    ...plan,
    settings: clone(plan.settings),
    units: clone(plan.units),
    accounts: plan.accounts.map(clone),
    debts: plan.debts.map(clone),
    flows: plan.flows.map(clone),
    events: plan.events.map(clone),
    grants: (plan.grants || []).map(clone)
  };
  for (const a of plan.assumptions || []) {
    const c = a.cases.find(x => x.id === cases[a.id]);
    if (c) applyChanges(out, c.patches, `${a.name}: ${c.name}`, null, diagnostics);
  }
  const owners = new Map();
  for (const w of plan.whatIfs || []) {
    if (ids.includes(w.id)) applyChanges(out, w.changes, w.name, owners, diagnostics);
  }

  // Switch items on/off only now, so what-ifs can change `enabled`.
  for (const coll of ['accounts', 'debts', 'flows', 'events', 'grants']) out[coll] = out[coll].filter(x => x.enabled !== false);

  // Assets activated by a future buy event are owned from the purchase date. A purchase dated
  // on/before the as-of date already happened: its balances are whatever the plan says today.
  for (const e of out.events) {
    if (e.type !== 'buy' || !(e.date > plan.asOf)) continue;
    const asset = out.accounts.find(a => a.id === e.assetId);
    if (asset) { asset.ownedFrom = e.date; asset.balance = 0; }
    const debt = out.debts.find(x => x.id === e.debtId);
    if (debt) { debt.start = e.date; debt.balance = Number(e.loanAmount) || 0; }
  }
  // Each unit uses the price path of its outlook's selected case.
  for (const u of out.units) {
    u.caseId = u.assumptionId ? cases[u.assumptionId] : null;
  }
  // RSU grants vest like paychecks paid in shares. (ISO grants are run by the simulator itself.)
  for (const g of out.grants) {
    if (g.type === 'iso') continue;
    const holding = out.accounts.find(a => a.id === g.accountId);
    if (!holding?.unitId) {
      diagnostics.push({ level: 'warn', code: 'grant-account', message: `"${g.name}" needs a stock account (one held in shares) that is switched on.`, ref: g.id });
      continue;
    }
    addVestedShares(out, holding, g);
    if (g.schedule?.start && Number(g.amount) > 0) out.flows.push(rsuFlow(g, holding));
  }
  // References to accounts/debts that are switched off here.
  const live = new Set([...out.accounts.map(a => a.id), ...out.debts.map(d => d.id)]);
  for (const f of out.flows) {
    for (const ref of [...(f.from || []), f.to, f.whileOwned].filter(Boolean)) {
      if (!live.has(ref)) diagnostics.push({ level: 'warn', code: 'missing-account', message: `"${f.name}" refers to an account or debt that is switched off or deleted.`, ref: f.id });
    }
  }
  return { plan: out, cases, whatIfs: ids.filter(id => (plan.whatIfs || []).some(w => w.id === id)), diagnostics };
}
