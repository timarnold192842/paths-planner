// Outlooks: things you don't control (stock price, returns, inflation), each with a few cases.
// One case of each is in force at a time — picked above the chart — and every what-if can be
// checked against the others.
import { html } from './h.js';
import { store } from '../store.js';
import { newId, COLLECTIONS, findItem } from '../engine/model.js';
import { toast } from './toast.js';

const PATCHABLE = {
  accounts: [['growth', 'Growth %/yr', 'number'], ['balance', 'Balance', 'number'], ['costBasis', 'Cost basis', 'number']],
  debts: [['rate', 'Rate %', 'number'], ['payment', 'Monthly payment', 'number'], ['balance', 'Balance / amount', 'number']],
  flows: [['amount', 'Amount', 'number'], ['growth', 'Growth %/yr', 'number'], ['schedule.start', 'Start date', 'date'], ['schedule.end', 'End date', 'date']],
  events: [['price', 'Price', 'number'], ['date', 'Date', 'date'], ['costPct', 'Selling costs %', 'number']],
  units: [['growth', 'Growth %/yr', 'number'], ['price', 'Price today', 'number']]
};

// The values one case changes: item, field, new value.
function CaseChanges({ plan, patches = [], onChange }) {
  const setAt = (i, p) => onChange(patches.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const first = COLLECTIONS.map(coll => [coll, plan[coll][0]]).find(([coll, x]) => x && PATCHABLE[coll]);
  return html`<div>
    ${patches.map((p, i) => {
      if (p.id === 'settings') return html`<div class="small muted" key=${i} style="margin-top:6px">Sets ${p.field} to ${p.value}</div>`;
      const hit = findItem(plan, p.id);
      const fields = hit ? PATCHABLE[hit.coll] : [];
      const type = fields.find(f => f[0] === p.field)?.[2] || 'number';
      return html`<div class="patch" key=${i}>
        <select value=${p.id} onChange=${e => setAt(i, { id: e.target.value, field: PATCHABLE[findItem(plan, e.target.value)?.coll]?.[0]?.[0] })} aria-label="Item">
          ${!hit ? html`<option value=${p.id}>Missing item</option>` : null}
          ${COLLECTIONS.map(coll => (plan[coll].length ? html`<optgroup label=${coll}>${plan[coll].map(x => html`<option value=${x.id}>${x.name || x.type}</option>`)}</optgroup>` : null))}
        </select>
        <select value=${p.field} onChange=${e => setAt(i, { field: e.target.value })} aria-label="Field">${fields.map(f => html`<option value=${f[0]}>${f[1]}</option>`)}</select>
        ${type === 'date' ? html`<input type="date" value=${p.value || ''} onChange=${e => setAt(i, { value: e.target.value })} aria-label="Value in this case" />`
          : html`<input type="number" step="any" value=${p.value ?? ''} onChange=${e => setAt(i, { value: e.target.value === '' ? null : Number(e.target.value) })} aria-label="Value in this case" />`}
        <button type="button" class="btn sm icon ghost" aria-label="Remove" onClick=${() => onChange(patches.filter((_, j) => j !== i))}>×</button>
      </div>`;
    })}
    ${first ? html`<button type="button" class="btn sm" style="margin-top:8px" onClick=${() => onChange([...patches, { id: first[1].id, field: PATCHABLE[first[0]][0][0], value: null }])}>+ Change a value in this case</button>` : null}
  </div>`;
}

function addOutlook(kind) {
  const plan = store.plan;
  const id = newId('asm');
  const c = () => newId('case');
  let asm;
  if (kind === 'inflation') {
    asm = { id, name: 'Inflation', cases: [
      { id: c(), name: 'Low (2%)', patches: [{ id: 'settings', field: 'inflation', value: 2 }] },
      { id: c(), name: `Base (${plan.settings.inflation}%)`, patches: [] },
      { id: c(), name: 'High (4.5%)', patches: [{ id: 'settings', field: 'inflation', value: 4.5 }] }
    ] };
  } else if (kind === 'price') {
    const unit = plan.units.find(u => !u.assumptionId) || plan.units[0];
    if (!unit) { toast('Add a price model first (the + button on the Prices tab).', 'err'); return; }
    asm = { id, name: `${unit.name} price`, cases: [{ id: c(), name: 'Bear', patches: [] }, { id: c(), name: 'Mid', patches: [] }, { id: c(), name: 'Bull', patches: [] }] };
    asm.defaultCase = asm.cases[1].id;
    store.update(p => { p.assumptions.push(asm); p.units.find(u => u.id === unit.id).assumptionId = id; });
    toast(`Created "${asm.name}". Open ${unit.name} on the Prices tab to add price targets for each case.`, 'ok', 6000);
    return;
  } else if (kind === 'growth') {
    const invest = plan.accounts.filter(a => ['brokerage', 'traditional', 'roth', 'hsa', 'education'].includes(a.kind));
    const mk = delta => invest.map(a => ({ id: a.id, field: 'growth', value: Math.round(((Number(a.growth) || 0) + delta) * 10) / 10 }));
    asm = { id, name: 'Investment returns', cases: [{ id: c(), name: 'Low (−2%)', patches: mk(-2) }, { id: c(), name: 'As planned', patches: [] }, { id: c(), name: 'High (+2%)', patches: mk(2) }] };
  } else {
    asm = { id, name: 'New outlook', cases: [{ id: c(), name: 'Low', patches: [] }, { id: c(), name: 'Base', patches: [] }, { id: c(), name: 'High', patches: [] }] };
  }
  asm.defaultCase = asm.cases[1].id;
  store.update(p => { p.assumptions.push(asm); });
}

export function OutlookSheet({ onClose }) {
  const plan = store.plan;
  const upd = (id, fn) => store.update(p => { fn(p.assumptions.find(x => x.id === id), p); });
  return html`<div class="sheet-backdrop" onClick=${e => { if (e.target === e.currentTarget) onClose(); }}>
    <div class="sheet" role="dialog" aria-modal="true" aria-label="Outlooks">
      <div class="sheet-head"><h3>Outlooks</h3><button type="button" class="btn icon ghost" aria-label="Close" onClick=${onClose}>✕</button></div>
      <div class="sheet-body">
        <p class="small muted" style="margin:0">An outlook is something you don't control, with a few cases. The case marked “In use” drives the chart; the what-if table shows how each what-if holds up under the others.</p>
        ${plan.assumptions.map(a => html`<div class="outlook" key=${a.id}>
          <div class="row" style="flex-wrap:nowrap">
            <input class="name-input" type="text" value=${a.name} aria-label="Outlook name" onChange=${e => upd(a.id, x => { x.name = e.target.value.trim() || a.name; })} />
            <button type="button" class="btn sm ghost danger" onClick=${() => {
              if (!confirm(`Delete the outlook "${a.name}"?`)) return;
              store.update(p => { p.assumptions = p.assumptions.filter(x => x.id !== a.id); for (const u of p.units) if (u.assumptionId === a.id) delete u.assumptionId; });
            }}>Delete</button>
          </div>
          ${plan.units.filter(u => u.assumptionId === a.id).map(u => html`<div class="small muted">Drives the price of ${u.name}: each case has its own price targets (open ${u.name} on the Prices tab).</div>`)}
          ${a.cases.map(c => html`<div class="alt" key=${c.id}>
            <div class="alt-head">
              <label class="check small"><input type="radio" name=${`use-${a.id}`} checked=${(a.defaultCase || a.cases[0]?.id) === c.id} onChange=${() => upd(a.id, x => { x.defaultCase = c.id; })} /> In use</label>
              <input class="name-input" type="text" value=${c.name} aria-label="Case name" style="flex:1;font-size:14px" onChange=${e => upd(a.id, x => { x.cases.find(y => y.id === c.id).name = e.target.value.trim() || c.name; })} />
              ${a.cases.length > 1 ? html`<button type="button" class="btn sm icon ghost" aria-label="Delete case" onClick=${() => upd(a.id, x => { x.cases = x.cases.filter(y => y.id !== c.id); if (x.defaultCase === c.id) x.defaultCase = x.cases[0]?.id; })}>×</button>` : null}
            </div>
            <${CaseChanges} plan=${plan} patches=${c.patches || []} onChange=${v => upd(a.id, x => { x.cases.find(y => y.id === c.id).patches = v; })} />
          </div>`)}
          <div><button type="button" class="btn sm" onClick=${() => upd(a.id, x => { x.cases.push({ id: newId('case'), name: `Case ${a.cases.length + 1}`, patches: [] }); })}>+ Add case</button></div>
        </div>`)}
        <div><select value="" onChange=${e => { if (e.target.value) addOutlook(e.target.value); e.target.value = ''; }} aria-label="New outlook" style="width:auto">
          <option value="">+ New outlook…</option>
          <option value="price">Stock price paths (bear / mid / bull)</option>
          <option value="growth">Investment returns (low / base / high)</option>
          <option value="inflation">Inflation (low / base / high)</option>
          <option value="blank">Blank</option>
        </select></div>
      </div>
      <div class="sheet-foot"><span></span><button type="button" class="btn primary" onClick=${onClose}>Done</button></div>
    </div>
  </div>`;
}
