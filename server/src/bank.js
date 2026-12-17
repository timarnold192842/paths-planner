// Bank linking through Plaid. Access tokens are encrypted (AES-GCM, ENC_KEY secret) and never leave
// the server; the browser only ever sees institution, account name, last four digits and balance.

const BASE = { sandbox: 'https://sandbox.plaid.com', production: 'https://production.plaid.com' };
const enc = new TextEncoder();
const dec = new TextDecoder();
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const toB64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));

async function aesKey(env) {
  return crypto.subtle.importKey('raw', fromB64(env.ENC_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function seal(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), enc.encode(text));
  return `${toB64(iv)}.${toB64(ct)}`;
}
export async function unseal(env, sealed) {
  const [iv, ct] = sealed.split('.');
  return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) }, await aesKey(env), fromB64(ct)));
}

export async function plaid(env, path, body) {
  if (!env.PLAID_CLIENT_ID || !env.PLAID_SECRET) throw Object.assign(new Error('Plaid keys are not set'), { status: 503 });
  const res = await fetch(`${BASE[env.PLAID_ENV] || BASE.sandbox}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: env.PLAID_CLIENT_ID, secret: env.PLAID_SECRET, ...body })
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error_message || data.error_code || 'Plaid error'), { status: 502, code: data.error_code });
  return data;
}

const ownerAccounts = (item, accounts, now) => accounts.map(a => ({
  id: a.account_id, item: item.item_id, name: a.name, official: a.official_name || '', mask: a.mask || '',
  type: a.type, subtype: a.subtype || '', current: a.balances.current, available: a.balances.available,
  limit: a.balances.limit, currency: a.balances.iso_currency_code || 'USD', asOf: now
}));

async function saveAccounts(env, rows) {
  const now = Date.now();
  await env.DB.batch(rows.map(r => env.DB.prepare(
    `INSERT INTO bank_account (id, item_id, name, official, mask, type, subtype, current, available, credit_limit, currency, as_of)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET name=excluded.name, official=excluded.official, mask=excluded.mask, type=excluded.type,
       subtype=excluded.subtype, current=excluded.current, available=excluded.available, credit_limit=excluded.credit_limit,
       currency=excluded.currency, as_of=excluded.as_of`
  ).bind(r.id, r.item, r.name, r.official, r.mask, r.type, r.subtype, r.current, r.available, r.limit, r.currency, now)));
}

async function listAccounts(env) {
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.item_id AS item, i.institution, a.name, a.official, a.mask, a.type, a.subtype,
            a.current, a.available, a.credit_limit AS "limit", a.currency, a.as_of AS asOf, i.needs_login AS needsLogin
     FROM bank_account a JOIN bank_item i ON i.item_id = a.item_id ORDER BY i.institution, a.name`).all();
  return results;
}

async function refreshItem(env, item) {
  try {
    const data = await plaid(env, '/accounts/balance/get', { access_token: await unseal(env, item.token) });
    await saveAccounts(env, ownerAccounts(item, data.accounts));
    await env.DB.prepare('UPDATE bank_item SET needs_login = 0 WHERE item_id = ?').bind(item.item_id).run();
    return null;
  } catch (e) {
    if (e.code === 'ITEM_LOGIN_REQUIRED') {
      await env.DB.prepare('UPDATE bank_item SET needs_login = 1 WHERE item_id = ?').bind(item.item_id).run();
      return 'Sign in again at this bank';
    }
    return e.message;
  }
}

export async function refreshAll(env) {
  const { results } = await env.DB.prepare('SELECT item_id, institution, token FROM bank_item').all();
  const errors = {};
  for (const item of results) { const err = await refreshItem(env, item); if (err) errors[item.item_id] = err; }
  return errors;
}

export const note = (env, event, detail) => env.DB.prepare('INSERT INTO bank_log (at, event, detail) VALUES (?,?,?)').bind(Date.now(), event, String(detail ?? '').slice(0, 800)).run().then(() => env.DB.prepare('DELETE FROM bank_log WHERE at < ?').bind(Date.now() - 14 * 86400000).run()).catch(() => {});

export async function handleBank(request, env, url) {
  const path = url.pathname;
  try {
    if (path === '/api/bank/log' && request.method === 'POST') {
      const b = await request.json();
      await note(env, `client:${String(b.event || '').slice(0, 60)}`, typeof b.detail === 'string' ? b.detail : JSON.stringify(b.detail));
      return json({ ok: true });
    }
    if (path === '/api/bank/log' && request.method === 'GET') {
      const { results } = await env.DB.prepare('SELECT at, event, detail FROM bank_log ORDER BY at DESC LIMIT 60').all();
      return json({ log: results });
    }
    if (path === '/api/bank/accounts' && request.method === 'GET') return json({ accounts: await listAccounts(env), env: env.PLAID_ENV || 'sandbox' });

    if (path === '/api/bank/link-token' && request.method === 'POST') {
      let body = {}; try { body = await request.json(); } catch { /* none */ }
      const req = { client_name: 'Paths', language: 'en', country_codes: ['US'], user: { client_user_id: 'owner' }, products: ['transactions'], optional_products: ['investments', 'liabilities'] };
      if (body.itemId) { // re-link an existing connection after the bank asks you to sign in again
        const item = await env.DB.prepare('SELECT token FROM bank_item WHERE item_id = ?').bind(body.itemId).first();
        if (!item) return json({ error: 'Not found' }, 404);
        delete req.products; delete req.optional_products;
        req.access_token = await unseal(env, item.token);
      }
      // OAuth banks (Fidelity, Schwab, Chase...) send you to their own site and back to this address.
      // It must also be listed under Allowed redirect URIs in the Plaid dashboard; if it is not, retry without it.
      const redirect = `${url.origin}/`;
      try {
        return json({ linkToken: (await plaid(env, '/link/token/create', { ...req, redirect_uri: redirect })).link_token, redirect: true });
      } catch (e) {
        if (!['INVALID_FIELD', 'INVALID_REQUEST'].includes(e.code)) throw e;
        console.log('link token without redirect_uri:', e.message);
        return json({ linkToken: (await plaid(env, '/link/token/create', req)).link_token, redirect: false });
      }
    }

    if (path === '/api/bank/exchange' && request.method === 'POST') {
      const body = await request.json();
      if (typeof body.publicToken !== 'string') return json({ error: 'Bad request' }, 400);
      await note(env, 'exchange:start', body.institution);
      const ex = await plaid(env, '/item/public_token/exchange', { public_token: body.publicToken });
      const institution = String(body.institution || 'Bank').slice(0, 80);
      // Save the connection first so a slow or failing balance fetch cannot lose it.
      await env.DB.prepare('INSERT INTO bank_item (item_id, institution, token, created_at, needs_login) VALUES (?,?,?,?,0) ON CONFLICT(item_id) DO UPDATE SET token=excluded.token, needs_login=0')
        .bind(ex.item_id, institution, await seal(env, ex.access_token), Date.now()).run();
      await note(env, 'exchange:saved', institution);
      return json({ accounts: await listAccounts(env), itemId: ex.item_id });
    }

    // Some banks (Fidelity) take ~10-30s to return balances, so this is a separate call from saving the connection.
    const one = path.match(/^\/api\/bank\/items\/([\w-]+)\/refresh$/);
    if (one && request.method === 'POST') {
      const item = await env.DB.prepare('SELECT item_id, institution, token FROM bank_item WHERE item_id = ?').bind(one[1]).first();
      if (!item) return json({ error: 'Not found' }, 404);
      const err = await refreshItem(env, item);
      if (err) await note(env, 'refresh-failed', `${item.institution} ${err}`);
      return json({ accounts: await listAccounts(env), error: err || undefined });
    }

    if (path === '/api/bank/refresh' && request.method === 'POST') {
      const errors = await refreshAll(env);
      return json({ accounts: await listAccounts(env), errors });
    }

    const m = path.match(/^\/api\/bank\/items\/([\w-]+)$/);
    if (m && request.method === 'DELETE') {
      const item = await env.DB.prepare('SELECT token FROM bank_item WHERE item_id = ?').bind(m[1]).first();
      if (item) { try { await plaid(env, '/item/remove', { access_token: await unseal(env, item.token) }); } catch { /* already gone */ } }
      await env.DB.batch([env.DB.prepare('DELETE FROM bank_account WHERE item_id = ?').bind(m[1]), env.DB.prepare('DELETE FROM bank_item WHERE item_id = ?').bind(m[1])]);
      return json({ accounts: await listAccounts(env) });
    }
  } catch (e) {
    console.log('bank error', path, e.code, e.message);
    await note(env, 'server-error', `${path} ${e.code || ''} ${e.message}`);
    return json({ error: e.message || 'Bank error', code: e.code }, e.status || 500);
  }
  return json({ error: 'Not found' }, 404);
}
