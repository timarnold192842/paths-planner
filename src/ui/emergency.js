// #/emergency — fill in the details the plan does not hold, preview the document, print it.
import { useEffect, useRef } from 'preact/hooks';
import { html, cls } from './h.js';
import { store, useStore, useUI } from '../store.js';
import { Field, Text, TextArea, Select } from './editors.js';
import { BankInfo, setAutoField, useBank } from './bankui.js';
import { EmergencyDoc } from './emergencydoc.js';
import { kindInfo, newId } from '../engine/model.js';
import { todayYMD, formatDate, parseYMD } from '../engine/dates.js';
import {
  buildDoc, gaps, detailsFor, ownDetails, institutionFor, institutionKey, INSTITUTION_FIELDS, emptyDetails, guessDebtType, TITLING, DEBT_TYPES, EXTRA_CATEGORIES, STEP_GROUPS, DEFAULT_STEPS, TAX_NOTES, NO_PASSWORDS
} from '../engine/emergency.js';

const NOTE_NO_PW = NO_PASSWORDS;
const BENEFICIARY_KINDS = ['cash', 'brokerage', 'traditional', 'roth', 'hsa'];
const PHYSICAL = ['property', 'other'];

const edit = (fn, key) => store.update(p => fn(p.emergency), key ? { coalesce: key } : {});

function Card({ id, title, hint, children, actions }) {
  return html`<div class="card" id=${id ? `em-sec-${id}` : undefined}>
    <div class="card-head"><div><h3>${title}</h3>${hint ? html`<div class="small muted">${hint}</div>` : null}</div>${actions || null}</div>
    <div class="card-pad stack" style="gap:12px">${children}</div>
  </div>`;
}

const Switch = ({ on, onChange, label }) => html`<button type="button" class=${cls('switch', on && 'on')} role="switch" aria-checked=${on} aria-label=${label} onClick=${() => onChange(!on)}><span></span></button>`;

// ----- people -----
function People({ em }) {
  const set = (id, k, v) => edit(e => { const p = e.people.find(x => x.id === id); if (p) p[k] = v; }, `em.person.${id}.${k}`);
  return html`<${Card} id="people" title="People who can help" hint="Attorney, accountant, advisor, HR, insurance agent, executor. Tick “Call first” for the ones to phone in the first days."
    actions=${html`<button class="btn sm" onClick=${() => edit(e => e.people.push({ id: newId('person'), name: '', role: '', org: '', phone: '', email: '', note: '', first: false }))}>+ Add person</button>`}>
    ${em.people.length ? null : html`<div class="small muted">No one yet.</div>`}
    ${em.people.map(p => html`<div class="em-edit-row" key=${p.id}>
      <div class="form-grid">
        <${Field} label="Name"><${Text} plain value=${p.name} onInput=${v => set(p.id, 'name', v)} /><//>
        <${Field} label="Role"><${Text} plain value=${p.role} placeholder="Attorney, CPA, HR…" onInput=${v => set(p.id, 'role', v)} /><//>
        <${Field} label="Company"><${Text} plain value=${p.org} onInput=${v => set(p.id, 'org', v)} /><//>
        <${Field} label="Phone"><${Text} plain value=${p.phone} onInput=${v => set(p.id, 'phone', v)} /><//>
        <${Field} label="Email"><${Text} plain value=${p.email} onInput=${v => set(p.id, 'email', v)} /><//>
        <${Field} label="Ask them about"><${Text} plain value=${p.note} onInput=${v => set(p.id, 'note', v)} /><//>
      </div>
      <div class="row"><label class="check"><input type="checkbox" checked=${p.first} onChange=${e => set(p.id, 'first', e.target.checked)} /> Call first</label>
        <button class="btn sm ghost danger" onClick=${() => edit(e => { e.people = e.people.filter(x => x.id !== p.id); })}>Remove</button></div>
    </div>`)}
  <//>`;
}

// ----- getting in -----
function Access({ em }) {
  const a = em.access;
  const set = (k, v) => edit(e => { e.access[k] = v; }, `em.access.${k}`);
  const T = (label, k, hint, ph) => html`<${Field} label=${label} hint=${hint}><${Text} plain value=${a[k]} placeholder=${ph} onInput=${v => set(k, v)} /><//>`;
  return html`<${Card} id="access" title="Getting in" hint="Where the logins are kept. Never the logins themselves.">
    <div class="notice info">${NOTE_NO_PW} There is no field for passwords, PINs or security answers.</div>
    <div class="form-grid">
      ${T('Password manager', 'manager', null, '1Password')}
      ${T('Its account email', 'accountEmail')}
      ${T('Emergency Kit / recovery sheet', 'emergencyKit', 'Where it is kept — a place, not the contents')}
      ${T('Phone and computer passcodes', 'devices', 'Where they are written down')}
      ${T('Two-step codes', 'twoFactor', 'Which phone or app gets them; where the backup codes are')}
      ${T('Main email account', 'email', 'Most password resets go here')}
      ${T('Newest Paths backup file', 'backupFile', 'File name, and where it is')}
    </div>
    <${Field} label="Anything else" wide><${TextArea} plain value=${a.notes} onInput=${v => set('notes', v)} /><//>
  <//>`;
}

// ----- one account or debt -----
function fieldsFor(kind, isDebt) {
  if (isDebt) return { sign: true, benef: false, successor: false, institution: 'Lender' };
  return { sign: !PHYSICAL.includes(kind), benef: BENEFICIARY_KINDS.includes(kind), successor: kind === 'education', institution: 'Held at' };
}

function neededKeys(kind, isDebt) {
  if (isDebt) return ['institution', 'accountNumber', 'vaultItem', 'owner'];
  if (PHYSICAL.includes(kind)) return ['owner', 'docs'];
  return ['institution', 'accountNumber', 'vaultItem', 'owner', ...(BENEFICIARY_KINDS.includes(kind) ? ['beneficiary'] : []), ...(kind === 'education' ? ['successorOwner'] : [])];
}

function DetailFields({ get, set, kind, isDebt, guess, builtIn, item, inherited = {}, instName = '' }) {
  const f = fieldsFor(kind, isDebt);
  const T = (label, k, extra = {}) => html`<${Field} label=${label} hint=${extra.hint}><${Text} plain value=${get(k)} list=${extra.list} placeholder=${inherited[k] ? `${inherited[k]} (from ${instName})` : extra.placeholder} onInput=${v => set(k, v)} /><//>`;
  return html`<div class="stack" style="gap:12px">
    ${item?.link && f.sign ? html`<${BankInfo} item=${item} onUse=${(k, v) => set(k, v)} current=${{ institution: get('institution'), accountNumber: get('accountNumber') }} auto=${{ institution: get('autoInstitution'), accountNumber: get('autoLastFour') }} onAuto=${(k, on) => setAutoField(item.id, k, on)} />` : null}
    <div class="form-grid">
      ${f.sign ? T(f.institution, 'institution', { list: 'em-institutions' }) : null}
      ${f.sign ? T(isDebt ? 'Account / loan number' : 'Account number', 'accountNumber') : null}
      ${T(isDebt ? 'In whose name' : 'Owner', 'owner', { list: 'em-owners' })}
      <${Field} label="How it is held"><${Select} value=${get('titling')} empty="—" options=${TITLING} onChange=${v => set('titling', v || '')} /><//>
      ${isDebt ? html`<${Field} label="Kind of debt"><${Select} value=${get('debtType')} empty=${`Automatic (${DEBT_TYPES.find(t => t.value === guess)?.label || '—'})`} options=${DEBT_TYPES} onChange=${v => set('debtType', v || '')} /><//>` : null}
      ${f.benef ? T('Beneficiary', 'beneficiary', { placeholder: 'e.g. Kate 100%' }) : null}
      ${f.benef ? T('Contingent beneficiary', 'contingent', { placeholder: 'If the first cannot' }) : null}
      ${f.successor ? T('Successor owner', 'successorOwner') : null}
      ${T('Phone', 'phone')}
      ${f.sign ? T('Website', 'website', { placeholder: 'example.com' }) : null}
      ${f.sign ? T('Username', 'username') : null}
      ${f.sign ? T('Password-manager item', 'vaultItem', { hint: 'The name of the entry to look up' }) : null}
    </div>
    ${T('Where statements and papers are', 'docs')}
    <${Field} label="What to do with this" hint=${NOTE_NO_PW}><${TextArea} plain value=${get('instructions')} placeholder="e.g. Roll it into Kate's IRA. Leave it invested." onInput=${v => set('instructions', v)} /><//>
    ${builtIn ? html`<${Field} label="“Good to know” text" hint="Leave empty to use the built-in wording shown here."><${TextArea} plain value=${get('note')} placeholder=${builtIn} onInput=${v => set('note', v)} /><//>
      <label class="check"><input type="checkbox" checked=${!!get('hideNote')} onChange=${e => set('hideNote', e.target.checked)} /> Leave out the “Good to know” text for this one</label>` : null}
  </div>`;
}

function ItemRows({ plan, coll, open, setOpen }) {
  const isDebt = coll === 'debts';
  const items = plan[coll].filter(x => !x.madeFor);
  return items.map(item => {
    const d = ownDetails(plan, item.id);
    const eff = detailsFor(plan, item.id);
    const inherited = Object.fromEntries(INSTITUTION_FIELDS.map(k => [k, String(d[k] || '').trim() ? '' : institutionFor(plan, d.institution)[k]]));
    const keys = neededKeys(item.kind, isDebt);
    const done = keys.filter(k => String(eff[k] || '').trim()).length;
    const isOpen = open === item.id;
    const set = (k, v) => edit(e => { e.items[item.id] = { ...emptyDetails(), ...(e.items[item.id] || {}), [k]: v }; }, `em.item.${item.id}.${k}`);
    return html`<div class=${cls('em-item', d.omit && 'off')} id=${`em-row-${item.id}`} key=${item.id}>
      <div class="em-item-head" onClick=${() => setOpen(isOpen ? null : item.id)}>
        <div class="em-item-title"><b>${item.name}</b> <span class="small muted">${isDebt ? 'Debt' : kindInfo(item.kind).label}</span></div>
        <span class=${cls('badge', done === keys.length ? 'pos' : done ? 'warn' : '')}>${done} of ${keys.length} filled</span>
        <span onClick=${e => e.stopPropagation()} class="row" style="gap:6px"><span class="small muted">Include</span><${Switch} on=${!d.omit} label=${`Include ${item.name} in the document`} onChange=${on => set('omit', !on)} /></span>
        <span class="small muted">${isOpen ? '▾' : '▸'}</span>
      </div>
      ${isOpen ? html`<div class="em-item-body"><${DetailFields} item=${item} inherited=${inherited} instName=${d.institution} get=${k => d[k]} set=${set} kind=${item.kind} isDebt=${isDebt} guess=${isDebt ? guessDebtType(item, plan) : ''} builtIn=${isDebt ? '' : TAX_NOTES[item.kind]?.text || TAX_NOTES.other.text} /></div>` : null}
    </div>`;
  });
}

// ----- extras and documents -----
function Extras({ em, cats, title, hint, id, defaultCat }) {
  const rows = em.extras.filter(x => cats.includes(x.category));
  const set = (xid, k, v) => edit(e => { const x = e.extras.find(y => y.id === xid); if (x) x[k] = v; }, `em.extra.${xid}.${k}`);
  const categories = EXTRA_CATEGORIES.filter(c => cats.includes(c.value));
  return html`<${Card} id=${id} title=${title} hint=${hint}
    actions=${html`<button class="btn sm" onClick=${() => edit(e => e.extras.push({ id: newId('extra'), category: defaultCat, name: '', value: '', ...emptyDetails() }))}>+ Add</button>`}>
    ${rows.length ? null : html`<div class="small muted">Nothing yet.</div>`}
    ${rows.map(x => {
      const insurance = x.category === 'insurance' || x.category === 'benefits';
      const T = (label, k, extra = {}) => html`<${Field} label=${label} hint=${extra.hint}><${Text} plain value=${x[k]} list=${extra.list} placeholder=${extra.placeholder} onInput=${v => set(x.id, k, v)} /><//>`;
      return html`<div class="em-edit-row" key=${x.id}>
        <div class="form-grid">
          ${T('Name', 'name', { placeholder: insurance ? 'Term life insurance' : '' })}
          ${categories.length > 1 ? html`<${Field} label="Kind"><${Select} value=${x.category} options=${categories} onChange=${v => set(x.id, 'category', v || defaultCat)} /><//>` : null}
          ${T(insurance ? 'Carrier' : 'Held at', 'institution', { list: 'em-institutions' })}
          ${T(insurance ? 'Policy number' : 'Number', 'accountNumber')}
          ${insurance ? T('Who is covered', 'owner', { list: 'em-owners' }) : null}
          ${T(insurance ? 'Coverage amount' : 'Details', 'value')}
          ${insurance ? T('Beneficiary', 'beneficiary') : null}
          ${T('Phone', 'phone')}
          ${T('Website', 'website')}
          ${T('Username', 'username')}
          ${T('Password-manager item', 'vaultItem')}
          ${T('Where the papers are', 'docs')}
        </div>
        <${Field} label="What to do with this" hint=${NOTE_NO_PW}><${TextArea} plain value=${x.instructions} onInput=${v => set(x.id, 'instructions', v)} /><//>
        <div class="row"><label class="check"><input type="checkbox" checked=${!x.omit} onChange=${e => set(x.id, 'omit', !e.target.checked)} /> Include in the document</label>
          <button class="btn sm ghost danger" onClick=${() => edit(e => { e.extras = e.extras.filter(y => y.id !== x.id); })}>Remove</button></div>
      </div>`;
    })}
  <//>`;
}

function Papers({ em }) {
  const set = (id, k, v) => edit(e => { const d = e.documents.find(x => x.id === id); if (d) d[k] = v; }, `em.doc.${id}.${k}`);
  return html`<${Card} id="papers" title="Papers and where they are" hint="Will, trust, powers of attorney, deeds, titles, tax returns, the safe."
    actions=${html`<button class="btn sm" onClick=${() => edit(e => e.documents.push({ id: newId('doc'), name: '', location: '', note: '' }))}>+ Add paper</button>`}>
    ${em.documents.length ? null : html`<div class="small muted">Suggested: will, trust, powers of attorney, health-care directive, deeds, car titles, birth and marriage certificates, Social Security cards, past tax returns, the safe.</div>`}
    ${em.documents.map(d => html`<div class="em-edit-row" key=${d.id}><div class="form-grid">
      <${Field} label="What"><${Text} plain value=${d.name} onInput=${v => set(d.id, 'name', v)} /><//>
      <${Field} label="Where it is"><${Text} plain value=${d.location} onInput=${v => set(d.id, 'location', v)} /><//>
      <${Field} label="Note"><${Text} plain value=${d.note} onInput=${v => set(d.id, 'note', v)} /><//>
    </div><div><button class="btn sm ghost danger" onClick=${() => edit(e => { e.documents = e.documents.filter(x => x.id !== d.id); })}>Remove</button></div></div>`)}
  <//>`;
}

function Steps({ em }) {
  const hidden = new Set(em.checklist.hidden);
  const toggle = id => edit(e => { const h = new Set(e.checklist.hidden); if (h.has(id)) h.delete(id); else h.add(id); e.checklist.hidden = [...h]; });
  const setAdded = (id, k, v) => edit(e => { const s = e.checklist.added.find(x => x.id === id); if (s) s[k] = v; }, `em.step.${id}.${k}`);
  return html`<${Card} id="steps" title="First steps" hint="The checklist on the first page. Untick a built-in step to leave it out, or add your own."
    actions=${html`<button class="btn sm" onClick=${() => edit(e => e.checklist.added.push({ id: newId('step'), when: 'days', text: '' }))}>+ Add step</button>`}>
    ${STEP_GROUPS.map(g => html`<div key=${g.id}><div class="section-label small muted" style="font-weight:700;text-transform:uppercase;letter-spacing:.03em">${g.title}</div>
      ${DEFAULT_STEPS.filter(s => s.when === g.id).map(s => html`<label class="check em-step" key=${s.id}><input type="checkbox" checked=${!hidden.has(s.id)} onChange=${() => toggle(s.id)} /> <span>${s.text.replace(/\{firstCalls\}/, 'the people marked “Call first”').replace(/\{cash\}/, 'the main checking account').replace(/\[\[\w+\]\]/g, '')}</span></label>`)}
      ${em.checklist.added.filter(s => s.when === g.id).map(s => html`<div class="row em-step" key=${s.id}>
        <div style="flex:1;min-width:160px"><${Text} plain value=${s.text} placeholder="Your own step" onInput=${v => setAdded(s.id, 'text', v)} /></div>
        <div style="width:150px"><${Select} value=${s.when} options=${STEP_GROUPS.map(x => ({ value: x.id, label: x.title }))} onChange=${v => setAdded(s.id, 'when', v || 'days')} /></div>
        <button class="btn sm ghost danger" onClick=${() => edit(e => { e.checklist.added = e.checklist.added.filter(x => x.id !== s.id); })}>Remove</button></div>`)}
    </div>`)}
  <//>`;
}

function Missing({ plan, jump }) {
  const list = gaps(plan);
  if (!list.length) return html`<div class="notice info" style="background:var(--pos-soft);color:var(--pos)">Nothing obvious is missing.</div>`;
  return html`<div class="notice em-missing"><div><b>Still missing:</b> ${list.map((g, i) => html`${i ? ' · ' : ' '}<a href="#/emergency" onClick=${e => { e.preventDefault(); jump(g); }}>${g.text}</a>`)}</div></div>`;
}

function Institutions({ plan }) {
  const em = plan.emergency;
  const bank = useBank();
  const names = new Map(); // key -> display name
  const add = n => { const k = institutionKey(n); if (k && !names.has(k)) names.set(k, String(n).trim()); };
  [...Object.values(em.items), ...em.extras].forEach(d => add(d.institution));
  (bank.accounts || []).forEach(a => add(a.institution));
  Object.entries(em.institutions || {}).forEach(([k, v]) => { if (!names.has(k)) names.set(k, v.name || k); });
  const count = k => Object.values(em.items).filter(d => institutionKey(d.institution) === k).length;
  const set = (k, name, field, v) => edit(e => { e.institutions[k] = { ...INSTITUTION_FIELDS.reduce((o, f) => ({ ...o, [f]: '' }), {}), ...(e.institutions[k] || {}), name, [field]: v }; }, `em.inst.${k}.${field}`);
  const rows = [...names.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  return html`<${Card} id="institutions" title="Institutions" hint="Sign-in details that are the same for every account at one institution. An account can still have its own.">
    ${rows.length ? html`<div class="stack" style="gap:14px">${rows.map(([k, name]) => {
      const v = em.institutions[k] || {};
      const n = count(k);
      return html`<div class="em-item" key=${k}><div class="em-item-body" style="padding:12px 14px">
        <div class="row" style="justify-content:space-between;margin-bottom:8px"><b>${name}</b><span class="small muted">${n ? `${n} account${n === 1 ? '' : 's'} in the plan` : 'No accounts use it yet'}</span></div>
        <div class="form-grid">
          <${Field} label="Website"><${Text} plain value=${v.website || ''} placeholder="example.com" onInput=${x => set(k, name, 'website', x)} /><//>
          <${Field} label="Phone"><${Text} plain value=${v.phone || ''} onInput=${x => set(k, name, 'phone', x)} /><//>
          <${Field} label="Username"><${Text} plain value=${v.username || ''} onInput=${x => set(k, name, 'username', x)} /><//>
          <${Field} label="Password-manager item" hint="The name of the entry to look up"><${Text} plain value=${v.vaultItem || ''} onInput=${x => set(k, name, 'vaultItem', x)} /><//>
        </div></div></div>`;
    })}</div>` : html`<p class="small muted" style="margin:0">Fill in “Held at” on an account (or connect a bank) and the institution appears here.</p>`}
  <//>`;
}

function datalists(plan) {
  const em = plan.emergency;
  const all = [...Object.values(em.items), ...em.extras];
  const uniq = key => [...new Set(all.map(d => String(d[key] || '').trim()).filter(Boolean))].sort();
  return html`<datalist id="em-institutions">${uniq('institution').map(v => html`<option value=${v}></option>`)}</datalist>
    <datalist id="em-owners">${uniq('owner').map(v => html`<option value=${v}></option>`)}</datalist>`;
}

export function EmergencyPage() {
  useStore();
  const plan = store.plan;
  const em = plan.emergency;
  const [view, setView] = useUI('emView', 'fill');
  const [opts, setOpts] = useUI('emOpts', { mask: false, balances: true, blanks: false });
  const [open, setOpen] = useUI('emOpen', null);
  const wrap = useRef(null);
  const doc = buildDoc(plan, { ...opts, today: todayYMD() });
  const setOpt = (k, v) => setOpts({ ...opts, [k]: v });

  // Scale the sheets down on a narrow window so a whole page is visible.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return undefined;
    const fit = () => el.style.setProperty('--em-zoom', String(Math.max(0.3, Math.min(1, (el.clientWidth - 2) / 816))));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [view]);

  const jump = g => {
    if (g.section === 'accounts' || g.section === 'debts') setOpen(g.id);
    setTimeout(() => document.getElementById(g.section === 'accounts' || g.section === 'debts' ? `em-row-${g.id}` : `em-sec-${g.section}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  };

  const T = (label, k, hint, ph) => html`<${Field} label=${label} hint=${hint}><${Text} plain value=${em[k]} placeholder=${ph} onInput=${v => edit(e => { e[k] = v; }, `em.${k}`)} /><//>`;

  return html`<div class="stack em-page">
    <div class="em-ui stack">
      <div class="page-head"><div><h2>Emergency summary</h2><p>A printable guide for the person who would have to sort out the finances. It reads your plan, plus the details you add here.</p></div>
        <div class="row">
          <div class="seg" role="group" aria-label="View"><button class=${cls(view === 'fill' && 'on')} onClick=${() => setView('fill')}>Fill in</button><button class=${cls(view === 'preview' && 'on')} onClick=${() => setView('preview')}>Preview</button></div>
          <button class="btn primary" onClick=${() => window.print()}>Print / Save as PDF</button>
        </div></div>

      <div class="card"><div class="card-pad stack" style="gap:10px">
        <div class="row" style="justify-content:space-between">
          <span class="small muted">${em.reviewedAt ? `Last reviewed ${formatDate(parseYMD(em.reviewedAt))}` : 'Not reviewed yet'}</span>
          <button class="btn sm" onClick=${() => edit(e => { e.reviewedAt = todayYMD(); })}>Mark as reviewed today</button>
        </div>
        <div class="row" style="gap:16px">
          <label class="check"><input type="checkbox" checked=${!opts.mask} onChange=${e => setOpt('mask', !e.target.checked)} /> Show full account numbers</label>
          <label class="check"><input type="checkbox" checked=${opts.balances} onChange=${e => setOpt('balances', e.target.checked)} /> Include dollar amounts</label>
          <label class="check"><input type="checkbox" checked=${opts.blanks} onChange=${e => setOpt('blanks', e.target.checked)} /> Print blank lines to fill in by hand</label>
        </div>
        <p class="small muted" style="margin:0">These details are stored unencrypted in this browser with the plan. Keep the PDF somewhere safe — printed with the will, or attached to a 1Password secure note — and print it again after changes. In the print dialog, leave the browser's own “headers and footers” on if you want page numbers.</p>
      </div></div>

      ${view === 'fill' ? html`<${Missing} plan=${plan} jump=${jump} />
        <${Card} title="About this document">
          <div class="form-grid">
            ${T('Title', 'title', null, 'Family financial summary')}
            ${T('Prepared by', 'preparedBy')}
            ${T('Prepared for', 'preparedFor')}
          </div>
          <${Field} label="A personal note" hint="Printed on its own page at the front, like a letter." wide><${TextArea} plain rows=${4} value=${em.letter} onInput=${v => edit(e => { e.letter = v; }, 'em.letter')} /><//>
        <//>
        <${People} em=${em} />
        <${Access} em=${em} />
        <${Card} id="wishes" title="What I'd like you to do" hint="Overall wishes. Instructions on each account are collected under this too.">
          <${TextArea} plain rows=${3} value=${em.wishes} placeholder="e.g. Keep the house. Sell individual stocks and move the money to an index fund." onInput=${v => edit(e => { e.wishes = v; }, 'em.wishes')} />
        <//>
        <${Institutions} plan=${plan} />
        <${Card} id="accounts" title="Accounts" hint="Every account in the plan. Open one to add its details; switch it off to leave it out.">
          <div class="em-items"><${ItemRows} plan=${plan} coll="accounts" open=${open} setOpen=${setOpen} /></div>
        <//>
        <${Card} id="debts" title="Debts" hint="Loans and cards in the plan.">
          <div class="em-items"><${ItemRows} plan=${plan} coll="debts" open=${open} setOpen=${setOpen} /></div>
        <//>
        <${Extras} em=${em} id="insurance" cats=${['insurance', 'benefits']} defaultCat="insurance" title="Insurance and benefits" hint="Life, disability, home, auto, umbrella, health; employer life insurance, pension, final pay, Social Security." />
        <${Papers} em=${em} />
        <${Extras} em=${em} id="storage" cats=${['storage']} defaultCat="storage" title="Safe, box or storage" hint="A safe, a safe-deposit box, a storage unit: where, and where the key is." />
        <${Extras} em=${em} id="other" cats=${['digital', 'account', 'other']} defaultCat="digital" title="Online accounts and other things" hint="Email, Apple ID legacy contact, domains, accounts the plan does not track." />
        <${Steps} em=${em} />` : null}
    </div>
    <div class=${cls('em-doc-wrap', view === 'fill' && 'em-hide-screen')} ref=${wrap}><${EmergencyDoc} doc=${doc} /></div>
    ${datalists(plan)}
  </div>`;
}
