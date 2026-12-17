// Server-to-server bridge: lets the "heresy" Worker read Plaid Investments data through connections held here.
// Auth is the BRIDGE_KEY secret in the x-bridge-key header; anything else gets a plain 404.

import { plaid, unseal, note } from './bank.js';

const enc = new TextEncoder();
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const notFound = () => json({ error: 'Not found' }, 404);

function safeEqual(a, b) {
  const x = enc.encode(a), y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

const day = d => d.toISOString().slice(0, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function investmentItems(env) {
  const { results } = await env.DB.prepare(
    `SELECT i.item_id, i.institution, i.token, i.needs_login, a.name, a.mask, a.type, a.subtype
     FROM bank_item i JOIN bank_account a ON a.item_id = i.item_id
     WHERE a.type = 'investment' ORDER BY i.institution, i.item_id, a.name`).all();
  const items = new Map();
  for (const r of results) {
    if (!items.has(r.item_id)) items.set(r.item_id, { item_id: r.item_id, institution: r.institution, token: r.token, needs_login: !!r.needs_login, accounts: [] });
    items.get(r.item_id).accounts.push({ name: r.name, mask: r.mask || '', type: r.type, subtype: r.subtype || '' });
  }
  return [...items.values()];
}

async function pullItem(env, item, days, refresh) {
  const out = { item_id: item.item_id, institution: item.institution, ok: false, error: null, error_code: null, needs_login: item.needs_login, refreshed: false, holdings: null, transactions: [], securities: [], accounts: [] };
  try {
    const access_token = await unseal(env, item.token);
    if (refresh) {
      try { await plaid(env, '/investments/refresh', { access_token }); out.refreshed = true; await sleep(4000); }
      catch (e) { out.refresh_error = e.message; }
    }
    const { request_id, ...holdings } = await plaid(env, '/investments/holdings/get', { access_token });
    out.holdings = holdings;
    const end = new Date(), start = new Date(end.getTime() - days * 86400000);
    const secs = new Map(), accts = new Map();
    for (let offset = 0, total = Infinity; offset < total;) {
      const page = await plaid(env, '/investments/transactions/get', { access_token, start_date: day(start), end_date: day(end), options: { count: 500, offset } });
      const got = page.investment_transactions || [];
      out.transactions.push(...got);
      for (const s of page.securities || []) secs.set(s.security_id, s);
      for (const a of page.accounts || []) accts.set(a.account_id, a);
      total = page.total_investment_transactions ?? 0;
      offset += got.length;
      if (!got.length) break;
    }
    out.securities = [...secs.values()];
    out.accounts = [...accts.values()];
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = e.message || 'Plaid error';
    out.error_code = e.code || null;
    if (e.code === 'ITEM_LOGIN_REQUIRED') {
      out.needs_login = true;
      await env.DB.prepare('UPDATE bank_item SET needs_login = 1 WHERE item_id = ?').bind(item.item_id).run().catch(() => {});
    }
  }
  return out;
}

export async function handleBridge(request, env, url) {
  const key = request.headers.get('x-bridge-key');
  if (!env.BRIDGE_KEY || !key || !safeEqual(key, env.BRIDGE_KEY)) return notFound();
  const penv = env.PLAID_ENV || 'sandbox';
  try {
    if (url.pathname === '/api/internal/investments/items' && request.method === 'GET') {
      const items = (await investmentItems(env)).map(({ token, ...i }) => i);
      return json({ env: penv, items });
    }
    if (url.pathname === '/api/internal/investments' && request.method === 'POST') {
      let body = {}; try { body = await request.json(); } catch { /* defaults */ }
      let days = Number(body.days);
      days = Number.isFinite(days) ? Math.min(730, Math.max(1, Math.floor(days))) : 730;
      let items = await investmentItems(env);
      if (Array.isArray(body.item_ids)) items = items.filter(i => body.item_ids.includes(i.item_id));
      const out = [];
      for (const item of items) out.push(await pullItem(env, item, days, !!body.refresh));
      await note(env, 'bridge:investments', out.map(o => `${o.institution} ${o.ok ? `${o.transactions.length} txns` : o.error_code || 'error'}`).join('; '));
      return json({ env: penv, fetched_at: new Date().toISOString(), items: out });
    }
  } catch (e) {
    console.log('bridge error', url.pathname, e.message);
    return json({ error: 'Bridge error' }, 500);
  }
  return notFound();
}
