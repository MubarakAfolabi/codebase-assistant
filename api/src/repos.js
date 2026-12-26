// Adding a repository by link: validation, limits, and the background job. The database and the
// indexing steps are passed in, so this file has no database or network imports.
import { parseRepoUrl } from "./github.js";
import { isValidSessionId } from "./session.js";
import { IndexError } from "./indexer.js";

const fail = (status, error) => ({ status, body: { error } });

export const publicRepo = (row) => ({
  id: row.id,
  slug: row.slug,
  status: row.status,
  progress_done: row.progress_done ?? 0,
  progress_total: row.progress_total ?? 0,
  error: row.error ?? null,
  expires_at: row.expires_at ?? null,
});

// Handles POST /repos. Returns { status, body } for the route to send.
export async function addRepo({
  url,
  sessionId,
  store,
  slots,
  config,
  runJob,
}) {
  if (!isValidSessionId(sessionId))
    return fail(400, "Missing or invalid session.");
  const target = parseRepoUrl(url);
  if (!target)
    return fail(
      400,
      "Enter a public GitHub link, like https://github.com/owner/name.",
    );

  // Already available to everyone: nothing to index.
  if (await store.sharedExists(target.slug)) {
    return {
      status: 200,
      body: { repo: { slug: target.slug, status: "ready", shared: true } },
    };
  }

  const own = await store.findVisitorRepo(target.slug, sessionId);
  if (own && own.status !== "failed") {
    return {
      status: own.status === "ready" ? 200 : 202,
      body: { repo: publicRepo(own) },
    };
  }
  if (own) await store.deleteVisitorRepo(own.id, sessionId); // a failed attempt: start over

  if ((await store.countVisitorRepos(sessionId)) >= config.maxRepos) {
    return fail(
      409,
      `You can add up to ${config.maxRepos} repositories. Remove one first.`,
    );
  }
  if (!slots.tryAcquire()) {
    return fail(
      503,
      "The server is busy indexing another repository. Try again in a minute.",
    );
  }

  let id;
  try {
    id = await store.createVisitorRepo({
      slug: target.slug,
      url: `https://github.com/${target.slug}`,
      sessionId,
      ttlHours: config.ttlHours,
    });
  } catch (err) {
    slots.release();
    throw err;
  }
  // Not awaited: the visitor polls GET /repos for progress.
  runJob(id, target).finally(() => slots.release());
  return {
    status: 202,
    body: {
      repo: {
        id,
        slug: target.slug,
        status: "indexing",
        progress_done: 0,
        progress_total: 0,
        error: null,
      },
    },
  };
}

// The background job for one repository. It never throws: failures are saved on the repository
// so the page can show them.
export function createJob({ store, build, log = console.error }) {
  return async function runJob(id, target) {
    try {
      const result = await build(target, {
        onTotal: (total) => store.setProgress(id, 0, total),
        onProgress: (done, total) => store.setProgress(id, done, total),
      });
      await store.finishRepo({
        id,
        ref: result.commit || target.ref,
        ...result,
      });
    } catch (err) {
      const known = err instanceof IndexError;
      if (!known) log("index job failed:", err?.message || err);
      try {
        await store.failRepo(
          id,
          known
            ? err.message
            : "Something went wrong while indexing. Please try again later.",
        );
      } catch (saveErr) {
        log("could not save the failure:", saveErr?.message || saveErr);
      }
    }
  };
}
