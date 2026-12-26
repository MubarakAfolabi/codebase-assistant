CREATE EXTENSION IF NOT EXISTS vector;

-- One row per indexed GitHub repository.
CREATE TABLE IF NOT EXISTS repos (
  id          SERIAL PRIMARY KEY,
  slug        TEXT NOT NULL,               -- "owner/name"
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

-- Repositories a visitor adds by pasting a link are private to their browser session and expire.
-- owner = NULL means a shared repository indexed from the command line. Safe to re-run.
ALTER TABLE repos ADD COLUMN IF NOT EXISTS owner TEXT;
ALTER TABLE repos ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
ALTER TABLE repos ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ready';  -- indexing | ready | failed
ALTER TABLE repos ADD COLUMN IF NOT EXISTS progress_done INTEGER NOT NULL DEFAULT 0;
ALTER TABLE repos ADD COLUMN IF NOT EXISTS progress_total INTEGER NOT NULL DEFAULT 0;
ALTER TABLE repos ADD COLUMN IF NOT EXISTS error TEXT;
-- The same repository can exist once as shared and once per visitor.
ALTER TABLE repos DROP CONSTRAINT IF EXISTS repos_slug_key;
CREATE UNIQUE INDEX IF NOT EXISTS repos_slug_owner_idx ON repos (slug, COALESCE(owner, ''));
