// Fictional demo household. Dates are relative to today so the demo never goes stale.
import { todayYMD, parseYMD, toYMD, addMonths } from './engine/dates.js';
import { SCHEMA, defaultSettings, WHATIF_COLORS } from './engine/model.js';

export function demoPlan() {
  const asOf = todayYMD();
  const t0 = parseYMD(asOf);
  const m = n => toYMD(addMonths(t0, n));
  const dayBefore = ymd => toYMD(new Date(parseYMD(ymd).getTime() - 86400000));
  const firstOf = n => { const d = addMonths(t0, n); return toYMD(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))); };

  // Pay already received this calendar year (so payroll caps and the tax estimate start right).
  const mo = t0.getUTCMonth();
  const paychecksSoFar = mo * 2 + (t0.getUTCDate() >= 15 ? 1 : 0);
  const bonusPaid = mo > 2 || (mo === 2 && t0.getUTCDate() >= 15);
  const vestsSoFar = Math.floor(mo / 3);

  const settings = defaultSettings();
  settings.primaryCashId = 'checking';
  settings.cashFloor = 20000;
  settings.tax.birthDate = toYMD(new Date(Date.UTC(t0.getUTCFullYear() - 41, 3, 12)));

  return {
    schema: SCHEMA,
    id: 'demo',
    name: 'Demo household',
    asOf,
    horizonYears: 30,
    settings,
    groups: [
      { id: 'g-income', name: 'Income' },
      { id: 'g-home', name: 'Home & living' },
      { id: 'g-condo', name: 'Rental condo' },
      { id: 'g-kids', name: 'Kids & college' },
      { id: 'g-equity', name: 'ACME equity' }
    ],
    units: [{
      id: 'acme', name: 'ACME', symbol: 'ACME', price: 12, growth: 6, assumptionId: 'a-acme',
      paths: {
        bear: [{ date: m(12), price: 8 }, { date: m(36), price: 10 }, { date: m(60), price: 13 }],
        mid: [{ date: m(12), price: 15 }, { date: m(36), price: 24 }, { date: m(60), price: 35 }],
        bull: [{ date: m(12), price: 22 }, { date: m(36), price: 45 }, { date: m(60), price: 80 }]
      }
    }],
    accounts: [
      { id: 'checking', name: 'Checking', kind: 'cash', balance: 38000, growth: 1, tags: [] },
      { id: 'savings', name: 'High-yield savings', kind: 'cash', balance: 22000, growth: 4, tags: [] },
      { id: 'brokerage', name: 'Brokerage', kind: 'brokerage', balance: 64000, costBasis: 47000, growth: 7, tags: [] },
      { id: 'acme-shares', name: 'ACME shares', kind: 'equity', unitId: 'acme', balance: 9000, costBasis: 72000, growth: 0, tags: [] },
      { id: '401k', name: '401(k)', kind: 'traditional', balance: 185000, growth: 7, tags: [] },
      { id: 'roth', name: 'Roth IRA', kind: 'roth', balance: 42000, growth: 7, tags: [] },
      { id: 'hsa', name: 'HSA', kind: 'hsa', balance: 16000, growth: 6, tags: [] },
      { id: 'maya-529', name: "Maya's 529", kind: 'education', balance: 38000, costBasis: 26000, growth: 6, tags: [] },
      { id: 'home', name: 'Home', kind: 'property', balance: 640000, costBasis: 470000, growth: 3.5, primaryResidence: true, tags: [] },
      { id: 'condo', name: 'Rental condo', kind: 'property', balance: 315000, costBasis: 205000, growth: 3, tags: [] },
      { id: 'car', name: 'Car', kind: 'other', balance: 24000, growth: -12, tags: [] }
    ],
    debts: [
      { id: 'home-mortgage', name: 'Home mortgage', balance: 402000, rate: 3.1, payment: 2640, paymentDay: 1, securedBy: 'home', payFrom: [] },
      { id: 'condo-mortgage', name: 'Condo mortgage', balance: 188000, rate: 6.5, payment: 1460, paymentDay: 5, securedBy: 'condo', payFrom: [] },
      { id: 'car-loan', name: 'Car loan', balance: 19500, rate: 7.9, payment: 540, paymentDay: 20, securedBy: 'car', payFrom: [] },
      { id: 'promo-card', name: '0% intro card', balance: 20000, start: m(3), proceedsTo: 'checking', feePct: 3, rate: 0, rateSteps: [{ date: m(21), rate: 24.99 }], paymentRule: 'minimum', minPct: 1, payment: 35, paymentDay: 12, payoffDate: dayBefore(m(21)), payFrom: [], enabled: false, madeFor: 'w-card' },
      { id: 'heloc', name: 'Home equity line', balance: 45000, start: m(3), proceedsTo: 'checking', creditLimit: 120000, rate: 8.25, paymentRule: 'interestOnly', paymentDay: 1, payoffDate: m(39), securedBy: 'home', payFrom: [], enabled: false, madeFor: 'w-heloc' }
    ],
    flows: [
      { id: 'salary', name: 'Salary', group: 'g-income', amount: 9600, growth: 3, schedule: { freq: 'semimonthly', start: firstOf(0), days: [15, 'last'] }, from: [], to: 'checking', steps: [],
        pay: { employer: 'ACME', fica: true, fedPct: 14, statePct: 3.07, ytdGross: 9600 * paychecksSoFar, deductions: [
          { id: 'ded-401k', name: '401(k)', pct: 10, to: '401k', pretax: true, annualLimit: 24500, employerPct: 4 },
          { id: 'ded-hsa', name: 'HSA', amount: 180, to: 'hsa', pretax: true, ficaExempt: true, annualLimit: 8750 },
          { id: 'ded-health', name: 'Health insurance', amount: 260, pretax: true, ficaExempt: true }
        ] } },
      { id: 'bonus', name: 'Annual bonus', group: 'g-income', amount: 13000, growth: 3, schedule: { freq: 'annual', start: firstOf(0), month: 3, dayOfMonth: 15 }, from: [], to: 'checking', steps: [],
        pay: { employer: 'ACME', fica: true, fedPct: 22, statePct: 3.07, ytdGross: bonusPaid ? 13000 : 0, deductions: [] } },
      { id: 'spending', name: 'Household spending', group: 'g-home', amount: 4700, growth: 2.5, schedule: { freq: 'monthly', start: firstOf(1), dayOfMonth: 2 }, from: [], to: null, steps: [] },
      { id: 'daycare', name: 'Daycare', group: 'g-kids', amount: 1450, growth: 3, schedule: { freq: 'monthly', start: firstOf(1), end: m(30), dayOfMonth: 1 }, from: [], to: null, steps: [{ date: m(18), amount: 900 }] },
      { id: 'home-tax', name: 'Home property tax', group: 'g-home', amount: 8400, growth: 3, schedule: { freq: 'annual', start: firstOf(0), month: 4, dayOfMonth: 30 }, from: [], to: null, whileOwned: 'home', steps: [] },
      { id: 'home-repairs', name: 'Home repairs (avg)', group: 'g-home', amount: 1500, growth: 3, schedule: { freq: 'quarterly', start: firstOf(1) }, from: [], to: null, whileOwned: 'home', steps: [] },
      { id: 'rent', name: 'Rent from tenant', group: 'g-condo', amount: 2350, growth: 3, taxed: 'ordinary', schedule: { freq: 'monthly', start: firstOf(1), dayOfMonth: 1 }, from: [], to: 'checking', whileOwned: 'condo', steps: [] },
      { id: 'condo-hoa', name: 'Condo HOA', group: 'g-condo', amount: 430, growth: 4, schedule: { freq: 'monthly', start: firstOf(1), dayOfMonth: 10 }, from: [], to: null, whileOwned: 'condo', steps: [] },
      { id: 'condo-tax', name: 'Condo property tax', group: 'g-condo', amount: 3900, growth: 3, schedule: { freq: 'annual', start: firstOf(0), month: 9, dayOfMonth: 30 }, from: [], to: null, whileOwned: 'condo', steps: [] },
      { id: 'condo-repairs', name: 'Condo repairs & turnover', group: 'g-condo', amount: 1100, growth: 3, schedule: { freq: 'quarterly', start: firstOf(1) }, from: [], to: null, whileOwned: 'condo', steps: [] },
      { id: 'acme-vest', name: 'ACME RSU vest', group: 'g-equity', amount: 420, unitId: 'acme', pay: { employer: 'ACME', fica: true, fedPct: 22, statePct: 3.07, ytdGross: 420 * 12 * vestsSoFar }, schedule: { freq: 'quarterly', start: firstOf(1), end: m(48), dayOfMonth: 20 }, from: [], to: 'acme-shares', steps: [] },
      { id: '529-contrib', name: '529 contribution', group: 'g-kids', amount: 300, schedule: { freq: 'monthly', start: firstOf(1), end: m(110), dayOfMonth: 5 }, from: ['checking'], to: 'maya-529', steps: [] },
      { id: 'remodel', name: 'Kitchen remodel', group: 'g-home', amount: 45000, schedule: { freq: 'once', start: m(3) }, from: [], to: null, steps: [] },
      { id: 'college', name: "Maya's college", group: 'g-kids', amount: 34000, growth: 4, qualified: 'education', schedule: { freq: 'annual', start: m(116), end: m(160), month: 8, dayOfMonth: 15 }, from: ['maya-529'], to: null, steps: [] }
    ],
    events: [
      { id: 'sell-condo-spring', type: 'sell', name: 'Sell the condo (spring)', assetId: 'condo', date: m(6), costPct: 6, fixedCost: 2500, enabled: false, madeFor: 'w-sell-condo' },
      { id: 'sell-condo-later', type: 'sell', name: 'Sell the condo (in 3 years)', assetId: 'condo', date: m(36), costPct: 6, fixedCost: 2500, enabled: false, madeFor: 'w-sell-later' },
      { id: 'payoff-car', type: 'payoff', name: 'Pay off the car loan', debtId: 'car-loan', date: m(1), from: ['savings'], enabled: false, madeFor: 'w-car' },
      { id: 'acme-diversify', type: 'liquidate', name: 'Sell ACME each quarter', assetId: 'acme-shares', mode: 'percent', amount: 12, schedule: { freq: 'quarterly', start: firstOf(2), end: m(36) }, to: 'brokerage', enabled: false, madeFor: 'w-diversify' }
    ],
    assumptions: [
      { id: 'a-acme', name: 'ACME price', defaultCase: 'mid', cases: [{ id: 'bear', name: 'Bear', patches: [] }, { id: 'mid', name: 'Mid', patches: [] }, { id: 'bull', name: 'Bull', patches: [] }] },
      { id: 'a-homes', name: 'Home appreciation', defaultCase: 'normal', cases: [
        { id: 'slow', name: 'Slow (1.5%/yr)', patches: [{ id: 'home', field: 'growth', value: 1.5 }, { id: 'condo', field: 'growth', value: 1.5 }] },
        { id: 'normal', name: 'As planned', patches: [] },
        { id: 'hot', name: 'Hot (5%/yr)', patches: [{ id: 'home', field: 'growth', value: 5 }, { id: 'condo', field: 'growth', value: 5 }] }
      ] }
    ],
    whatIfs: [
      { id: 'w-sell-condo', name: 'Sell the condo this spring', color: WHATIF_COLORS[0], on: false, notes: 'Keep collecting rent, or sell and take the cash cushion?', changes: [{ id: 'sell-condo-spring', field: 'enabled', value: true }] },
      { id: 'w-sell-later', name: 'Sell the condo in 3 years', color: WHATIF_COLORS[1], on: false, changes: [{ id: 'sell-condo-later', field: 'enabled', value: true }] },
      { id: 'w-car', name: 'Pay off the car loan from savings', color: WHATIF_COLORS[2], on: false, changes: [{ id: 'payoff-car', field: 'enabled', value: true }] },
      { id: 'w-card', name: 'Remodel: $20k on a 0% card for 18 months', color: WHATIF_COLORS[3], on: false, changes: [{ id: 'promo-card', field: 'enabled', value: true }] },
      { id: 'w-heloc', name: 'Remodel: home equity line, repaid in 3 years', color: WHATIF_COLORS[4], on: false, changes: [{ id: 'heloc', field: 'enabled', value: true }] },
      { id: 'w-diversify', name: 'Sell 12% of ACME each quarter for 3 years', color: WHATIF_COLORS[5], on: false, changes: [{ id: 'acme-diversify', field: 'enabled', value: true }] },
      { id: 'w-spend', name: 'Spend $500 less a month', color: WHATIF_COLORS[6], on: false, changes: [{ id: 'spending', field: 'amount', value: 4200 }] }
    ],
    emergency: demoEmergency(),
    updatedAt: new Date().toISOString()
  };
}

// Invented details so the demo shows a full emergency summary.
function demoEmergency() {
  const owner = 'Alex';
  const item = (institution, accountNumber, extra = {}) => ({ institution, accountNumber, website: extra.website ?? '', owner, titling: 'individual', ...extra });
  return {
    title: 'Family financial summary',
    preparedBy: 'Alex',
    preparedFor: 'Sam',
    letter: "Sam,\n\nIf you are reading this, I'm sorry to leave you with it. Everything you need is in here, in the order you'll need it. Take it slowly. Nothing is urgent except keeping the bills paid.\n\nCall Jordan first; she knows where everything is.\n\nAlex",
    wishes: 'Keep the house. Sell the individual ACME shares over a year or two and move the money into the index fund in the brokerage account.',
    access: {
      manager: '1Password', accountEmail: 'sam@family.example', emergencyKit: 'In the fireproof safe in the study, in the blue folder',
      devices: 'Written on the card in the safe — the phone and laptop passcodes are on it', twoFactor: "Codes go to Alex's phone; backup codes are printed in the Emergency Kit",
      email: 'alex@family.example', backupFile: 'paths-demo-household.json', notes: ''
    },
    people: [
      { id: 'p-attorney', name: 'Jordan Reyes', role: 'Estate attorney', org: 'Reyes & Hart', phone: '555-0140', email: 'jordan@reyes-hart.example', note: 'Has the will. Call first.', first: true },
      { id: 'p-cpa', name: 'Pat Lindqvist', role: 'CPA', org: 'Lindqvist Tax', phone: '555-0177', email: '', note: 'Final return and estimated payments.', first: false },
      { id: 'p-hr', name: 'ACME HR benefits line', role: 'Employer HR', org: 'ACME', phone: '555-0121', email: '', note: 'Final pay, group life, stock grants.', first: true }
    ],
    items: {
      checking: item('Northfield Bank', '0000 1234 5678', { website: 'northfield.example', username: 'alex.demo', vaultItem: 'Northfield Bank', titling: 'joint', owner: 'Alex & Sam', phone: '555-0100', instructions: 'Keep this open. Bills are paid from it.' }),
      savings: item('Northfield Bank', '0000 2345 6789', { website: 'northfield.example', username: 'alex.demo', vaultItem: 'Northfield Bank', titling: 'joint', owner: 'Alex & Sam' }),
      brokerage: item('Lakeside Investments', 'Z0000 4567', { website: 'lakeside.example', username: 'alexd', vaultItem: 'Lakeside', beneficiary: 'Sam 100%', contingent: 'the children equally', instructions: 'Move the ACME proceeds here and buy the total-market index fund.' }),
      'acme-shares': item('ACME stock plan (Eastbridge Trust)', '0000 5678 9012', { website: 'eastbridge.example', vaultItem: 'ACME stock plan', phone: '555-0122' }),
      '401k': item('Northfield Retirement', '0000 6789 0123', { website: 'northfieldretire.example', username: 'adem401', vaultItem: 'Northfield 401(k)', beneficiary: 'Sam 100%', contingent: 'the children equally', instructions: "Roll it into Sam's own IRA. Do not cash it out." }),
      roth: item('Lakeside Investments', 'Z0000 7890', { website: 'lakeside.example', vaultItem: 'Lakeside', beneficiary: 'Sam 100%', contingent: 'the children equally' }),
      hsa: item('Eastbridge Benefits', '0000 8901 2345', { website: 'eastbridge.example', vaultItem: 'HSA', beneficiary: 'Sam 100%' }),
      'maya-529': item('State College Savings', '0000 9012 3456', { website: 'collegesavings.example', vaultItem: '529 plan', owner: 'Alex', successorOwner: 'Sam', instructions: 'Leave it alone until Maya starts college.' }),
      home: { owner: 'Alex & Sam', titling: 'joint', docs: 'Deed is with the attorney; insurance papers in the safe', instructions: 'Keep the house. Keep paying the mortgage.' },
      condo: { owner: 'Alex & Sam', titling: 'joint', docs: 'Deed and lease in the safe' },
      car: { owner: 'Alex', titling: 'individual', docs: 'Title in the safe' },
      'home-mortgage': item('Harbor Mortgage', '0000 3456 7890', { website: 'harbormortgage.example', username: 'sam.demo', vaultItem: 'Harbor Mortgage', owner: 'Alex & Sam', titling: 'joint', debtType: 'mortgage' }),
      'condo-mortgage': item('Harbor Mortgage', '0000 4567 8901', { website: 'harbormortgage.example', vaultItem: 'Harbor Mortgage', owner: 'Alex & Sam', titling: 'joint' }),
      'car-loan': item('Northfield Bank', '0000 5678 0123', { vaultItem: 'Northfield Bank', owner: 'Alex', titling: 'individual' })
    },
    extras: [
      { id: 'x-life', category: 'insurance', name: 'Term life insurance', institution: 'Summit Life', accountNumber: 'SL-000-12345', owner: 'Alex', value: '$1,000,000', beneficiary: 'Sam', phone: '555-0160', website: 'summitlife.example', docs: 'Policy is in the safe', instructions: 'Call to start the claim. They will send forms.' },
      { id: 'x-group', category: 'benefits', name: 'ACME group life', institution: 'ACME HR', owner: 'Alex', value: '2× salary', beneficiary: 'Sam', phone: '555-0121' },
      { id: 'x-safe', category: 'storage', name: 'Fireproof safe (study)', docs: 'Combination is in the Emergency Kit', instructions: 'Has the will, deeds and the Emergency Kit.' },
      { id: 'x-apple', category: 'digital', name: 'Apple ID legacy contact', value: 'Sam is the legacy contact for the family iCloud account.' }
    ],
    documents: [
      { id: 'd-will', name: 'Will', location: 'With Jordan Reyes; copy in the safe', note: '' },
      { id: 'd-poa', name: 'Powers of attorney', location: 'In the safe', note: '' },
      { id: 'd-tax', name: 'Past tax returns', location: 'With Pat Lindqvist; PDFs in the "Taxes" folder on the shared drive', note: '' }
    ],
    checklist: { hidden: [], added: [] }
  };
}
