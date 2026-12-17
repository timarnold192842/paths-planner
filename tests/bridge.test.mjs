import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import worker from '../server/src/index.js';
import { seal } from '../server/src/bank.js';

const schema = readFileSync(fileURLToPath(new URL('../server/schema.sql', import.meta.url)), 'utf8');

function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(schema);
  const stmt = sql => ({
    args: [],
    bind(...a) { this.args = a; return this; },
    async first() { return db.prepare(sql).get(...this.args) ?? null; },
    async all() { return { results: db.prepare(sql).all(...this.args) }; },
    async run() { db.prepare(sql).run(...this.args); return { success: true }; }
  });
  return { db, prepare: stmt, async batch(l) { for (const s of l) await s.run(); return []; } };
}

async function setup() {
  const env = {
    DB: fakeD1(), BRIDGE_KEY: 'k3y', ENC_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'),
    PLAID_CLIENT_ID: 'c', PLAID_SECRET: 's', PLAID_ENV: 'production', SESSION_SECRET: 'x', APP_PASSPHRASE: 'p'
  };
  for (const [id, inst] of [['i1', 'Fidelity'], ['i2', 'Schwab'], ['i3', 'Chase']]) {
    env.DB.db.prepare('INSERT INTO bank_item (item_id, institution, token, created_at) VALUES (?,?,?,0)').run(id, inst, await seal(env, `tok-${id}`));
  }
  const acc = env.DB.db.prepare('INSERT INTO bank_account (id, item_id, name, mask, type, subtype) VALUES (?,?,?,?,?,?)');
  acc.run('a1', 'i1', 'Brokerage', '1234', 'investment', 'brokerage');
  acc.run('a1b', 'i1', 'Cash', '9', 'depository', 'checking');
  acc.run('a2', 'i2', 'IRA', '5678', 'investment', 'ira');
  acc.run('a3', 'i3', 'Checking', '1', 'depository', 'checking');
  return env;
}

const req = (path, { key = 'k3y', ...init } = {}) =>
  new Request('https://x' + path, { ...init, headers: { ...(key ? { 'x-bridge-key': key } : {}), 'content-type': 'application/json' } });

test('wrong or missing key → 404, unset BRIDGE_KEY → 404', async () => {
  const env = await setup();
  for (const key of ['nope', null]) {
    const r = await worker.fetch(req('/api/internal/investments/items', { key }), env);
    assert.equal(r.status, 404);
    assert.deepEqual(await r.json(), { error: 'Not found' });
  }
  delete env.BRIDGE_KEY;
  assert.equal((await worker.fetch(req('/api/internal/investments/items', { key: 'undefined' }), env)).status, 404);
});

test('items lists only investment items without tokens', async () => {
  const env = await setup();
  const r = await worker.fetch(req('/api/internal/investments/items'), env);
  const body = await r.json();
  assert.equal(r.status, 200);
  assert.deepEqual(body.items.map(i => i.item_id).sort(), ['i1', 'i2']);
  const i1 = body.items.find(i => i.item_id === 'i1');
  assert.deepEqual(i1.accounts, [{ name: 'Brokerage', mask: '1234', type: 'investment', subtype: 'brokerage' }]);
  assert.equal(i1.needs_login, false);
  assert.ok(!JSON.stringify(body).includes('tok') && !('token' in i1));
});

test('investments returns raw holdings, paged transactions, and per-item errors', async () => {
  const env = await setup();
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname;
    const b = JSON.parse(init.body);
    calls.push([path, b]);
    const res = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
    if (b.access_token === 'tok-i2') return res({ error_code: 'ITEM_LOGIN_REQUIRED', error_message: 'login' }, 400);
    if (path === '/investments/holdings/get') return res({ request_id: 'r', accounts: [{ account_id: 'a1' }], holdings: [{ security_id: 's1' }], securities: [{ security_id: 's1' }] });
    if (path === '/investments/transactions/get') {
      const off = b.options.offset;
      return res({ request_id: 'r', total_investment_transactions: 3, accounts: [{ account_id: 'a1' }], securities: [{ security_id: 's' + off }],
        investment_transactions: off === 0 ? [{ id: 1 }, { id: 2 }] : [{ id: 3 }] });
    }
    return res({}, 404);
  };
  try {
    const r = await worker.fetch(req('/api/internal/investments', { method: 'POST', body: JSON.stringify({ days: 30 }) }), env);
    const body = await r.json();
    assert.equal(r.status, 200);
    const a = body.items.find(i => i.item_id === 'i1'), b = body.items.find(i => i.item_id === 'i2');
    assert.equal(a.ok, true);
    assert.deepEqual(Object.keys(a.holdings).sort(), ['accounts', 'holdings', 'securities']);
    assert.equal(a.transactions.length, 3);
    assert.equal(a.securities.length, 2);
    assert.equal(a.accounts.length, 1);
    assert.deepEqual(calls.filter(([p, c]) => p === '/investments/transactions/get' && c.access_token === 'tok-i1').map(([, c]) => c.options.offset), [0, 2]);
    assert.equal(b.ok, false);
    assert.equal(b.error_code, 'ITEM_LOGIN_REQUIRED');
    assert.equal(b.needs_login, true);
    assert.equal(env.DB.db.prepare("SELECT needs_login n FROM bank_item WHERE item_id='i2'").get().n, 1);
    assert.ok(env.DB.db.prepare("SELECT 1 FROM bank_log WHERE event='bridge:investments'").get());
  } finally { globalThis.fetch = realFetch; }
});
