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
      return { success: true, meta: { last_row_id: Number(info.lastInsertRowid), changes: Number(info.changes ?? 0) } };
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
      return { success: true, meta: { last_row_id: Number(info.lastInsertRowid), changes: Number(info.changes ?? 0) }, results: [] };
    },
  });

  return {
    sqlite,
    prepare(sql) {
      return makeStmt(sql, []);
    },
    async batch(stmts) {
      return stmts.map((s) => s._execForBatch());
    },
  };
}

const mockDB = createMockD1();
const env = {
  DB: mockDB,
  ASSETS: {
    async fetch() {
      return new Response('<html>OK</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    },
  },
};

async function createAgedSession(ageSec, ip = '203.0.113.10') {
  const res = await worker.fetch(
    new Request('https://example.workers.dev/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify({ mode: 'evolution', dimension: 2 }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.match(json.sessionToken, /^[a-f0-9]{64}$/);
  if (ageSec > 0) {
    mockDB.sqlite
      .prepare('UPDATE game_sessions SET started_at_ms = ? WHERE token = ?')
      .run(Date.now() - ageSec * 1000, json.sessionToken);
  }
  return json.sessionToken;
}

// 1. Health check initializes schema and detects IP country
const healthRes = await worker.fetch(
  new Request('https://example.workers.dev/api/health', { headers: { 'CF-IPCountry': 'JP' } }),
  env
);
assert.equal(healthRes.status, 200);
const healthJson = await healthRes.json();
assert.equal(healthJson.ok, true);
assert.equal(healthJson.country, 'JP');

// 2. Direct curl forgery WITHOUT sessionToken -> 403 INVALID_SESSION
const forgedNoSession = await worker.fetch(
  new Request('https://example.workers.dev/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-IPCountry': 'JP', 'CF-Connecting-IP': '203.0.113.10' },
    body: JSON.stringify({ name: 'HCK', score: 99999, wave: 4, dimension: 4, telemetry: { hits: 50, maxCombo: 10 } }),
  }),
  env
);
assert.equal(forgedNoSession.status, 403);
assert.equal((await forgedNoSession.json()).reason, 'INVALID_SESSION');

// 3. Cross-origin POST -> 403 FORBIDDEN_ORIGIN
const crossOrigin = await worker.fetch(
  new Request('https://example.workers.dev/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ name: 'HCK', score: 1000 }),
  }),
  env
);
assert.equal(crossOrigin.status, 403);
assert.equal((await crossOrigin.json()).reason, 'FORBIDDEN_ORIGIN');

// 4. Too-fast submission (< 4s) -> 422 TOO_FAST
const freshToken = await createAgedSession(0, '203.0.113.10');
const tooFast = await worker.fetch(
  new Request('https://example.workers.dev/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-IPCountry': 'JP', 'CF-Connecting-IP': '203.0.113.10' },
    body: JSON.stringify({
      name: 'FST',
      score: 1200,
      wave: 1,
      dimension: 2,
      sessionToken: freshToken,
      telemetry: { hits: 5, maxCombo: 3 },
    }),
  }),
  env
);
assert.equal(tooFast.status, 422);
assert.equal((await tooFast.json()).reason, 'TOO_FAST');

// 5. Implausible score for elapsed time -> 422 IMPLAUSIBLE_SCORE
const tokCheat = await createAgedSession(15, '203.0.113.10');
const cheatScore = await worker.fetch(
  new Request('https://example.workers.dev/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-IPCountry': 'JP', 'CF-Connecting-IP': '203.0.113.10' },
    body: JSON.stringify({
      name: 'CHT',
      score: 5000000,
      wave: 2,
      dimension: 4,
      sessionToken: tokCheat,
      telemetry: { hits: 20, maxCombo: 8 },
    }),
  }),
  env
);
assert.equal(cheatScore.status, 422);
assert.equal((await cheatScore.json()).reason, 'IMPLAUSIBLE_SCORE');

// 6. Implausible telemetry (high score with 1 hit) -> 422 IMPLAUSIBLE_SCORE
const cheatTelemetry = await worker.fetch(
  new Request('https://example.workers.dev/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-IPCountry': 'JP', 'CF-Connecting-IP': '203.0.113.10' },
    body: JSON.stringify({
      name: 'CHT',
      score: 25000,
      wave: 1,
      dimension: 4,
      sessionToken: tokCheat,
      telemetry: { hits: 1, maxCombo: 1 },
    }),
  }),
  env
);
assert.equal(cheatTelemetry.status, 422);
assert.equal((await cheatTelemetry.json()).reason, 'IMPLAUSIBLE_SCORE');

// 7. Submit valid A-Z names with legitimate session & telemetry
const tok1 = await createAgedSession(35, '203.0.113.10');
const post1 = await worker.fetch(
  new Request('https://example.workers.dev/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-IPCountry': 'JP', 'CF-Connecting-IP': '203.0.113.10' },
    body: JSON.stringify({
      name: 'kaz',
      score: 15200,
      wave: 2,
      dimension: 4,
      playType: 'manual',
      sessionToken: tok1,
      telemetry: { hits: 28, maxCombo: 9 },
    }),
  }),
  env
);
assert.equal(post1.status, 201);
const p1Json = await post1.json();
assert.equal(p1Json.entry.name, 'KAZ');
assert.equal(p1Json.entry.country, 'JP');

// 8. Replay attack reusing tok1 -> 403 SESSION_USED
const replay = await worker.fetch(
  new Request('https://example.workers.dev/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-IPCountry': 'JP', 'CF-Connecting-IP': '203.0.113.10' },
    body: JSON.stringify({
      name: 'kaz',
      score: 15200,
      wave: 2,
      dimension: 4,
      sessionToken: tok1,
      telemetry: { hits: 28, maxCombo: 9 },
    }),
  }),
  env
);
assert.equal(replay.status, 403);
assert.equal((await replay.json()).reason, 'SESSION_USED');

const tok2 = await createAgedSession(60, '198.51.100.22');
const post2 = await worker.fetch(
  new Request('https://example.workers.dev/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-IPCountry': 'US', 'CF-Connecting-IP': '198.51.100.22' },
    body: JSON.stringify({
      name: 'NEO',
      score: 24800,
      wave: 4,
      dimension: 5,
      playType: 'manual',
      sessionToken: tok2,
      telemetry: { hits: 42, maxCombo: 12 },
    }),
  }),
  env
);
assert.equal(post2.status, 201);
const p2Json = await post2.json();
assert.equal(p2Json.scores[0].name, 'NEO');
assert.equal(p2Json.scores[0].country, 'US');
assert.equal(p2Json.scores[1].name, 'KAZ');
assert.equal(p2Json.scores[1].country, 'JP');

// 9. Reject non-alphabet characters with 400 INVALID_CHARS
for (const invalidName of ['A1', '123', 'さくら', 'A-B']) {
  const res = await worker.fetch(
    new Request('https://example.workers.dev/api/scores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-IPCountry': 'JP' },
      body: JSON.stringify({ name: invalidName, score: 5000, wave: 2, dimension: 4 }),
    }),
    env
  );
  assert.equal(res.status, 400);
  assert.equal((await res.json()).reason, 'INVALID_CHARS');
}

// 10. Reject >3 letters with 400 TOO_LONG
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

// 11. Verify only the 2 legitimate scores are stored
const getAll = await worker.fetch(new Request('https://example.workers.dev/api/scores?dimension=all&limit=20'), env);
assert.equal((await getAll.json()).totalCount, 2);

console.log('All Worker + D1 API + Anti-Cheat (session, replay, rate, plausibility, origin) tests passed!');
