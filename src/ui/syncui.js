import { useState } from 'preact/hooks';
import { html } from './h.js';
import { sync, useSync } from '../sync.js';
import { toast } from './toast.js';

const when = iso => { try { return new Date(iso).toLocaleString(); } catch { return ''; } };

// Small status in the topbar; hidden when this copy of the app has no server.
export function SyncChip() {
  const s = useSync();
  if (s.status === 'unavailable') return null;
  const label = { signedout: 'Sign in to sync', synced: 'Synced', saving: 'Saving…', offline: 'Offline', conflict: 'Needs attention', error: 'Sync problem' }[s.status];
  const kind = { synced: 'pos', saving: '', offline: 'warn', conflict: 'warn', error: 'neg', signedout: 'blue' }[s.status];
  return html`<a class=${`badge ${kind}`} href="#/settings" title=${s.message || 'Sync settings'} onClick=${() => { if (s.status === 'synced') sync.syncNow(); }}>${label}</a>`;
}

// Shown over the page when another device changed the plan while this one has unsaved edits.
export function ConflictBar() {
  const s = useSync();
  if (s.status !== 'conflict' || !s.remote) return null;
  return html`<div class="card" role="alert" style="position:fixed;left:50%;transform:translateX(-50%);bottom:16px;z-index:50;max-width:560px;width:calc(100% - 24px)">
    <div class="card-pad stack" style="gap:10px">
      <strong>${s.message}</strong>
      <span class="small">The saved copy was updated ${when(s.remote.updatedAt)}${s.remote.device ? ` from ${s.remote.device}` : ''}. Which one do you want to keep?</span>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn sm primary" onClick=${() => { sync.takeTheirs(); toast('Loaded the saved copy'); }}>Use the saved copy</button>
        <button class="btn sm" onClick=${() => { sync.keepMine(); toast('Kept this device’s version'); }}>Keep this device’s version</button>
      </div>
    </div>
  </div>`;
}

export function SyncCard() {
  const s = useSync();
  const [pass, setPass] = useState('');
  const [err, setErr] = useState('');
  const [revs, setRevs] = useState(null);
  if (s.status === 'unavailable') {
    return html`<div class="card"><div class="card-head"><h3>Sync between devices</h3></div>
      <div class="card-pad small">Sync is available at your Paths server address. This copy keeps everything in this browser only.</div></div>`;
  }
  const signIn = async e => {
    e.preventDefault();
    const m = await sync.signIn(pass);
    setErr(m || ''); if (!m) setPass('');
  };
  return html`<div class="card">
    <div class="card-head"><h3>Sync between devices</h3></div>
    <div class="card-pad stack" style="gap:12px">
      ${s.status === 'signedout' ? html`<form class="row" style="gap:8px;flex-wrap:wrap" onSubmit=${signIn}>
        <input type="password" autocomplete="current-password" placeholder="Passphrase" value=${pass} onInput=${e => setPass(e.target.value)} />
        <button class="btn primary sm" type="submit">Sign in</button>
        ${err ? html`<span class="small" style="color:var(--neg)">${err}</span>` : null}
      </form>` : html`<div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap">
        <span class="small">${s.message || (s.status === 'synced' ? `Up to date${s.at ? ` · ${new Date(s.at).toLocaleTimeString()}` : ''}` : s.status)} · this device: ${sync.device}</span>
        <span class="row" style="gap:8px"><button class="btn sm" onClick=${() => sync.syncNow()}>Check now</button><button class="btn sm" onClick=${() => sync.signOut()}>Sign out of this device</button></span>
      </div>
      <div class="stack" style="gap:6px">
        <button class="btn sm" onClick=${async () => setRevs(await sync.history())}>Show earlier versions</button>
        ${revs ? (revs.length ? html`<div class="stack" style="gap:4px;max-height:220px;overflow:auto">${revs.map(r => html`<div class="row small" style="justify-content:space-between"><span>${when(r.saved_at)} ${r.device ? `· ${r.device}` : ''}</span><button class="btn sm ghost" onClick=${async () => { if (await sync.restore(r.rev)) toast('Loaded that version — undo to go back'); }}>Load</button></div>`)}</div>` : html`<span class="small">No earlier versions yet.</span>`) : null}
      </div>`}
    </div>
  </div>`;
}
