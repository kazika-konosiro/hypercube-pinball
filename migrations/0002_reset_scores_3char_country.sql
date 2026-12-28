-- Reset existing rankings and recreate scores table with 3-char name limit and IP country code
DROP TABLE IF EXISTS scores;

CREATE TABLE scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK(length(name) >= 1 AND length(name) <= 3),
  country TEXT NOT NULL DEFAULT '' CHECK(length(country) <= 2),
  score INTEGER NOT NULL CHECK(score > 0 AND score <= 100000000),
  wave INTEGER NOT NULL DEFAULT 1 CHECK(wave >= 1 AND wave <= 9999),
  dimension INTEGER NOT NULL DEFAULT 4 CHECK(dimension IN (2, 3, 4, 5)),
  play_type TEXT NOT NULL DEFAULT 'manual' CHECK(play_type IN ('manual', 'ai')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_scores_rank
  ON scores (score DESC, created_at ASC);

CREATE INDEX idx_scores_dim_rank
  ON scores (dimension, score DESC, created_at ASC);
