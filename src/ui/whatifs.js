// The what-if table: every what-if with what it would do to the plan, always visible. A row's
// numbers are that what-if on its own against the plan as it is — whether or not it is
// switched on — so alternatives can be compared at a glance. The switch adds it to the chart.
import { useEffect, useRef, useState } from 'preact/hooks';
import { html, compact, signed, cls } from './h.js';
import { store, useUI } from '../store.js';
import { activeWhatIfs, selectedCases } from '../engine/compile.js';
import { effect } from '../engine/metrics.js';
import { createWhatIf, applyWhatIf, deleteWhatIf, duplicateWhatIf, findWhatIf } from '../engine/whatif.js';
import { COLLECTIONS } from '../engine/model.js';
import { formatMonthYear } from '../engine/dates.js';
import { peekSlim, useSlimRuns } from './runs.js';
import { describeChange } from './describe.js';
import { TEMPLATES, TemplateSheet } from './templates.js';
import { toast } from './toast.js';

function Menu({ label, items, className = 'btn sm primary' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = e => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const key = e => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  return html`<span class="menu" ref=${ref}>
    <button type="button" class=${className} aria-haspopup="menu" aria-expanded=${open} onClick=${() => setOpen(!open)}>${label}</button>
    ${open ? html`<div class="menu-list" role="menu">${items.map(it => html`<button type="button" role="menuitem" onClick=${() => { setOpen(false); it.run(); }}><b>${it.label}</b>${it.sub ? html`<span>${it.sub}</span>` : null}</button>`)}</div>` : null}
  </span>`;
}

const Pending = () => html`<span class="faint" title="Working it out…">…</span>`;

function Delta({ e }) {
  if (!e) return html`<${Pending} />`;
  if (Math.abs(e.delta) < 0.5) return html`<span class="muted">no change</span>`;
  return html`<b class=${e.delta > 0 ? 'pos' : 'neg'}>${signed(e.delta)}</b>${Math.abs(e.pct) >= 0.001 ? html`<span class="small faint"> ${e.delta > 0 ? '+' : '−'}${(Math.abs(e.pct) * 100).toFixed(1)}%</span>` : null}`;
}

function Low({ e, own }) {
  if (!e) return html`<${Pending} />`;
  const tone = e.negative ? 'neg' : e.belowFloor ? 'warn' : '';
  return html`<span class=${tone} title=${e.negative ? 'Cash runs out' : e.belowFloor ? 'Below your cash floor' : ''}><b>${compact(e.low.value)}</b></span><span class="small muted"> ${formatMonthYear(e.low.date)}</span>${!own && Math.abs(e.lowDelta) >= 500 ? html`<div class=${cls('small', e.lowDelta > 0 ? 'pos' : 'neg')}>${signed(e.lowDelta)} vs plan</div>` : null}`;
}

export function WhatIfCard({ base, lens, lensLabel, i1, editingId, onEdit, onOpenItem }) {
  const plan = store.plan;
  const list = plan.whatIfs;
  const onIds = activeWhatIfs(plan);
  const [expanded, setExpanded] = useState(null);
  const [template, setTemplate] = useState(null);
  const [check, setCheck] = useUI('checkOutlooks', true);
  const [outlookId, setOutlookId] = useUI('checkOutlook', null);
  const outlooks = plan.assumptions.filter(a => a.cases.length > 1);
  const outlook = outlooks.find(a => a.id === outlookId) || outlooks[0];
  const inUse = outlook ? selectedCases(plan)[outlook.id] : null;
  // The other-case columns only fit (and are only worked out) when the card is wide enough.
  const card = useRef(null);
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setWide(e.contentRect.width > 720));
    ro.observe(card.current);
    return () => ro.disconnect();
  }, []);
  const others = wide && check && outlook && list.length ? outlook.cases.filter(c => c.id !== inUse) : [];

  const solo = list.map(w => ({ whatIfs: [w.id] }));
  const together = onIds.length > 1 ? [{ whatIfs: onIds }] : [];
  const under = c => ({ [outlook.id]: c.id });
  useSlimRuns(plan, [...solo, ...others.flatMap(c => [{ cases: under(c) }, ...[...solo, ...together].map(s => ({ ...s, cases: under(c) }))])]);
  const measure = (sel, c) => {
    const ref = c ? peekSlim(plan, { cases: under(c) }) : base;
    const r = peekSlim(plan, c ? { ...sel, cases: under(c) } : sel);
    return ref?.run && r?.run ? effect(ref.run, r.run, plan, lens, i1) : null;
  };
  const planRow = effect(base.run, base.run, plan, lens, i1);

  const upd = (id, fn) => store.update(p => { fn(findWhatIf(p, id), p); });
  const toggle = w => {
    upd(w.id, x => { x.on = !w.on; });
    if (w.on && editingId === w.id) onEdit(null);
  };
  const start = () => {
    let id;
    store.update(p => { id = createWhatIf(p, { name: `What if… ${p.whatIfs.length + 1}` }).id; });
    onEdit(id);
    setExpanded(id);
    requestAnimationFrame(() => { const el = document.querySelector(`[data-wi="${id}"] + .wi-detail .wi-rename`); el?.focus(); el?.select(); });
  };
  const remove = w => {
    const own = COLLECTIONS.reduce((n, coll) => n + plan[coll].filter(x => x.madeFor === w.id).length, 0);
    if (!confirm(`Delete the what-if "${w.name}"${own ? ` and the ${own} item${own === 1 ? '' : 's'} that exist only for it` : ''}? You can undo this.`)) return;
    if (editingId === w.id) onEdit(null);
    store.update(p => { deleteWhatIf(p, w.id); });
  };
  const adopt = w => {
    if (!confirm(`Make "${w.name}" part of your plan? Its ${w.changes.length} change${w.changes.length === 1 ? '' : 's'} will be written into the plan and the what-if removed. You can undo this.`)) return;
    if (editingId === w.id) onEdit(null);
    store.update(p => { applyWhatIf(p, w.id); });
    toast(`"${w.name}" is now part of your plan.`, 'ok');
  };

  const cells = (sel, own) => html`
    <td class="num">${own ? html`<b>${compact(planRow.value)}</b>` : html`<${Delta} e=${measure(sel)} />`}</td>
    <td class="num">${html`<${Low} e=${own ? planRow : measure(sel)} own=${own} />`}</td>
    ${others.map(c => {
      if (!own) return html`<td class="num" key=${c.id}><${Delta} e=${measure(sel, c)} /></td>`;
      const ref = peekSlim(plan, { cases: under(c) });
      return html`<td class="num muted" key=${c.id}>${ref?.run ? compact(effect(ref.run, ref.run, plan, lens, i1).value) : html`<${Pending} />`}</td>`;
    })}`;

  const newMenu = html`<${Menu} label="+ New what-if" items=${[
    { label: 'Start blank', sub: 'then change anything in the list: an amount, a date, switch something off, add a one-off', run: start },
    ...TEMPLATES.map(([k, l]) => ({ label: l, run: () => setTemplate(k) }))
  ]} />`;

  return html`<section class="card wi-card" aria-label="What-ifs" ref=${card}>
    <div class="card-head">
      <div>
        <h3>What if…?</h3>
        <div class="small muted">Try changes without touching your plan. Each row shows what it would do by <b>${formatMonthYear(planRow.date)}</b>, the end of the chart.</div>
      </div>
      <div class="row">
        ${wide && outlook && list.length ? html`<label class="check small" title=${`Also measure every what-if under the other cases of ${outlook.name}`}><input type="checkbox" checked=${check} onChange=${e => setCheck(e.target.checked)} /> Check other
          ${outlooks.length > 1 ? html`<select class="mini" value=${outlook.id} onChange=${e => setOutlookId(e.target.value)} aria-label="Outlook to check against">${outlooks.map(a => html`<option value=${a.id}>${a.name}</option>`)}</select>` : html` ${outlook.name}`} cases</label>` : null}
        ${newMenu}
      </div>
    </div>
    ${!list.length ? html`<div class="wi-empty">
      <p><b>Ask “what happens if I…?”</b> Start a what-if, then change anything in the list beside the chart: an amount, a date, switch a payment off, add a one-time cost, pay a loan off early. Your plan stays as it is, and this table shows what the change would do.</p>
    </div>` : html`<div class="wi-scroll"><table class="tbl wi-table">
      <thead><tr>
        <th></th>
        <th>${lensLabel}</th>
        <th>Lowest cash until then</th>
        ${others.map(c => html`<th key=${c.id}><span class="faint">${outlook.name}:</span> ${c.name}</th>`)}
        <th></th>
      </tr></thead>
      <tbody>
        <tr class="plan-row"><td>Your plan as it is</td>${cells({}, true)}<td></td></tr>
        ${list.map(w => {
          const editing = editingId === w.id;
          const open = expanded === w.id;
          const n = w.changes.length;
          return html`<tr class=${cls('wi-row', w.on && 'on', editing && 'editing')} style=${`--wi:${w.color}`} data-wi=${w.id} key=${w.id}>
              <td>
                <div class="wi-name">
                  <button type="button" role="switch" aria-checked=${w.on} aria-label=${`${w.on ? 'Switch off' : 'Switch on'} ${w.name}`} title=${w.on ? 'On: shown on the chart' : 'Off: switch on to see it on the chart'} class=${cls('switch', w.on && 'on')} onClick=${() => toggle(w)}><span></span></button>
                  <button type="button" class="wi-title" aria-expanded=${open} title="Show what this what-if changes" onClick=${() => setExpanded(expanded === w.id ? null : w.id)}>
                    <span class="dot" style=${`background:${w.color}`}></span><span class="t">${w.name}</span>
                    <span class="n">${n ? `${n} change${n === 1 ? '' : 's'}` : 'no changes yet'} ${open ? '▴' : '▾'}</span>
                  </button>
                </div>
              </td>
              ${cells({ whatIfs: [w.id] }, false)}
              <td class="wi-act"><button type="button" class=${cls('btn sm', editing && 'primary')} title=${editing ? 'Stop editing this what-if' : 'Change things in this what-if using the list'} onClick=${() => onEdit(editing ? null : w.id)}>${editing ? 'Done' : 'Edit'}</button></td>
            </tr>
            ${open ? html`<tr class="wi-detail" style=${`--wi:${w.color}`} key=${`${w.id}-d`}><td colspan=${4 + others.length}>
              <input class="wi-rename" type="text" value=${w.name} aria-label="Name of this what-if" onChange=${e => upd(w.id, x => { x.name = e.target.value.trim() || w.name; })} />
              ${n ? html`<ul class="wi-changes">${w.changes.map((c, i) => {
                const d = describeChange(plan, c);
                return html`<li key=${i}>
                  ${d.coll ? html`<button type="button" class="linkish" title="Open in the list" onClick=${() => onOpenItem(w.id, { coll: d.coll, id: d.id })}>${d.name}</button>` : html`<span class=${d.missing ? 'faint' : ''}>${d.name}</span>`}
                  <span class="muted">${d.text}</span>
                  <button type="button" class="x" aria-label=${`Undo this change to ${d.name}`} title="Remove this change" onClick=${() => upd(w.id, x => { x.changes.splice(i, 1); })}>×</button>
                </li>`;
              })}</ul>` : html`<p class="small muted" style="margin:0 0 8px">Nothing changed yet. ${editing ? 'Change anything in the list: amounts, dates, on/off, or add something new.' : 'Press Edit, then change anything in the list.'}</p>`}
              <div class="row">
                <button type="button" class="btn sm" disabled=${!n} title="Write these changes into your plan and remove the what-if" onClick=${() => adopt(w)}>Make it the plan</button>
                <button type="button" class="btn sm ghost" onClick=${() => store.update(p => { duplicateWhatIf(p, w.id); })}>Duplicate</button>
                <button type="button" class="btn sm ghost danger" onClick=${() => remove(w)}>Delete</button>
              </div>
            </td></tr>` : null}`;
        })}
        ${together.length ? html`<tr class="together-row"><td>All ${onIds.length} switched on, together</td>${cells(together[0], false)}<td></td></tr>` : null}
      </tbody>
    </table></div>`}
    ${template ? html`<${TemplateSheet} kind=${template} onClose=${() => setTemplate(null)} onDone=${id => { setTemplate(null); setExpanded(id); }} />` : null}
  </section>`;
}
