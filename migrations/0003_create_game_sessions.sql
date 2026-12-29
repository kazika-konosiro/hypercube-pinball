-- Migration 0003: Single-use server-verified game sessions for anti-cheat score integrity
CREATE TABLE IF NOT EXISTS game_sessions (
  token TEXT PRIMARY KEY,
  started_at_ms INTEGER NOT NULL,
  ip_hash TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'evolution',
  dimension INTEGER NOT NULL DEFAULT 2,
  used INTEGER NOT NULL DEFAULT 0,
  used_at_ms INTEGER
);

CREATE INDEX IF NOT EXISTS idx_game_sessions_ip_time
  ON game_sessions (ip_hash, started_at_ms DESC);

CREATE INDEX IF NOT EXISTS idx_game_sessions_used_ip
  ON game_sessions (ip_hash, used, used_at_ms DESC);
