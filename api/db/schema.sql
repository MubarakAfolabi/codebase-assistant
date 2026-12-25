CREATE EXTENSION IF NOT EXISTS vector;

-- One row per indexed GitHub repository.
CREATE TABLE IF NOT EXISTS repos (
  id          SERIAL PRIMARY KEY,
  slug        TEXT UNIQUE NOT NULL,        -- "owner/name"
  url         TEXT NOT NULL,
  ref         TEXT,                        -- branch or commit that was indexed
  files       INTEGER NOT NULL DEFAULT 0,
  indexed_at  TIMESTAMPTZ DEFAULT now()
);

-- 768 dimensions matches nomic-embed-text and Gemini at 768. Change it if you change the model.
CREATE TABLE IF NOT EXISTS chunks (
  id          SERIAL PRIMARY KEY,
  repo_id     INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  path        TEXT NOT NULL,
  start_line  INTEGER NOT NULL,
  end_line    INTEGER NOT NULL,
  symbol      TEXT,
  content     TEXT NOT NULL,
  embedding   vector(768) NOT NULL
);

CREATE INDEX IF NOT EXISTS chunks_repo_idx ON chunks (repo_id);
CREATE INDEX IF NOT EXISTS chunks_embedding_idx
  ON chunks USING hnsw (embedding vector_cosine_ops);
