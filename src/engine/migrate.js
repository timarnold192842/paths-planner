// Upgrade plans saved before what-ifs existed (schema paths/1: decisions with alternatives,
// scenarios that pick alternatives, saved comparisons) to the current shape.
//
// The plan keeps running exactly as its first scenario ("Baseline") ran. Every alternative
// that would change something becomes a what-if holding those changes; items that belonged to
// an alternative become ordinary items that are off in the plan and switched on by its what-if.

import { clone, getPath, newId, COLLECTIONS, normalizePlan, WHATIF_COLORS, SCHEMA } from './model.js';
import { applyChange } from './whatif.js';

export const isLegacyPaths = raw => !!raw && (raw.schema === 'paths/1' || Array.isArray(raw.decisions) || Array.isArray(raw.scenarios));

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const keyOf = c => `${c.id}::${c.field}`;

// Returns { plan, notes } — notes are { level, message } lines to show after an upgrade.
export function upgradePlan(raw) {
  if (!isLegacyPaths(raw)) return { plan: normalizePlan(raw), notes: [] };
  const p = clone(raw);
  const notes = [];
  const decisions = (p.decisions || []).map(d => ({ ...d, alternatives: d.alternatives || [] })).filter(d => d.alternatives.length);
  const scenarios = p.scenarios || [];
  const items = COLLECTIONS.flatMap(coll => (p[coll] || []).map(item => ({ coll, item })));
  const find = id => (id === 'settings' ? p.settings : items.find(x => x.item.id === id)?.item);

  // A scenario's choices, cases and tweaks after following its basedOn chain.
  const selections = s => {
    const chain = [];
    const seen = new Set();
    for (let x = s; x && !seen.has(x.id); x = x.basedOn ? scenarios.find(y => y.id === x.basedOn) : null) { seen.add(x.id); chain.unshift(x); }
    const out = { choices: {}, cases: {}, patches: new Map() };
    for (const x of chain) {
      Object.assign(out.choices, x.choices || {});
      Object.assign(out.cases, x.cases || {});
      for (const c of x.patches || []) { out.patches.delete(keyOf(c)); out.patches.set(keyOf(c), c); }
    }
    return { ...out, patches: [...out.patches.values()] };
  };
  const baseSel = scenarios[0] ? selections(scenarios[0]) : { choices: {}, cases: {}, patches: [] };
  const altOf = (d, id) => d.alternatives.find(a => a.id === id);
  const baseAlt = d => altOf(d, baseSel.choices[d.id]) || altOf(d, d.defaultAlt) || d.alternatives[0];
  const baseChoice = Object.fromEntries(decisions.map(d => [d.id, baseAlt(d).id]));

  // The plan absorbs what the baseline applied: its alternatives' value changes and its tweaks.
  const original = new Map();
  const absorb = c => {
    const target = find(c.id);
    if (!target) return;
    if (!original.has(keyOf(c))) original.set(keyOf(c), clone(getPath(target, c.field)));
    applyChange(target, c);
  };
  for (const d of decisions) for (const c of baseAlt(d).patches || []) absorb(c);
  for (const c of baseSel.patches) absorb(c);
  for (const a of p.assumptions || []) {
    if ((a.cases || []).some(c => c.id === baseSel.cases[a.id])) a.defaultCase = baseSel.cases[a.id];
  }

  // Items tied to alternatives: off in the plan unless the baseline included them.
  const inChoice = (when, choice) => Object.entries(when).every(([dId, alts]) => {
    const list = [].concat(alts || []);
    return !list.length || !(dId in choice) || list.includes(choice[dId]);
  });
  const gated = [];
  for (const { item } of items) {
    const when = item.when;
    delete item.when;
    if (!when || !Object.keys(when).some(dId => dId in baseChoice)) continue;
    const inBase = inChoice(when, baseChoice);
    gated.push({ item, when, inBase, wasOff: item.enabled === false, on: inBase && item.enabled !== false });
    if (!inBase) item.enabled = false;
  }

  const whatIfs = [];
  const byAlt = new Map();
  const soloScenario = (d, a) => scenarios.slice(1).find(s => {
    const sel = selections(s);
    if (sel.patches.some(c => !baseSel.patches.some(b => keyOf(b) === keyOf(c)))) return false;
    return decisions.every(x => (altOf(x, sel.choices[x.id])?.id ?? baseChoice[x.id]) === (x.id === d.id ? a.id : baseChoice[x.id]));
  });
  for (const d of decisions) {
    const made = [];
    const matches = [];
    for (const a of d.alternatives) {
      const choice = { ...baseChoice, [d.id]: a.id };
      const changes = [];
      for (const g of gated) {
        if (!(d.id in g.when)) continue;
        const want = inChoice(g.when, choice);
        if (want !== g.on) changes.push({ id: g.item.id, field: 'enabled', value: want });
      }
      if (a.id !== baseChoice[d.id]) {
        const mine = new Set((a.patches || []).map(keyOf));
        for (const c of baseAlt(d).patches || []) {
          if (!mine.has(keyOf(c)) && find(c.id)) changes.push({ id: c.id, field: c.field, value: original.get(keyOf(c)) ?? null });
        }
        for (const c of a.patches || []) {
          const target = find(c.id);
          if (target && !same(getPath(target, c.field), c.value)) changes.push({ id: c.id, field: c.field, value: clone(c.value) });
        }
      }
      if (!changes.length) { matches.push(a); continue; }
      // Name it after what it does when the old name is just a date or the decision's wording.
      const scen = soloScenario(d, a);
      let name = (scen?.name || a.name || 'What if…').trim();
      const switchedOn = changes.filter(c => c.field === 'enabled' && c.value === true);
      const only = switchedOn.length === 1 ? find(switchedOn[0].id) : null;
      const subject = String(d.name || '').split(/[:?]/)[0].trim();
      if (only?.name && /\d{4}-\d{2}-\d{2}/.test(name)) name = only.name;
      else if (!scen && subject && !name.toLowerCase().includes(subject.toLowerCase())) name = `${subject}: ${name}`;
      const w = { id: newId('wi'), name, color: WHATIF_COLORS[whatIfs.length % WHATIF_COLORS.length], on: false, changes, notes: d.notes || undefined };
      whatIfs.push(w);
      byAlt.set(`${d.id}:${a.id}`, w);
      made.push(w);
    }
    if (made.length) {
      notes.push({ level: 'change', message: `"${d.name}" is now ${made.length === 1 ? 'the what-if' : 'the what-ifs'} ${made.map(w => `"${w.name}"`).join(', ')}.${matches.length ? ` Your plan as it runs today matches "${matches[0].name}".` : ''}` });
    } else {
      notes.push({ level: 'info', message: `"${d.name}" had no alternative that changes anything, so it was dropped.` });
    }
  }

  // Items that were switched off inside their alternative did nothing before; say what changed.
  for (const g of gated) {
    const users = whatIfs.filter(w => w.changes.some(c => c.id === g.item.id && c.field === 'enabled' && c.value === true));
    if (!g.inBase && users.length === 1) g.item.madeFor = users[0].id;
    if (g.wasOff && users.length) notes.push({ level: 'warn', message: `"${g.item.name || g.item.type}" was switched off, so it had no effect anywhere. It is still off in your plan, and the what-if "${users[0].name}" now switches it on.` });
    if (!g.inBase && !users.length) notes.push({ level: 'warn', message: `"${g.item.name || g.item.type}" needed several decisions at once. It is now switched off; switch it on inside a what-if to use it.` });
  }

  // Scenarios beyond the first: a single alternative is its what-if; tweaks become a what-if.
  for (const s of scenarios.slice(1)) {
    const sel = selections(s);
    const parts = decisions.map(d => {
      const alt = altOf(d, sel.choices[d.id])?.id ?? baseChoice[d.id];
      return alt === baseChoice[d.id] ? null : byAlt.get(`${d.id}:${alt}`);
    }).filter(Boolean);
    const own = sel.patches.filter(c => !baseSel.patches.some(b => keyOf(b) === keyOf(c)) && find(c.id) && !same(getPath(find(c.id), c.field), c.value));
    if (own.length) {
      const merged = new Map();
      for (const c of [...parts.flatMap(w => w.changes), ...own]) merged.set(keyOf(c), clone(c));
      whatIfs.push({ id: newId('wi'), name: s.name || 'What if…', color: WHATIF_COLORS[whatIfs.length % WHATIF_COLORS.length], on: false, changes: [...merged.values()], notes: s.notes || undefined });
      notes.push({ level: 'change', message: `The scenario "${s.name}" is now a what-if with the same name.` });
    } else if (parts.length > 1) {
      notes.push({ level: 'info', message: `The scenario "${s.name}" was a combination. Switch on ${parts.map(w => `"${w.name}"`).join(' and ')} together to see it.` });
    }
    for (const a of p.assumptions || []) {
      const c = (a.cases || []).find(x => x.id === sel.cases[a.id]);
      if (c && c.id !== a.defaultCase && !(scenarios[0] && baseSel.cases[a.id] === c.id)) {
        notes.push({ level: 'info', message: `The scenario "${s.name}" used ${a.name}: ${c.name}. Outlooks now apply to the whole view; pick one above the chart.` });
      }
    }
  }
  if ((p.comparisons || []).length) {
    notes.push({ level: 'info', message: 'Saved comparisons are gone: every what-if now shows its effect against your plan all the time.' });
  }

  delete p.decisions;
  delete p.scenarios;
  delete p.comparisons;
  p.whatIfs = [...(Array.isArray(p.whatIfs) ? p.whatIfs : []), ...whatIfs];
  p.schema = SCHEMA;
  return { plan: normalizePlan(p), notes };
}
