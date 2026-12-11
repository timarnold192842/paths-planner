// Equity grants. A grant is a vesting schedule (shares per vest, monthly or quarterly, until an
// end date) on a company-stock account.
//  - RSU: each vest adds shares to the account, taxed like a paycheck (withheld in shares). The
//    simulator sees an RSU grant as a paycheck flow, built here.
//  - ISO: vested options are worth (price − strike) per share. They are exercised and sold on a
//    date (and on each vest after it), which pays the spread less tax; simulate.js runs those.

import { newId } from './model.js';
import { occurrences } from './schedule.js';
import { parseYMD, addDays } from './dates.js';

export const GRANT_TYPES = [{ id: 'rsu', label: 'RSU (restricted stock units)' }, { id: 'iso', label: 'ISO (stock options)' }];
export const VEST_FREQUENCIES = [{ id: 'monthly', label: 'Monthly' }, { id: 'quarterly', label: 'Quarterly' }];

// The paycheck-style flow that makes an RSU grant vest.
export function rsuFlow(g, account) {
  return {
    id: `grant:${g.id}`,
    name: g.name || 'RSU grant',
    enabled: true,
    amount: Number(g.amount) || 0,
    unitId: account.unitId,
    to: account.id,
    from: [],
    growth: 0,
    steps: [],
    schedule: { ...g.schedule },
    pay: { employer: g.employer || '', fica: true, fedPct: g.fedPct ?? 22, statePct: g.statePct ?? 0, otherTaxes: g.otherTaxes || [], ytdGross: g.ytdGross ?? null, deductions: [] }
  };
}

// Shares from a grant that has already vested are held in its stock account, on top of the
// account's own balance, at the grant's cost per share (default: today's price).
export function addVestedShares(plan, account, g) {
  const shares = Math.max(0, Number(g.vested) || 0);
  if (!shares) return;
  const price = plan.units.find(u => u.id === account.unitId)?.price || 0;
  const hasBasis = account.costBasis != null && account.costBasis !== '';
  const own = hasBasis ? Number(account.costBasis) || 0 : (Number(account.balance) || 0) * price;
  const perShare = g.basisPerShare != null && g.basisPerShare !== '' ? Math.max(0, Number(g.basisPerShare) || 0) : price;
  account.balance = (Number(account.balance) || 0) + shares;
  account.costBasis = own + shares * perShare;
}

// What the company stock is worth today at the unit's current price, per stock account:
// what has vested (shares held, plus vested options at price − strike) and what is still to vest.
// `grants` are the switched-on grants as the plan sees them (what-if changes applied).
export function grantTotals(plan, grants) {
  const out = new Map();
  const slot = account => {
    if (!out.has(account.id)) {
      const unit = plan.units.find(u => u.id === account.unitId);
      out.set(account.id, { account, unit, price: unit?.price || 0, shares: (Number(account.balance) || 0) * (unit?.price || 0), rsuShares: 0, options: 0, unvestedRsu: 0, unvestedOptions: 0, grants: 0 });
    }
    return out.get(account.id);
  };
  for (const account of plan.accounts.filter(a => a.unitId)) slot(account);
  for (const g of grants) {
    const account = plan.accounts.find(a => a.id === g.accountId && a.unitId);
    if (!account || g.enabled === false) continue;
    const t = slot(account);
    const vested = Math.max(0, Number(g.vested) || 0);
    const left = remainingVests(g, plan.asOf)?.shares || 0;
    const spread = Math.max(0, t.price - (Number(g.strike) || 0));
    t.grants += 1;
    if (g.type === 'iso') { t.options += vested * spread; t.unvestedOptions += left * spread; }
    else { t.rsuShares += vested * t.price; t.unvestedRsu += left * t.price; }
  }
  return [...out.values()].filter(t => t.grants || t.shares).map(t => ({ ...t, vested: t.shares + t.rsuShares + t.options, unvested: t.unvestedRsu + t.unvestedOptions }));
}

// Vests still to come after the as-of date, up to the grant's end date.
export function remainingVests(g, asOf) {
  const end = parseYMD(g.schedule?.end || '');
  if (!end || !g.schedule) return null;
  const dates = occurrences(g.schedule, addDays(parseYMD(asOf), 1), end);
  const per = Number(g.amount) || 0;
  return { count: dates.length, shares: dates.length * per, last: dates.at(-1) || null };
}

const isShareFlow = (f, plan) => {
  const to = plan.accounts.find(a => a.id === f.to);
  return !!(f.unitId && to && to.unitId === f.unitId && !(f.from || []).length && ['monthly', 'quarterly'].includes(f.schedule?.freq));
};

// Cash flows that add shares to a stock account on a vesting schedule, and so could be grants.
export function shareFlowCandidates(plan) {
  return plan.flows.filter(f => isShareFlow(f, plan) && !(f.pay?.deductions || []).length && (f.pay || /\b(iso|options?)\b/i.test(f.name || '')));
}

// Turn those cash flows into grants (paycheck flows become RSUs, flows named ISO/option become
// ISOs). Returns what was converted. The grants carry over the schedule and withholding; an ISO's
// strike and exercise date aren't known and are left for you to fill in.
export function convertShareFlows(plan) {
  const found = shareFlowCandidates(plan);
  const gone = new Set();
  for (const f of found) {
    const base = { id: newId('grnt'), name: f.name, accountId: f.to, amount: f.amount, enabled: f.enabled !== false, schedule: { freq: f.schedule.freq, start: f.schedule.start, ...(f.schedule.end ? { end: f.schedule.end } : {}), ...(f.schedule.dayOfMonth ? { dayOfMonth: f.schedule.dayOfMonth } : {}) } };
    plan.grants.push(f.pay
      ? { ...base, type: 'rsu', employer: f.pay.employer, fedPct: f.pay.fedPct, statePct: f.pay.statePct, otherTaxes: f.pay.otherTaxes, ytdGross: f.pay.ytdGross }
      : { ...base, type: 'iso', strike: null, vested: 0 });
    gone.add(f.id);
  }
  plan.flows = plan.flows.filter(f => !gone.has(f.id));
  return found.map(f => f.name);
}
