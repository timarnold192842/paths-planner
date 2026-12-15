import { useEffect, useState } from 'preact/hooks';
import { html, money, cls } from './h.js';
import { store } from '../store.js';
import { sync, useSync, serverApi } from '../sync.js';
import { emptyDetails } from '../engine/emergency.js';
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
const setCache = patch => { cache = { ...cache, ...patch }; for (const fn of listeners) fn(); applyAuto(); };

export const cacheAccounts = () => cache.accounts;

export async function loadBank() {
  try {
    const res = await serverApi('/api/bank/accounts');
    if (res.status === 200) setCache({ accounts: res.body.accounts, env: res.body.env });
  } catch { /* offline: keep what we have */ }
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

const LINK_KEY = 'paths.plaid.link';

// Breadcrumbs of the connection steps, kept on the server so a failed connection can be diagnosed.
const blog = (event, detail) => { serverApi('/api/bank/log', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event, detail }) }).catch(() => {}); };

function openLink(Plaid, { token, itemId, receivedRedirectUri }) {
  return new Promise((resolve, reject) => {
    const handler = Plaid.create({
      token,
      receivedRedirectUri,
      onEvent: (name, meta) => blog('link-event', `${name} ${meta?.institution_name || ''} ${meta?.error_code || ''} ${meta?.view_name || ''}`),
      onSuccess: async (publicToken, meta) => {
        blog('onSuccess', meta?.institution?.name);
        try { localStorage.removeItem(LINK_KEY); } catch { /* ignore */ }
        if (itemId) { await refreshBank(); return resolve(); }
        const ex = await serverApi('/api/bank/exchange', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ publicToken, institution: meta.institution?.name }) });
        if (ex.status !== 200) return reject(new Error(ex.body?.error || 'Could not save the connection'));
        setCache({ accounts: ex.body.accounts });
        toast(`Connected ${meta.institution?.name || 'your bank'}. Fetching balances — some banks take up to a minute…`, 'ok', 12000);
        const got = await serverApi(`/api/bank/items/${ex.body.itemId}/refresh`, { method: 'POST' });
        if (got.status === 200) setCache({ accounts: got.body.accounts });
        if (got.body?.error) return reject(new Error(`Connected, but the balances could not be fetched: ${got.body.error}`));
        toast('Balances are in', 'ok');
        resolve();
      },
      onExit: (err, meta) => {
        blog('onExit', `${err ? `${err.error_code} ${err.error_message}` : 'no error'} status=${meta?.status || ''}`); try { localStorage.removeItem(LINK_KEY); } catch { /* ignore */ } err ? reject(new Error(err.display_message || err.error_message || 'The bank connection did not finish')) : resolve(); }
    });
    handler.open();
  });
}

export async function connectBank(itemId) {
  const lt = await serverApi('/api/bank/link-token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ itemId }) });
  if (lt.status !== 200) throw new Error(lt.body?.error || 'Could not start the bank connection');
  // Kept so the page can pick the connection back up after an OAuth bank sends you back here.
  try { localStorage.setItem(LINK_KEY, JSON.stringify({ token: lt.body.linkToken, itemId: itemId || null })); } catch { /* ignore */ }
  return openLink(await loadPlaid(), { token: lt.body.linkToken, itemId });
}

// Back from an OAuth bank: reopen Link where it left off and finish saving the connection.
export async function resumeOAuth() {
  if (!/[?&]oauth_state_id=/.test(location.search)) return;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(LINK_KEY) || 'null'); } catch { /* ignore */ }
  const returned = location.href;
  blog('oauth-return', location.search.slice(0, 60));
  history.replaceState(null, '', `${location.pathname}${location.hash}`);
  if (!saved?.token) return toast('The bank sent you back, but the connection could not be resumed. Try Connect a bank again.', 'err', 9000);
  try { await openLink(await loadPlaid(), { token: saved.token, itemId: saved.itemId, receivedRedirectUri: returned }); } catch (e) { toast(e.message, 'err', 9000); }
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

// A plan item can be fed by several bank accounts (two checking accounts for "Cash", a brokerage plus its
// BrokerageLink). `link.refs` holds their ids; older plans have a single `link.ref`.
export const linkRefs = item => (item?.link ? (Array.isArray(item.link.refs) ? item.link.refs : item.link.ref ? [item.link.ref] : []) : []);
export const banksFor = item => linkRefs(item).map(id => (cache.accounts || []).find(b => b.id === id)).filter(Boolean);
const allLoaded = (item, banks) => banks.length > 0 && banks.length === linkRefs(item).length;
const cents = n => Math.round(n * 100) / 100;
// Total balance across the linked accounts (null while none has one).
const sumCurrent = banks => { const v = banks.filter(b => b.current != null); return v.length ? cents(v.reduce((t, b) => t + b.current, 0)) : null; };
const joinInstitutions = banks => [...new Set(banks.map(b => b.institution).filter(Boolean))].join(', ');
const joinLastFour = banks => banks.map(b => (b.mask ? `···${b.mask}` : '')).filter(Boolean).join(', ');
const stamp = ms => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

// "Linked" tag text and tooltip for a plan account or loan.
export function linkTag(item) {
  const refs = linkRefs(item);
  if (!refs.length) return null;
  const banks = banksFor(item);
  const names = banks.map(b => `${b.institution} · ${b.name}${b.mask ? ` ···${b.mask}` : ''}`);
  return { text: refs.length > 1 ? `Linked ×${refs.length}` : 'Linked', cls: 'pos', title: names.length ? `Linked to ${names.join('; ')}` : 'Linked to a bank account' };
}

// Bank balance (summed over the linked accounts), when it was fetched, and a button to copy it into the plan's own balance.
export function BankLine({ item, onUse }) {
  useBank();
  const refs = linkRefs(item);
  if (!refs.length) return null;
  const banks = banksFor(item);
  const auto = !!item.link.auto;
  const toggle = html`<label class="check small"><input type="checkbox" checked=${auto} onChange=${e => setAutoBalance(item.id, e.target.checked)} /> Always use the bank balance</label>`;
  const value = sumCurrent(banks);
  if (!allLoaded(item, banks) || value == null) return html`<span class="small muted">Linked · bank balance not loaded yet</span>`;
  const oldest = Math.min(...banks.map(b => b.asOf || Infinity));
  const same = Math.abs((Number(item.balance) || 0) - value) < 0.005;
  return html`<span class="small" style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap">
    <span>Bank: <strong>${money(value, true)}</strong>${banks.length > 1 ? ` (${banks.length} accounts added together)` : ''} · as of ${stamp(oldest)}</span>
    ${same ? html`<span class="badge pos">Matches</span>` : auto ? html`<span class="badge warn">Updating…</span>` : html`<button class="btn sm" type="button" onClick=${() => onUse(value)}>Use as balance</button>`}
    ${toggle}
  </span>`;
}

const titleCase = t => String(t || '').replace(/[_-]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

// Everything fetched from the bank for a linked item, read-only. `onUse(field, value)` adds "Use" buttons
// that copy a value into an editable field elsewhere (the Emergency details).
export function BankInfo({ item, onUse, current = {}, auto, onAuto }) {
  useBank();
  if (!linkRefs(item).length) return null;
  const banks = banksFor(item);
  if (!allLoaded(item, banks)) return html`<span class="small muted">Linked · bank details not loaded yet</span>`;
  const one = banks.length === 1 ? banks[0] : null;
  const rows = [
    ['Institution', joinInstitutions(banks), 'institution'],
    ...(one ? [['Account', one.official && one.official !== one.name ? `${one.name} (${one.official})` : one.name]] : []),
    [banks.length > 1 ? 'Last four digits (each)' : 'Last four digits', joinLastFour(banks), 'accountNumber'],
    ...(one ? [
      ['Type', [titleCase(one.type), titleCase(one.subtype)].filter(Boolean).join(' · ')],
      ['Available', one.available != null && one.available !== one.current ? money(one.available, true) : ''],
      ['Credit limit', one.limit ? money(one.limit, true) : '']
    ] : []),
    ['Fetched', stamp(Math.min(...banks.map(b => b.asOf || Infinity)))]
  ].filter(r => r[1]);
  return html`<div class="stack" style="gap:4px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--surface-2, var(--surface))">
    <div class="small muted">From your bank (read-only)</div>
    ${banks.length > 1 ? banks.map(b => html`<div class="small" key=${b.id}>${shortName(b.name)}${b.mask ? ` ···${b.mask}` : ''} · ${kindLabel(b)} · <strong>${b.current == null ? '—' : money(b.current, true)}</strong></div>`) : null}
    ${rows.map(([label, value, field]) => html`<div class="row small" style="justify-content:space-between;gap:8px">
      <span><span class="muted">${label}:</span> ${value}</span>
      ${onUse && field ? html`<span class="row" style="gap:8px">
        ${auto?.[field] ? null : current[field] === value ? html`<span class="badge pos">In use</span>` : html`<button class="btn sm ghost" type="button" onClick=${() => onUse(field, value)}>Use this</button>`}
        ${onAuto ? html`<label class="check small"><input type="checkbox" checked=${!!auto?.[field]} onChange=${e => onAuto(field, e.target.checked)} /> Always use</label>` : null}
      </span>` : null}
    </div>`)}
  </div>`;
}

const FIELD_FLAG = { institution: 'autoInstitution', accountNumber: 'autoLastFour' };
const bankValue = (banks, field) => field === 'institution' ? joinInstitutions(banks) : joinLastFour(banks);
const planItems = plan => [...plan.accounts.filter(a => !a.unitId), ...plan.debts];

// Brings every item set to "always use" in line with the latest bank data. Not an undo step: it is
// re-applied on the next sync anyway.
export function applyAuto() {
  const accounts = cache.accounts;
  if (!accounts || !accounts.length) return;
  const plan = store.plan;
  const balances = [];
  for (const item of planItems(plan)) {
    if (!item.link?.auto) continue;
    const banks = banksFor(item);
    const v = allLoaded(item, banks) ? sumCurrent(banks) : null;
    if (v != null && v !== item.balance) balances.push([item.id, v]);
  }
  const fields = [];
  for (const [id, d] of Object.entries(plan.emergency?.items || {})) {
    const item = planItems(plan).find(x => x.id === id);
    const banks = item ? banksFor(item) : [];
    if (!allLoaded(item, banks)) continue;
    for (const [field, flag] of Object.entries(FIELD_FLAG)) {
      const v = bankValue(banks, field);
      if (d[flag] && v && d[field] !== v) fields.push([id, field, v]);
    }
  }
  if (!balances.length && !fields.length) return;
  store.update(p => {
    for (const [id, v] of balances) { const x = planItems(p).find(i => i.id === id); if (x) x.balance = v; }
    for (const [id, field, v] of fields) { if (p.emergency.items[id]) p.emergency.items[id][field] = v; }
  }, { skipHistory: true });
}

export function setAutoBalance(itemId, on) {
  store.update(p => { const x = [...p.accounts, ...p.debts].find(i => i.id === itemId); if (x?.link) { if (on) x.link.auto = true; else delete x.link.auto; } }, { skipHistory: true });
  if (on) applyAuto();
}

export function setAutoField(itemId, field, on) {
  const flag = FIELD_FLAG[field];
  store.update(p => { p.emergency.items[itemId] = { ...emptyDetails(), ...(p.emergency.items[itemId] || {}), [flag]: on }; });
  if (on) applyAuto();
}

// Loads bank data when the app opens and again when you come back to it, then applies "always use" items.
export function startBank() {
  let last = 0;
  const load = () => { if (Date.now() - last > 60000 && ['synced', 'saving'].includes(sync.state.status)) { last = Date.now(); loadBank(); } };
  sync.subscribe(load);
  if (['synced', 'saving'].includes(sync.state.status)) resumeOAuth();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
  load();
}

// Plan accounts/debts that can take a bank balance (share accounts are priced in units, so they are left out).
const targets = plan => [
  ...plan.accounts.filter(a => !a.unitId).map(a => ({ id: a.id, label: a.name, balance: a.balance, coll: 'accounts' })),
  ...plan.debts.map(d => ({ id: d.id, label: `${d.name} (loan)`, balance: d.balance, coll: 'debts' }))
];
const linkedTo = (plan, bankId) => [...plan.accounts, ...plan.debts].find(x => linkRefs(x).includes(bankId))?.id || '';

const withRefs = (x, refs) => {
  if (!refs.length) { delete x.link; return; }
  x.link = { ...(x.link || {}), refs };
  delete x.link.ref;
};

// A bank account feeds one plan item; a plan item can be fed by several bank accounts.
function setLink(bankId, itemId) {
  store.update(p => {
    for (const x of [...p.accounts, ...p.debts]) if (linkRefs(x).includes(bankId)) withRefs(x, linkRefs(x).filter(r => r !== bankId));
    const t = [...p.accounts, ...p.debts].find(x => x.id === itemId);
    if (t) withRefs(t, [...linkRefs(t), bankId]);
  });
}

// Linked balances as plan values (several bank accounts on one item are added together): loans and cards are positive amounts owed.
export function linkedBalances(plan, accounts) {
  const out = {};
  const byId = Object.fromEntries((accounts || []).map(b => [b.id, b]));
  for (const item of [...plan.accounts, ...plan.debts]) {
    const banks = linkRefs(item).map(id => byId[id]).filter(Boolean);
    const v = allLoaded(item, banks) ? sumCurrent(banks) : null;
    if (v != null) out[item.id] = v;
  }
  return out;
}

// Vanguard-style names end with the owner and a masked number (", Name-*******45-02); drop that part, keep the rest as a tooltip.
const shortName = n => String(n || '').replace(/,\s[^,]*\*{3,}.*$/, '');
const KIND_LABELS = { hsa: 'HSA', '401k': '401(k)', '403b': '403(b)', ira: 'IRA', roth: 'Roth IRA', '529': '529', cd: 'CD', 'credit card': 'Credit card' };
const kindLabel = a => { const k = String(a.subtype || a.type || '').toLowerCase(); return KIND_LABELS[k] || titleCase(k); };
const ago = ms => {
  const m = Math.round((Date.now() - ms) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

export function BankCard() {
  const s = useSync();
  const bank = useBank();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  if (s.status === 'unavailable' || s.status === 'signedout') return null;
  const plan = store.plan;
  const counts = {};
  for (const x of [...plan.accounts, ...plan.debts]) counts[x.id] = linkRefs(x).length;
  const opts = targets(plan);
  // A new link is far more often to an item with nothing linked yet, so those come first.
  const unlinkedOpts = opts.filter(t => !counts[t.id]);
  const linkedOpts = opts.filter(t => counts[t.id]);
  const optionFor = t => html`<option value=${t.id}>${t.label} · plan ${money(t.balance || 0, true)}${counts[t.id] ? ` · ${counts[t.id]} linked` : ''}</option>`;
  const run = async fn => { setBusy(true); setMsg(''); try { await fn(); } catch (e) { setMsg(e.message); } finally { setBusy(false); } };
  const groups = {};
  for (const a of bank.accounts || []) (groups[a.institution + a.item] ||= { name: a.institution, item: a.item, needsLogin: a.needsLogin, list: [] }).list.push(a);
  const all = bank.accounts || [];
  const matched = all.filter(a => linkedTo(plan, a.id)).length;
  const newest = all.reduce((m, a) => Math.max(m, a.asOf || 0), 0);
  return html`<div class="card">
    <div class="card-head"><h3>Linked banks</h3>${bank.env === 'sandbox' ? html`<span class="badge warn">Test mode — fake banks</span>` : null}
      <div class="row" style="gap:8px;margin-left:auto">
        ${all.length ? html`<button class="btn sm" disabled=${busy} onClick=${() => run(async () => { const errs = await refreshBank(); const n = Object.keys(errs).length; toast(n ? `${n} bank(s) need attention` : 'Balances refreshed'); })}>${busy ? 'Working…' : 'Refresh balances'}</button>` : null}
        <button class="btn sm primary" disabled=${busy} onClick=${() => run(() => connectBank())}>Connect a bank</button>
      </div>
    </div>
    <div class="card-pad stack" style="gap:14px">
      ${msg ? html`<div class="small" style="color:var(--neg)">${msg}</div>` : null}
      ${all.length ? html`<div class="small muted">${all.length} account${all.length === 1 ? '' : 's'} at ${Object.keys(groups).length} bank${Object.keys(groups).length === 1 ? '' : 's'} · ${matched} matched to your plan${newest ? ` · updated ${ago(newest)}` : ''}</div>` : null}
      ${Object.values(groups).map(g => {
        const mine = g.list.filter(a => linkedTo(plan, a.id)).length;
        return html`<details class="bank-group" open>
          <summary>
            <span class="bank-chev" aria-hidden="true">›</span>
            <strong>${g.name}</strong>
            <span class="small muted">${g.list.length} account${g.list.length === 1 ? '' : 's'}${mine ? ` · ${mine} matched` : ''}</span>
            ${g.needsLogin ? html`<span class="badge warn">Sign-in needed</span>` : null}
            <span class="bank-actions">
              ${g.needsLogin ? html`<button class="btn sm" onClick=${e => { e.preventDefault(); run(() => connectBank(g.item)); }}>Sign in again</button>` : null}
              <button class="btn sm ghost" onClick=${e => { e.preventDefault(); if (confirm(`Disconnect ${g.name}? Linked accounts stay in your plan.`)) run(() => removeItem(g.item)); }}>Disconnect</button>
            </span>
          </summary>
          <div class="bank-rows">
            ${g.list.map(a => {
              const linked = linkedTo(plan, a.id);
              return html`<div class=${cls('bank-row', linked && 'matched')} key=${a.id}>
                <div class="bank-name" title=${a.name}>
                  <span class="bank-title">${shortName(a.name)}</span>
                  <span class="small muted">${[a.mask ? `···${a.mask}` : '', kindLabel(a)].filter(Boolean).join(' · ')}</span>
                </div>
                <div class="bank-bal">${a.current == null ? '—' : money(a.current)}</div>
                <select class="bank-match" aria-label=${`Plan item for ${shortName(a.name)}`} value=${linked} onChange=${e => setLink(a.id, e.target.value)}>
                  <option value="">Match to plan item…</option>
                  ${unlinkedOpts.length ? html`<optgroup label="Not linked yet">${unlinkedOpts.map(optionFor)}</optgroup>` : null}
                  ${linkedOpts.length ? html`<optgroup label="Already linked (adds this account to it)">${linkedOpts.map(optionFor)}</optgroup>` : null}
                </select>
              </div>`;
            })}
          </div>
        </details>`;
      })}
      ${bank.accounts && !all.length ? html`<span class="small muted">No banks connected yet. Connect one to bring in balances.</span>` : null}
      <span class="small muted">Several bank accounts can feed one plan item (for example two checking accounts for “Cash”); their balances are added together. Balances only change your plan when you choose: use a check-in, “Use as balance” on an item, or switch on “Always use the bank balance” for it.</span>
    </div>
  </div>`;
}
