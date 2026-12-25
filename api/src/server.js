import 'dotenv/config';
import express from 'express';
import { searchChunks, listRepos, repoExists } from './db.js';
import { embed, generate } from './llm.js';
import { createCodeRag } from './rag.js';
import { createRateLimiter } from './ratelimit.js';

const ask = createCodeRag({
  embed,
  search: searchChunks,
  generate,
  config: {
    k: Number(process.env.TOP_K || 6),
    minScore: Number(process.env.MIN_SCORE || 0.4),
    checkReferences: process.env.CHECK_REFERENCES !== 'off',
  },
});

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '10kb' }));

app.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', process.env.ALLOWED_ORIGIN || 'http://localhost:3000');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  res.set('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const limiter = createRateLimiter({ limit: Number(process.env.RATE_LIMIT_PER_MIN || 20), windowMs: 60_000 });
setInterval(limiter.sweep, 5 * 60_000).unref();

app.get('/health', (req, res) => res.json({ ok: true }));

app.get('/repos', async (req, res) => {
  try {
    res.json({ repos: await listRepos() });
  } catch (err) {
    console.error('repos error:', err.message);
    res.status(500).json({ error: 'Could not load the repository list.' });
  }
});

app.post('/chat', limiter, async (req, res) => {
  const { question, repo } = req.body ?? {};
  try {
    if (typeof repo !== 'string' || !(await repoExists(repo))) {
      return res.status(400).json({ error: 'Choose one of the indexed repositories.' });
    }
    res.json(await ask(question, { repo }));
  } catch (err) {
    console.error('chat error:', err.message);
    res.status(502).json({ error: 'The assistant could not answer right now. Please try again.' });
  }
});

app.use((err, req, res, next) => {
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large.' });
  next(err);
});

const port = Number(process.env.PORT || 4000);
app.listen(port, () => console.log(`API listening on http://localhost:${port}`));
