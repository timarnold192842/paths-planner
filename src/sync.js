// Cross-device sync. The browser copy (localStorage) stays the working copy; when signed in to the
// Paths server, edits are pushed after a short pause and other devices' edits are pulled on focus.
// The server only ever holds the plan, never the sign-in token of any bank.

import { useEffect, useState } from 'preact/hooks';
import { store } from './store.js';

const KEY = 'paths.sync.v1';
const PUSH_DELAY = 2000;
const POLL_MS = 30000;

const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
let saved = load(); // { token, rev, device }
if (!saved.device) saved.device = `${/iPhone|iPad/.test(navigator.userAgent) ? 'iPhone/iPad' : /Mac/.test(navigator.userAgent) ? 'Mac' : 'Browser'}-${Math.random().toString(36).slice(2, 6)}`;
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* ignore */ } };

// status: unavailable (no server here) | signedout | synced | saving | offline | conflict | error
let state = { status: 'unavailable', message: '', remote: null, at: null };
const listeners = new Set();
const setState = patch => { state = { ...state, ...patch }; for (const fn of listeners) fn(); };

let syncedPlan = null; // the store plan object as of the last push/pull
let applying = false;
let pushTimer = null;
let busy = false;

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { ...(opts.headers || {}), ...(saved.token ? { authorization: `Bearer ${saved.token}` } : {}), 'x-device': saved.device }
  });
  let body = null;
  try { body = await res.json(); } catch { /* not json */ }
  return { status: res.status, body };
}

export const serverApi = (path, opts) => api(path, opts);

function applyRemote(remote) {
  applying = true;
  try { store.replace(remote.plan, { skipHistory: true }); } finally { applying = false; }
  syncedPlan = store.plan;
  saved.rev = remote.rev;
  persist();
  setState({ status: 'synced', remote: null, message: '', at: Date.now() });
}

const dirty = () => syncedPlan !== null && store.plan !== syncedPlan;

async function push() {
  if (busy || state.status === 'conflict' || !saved.token) return;
  busy = true;
  setState({ status: 'saving' });
  const sending = store.plan;
  try {
    const res = await api('/api/plan', { method: 'PUT', headers: { 'if-match': String(saved.rev || 0), 'content-type': 'application/json' }, body: JSON.stringify(sending) });
    if (res.status === 200) {
      saved.rev = res.body.rev; persist();
      syncedPlan = sending;
      if (store.plan !== sending) schedulePush();
      setState({ status: 'synced', at: Date.now(), message: '' });
    } else if (res.status === 409) {
      setState({ status: 'conflict', remote: res.body, message: 'Changed on another device' });
    } else if (res.status === 401) {
      saved.token = null; persist(); setState({ status: 'signedout', message: 'Please sign in again' });
    } else {
      setState({ status: 'error', message: (res.body && res.body.error) || `Server said ${res.status}` });
    }
  } catch {
    setState({ status: 'offline', message: 'Offline — will save when back online' });
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { if (state.status === 'offline') (dirty() ? push() : pull()); }, 8000);
  } finally { busy = false; }
}

function schedulePush() {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(push, PUSH_DELAY);
}

async function pull() {
  if (busy || !saved.token || state.status === 'conflict' || document.visibilityState === 'hidden') return;
  try {
    const res = await api('/api/plan');
    if (res.status === 401) { saved.token = null; persist(); setState({ status: 'signedout', message: 'Please sign in again' }); return; }
    if (res.status !== 200) return;
    const remote = res.body;
    if (state.status !== 'conflict') setState({ at: Date.now() }); // a successful check counts as up to date
    if (state.status === 'offline') setState({ status: 'synced', message: '' });
    if (remote.rev === 0) { if (dirty() || saved.rev == null) await push(); return; }
    if (remote.rev === (saved.rev || 0)) { if (dirty()) schedulePush(); return; }
    if (dirty() || !saved.rev) setState({ status: 'conflict', remote, message: saved.rev ? 'Changed on another device' : 'This device and the server both have a plan' });
    else applyRemote(remote);
  } catch {
    setState({ status: 'offline', message: 'Offline — will save when back online' });
  }
}

export const sync = {
  get state() { return state; },
  get device() { return saved.device; },
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  async signIn(passphrase) {
    const res = await api('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passphrase }) });
    if (res.status !== 200) return res.body && res.body.error ? res.body.error : 'Could not sign in';
    saved.token = res.body.token; saved.rev = 0; persist();
    syncedPlan = store.plan;
    setState({ status: 'synced', message: '' });
    await pull();
    return null;
  },

  signOut() {
    saved.token = null; saved.rev = 0; persist();
    clearTimeout(pushTimer);
    setState({ status: 'signedout', remote: null, message: '' });
  },

  keepMine() {
    if (!state.remote) return;
    saved.rev = state.remote.rev; persist();
    setState({ status: 'synced', remote: null, message: '' });
    push();
  },

  takeTheirs() { if (state.remote) applyRemote(state.remote); },
  syncNow() { return pull(); },

  async history() {
    const res = await api('/api/plan/history');
    return res.status === 200 ? res.body.revisions : [];
  },

  // Loads an earlier version as the current plan (undoable); it then syncs like any edit.
  async restore(rev) {
    const res = await api(`/api/plan/history/${rev}`);
    if (res.status !== 200) return false;
    store.replace(res.body.plan);
    return true;
  }
};

export async function startSync() {
  try {
    const res = await fetch('/api/ping');
    const type = res.headers.get('content-type') || '';
    if (!type.includes('json')) return; // static host without the server: stay local
  } catch { return; }
  syncedPlan = store.plan;
  setState({ status: saved.token ? 'synced' : 'signedout' });
  store.subscribe(() => {
    if (applying || !saved.token || state.status === 'unavailable') return;
    if (dirty()) schedulePush();
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pull(); });
  window.addEventListener('online', pull);
  setInterval(pull, POLL_MS);
  if (saved.token) {
    saved.rev = saved.rev || 0;
    await pull();
  }
}

export function useSync() {
  const [, setTick] = useState(0);
  useEffect(() => {
    setTick(t => t + 1); // catch up with changes made before this component subscribed
    return sync.subscribe(() => setTick(t => t + 1));
  }, []);
  return state;
}
