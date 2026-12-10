// Memoized simulation runs. A run is identified by the simulation-relevant content of the plan
// (cosmetic edits such as names of what-ifs, colors and notes don't re-simulate) plus a
// selection: which what-ifs are applied and which outlook cases are in force.
//
// getRun  — the full result (ledger, every account) for what the page is showing.
// getSlim — just the totals needed to measure an effect; cheap to keep many of them.
import { useEffect, useState } from 'preact/hooks';
import { runPlan } from '../engine/metrics.js';

const MAX_VERSIONS = 4;
const MAX_FULL = 8;
const MAX_SLIM = 160;
const versionOfKey = new Map();
const versionOfPlan = new WeakMap();
const full = new Map();
const slim = new Map();
const lastGood = new Map();
let counter = 0;

function evict(v) {
  for (const cache of [full, slim]) for (const k of cache.keys()) if (k.startsWith(`${v}|`)) cache.delete(k);
}

function version(plan) {
  const known = versionOfPlan.get(plan);
  if (known != null && known.alive) return known.v;
  const { name, updatedAt, groups, history, ...rest } = plan;
  void name; void updatedAt; void groups; void history;
  rest.whatIfs = (plan.whatIfs || []).map(w => ({ id: w.id, changes: w.changes }));
  const key = JSON.stringify(rest);
  let entry = versionOfKey.get(key);
  if (entry) versionOfKey.delete(key);
  else entry = { v: ++counter, alive: true };
  versionOfKey.set(key, entry);
  if (versionOfKey.size > MAX_VERSIONS) {
    const [oldKey, old] = versionOfKey.entries().next().value;
    versionOfKey.delete(oldKey);
    old.alive = false;
    evict(old.v);
  }
  versionOfPlan.set(plan, entry);
  return entry.v;
}

const selKey = sel => `${[...(sel.whatIfs || [])].sort().join(',')}|${Object.entries(sel.cases || {}).sort().map(e => e.join('=')).join(',')}`;

function put(cache, key, value, max) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > max) cache.delete(cache.keys().next().value);
  return value;
}

const toSlim = r => ({
  sel: r.sel,
  diagnostics: r.compiled.diagnostics,
  run: { N: r.run.N, start: r.run.start, dates: r.run.dates, attribution: r.run.attribution, series: { netWorth: r.run.series.netWorth, afterTax: r.run.series.afterTax, cash: r.run.series.cash } }
});

// If a half-typed value makes the plan impossible to run, keep showing the last good result.
export function getRun(plan, sel = {}) {
  const sk = selKey(sel);
  const key = `${version(plan)}|${sk}`;
  const hit = full.get(key);
  if (hit) return put(full, key, hit, MAX_FULL);
  try {
    const r = runPlan(plan, { whatIfs: sel.whatIfs || [], cases: sel.cases });
    lastGood.set(sk, r);
    return put(full, key, r, MAX_FULL);
  } catch (e) {
    console.error(e);
    const prev = lastGood.get(sk) || lastGood.get(selKey({}));
    if (!prev) throw e;
    return { ...prev, error: e.message || String(e) };
  }
}

export function peekSlim(plan, sel = {}) {
  const key = `${version(plan)}|${selKey(sel)}`;
  return slim.get(key) || (full.has(key) ? toSlim(full.get(key)) : undefined);
}

export function getSlim(plan, sel = {}) {
  const hit = peekSlim(plan, sel);
  if (hit) return hit;
  const key = `${version(plan)}|${selKey(sel)}`;
  try {
    return put(slim, key, toSlim(runPlan(plan, { whatIfs: sel.whatIfs || [], cases: sel.cases, ledger: false })), MAX_SLIM);
  } catch (e) {
    console.error(e);
    return put(slim, key, { sel, error: e.message || String(e) }, MAX_SLIM);
  }
}

// Slim runs for a list of selections, computed one at a time after the page has painted so
// typing stays responsive. Entries are undefined until ready.
export function useSlimRuns(plan, sels) {
  const [, tick] = useState(0);
  const out = sels.map(s => peekSlim(plan, s));
  useEffect(() => {
    const next = sels.find(s => !peekSlim(plan, s));
    if (!next) return undefined;
    const t = setTimeout(() => { getSlim(plan, next); tick(n => n + 1); }, 20);
    return () => clearTimeout(t);
  });
  return out;
}
