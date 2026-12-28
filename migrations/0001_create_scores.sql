CREATE TABLE IF NOT EXISTS scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK(length(name) >= 1 AND length(name) <= 8),
  score INTEGER NOT NULL CHECK(score > 0 AND score <= 100000000),
  wave INTEGER NOT NULL DEFAULT 1 CHECK(wave >= 1 AND wave <= 9999),
  dimension INTEGER NOT NULL DEFAULT 4 CHECK(dimension IN (2, 3, 4, 5)),
  play_type TEXT NOT NULL DEFAULT 'manual' CHECK(play_type IN ('manual', 'ai')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_scores_rank
  ON scores (score DESC, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_scores_dim_rank
  ON scores (dimension, score DESC, created_at ASC);
