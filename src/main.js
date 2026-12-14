import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { html, cls } from './ui/h.js';
import { store, useStore, useUI } from './store.js';
import { useRoute } from './ui/nav.js';
import { loadFromQuery } from './ui/importer.js';
import { Workspace } from './ui/workspace.js';
import { Settings } from './ui/settings.js';
import { CheckIn } from './ui/checkin.js';
import { EmergencyPage } from './ui/emergency.js';
import { Toasts } from './ui/toast.js';
import { Icon } from './ui/icons.js';
import { EditPanel } from './ui/editpanel.js';
import { findWhatIf } from './engine/whatif.js';
import { useScrollAnchor } from './ui/scrollanchor.js';
import { SyncChip, ConflictBar } from './ui/syncui.js';
import { startSync } from './sync.js';
import { startBank } from './ui/bankui.js';

function SaveStatus() {
  const s = store.saveState;
  if (s.status === 'error') return html`<span class="badge neg" title=${s.error}>Not saved — export a backup</span>`;
  return html`<span class="small faint hide-sm">${s.status === 'saving' ? 'Saving…' : 'Saved in this browser'}</span>`;
}

function App() {
  useStore();
  useScrollAnchor();
  const plan = store.plan;
  const [page] = useRoute();
  const home = page !== 'settings' && page !== 'checkin' && page !== 'emergency';
  // The list sits beside the chart on a wide screen and slides up as a drawer on a phone.
  const [listOpen, setListOpen] = useUI('listOpen', window.innerWidth > 860);
  const [editingRaw, setEditing] = useUI('editing', null);
  const [openRaw, setOpen] = useUI('openItem', null);
  const editing = findWhatIf(plan, editingRaw)?.id || null;
  const open = openRaw && (plan[openRaw.coll] || []).some(x => x.id === openRaw.id) ? openRaw : null;
  const showList = home && listOpen;

  // Editing a what-if shows the list and switches the what-if on, so its edits show on the chart.
  const edit = id => {
    setEditing(id);
    if (!id) return;
    setListOpen(true);
    if (findWhatIf(store.plan, id)?.on === false) store.update(p => { findWhatIf(p, id).on = true; });
  };
  const openItem = (whatIfId, item) => { edit(whatIfId); setOpen(item); setListOpen(true); };

  useEffect(() => {
    const onKey = e => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.key.toLowerCase() !== 'z') return;
      if (e.target.closest?.('input, textarea, select')) return;
      e.preventDefault();
      if (e.shiftKey) store.redo(); else store.undo();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => { document.title = `${plan.name} · Paths`; }, [plan.name]);

  return html`<div class=${cls('shell', showList && 'with-panel')}>
    <header class="topbar">
      <a class="brand" href="#/" aria-label="Paths: back to the plan"><span class="brand-mark"><${Icon} name="scenarios" /></span></a>
      <h1>${plan.name}</h1>
      <div class="spacer"></div>
      <${SaveStatus} />
      <${SyncChip} />
      <button class="btn sm icon ghost" title="Undo (⌘Z)" aria-label="Undo" disabled=${!store.canUndo()} onClick=${() => store.undo()}>${html`<${Icon} name="undo" />`}</button>
      <button class="btn sm icon ghost" title="Redo (⇧⌘Z)" aria-label="Redo" disabled=${!store.canRedo()} onClick=${() => store.redo()}>${html`<${Icon} name="redo" />`}</button>
      ${home ? html`<button type="button" class=${cls('btn sm', listOpen && 'pressed')} aria-pressed=${listOpen} title=${listOpen ? 'Hide the list to give the chart more room' : 'Show the list to edit amounts, dates and on/off'} onClick=${() => setListOpen(!listOpen)}><${Icon} name="panel" /><span class="hide-sm">${listOpen ? 'Hide list' : 'Show list'}</span></button>` : null}
      <a class=${cls('btn sm icon ghost', page === 'emergency' && 'pressed')} href=${page === 'emergency' ? '#/' : '#/emergency'} title=${page === 'emergency' ? 'Close emergency summary' : 'Emergency summary'} aria-label=${page === 'emergency' ? 'Close emergency summary' : 'Emergency summary'}><${Icon} name="emergency" /></a>
      <a class=${cls('btn sm icon ghost', page === 'settings' && 'pressed')} href=${page === 'settings' ? '#/' : '#/settings'} title=${page === 'settings' ? 'Close settings' : 'Settings & data'} aria-label=${page === 'settings' ? 'Close settings' : 'Settings and data'}><${Icon} name="settings" /></a>
    </header>
    <div class="workspace">
      <main class="page" id="main">${page === 'settings' ? html`<${Settings} />` : page === 'checkin' ? html`<${CheckIn} />` : page === 'emergency' ? html`<${EmergencyPage} />`
        : html`<${Workspace} editingId=${editing} onEdit=${edit} onOpenItem=${openItem} />`}</main>
      ${showList ? html`<${EditPanel} whatIfId=${editing} onDone=${() => setEditing(null)} open=${open} onOpen=${setOpen} onClose=${() => setListOpen(false)} />` : null}
    </div>
    <${ConflictBar} />
    <${Toasts} />
  </div>`;
}

render(html`<${App} />`, document.getElementById('app'));
loadFromQuery();
startSync().then(startBank);
