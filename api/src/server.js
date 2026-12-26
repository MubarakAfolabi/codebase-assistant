import "dotenv/config";
import express from "express";
import {
  searchChunks,
  listRepos,
  repoReady,
  sharedExists,
  findVisitorRepo,
  countVisitorRepos,
  createVisitorRepo,
  setProgress,
  finishRepo,
  failRepo,
  deleteVisitorRepo,
  deleteExpired,
} from "./db.js";
import { embed, generate } from "./llm.js";
import { createCodeRag } from "./rag.js";
import { createRateLimiter } from "./ratelimit.js";
import { isValidSessionId } from "./session.js";
import { createSlots } from "./jobs.js";
import { addRepo, createJob } from "./repos.js";
import { buildIndex } from "./indexer.js";
import { chunkFile, embedText } from "./chunk.js";
import { downloadRepo, extractFiles } from "./github.js";

const ask = createCodeRag({
  embed,
  search: searchChunks,
  generate,
  config: {
    k: Number(process.env.TOP_K || 6),
    minScore: Number(process.env.MIN_SCORE || 0.4),
    checkReferences: process.env.CHECK_REFERENCES !== "off",
  },
});

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "10kb" }));

app.use((req, res, next) => {
  res.set(
    "Access-Control-Allow-Origin",
    process.env.ALLOWED_ORIGIN || "http://localhost:3000",
  );
  res.set("Access-Control-Allow-Headers", "Content-Type, X-Session-Id");
  res.set("Access-Control-Allow-Methods", "POST, GET, DELETE, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

const limiter = createRateLimiter({
  limit: Number(process.env.RATE_LIMIT_PER_MIN || 20),
  windowMs: 60_000,
});
setInterval(limiter.sweep, 5 * 60_000).unref();

app.get("/health", (req, res) => res.json({ ok: true }));

// A visitor's session id (random, kept in the browser). Missing or malformed means "shared repos only".
const sessionOf = (req) => {
  const id = req.get("x-session-id");
  return isValidSessionId(id) ? id : null;
};

app.get("/repos", async (req, res) => {
  try {
    res.json({ repos: await listRepos(sessionOf(req)) });
  } catch (err) {
    console.error("repos error:", err.message);
    res.status(500).json({ error: "Could not load the repository list." });
  }
});

// ---- Adding a repository by link -----------------------------------------------------------------

const repoConfig = {
  maxRepos: Number(process.env.REPO_MAX_PER_VISITOR || 3),
  ttlHours: Number(process.env.REPO_TTL_HOURS || 24),
};
const limits = {
  maxFiles: Number(process.env.REPO_MAX_FILES || 150),
  maxChunks: Number(process.env.REPO_MAX_CHUNKS || 300),
  maxArchiveMB: Number(process.env.REPO_MAX_ARCHIVE_MB || 15),
  batch: 16,
};
const slots = createSlots(Number(process.env.REPO_MAX_CONCURRENT || 1));
const store = {
  sharedExists,
  findVisitorRepo,
  countVisitorRepos,
  createVisitorRepo,
  setProgress,
  finishRepo,
  failRepo,
  deleteVisitorRepo,
};
const runJob = createJob({
  store,
  build: (target, hooks) =>
    buildIndex({
      target,
      download: downloadRepo,
      extract: extractFiles,
      chunk: chunkFile,
      embedText,
      embed,
      limits,
      ...hooks,
    }),
});
const addLimiter = createRateLimiter({
  limit: Number(process.env.REPO_ADD_LIMIT_PER_HOUR || 5),
  windowMs: 3_600_000,
});
setInterval(addLimiter.sweep, 5 * 60_000).unref();

app.post("/repos", addLimiter, async (req, res) => {
  try {
    const { status, body } = await addRepo({
      url: req.body?.url,
      sessionId: sessionOf(req),
      store,
      slots,
      config: repoConfig,
      runJob,
    });
    res.status(status).json(body);
  } catch (err) {
    console.error("add repo error:", err.message);
    res
      .status(500)
      .json({ error: "Could not start indexing. Please try again." });
  }
});

app.delete("/repos/:id", async (req, res) => {
  const sessionId = sessionOf(req);
  const id = Number(req.params.id);
  if (!sessionId || !Number.isInteger(id)) return res.sendStatus(404);
  try {
    res.sendStatus((await deleteVisitorRepo(id, sessionId)) ? 204 : 404);
  } catch (err) {
    console.error("delete repo error:", err.message);
    res.status(500).json({ error: "Could not remove that repository." });
  }
});

app.post("/chat", limiter, async (req, res) => {
  const { question, repo } = req.body ?? {};
  const sessionId = sessionOf(req);
  try {
    if (typeof repo !== "string" || !(await repoReady(repo, sessionId))) {
      return res
        .status(400)
        .json({ error: "Choose one of the available repositories." });
    }
    res.json(await ask(question, { repo, sessionId }));
  } catch (err) {
    console.error("chat error:", err.message);
    res.status(502).json({
      error: "The assistant could not answer right now. Please try again.",
    });
  }
});

app.use((err, req, res, next) => {
  if (err?.type === "entity.parse.failed")
    return res.status(400).json({ error: "Invalid JSON." });
  if (err?.type === "entity.too.large")
    return res.status(413).json({ error: "Request too large." });
  next(err);
});

// Remove expired visitor repositories now and every 10 minutes.
const sweep = () =>
  deleteExpired().catch((err) => console.error("sweep:", err.message));
sweep();
setInterval(sweep, 10 * 60_000).unref();

const port = Number(process.env.PORT || 4000);
app.listen(port, () =>
  console.log(`API listening on http://localhost:${port}`),
);
