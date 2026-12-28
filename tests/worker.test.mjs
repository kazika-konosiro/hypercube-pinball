import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/worker.js';

function createMockD1() {
  const sqlite = new DatabaseSync(':memory:');
  const makeStmt = (sql, params = []) => ({
    bind(...args) {
      return makeStmt(sql, args);
    },
    async run() {
      const stmt = sqlite.prepare(sql);
      const info = stmt.run(...params);
      return { success: true, meta: { last_row_id: Number(info.lastInsertRowid) } };
    },
    async all() {
      const stmt = sqlite.prepare(sql);
      const results = stmt.all(...params);
      return { success: true, results };
    },
    async first() {
      const stmt = sqlite.prepare(sql);
      return stmt.get(...params) ?? null;
    },
    _execForBatch() {
      const trimmed = sql.trim().toUpperCase();
      if (trimmed.startsWith('SELECT')) {
        return { success: true, results: sqlite.prepare(sql).all(...params) };
      }
      const info = sqlite.prepare(sql).run(...params);
      return { success: true, meta: { last_row_id: Number(info.lastInsertRowid) }, results: [] };
    },
  });

  return {
    prepare(sql) {
      return makeStmt(sql, []);
    },
    async batch(stmts) {
      return stmts.map((s) => s._execForBatch());
    },
  };
}

const env = {
  DB: createMockD1(),
  ASSETS: {
    async fetch() {
      return new Response('<html>OK</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    },
  },
};

// 1. Health check initializes schema and detects IP country
const healthRes = await worker.fetch(
  new Request('https://example.workers.dev/api/health', { headers: { 'CF-IPCountry': 'JP' } }),
  env
);
assert.equal(healthRes.status, 200);
const healthJson = await healthRes.json();
assert.equal(healthJson.ok, true);
assert.equal(healthJson.country, 'JP');

// 2. Submit valid A-Z names (lowercase auto-uppercased) with IP country
const post1 = await worker.fetch(
  new Request('https://example.workers.dev/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-IPCountry': 'JP' },
    body: JSON.stringify({ name: 'kaz', score: 15200, wave: 4, dimension: 4, playType: 'manual' }),
  }),
  env
);
assert.equal(post1.status, 201);
const p1Json = await post1.json();
assert.equal(p1Json.entry.name, 'KAZ');
assert.equal(p1Json.entry.country, 'JP');

const post2 = await worker.fetch(
  new Request('https://example.workers.dev/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-IPCountry': 'US' },
    body: JSON.stringify({ name: 'NEO', score: 24800, wave: 6, dimension: 5, playType: 'manual' }),
  }),
  env
);
assert.equal(post2.status, 201);
const p2Json = await post2.json();
assert.equal(p2Json.scores[0].name, 'NEO');
assert.equal(p2Json.scores[0].country, 'US');
assert.equal(p2Json.scores[1].name, 'KAZ');
assert.equal(p2Json.scores[1].country, 'JP');

// 3. Reject non-alphabet characters (digits, Japanese, symbols) with 400 INVALID_CHARS
for (const invalidName of ['A1', '123', 'さくら', 'A-B']) {
  const res = await worker.fetch(
    new Request('https://example.workers.dev/api/scores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-IPCountry': 'JP' },
      body: JSON.stringify({ name: invalidName, score: 5000, wave: 2, dimension: 4 }),
    }),
    env
  );
  assert.equal(res.status, 400, `Expected 400 for "${invalidName}"`);
  const j = await res.json();
  assert.equal(j.reason, 'INVALID_CHARS');
}

// 4. Reject >3 letters with 400 TOO_LONG
const postLong = await worker.fetch(
  new Request('https://example.workers.dev/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-IPCountry': 'JP' },
    body: JSON.stringify({ name: 'KAZI', score: 99999, wave: 2, dimension: 4 }),
  }),
  env
);
assert.equal(postLong.status, 400);
assert.equal((await postLong.json()).reason, 'TOO_LONG');

// 5. Reject obscene/violent names with 422 and 0 pts (never saved)
for (const badName of ['SEX', 'ASS', 'DIE', 'KYS', 'XXX']) {
  const badRes = await worker.fetch(
    new Request('https://example.workers.dev/api/scores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-IPCountry': 'JP' },
      body: JSON.stringify({ name: badName, score: 88888, wave: 9, dimension: 4 }),
    }),
    env
  );
  assert.equal(badRes.status, 422, `Expected 422 for ${badName}`);
  const badJson = await badRes.json();
  assert.equal(badJson.disqualified, true);
  assert.equal(badJson.awardedScore, 0);
}

// 6. Verify only the 2 valid A-Z scores are stored
const getAll = await worker.fetch(new Request('https://example.workers.dev/api/scores?dimension=all&limit=20'), env);
const allJson = await getAll.json();
assert.equal(allJson.totalCount, 2);

console.log('All Worker + D1 API (A-Z 3-char + IP country) end-to-end tests passed!');
