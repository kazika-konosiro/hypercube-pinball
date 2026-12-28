import { MAX_NAME_LENGTH, validatePlayerName } from './profanity.js';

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

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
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

async function handleGetScores(request, env) {
  await ensureSchema(env.DB);
  const url = new URL(request.url);
  const dimParam = url.searchParams.get('dimension') || 'all';
  const limitParam = parseInt(url.searchParams.get('limit') || '20', 10);
  const board = await fetchLeaderboard(env.DB, dimParam, limitParam);
  return jsonResponse({ ok: true, ...board });
}

async function handlePostScore(request, env) {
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
    if (nameCheck.reason === 'INAPPROPRIATE_NAME') {
      return jsonResponse(
        {
          ok: false,
          disqualified: true,
          awardedScore: 0,
          clearedName: '',
          category: nameCheck.category,
          reason: 'INAPPROPRIATE_NAME',
          messageJa:
            '不適切な表現（卑猥・暴力的ワード）が検出されたため、名前を削除し得点なし（0点・ランキング登録不可）としました。',
          messageEn:
            'Inappropriate language (obscene or violent wording) detected. Your name was cleared and this run was voided (0 pts, not recorded).',
        },
        422
      );
    }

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
  if (!Number.isFinite(score) || score <= 0 || score > 100_000_000) {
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

  const waveRaw = Math.floor(Number(payload?.wave ?? 1));
  const wave = Number.isFinite(waveRaw) ? Math.max(1, Math.min(9999, waveRaw)) : 1;

  const dimRaw = Number(payload?.dimension ?? 4);
  const dimension = [2, 3, 4, 5].includes(dimRaw) ? dimRaw : 4;

  const playType = payload?.playType === 'ai' ? 'ai' : 'manual';
  const country = detectCountryCode(request);
  const createdAt = new Date().toISOString();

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
      return env.ASSETS.fetch(request);
    }

    return new Response('Not Found', { status: 404 });
  },
};
