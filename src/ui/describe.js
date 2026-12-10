// Plain-language descriptions of what a what-if changes ("Amount: $540 → $700").
import { money } from './h.js';
import { formatDate } from '../engine/dates.js';
import { findItem, getPath } from '../engine/model.js';

const LABELS = {
  name: 'Name', amount: 'Amount', growth: 'Growth', balance: 'Balance', rate: 'Rate', payment: 'Payment', paymentDay: 'Payment day',
  payoffDate: 'Pay off on', start: 'Starts', date: 'Date', price: 'Price', costPct: 'Selling costs', fixedCost: 'Fixed costs',
  closingPct: 'Closing costs', loanAmount: 'Loan amount', creditLimit: 'Credit limit', termMonths: 'Term (months)', feePct: 'Upfront fee',
  costBasis: 'Cost basis', ownedFrom: 'Owned from', from: 'Paid from', payFrom: 'Payments from', to: 'Goes to', group: 'Group',
  whileOwned: 'Stops when I sell', steps: 'Amount changes', rateSteps: 'Rate changes', paymentRule: 'How payments work', mode: 'Sell by',
  schedule: 'Schedule', 'schedule.start': 'Starts', 'schedule.end': 'Ends', 'schedule.freq': 'How often', 'schedule.dayOfMonth': 'Day of month',
  pay: 'Paycheck settings', 'pay.fedPct': 'Federal withholding', 'pay.statePct': 'State withholding', 'pay.deductions': 'Payroll deductions',
  taxTiming: 'Tax charged', taxYearShift: 'Tax year (years after the sale)', basis: 'Cost basis for this sale', basisPerShare: 'Cost per share', strike: 'Strike / cost per share',
  accountId: 'Stock account', otherTaxes: 'Local & other withholding', vested: 'Vested balance', exerciseDate: 'Exercise & sell on', employer: 'Employer', fedPct: 'Federal withholding', statePct: 'State withholding', ytdGross: 'Vested this year', grantId: 'Sell from',
  assetId: 'Asset', debtId: 'Debt', securedBy: 'Secured by', proceedsTo: 'Money goes to', kind: 'Type', unitId: 'Held in'
};
const MONEY = new Set(['amount', 'balance', 'payment', 'price', 'fixedCost', 'creditLimit', 'costBasis', 'ytdGross', 'basis', 'basisPerShare', 'strike', 'loanAmount', 'feeFixed', 'pay.ytdGross']);
const PCT = new Set(['growth', 'rate', 'costPct', 'closingPct', 'feePct', 'minPct', 'taxRate', 'withholdPct', 'pay.fedPct', 'pay.statePct', 'fedPct', 'statePct']);

export const fieldLabel = field => LABELS[field] || field.replace(/^.*\./, '').replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());

function show(plan, item, field, v) {
  if (v == null || v === '') return 'not set';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'number') {
    const unit = item?.unitId && (field === 'amount' || field === 'balance') ? plan.units.find(u => u.id === item.unitId) : null;
    if (unit) return `${v.toLocaleString()} ${unit.symbol}`;
    if (PCT.has(field)) return `${v}%`;
    if (field === 'amount' && (item?.type === 'rsu' || item?.type === 'iso')) return `${v.toLocaleString()} per vest`;
    return MONEY.has(field) ? money(v) : v.toLocaleString();
  }
  if (typeof v === 'string') {
    if (field === 'taxTiming') return v === 'taxTime' ? 'with the year’s taxes' : 'on the day';
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return formatDate(v);
    return findItem(plan, v)?.item.name || plan.groups.find(g => g.id === v)?.name || v;
  }
  if (Array.isArray(v)) return v.every(x => typeof x === 'string') ? (v.map(x => findItem(plan, x)?.item.name || x).join(', ') || 'none') : `${v.length} ${v.length === 1 ? 'entry' : 'entries'}`;
  return 'changed';
}

// { id, name, text, coll } for one change; `missing` when its item is gone.
export function describeChange(plan, change) {
  if (change.id === 'settings') return { id: change.id, name: 'Settings', text: `${fieldLabel(change.field)}: ${show(plan, null, change.field, change.value)}` };
  const hit = findItem(plan, change.id);
  if (!hit) return { id: change.id, name: 'Deleted item', text: fieldLabel(change.field), missing: true };
  const { item, coll } = hit;
  const name = item.name || item.type;
  if (change.field === 'enabled') return { id: change.id, coll, name, text: change.value === false ? 'Switched off' : item.madeFor ? 'Added' : 'Switched on' };
  return { id: change.id, coll, name, text: `${fieldLabel(change.field)}: ${show(plan, item, change.field, getPath(item, change.field))} → ${show(plan, item, change.field, change.value)}` };
}
