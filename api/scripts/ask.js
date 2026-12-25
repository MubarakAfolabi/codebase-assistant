// Usage: npm run ask -- owner/name "How does routing work?"
import { pool, searchChunks } from '../src/db.js';
import { embed, generate } from '../src/llm.js';
import { createCodeRag } from '../src/rag.js';
import { describeError } from '../src/errors.js';

const ask = createCodeRag({
  embed,
  search: searchChunks,
  generate,
  config: {
    k: Number(process.env.TOP_K || 6),
    minScore: Number(process.env.MIN_SCORE || 0.4),
    checkReferences: process.env.CHECK_REFERENCES !== 'off',
    debug: process.env.DEBUG_RAG === 'true',
  },
});

async function main() {
  const [repo, ...rest] = process.argv.slice(2);
  const question = rest.join(' ').trim();
  if (!repo || !question) {
    console.log('Usage: npm run ask -- owner/name "your question"');
    return;
  }
  const result = await ask(question, { repo });
  console.log(`\n[${result.status}${result.reason ? ': ' + result.reason : ''}]\n`);
  console.log(result.answer);
  if (result.unsupported_claims?.length) console.log(`\nNot found in the code: ${result.unsupported_claims.join(', ')}`);
  if (result.draft) console.log('\n--- DEBUG: withheld answer ---\n' + result.draft);
  for (const s of result.sources) {
    console.log(`\n  [${s.n}] ${s.path}:${s.startLine}-${s.endLine}${s.symbol ? ` (${s.symbol})` : ''}  score ${s.score}\n      ${s.url}`);
  }
  console.log();
}

main()
  .catch((err) => { console.error(describeError(err)); process.exitCode = 1; })
  .finally(() => pool.end());
