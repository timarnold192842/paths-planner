// The list: the whole plan beside the chart, and the only place anything is edited. Amounts,
// dates and on/off are edited in place and the chart follows as you type; a name opens the full
// form in the same panel. While a what-if is being edited, every edit here is recorded as one
// of its changes instead of changing the plan.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { html, money, compact, cls } from './h.js';
import { store, useUI } from '../store.js';
import { describeSchedule, perYear } from '../engine/schedule.js';
import { formatDate, formatMonthYear, parseYMD, toYMD, addDays, addMonths, addYears, todayYMD } from '../engine/dates.js';
import { ACCOUNT_KINDS, newId, clone } from '../engine/model.js';
import { setField, addItem, removeItem, resetItem, effectiveItem, changesFor, enabledBy, findWhatIf } from '../engine/whatif.js';
import { ItemEditor, blankItem, flowDirection } from './editors.js';
import { useSortable, DragHandle, moveItem } from './sortable.js';
import { OutlookSheet } from './outlook.js';
import { linkTag, BankLine } from './bankui.js';
import { describeChange } from './describe.js';
import { parseMoney, formatMoneyInput } from './moneyinput.js';
import { remainingVests, shareFlowCandidates, convertShareFlows, grantTotals } from '../engine/grants.js';

const TABS = [['flows', 'Cash flows', 'Cash flow'], ['accounts', 'Accounts', 'Account'], ['debts', 'Debts', 'Debt'], ['grants', 'Grants', 'Grant'], ['events', 'Events', 'Event'], ['units', 'Prices', 'Price model']];

// A number box that keeps its own text while focused and commits shortly after typing stops.
function LiveNum({ value, onCommit, label, width = 92, suffix, usd, disabled, title }) {
  const show = v => (usd ? formatMoneyInput(v) : v ?? '');
  const [text, setText] = useState(show(value));
  const focused = useRef(false);
  const timer = useRef(0);
  useEffect(() => { if (!focused.current) setText(show(value)); }, [value]);
  const parse = t => (usd ? parseMoney(t) : t === '' ? null : Number.isFinite(Number(t)) ? Number(t) : undefined);
  const commit = t => { const n = parse(t); if (n !== undefined) { onCommit(n); return n; } return undefined; };
  const mag = Math.abs(Number(value) || 0);
  const step = mag >= 10000 ? 500 : mag >= 1000 ? 50 : mag >= 100 ? 10 : mag >= 10 ? 1 : 0.25;
  // Dollar amounts show as "$1,234" at rest and as a plain number while typing; either is accepted.
  const keys = e => {
    if (e.key === 'Enter') { clearTimeout(timer.current); commit(e.target.value); e.target.blur(); return; }
    if (!usd || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const cur = parseMoney(e.target.value);
    const next = Math.round(((typeof cur === 'number' ? cur : 0) + (e.key === 'ArrowUp' ? step : -step)) * 100) / 100;
    setText(String(next));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => commit(String(next)), 250);
  };
  return html`<label class="live-num">
    <input type=${usd ? 'text' : 'number'} inputmode="decimal" step=${usd ? undefined : step} value=${text} aria-label=${label} style=${`width:${usd ? width + 20 : width}px`} autocomplete="off" disabled=${disabled} title=${title}
      onFocus=${e => { focused.current = true; if (usd) { setText(value == null ? '' : String(value)); const el = e.target; setTimeout(() => el.select?.(), 0); } }}
      onBlur=${e => { focused.current = false; clearTimeout(timer.current); const n = commit(e.target.value); setText(show(n === undefined ? value : n)); }}
      onInput=${e => { const t = e.target.value; setText(t); clearTimeout(timer.current); timer.current = setTimeout(() => commit(t), 250); }}
      onKeyDown=${keys} />
    ${suffix ? html`<span class="suffix">${suffix}</span>` : null}
  </label>`;
}

const NUDGE = [['y', -1, '−1y'], ['m', -1, '−1mo'], ['w', -1, '−1w'], ['w', 1, '+1w'], ['m', 1, '+1mo'], ['y', 1, '+1y']];
const shift = (ymd, unit, n) => { const d = parseYMD(ymd); return toYMD(unit === 'y' ? addYears(d, n) : unit === 'm' ? addMonths(d, n) : addDays(d, 7 * n)); };

// A date box with ± week / month / year nudges and "Today" underneath.
function LiveDate({ value, onCommit, label }) {
  return html`<span class="date-field">
    <input type="date" class="live-date" value=${value || ''} aria-label=${label} onChange=${e => onCommit(e.target.value || undefined)} />
    <span class="nudges xs" role="group" aria-label=${`Move ${label}`}>
      ${NUDGE.map(([u, n, l], i) => html`${i === 3 ? html`<button type="button" class="today" disabled=${value === todayYMD()} title=${`${label}: set to today`} onClick=${() => onCommit(todayYMD())}>Today</button>` : null}<button type="button" disabled=${!value} title=${`${label}: ${n < 0 ? 'earlier' : 'later'} by a ${{ y: 'year', m: 'month', w: 'week' }[u]}`} onClick=${() => onCommit(shift(value, u, n))}>${l}</button>`)}
    </span>
  </span>`;
}

function Switch({ on, onChange, label }) {
  return html`<button type="button" role="switch" aria-checked=${on} aria-label=${label} class=${cls('switch', on && 'on')} onClick=${e => { e.stopPropagation(); onChange(!on); }}><span></span></button>`;
}

const EVENT_KIND = { sell: 'Sale', buy: 'Purchase', payoff: 'Payoff', liquidate: 'Share sale' };

const MIN_W = 320;
const maxWidth = () => Math.max(MIN_W, Math.min(900, Math.round(window.innerWidth * 0.7)));
const clampWidth = v => Math.max(MIN_W, Math.min(maxWidth(), Math.round(v)));

// A drag handle on the panel's left edge; the width is remembered. Double-click restores the default.
function PanelResizer({ width, setWidth }) {
  const start = e => {
    if (e.button) return;
    e.preventDefault();
    const panel = e.currentTarget.parentElement;
    const startX = e.clientX;
    const startW = panel.getBoundingClientRect().width;
    document.body.classList.add('resizing-panel');
    const move = ev => setWidth(clampWidth(startW + startX - ev.clientX));
    const stop = () => {
      document.body.classList.remove('resizing-panel');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };
  const key = e => {
    const step = e.shiftKey ? 80 : 20;
    const cur = width || e.currentTarget.parentElement.getBoundingClientRect().width;
    if (e.key === 'ArrowLeft') setWidth(clampWidth(cur + step));
    else if (e.key === 'ArrowRight') setWidth(clampWidth(cur - step));
    else return;
    e.preventDefault();
  };
  return html`<div class="ep-resizer" role="separator" aria-orientation="vertical" tabindex="0" aria-label="Resize the list (drag, or use the left and right arrow keys)" title="Drag to resize · double-click to reset"
    onPointerDown=${start} onKeyDown=${key} onDblClick=${() => setWidth(null)}></div>`;
}

export function EditPanel({ whatIfId, onDone, open, onOpen: openRaw, onClose }) {
  // The list unmounts while a form is open; remember where it was scrolled so "‹ List" lands in the same place.
  const listRef = useRef(null);
  const savedScroll = useRef(0);
  const onOpen = target => {
    if (target && listRef.current) savedScroll.current = listRef.current.scrollTop;
    openRaw(target);
  };
  useLayoutEffect(() => {
    if (!open && listRef.current) listRef.current.scrollTop = savedScroll.current;
  }, [!open]);
  const plan = store.plan;
  const w = findWhatIf(plan, whatIfId);
  const [tab, setTab] = useUI('panelTab', 'flows');
  const [q, setQ] = useState('');
  const [more, setMore] = useState(null); // id of the row showing more fields
  const [collapsed, setCollapsed] = useUI('panelCollapsed', {});
  const [hideOff, setHideOff] = useUI('panelHideOff', false);
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [outlooks, setOutlooks] = useState(false);
  const [storedWidth, setWidth] = useUI('panelWidth', null);
  const width = storedWidth ? clampWidth(storedWidth) : null;
  useEffect(() => { setOnlyChanged(false); }, [w?.id]);

  const changed = useMemo(() => new Set((w?.changes || []).map(c => c.id)), [w]);
  const eff = item => effectiveItem(item, w);
  const edit = (coll, id, path, value) => store.update(p => { setField(p, w?.id, coll, id, path, value); }, { coalesce: `${w?.id || ''}:${id}.${path}` });
  const name = id => plan.accounts.find(a => a.id === id)?.name || plan.debts.find(d => d.id === id)?.name || '—';
  const cashId = plan.settings.primaryCashId;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  // How many switched-on cash flows stop when each asset is sold, and which loans a sale pays off.
  const tied = useMemo(() => {
    const flows = new Map();
    const loans = new Map();
    for (const f of plan.flows) { const e = effectiveItem(f, w); if (e.whileOwned && e.enabled !== false) flows.set(e.whileOwned, (flows.get(e.whileOwned) || 0) + 1); }
    for (const d of plan.debts) { const e = effectiveItem(d, w); if (e.securedBy && e.enabled !== false) loans.set(e.securedBy, (loans.get(e.securedBy) || 0) + 1); }
    return { flows, loans };
  }, [plan, w]);
  // Value of each stock account's grants: vested (shares + options at price − strike) and still to vest.
  const grantsBy = useMemo(() => new Map(grantTotals(plan, plan.grants.map(g => effectiveItem(g, w))).filter(t => t.grants).map(t => [t.account.id, t])), [plan, w]);
  const shown = item => {
    const e = eff(item);
    if (q && !(e.name || e.type || '').toLowerCase().includes(q.toLowerCase())) return false;
    if (onlyChanged && !changed.has(item.id)) return false;
    return !(hideOff && e.enabled === false && !changed.has(item.id));
  };
  const count = coll => plan[coll].filter(x => changed.has(x.id)).length;

  // ---- reordering and folding ----
  const GROUPING = {
    accounts: { groupOf: a => a.kind },
    flows: { groupOf: f => f.group || '', setGroup: (f, g) => { if (g) f.group = g; else delete f.group; } }
  };
  const reorder = (id, target) => store.update(p => { p[tab] = moveItem(p[tab], id, target, GROUPING[tab] || {}); });
  const sortable = useSortable({ onMove: reorder, canDrop: (id, group) => tab !== 'accounts' || plan.accounts.find(a => a.id === id)?.kind === group });
  const canSort = !q && !onlyChanged;
  const isOpen = key => q || onlyChanged || !collapsed[`${tab}:${key}`];
  const groupHead = (key, label, n, right) => html`<button type="button" class=${cls('pgroup', sortable.headerClass(key))} data-sort-header=${key} aria-expanded=${!!isOpen(key)}
      onClick=${() => setCollapsed({ ...collapsed, [`${tab}:${key}`]: !collapsed[`${tab}:${key}`] })}>
      <span class="chev">${isOpen(key) ? '▾' : '▸'}</span>${label}<span class="faint">${right || n}</span>
    </button>`;

  // Same behavior as the buttons in the full form: inside a what-if, a plan item is only switched off.
  const remove = (coll, item, e) => {
    const onlyOff = w && item.madeFor !== w.id && coll !== 'units';
    if (!onlyOff && !confirm(`Delete "${e.name || e.type || 'this item'}"? You can undo this.`)) return;
    store.update(p => { removeItem(p, w?.id, coll, item.id); });
    setMore(null);
  };
  // The copy goes right after the original.
  const duplicate = (coll, item, e) => {
    const copy = { ...clone(e), id: newId(coll.slice(0, 4)), name: `${e.name || e.type} (copy)` };
    delete copy.madeFor;
    store.update(p => {
      addItem(p, w?.id, coll, copy);
      const list = p[coll];
      const added = list.pop();
      list.splice(list.findIndex(x => x.id === item.id) + 1, 0, added);
    });
    setMore(copy.id);
  };

  // One row. `build(e)` gets the item as it looks here (plan, or plan + this what-if) and returns
  // the inline fields, a summary line, tags, and the extra fields shown under "⋯".
  const row = (coll, item, group, siblings, build) => {
    const e = eff(item);
    const { fields, meta, tags = [], extra, wide } = build(e);
    const off = e.enabled === false;
    const isChanged = changed.has(item.id);
    const mine = !!w && item.madeFor === w.id;
    const others = item.enabled === false ? enabledBy(plan, item.id, w?.id) : [];
    const label = e.name || e.type;
    return html`<div class=${cls('prow', off && 'off', isChanged && 'changed', wide && 'wide', canSort && sortable.rowClass(item.id))} style=${isChanged ? `--wi:${w.color}` : ''} data-sort-id=${item.id} data-sort-group=${group} key=${item.id}>
      <div class="prow-lead">
        ${canSort ? html`<${DragHandle} label=${label} onPointerDown=${sortable.start(item.id, group)} onKeyMove=${dir => {
          const k = siblings.indexOf(item.id) + dir;
          if (k < 0 || k >= siblings.length) return;
          reorder(item.id, { id: siblings[k], pos: dir < 0 ? 'before' : 'after', group });
          requestAnimationFrame(() => document.querySelector(`[data-sort-id="${item.id}"] .drag-handle`)?.focus());
        }} />` : null}
        ${coll !== 'units' ? html`<${Switch} on=${!off} label=${`${off ? 'Switch on' : 'Switch off'} ${label}`} onChange=${v => edit(coll, item.id, 'enabled', v)} />` : null}
      </div>
      <button type="button" class="prow-name" title="Open all options" onClick=${() => onOpen({ coll, id: item.id })}>${label}</button>
      <div class="prow-fields">${fields}
        <button type="button" class=${cls('more-btn', more === item.id && 'on')} aria-expanded=${more === item.id} aria-label="More fields" title="More fields" onClick=${() => setMore(more === item.id ? null : item.id)}>⋯</button>
      </div>
      <div class="prow-meta">${meta}</div>
      ${tags.length || mine || others.length || isChanged ? html`<div class="prow-tags">${tags.map(t => html`<span class=${cls('badge', t.cls)} title=${t.title}>${t.text}</span>`)}${
        mine ? html`<span class="badge wi">Only in this what-if</span>`
        : others.length ? html`<span class="badge" title="Off in your plan; a what-if switches it on">Only in ${others.map(x => x.name).join(', ')}</span>`
        : isChanged ? html`<span class="badge wi" title=${changesFor(w, item.id).map(c => describeChange(plan, c).text).join('\n')}>Changed here</span><button type="button" class="linkish reset" title="Go back to the plan's values" onClick=${() => store.update(p => { resetItem(p, w.id, item.id); })}>reset</button>` : null}</div>` : null}
      ${more === item.id ? html`<div class="prow-more">${extra}
        <span class="prow-actions">
          <button type="button" class="btn sm" onClick=${() => duplicate(coll, item, e)}>Duplicate</button>
          <button type="button" class="btn sm danger" onClick=${() => remove(coll, item, e)}>Delete</button>
          <button type="button" class="btn sm all-opts" onClick=${() => onOpen({ coll, id: item.id })}>All options ›</button>
        </span>
      </div>` : null}
    </div>`;
  };

  const flowRow = (f, group, siblings) => row('flows', f, group, siblings, e => {
    const dir = flowDirection(e);
    const unit = plan.units.find(u => u.id === e.unitId);
    const yearly = (Number(e.amount) || 0) * perYear(e.schedule) * (unit ? unit.price : 1);
    const once = e.schedule?.freq === 'once';
    const from = (e.from || []).map(name);
    const route = dir === 'income' ? `→ ${name(e.to)}`
      : dir === 'transfer' ? `${from.join(', then ') || name(cashId)} → ${name(e.to)}`
      : `from ${from.length ? from.join(', then ') : name(cashId)}${from.length && e.from.at(-1) !== cashId ? `, then ${name(cashId)}` : ''}`;
    return {
      fields: html`<span class=${cls('sign', dir === 'income' ? 'pos' : '')}>${dir === 'income' ? '+' : dir === 'expense' ? '−' : '⇄'}</span><${LiveNum} value=${e.amount} label=${`${e.name} amount`} usd=${!unit} suffix=${unit ? unit.symbol : null} onCommit=${v => edit('flows', f.id, 'amount', v ?? 0)} />`,
      meta: `${describeSchedule(e.schedule)}${!once && e.schedule?.end ? ` until ${formatDate(e.schedule.end)}` : ''}${e.growth ? ` · ${e.growth > 0 ? '+' : ''}${e.growth}%/yr` : ''}${yearly && !once ? ` · ${compact(yearly)}/yr` : ''} · ${route}`,
      tags: [
        e.whileOwned && { text: `While I own ${name(e.whileOwned)}`, cls: 'blue', title: `Stops on the day ${name(e.whileOwned)} is sold` },
        e.pay && dir === 'income' && { text: 'Paycheck', title: 'Gross pay; taxes and deductions are withheld' },
        (e.steps || []).length && { text: `Changes ×${e.steps.length}`, title: 'The amount changes on set dates' },
        e.qualified && { text: e.qualified === 'education' ? '529-qualified' : 'HSA-qualified' },
        e.taxed && { text: 'Taxed' }
      ].filter(Boolean),
      extra: html`<label><span class="pm-l">${once ? 'Date' : 'Starts'}</span><${LiveDate} value=${e.schedule?.start} label="Start date" onCommit=${v => v && edit('flows', f.id, 'schedule.start', v)} /></label>
        ${!once ? html`<label><span class="pm-l">Ends</span><${LiveDate} value=${e.schedule?.end} label="End date" onCommit=${v => edit('flows', f.id, 'schedule.end', v)} /></label>` : null}
        ${!once ? html`<label><span class="pm-l">Grows</span><${LiveNum} value=${e.growth} width=${70} suffix="%/yr" label="Growth per year" onCommit=${v => edit('flows', f.id, 'growth', v ?? 0)} /></label>` : null}`
    };
  });

  let body = [];
  if (tab === 'flows') {
    body = [...plan.groups, { id: '', name: 'Ungrouped' }].map(g => {
      const items = plan.flows.filter(f => (f.group || '') === g.id && shown(f));
      if (!items.length && !(sortable.dragging && g.id)) return null;
      const ids = items.map(f => f.id);
      const yearly = items.reduce((sum, f) => {
        const e = eff(f);
        if (e.enabled === false) return sum;
        const dir = flowDirection(e);
        const v = (Number(e.amount) || 0) * perYear(e.schedule) * (plan.units.find(u => u.id === e.unitId)?.price || 1);
        return sum + (dir === 'income' ? v : dir === 'expense' ? -v : 0);
      }, 0);
      const total = Math.abs(yearly) >= 1 ? ` · ${yearly > 0 ? '+' : '−'}${compact(Math.abs(yearly))}/yr` : '';
      return html`<div key=${g.id || 'none'}>${groupHead(g.id, g.name, items.length, `${items.length}${total}`)}${isOpen(g.id) ? items.map(f => flowRow(f, g.id, ids)) : null}</div>`;
    }).filter(Boolean);
  } else if (tab === 'accounts') {
    body = ACCOUNT_KINDS.map(k => {
      const items = plan.accounts.filter(a => a.kind === k.id && shown(a));
      if (!items.length) return null;
      const ids = items.map(a => a.id);
      const total = items.reduce((s, a) => { const e = eff(a); return s + (e.enabled === false ? 0 : (e.balance || 0) * (plan.units.find(u => u.id === e.unitId)?.price || 1)); }, 0);
      return html`<div key=${k.id}>${groupHead(k.id, k.label, items.length, compact(total))}${isOpen(k.id) ? items.map(a => row('accounts', a, k.id, ids, e => {
        const unit = plan.units.find(u => u.id === e.unitId);
        return {
          fields: html`<${LiveNum} value=${e.balance} label=${`${e.name} balance`} suffix=${unit ? unit.symbol : null} usd=${!unit} disabled=${!!e.link?.auto && !unit} title=${e.link?.auto && !unit ? 'Following your bank — turn off “Always use the bank balance” to type a value' : undefined} onCommit=${v => edit('accounts', a.id, 'balance', v ?? 0)} />`,
          meta: `${e.growth ? `${e.growth}%/yr` : 'no growth'}${unit ? ` · ${money(e.balance * unit.price)} at ${money(unit.price, true)}` : ''}${e.costBasis != null && e.costBasis !== '' ? ` · basis ${compact(e.costBasis)}` : ''}${e.ownedFrom ? ` · from ${formatDate(e.ownedFrom)}` : ''}`,
          tags: [
            linkTag(e),
            a.id === cashId && { text: 'Primary cash', cls: 'blue', title: 'Pays anything not covered elsewhere; the only account that can go negative' },
            e.primaryResidence && { text: 'Home' },
            grantsBy.get(a.id) && { text: `${plural(grantsBy.get(a.id).grants, 'grant')} · ${money(grantsBy.get(a.id).vested)} vested · ${money(grantsBy.get(a.id).unvested)} to vest`, cls: 'blue', title: 'Shares plus vested options (price − strike), and what is still to vest, from the Grants tab. The balance above is only the shares you hold.' },
            tied.flows.get(a.id) && { text: `${plural(tied.flows.get(a.id), 'cash flow')} stop if sold`, title: 'Cash flows marked “stops when I sell” this asset' },
            tied.loans.get(a.id) && { text: `Secures ${plural(tied.loans.get(a.id), 'loan')}`, title: 'Paid off from the proceeds when this asset is sold' }
          ].filter(Boolean),
          extra: html`<label><span class="pm-l">Grows</span><${LiveNum} value=${e.growth} width=${70} suffix="%/yr" label="Growth per year" onCommit=${v => edit('accounts', a.id, 'growth', v ?? 0)} /></label>
            ${e.link && !unit ? html`<${BankLine} item=${e} onUse=${v => edit('accounts', a.id, 'balance', v)} />` : null}`
        };
      })) : null}</div>`;
    }).filter(Boolean);
  } else if (tab === 'debts') {
    const items = plan.debts.filter(shown);
    const ids = items.map(d => d.id);
    body = items.map(d => row('debts', d, '', ids, e => ({
      fields: html`<${LiveNum} value=${e.balance} label=${`${e.name} balance`} usd disabled=${!!e.link?.auto} title=${e.link?.auto ? 'Following your bank — turn off “Always use the bank balance” to type a value' : undefined} onCommit=${v => edit('debts', d.id, 'balance', v ?? 0)} />`,
      meta: `${e.rate || 0}%${(e.rateSteps || []).length ? ` → ${e.rateSteps.map(x => `${x.rate}% from ${formatMonthYear(x.date)}`).join(', ')}` : ''} · ${e.paymentRule && e.paymentRule !== 'fixed' ? { amortize: `paid off over ${e.termMonths || '?'} months`, interestOnly: 'interest only', minimum: `minimum ${e.minPct ?? 1}% (at least ${money(e.payment)})` }[e.paymentRule] : `${money(e.payment)}/mo`}${e.payoffDate ? ` · paid off ${formatMonthYear(e.payoffDate)}` : ''}${e.start ? ` · starts ${formatDate(e.start)}` : ''}${e.proceedsTo ? ` · → ${name(e.proceedsTo)}` : ''}`,
      tags: [
        linkTag(e),
        Number(e.creditLimit) > 0 && { text: `Credit line ${compact(e.creditLimit)}` },
        (plan.settings.safetyNet || []).includes(d.id) && { text: 'Safety net', cls: 'pos', title: 'Drawn automatically when cash would go negative' },
        e.securedBy && { text: `Secured by ${name(e.securedBy)}`, title: `Paid off from the proceeds when ${name(e.securedBy)} is sold` }
      ].filter(Boolean),
      extra: html`<label><span class="pm-l">Rate</span><${LiveNum} value=${e.rate} width=${70} suffix="%" label="Interest rate" onCommit=${v => edit('debts', d.id, 'rate', v ?? 0)} /></label>
        <label><span class="pm-l">Payment</span><${LiveNum} value=${e.payment} width=${84} label="Monthly payment" usd onCommit=${v => edit('debts', d.id, 'payment', v ?? 0)} /></label>
        <label><span class="pm-l">Pay off on</span><${LiveDate} value=${e.payoffDate} label="Payoff date" onCommit=${v => edit('debts', d.id, 'payoffDate', v)} /></label>
        ${e.link ? html`<${BankLine} item=${e} onUse=${v => edit('debts', d.id, 'balance', v)} />` : null}
        ${e.start || e.proceedsTo ? html`<label><span class="pm-l">Starts</span><${LiveDate} value=${e.start} label="Start date" onCommit=${v => edit('debts', d.id, 'start', v)} /></label>` : null}`
    })));
  } else if (tab === 'grants') {
    const items = plan.grants.filter(shown);
    const ids = items.map(x => x.id);
    body = items.map(g => row('grants', g, '', ids, e => {
      const iso = e.type === 'iso';
      const left = remainingVests(e, plan.asOf);
      const word = iso ? 'options' : 'shares';
      return {
        fields: html`<${LiveNum} value=${e.amount} label=${`${e.name} ${word} per vest`} width=${84} suffix=${`${iso ? 'opt' : 'sh'}/vest`} onCommit=${v => edit('grants', g.id, 'amount', v ?? 0)} />`,
        meta: `${iso ? 'ISO' : 'RSU'} · ${e.schedule?.freq === 'monthly' ? 'monthly' : 'quarterly'}${left && left.count ? ` · ${left.count} more, ${left.shares.toLocaleString()} ${word}, to ${formatMonthYear(toYMD(left.last))}` : e.schedule?.start ? '' : ' · fully vested'}${iso ? ` · strike ${money(Number(e.strike) || 0, true)}` : ''}${Number(e.vested) ? ` · ${Number(e.vested).toLocaleString()} ${word} vested` : ''} · ${name(e.accountId)}`,
        tags: [
          iso && (e.exerciseDate ? { text: `Exercise & sell ${formatMonthYear(e.exerciseDate)}`, cls: 'blue', title: 'All vested options are exercised and sold on this date' } : { text: 'Held', title: 'Counted at price − strike, never sold unless a share-sale event draws from it' }),
          iso && (e.taxTiming || plan.settings.tax?.saleTiming) === 'taxTime' && { text: 'Tax at tax time', title: 'The tax is added to the April 15 payment for its tax year' },
          !iso && { text: 'Taxed at vest', title: 'Each vest is wages; taxes are withheld in shares' }
        ].filter(Boolean),
        extra: html`<label><span class="pm-l">A vest</span><${LiveDate} value=${e.schedule?.start} label="A vest date" onCommit=${v => v && edit('grants', g.id, 'schedule.start', v)} /></label>
          <label><span class="pm-l">Last vest</span><${LiveDate} value=${e.schedule?.end} label="Last vest date" onCommit=${v => edit('grants', g.id, 'schedule.end', v)} /></label>
          <label><span class="pm-l">Vested</span><${LiveNum} value=${e.vested} width=${84} label=${`Vested balance (${word})`} onCommit=${v => edit('grants', g.id, 'vested', v ?? 0)} /></label>
          ${iso ? html`<label><span class="pm-l">Strike</span><${LiveNum} value=${e.strike} width=${70} label="Strike price" usd onCommit=${v => edit('grants', g.id, 'strike', v ?? 0)} /></label>
            <label><span class="pm-l">Exercise &amp; sell</span><${LiveDate} value=${e.exerciseDate} label="Exercise and sell on" onCommit=${v => edit('grants', g.id, 'exerciseDate', v)} /></label>` : null}`,
      };
    }));
  } else if (tab === 'events') {
    const items = plan.events.filter(shown);
    const ids = items.map(x => x.id);
    body = items.map(ev => row('events', ev, '', ids, e => {
      const scheduled = e.type === 'liquidate' && e.schedule;
      return {
        fields: scheduled ? html`<span class="small muted">${describeSchedule(e.schedule)}</span>` : html`<${LiveDate} value=${e.date} label=${`${e.name} date`} onCommit=${v => v && edit('events', ev.id, 'date', v)} />`,
        meta: `${EVENT_KIND[e.type] || e.type}${e.assetId ? ` · ${name(e.assetId)}` : ''}${e.debtId ? ` · ${name(e.debtId)}` : ''}${e.price ? ` · ${money(e.price)}` : ''}${e.type === 'liquidate' && e.amount ? ` · ${e.mode === 'percent' ? `${e.amount}%` : e.mode === 'usd' ? money(e.amount) : `${e.amount} shares`}` : ''}`,
        tags: [
          (e.type === 'sell' || e.type === 'liquidate') && (e.taxTiming || plan.settings.tax?.saleTiming) === 'taxTime' && { text: `Tax at tax time${e.taxYearShift ? ` (+${e.taxYearShift}y)` : ''}`, title: 'The tax on this sale is added to the April 15 payment for its tax year' },
          e.type === 'sell' && tied.flows.get(e.assetId) && { text: `Stops ${plural(tied.flows.get(e.assetId), 'cash flow')}`, cls: 'blue', title: 'Cash flows marked “stops when I sell” this asset end on the sale date' },
          e.type === 'sell' && tied.loans.get(e.assetId) && { text: `Pays off ${plural(tied.loans.get(e.assetId), 'loan')}`, title: 'Loans secured by this asset are paid from the proceeds' }
        ].filter(Boolean),
        extra: e.type === 'sell' || e.type === 'buy' ? html`<label><span class="pm-l">Price</span><${LiveNum} value=${e.price} width=${100} label="Price (empty = modeled value)" usd onCommit=${v => edit('events', ev.id, 'price', v)} /></label>
          ${e.type === 'sell' ? html`<label><span class="pm-l">Costs</span><${LiveNum} value=${e.costPct} width=${64} suffix="%" label="Selling costs" onCommit=${v => edit('events', ev.id, 'costPct', v ?? 0)} /></label>` : null}` : null,
        wide: !scheduled
      };
    }));
  } else {
    const items = plan.units.filter(shown);
    const ids = items.map(u => u.id);
    body = items.map(u => row('units', u, '', ids, e => {
      const asm = plan.assumptions.find(a => a.id === e.assumptionId);
      return {
        fields: html`<${LiveNum} value=${e.price} label=${`${e.name} price today`} suffix="/sh" usd onCommit=${v => edit('units', u.id, 'price', v ?? 0)} />`,
        meta: asm ? `${asm.name}: ${asm.cases.map(c => c.name).join(' · ')}` : `single price path${e.growth ? ` · +${e.growth}%/yr` : ''}`,
        extra: html`<label><span class="pm-l">Grows</span><${LiveNum} value=${e.growth} width=${70} suffix="%/yr" label="Growth after the last target" onCommit=${v => edit('units', u.id, 'growth', v ?? 0)} /></label>`
      };
    }));
    body.push(html`<div key="outlooks">
      <div class="pgroup static">Outlooks<button type="button" class="linkish" onClick=${() => setOutlooks(true)}>${plan.assumptions.length ? 'Edit…' : 'Add…'}</button></div>
      ${plan.assumptions.length ? plan.assumptions.map(a => html`<div class="prow" key=${a.id}><div class="prow-lead"></div><div class="prow-name static">${a.name}</div><div class="prow-meta">${a.cases.map(c => `${c.name}${c.id === (a.defaultCase || a.cases[0]?.id) ? ' ✓' : ''}`).join(' · ')}</div></div>`)
        : html`<div class="empty small">Things you don't control (stock price, returns, inflation), each with a few cases to check your plan against.</div>`}
    </div>`);
  }

  const add = () => {
    const item = blankItem(tab, plan);
    store.update(p => { addItem(p, w?.id, tab, item); });
    onOpen({ coll: tab, id: item.id });
  };
  const n = w ? new Set(w.changes.map(c => c.id)).size : 0;
  const foldKeys = tab === 'flows' ? [...plan.groups.map(g => g.id), ''] : tab === 'accounts' ? ACCOUNT_KINDS.map(k => k.id) : [];
  const anyOpen = foldKeys.some(k => !collapsed[`${tab}:${k}`]);
  const totals = useMemo(() => (tab === 'grants' ? grantTotals(plan, plan.grants.map(g => effectiveItem(g, w))) : []), [plan, w, tab]);
  // Recurring share flows (old way of entering RSU/ISO vests) can be turned into grants.
  const candidates = useMemo(() => (w ? [] : shareFlowCandidates(plan)), [plan, w]);
  const convert = () => {
    if (!confirm(`Turn ${plural(candidates.length, 'share cash flow')} into grants and remove them from Cash flows? You can undo this. ISO strike prices and exercise dates aren't known, so fill them in afterwards.`)) return;
    store.update(p => { convertShareFlows(p); });
    setTab('grants');
  };
  const empty = !body.length || (tab === 'units' && body.length === 1 && !plan.units.length);

  const closeBtn = html`<button type="button" class="btn sm icon ghost ep-close" aria-label="Hide the list" title="Hide the list" onClick=${onClose}>×</button>`;
  return html`<aside class=${cls('edit-panel', w && 'wi')} style=${`${w ? `--wi:${w.color};` : ''}${width ? `--ep-w:${width}px` : ''}`} aria-label=${w ? `Editing the what-if ${w.name}` : 'Your plan'}>
    <${PanelResizer} width=${width} setWidth=${setWidth} />
    <div class=${cls('ep-head', !w && 'plain')}>
      <div class="ep-grip" aria-hidden="true"></div>
      ${w ? html`<div class="ep-title"><h3><span class="dot" style=${`background:${w.color}`}></span>Editing “${w.name}”</h3><div class="small">Edits here apply only when this what-if is on</div></div>
          <button type="button" class="btn sm primary" onClick=${onDone}>Done</button>` : null}
      ${closeBtn}
    </div>
    ${open ? html`<${ItemEditor} key=${`${open.id}:${w?.id || ''}`} coll=${open.coll} id=${open.id} whatIfId=${w?.id} onClose=${() => onOpen(null)} onOpen=${onOpen} />` : html`
      <div class="ep-tools">
        <div class="seg sm" role="tablist">${TABS.map(([k, l]) => html`<button role="tab" aria-selected=${tab === k} class=${tab === k ? 'on' : ''} onClick=${() => { setTab(k); setMore(null); }}>${l}${w && count(k) ? html`<span class="tab-n">${count(k)}</span>` : null}</button>`)}</div>
        <div class="ep-row">
          <input type="search" placeholder="Filter…" value=${q} onInput=${e => setQ(e.target.value)} aria-label="Filter the list" />
          <button type="button" class="btn sm" onClick=${add}>+ ${TABS.find(t => t[0] === tab)[2]}</button>
        </div>
        <div class="ep-row small">
          ${tab !== 'units' ? html`<label class="check"><input type="checkbox" checked=${hideOff} onChange=${e => setHideOff(e.target.checked)} /> Hide switched-off</label>` : null}
          ${w ? html`<label class="check"><input type="checkbox" checked=${onlyChanged} onChange=${e => setOnlyChanged(e.target.checked)} /> Only what this what-if changes (${n})</label>` : null}
          ${foldKeys.length ? html`<button type="button" class="linkish fold-all" onClick=${() => setCollapsed({ ...collapsed, ...Object.fromEntries(foldKeys.map(k => [`${tab}:${k}`, anyOpen])) })}>${anyOpen ? 'Collapse all' : 'Expand all'}</button>` : null}
        </div>
      </div>
      <div class="ep-list" data-sort-scroll ref=${listRef}>
        ${tab === 'grants' ? totals.map(t => html`<div class="ep-summary small" key=${t.account.id}>
          <div><b>${t.account.name}</b> at ${money(t.price, true)}/share <span class="faint">(Prices tab)</span></div>
          <div>Vested now <b>${money(t.vested)}</b> <span class="muted">· shares ${money(t.shares + t.rsuShares)}${t.options ? ` · options ${money(t.options)} (price − strike)` : ''}</span></div>
          <div>Still to vest <b>${money(t.unvested)}</b> <span class="muted">· RSUs ${money(t.unvestedRsu)}${t.unvestedOptions ? ` · options ${money(t.unvestedOptions)}` : ''}, before tax</span></div>
        </div>`) : null}
        ${candidates.length && (tab === 'flows' || tab === 'grants') ? html`<div class="ep-banner small"><span><b>${plural(candidates.length, 'cash flow')}</b> add shares on a vesting schedule (${candidates.slice(0, 3).map(f => f.name).join(', ')}${candidates.length > 3 ? '…' : ''}). They fit better as grants.</span><button type="button" class="btn sm" onClick=${convert}>Convert to grants</button></div>` : null}
        ${body}${empty ? html`<div class="empty small">${q || onlyChanged || hideOff ? 'Nothing matches.' : 'Nothing here yet.'}</div>` : null}</div>`}
    ${outlooks ? html`<${OutlookSheet} onClose=${() => setOutlooks(false)} />` : null}
  </aside>`;
}
