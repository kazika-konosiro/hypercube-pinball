import { MAX_NAME_LENGTH, validatePlayerName } from './validateName.js';

const MAX_SCORE_LIMIT = 10_000_000;
const MIN_PLAY_DURATION_SEC = 4;
const SESSION_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const RATE_WINDOW_MS = 10 * 60 * 1000;     // 10 minutes
const MAX_SESSIONS_PER_WINDOW = 30;
const MAX_SUBMISSIONS_PER_WINDOW = 12;

let schemaEnsured = false;

async function ensureSchema(db) {
  if (schemaEnsured) return;
  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS scores (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL CHECK(length(name) >= 1 AND length(name) <= 3),
        country TEXT NOT NULL DEFAULT '' CHECK(length(country) <= 2),
        score INTEGER NOT NULL CHECK(score > 0 AND score <= 100000000),
        wave INTEGER NOT NULL DEFAULT 1 CHECK(wave >= 1 AND wave <= 9999),
        dimension INTEGER NOT NULL DEFAULT 4 CHECK(dimension IN (2, 3, 4, 5)),
        play_type TEXT NOT NULL DEFAULT 'manual' CHECK(play_type IN ('manual', 'ai')),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      )
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_scores_rank
        ON scores (score DESC, created_at ASC)
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_scores_dim_rank
        ON scores (dimension, score DESC, created_at ASC)
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS game_sessions (
        token TEXT PRIMARY KEY,
        started_at_ms INTEGER NOT NULL,
        ip_hash TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL DEFAULT 'evolution',
        dimension INTEGER NOT NULL DEFAULT 2,
        used INTEGER NOT NULL DEFAULT 0,
        used_at_ms INTEGER
      )
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_game_sessions_ip_time
        ON game_sessions (ip_hash, started_at_ms DESC)
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_game_sessions_used_ip
        ON game_sessions (ip_hash, used, used_at_ms DESC)
    `),
  ]);
  schemaEnsured = true;
}

function detectCountryCode(request) {
  const raw =
    (typeof request.cf?.country === 'string' && request.cf.country) ||
    request.headers.get('CF-IPCountry') ||
    '';
  const code = raw.trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1') {
    return code;
  }
  return '';
}

function isOriginAllowed(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

async function computeIpHash(request) {
  const ip =
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    '';
  if (!ip) return '';
  const data = new TextEncoder().encode(`hc-pinball-v1:${ip}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < 16; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function generateSessionToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://www.gstatic.com; style-src 'self' 'unsafe-inline'; connect-src 'self' https://cdn.jsdelivr.net; img-src 'self' data: blob:; media-src 'self' data: blob: https://cdn.jsdelivr.net; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
};

function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
      ...SECURITY_HEADERS,
    },
  });
}

function mapScoreRow(row) {
  return {
    id: row.id,
    name: row.name,
    country: row.country || '',
    score: row.score,
    wave: row.wave,
    dimension: row.dimension,
    playType: row.play_type,
    createdAt: row.created_at,
  };
}

async function fetchLeaderboard(db, dimensionParam, limit) {
  const safeLimit = Math.max(1, Math.min(50, Number.isFinite(limit) ? Math.floor(limit) : 20));
  const dimNum = Number(dimensionParam);
  const filterByDim = [2, 3, 4, 5].includes(dimNum);

  if (filterByDim) {
    const [rowsRes, countRes] = await db.batch([
      db
        .prepare(
          `SELECT id, name, country, score, wave, dimension, play_type, created_at
           FROM scores
           WHERE dimension = ?
           ORDER BY score DESC, created_at ASC
           LIMIT ?`
        )
        .bind(dimNum, safeLimit),
      db
        .prepare(`SELECT COUNT(*) AS cnt FROM scores WHERE dimension = ?`)
        .bind(dimNum),
    ]);
    return {
      dimension: String(dimNum),
      totalCount: Number(countRes.results?.[0]?.cnt || 0),
      scores: (rowsRes.results || []).map(mapScoreRow),
    };
  }

  const [rowsRes, countRes] = await db.batch([
    db
      .prepare(
        `SELECT id, name, country, score, wave, dimension, play_type, created_at
         FROM scores
         ORDER BY score DESC, created_at ASC
         LIMIT ?`
      )
      .bind(safeLimit),
    db.prepare(`SELECT COUNT(*) AS cnt FROM scores`),
  ]);

  return {
    dimension: 'all',
    totalCount: Number(countRes.results?.[0]?.cnt || 0),
    scores: (rowsRes.results || []).map(mapScoreRow),
  };
}

async function handleCreateSession(request, env) {
  if (!isOriginAllowed(request)) {
    return jsonResponse(
      { ok: false, reason: 'FORBIDDEN_ORIGIN', messageEn: 'Cross-origin request blocked.', messageJa: '不正な送信元からのリクエストです。' },
      403
    );
  }

  await ensureSchema(env.DB);

  let payload = {};
  try {
    payload = await request.json();
  } catch {
    payload = {};
  }

  const now = Date.now();
  const ipHash = await computeIpHash(request);

  if (ipHash) {
    const recentRes = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM game_sessions WHERE ip_hash = ? AND started_at_ms > ?`
    )
      .bind(ipHash, now - RATE_WINDOW_MS)
      .first();
    if (Number(recentRes?.cnt || 0) >= MAX_SESSIONS_PER_WINDOW) {
      return jsonResponse(
        { ok: false, reason: 'RATE_LIMITED', messageEn: 'Too many sessions started. Please wait a moment.', messageJa: '短時間に開始回数が多すぎます。少し待ってから再度お試しください。' },
        429
      );
    }
  }

  const mode = ['evolution', 'arcade', 'zen'].includes(payload?.mode) ? payload.mode : 'evolution';
  const dimRaw = Number(payload?.dimension ?? 2);
  const dimension = [2, 3, 4, 5].includes(dimRaw) ? dimRaw : 2;
  const token = generateSessionToken();

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO game_sessions (token, started_at_ms, ip_hash, mode, dimension, used)
       VALUES (?, ?, ?, ?, ?, 0)`
    ).bind(token, now, ipHash, mode, dimension),
    env.DB.prepare(`DELETE FROM game_sessions WHERE started_at_ms < ?`).bind(now - SESSION_TTL_MS),
  ]);

  return jsonResponse({ ok: true, sessionToken: token, startedAtMs: now }, 201);
}

async function handleGetScores(request, env) {
  await ensureSchema(env.DB);
  const url = new URL(request.url);
  const dimParam = url.searchParams.get('dimension') || 'all';
  const limitParam = parseInt(url.searchParams.get('limit') || '20', 10);
  const board = await fetchLeaderboard(env.DB, dimParam, limitParam);
  return jsonResponse({ ok: true, ...board });
}

async function handlePostScore(request, env) {
  if (!isOriginAllowed(request)) {
    return jsonResponse(
      { ok: false, reason: 'FORBIDDEN_ORIGIN', messageEn: 'Cross-origin request blocked.', messageJa: '不正な送信元からのリクエストです。' },
      403
    );
  }

  await ensureSchema(env.DB);

  let payload;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse(
      { ok: false, reason: 'INVALID_JSON', messageEn: 'Invalid JSON payload.', messageJa: 'リクエスト形式が不正です。' },
      400
    );
  }

  const rawName = typeof payload?.name === 'string' ? payload.name : '';
  const nameCheck = validatePlayerName(rawName);

  if (!nameCheck.ok) {
    if (nameCheck.reason === 'TOO_LONG') {
      return jsonResponse(
        {
          ok: false,
          reason: 'TOO_LONG',
          messageJa: `名前は半角アルファベット最大 ${MAX_NAME_LENGTH} 文字以内で入力してください。`,
          messageEn: `Player name must be at most ${MAX_NAME_LENGTH} letters (A–Z).`,
        },
        400
      );
    }

    if (nameCheck.reason === 'INVALID_CHARS') {
      return jsonResponse(
        {
          ok: false,
          reason: 'INVALID_CHARS',
          messageJa: '名前は半角アルファベット（A〜Z）のみ入力できます。',
          messageEn: 'Player name must contain English letters (A–Z) only.',
        },
        400
      );
    }

    return jsonResponse(
      {
        ok: false,
        reason: 'EMPTY',
        messageJa: `プレイヤー名を入力してください（英字最大${MAX_NAME_LENGTH}文字）。`,
        messageEn: `Please enter a player name (up to ${MAX_NAME_LENGTH} letters A–Z).`,
      },
      400
    );
  }

  const score = Math.floor(Number(payload?.score));
  if (!Number.isFinite(score) || score <= 0 || score > MAX_SCORE_LIMIT) {
    return jsonResponse(
      {
        ok: false,
        reason: 'INVALID_SCORE',
        messageJa: '登録できる有効なスコアがありません。',
        messageEn: 'Invalid score value.',
      },
      400
    );
  }

  // Anti-cheat Layer 1: Require valid single-use server-issued session token
  const sessionToken = typeof payload?.sessionToken === 'string' ? payload.sessionToken.trim() : '';
  if (!/^[a-f0-9]{64}$/.test(sessionToken)) {
    return jsonResponse(
      {
        ok: false,
        reason: 'INVALID_SESSION',
        messageJa: '有効なプレイセッションが確認できませんでした。ゲームを再開してプレイしてください。',
        messageEn: 'Valid game session required. Please start a new game to submit a score.',
      },
      403
    );
  }

  const now = Date.now();
  const ipHash = await computeIpHash(request);

  // Anti-cheat Layer 2: Per-IP score submission rate limit
  if (ipHash) {
    const subCountRes = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM game_sessions WHERE ip_hash = ? AND used = 1 AND used_at_ms > ?`
    )
      .bind(ipHash, now - RATE_WINDOW_MS)
      .first();
    if (Number(subCountRes?.cnt || 0) >= MAX_SUBMISSIONS_PER_WINDOW) {
      return jsonResponse(
        {
          ok: false,
          reason: 'RATE_LIMITED',
          messageJa: '短時間にスコア登録が多すぎます。少し待ってから再度お試しください。',
          messageEn: 'Too many score submissions. Please wait a few minutes.',
        },
        429
      );
    }
  }

  const session = await env.DB.prepare(
    `SELECT token, started_at_ms, ip_hash, used FROM game_sessions WHERE token = ?`
  )
    .bind(sessionToken)
    .first();

  if (!session) {
    return jsonResponse(
      {
        ok: false,
        reason: 'INVALID_SESSION',
        messageJa: 'セッションが無効か期限切れです。新しくプレイして登録してください。',
        messageEn: 'Game session is invalid or expired. Please start a new run.',
      },
      403
    );
  }

  if (Number(session.used) !== 0) {
    return jsonResponse(
      {
        ok: false,
        reason: 'SESSION_USED',
        messageJa: 'このプレイのスコアはすでに登録済みです。',
        messageEn: 'This game session has already been submitted.',
      },
      403
    );
  }

  // Note: Do not reject on IP change between /api/session and /api/scores, because
  // IPv4/IPv6 dual-stack (Happy Eyeballs) and mobile carrier NAT frequently rotate IPs mid-session.
  // Single-use 256-bit token consumption + elapsed-time/telemetry plausibility + rate limiting still enforce anti-cheat.

  const elapsedMs = now - Number(session.started_at_ms);
  if (elapsedMs > SESSION_TTL_MS) {
    return jsonResponse(
      {
        ok: false,
        reason: 'SESSION_EXPIRED',
        messageJa: 'セッションの有効期限が切れました。新しくプレイして登録してください。',
        messageEn: 'Game session expired. Please start a new run.',
      },
      403
    );
  }

  const elapsedSec = elapsedMs / 1000;
  if (elapsedSec < MIN_PLAY_DURATION_SEC) {
    return jsonResponse(
      {
        ok: false,
        reason: 'TOO_FAST',
        messageJa: 'プレイ時間が短すぎるためスコアを登録できませんでした。',
        messageEn: 'Play duration too short for leaderboard submission.',
      },
      422
    );
  }

  const waveRaw = Math.floor(Number(payload?.wave ?? 1));
  const wave = Number.isFinite(waveRaw) ? Math.max(1, Math.min(9999, waveRaw)) : 1;

  const dimRaw = Number(payload?.dimension ?? 4);
  const dimension = [2, 3, 4, 5].includes(dimRaw) ? dimRaw : 4;

  // Anti-cheat Layer 3: Server-side score, wave, and gameplay telemetry plausibility bounds
  const maxAllowedWave = Math.max(2, Math.floor(elapsedSec / 8) + 2);
  const maxAllowedScoreByTime = Math.round(3500 + elapsedSec * 3200 + wave * 4500);
  const hits = Math.floor(Number(payload?.telemetry?.hits ?? 0));
  const maxCombo = Math.floor(Number(payload?.telemetry?.maxCombo ?? 0));
  const maxAllowedScoreByHits = hits * 4500 + wave * 3500 + 2000;

  if (
    wave > maxAllowedWave ||
    score > maxAllowedScoreByTime ||
    !Number.isFinite(hits) ||
    hits < 1 ||
    !Number.isFinite(maxCombo) ||
    maxCombo < 0 ||
    maxCombo > hits + 2 ||
    score > maxAllowedScoreByHits
  ) {
    return jsonResponse(
      {
        ok: false,
        reason: 'IMPLAUSIBLE_SCORE',
        messageJa: 'スコアの整合性検証に失敗したため登録できませんでした。',
        messageEn: 'Score failed server integrity verification.',
      },
      422
    );
  }

  // Atomically mark session as consumed (prevents concurrent replay)
  const consumeRes = await env.DB.prepare(
    `UPDATE game_sessions SET used = 1, used_at_ms = ? WHERE token = ? AND used = 0`
  )
    .bind(now, sessionToken)
    .run();

  if (Number(consumeRes.meta?.changes ?? 1) === 0) {
    return jsonResponse(
      {
        ok: false,
        reason: 'SESSION_USED',
        messageJa: 'このプレイのスコアはすでに登録済みです。',
        messageEn: 'This game session has already been submitted.',
      },
      403
    );
  }

  const playType = payload?.playType === 'ai' ? 'ai' : 'manual';
  const country = detectCountryCode(request);
  const createdAt = new Date(now).toISOString();

  const insertRes = await env.DB.prepare(
    `INSERT INTO scores (name, country, score, wave, dimension, play_type, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(nameCheck.name, country, score, wave, dimension, playType, createdAt)
    .run();

  const insertedId = insertRes.meta?.last_row_id ?? null;

  const [overallRankRes, dimRankRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT COUNT(*) + 1 AS rank
       FROM scores
       WHERE score > ? OR (score = ? AND created_at < ?)`
    ).bind(score, score, createdAt),
    env.DB.prepare(
      `SELECT COUNT(*) + 1 AS rank
       FROM scores
       WHERE dimension = ? AND (score > ? OR (score = ? AND created_at < ?))`
    ).bind(dimension, score, score, createdAt),
  ]);

  const board = await fetchLeaderboard(env.DB, 'all', 20);

  return jsonResponse(
    {
      ok: true,
      entry: {
        id: insertedId,
        name: nameCheck.name,
        country,
        score,
        wave,
        dimension,
        playType,
        createdAt,
      },
      rank: Number(overallRankRes.results?.[0]?.rank || 1),
      dimensionRank: Number(dimRankRes.results?.[0]?.rank || 1),
      ...board,
    },
    201
  );
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      try {
        await ensureSchema(env.DB);
        const countRes = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM scores').first();
        return jsonResponse({
          ok: true,
          status: 'healthy',
          scoreCount: Number(countRes?.cnt || 0),
          country: detectCountryCode(request),
        });
      } catch (err) {
        return jsonResponse({ ok: false, error: err?.message || 'Database error' }, 500);
      }
    }

    if (url.pathname === '/api/session') {
      try {
        if (request.method === 'POST') {
          return await handleCreateSession(request, env);
        }
        return jsonResponse({ ok: false, reason: 'METHOD_NOT_ALLOWED' }, 405);
      } catch (err) {
        return jsonResponse(
          {
            ok: false,
            reason: 'SERVER_ERROR',
            messageJa: 'セッション作成に失敗しました。',
            messageEn: 'Failed to create game session.',
          },
          500
        );
      }
    }

    if (url.pathname === '/api/scores') {
      try {
        if (request.method === 'GET') {
          return await handleGetScores(request, env);
        }
        if (request.method === 'POST') {
          return await handlePostScore(request, env);
        }
        return jsonResponse({ ok: false, reason: 'METHOD_NOT_ALLOWED' }, 405);
      } catch (err) {
        return jsonResponse(
          {
            ok: false,
            reason: 'SERVER_ERROR',
            messageJa: 'サーバー処理でエラーが発生しました。少し待ってから再度お試しください。',
            messageEn: 'Server error while accessing leaderboard. Please try again.',
          },
          500
        );
      }
    }

    if (env.ASSETS) {
      return withSecurityHeaders(await env.ASSETS.fetch(request));
    }

    return new Response('Not Found', { status: 404 });
  },
};
