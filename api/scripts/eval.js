// Usage: npm run eval            (the repository must be indexed first: npm run index -- --dir ../fixtures/shop-api)
// Asks every question in eval/questions.json and grades the answer. Needs the database and models.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, searchChunks } from '../src/db.js';
import { embed, generate } from '../src/llm.js';
import { createCodeRag } from '../src/rag.js';
import { gradeResult, summarise } from '../src/grade.js';
import { describeError } from '../src/errors.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { repo, questions } = JSON.parse(fs.readFileSync(path.join(root, 'eval/questions.json'), 'utf8'));
const ask = createCodeRag({
  embed, search: searchChunks, generate,
  config: { k: Number(process.env.TOP_K || 6), minScore: Number(process.env.MIN_SCORE || 0.4), checkReferences: process.env.CHECK_REFERENCES !== 'off' },
});

async function main() {
  const rows = [];
  let errors = 0;
  for (const q of questions) {
    const started = Date.now();
    try {
      const result = await ask(q.q, { repo });
      const grade = gradeResult(q, result);
      errors = 0;
      rows.push({ ...q, grade, status: result.status, reason: result.reason, cited: (result.sources ?? []).map((s) => s.path), answer: result.answer, ms: Date.now() - started });
      console.log(`${grade.padEnd(8)} ${result.status.padEnd(10)} ${q.q}`);
    } catch (err) {
      console.log(`error    ${q.q}\n         ${describeError(err)}`);
      if (++errors >= 3) { console.error('Stopping: 3 errors in a row. Fix the cause first (is the repository indexed? are the models reachable?).'); return; }
    }
  }
  const s = summarise(rows);
  console.log(`\nAnswerable: ${s.correct}/${s.answerable} correct, ${s.wrong} wrong, ${s.refused} refused`);
  console.log(`Not covered: ${s.declinedOk}/${s.notCovered} correctly declined, ${s.madeUp} made up`);
  const dir = path.join(root, 'eval/results');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `results-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify({ repo, summary: s, rows }, null, 2));
  console.log(`Saved ${path.relative(root, file)}`);
}

main().catch((err) => { console.error(describeError(err)); process.exitCode = 1; }).finally(() => pool.end());
