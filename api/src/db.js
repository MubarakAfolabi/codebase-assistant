import "dotenv/config";
import net from "node:net";
import pg from "pg";

if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === "function") {
  net.setDefaultAutoSelectFamilyAttemptTimeout(5000);
}

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// pgvector accepts vectors as the text form "[0.1,0.2,...]".
export const toVector = (arr) => `[${arr.join(",")}]`;

// A repository is visible when it is shared (owner NULL) or it is this visitor's own and has not
// expired. The shared copy wins if the same slug exists both ways. $S is the session id parameter.
const visible = (alias, session) =>
  `(${alias}.owner IS NULL OR (${alias}.owner = ${session} AND ${alias}.expires_at > now()))`;

const READY_ID = `(SELECT r2.id FROM repos r2
                    WHERE r2.slug = $3 AND r2.status = 'ready' AND ${visible("r2", "$4")}
                 ORDER BY (r2.owner IS NOT NULL), r2.id LIMIT 1)`;

// Nearest chunks of one repository ({ repo: "owner/name", sessionId }).
export async function searchChunks(
  embedding,
  k = 6,
  { repo = null, sessionId = null } = {},
) {
  const { rows } = await pool.query(
    `SELECT c.path, c.start_line, c.end_line, c.symbol, c.content,
            r.slug, r.ref, 1 - (c.embedding <=> $1::vector) AS score
       FROM chunks c JOIN repos r ON r.id = c.repo_id
      WHERE c.repo_id = ${READY_ID}
   ORDER BY c.embedding <=> $1::vector
      LIMIT $2`,
    [toVector(embedding), k, repo, sessionId],
  );
  return rows;
}

export async function repoReady(slug, sessionId = null) {
  const { rows } = await pool.query(
    `SELECT 1 FROM repos r2
      WHERE r2.slug = $1 AND r2.status = 'ready' AND ${visible("r2", "$2")}`,
    [slug, sessionId],
  );
  return rows.length > 0;
}

// Shared repositories plus this visitor's own (any status). Ids are shown only for the visitor's own.
export async function listRepos(sessionId = null) {
  const { rows } = await pool.query(
    `SELECT r.id, r.slug, r.url, r.ref, r.files, r.indexed_at, r.status, r.progress_done,
            r.progress_total, r.error, r.expires_at, (r.owner IS NOT NULL) AS mine,
            count(c.id)::int AS chunks
       FROM repos r LEFT JOIN chunks c ON c.repo_id = r.id
      WHERE ${visible("r", "$1")}
   GROUP BY r.id ORDER BY (r.owner IS NOT NULL), r.slug`,
    [sessionId],
  );
  return rows.map(({ id, ...repo }) => (repo.mine ? { id, ...repo } : repo));
}

// ---- Shared repositories (command line) --------------------------------------------------------

// Replaces any earlier shared index of the same repository, all or nothing.
export async function saveRepo({ slug, url, ref, files, chunks, vectors }) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM repos WHERE slug = $1 AND owner IS NULL", [
      slug,
    ]);
    const { rows } = await client.query(
      `INSERT INTO repos (slug, url, ref, files, status, progress_done, progress_total)
       VALUES ($1, $2, $3, $4, 'ready', $5, $5) RETURNING id`,
      [slug, url, ref, files, chunks.length],
    );
    await insertChunks(client, rows[0].id, chunks, vectors);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function insertChunks(client, repoId, chunks, vectors) {
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    await client.query(
      `INSERT INTO chunks (repo_id, path, start_line, end_line, symbol, content, embedding)
       VALUES ($1, $2, $3, $4, $5, $6, $7::vector)`,
      [
        repoId,
        c.path,
        c.startLine,
        c.endLine,
        c.symbol,
        c.content,
        toVector(vectors[i]),
      ],
    );
  }
}

// ---- Visitor repositories (added by link) --------------------------------------------------------

export async function sharedExists(slug) {
  const { rows } = await pool.query(
    `SELECT 1 FROM repos WHERE slug = $1 AND owner IS NULL AND status = 'ready'`,
    [slug],
  );
  return rows.length > 0;
}

export async function findVisitorRepo(slug, sessionId) {
  const { rows } = await pool.query(
    `SELECT id, slug, status, progress_done, progress_total, error, expires_at
       FROM repos WHERE slug = $1 AND owner = $2 AND expires_at > now()`,
    [slug, sessionId],
  );
  return rows[0] ?? null;
}

// Repositories that count against the limit: failed attempts do not.
export async function countVisitorRepos(sessionId) {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM repos
      WHERE owner = $1 AND expires_at > now() AND status <> 'failed'`,
    [sessionId],
  );
  return rows[0].n;
}

export async function createVisitorRepo({ slug, url, sessionId, ttlHours }) {
  const { rows } = await pool.query(
    `INSERT INTO repos (slug, url, owner, status, expires_at)
     VALUES ($1, $2, $3, 'indexing', now() + make_interval(hours => $4)) RETURNING id`,
    [slug, url, sessionId, ttlHours],
  );
  return rows[0].id;
}

export async function setProgress(id, done, total) {
  await pool.query(
    "UPDATE repos SET progress_done = $2, progress_total = $3 WHERE id = $1",
    [id, done, total],
  );
}

export async function finishRepo({ id, ref, files, chunks, vectors }) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await insertChunks(client, id, chunks, vectors);
    await client.query(
      `UPDATE repos SET status = 'ready', ref = $2, files = $3, error = NULL,
              progress_done = $4, progress_total = $4, indexed_at = now()
        WHERE id = $1`,
      [id, ref, files, chunks.length],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// A failed attempt stays for an hour so the page can show why.
export async function failRepo(id, message) {
  await pool.query(
    `UPDATE repos SET status = 'failed', error = $2, expires_at = now() + interval '1 hour' WHERE id = $1`,
    [id, message],
  );
}

export async function deleteVisitorRepo(id, sessionId) {
  const { rowCount } = await pool.query(
    "DELETE FROM repos WHERE id = $1 AND owner = $2",
    [id, sessionId],
  );
  return rowCount > 0;
}

// Removes expired visitor repositories, and "indexing" ones that stopped (the server restarted
// mid-job) after 30 minutes. Returns how many were removed.
export async function deleteExpired() {
  const { rowCount } = await pool.query(
    `DELETE FROM repos
      WHERE (owner IS NOT NULL AND expires_at < now())
         OR (owner IS NOT NULL AND status = 'indexing' AND indexed_at < now() - interval '30 minutes')`,
  );
  return rowCount;
}
