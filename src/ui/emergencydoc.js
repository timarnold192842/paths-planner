// Renders buildDoc() output as paper: a thin template, all content decisions live in engine/emergency.js.
import { html, cls } from './h.js';

const Lines = ({ lines }) => lines.map(l => html`<div class=${cls(l.mono && 'em-mono')}>${l.href ? html`<a href=${l.href}>${l.text}</a>` : l.text}</div>`);

function Fields({ fields }) {
  if (!fields.length) return null;
  return html`<dl class="em-fields">${fields.map(f => html`<div class="em-f">
    <dt>${f.label}</dt>
    <dd class=${cls(f.mono && 'em-mono')}>${f.blank ? html`<span class="em-blank"></span>` : f.lines ? html`<${Lines} lines=${f.lines} />` : f.value}</dd>
  </div>`)}</dl>`;
}

function Table({ head, rows, right = [] }) {
  return html`<table class="em-tbl"><thead><tr>${head.map((h, i) => html`<th class=${cls(right.includes(i) && 'r')}>${h}</th>`)}</tr></thead>
    <tbody>${rows.map(r => html`<tr>${r.map((c, i) => html`<td class=${cls(right.includes(i) && 'r')}>${c}</td>`)}</tr>`)}</tbody></table>`;
}

function Card({ b }) {
  return html`<article class="em-card">
    <header class="em-card-head">
      <div><h4>${b.name}</h4>${b.sub ? html`<div class="em-sub">${b.sub}</div>` : null}</div>
      <div class="em-card-side">${b.tax ? html`<span class=${cls('em-pill', `tone-${b.tax.tone}`)}>${b.tax.label}</span>` : null}${b.value ? html`<div class="em-val">${b.value}</div>` : null}</div>
    </header>
    <${Fields} fields=${b.fields} />
    ${b.instruction ? html`<div class="em-todo"><span class="em-label">What to do</span> ${b.instruction}</div>` : null}
    ${b.linked.length ? html`<div class="em-linked"><span class="em-label">Comes with it</span><ul>${b.linked.map(l => html`<li><b>${l.name}</b> — ${l.detail}</li>`)}</ul></div>` : null}
    ${b.tables.map(t => html`<div class="em-card-table"><span class="em-label">${t.title}</span><${Table} head=${t.head} rows=${t.rows} right=${[2, 3, 4]} /></div>`)}
    ${b.note ? html`<p class="em-good"><span class="em-label">Good to know</span> ${b.note}</p>` : null}
  </article>`;
}

function Block({ b }) {
  switch (b.type) {
    case 'checklists': return html`<div class="em-checks">${b.lists.map(l => html`<section class="em-check-group"><h3>${l.title}</h3><ul>${l.steps.map(s => html`<li><span class="em-box"></span><span>${s.text}</span></li>`)}</ul></section>`)}</div>`;
    case 'dates': return html`<aside class="em-dates"><h3>Dates that matter</h3><ul>${b.items.map(t => html`<li>${t}</li>`)}</ul></aside>`;
    case 'people': return html`<${Table} head=${['Who', 'Phone', 'Email', 'Ask them about']} rows=${b.rows.map(p => [html`<b>${p.name}</b>${p.first ? html` <span class="em-first">call first</span>` : ''}<div class="em-sub">${[p.role, p.org].filter(Boolean).join(' · ')}</div>`, html`<span class="nw">${p.phone}</span>`, p.email, p.note])} />`;
    case 'fields': return html`<${Fields} fields=${b.fields} />`;
    case 'prose': return html`<div class="em-prose">${b.text.split(/\n\s*\n/).map(p => html`<p>${p}</p>`)}</div>`;
    case 'instructions': return html`<dl class="em-instr">${b.rows.map(r => html`<div><dt>${r.name}</dt><dd>${r.text}</dd></div>`)}</dl>`;
    case 'figures': return html`<div class="em-figures">${b.items.map(i => html`<div><span class="em-label">${i.label}</span><div class="em-fig">${i.value}</div></div>`)}</div>`;
    case 'glance': return html`<table class="em-tbl em-glance"><thead><tr><th>Item</th><th>Held at</th><th>Owner</th>${b.showValues ? html`<th class="r">Approx. value</th>` : null}</tr></thead>
      ${b.groups.map(g => html`<tbody><tr class="em-grp"><th colspan=${b.showValues ? 4 : 3}>${g.title}</th></tr>
        ${g.rows.map(r => html`<tr><td>${r.name}</td><td>${r.held}</td><td>${r.owner}</td>${b.showValues ? html`<td class="r">${r.value}</td>` : null}</tr>`)}
        ${g.subtotal && g.rows.length > 1 ? html`<tr class="em-sub-row"><td colspan="3">Total</td><td class="r">${g.subtotal}</td></tr>` : null}</tbody>`)}</table>`;
    case 'income': return html`<div><h3 class="em-h3">Money coming in</h3><${Table} head=${['Income', 'How often', 'Lands in', ...(b.showAmounts ? ['Amount'] : [])]} right=${b.showAmounts ? [3] : []}
      rows=${b.rows.map(r => [html`${r.name}${r.stops ? html` <span class="em-first">stops</span>` : ''}`, r.how, r.lands, ...(b.showAmounts ? [r.amount + (r.before ? ' before tax' : '')] : [])])} /></div>`;
    case 'auto': return html`<div><h3 class="em-h3">Paid automatically</h3>${b.groups.map(g => html`<section class="em-auto"><h4>From ${g.account}</h4>
      <${Table} head=${['Bill', 'How often', ...(b.showAmounts ? ['Amount'] : [])]} right=${b.showAmounts ? [2] : []} rows=${g.rows.map(r => [r.name, r.how, ...(b.showAmounts ? [r.amount] : [])])} />
      ${g.monthly ? html`<div class="em-monthly">About <b>${g.monthly}</b> a month leaves this account.</div>` : null}</section>`)}</div>`;
    case 'group': return html`<div class="em-group"><h3>${b.title}</h3><p>${b.intro}</p></div>`;
    case 'card': return html`<${Card} b=${b} />`;
    case 'papers': return html`<${Table} head=${['What', 'Where it is', 'Note']} rows=${b.rows.map(r => [r.name, r.blank ? html`<span class="em-blank"></span>` : r.location, r.note])} />`;
    default: return null;
  }
}

export function EmergencyDoc({ doc }) {
  const c = doc.cover;
  return html`<div class="em-doc">
    <section class="em-sheet em-cover">
      <div class="em-band"><div class="em-eyebrow">Read this first</div><h1>${c.title}</h1>
        <p class="em-by">${c.by ? `Prepared by ${c.by}` : ''}${c.by && c.for ? ' ' : ''}${c.for ? `for ${c.for}` : ''}</p></div>
      <dl class="em-cover-dates"><div><dt>Printed</dt><dd>${c.printed}</dd></div>${c.asOf ? html`<div><dt>Balances as of</dt><dd>${c.asOf}</dd></div>` : null}${c.reviewed ? html`<div><dt>Last reviewed</dt><dd>${c.reviewed}</dd></div>` : null}</dl>
      <p class="em-cover-foot">${c.foot}</p>
    </section>
    <section class="em-sheet em-contents"><h2>What is in here</h2>
      <ol>${doc.contents.map(s => html`<li><span class="em-secno-s">${s.n}</span> ${s.title}</li>`)}</ol></section>
    ${doc.letter.length ? html`<section class="em-sheet em-letter">${doc.letter.map(p => html`<p>${p.split('\n').map((l, i) => html`${i ? html`<br />` : ''}${l}`)}</p>`)}</section>` : null}
    ${doc.sections.map(s => html`<section class="em-sheet em-section" id=${`em-s-${s.id}`}>
      <header class="em-sec-head"><div class="em-secno">${s.n}</div><div><h2>${s.title}</h2><p class="em-intro">${s.intro}</p></div></header>
      ${s.blocks.map(b => html`<${Block} b=${b} />`)}
    </section>`)}
    <section class="em-sheet em-back"><h2>Words used in this document</h2>
      <dl class="em-terms">${doc.back.terms.map(t => html`<div><dt>${t.term}</dt><dd>${t.meaning}</dd></div>`)}</dl>
      <p class="em-closing">${doc.back.closing}</p></section>
  </div>`;
}
