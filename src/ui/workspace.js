// The one screen: the what-if table, the chart, and the details underneath. The list beside it
// (editpanel.js) is where everything is edited.
import { useMemo } from 'preact/hooks';
import { html, money, compact, signed, cls } from './h.js';
import { store, useUI, setUIValues } from '../store.js';
import { getRun, useSlimRuns } from './runs.js';
import { Chart, rangeFor, nudgeWindow, windowDays, durationLabel } from './chart.js';
import { LENSES, lensSeries, deltaSeries } from '../engine/metrics.js';
import { activeWhatIfs, selectedCases } from '../engine/compile.js';
import { formatDate, formatMonthYear, parseYMD, addDays, toYMD, todayYMD } from '../engine/dates.js';
import { Breakdown, DriversView, yearly } from './breakdown.js';
import { WhatIfCard } from './whatifs.js';
import { AddLine, SeriesChips, customSeries } from './lines.js';

export const RANGES = [[1, '1Y'], [2, '2Y'], [5, '5Y'], [10, '10Y'], [30, '30Y']];

// Canvas can't read CSS variables, so resolve theme colors before handing them to the chart.
export function cssColor(name, fallback) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

export function Diagnostics({ diagnostics }) {
  if (!diagnostics?.length) return null;
  const uniq = [...new Map(diagnostics.map(d => [d.message, d])).values()];
  return html`<div class="notice" role="alert"><span>⚠</span><div>${uniq.slice(0, 4).map(d => html`<div>${d.message}</div>`)}${uniq.length > 4 ? html`<div>…and ${uniq.length - 4} more</div>` : null}</div></div>`;
}

const LENS_HELP = {
  afterTaxReal: "After-tax, today's dollars: what you'd keep if you sold everything and paid the taxes (capital gains, 401(k)/IRA income tax, selling costs) — shown in today's purchasing power, so inflation doesn't make the future look richer than it is.",
  afterTax: 'After-tax: what you would keep after selling everything and paying the taxes, in the dollars of each year (not adjusted for inflation).',
  netWorthReal: "Net worth, today's dollars: everything you own minus everything you owe, ignoring taxes, adjusted to today's purchasing power.",
  netWorth: 'Net worth: everything you own minus everything you owe, at face value and in the dollars of each year.'
};

const LENS_SHORT = { afterTaxReal: "After-tax · today's $", afterTax: 'After-tax', netWorthReal: "Net worth · today's $", netWorth: 'Net worth' };

export function LensPicker({ value, onChange }) {
  return html`<div class="seg hide-sm" aria-label="Measure">${LENSES.map(l => html`<button type="button" class=${l.id === value ? 'on' : ''} title=${l.label} onClick=${() => onChange(l.id)}>${LENS_SHORT[l.id]}</button>`)}</div>
    <select class="show-sm" value=${value} onChange=${e => onChange(e.target.value)} aria-label="Measure" style="width:auto">${LENSES.map(l => html`<option value=${l.id}>${LENS_SHORT[l.id]}</option>`)}</select>`;
}

const NUDGES = [['y', '1y', 'year'], ['m', '1mo', 'month'], ['w', '1w', 'week']];

// Presets plus ± day / week / month / year nudges for the end of the chart window.
export function RangePicker({ value, onChange, start, maxDays }) {
  const nudge = (u, dir) => onChange(nudgeWindow(value, start, u, dir, maxDays));
  const full = windowDays(value, start);
  const days = Math.min(maxDays, full);
  const shown = full > maxDays ? maxDays / 365.25 : value;
  const btn = (u, l, name, dir) => html`<button type="button" title=${`End the chart 1 ${name} ${dir < 0 ? 'earlier' : 'later'}`} aria-label=${`${dir < 0 ? 'Minus' : 'Plus'} 1 ${name}`}
    disabled=${dir < 0 ? days <= 7 : days >= maxDays} onClick=${() => nudge(u, dir)}>${dir < 0 ? '−' : '+'}${l}</button>`;
  return html`<div class="range-picker">
    <div class="seg" aria-label="Time range">${RANGES.map(([y, l]) => html`<button type="button" class=${y === value ? 'on' : ''} onClick=${() => onChange(y)}>${l}</button>`)}</div>
    <div class="nudge-row">
      <div class="nudges" role="group" aria-label="Adjust the end of the chart">
        ${NUDGES.map(([u, l, n]) => btn(u, l, n, -1))}
        <span class="nudge-sep" aria-hidden="true"></span>
        ${[...NUDGES].reverse().map(([u, l, n]) => btn(u, l, n, 1))}
      </div>
      <span class="range-label" aria-live="polite">to ${formatDate(toYMD(addDays(parseYMD(start), days)))} · ${durationLabel(shown, start)}</span>
    </div>
  </div>`;
}

// A card that folds away; closed sections don't compute anything.
function Fold({ id, title, sub, open: initial = false, render }) {
  const [open, setOpen] = useUI(`fold:${id}`, initial);
  return html`<section class="card fold">
    <button type="button" class="fold-head" aria-expanded=${!!open} onClick=${() => setOpen(!open)}>
      <span class="chev" aria-hidden="true">${open ? '▾' : '▸'}</span><h3>${title}</h3><span class="small muted">${sub}</span>
    </button>
    ${open ? render() : null}
  </section>`;
}

// Notes left by an import or an upgrade, shown until dismissed.
function Notes() {
  const [notes] = useUI('notes', null);
  if (!notes?.items?.length) return null;
  const groups = [['change', 'What changed'], ['warn', 'Please check'], ['info', 'Good to know'], ['absent', 'Not carried over']];
  return html`<section class="card">
    <div class="card-head"><h3>${notes.title}</h3><button type="button" class="btn sm" onClick=${() => setUIValues({ notes: null })}>Dismiss</button></div>
    <div class="card-pad stack" style="gap:12px">
      ${groups.map(([lvl, title]) => {
        const items = notes.items.filter(r => (r.level || 'info') === lvl);
        return items.length ? html`<div><div class="section-label">${title}</div><ul class="notes-list">${items.map(r => html`<li>${r.message}</li>`)}</ul></div>` : null;
      })}
    </div>
  </section>`;
}

const GREEN = '#16a34a';
const RED = '#dc2626';
const GREY = '#64748b';

export function Workspace({ editingId, onEdit, onOpenItem }) {
  const plan = store.plan;
  const [lens, setLens] = useUI('lens', 'afterTaxReal');
  const [years, setYears] = useUI('overviewYears', 10);
  const [lines, setLines] = useUI('chartLines', []);
  const [chartView, setChartView] = useUI('chart:overview', { hidden: [], right: [] });
  const [showHelp, setShowHelp] = useUI('lensHelp', false);
  const [mode, setMode] = useUI('compareMode', 'lines'); // lines | difference
  const [each, setEach] = useUI('compareEach', false);

  const onIds = activeWhatIfs(plan);
  const on = plan.whatIfs.filter(w => w.on);
  const comparing = on.length > 0;
  const base = getRun(plan, {});
  const focus = comparing ? getRun(plan, { whatIfs: onIds }) : base;
  const { run, metrics: m } = focus;
  const infl = focus.compiled.plan.settings.inflation;
  const range = rangeFor(run, years);
  const i1 = range[1];
  const lensInfo = LENSES.find(l => l.id === lens) || LENSES[0];
  const separate = each && on.length > 1;
  const soloRuns = useSlimRuns(plan, separate ? on.map(w => ({ whatIfs: [w.id] })) : []);
  const focusName = on.length === 1 ? on[0].name : `All ${on.length} what-ifs together`;
  const primary = cssColor('--primary', '#2563eb');
  const soloKey = soloRuns.map(r => (r?.run ? 1 : 0)).join('');

  const series = useMemo(() => {
    const out = [];
    if (comparing) out.push({ key: 'plan', label: 'Your plan as it is', values: lensSeries(base.run, lens, infl), color: GREY, width: 1.75, dash: [6, 4] });
    if (separate) on.forEach((w, k) => { if (soloRuns[k]?.run) out.push({ key: `wi:${w.id}`, label: w.name, values: lensSeries(soloRuns[k].run, lens, infl), color: w.color, width: 2.25 }); });
    else out.push({ key: 'lens', label: comparing ? focusName : lensInfo.label, values: lensSeries(run, lens, infl), color: comparing && on.length === 1 ? on[0].color : primary, width: 2.5 });
    if (comparing) out.push({ key: 'plan-cash', label: 'Cash · plan as it is', values: base.run.series.cash, color: GREEN, below: RED, width: 1.25, dash: [3, 4], agg: 'min' });
    if (separate) on.forEach((w, k) => { if (soloRuns[k]?.run) out.push({ key: `wi-cash:${w.id}`, label: `Cash · ${w.name}`, values: soloRuns[k].run.series.cash, color: w.color, width: 1.25, dash: [2, 3], agg: 'min' }); });
    else out.push({ key: 'cash', label: comparing ? `Cash · ${focusName}` : 'Operating cash', values: run.series.cash, color: GREEN, below: RED, width: 1.5, agg: 'min' });
    out.push({ key: 'debt', label: 'Debt', values: run.series.liabilities, color: '#c2410c', width: 1.25, dash: [4, 4] });
    return [...out, ...customSeries(run, focus.compiled.plan, lines, lens)];
  }, [run, base.run, lens, infl, lines.join('|'), separate, soloKey, on.map(w => w.name + w.color).join('|')]);

  const [diffView, setDiffView] = useUI('chart:difference', { hidden: [], right: [] });
  // The measure's difference, plus how much more (or less) cash there is. Cash is nominal, like the cash line above.
  const diffSeries = useMemo(() => {
    if (!comparing || mode !== 'difference') return [];
    const diff = (key, label, other, color, extra) => {
      const delta = deltaSeries(base.run, other, plan, lens).delta;
      const cash = new Float64Array(delta.length);
      for (let i = 0; i < cash.length; i++) cash[i] = other.series.cash[i] - base.run.series.cash[i];
      return [{ key, label: `${label} − plan`, values: delta, color, width: 2.5, ...extra },
        { key: `${key}:cash`, label: `Cash · ${label} − plan`, values: cash, color: GREEN, width: 1.5, dash: [4, 3] }];
    };
    if (separate) return on.flatMap((w, k) => (soloRuns[k]?.run ? diff(`d:${w.id}`, w.name, soloRuns[k].run, w.color, { width: 2.25 }).map((x, j) => (j ? { ...x, color: w.color, dash: [2, 3] } : x)) : []));
    const color = on.length === 1 ? on[0].color : primary;
    return diff('diff', focusName, run, color, { fill: `${color}22` });
  }, [run, base.run, lens, mode, separate, soloKey, on.map(w => w.name + w.color).join('|')]);

  const floor = plan.settings.cashFloor;
  const staleDays = Math.round((parseYMD(todayYMD()) - parseYMD(plan.asOf)) / 86400000);
  const lastCheck = (plan.history || []).at(-1);
  const cases = selectedCases(plan);
  const outlooks = plan.assumptions.filter(a => a.cases.length > 1);
  const showDiff = comparing && mode === 'difference';
  const span = Math.min(years, plan.horizonYears);
  const suffix = comparing ? ` · with ${on.length === 1 ? `“${on[0].name}”` : `${on.length} what-ifs`} on` : '';

  // Messages that come and go as the plan changes (cash warnings, conflicts, axis hints) sit
  // below the chart, so live edits never shift the chart or the controls above it.
  return html`<div class="stack">
    <${Notes} />
    <div class="ws-head">
      <div class="ws-stats">
        <span>Net worth today <b>${compact(base.run.series.netWorth[0])}</b></span>
        <span>After tax <b>${compact(base.run.series.afterTax[0])}</b></span>
        <span>Cash <b>${compact(base.run.series.cash[0])}</b></span>
      </div>
      <div class="small muted">Balances as of ${formatDate(plan.asOf)}${staleDays > 30 ? html` · <b class="warn">${staleDays} days old</b>` : ''} · <a href="#/checkin">Update balances</a>${lastCheck ? html` · last check-in <span class=${lastCheck.netWorth >= lastCheck.plannedNetWorth ? 'pos' : 'neg'}>${signed(lastCheck.netWorth - lastCheck.plannedNetWorth)}</span> vs plan` : ''}</div>
    </div>

    <${WhatIfCard} base=${base} lens=${lens} lensLabel=${`${LENS_SHORT[lens]} · by ${formatMonthYear(toYMD(run.dates[i1]))}`} i1=${i1} editingId=${editingId} onEdit=${onEdit} onOpenItem=${onOpenItem} />

    <div class="card">
      <div class="chart-toolbar">
        <div class="row lens-row"><${LensPicker} value=${lens} onChange=${setLens} /><button type="button" class=${cls('help-btn', showHelp && 'on')} aria-expanded=${showHelp} aria-label="What do these measures mean?" title="What do these measures mean?" onClick=${() => setShowHelp(!showHelp)}>?</button>${showDiff ? null : html`<${AddLine} plan=${plan} value=${lines} onChange=${setLines} />`}</div>
        <${RangePicker} value=${years} onChange=${setYears} start=${plan.asOf} maxDays=${run.N - 1} />
      </div>
      ${showHelp ? html`<div class="lens-help small muted"><b>${LENS_HELP[lens].split(':')[0]}:</b>${LENS_HELP[lens].slice(LENS_HELP[lens].indexOf(':') + 1)} <span class="faint">After-tax counts what selling would cost you; “today's dollars” removes ${plan.settings.inflation}%/yr inflation; plain “Net worth” does neither.</span></div>` : null}
      ${outlooks.length || comparing ? html`<div class="chart-opts">
        ${outlooks.map(a => html`<div class="opt" key=${a.id}><span class="small muted">${a.name}</span><div class="seg sm" role="group" aria-label=${a.name}>${a.cases.map(c => html`<button type="button" class=${cases[a.id] === c.id ? 'on' : ''} aria-pressed=${cases[a.id] === c.id} onClick=${() => store.update(p => { p.assumptions.find(x => x.id === a.id).defaultCase = c.id; })}>${c.name}</button>`)}</div></div>`)}
        ${comparing ? html`<div class="opt"><span class="small muted">Show</span><div class="seg sm">${[['lines', 'Both lines'], ['difference', 'Difference']].map(([k, l]) => html`<button type="button" class=${mode === k ? 'on' : ''} onClick=${() => setMode(k)}>${l}</button>`)}</div></div>` : null}
        ${on.length > 1 ? html`<div class="opt"><span class="small muted">What-ifs</span><div class="seg sm">${[[false, 'Together'], [true, 'Each on its own']].map(([k, l]) => html`<button type="button" class=${each === k ? 'on' : ''} onClick=${() => setEach(k)}>${l}</button>`)}</div></div>` : null}
      </div>` : null}
      ${showDiff ? html`
        <p class="small muted" style="margin:8px 16px 0">How far ahead of (above zero) or behind (below zero) your plan as it is: ${lensInfo.label}, and operating cash. Hide either line with its chip.</p>
        <${SeriesChips} series=${diffSeries} view=${diffView} onView=${setDiffView} range=${range} removable=${() => false} />
        <${Chart} series=${diffSeries} dates=${run.dates} range=${range} height=${320} view=${diffView} onView=${setDiffView} />
        <${SeriesChips} part="hint" series=${diffSeries} view=${diffView} onView=${setDiffView} range=${range} />`
      : html`
        <${SeriesChips} series=${series} view=${chartView} onView=${setChartView} range=${range}
          removable=${k => lines.includes(k)} onRemove=${k => { setLines(lines.filter(x => x !== k)); setChartView({ ...chartView, hidden: (chartView.hidden || []).filter(x => x !== k), right: (chartView.right || []).filter(x => x !== k) }); }} />
        <${Chart} series=${series} dates=${run.dates} range=${range} height=${320} refLines=${[{ value: floor, label: 'Cash floor', color: RED }]} view=${chartView} onView=${setChartView} />
        <${SeriesChips} part="hint" series=${series} view=${chartView} onView=${setChartView} range=${range} />`}
    </div>
    ${focus.error ? html`<div class="notice" role="alert"><span>⚠</span><div>The plan can't be worked out with the value you just entered (${focus.error}). Showing the last result that worked; fix the value or press undo.</div></div>` : null}
    ${m.firstNegative ? html`<div class="notice" role="alert"><span>⚠</span><div>Cash goes negative on <b>${formatDate(m.firstNegative)}</b> and reaches ${money(m.minCash.value)} on ${formatDate(m.minCash.date)}${suffix}. Add income, trim spending, or fund the gap from another account.</div></div>` : null}
    <${Diagnostics} diagnostics=${focus.compiled.diagnostics} />

    <${Fold} id="why" open=${true} title=${comparing ? 'What drives the difference' : 'Where the change comes from'} sub=${`Next ${durationLabel(span, plan.asOf)} · nominal`}
      render=${() => (comparing
        ? html`<${DriversView} refRun=${base.run} run=${run} years=${span} start=${plan.asOf} refName="your plan as it is" name=${on.length === 1 ? `“${on[0].name}”` : 'the what-ifs together'} />`
        : html`<${Breakdown} run=${run} years=${span} />`)} />
    <${Fold} id="next" title="Next 90 days" sub=${`What's scheduled${suffix}`} render=${() => html`<${Upcoming} plan=${plan} run=${run} />`} />
    <${Fold} id="years" title="Year by year" sub=${`Each row is the 12 months ending on that date · nominal${suffix}`} render=${() => html`<${YearTable} plan=${plan} run=${run} />`} />
    ${(run.taxYears || []).length ? html`<${Fold} id="taxes" title="Paychecks & taxes" sub=${`Calendar years · withholding is trued up each April 15${suffix}`} render=${() => html`<${TaxYears} plan=${plan} run=${run} />`} />` : null}
  </div>`;
}

function Upcoming({ plan, run }) {
  const until = toYMD(addDays(parseYMD(plan.asOf), 90));
  const upcoming = run.ledger.filter(l => l.date <= until && l.kind !== 'note').slice(0, 40);
  return html`<div class="list">
    ${upcoming.length ? upcoming.map(l => html`<div class="list-item" style="cursor:default">
      <div class="title"><span class="name">${l.name}</span></div>
      <div class="meta">${formatDate(l.date)}${l.tax ? ` · tax ${money(l.tax)}` : ''}${l.note ? ` · ${l.note}` : ''}</div>
      <div class=${cls('amount', INFLOW.has(l.kind) ? 'pos' : '')}>${INFLOW.has(l.kind) ? '+' : l.kind === 'transfer' ? '' : '−'}${money(l.amount)}</div>
    </div>`) : html`<div class="empty">Nothing scheduled in the next 90 days.</div>`}
  </div>`;
}

function YearTable({ plan, run }) {
  const floor = plan.settings.cashFloor;
  const pl = yearly(run);
  const rows = [];
  for (let y = 1; y <= Math.min(plan.horizonYears, 60); y++) {
    const i = Math.min(run.N - 1, Math.round(y * 365.25));
    const r = pl[y - 1] || {};
    rows.push({ date: toYMD(run.dates[i]), nw: run.series.netWorth[i], cash: run.series.cash[i], income: r.income, spending: r.spending, taxes: r.taxes, debtCost: (r.interest || 0) + (r.costs || 0), growth: r.growth });
  }
  return html`<div class="scroll-x" style="max-height:460px;overflow-y:auto">
    <table class="tbl">
      <thead><tr><th>Year ending</th><th>Income</th><th>Spending</th><th>Taxes</th><th>Interest & fees</th><th>Growth</th><th>Net worth</th><th>Cash</th></tr></thead>
      <tbody>${rows.map(r => html`<tr>
        <td>${formatMonthYear(r.date)}</td>
        <td class="pos">${compact(r.income)}</td>
        <td>${compact(-(r.spending || 0))}</td>
        <td>${compact(-(r.taxes || 0))}</td>
        <td>${compact(-(r.debtCost || 0))}</td>
        <td class=${(r.growth || 0) < 0 ? 'neg' : ''}>${signed(r.growth || 0)}</td>
        <td><b>${compact(r.nw)}</b></td>
        <td class=${r.cash < floor ? 'neg' : ''}>${compact(r.cash)}</td>
      </tr>`)}</tbody>
    </table>
  </div>`;
}

const INFLOW = new Set(['income', 'sell', 'liquidate', 'refund']);

function TaxYears({ plan, run }) {
  const rows = run.taxYears || [];
  if (!rows.length) return null;
  return html`<div>
    <div class="scroll-x" style="max-height:460px;overflow-y:auto">
      <table class="tbl">
        <thead><tr><th>Tax year</th><th>Wages</th><th>Pre-tax deductions</th><th>Est. federal</th><th>Est. state</th>${rows.some(t => t.deferred > 0) ? html`<th title="Tax on sales and withdrawals that is paid with this year's taxes">On sales & withdrawals</th>` : null}<th>Social Security & Medicare</th><th>Withheld</th><th>Refund / owed</th><th>Bracket</th></tr></thead>
        <tbody>${rows.map(t => html`<tr>
          <td>${t.year}${t.includesEarlier ? html`<span class="faint" title="Includes pay before the as-of date (“paid so far”)">*</span>` : ''}</td>
          <td>${compact(t.wages)}</td>
          <td>${compact(t.pretax)}</td>
          <td>${compact(t.federal + t.addlMedicare)}</td>
          <td>${compact(t.state)}</td>
          ${rows.some(r => r.deferred > 0) ? html`<td>${t.deferred > 0 ? compact(t.deferred) : '–'}</td>` : null}
          <td>${compact(t.fica)}</td>
          <td>${compact(t.withheld)}</td>
          <td>${t.partial && !(t.deferred > 0) ? html`<span class="faint" title=${t.year > parseYMD(plan.asOf).getUTCFullYear() ? 'The plan ends before this year does' : 'Enter “Paid so far” on your paychecks to estimate this year'}>partial year</span>`
            : (() => { const net = (t.partial ? 0 : t.due) + t.deferred; return html`<span class=${net > 0 ? 'neg' : 'pos'}>${net > 0 ? `owe ${compact(net)}` : `refund ${compact(-net)}`}</span>${t.partial && t.wages > 0 ? html`<span class="faint small" title="Wages for this year are only partly in the plan, so only the tax on sales and withdrawals is counted"> · sales only</span>` : null}<span class="faint small"> · ${t.settledOn ? formatMonthYear(t.settledOn) : 'after horizon'}</span>`; })()}</td>
          <td>${Math.round(t.marginal * 100)}%</td>
        </tr>`)}</tbody>
      </table>
    </div>
    ${rows.some(t => t.includesEarlier) ? html`<div class="card-pad small faint" style="padding-top:8px">* includes pay earlier in the year that you entered as “paid so far”.</div>` : null}
  </div>`;
}
