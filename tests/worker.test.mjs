import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/worker.js';

// Minimal D1-compatible adapter over Node's built-in SQLite for deterministic end-to-end Worker testing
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

// 1. Health check initializes schema automatically
const healthRes = await worker.fetch(new Request('https://example.workers.dev/api/health'), env);
assert.equal(healthRes.status, 200);
const healthJson = await healthRes.json();
assert.equal(healthJson.ok, true);
assert.equal(healthJson.scoreCount, 0);

// 2. Submit valid Japanese & English scores (<= 8 chars)
const post1 = await worker.fetch(
  new Request('https://example.workers.dev/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'KAZIKA', score: 15200, wave: 4, dimension: 4, playType: 'manual' }),
  }),
  env
);
assert.equal(post1.status, 201);
const p1Json = await post1.json();
assert.equal(p1Json.ok, true);
assert.equal(p1Json.rank, 1);
assert.equal(p1Json.entry.name, 'KAZIKA');

const post2 = await worker.fetch(
  new Request('https://example.workers.dev/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'さくら4D', score: 24800, wave: 6, dimension: 5, playType: 'manual' }),
  }),
  env
);
assert.equal(post2.status, 201);
const p2Json = await post2.json();
assert.equal(p2Json.rank, 1);
assert.equal(p2Json.dimensionRank, 1);
assert.equal(p2Json.scores.length, 2);
assert.equal(p2Json.scores[0].name, 'さくら4D');

// 3. Reject >8 characters with 400
const postLong = await worker.fetch(
  new Request('https://example.workers.dev/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '123456789', score: 99999, wave: 2, dimension: 4 }),
  }),
  env
);
assert.equal(postLong.status, 400);
const longJson = await postLong.json();
assert.equal(longJson.reason, 'TOO_LONG');

// 4. Reject obscene/violent names with 422, cleared name, 0 pts, NOT stored in D1
for (const badName of ['ちんこ', '殺す', 'F.U.C.K', '死ね', 'p0rn']) {
  const badRes = await worker.fetch(
    new Request('https://example.workers.dev/api/scores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: badName, score: 88888, wave: 9, dimension: 4 }),
    }),
    env
  );
  assert.equal(badRes.status, 422, `Expected 422 for ${badName}`);
  const badJson = await badRes.json();
  assert.equal(badJson.ok, false);
  assert.equal(badJson.disqualified, true);
  assert.equal(badJson.awardedScore, 0);
  assert.equal(badJson.clearedName, '');
}

// 5. Verify D1 still only has the 2 valid scores (none of the disqualified scores were saved!)
const getAll = await worker.fetch(new Request('https://example.workers.dev/api/scores?dimension=all&limit=20'), env);
assert.equal(getAll.status, 200);
const allJson = await getAll.json();
assert.equal(allJson.totalCount, 2);
assert.equal(allJson.scores.length, 2);

// 6. Verify dimension filter (4D only returns KAZIKA)
const get4d = await worker.fetch(new Request('https://example.workers.dev/api/scores?dimension=4&limit=20'), env);
assert.equal(get4d.status, 200);
const d4Json = await get4d.json();
assert.equal(d4Json.totalCount, 1);
assert.equal(d4Json.scores[0].name, 'KAZIKA');

// 7. Verify static asset fallback works
const rootRes = await worker.fetch(new Request('https://example.workers.dev/'), env);
assert.equal(rootRes.status, 200);

console.log('All Worker + D1 API end-to-end tests passed!');
