// Usage: npm run check:embed
// Makes real embedding calls with your current settings, so you can test a key and the provider
// before creating tables or indexing anything.
import { embed } from '../src/llm.js';

const provider = process.env.EMBED_PROVIDER || 'ollama';
const model = process.env.EMBED_MODEL || 'nomic-embed-text';
console.log(`Provider: ${provider}  Model: ${model}`);
try {
  const [code] = await embed('File: src/auth.js (login)\nexport function login(email, password) { return sign(findUser(email)); }', 'document');
  const [query] = await embed('How does a user log in?', 'query');
  const [other] = await embed('File: src/css/theme.css\n.button { color: red; padding: 4px; }', 'document');
  const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  const cos = (a, b) => dot(a, b) / Math.sqrt(dot(a, a) * dot(b, b));
  console.log(`Vector size: ${code.length}`);
  console.log(`Similarity, question vs the login code: ${cos(query, code).toFixed(3)}`);
  console.log(`Similarity, question vs unrelated CSS: ${cos(query, other).toFixed(3)}`);
  console.log(cos(query, code) > cos(query, other) ? 'OK: related code scores higher.' : 'WARNING: related code did not score higher.');
} catch (err) {
  console.error('Failed:', err.message);
  process.exitCode = 1;
}
