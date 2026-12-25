import test from 'node:test';
import assert from 'node:assert/strict';
import {
  admitsMissing, createCodeRag, extractCitations, extractReferences, findUnsupportedReferences, githubUrl, makeExcerpt,
} from '../src/rag.js';
import { buildAnswerMessages } from '../src/prompts.js';

const snippet = (over = {}) => ({
  path: 'src/auth.js', start_line: 10, end_line: 20, symbol: 'login', slug: 'a/b', ref: 'abc123',
  content: 'export function login(email, password) {\n  const user = findUser(email);\n  return sign(user.id);\n}',
  score: 0.7, ...over,
});

const make = (reply, hits = [snippet()], config = {}) =>
  createCodeRag({
    embed: async () => [[0, 1]],
    search: async () => hits,
    generate: async () => reply,
    config,
  });

test('extractCitations', () => {
  assert.deepEqual(extractCitations('a [1] b [2][3] c [9]', 3), [1, 2, 3]);
  assert.deepEqual(extractCitations('x [1, 2] y [3-4]', 4), [1, 2, 3, 4]);
  assert.deepEqual(extractCitations('arr[0] no cite', 3), []);
});

test('extractReferences finds paths and identifiers, ignores language words', () => {
  const refs = extractReferences('`login` in `src/auth.js` calls `findUser(email)` and `async`. Run `npm start`.');
  assert.ok(refs.includes('login'));
  assert.ok(refs.includes('src/auth.js'));
  assert.ok(refs.includes('findUser'));
  assert.ok(refs.includes('email'));
  assert.ok(!refs.includes('async'));
  assert.ok(!refs.includes('npm'));
});

test('a bare file name is checked as a file, not as a word', () => {
  const s = [snippet({ path: 'src/server.js', content: 'const config = load();' })];
  assert.deepEqual(findUnsupportedReferences('Settings live in `config.js`.', s), ['config.js']);
  assert.deepEqual(findUnsupportedReferences('Settings load in `server.js`.', s), []);
  assert.deepEqual(findUnsupportedReferences('See `src/server.js`.', s), []);
});

test('findUnsupportedReferences flags names that are not in the snippets', () => {
  const answer = '`login` calls `sendEmail` in `src/mail.js`.';
  assert.deepEqual(findUnsupportedReferences(answer, [snippet()]).sort(), ['sendEmail', 'src/mail.js']);
  assert.deepEqual(findUnsupportedReferences('`login` is in `src/auth.js`.', [snippet()]), []);
});

test('prompt shows path, line range and symbol for each snippet', () => {
  const [, user] = buildAnswerMessages('How?', [snippet()]);
  assert.match(user.content, /\[1\] src\/auth\.js:10-20 \(login\)/);
});

test('ok: cited answer returns sources with path, lines and a GitHub link', async () => {
  const ask = make('`login` in `src/auth.js` finds the user and signs a token. [1]');
  const r = await ask('How does login work?', { repo: 'a/b' });
  assert.equal(r.status, 'ok');
  assert.equal(r.sources.length, 1);
  assert.equal(r.sources[0].path, 'src/auth.js');
  assert.equal(r.sources[0].startLine, 10);
  assert.equal(r.sources[0].url, 'https://github.com/a/b/blob/abc123/src/auth.js#L10-L20');
});

test('unverified: answer names a function that is not in the retrieved code', async () => {
  const ask = make('`login` then calls `sendWelcomeEmail`. [1]');
  const r = await ask('How does login work?');
  assert.equal(r.status, 'unverified');
  assert.deepEqual(r.unsupported_claims, ['sendWelcomeEmail']);
  assert.equal(r.sources.length, 0);
});

test('reference check can be turned off', async () => {
  const ask = make('`login` then calls `sendWelcomeEmail`. [1]', [snippet()], { checkReferences: false });
  assert.equal((await ask('q')).status, 'ok');
});

test('not_sure when nothing scores above the threshold', async () => {
  const ask = make('x [1]', [snippet({ score: 0.2 })]);
  const r = await ask('Unrelated question');
  assert.equal(r.status, 'not_sure');
  assert.equal(r.reason, 'no_relevant_snippets');
});

test('not_sure when the model says NOT_COVERED or gives no citation', async () => {
  assert.equal((await make('NOT_COVERED')('q')).reason, 'model_not_covered');
  assert.equal((await make('It logs the user in.')('q')).reason, 'no_citations');
});

test('invalid question; question is cut to the maximum length', async () => {
  assert.equal((await make('x')('   ')).status, 'invalid');
  let seen = '';
  const ask = createCodeRag({
    embed: async (q) => { seen = q; return [[0]]; },
    search: async () => [], generate: async () => '', config: { maxQuestionLength: 10 },
  });
  await ask('abcdefghijklmnop');
  assert.equal(seen, 'abcdefghij');
});

test('githubUrl and makeExcerpt', () => {
  assert.equal(githubUrl({ slug: 'a/b', path: 'x.js', start_line: 1, end_line: 2 }), 'https://github.com/a/b/blob/HEAD/x.js#L1-L2');
  assert.equal(githubUrl({ path: 'x.js' }), null);
  assert.equal(githubUrl({ slug: 'local/shop-api', path: 'x.js', start_line: 1, end_line: 2 }), null);
  const long = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');
  const ex = makeExcerpt(long, 100);
  assert.ok(ex.length <= 102);
  assert.ok(ex.endsWith('…'));
  assert.ok(!ex.slice(0, -2).endsWith('lin'));
});

test('admitsMissing catches hedged answers but not normal ones', () => {
  assert.equal(admitsMissing('The limit is set in `config`, but its value is not shown in the provided snippets. [5]'), true);
  assert.equal(admitsMissing('I cannot determine this from the snippets.'), true);
  assert.equal(admitsMissing('The snippets do not specify a limit.'), true);
  assert.equal(admitsMissing('`login` finds the user and signs a token. [1]'), false);
  assert.equal(admitsMissing('A cart over the limit is refused with "Cart is full". [1]'), false);
  assert.equal(admitsMissing('Passwords are not stored in plain text; they are hashed with sha256. [1]'), false);
});

test('a hedged answer comes back as not_sure, not ok', async () => {
  const ask = make('The value is not shown in the provided snippets. [1]');
  const r = await ask('What is the limit?');
  assert.equal(r.status, 'not_sure');
  assert.equal(r.reason, 'model_hedged');
});
