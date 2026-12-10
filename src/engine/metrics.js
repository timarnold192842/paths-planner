// Summary metrics for one simulation run, and the effect of a what-if against the plan.

import { addYears, toYMD, yearsBetween, parseYMD } from './dates.js';
import { compile } from './compile.js';
import { simulate } from './simulate.js';

export const HORIZONS = [1, 3, 5, 10, 20, 30];

export const LENSES = [
  { id: 'afterTaxReal', label: "After-tax, today's dollars", series: 'afterTax', real: true },
  { id: 'afterTax', label: 'After-tax', series: 'afterTax', real: false },
  { id: 'netWorthReal', label: "Net worth, today's dollars", series: 'netWorth', real: true },
  { id: 'netWorth', label: 'Net worth', series: 'netWorth', real: false }
];

export function deflator(run, inflationPct) {
  const r = (Number(inflationPct) || 0) / 100;
  const out = new Float64Array(run.N);
  for (let i = 0; i < run.N; i++) out[i] = r ? (1 + r) ** (i / 365.25) : 1;
  return out;
}

// The series for a lens, e.g. after-tax net worth in today's dollars.
export function lensSeries(run, lensId, inflationPct) {
  const lens = LENSES.find(l => l.id === lensId) || LENSES[0];
  const base = run.series[lens.series];
  if (!lens.real) return base;
  const def = deflator(run, inflationPct);
  const out = new Float64Array(run.N);
  for (let i = 0; i < run.N; i++) out[i] = base[i] / def[i];
  return out;
}

function indexAtYears(run, years) {
  const target = addYears(parseYMD(run.start), years);
  const i = Math.round((target - parseYMD(run.start)) / 86400000);
  return Math.min(run.N - 1, Math.max(0, i));
}

export function metrics(run, plan) {
  const s = plan.settings || {};
  const floor = Number(s.cashFloor) || 0;
  const infl = s.inflation;
  const real = lensSeries(run, 'afterTaxReal', infl);
  const nwReal = lensSeries(run, 'netWorthReal', infl);
  const cash = run.series.cash;

  let minCash = Infinity;
  let minCashI = 0;
  let firstNegative = null;
  let firstBelowFloor = null;
  let daysBelowFloor = 0;
  for (let i = 0; i < run.N; i++) {
    const c = cash[i];
    if (c < minCash) { minCash = c; minCashI = i; }
    if (c < 0 && firstNegative == null) firstNegative = i;
    if (c < floor) { daysBelowFloor++; if (firstBelowFloor == null) firstBelowFloor = i; }
  }
  // Same, for the first 3 years (the "can I sustain it?" window).
  const near = indexAtYears(run, 3);
  let minCashNear = Infinity;
  let minCashNearI = 0;
  for (let i = 0; i <= near; i++) if (cash[i] < minCashNear) { minCashNear = cash[i]; minCashNearI = i; }

  const at = {};
  for (const y of HORIZONS) {
    const i = indexAtYears(run, y);
    if (i >= run.N - 1 && y > (plan.horizonYears || 30)) continue;
    at[y] = {
      date: toYMD(run.dates[i]),
      netWorth: run.series.netWorth[i],
      afterTax: run.series.afterTax[i],
      afterTaxReal: real[i],
      netWorthReal: nwReal[i],
      cash: cash[i]
    };
  }
  const last = run.N - 1;
  return {
    at,
    end: {
      date: toYMD(run.dates[last]),
      netWorth: run.series.netWorth[last],
      afterTax: run.series.afterTax[last],
      afterTaxReal: real[last],
      netWorthReal: nwReal[last]
    },
    minCash: { value: minCash, date: toYMD(run.dates[minCashI]) },
    minCashNear: { value: minCashNear, date: toYMD(run.dates[minCashNearI]) },
    firstNegative: firstNegative == null ? null : toYMD(run.dates[firstNegative]),
    firstBelowFloor: firstBelowFloor == null ? null : toYMD(run.dates[firstBelowFloor]),
    daysBelowFloor,
    floor,
    totals: run.totals
  };
}

// Days where the sign of (b - a) changes. Small wiggles (< threshold) are ignored.
export function crossovers(a, b, dates, threshold = 1000) {
  const out = [];
  let sign = 0;
  for (let i = 0; i < a.length; i++) {
    const d = b[i] - a[i];
    if (Math.abs(d) < threshold) continue;
    const sgn = Math.sign(d);
    if (sign !== 0 && sgn !== sign) out.push({ date: toYMD(dates[i]), direction: sgn > 0 ? 'ahead' : 'behind' });
    sign = sgn;
  }
  return out;
}

// Run the plan under a selection: { whatIfs: [ids], cases: { outlookId: caseId }, ledger }.
export function runPlan(plan, sel = {}) {
  const compiled = compile(plan, sel);
  const run = simulate(compiled.plan, { ledger: sel.ledger });
  return { sel, compiled, run, metrics: metrics(run, compiled.plan) };
}

// Lowest operating cash between day 0 and day `i1`, and when.
export function lowestCash(run, i1 = run.N - 1) {
  const cash = run.series.cash;
  let value = Infinity;
  let at = 0;
  for (let i = 0; i <= Math.min(i1, run.N - 1); i++) if (cash[i] < value) { value = cash[i]; at = i; }
  return { value, date: toYMD(run.dates[at]) };
}

// What a selection does compared with a reference run, measured on day `i1` (the end of the
// visible range): the difference in the chosen measure, and the lowest cash up to that day.
export function effect(ref, other, plan, lensId = 'afterTaxReal', i1 = ref.N - 1) {
  const infl = plan.settings?.inflation;
  const i = Math.max(0, Math.min(i1, ref.N - 1, other.N - 1));
  const a = lensSeries(ref, lensId, infl);
  const b = lensSeries(other, lensId, infl);
  const delta = b[i] - a[i];
  const floor = Number(plan.settings?.cashFloor) || 0;
  const low = lowestCash(other, i);
  const refLow = lowestCash(ref, i);
  return {
    date: toYMD(ref.dates[i]),
    value: b[i],
    refValue: a[i],
    delta,
    pct: Math.abs(a[i]) > 1 ? delta / Math.abs(a[i]) : 0,
    low,
    refLow,
    lowDelta: low.value - refLow.value,
    negative: low.value < 0,
    belowFloor: low.value < floor
  };
}

// The day-by-day difference between two runs in the chosen measure, with the days it flips sign.
export function deltaSeries(ref, other, plan, lensId = 'afterTaxReal') {
  const infl = plan.settings?.inflation;
  const a = lensSeries(ref, lensId, infl);
  const b = lensSeries(other, lensId, infl);
  const delta = new Float64Array(b.length);
  for (let i = 0; i < b.length; i++) delta[i] = b[i] - a[i];
  return { delta, crossovers: crossovers(a, b, ref.dates) };
}

// Does the answer hold in other cases of one outlook? For each case, run the plan and every
// selection under that case and measure each selection's effect on day `i1`.
export function stressTest(plan, sels, assumptionId, lensId = 'afterTaxReal', i1) {
  const asm = (plan.assumptions || []).find(a => a.id === assumptionId);
  if (!asm) return null;
  const rows = asm.cases.map(c => {
    const cases = { [assumptionId]: c.id };
    const ref = runPlan(plan, { whatIfs: [], cases, ledger: false }).run;
    return {
      caseId: c.id,
      caseName: c.name,
      ref: effect(ref, ref, plan, lensId, i1),
      cells: sels.map(sel => effect(ref, runPlan(plan, { ...sel, cases: { ...(sel.cases || {}), ...cases }, ledger: false }).run, plan, lensId, i1))
    };
  });
  return { assumption: asm, rows };
}

export { yearsBetween };
