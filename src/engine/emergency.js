// The emergency summary: details the plan does not hold (who holds each account, account numbers,
// beneficiaries, how to sign in) and the pure logic that turns the plan plus those details into a
// document for a spouse or family member. Nothing here touches the simulation, and there is no
// field anywhere for a password, PIN, security answer or full SSN: sign-in is a website, a username
// and the *name* of the password-manager item.

import { newId, kindInfo } from './model.js';
import { describeSchedule, perYear } from './schedule.js';
import { grantTotals, remainingVests } from './grants.js';
import { parseYMD, formatDate, addMonths, toYMD } from './dates.js';

export const DEFAULT_TITLE = 'Family financial summary';
export const APP_URL = 'https://timarnold192842.github.io/paths-planner/';
export const NO_PASSWORDS = "Don't put passwords here — name the 1Password item instead.";

export const TITLING = [
  { value: 'individual', label: 'One name' },
  { value: 'joint', label: 'Joint' },
  { value: 'trust', label: 'Trust' },
  { value: 'custodial', label: 'Custodial' },
  { value: 'business', label: 'Business' }
];
export const DEBT_TYPES = [
  { value: 'mortgage', label: 'Mortgage' }, { value: 'auto', label: 'Car loan' }, { value: 'student', label: 'Student loan' },
  { value: 'card', label: 'Credit card' }, { value: 'personal', label: 'Personal loan' }, { value: 'other', label: 'Other' }
];
export const EXTRA_CATEGORIES = [
  { value: 'insurance', label: 'Insurance' }, { value: 'benefits', label: 'Employer benefits' }, { value: 'account', label: 'Account not in the plan' },
  { value: 'storage', label: 'Safe, box or storage' }, { value: 'digital', label: 'Online account' }, { value: 'other', label: 'Other' }
];
export const SUGGESTED_PAPERS = [
  'Will', 'Trust', 'Powers of attorney', 'Health-care directive', 'Deeds', 'Car titles', 'Birth and marriage certificates',
  'Social Security cards', 'Past tax returns', 'Safe or safe-deposit box'
];

const DETAIL_KEYS = ['institution', 'accountNumber', 'website', 'phone', 'username', 'vaultItem', 'owner', 'titling', 'beneficiary', 'contingent', 'successorOwner', 'instructions', 'note', 'docs', 'debtType'];

export const emptyDetails = () => ({
  institution: '', accountNumber: '', website: '', phone: '', username: '', vaultItem: '', owner: '', titling: '',
  beneficiary: '', contingent: '', successorOwner: '', instructions: '', note: '', hideNote: false, docs: '', debtType: '', omit: false,
  autoInstitution: false, autoLastFour: false // keep these two in step with the linked bank on every sync
});

export const emptyEmergency = () => ({
  title: '', preparedBy: '', preparedFor: '', reviewedAt: null, letter: '', wishes: '',
  access: { manager: '1Password', accountEmail: '', emergencyKit: '', devices: '', twoFactor: '', email: '', backupFile: '', notes: '' },
  people: [], items: {}, institutions: {}, extras: [], documents: [], checklist: { hidden: [], added: [] }
});

// Sign-in details shared by every account at one institution; an account's own value wins.
export const INSTITUTION_FIELDS = ['website', 'phone', 'username', 'vaultItem'];
export const institutionKey = name => String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v.filter(isObj) : []);

// Fill in defaults, force shapes, and drop details for accounts and debts that no longer exist.
export function normalizeEmergency(raw, plan) {
  const base = emptyEmergency();
  const src = isObj(raw) ? raw : {};
  const e = { ...base, ...src };
  e.access = { ...base.access, ...(isObj(src.access) ? src.access : {}) };
  e.checklist = { ...base.checklist, ...(isObj(src.checklist) ? src.checklist : {}) };
  e.checklist.hidden = Array.isArray(e.checklist.hidden) ? e.checklist.hidden : [];
  e.checklist.added = list(e.checklist.added).map(s => ({ id: newId('step'), when: 'days', text: '', ...s }));
  e.people = list(src.people).map(p => ({ id: newId('person'), name: '', role: '', org: '', phone: '', email: '', note: '', first: false, ...p }));
  e.extras = list(src.extras).map(x => ({ id: newId('extra'), category: 'other', name: '', value: '', ...emptyDetails(), ...x }));
  e.documents = list(src.documents).map(d => ({ id: newId('doc'), name: '', location: '', note: '', ...d }));
  const live = new Set([...(plan?.accounts || []), ...(plan?.debts || [])].map(x => x.id));
  e.items = {};
  for (const [id, d] of Object.entries(isObj(src.items) ? src.items : {})) {
    if (live.has(id) && isObj(d)) e.items[id] = { ...emptyDetails(), ...d };
  }
  e.institutions = {};
  for (const [k, v] of Object.entries(isObj(src.institutions) ? src.institutions : {})) {
    const key = institutionKey(k);
    if (key && isObj(v)) e.institutions[key] = { name: String(v.name || k), ...Object.fromEntries(INSTITUTION_FIELDS.map(f => [f, String(v[f] ?? '')])) };
  }
  return e;
}

// What was typed on the account itself.
export const ownDetails = (plan, id) => ({ ...emptyDetails(), ...(plan.emergency?.items?.[id] || {}) });

export const institutionFor = (plan, name) => {
  const v = plan.emergency?.institutions?.[institutionKey(name)] || {};
  return Object.fromEntries(INSTITUTION_FIELDS.map(f => [f, String(v[f] ?? '')]));
};

// The account's details with blank sign-in fields filled from its institution. Used for the document.
export const detailsFor = (plan, id) => {
  const d = ownDetails(plan, id);
  const inst = institutionFor(plan, d.institution);
  for (const f of INSTITUTION_FIELDS) if (!String(d[f] || '').trim() && inst[f].trim()) d[f] = inst[f];
  return d;
};

const filled = v => (typeof v === 'string' ? v.trim() !== '' : !!v);

// Does this emergency block hold anything the user typed?
export function hasDetails(em) {
  if (!isObj(em)) return false;
  const base = emptyEmergency();
  if (['title', 'preparedBy', 'preparedFor', 'letter', 'wishes'].some(k => filled(em[k]))) return true;
  if (Object.entries(em.access || {}).some(([k, v]) => filled(v) && v !== base.access[k])) return true;
  if (['people', 'extras', 'documents'].some(k => (em[k] || []).length)) return true;
  if (Object.values(em.institutions || {}).some(v => INSTITUTION_FIELDS.some(f => filled(v?.[f])))) return true;
  if ((em.checklist?.hidden || []).length || (em.checklist?.added || []).length) return true;
  return Object.values(em.items || {}).some(d => DETAIL_KEYS.some(k => filled(d?.[k])) || d?.omit || d?.hideNote);
}

// A copy of the plan that is safe to share: no emergency details, and a marker so importing it
// back does not wipe the details that are still in this browser.
export function stripEmergency(plan) {
  const out = JSON.parse(JSON.stringify(plan));
  out.emergency = emptyEmergency();
  out.emergencyStripped = true;
  for (const item of [...(out.accounts || []), ...(out.debts || [])]) delete item.link; // bank-account ids
  return out;
}

// Put the current plan's details onto an incoming plan, matched by item id.
export function keepEmergency(incoming, current) {
  const out = { ...incoming };
  delete out.emergencyStripped;
  out.emergency = normalizeEmergency(JSON.parse(JSON.stringify(current?.emergency || {})), incoming);
  return out;
}

// ---------- numbers and text ----------
export function maskNumber(n) {
  const s = String(n ?? '').trim();
  if (!s) return '';
  if (s.includes('·')) return s.split(/,\s*/).map(t => `•••• ${t.replace(/\D/g, '').slice(-4)}`).join(', '); // already only the last four of each
  const clean = s.replace(/[\s-]+/g, '');
  if (clean.length < 8) return '••••';
  return `•••• ${clean.slice(-4)}`;
}

// 0000123456789 → "0000 1234 5678 9"; anything with letters or other punctuation is left as typed.
export function groupNumber(n) {
  const s = String(n ?? '').trim();
  if (!/^[\d\s-]+$/.test(s)) return s;
  const clean = s.replace(/[\s-]+/g, '');
  return clean.length > 4 ? clean.replace(/(.{4})(?=.)/g, '$1 ') : clean;
}

export const domainOf = site => String(site || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/^www\./i, '').replace(/[/?#].*$/, '');
const hrefOf = site => { const s = String(site || '').trim(); return s ? (/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`) : ''; };

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const about = v => `about ${usd.format(Math.round(v / 100) * 100)}`;
const count = v => Math.round(Number(v) || 0).toLocaleString('en-US');
const dollars = v => usd.format(Math.round(v));
const ordinal = n => { const t = n % 100; return `${n}${t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th'}`; };
const joinNames = names => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

export function guessDebtType(debt, plan) {
  const name = String(debt.name || '');
  if (debt.securedBy && plan?.accounts?.find(a => a.id === debt.securedBy)?.kind === 'property') return 'mortgage';
  if (/student|\bsallie|navient|fafsa/i.test(name)) return 'student';
  if (/\bauto\b|\bcar\b|vehicle|truck|toyota|honda|ford|subaru|tesla|bmw|chevy|nissan|hyundai|kia/i.test(name)) return 'auto';
  if (/card|visa|mastercard|amex|discover/i.test(name) || !Number(debt.rate)) return 'card';
  return 'other';
}

// ---------- built-in wording ----------
export const TAX_NOTES = {
  cash: { label: 'Not taxed', tone: 'grey', text: 'A joint account stays open to the surviving owner. An account in one name may be frozen until the bank has a death certificate; if it names a payable-on-death beneficiary, that person receives it without going through court.' },
  brokerage: { label: 'Taxed on gains', tone: 'gains', text: 'Ordinary investments. Inherited investments usually get a new tax cost equal to their value on the date of death, which can remove most of the tax on past gains. Ask the institution to record date-of-death values before anything is sold.' },
  equity: { label: 'Taxed on gains · has deadlines', tone: 'gains', text: "Company stock and grants. Vested stock options usually must be used within a set time after a death (often 12 months, sometimes less) or they are lost, and unvested grants are often forfeited. Call the stock plan administrator and the employer's HR early and ask what the grant agreements say." },
  traditional: { label: 'Tax-deferred', tone: 'deferred', text: "Retirement money that has not been taxed yet; withdrawals count as income. A spouse named as beneficiary can usually move it into their own IRA with no tax. Other beneficiaries generally have to empty it within 10 years. Do not cash it out — ask the institution for its beneficiary claim form." },
  roth: { label: 'Tax-free', tone: 'free', text: 'Retirement money that has already been taxed. A spouse named as beneficiary can usually treat it as their own Roth IRA, and withdrawals are generally tax-free. Best left invested unless needed.' },
  hsa: { label: 'Tax-free for medical costs', tone: 'free', text: "If the spouse is the named beneficiary it becomes the spouse's own HSA and keeps its tax benefits. With any other beneficiary it stops being an HSA and its value is taxable income to that person that year." },
  education: { label: 'Tax-free for education', tone: 'free', text: 'A 529 has an owner who controls it and a child it is for. When the owner dies, the successor owner named on the account takes over. Withdrawals for tuition and other qualified costs are tax-free; other withdrawals owe income tax plus 10% on the growth. Do not close it.' },
  property: { label: 'Taxed on gains when sold', tone: 'gains', text: 'Keep paying the mortgage, insurance and property tax. How the title is held decides who owns it now. A spouse or relative who inherits a home can keep its existing mortgage; the lender cannot demand payoff because of the death. Tell the insurer.' },
  other: { label: '', tone: 'grey', text: 'A physical item. Check where it is kept, whether it is insured, and where its papers are.' }
};

const STUDENT_NOTE = 'Federal student loans are cancelled when the borrower dies; send the servicer a death certificate. Private loans vary.';
const DEBT_INTRO = 'Keep paying loans tied to things you want to keep (the house, a car) and any debt in both names. Debts only in the name of the person who died are paid from their estate, not by family — ask the attorney before paying those from your own money.';

export const STEP_GROUPS = [
  { id: 'days', title: 'First few days' }, { id: 'weeks', title: 'First few weeks' },
  { id: 'months', title: 'First few months' }, { id: 'year', title: 'Within a year' }
];

// {firstCalls} and {cash} are filled in; [[section]] becomes " (section N)" or nothing.
export const DEFAULT_STEPS = [
  { id: 'days-nothing', when: 'days', text: 'Nothing has to be decided this week except keeping bills paid.' },
  { id: 'days-certs', when: 'days', text: 'Ask the funeral home for 10–12 certified death certificates; nearly every institution wants one.' },
  { id: 'days-calls', when: 'days', needs: 'firstCalls', text: 'Call {firstCalls}[[people]].' },
  { id: 'days-bills', when: 'days', needs: 'cash', text: 'Bills paid automatically keep being paid as long as {cash} has money[[money]].' },
  { id: 'days-frozen', when: 'days', needs: 'accounts', text: 'Before telling a bank, check which accounts are in one name only[[accounts]]: those can be frozen once the bank knows, so make sure anything they pay is covered first.' },
  { id: 'weeks-hr', when: 'weeks', text: "Call the employer's HR about final pay, group life insurance, health coverage and stock grants." },
  { id: 'weeks-life', when: 'weeks', text: 'File the life insurance claims[[insurance]].' },
  { id: 'weeks-will', when: 'weeks', text: 'Take the will to the attorney[[papers]].' },
  { id: 'weeks-ss', when: 'weeks', text: 'Ask Social Security about survivor benefits for you and the children.' },
  { id: 'months-claim', when: 'months', text: "Claim retirement accounts with each institution's beneficiary form — do not cash them out." },
  { id: 'months-wishes', when: 'months', needs: 'wishes', text: 'Carry out the instructions[[wishes]].' },
  { id: 'months-close', when: 'months', text: 'Close the cards and subscriptions no longer needed.' },
  { id: 'months-benef', when: 'months', text: 'Update your own beneficiaries.' },
  { id: 'year-tax', when: 'year', text: 'File the final tax return with the tax preparer.' },
  { id: 'year-will', when: 'year', text: 'Update your own will.' },
  { id: 'year-wait', when: 'year', text: 'Avoid large financial decisions for six months to a year; be wary of anyone who calls offering help.' }
];

export const GLOSSARY = [
  ['Beneficiary', 'The person named on an account to receive it when the owner dies.'],
  ['Contingent beneficiary', 'The back-up person who receives the account if the first beneficiary cannot.'],
  ['Joint owner', 'A second person on the account who owns it equally and keeps it automatically.'],
  ['Payable on death', 'A bank account that goes straight to a named person, without court.'],
  ['Rollover', 'Moving retirement money into another retirement account so it is not taxed.'],
  ['Probate', 'The court process that confirms a will and settles what was owned in one name only.'],
  ['Cost basis', 'What an investment cost; tax is owed on the gain above it.'],
  ['Tax-deferred', 'Money not yet taxed; tax is due when it is taken out.'],
  ['Successor owner', "The person who takes over a 529 education account when its owner dies."],
  ['Executor', "The person named in the will to carry it out and settle the estate."]
];

// ---------- what belongs in the document ----------
const included = (plan, id) => !detailsFor(plan, id).omit;
const live = item => item.enabled !== false && !item.madeFor;
const docAccounts = plan => plan.accounts.filter(a => included(plan, a.id));
const docDebts = plan => plan.debts.filter(d => live(d) && included(plan, d.id));

const FILL_KINDS = ['cash', 'brokerage', 'equity', 'traditional', 'roth', 'hsa', 'education'];
const BENEFICIARY_KINDS = ['cash', 'brokerage', 'traditional', 'roth', 'hsa'];

// What is still missing, as counts that can be shown as a strip. `first` points at the first item.
export function gaps(plan) {
  const out = [];
  const add = (key, items, one, many, section = 'accounts') => {
    if (!items.length) return;
    out.push({ key, count: items.length, text: items.length === 1 ? one : many.replace('{n}', items.length), section, id: items[0].id });
  };
  const accounts = docAccounts(plan);
  const d = a => detailsFor(plan, a.id);
  add('institution', accounts.filter(a => FILL_KINDS.includes(a.kind) && !filled(d(a).institution)), '1 account has no institution', '{n} accounts have no institution');
  add('number', accounts.filter(a => FILL_KINDS.includes(a.kind) && !filled(d(a).accountNumber)), '1 account has no account number', '{n} accounts have no account number');
  add('beneficiary', accounts.filter(a => BENEFICIARY_KINDS.includes(a.kind) && d(a).titling !== 'joint' && !filled(d(a).beneficiary)), '1 account has no beneficiary', '{n} accounts have no beneficiary');
  add('successor', accounts.filter(a => a.kind === 'education' && !filled(d(a).successorOwner)), '1 education account has no successor owner', '{n} education accounts have no successor owner');
  const debts = docDebts(plan);
  add('debtInstitution', debts.filter(x => !filled(detailsFor(plan, x.id).institution)), '1 debt has no lender', '{n} debts have no lender', 'debts');
  const em = plan.emergency || emptyEmergency();
  if (!em.people.some(p => /attorney|lawyer/i.test(p.role))) out.push({ key: 'attorney', count: 1, text: 'no attorney listed', section: 'people' });
  const a = em.access;
  if (!['accountEmail', 'emergencyKit', 'devices', 'twoFactor', 'email'].some(k => filled(a[k]))) out.push({ key: 'access', count: 1, text: '“Getting in” is empty', section: 'access' });
  if (!em.documents.length) out.push({ key: 'papers', count: 1, text: 'no papers listed', section: 'papers' });
  return out;
}

// ---------- the document ----------
const GROUPS = [
  { id: 'cash', title: 'Cash', kinds: ['cash'], intro: 'Checking and savings. Everyday bills are paid from these, so look here first.' },
  { id: 'investments', title: 'Investments', kinds: ['brokerage'], intro: 'Ordinary investment accounts. Nothing here has to be sold in a hurry.' },
  { id: 'retirement', title: 'Retirement', kinds: ['traditional', 'roth'], intro: 'IRAs and 401(k)s. They pass to the named beneficiary, not through the will — do not cash them out.' },
  { id: 'health', title: 'Health savings', kinds: ['hsa'], intro: 'Money set aside for medical costs, with its own beneficiary.' },
  { id: 'education', title: 'Education savings', kinds: ['education'], intro: 'College savings. Leave them in place; a successor owner takes over.' },
  { id: 'company', title: 'Company stock', kinds: ['equity'], intro: 'Shares and stock grants from an employer. These have deadlines, so call early.' },
  { id: 'property', title: 'Property', kinds: ['property'], intro: 'Houses and land, with the loans and bills that come with them.' },
  { id: 'valuables', title: 'Valuables', kinds: ['other'], intro: 'Cars and other things of value.' }
];

function signIn(plan, d) {
  const lines = [];
  if (filled(d.website)) lines.push({ text: domainOf(d.website), href: hrefOf(d.website) });
  if (filled(d.username)) lines.push({ text: `user: ${d.username.trim()}`, mono: true });
  if (filled(d.vaultItem)) lines.push({ text: `${plan.emergency?.access?.manager || 'Password manager'}: “${d.vaultItem.trim()}”` });
  return lines;
}

// Fields that come from the plan (rate, payment...) are never printed as blank lines to fill in.
function fieldSet(spec, blanks) {
  const has = f => (f.lines ? f.lines.length : filled(f.value));
  return spec.filter(f => has(f) || (blanks && !f.computed)).map(f => ({ ...f, blank: !has(f) }));
}

function ownerText(d) {
  const t = TITLING.find(x => x.value === d.titling)?.label;
  const name = (d.owner || '').trim();
  if (name && t) return `${name} (${t.toLowerCase()})`;
  return name || t || '';
}

function beneficiaryText(d) {
  const a = (d.beneficiary || '').trim();
  const c = (d.contingent || '').trim();
  return a && c ? `${a} · then ${c}` : a || (c ? `then ${c}` : '');
}

export function buildDoc(plan, opts = {}) {
  const { mask = false, balances = true, blanks = false, today = new Date().toISOString().slice(0, 10), appUrl = APP_URL } = opts;
  const em = plan.emergency || emptyEmergency();
  const number = n => (mask ? maskNumber(n) : groupNumber(n));
  const cashAccount = plan.accounts.find(a => a.id === plan.settings?.primaryCashId);
  const totals = new Map(grantTotals(plan, plan.grants.filter(g => g.enabled !== false)).map(t => [t.account.id, t]));
  const valueOf = a => {
    const unit = plan.units.find(u => u.id === a.unitId);
    if (totals.has(a.id)) return totals.get(a.id).vested;
    return (Number(a.balance) || 0) * (unit ? unit.price || 0 : 1);
  };

  // ----- cards -----
  const accountCard = a => {
    const d = detailsFor(plan, a.id);
    const tax = TAX_NOTES[a.kind] || TAX_NOTES.other;
    const note = d.hideNote ? '' : (d.note || '').trim() || tax.text;
    const physical = a.kind === 'property' || a.kind === 'other';
    const card = {
      type: 'card', id: a.id, name: a.name, sub: d.institution.trim(), tax: tax.label ? { label: tax.label, tone: tax.tone } : null,
      value: balances ? about(valueOf(a)) : null,
      fields: fieldSet([
        { label: 'Account number', value: number(d.accountNumber), mono: true },
        ...(physical ? [] : [{ label: 'Sign in', lines: signIn(plan, d) }]),
        { label: 'Owner', value: ownerText(d) },
        ...(physical ? [] : [{ label: 'Beneficiary', value: beneficiaryText(d) }]),
        ...(a.kind === 'education' ? [{ label: 'Successor owner', value: d.successorOwner }] : []),
        { label: 'Phone', value: d.phone },
        { label: 'Papers and statements', value: d.docs }
      ], blanks),
      instruction: d.instructions.trim(),
      note,
      tables: [],
      linked: []
    };
    if (a.kind === 'property') {
      const debts = plan.debts.filter(x => live(x) && x.securedBy === a.id);
      const flows = plan.flows.filter(f => live(f) && f.whileOwned === a.id);
      card.linked = [
        ...debts.map(x => ({ name: x.name, detail: `loan${balances ? `, ${about(x.balance)} owed` : ''}` })),
        ...flows.map(f => ({ name: f.name, detail: `${f.to ? 'income' : 'bill'}${balances ? `, ${dollars(f.amount)}` : ''}, ${describeSchedule(f.schedule).toLowerCase()}` }))
      ];
    }
    if (a.kind === 'equity') {
      const grants = plan.grants.filter(g => g.accountId === a.id && g.enabled !== false);
      if (grants.length) {
        card.tables.push({
          title: 'Grants',
          head: ['Grant', 'Type', 'Vested', 'Still to vest', 'Strike'],
          rows: grants.map(g => [g.name || 'Grant', g.type === 'iso' ? 'Options' : 'Shares', count(g.vested), count(remainingVests(g, plan.asOf)?.shares), g.type === 'iso' && g.strike != null && g.strike !== '' ? `$${Number(g.strike)}` : '—'])
        });
      }
    }
    return card;
  };

  const debtCard = x => {
    const d = detailsFor(plan, x.id);
    const type = d.debtType || guessDebtType(x, plan);
    const secured = x.securedBy ? plan.accounts.find(a => a.id === x.securedBy)?.name : '';
    const payer = (x.payFrom || [])[0] ? plan.accounts.find(a => a.id === x.payFrom[0]) : cashAccount;
    const notes = [];
    if (type === 'student') notes.push(STUDENT_NOTE);
    if (!d.hideNote && (d.note || '').trim()) notes.push(d.note.trim());
    return {
      type: 'card', id: x.id, name: x.name, sub: d.institution.trim(), tax: { label: DEBT_TYPES.find(t => t.value === type)?.label || 'Debt', tone: 'grey' },
      value: balances ? `${about(x.balance)} owed` : null,
      fields: fieldSet([
        { label: 'Account number', value: number(d.accountNumber), mono: true },
        { label: 'Sign in', lines: signIn(plan, d) },
        { label: 'In whose name', value: ownerText(d) },
        { label: 'Interest rate', computed: true, value: balances && Number(x.rate) ? `${Number(x.rate)}%` : '' },
        { label: 'Payment', computed: true, value: balances && Number(x.payment) ? `${dollars(x.payment)} on the ${ordinal(Number(x.paymentDay) || 1)}` : '' },
        { label: 'Paid from', computed: true, value: payer?.name || '' },
        { label: 'Paid off by', computed: true, value: x.payoffDate ? formatDate(parseYMD(x.payoffDate)) : '' },
        { label: 'Secured by', computed: true, value: secured },
        { label: 'Phone', value: d.phone },
        { label: 'Papers and statements', value: d.docs }
      ], blanks),
      instruction: d.instructions.trim(),
      note: notes.join(' '),
      tables: [], linked: []
    };
  };

  const extraCard = x => ({
    type: 'card', id: x.id, name: x.name || 'Untitled', sub: x.institution.trim(), tax: null,
    value: null,
    fields: fieldSet(x.category === 'insurance' || x.category === 'benefits' ? [
      { label: x.category === 'insurance' ? 'Policy number' : 'Account number', value: number(x.accountNumber), mono: true },
      { label: 'Who is covered', value: x.owner },
      { label: 'Coverage', value: x.value },
      { label: 'Beneficiary', value: beneficiaryText(x) },
      { label: 'How to claim', lines: [...(filled(x.phone) ? [{ text: x.phone }] : []), ...(filled(x.website) ? [{ text: domainOf(x.website), href: hrefOf(x.website) }] : [])] },
      { label: 'Sign in', lines: signIn(plan, x) },
      { label: 'Papers', value: x.docs }
    ] : [
      { label: 'Account number', value: number(x.accountNumber), mono: true },
      { label: 'Sign in', lines: signIn(plan, x) },
      { label: 'Details', value: x.value },
      { label: 'Phone', value: x.phone },
      { label: 'Papers', value: x.docs }
    ], blanks),
    instruction: x.instructions.trim(), note: (x.hideNote ? '' : x.note || '').trim(), tables: [], linked: []
  });

  // ----- sections -----
  const sections = [];
  const extras = cat => em.extras.filter(x => !x.omit && (Array.isArray(cat) ? cat : [cat]).includes(x.category));
  const accounts = docAccounts(plan);
  const debts = docDebts(plan);
  const asOfText = formatDate(parseYMD(plan.asOf));
  const todayDate = parseYMD(today);

  // People
  const people = em.people.filter(p => filled(p.name));
  if (people.length) {
    sections.push({ id: 'people', title: 'People who can help', intro: 'Call these people for advice. They already know the situation or will want to hear from you.', blocks: [{ type: 'people', rows: people.map(p => ({ name: p.name, role: p.role, org: p.org, phone: p.phone, email: p.email, note: p.note, first: !!p.first })) }] });
  }

  // Getting in
  const a = em.access;
  const accessFields = [
    ['Password manager', a.manager], ['Its main email address', a.accountEmail], ['Emergency Kit / recovery sheet', a.emergencyKit],
    ['Phone and computer passcodes', a.devices], ['Where two-step codes go', a.twoFactor], ['Main email account', a.email], ['Notes', a.notes]
  ].filter(([, v]) => filled(v)).map(([label, value]) => ({ label, value }));
  if (accessFields.length > 1 || (accessFields.length === 1 && a.manager !== emptyEmergency().access.manager)) {
    const m = a.manager || 'the password manager';
    sections.push({
      id: 'access', title: 'Getting in',
      intro: 'This document never contains passwords. It says where to find them and which login belongs to which account.',
      blocks: [
        { type: 'fields', fields: accessFields },
        { type: 'prose', text: `On each account card, the “Sign in” box shows the website, the username, and the name of the entry in ${m}. Look up that name in ${m} to find the password. Most password resets go to the main email account above, so get into that first.` }
      ]
    });
  }

  // Wishes + instructions
  const withInstructions = [
    ...accounts.map(x => [x.name, detailsFor(plan, x.id).instructions]),
    ...debts.map(x => [x.name, detailsFor(plan, x.id).instructions]),
    ...em.extras.filter(x => !x.omit).map(x => [x.name, x.instructions])
  ].filter(([, t]) => filled(t));
  if (filled(em.wishes) || withInstructions.length) {
    const blocks = [];
    if (filled(em.wishes)) blocks.push({ type: 'prose', text: em.wishes.trim() });
    if (withInstructions.length) blocks.push({ type: 'instructions', rows: withInstructions.map(([name, text]) => ({ name, text: text.trim() })) });
    sections.push({ id: 'wishes', title: "What I'd like you to do", intro: 'In my own words, and then account by account.', blocks });
  }

  // At a glance
  const sum = rows => rows.reduce((s, r) => s + (r.raw || 0), 0);
  const glanceGroups = GROUPS.map(g => {
    const rows = accounts.filter(x => g.kinds.includes(x.kind)).map(x => {
      const d = detailsFor(plan, x.id);
      return { name: x.name, held: d.institution.trim(), kind: kindInfo(x.kind).label, owner: ownerText(d), raw: valueOf(x), value: balances ? about(valueOf(x)) : null };
    });
    return { title: g.title, rows, subtotal: balances ? about(sum(rows)) : null };
  }).filter(g => g.rows.length);
  const owedRows = debts.map(x => ({ name: x.name, held: detailsFor(plan, x.id).institution.trim(), kind: DEBT_TYPES.find(t => t.value === (detailsFor(plan, x.id).debtType || guessDebtType(x, plan)))?.label || 'Debt', owner: ownerText(detailsFor(plan, x.id)), raw: Number(x.balance) || 0, value: balances ? about(Number(x.balance) || 0) : null }));
  if (owedRows.length) glanceGroups.push({ title: 'What we owe', rows: owedRows, subtotal: balances ? about(sum(owedRows)) : null });
  if (glanceGroups.length) {
    const own = sum(glanceGroups.filter(g => g.title !== 'What we owe').flatMap(g => g.rows));
    const owe = sum(owedRows);
    sections.push({
      id: 'glance', title: 'Everything at a glance',
      intro: `Where everything is held${balances ? `, with values as of ${asOfText}` : ''}. Details follow.`,
      blocks: [
        ...(balances ? [{ type: 'figures', items: [{ label: 'What we own', value: about(own) }, { label: 'What we owe', value: about(owe) }, { label: 'Net', value: about(own - owe) }] }] : []),
        { type: 'glance', groups: glanceGroups, showValues: balances }
      ]
    });
  }

  // Money in and out
  const activeFlow = f => live(f) && !f.unitId && f.schedule && f.schedule.freq !== 'once' && (!f.schedule.start || f.schedule.start <= today) && (!f.schedule.end || f.schedule.end >= today);
  const flows = plan.flows.filter(activeFlow);
  const incomeRows = flows.filter(f => f.to && !(f.from || []).length).map(f => ({
    name: f.name, amount: balances ? dollars(f.amount) : '', how: describeSchedule(f.schedule), lands: plan.accounts.find(x => x.id === f.to)?.name || '', stops: !!f.pay, before: !!f.pay
  }));
  const autoMap = new Map();
  const payerOf = id => plan.accounts.find(x => x.id === id) || cashAccount;
  const addAuto = (payer, row) => {
    const key = payer?.id || 'none';
    if (!autoMap.has(key)) autoMap.set(key, { account: payer?.name || 'Primary cash account', rows: [], monthly: 0 });
    const g = autoMap.get(key);
    g.rows.push(row);
    g.monthly += row.monthly;
  };
  for (const f of flows.filter(x => !(x.to && !(x.from || []).length))) {
    const monthly = (Number(f.amount) || 0) * perYear(f.schedule) / 12;
    addAuto(payerOf((f.from || [])[0]), { name: f.name, amount: balances ? dollars(f.amount) : '', how: describeSchedule(f.schedule), monthly });
  }
  for (const x of debts.filter(y => Number(y.payment) > 0 && !(y.payoffDate && y.payoffDate < today))) {
    addAuto(payerOf((x.payFrom || [])[0]), { name: `${x.name} payment`, amount: balances ? dollars(x.payment) : '', how: 'Monthly', monthly: Number(x.payment) });
  }
  const auto = [...autoMap.values()].map(g => ({ account: g.account, rows: g.rows, monthly: balances ? dollars(g.monthly) : '' }));
  if (incomeRows.length || auto.length) {
    const blocks = [];
    if (incomeRows.length) blocks.push({ type: 'income', rows: incomeRows, showAmounts: balances });
    if (auto.length) blocks.push({ type: 'auto', groups: auto, showAmounts: balances });
    sections.push({ id: 'money', title: 'Money in and out', intro: 'What comes in, and what is paid automatically. If a paycheck stops, the account that pays the bills will run down — the monthly totals show how much it needs.', blocks });
  }

  // Accounts
  const accountBlocks = [];
  for (const g of GROUPS) {
    const cards = accounts.filter(x => g.kinds.includes(x.kind)).map(accountCard);
    if (!cards.length) continue;
    accountBlocks.push({ type: 'group', title: g.title, intro: g.intro }, ...cards);
  }
  if (accountBlocks.length) sections.push({ id: 'accounts', title: 'Accounts, one by one', intro: 'One card for each account: where it is, how to reach it, and what to do with it.', blocks: accountBlocks });

  // Debts
  if (debts.length) sections.push({ id: 'debts', title: 'What we owe', intro: DEBT_INTRO, blocks: debts.map(debtCard) });

  // Insurance and benefits
  const insurance = extras(['insurance', 'benefits']);
  if (insurance.length) sections.push({ id: 'insurance', title: 'Insurance and benefits', intro: 'Money that may be owed to you. Most of it has to be claimed: nobody pays it automatically.', blocks: insurance.map(extraCard) });

  // Papers
  const storage = extras('storage');
  const docs = em.documents.filter(x => filled(x.name));
  const paperRows = [
    ...docs.map(x => ({ name: x.name, location: x.location, note: x.note })),
    ...storage.map(x => ({ name: x.name, location: x.docs || x.institution, note: x.instructions || x.note }))
  ];
  if (blanks) {
    const have = new Set(paperRows.map(r => r.name.toLowerCase()));
    for (const name of SUGGESTED_PAPERS) if (!have.has(name.toLowerCase())) paperRows.push({ name, location: '', note: '', blank: true });
  }
  if (paperRows.length) sections.push({ id: 'papers', title: 'Papers and where they are', intro: 'The documents an attorney or institution will ask for, and where to find them.', blocks: [{ type: 'papers', rows: paperRows }] });

  // Online accounts and other things; Paths itself is always the last entry.
  const other = extras(['digital', 'account', 'other']).map(extraCard);
  other.push({
    type: 'card', id: 'paths', name: 'Paths (this planner)', sub: '', tax: null, value: null, tables: [], linked: [], instruction: '',
    fields: [{ label: 'Address', lines: [{ text: domainOf(appUrl) + (new URL(appUrl).pathname.replace(/\/$/, '')), href: appUrl }] }, ...(filled(a.backupFile) ? [{ label: 'Newest backup file', value: a.backupFile.trim() }] : [])],
    note: 'The plan this summary comes from lives in one browser on one computer, and is not stored online. Look for an exported backup file, and open it with Settings → Import.'
  });
  sections.push({ id: 'other', title: 'Online accounts and other things', intro: 'Everything else that is worth knowing about.', blocks: other });

  // ----- start here (needs the section numbers, so it is built last, then put first) -----
  const start = { id: 'start', title: 'Start here', intro: 'What to do, in order. Tick each box as you go. Nobody expects you to do it all at once.', blocks: [] };
  const all = [start, ...sections];
  all.forEach((s, i) => { s.n = i + 1; });
  const sec = id => all.find(s => s.id === id);
  const ref = id => (sec(id) ? ` (section ${sec(id).n})` : '');
  const firstCalls = people.filter(p => p.first).map(p => p.name);
  const fill = t => t
    .replace('{firstCalls}', joinNames(firstCalls))
    .replace('{cash}', cashAccount?.name || 'the main checking account')
    .replace(/\[\[(\w+)\]\]/g, (_, id) => ref(id));
  const hidden = new Set(em.checklist.hidden);
  const needs = { firstCalls: firstCalls.length > 0, cash: !!auto.length, accounts: accounts.length > 0, wishes: !!sec('wishes') };
  const steps = [
    ...DEFAULT_STEPS.filter(s => !hidden.has(s.id) && (!s.needs || needs[s.needs])).map(s => ({ id: s.id, when: s.when, text: fill(s.text) })),
    ...em.checklist.added.filter(s => filled(s.text)).map(s => ({ id: s.id, when: s.when, text: s.text.trim(), added: true }))
  ];
  start.blocks.push({ type: 'checklists', lists: STEP_GROUPS.map(g => ({ title: g.title, steps: steps.filter(s => s.when === g.id) })).filter(l => l.steps.length) });

  const dates = [];
  const isos = plan.grants.filter(g => g.enabled !== false && g.type === 'iso' && Number(g.vested) > 0);
  if (isos.length) dates.push(`Stock options (${joinNames([...new Set(isos.map(g => g.name || 'options'))])}): vested options usually must be used within a set time after a death — often 12 months, sometimes less — or they are lost. Call the stock plan administrator early.`);
  const horizon = toYMD(addMonths(todayDate, 24));
  for (const x of debts.filter(y => y.payoffDate && y.payoffDate >= today && y.payoffDate <= horizon)) {
    dates.push(`${x.name}: ${Number(x.rate) === 0 && (x.rateSteps || []).length ? '0% rate ends' : 'due'} ${formatDate(parseYMD(x.payoffDate))}.`);
  }
  dates.push('April 15: income tax is due each year. Ask the tax preparer what is owed for the year of the death.');
  start.blocks.push({ type: 'dates', items: dates });

  const letter = filled(em.letter) ? em.letter.trim().split(/\n\s*\n/).map(p => p.trim()) : [];
  const accessN = sec('access')?.n;
  const noPasswords = `No passwords are in this document${accessN ? ` — see section ${accessN}` : ''}.`;
  const names = people.filter(p => /attorney|lawyer|cpa|accountant|tax/i.test(p.role)).map(p => p.name);
  return {
    cover: {
      title: em.title.trim() || DEFAULT_TITLE,
      by: em.preparedBy.trim(), for: em.preparedFor.trim(),
      printed: formatDate(todayDate), asOf: balances ? asOfText : '',
      reviewed: em.reviewedAt ? formatDate(parseYMD(em.reviewedAt)) : '',
      foot: mask ? `Account numbers show only their last four digits. ${noPasswords}` : `Contains account numbers. ${noPasswords}`
    },
    letter,
    contents: all.map(s => ({ n: s.n, title: s.title })),
    sections: all,
    back: {
      terms: GLOSSARY.map(([term, meaning]) => ({ term, meaning })),
      closing: `This is a guide written${em.preparedBy.trim() ? ` by ${em.preparedBy.trim()}` : ''}, not legal or tax advice. Rules change; check with ${names.length ? joinNames(names) : 'an attorney or tax preparer'} before acting on tax matters.`
    }
  };
}
