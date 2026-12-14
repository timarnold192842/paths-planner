import { useEffect, useState } from 'preact/hooks';
import { html, money } from './h.js';
import { store } from '../store.js';
import { sync, useSync, serverApi } from '../sync.js';
import { toast } from './toast.js';

const PLAID_SRC = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
const loadPlaid = () => new Promise((resolve, reject) => {
  if (window.Plaid) return resolve(window.Plaid);
  const s = document.createElement('script');
  s.src = PLAID_SRC;
  s.onload = () => resolve(window.Plaid);
  s.onerror = () => reject(new Error('Could not load Plaid'));
  document.head.appendChild(s);
});

let cache = { accounts: null, env: 'sandbox' };
const listeners = new Set();
const setCache = patch => { cache = { ...cache, ...patch }; for (const fn of listeners) fn(); };

export const cacheAccounts = () => cache.accounts;

export async function loadBank() {
  const res = await serverApi('/api/bank/accounts');
  if (res.status === 200) setCache({ accounts: res.body.accounts, env: res.body.env });
  return cache.accounts;
}

export function useBank() {
  const s = useSync();
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick(t => t + 1);
    listeners.add(fn);
    if (s.status !== 'unavailable' && s.status !== 'signedout' && cache.accounts === null) loadBank();
    return () => listeners.delete(fn);
  }, [s.status]);
  return cache;
}

export async function connectBank(itemId) {
  const lt = await serverApi('/api/bank/link-token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ itemId }) });
  if (lt.status !== 200) throw new Error(lt.body?.error || 'Could not start the bank connection');
  const Plaid = await loadPlaid();
  return new Promise((resolve, reject) => {
    const handler = Plaid.create({
      token: lt.body.linkToken,
      onSuccess: async (publicToken, meta) => {
        if (itemId) { await refreshBank(); return resolve(); }
        const ex = await serverApi('/api/bank/exchange', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ publicToken, institution: meta.institution?.name }) });
        if (ex.status !== 200) return reject(new Error(ex.body?.error || 'Could not save the connection'));
        setCache({ accounts: ex.body.accounts });
        resolve();
      },
      onExit: () => resolve()
    });
    handler.open();
  });
}

export async function refreshBank() {
  const res = await serverApi('/api/bank/refresh', { method: 'POST' });
  if (res.status !== 200) throw new Error(res.body?.error || 'Could not refresh');
  setCache({ accounts: res.body.accounts });
  return res.body.errors || {};
}

export async function removeItem(itemId) {
  const res = await serverApi(`/api/bank/items/${itemId}`, { method: 'DELETE' });
  if (res.status === 200) setCache({ accounts: res.body.accounts });
}

export const bankFor = item => (cache.accounts || []).find(b => b.id === item?.link?.ref);
const stamp = ms => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

// "Linked" tag text and tooltip for a plan account or loan.
export function linkTag(item) {
  if (!item?.link) return null;
  const b = bankFor(item);
  return { text: 'Linked', cls: 'pos', title: b ? `Linked to ${b.institution} · ${b.name}${b.mask ? ` ···${b.mask}` : ''}` : 'Linked to a bank account' };
}

// Bank balance, when it was fetched, and a button to copy it into the plan's own balance.
export function BankLine({ item, onUse }) {
  useBank();
  if (!item?.link) return null;
  const b = bankFor(item);
  if (!b || b.current == null) return html`<span class="small muted">Linked · bank balance not loaded yet</span>`;
  const value = Math.round(b.current * 100) / 100;
  const same = Math.abs((Number(item.balance) || 0) - value) < 0.005;
  return html`<span class="small" style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap">
    <span>Bank: <strong>${money(value, true)}</strong> · as of ${stamp(b.asOf)}</span>
    ${same ? html`<span class="badge pos">Matches</span>` : html`<button class="btn sm" type="button" onClick=${() => onUse(value)}>Use as balance</button>`}
  </span>`;
}

const titleCase = t => String(t || '').replace(/[_-]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

// Everything fetched from the bank for a linked item, read-only. `onUse(field, value)` adds "Use" buttons
// that copy a value into an editable field elsewhere (the Emergency details).
export function BankInfo({ item, onUse, current = {} }) {
  useBank();
  if (!item?.link) return null;
  const b = bankFor(item);
  if (!b) return html`<span class="small muted">Linked · bank details not loaded yet</span>`;
  const lastFour = b.mask ? `···${b.mask}` : '';
  const rows = [
    ['Institution', b.institution, 'institution'],
    ['Account', b.official && b.official !== b.name ? `${b.name} (${b.official})` : b.name],
    ['Last four digits', lastFour, 'accountNumber'],
    ['Type', [titleCase(b.type), titleCase(b.subtype)].filter(Boolean).join(' · ')],
    ['Available', b.available != null && b.available !== b.current ? money(b.available, true) : ''],
    ['Credit limit', b.limit ? money(b.limit, true) : ''],
    ['Fetched', stamp(b.asOf)]
  ].filter(r => r[1]);
  return html`<div class="stack" style="gap:4px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--surface-2, var(--surface))">
    <div class="small muted">From your bank (read-only)</div>
    ${rows.map(([label, value, field]) => html`<div class="row small" style="justify-content:space-between;gap:8px">
      <span><span class="muted">${label}:</span> ${value}</span>
      ${onUse && field ? (current[field] === value ? html`<span class="badge pos">In use</span>` : html`<button class="btn sm ghost" type="button" onClick=${() => onUse(field, value)}>Use this</button>`) : null}
    </div>`)}
  </div>`;
}

// Plan accounts/debts that can take a bank balance (share accounts are priced in units, so they are left out).
const targets = plan => [
  ...plan.accounts.filter(a => !a.unitId).map(a => ({ id: a.id, label: a.name, coll: 'accounts' })),
  ...plan.debts.map(d => ({ id: d.id, label: `${d.name} (loan)`, coll: 'debts' }))
];
const linkedTo = (plan, bankId) => [...plan.accounts, ...plan.debts].find(x => x.link?.ref === bankId)?.id || '';

function setLink(bankId, itemId) {
  store.update(p => {
    for (const x of [...p.accounts, ...p.debts]) if (x.link?.ref === bankId) delete x.link;
    const t = [...p.accounts, ...p.debts].find(x => x.id === itemId);
    if (t) t.link = { ref: bankId };
  });
}

// Linked balances as plan values: loans and cards are positive amounts owed.
export function linkedBalances(plan, accounts) {
  const out = {};
  for (const bank of accounts || []) {
    const item = [...plan.accounts, ...plan.debts].find(x => x.link?.ref === bank.id);
    if (item && bank.current != null) out[item.id] = Math.round(bank.current * 100) / 100;
  }
  return out;
}

export function BankCard() {
  const s = useSync();
  const bank = useBank();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  if (s.status === 'unavailable' || s.status === 'signedout') return null;
  const plan = store.plan;
  const run = async fn => { setBusy(true); setMsg(''); try { await fn(); } catch (e) { setMsg(e.message); } finally { setBusy(false); } };
  const groups = {};
  for (const a of bank.accounts || []) (groups[a.institution] ||= { item: a.item, needsLogin: a.needsLogin, list: [] }).list.push(a);
  return html`<div class="card">
    <div class="card-head"><h3>Linked banks</h3>${bank.env === 'sandbox' ? html`<span class="badge warn">Test mode — fake banks</span>` : null}</div>
    <div class="card-pad stack" style="gap:12px">
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn sm primary" disabled=${busy} onClick=${() => run(() => connectBank())}>Connect a bank</button>
        ${bank.accounts?.length ? html`<button class="btn sm" disabled=${busy} onClick=${() => run(async () => { const errs = await refreshBank(); const n = Object.keys(errs).length; toast(n ? `${n} bank(s) need attention` : 'Balances refreshed'); })}>Refresh balances</button>` : null}
        ${msg ? html`<span class="small" style="color:var(--neg)">${msg}</span>` : null}
      </div>
      ${Object.entries(groups).map(([inst, g]) => html`<div class="stack" style="gap:6px">
        <div class="row" style="justify-content:space-between"><strong>${inst}</strong>
          <span class="row" style="gap:6px">${g.needsLogin ? html`<button class="btn sm" onClick=${() => run(() => connectBank(g.item))}>Sign in again</button>` : null}
          <button class="btn sm ghost" onClick=${() => { if (confirm(`Disconnect ${inst}?`)) run(() => removeItem(g.item)); }}>Disconnect</button></span></div>
        ${g.list.map(a => html`<div class="row small" style="justify-content:space-between;gap:8px;flex-wrap:wrap">
          <span>${a.name}${a.mask ? ` ···${a.mask}` : ''} · ${a.current == null ? '—' : money(a.current)}</span>
          <select aria-label=${`Plan item for ${a.name}`} value=${linkedTo(plan, a.id)} onChange=${e => setLink(a.id, e.target.value)}>
            <option value="">Not used in the plan</option>
            ${targets(plan).map(t => html`<option value=${t.id}>${t.label}</option>`)}
          </select>
        </div>`)}
      </div>`)}
      ${bank.accounts && !bank.accounts.length ? html`<span class="small muted">No banks connected yet.</span>` : null}
      <span class="small muted">Balances never change your plan by themselves — use a check-in to review and apply them.</span>
    </div>
  </div>`;
}
