import 'dotenv/config';
import net from 'node:net';
import pg from 'pg';

if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === 'function') {
  net.setDefaultAutoSelectFamilyAttemptTimeout(5000);
}

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// pgvector accepts vectors as the text form "[0.1,0.2,...]".
export const toVector = (arr) => `[${arr.join(',')}]`;

// Nearest chunks, optionally limited to one repository ({ repo: "owner/name" }).
export async function searchChunks(embedding, k = 6, { repo = null } = {}) {
  const { rows } = await pool.query(
    `SELECT c.path, c.start_line, c.end_line, c.symbol, c.content,
            r.slug, r.ref, 1 - (c.embedding <=> $1::vector) AS score
       FROM chunks c JOIN repos r ON r.id = c.repo_id
      WHERE ($3::text IS NULL OR r.slug = $3)
   ORDER BY c.embedding <=> $1::vector
      LIMIT $2`,
    [toVector(embedding), k, repo]
  );
  return rows;
}

export async function listRepos() {
  const { rows } = await pool.query(
    `SELECT r.slug, r.url, r.ref, r.files, r.indexed_at, count(c.id)::int AS chunks
       FROM repos r LEFT JOIN chunks c ON c.repo_id = r.id
   GROUP BY r.id ORDER BY r.slug`
  );
  return rows;
}

export async function repoExists(slug) {
  const { rows } = await pool.query('SELECT 1 FROM repos WHERE slug = $1', [slug]);
  return rows.length > 0;
}

// Replaces any earlier index of the same repository, all or nothing.
export async function saveRepo({ slug, url, ref, files, chunks, vectors }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM repos WHERE slug = $1', [slug]);
    const { rows } = await client.query(
      'INSERT INTO repos (slug, url, ref, files) VALUES ($1, $2, $3, $4) RETURNING id',
      [slug, url, ref, files]
    );
    const repoId = rows[0].id;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      await client.query(
        `INSERT INTO chunks (repo_id, path, start_line, end_line, symbol, content, embedding)
         VALUES ($1, $2, $3, $4, $5, $6, $7::vector)`,
        [repoId, c.path, c.startLine, c.endLine, c.symbol, c.content, toVector(vectors[i])]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
