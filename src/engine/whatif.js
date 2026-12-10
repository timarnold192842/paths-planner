// What-ifs: named lists of changes on top of the plan. A change is { id, field, value } — set
// one field ("amount", "schedule.start", "enabled"…) of one item. Nothing is copied, so plan
// edits still reach every what-if.
//
// An item that exists only for a what-if is an ordinary plan item that is switched off in the
// plan and switched on by that what-if (`madeFor` remembers which one, so deleting the what-if
// can clean it up).
//
// Every function here edits a plan draft in place (they are called inside store.update).

import { clone, getPath, setPath, deletePath, newId, COLLECTIONS, WHATIF_COLORS } from './model.js';

// "Not set" and null are the same thing; a missing `enabled` means on.
const norm = (field, v) => (field === 'enabled' ? v !== false : v ?? null);
const eq = (field, a, b) => JSON.stringify(norm(field, a)) === JSON.stringify(norm(field, b));
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);

export const findWhatIf = (plan, id) => (id ? (plan.whatIfs || []).find(w => w.id === id) : null) || null;

// Write one change onto an item (or onto settings). A null value clears the field.
export function applyChange(target, change) {
  if (change.field === 'enabled') target.enabled = change.value !== false;
  else if (change.value == null) deletePath(target, change.field);
  else setPath(target, change.field, clone(change.value));
}

// The item as it looks with one what-if applied.
export function effectiveItem(item, whatIf) {
  const mine = whatIf ? whatIf.changes.filter(c => c.id === item.id) : [];
  if (!mine.length) return item;
  const out = clone(item);
  for (const c of mine) applyChange(out, c);
  return out;
}

export const changesFor = (whatIf, id) => (whatIf ? whatIf.changes.filter(c => c.id === id) : []);

// Set one field. With no what-if this edits the plan; with one it records (or clears) a change.
export function setField(plan, whatIfId, coll, id, path, value) {
  const item = (plan[coll] || []).find(x => x.id === id);
  if (!item) return;
  const w = findWhatIf(plan, whatIfId);
  if (!w || (item.madeFor === w.id && path !== 'enabled')) {
    applyChange(item, { field: path, value });
    return;
  }
  // Narrower changes under this path are replaced by this one.
  w.changes = w.changes.filter(c => !(c.id === id && c.field.startsWith(`${path}.`)));
  // A wider change (e.g. the whole "pay" object) already covers this path: edit inside it.
  const wider = w.changes.find(c => c.id === id && path.startsWith(`${c.field}.`));
  if (wider) {
    const sub = path.slice(wider.field.length + 1);
    if (!isObj(wider.value)) wider.value = {};
    if (value == null) deletePath(wider.value, sub); else setPath(wider.value, sub, clone(value));
    if (eq(wider.field, wider.value, getPath(item, wider.field))) w.changes = w.changes.filter(c => c !== wider);
    return;
  }
  const i = w.changes.findIndex(c => c.id === id && c.field === path);
  if (eq(path, value, getPath(item, path))) {
    if (i >= 0) w.changes.splice(i, 1);
    return;
  }
  const change = { id, field: path, value: norm(path, value) };
  if (i >= 0) w.changes[i] = change; else w.changes.push(change);
}

function* diffPaths(a, b, prefix = '') {
  for (const k of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
    if (!prefix && (k === 'id' || k === 'madeFor')) continue;
    const p = prefix ? `${prefix}.${k}` : k;
    if (isObj(a?.[k]) && isObj(b?.[k])) yield* diffPaths(a[k], b[k], p);
    else if (!eq(p, a?.[k], b?.[k])) yield [p, b?.[k]];
  }
}

// Add a new item. Inside a what-if it is added switched off, and the what-if switches it on.
export function addItem(plan, whatIfId, coll, item) {
  const w = findWhatIf(plan, whatIfId);
  if (!w || coll === 'units') { plan[coll].push(item); return; }
  plan[coll].push({ ...item, enabled: false, madeFor: w.id });
  if (item.enabled !== false) w.changes.push({ id: item.id, field: 'enabled', value: true });
}

// Replace a whole item with an edited copy (adds it if it is new).
export function saveItem(plan, whatIfId, coll, next) {
  const list = plan[coll];
  const i = list.findIndex(x => x.id === next.id);
  const w = findWhatIf(plan, whatIfId);
  if (i < 0) return addItem(plan, whatIfId, coll, next);
  if (!w) { list[i] = next; return undefined; }
  if (list[i].madeFor === w.id) {
    list[i] = { ...next, enabled: false, madeFor: w.id };
    setField(plan, w.id, coll, next.id, 'enabled', next.enabled !== false);
    return undefined;
  }
  const base = list[i];
  w.changes = w.changes.filter(c => c.id !== next.id);
  for (const [path, value] of diffPaths(base, next)) setField(plan, w.id, coll, next.id, path, value);
  return undefined;
}

// Delete an item. Inside a what-if, a plan item is only switched off there; an item made for
// that what-if is really deleted. Returns 'off' or 'deleted'.
export function removeItem(plan, whatIfId, coll, id) {
  const item = (plan[coll] || []).find(x => x.id === id);
  if (!item) return null;
  const w = findWhatIf(plan, whatIfId);
  if (w && coll !== 'units' && item.madeFor !== w.id) {
    setField(plan, w.id, coll, id, 'enabled', false);
    return 'off';
  }
  plan[coll] = plan[coll].filter(x => x.id !== id);
  for (const x of plan.whatIfs) x.changes = x.changes.filter(c => c.id !== id);
  return 'deleted';
}

// Forget everything a what-if changes about one item.
export function resetItem(plan, whatIfId, id) {
  const w = findWhatIf(plan, whatIfId);
  if (w) w.changes = w.changes.filter(c => c.id !== id);
}

export function createWhatIf(plan, props = {}) {
  const used = new Set(plan.whatIfs.map(w => w.color));
  const color = WHATIF_COLORS.find(c => !used.has(c)) || WHATIF_COLORS[plan.whatIfs.length % WHATIF_COLORS.length];
  const w = { id: newId('wi'), name: 'What if…', color, on: true, changes: [], ...props };
  plan.whatIfs.push(w);
  return w;
}

function targetOf(plan, id) {
  if (id === 'settings') return plan.settings;
  for (const coll of COLLECTIONS) {
    const item = plan[coll].find(x => x.id === id);
    if (item) return item;
  }
  return null;
}

// "Make it the plan": write the changes into the plan and drop the what-if.
export function applyWhatIf(plan, whatIfId) {
  const w = findWhatIf(plan, whatIfId);
  if (!w) return;
  for (const c of w.changes) {
    const target = targetOf(plan, c.id);
    if (target) applyChange(target, c);
  }
  for (const coll of COLLECTIONS) for (const item of plan[coll]) if (item.madeFor === w.id) delete item.madeFor;
  plan.whatIfs = plan.whatIfs.filter(x => x.id !== w.id);
}

// Delete a what-if together with the items that existed only for it.
export function deleteWhatIf(plan, whatIfId) {
  const gone = new Set();
  for (const coll of COLLECTIONS) {
    for (const item of plan[coll]) if (item.madeFor === whatIfId) gone.add(item.id);
    plan[coll] = plan[coll].filter(x => x.madeFor !== whatIfId);
  }
  plan.whatIfs = plan.whatIfs.filter(w => w.id !== whatIfId);
  for (const w of plan.whatIfs) w.changes = w.changes.filter(c => !gone.has(c.id));
}

// Copy a what-if, including copies of the items that exist only for it.
export function duplicateWhatIf(plan, whatIfId) {
  const src = findWhatIf(plan, whatIfId);
  if (!src) return null;
  const copy = createWhatIf(plan, { name: `${src.name} (copy)`, on: false, notes: src.notes });
  const ids = new Map();
  for (const coll of COLLECTIONS) for (const item of plan[coll]) if (item.madeFor === src.id) ids.set(item.id, newId(coll.slice(0, 4)));
  const remap = v => {
    if (typeof v === 'string') return ids.get(v) ?? v;
    if (Array.isArray(v)) return v.map(remap);
    if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, remap(x)]));
    return v;
  };
  for (const coll of COLLECTIONS) {
    const mine = plan[coll].filter(x => x.madeFor === src.id);
    plan[coll].push(...mine.map(x => ({ ...remap(clone(x)), madeFor: copy.id })));
  }
  copy.changes = src.changes.map(c => remap(clone(c)));
  return copy;
}

// What-ifs (other than `exceptId`) that switch an item on — "only in: …" labels.
export function enabledBy(plan, id, exceptId) {
  return plan.whatIfs.filter(w => w.id !== exceptId && w.changes.some(c => c.id === id && c.field === 'enabled' && c.value !== false));
}

// Pairs of what-ifs in `ids` that set the same field of the same item to different values.
export function conflicts(plan, ids) {
  const seen = new Map();
  const out = [];
  for (const w of plan.whatIfs) {
    if (!ids.includes(w.id)) continue;
    for (const c of w.changes) {
      const key = `${c.id}::${c.field}`;
      const prev = seen.get(key);
      if (prev && prev.w.id !== w.id && !eq(c.field, prev.c.value, c.value)) out.push({ id: c.id, field: c.field, first: prev.w, second: w });
      seen.set(key, { w, c });
    }
  }
  return out;
}
