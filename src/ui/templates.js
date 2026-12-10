// Ready-made what-ifs for common questions.
import { useState } from 'preact/hooks';
import { html, money } from './h.js';
import { store } from '../store.js';
import { newId } from '../engine/model.js';
import { createWhatIf, addItem, setField } from '../engine/whatif.js';
import { addMonths, addDays, parseYMD, toYMD, todayYMD } from '../engine/dates.js';
import { Field, Num, Text, DateIn, Select, Waterfall, accountOptions, debtOptions } from './editors.js';
import { toast } from './toast.js';

export const TEMPLATES = [
  ['sell', 'Sell an asset'],
  ['payoff', 'Pay off a debt early'],
  ['borrow', 'Borrow money (credit line, 0% card, loan)'],
  ['stock', 'Sell company stock on a schedule'],
  ['buy', 'Buy a home'],
  ['group', 'Drop a group of cash flows']
];

const monthsFromNow = n => toYMD(addMonths(parseYMD(todayYMD()), n));

function amortizedPayment(principal, ratePct, years) {
  const r = ratePct / 100 / 12;
  const n = years * 12;
  if (!r) return principal / n;
  return principal * r / (1 - (1 + r) ** -n);
}

// A short form for a common what-if. Creates the what-if with everything it needs (the sale,
// the loan, the new home and its costs…) and switches it on.
export function TemplateSheet({ kind, onClose, onDone }) {
  const plan = store.plan;
  const firstProp = plan.accounts.find(a => a.kind === 'property') || plan.accounts.find(a => a.kind === 'other');
  const [v, setV] = useState({
    assetId: firstProp?.id, date: monthsFromNow(6), costPct: 6, fixedCost: 0,
    debtId: plan.debts[0]?.id, from: [],
    equityId: plan.accounts.find(a => a.kind === 'equity')?.id, pct: 10, years: 3, to: plan.accounts.find(a => a.kind === 'brokerage')?.id,
    groupId: plan.groups[0]?.id,
    homeName: 'New home', price: 500000, downPct: 20, rate: 6.5, term: 30, growth: 3, taxPct: 1.2, insurance: 1800, upkeepPct: 1,
    bKind: 'line', bName: 'Home equity line', bStart: monthsFromNow(1), bLimit: 100000, bDraw: 0, bAmount: 10000, bRate: 8.5,
    bPromoRate: 0, bPromoMonths: 18, bAfterRate: 24.99, bFeePct: 3, bMinPct: 1, bMinFloor: 35, bPayoffAtEnd: true,
    bTerm: 60, bTo: plan.settings.primaryCashId, bTransferAll: false, bSafety: true, bSecured: plan.accounts.find(a => a.primaryResidence)?.id || firstProp?.id
  });
  const set = (k, x) => setV(s => ({ ...s, [k]: x }));
  const setKind = k => setV(s => ({
    ...s,
    bKind: k,
    bName: { line: 'Home equity line', promo: '0% intro card', loan: 'Personal loan' }[k],
    bRate: { line: 8.5, promo: 0, loan: 9.5 }[k],
    bFeePct: { line: 0, promo: 3, loan: 0 }[k]
  }));
  const proceedsOptions = [...accountOptions(plan), ...plan.debts.map(x => ({ value: x.id, label: `Pay off ${x.name}` }))];
  const proceedsIsDebt = plan.debts.some(x => x.id === v.bTo);
  const title = TEMPLATES.find(t => t[0] === kind)?.[1];

  const create = () => {
    let name;
    const items = { accounts: [], debts: [], flows: [], events: [] };
    const switchOff = []; // plan items this what-if turns off
    let safetyNet = null;
    if (kind === 'borrow') {
      const debtId = newId('debt');
      const base = { id: debtId, name: v.bName || 'New loan', start: v.bStart, paymentDay: 1, payFrom: [] };
      let debt;
      if (v.bKind === 'line') {
        debt = { ...base, balance: v.bDraw || 0, proceedsTo: v.bDraw ? v.bTo : undefined, creditLimit: v.bLimit, rate: v.bRate, paymentRule: 'interestOnly', securedBy: v.bSecured || undefined };
        if (v.bSafety) safetyNet = debtId;
      } else if (v.bKind === 'promo') {
        const end = toYMD(addMonths(parseYMD(v.bStart), v.bPromoMonths || 12));
        debt = { ...base, balance: v.bAmount, proceedsTo: v.bTo, transferAll: proceedsIsDebt && v.bTransferAll, feePct: v.bFeePct, rate: v.bPromoRate,
          rateSteps: [{ date: end, rate: v.bAfterRate }], paymentRule: 'minimum', minPct: v.bMinPct, payment: v.bMinFloor, payoffDate: v.bPayoffAtEnd ? toYMD(addDays(parseYMD(end), -1)) : undefined };
      } else {
        debt = { ...base, balance: v.bAmount, proceedsTo: v.bTo, transferAll: proceedsIsDebt && v.bTransferAll, feePct: v.bFeePct, rate: v.bRate, paymentRule: 'amortize', termMonths: v.bTerm };
      }
      items.debts.push(debt);
      name = `Borrow: ${debt.name}`;
    } else if (kind === 'sell') {
      const asset = plan.accounts.find(a => a.id === v.assetId);
      if (!asset) return toast('Choose an asset.', 'err');
      name = `Sell ${asset.name}`;
      items.events.push({ id: newId('evt'), type: 'sell', name, assetId: asset.id, date: v.date, costPct: v.costPct, fixedCost: v.fixedCost });
      if (v.groupId) switchOff.push(...plan.flows.filter(f => f.group === v.groupId && f.enabled !== false).map(f => f.id));
    } else if (kind === 'payoff') {
      const debt = plan.debts.find(x => x.id === v.debtId);
      if (!debt) return toast('Choose a debt.', 'err');
      name = `Pay off ${debt.name} early`;
      items.events.push({ id: newId('evt'), type: 'payoff', name: `Pay off ${debt.name}`, debtId: debt.id, date: v.date, from: v.from });
    } else if (kind === 'stock') {
      const eq = plan.accounts.find(a => a.id === v.equityId);
      if (!eq) return toast('Choose a holding.', 'err');
      name = `Sell ${v.pct}% of ${eq.name} each quarter for ${v.years} yrs`;
      const start = monthsFromNow(1);
      items.events.push({ id: newId('evt'), type: 'liquidate', name: `Sell ${eq.name} quarterly`, assetId: eq.id, mode: 'percent', amount: v.pct, to: v.to, schedule: { freq: 'quarterly', start, end: toYMD(addMonths(parseYMD(start), v.years * 12)) } });
    } else if (kind === 'buy') {
      const homeId = newId('acct');
      const loanId = newId('debt');
      const loan = v.price * (1 - v.downPct / 100);
      name = `Buy ${v.homeName}`;
      items.accounts.push({ id: homeId, name: v.homeName, kind: 'property', balance: 0, growth: v.growth, ownedFrom: v.date, tags: [] });
      items.debts.push({ id: loanId, name: `${v.homeName} mortgage`, balance: 0, rate: v.rate, payment: Math.round(amortizedPayment(loan, v.rate, v.term) * 100) / 100, paymentDay: 1, securedBy: homeId, payFrom: [] });
      items.events.push({ id: newId('evt'), type: 'buy', name, assetId: homeId, debtId: loanId, date: v.date, price: v.price, closingPct: 3, loanAmount: loan, from: v.from });
      const start = v.date;
      items.flows.push(
        { id: newId('flow'), name: `${v.homeName} property tax`, amount: Math.round(v.price * v.taxPct / 100), growth: 3, schedule: { freq: 'annual', start }, from: [], to: null, whileOwned: homeId, steps: [] },
        { id: newId('flow'), name: `${v.homeName} insurance`, amount: v.insurance, growth: 4, schedule: { freq: 'annual', start }, from: [], to: null, whileOwned: homeId, steps: [] },
        { id: newId('flow'), name: `${v.homeName} upkeep`, amount: Math.round(v.price * v.upkeepPct / 100 / 4), growth: 3, schedule: { freq: 'quarterly', start }, from: [], to: null, whileOwned: homeId, steps: [] }
      );
    } else {
      const g = plan.groups.find(x => x.id === v.groupId);
      if (!g) return toast('Choose a group.', 'err');
      name = `Without ${g.name}`;
      switchOff.push(...plan.flows.filter(f => f.group === g.id && f.enabled !== false).map(f => f.id));
      if (!switchOff.length) return toast(`Nothing in ${g.name} is switched on.`, 'err');
    }
    let id;
    store.update(p => {
      const w = createWhatIf(p, { name });
      id = w.id;
      for (const coll of Object.keys(items)) for (const item of items[coll]) addItem(p, w.id, coll, item);
      for (const flowId of switchOff) setField(p, w.id, 'flows', flowId, 'enabled', false);
      if (safetyNet) p.settings.safetyNet = [...new Set([...(p.settings.safetyNet || []), safetyNet])];
    });
    toast(`Added the what-if "${name}" and switched it on.`, 'ok');
    onDone(id);
    return undefined;
  };

  return html`<div class="sheet-backdrop" onClick=${e => { if (e.target === e.currentTarget) onClose(); }}>
    <div class="sheet" role="dialog" aria-modal="true" aria-label=${title}>
      <div class="sheet-head"><h3>${title}</h3><button class="btn icon ghost" aria-label="Close" onClick=${onClose}>✕</button></div>
      <div class="sheet-body">
        ${kind === 'borrow' ? html`
          <div class="seg">${[['line', 'Line of credit (HELOC)'], ['promo', '0% intro card / transfer'], ['loan', 'Installment loan']].map(([k, l]) => html`<button type="button" class=${v.bKind === k ? 'on' : ''} onClick=${() => setKind(k)}>${l}</button>`)}</div>
          <div class="form-grid">
            <${Field} label="Name"><${Text} value=${v.bName} onInput=${x => set('bName', x)} /><//>
            <${Field} label="Opens on"><${DateIn} value=${v.bStart} onInput=${x => set('bStart', x)} /><//>
            ${v.bKind === 'line' ? html`
              <${Field} label="Credit limit ($)"><${Num} value=${v.bLimit} onInput=${x => set('bLimit', x)} /><//>
              <${Field} label="Rate (%/yr)"><${Num} value=${v.bRate} onInput=${x => set('bRate', x)} /><//>
              <${Field} label="Draw on day one ($)" hint="Optional"><${Num} value=${v.bDraw} onInput=${x => set('bDraw', x)} /><//>
              <${Field} label="Draw goes to"><${Select} value=${v.bTo} onChange=${x => set('bTo', x)} options=${accountOptions(plan)} /><//>
              <${Field} label="Secured by"><${Select} value=${v.bSecured} empty="Nothing" onChange=${x => set('bSecured', x)} options=${accountOptions(plan, a => a.kind === 'property')} /><//>
              <${Field} label=" " wide><label class="check"><input type="checkbox" checked=${v.bSafety} onChange=${e => set('bSafety', e.target.checked)} /> Draw automatically when cash would go negative (safety net)</label><//>` : html`
              <${Field} label="Amount ($)" hint=${proceedsIsDebt && v.bTransferAll ? 'Ignored — the whole balance transfers' : null}><${Num} value=${v.bAmount} onInput=${x => set('bAmount', x)} /><//>
              <${Field} label="Money goes to"><${Select} value=${v.bTo} onChange=${x => set('bTo', x)} options=${proceedsOptions} /><//>
              ${proceedsIsDebt ? html`<${Field} label=" "><label class="check"><input type="checkbox" checked=${v.bTransferAll} onChange=${e => set('bTransferAll', e.target.checked)} /> Transfer the whole balance</label><//>` : null}
              <${Field} label="Upfront fee (%)"><${Num} value=${v.bFeePct} onInput=${x => set('bFeePct', x)} /><//>`}
            ${v.bKind === 'promo' ? html`
              <${Field} label="Intro rate (%)"><${Num} value=${v.bPromoRate} onInput=${x => set('bPromoRate', x)} /><//>
              <${Field} label="Intro period (months)"><${Num} value=${v.bPromoMonths} onInput=${x => set('bPromoMonths', x)} /><//>
              <${Field} label="Rate afterwards (%)"><${Num} value=${v.bAfterRate} onInput=${x => set('bAfterRate', x)} /><//>
              <${Field} label="Minimum payment (% of balance)"><${Num} value=${v.bMinPct} onInput=${x => set('bMinPct', x)} /><//>
              <${Field} label="Minimum floor ($)"><${Num} value=${v.bMinFloor} onInput=${x => set('bMinFloor', x)} /><//>
              <${Field} label=" " wide><label class="check"><input type="checkbox" checked=${v.bPayoffAtEnd} onChange=${e => set('bPayoffAtEnd', e.target.checked)} /> Pay off the rest when the intro period ends</label><//>` : null}
            ${v.bKind === 'loan' ? html`
              <${Field} label="Rate (%/yr)"><${Num} value=${v.bRate} onInput=${x => set('bRate', x)} /><//>
              <${Field} label="Term (months)" hint=${`≈ ${money(amortizedPayment(v.bAmount * (1 + (v.bFeePct || 0) / 100), v.bRate, (v.bTerm || 12) / 12))}/mo`}><${Num} value=${v.bTerm} onInput=${x => set('bTerm', x)} /><//>` : null}
          </div>
          <p class="small muted">Interest, fees, payments and payoff all follow from these terms. You can edit them afterwards on the Debts tab.</p>` : null}
        ${kind === 'sell' ? html`<div class="form-grid">
          <${Field} label="Asset"><${Select} value=${v.assetId} onChange=${x => set('assetId', x)} options=${accountOptions(plan, a => ['property', 'other', 'brokerage'].includes(a.kind))} /><//>
          <${Field} label="Sale date"><${DateIn} value=${v.date} onInput=${x => set('date', x)} /><//>
          <${Field} label="Selling costs (% of price)"><${Num} value=${v.costPct} onInput=${x => set('costPct', x)} /><//>
          <${Field} label="Fixed costs ($)"><${Num} value=${v.fixedCost} onInput=${x => set('fixedCost', x)} /><//>
          <${Field} label="Cash flows that stop if you sell" wide hint="e.g. rent income and rental expenses. Costs linked with 'only while I own' stop at the sale automatically.">
            <${Select} value=${v.groupId} empty="None" onChange=${x => set('groupId', x)} options=${plan.groups.map(g => ({ value: g.id, label: g.name }))} />
          <//>
        </div>
        <p class="small muted">The sale pays off any debt secured by the asset, deducts costs and estimated capital-gains tax, and deposits the rest in your primary cash account.</p>` : null}
        ${kind === 'payoff' ? html`<div class="form-grid">
          <${Field} label="Debt"><${Select} value=${v.debtId} onChange=${x => set('debtId', x)} options=${debtOptions(plan)} /><//>
          <${Field} label="Pay off on"><${DateIn} value=${v.date} onInput=${x => set('date', x)} /><//>
          <${Field} label="Paid from (in order)" wide><${Waterfall} plan=${plan} value=${v.from} onChange=${x => set('from', x)} /><//>
        </div>` : null}
        ${kind === 'stock' ? html`<div class="form-grid">
          <${Field} label="Holding"><${Select} value=${v.equityId} onChange=${x => set('equityId', x)} options=${accountOptions(plan, a => a.kind === 'equity' || a.kind === 'brokerage')} /><//>
          <${Field} label="Sell each quarter (% of holding)"><${Num} value=${v.pct} onInput=${x => set('pct', x)} /><//>
          <${Field} label="For how many years"><${Num} value=${v.years} onInput=${x => set('years', x)} /><//>
          <${Field} label="Proceeds go to"><${Select} value=${v.to} empty="Primary cash" onChange=${x => set('to', x)} options=${accountOptions(plan)} /><//>
        </div>
        <p class="small muted">Shares are sold at the modeled price on each date; capital-gains tax is estimated on the gain over average cost basis.</p>` : null}
        ${kind === 'buy' ? html`<div class="form-grid">
          <${Field} label="Name"><${Text} value=${v.homeName} onInput=${x => set('homeName', x)} /><//>
          <${Field} label="Purchase date"><${DateIn} value=${v.date} onInput=${x => set('date', x)} /><//>
          <${Field} label="Price ($)"><${Num} value=${v.price} onInput=${x => set('price', x)} /><//>
          <${Field} label="Down payment (%)"><${Num} value=${v.downPct} onInput=${x => set('downPct', x)} /><//>
          <${Field} label="Mortgage rate (%)"><${Num} value=${v.rate} onInput=${x => set('rate', x)} /><//>
          <${Field} label="Term (years)" hint=${`≈ ${money(amortizedPayment(v.price * (1 - v.downPct / 100), v.rate, v.term))}/mo`}><${Num} value=${v.term} onInput=${x => set('term', x)} /><//>
          <${Field} label="Appreciation (%/yr)"><${Num} value=${v.growth} onInput=${x => set('growth', x)} /><//>
          <${Field} label="Property tax (% of price/yr)"><${Num} value=${v.taxPct} onInput=${x => set('taxPct', x)} /><//>
          <${Field} label="Insurance ($/yr)"><${Num} value=${v.insurance} onInput=${x => set('insurance', x)} /><//>
          <${Field} label="Upkeep (% of price/yr)"><${Num} value=${v.upkeepPct} onInput=${x => set('upkeepPct', x)} /><//>
          <${Field} label="Down payment & closing from" wide><${Waterfall} plan=${plan} value=${v.from} onChange=${x => set('from', x)} /><//>
        </div>` : null}
        ${kind === 'group' ? html`<div class="form-grid">
          <${Field} label="Group" wide hint="Every cash flow in this group is switched off in the what-if."><${Select} value=${v.groupId} onChange=${x => set('groupId', x)} options=${plan.groups.map(g => ({ value: g.id, label: g.name }))} /><//>
        </div>` : null}
      </div>
      <div class="sheet-foot"><span></span><div class="row"><button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" onClick=${create}>Add what-if</button></div></div>
    </div>
  </div>`;
}
