import test from 'node:test';
import assert from 'node:assert/strict';
import { addRepo, createJob, publicRepo } from '../src/repos.js';
import { buildIndex, IndexError } from '../src/indexer.js';
import { createSlots } from '../src/jobs.js';
import { isValidSessionId } from '../src/session.js';

const SESSION = 'abcdefghijklmnop-1234';
const config = { maxRepos: 2, ttlHours: 24 };

function fakeStore(over = {}) {
  const calls = [];
  return {
    calls,
    sharedExists: async () => false,
    findVisitorRepo: async () => null,
    countVisitorRepos: async () => 0,
    createVisitorRepo: async (args) => { calls.push(['create', args]); return 7; },
    deleteVisitorRepo: async (id) => { calls.push(['delete', id]); return true; },
    setProgress: async (id, d, t) => calls.push(['progress', id, d, t]),
    finishRepo: async (args) => calls.push(['finish', args.id, args.chunks.length, args.ref]),
    failRepo: async (id, msg) => calls.push(['fail', id, msg]),
    ...over,
  };
}

const call = (over = {}) => {
  const store = over.store ?? fakeStore();
  const slots = over.slots ?? createSlots(1);
  let started = null;
  const runJob = over.runJob ?? ((id, target) => { started = [id, target.slug]; return Promise.resolve(); });
  const p = addRepo({
    url: 'https://github.com/a/b', sessionId: SESSION, store, slots, config, runJob, ...over.args,
  });
  return p.then((r) => ({ ...r, store, slots, started: () => started }));
};

test('session ids', () => {
  assert.equal(isValidSessionId(SESSION), true);
  assert.equal(isValidSessionId('short'), false);
  assert.equal(isValidSessionId('has spaces and is long enough'), false);
  assert.equal(isValidSessionId(undefined), false);
});

test('rejects a missing session and a bad link', async () => {
  assert.equal((await call({ args: { sessionId: null } })).status, 400);
  const r = await call({ args: { url: 'https://evil.com/a/b' } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /github\.com/);
});

test('starts a job and answers 202 with an indexing repo', async () => {
  const r = await call();
  assert.equal(r.status, 202);
  assert.deepEqual(r.body.repo, { id: 7, slug: 'a/b', status: 'indexing', progress_done: 0, progress_total: 0, error: null });
  assert.deepEqual(r.started(), [7, 'a/b']);
  assert.deepEqual(r.store.calls[0], ['create', { slug: 'a/b', url: 'https://github.com/a/b', sessionId: SESSION, ttlHours: 24 }]);
});

test('a shared repository needs no indexing', async () => {
  const r = await call({ store: fakeStore({ sharedExists: async () => true }) });
  assert.equal(r.status, 200);
  assert.equal(r.body.repo.shared, true);
  assert.equal(r.started(), null);
});

test('asking again for your own repo returns it instead of indexing twice', async () => {
  const row = { id: 3, slug: 'a/b', status: 'indexing', progress_done: 10, progress_total: 50 };
  const r = await call({ store: fakeStore({ findVisitorRepo: async () => row }) });
  assert.equal(r.status, 202);
  assert.equal(r.body.repo.progress_done, 10);
  assert.equal(r.started(), null);
  const ready = await call({ store: fakeStore({ findVisitorRepo: async () => ({ ...row, status: 'ready' }) }) });
  assert.equal(ready.status, 200);
});

test('a failed attempt is removed and tried again', async () => {
  const store = fakeStore({ findVisitorRepo: async () => ({ id: 3, slug: 'a/b', status: 'failed', error: 'x' }) });
  const r = await call({ store });
  assert.equal(r.status, 202);
  assert.deepEqual(store.calls[0], ['delete', 3]);
});

test('limits: too many repositories, and a busy server', async () => {
  const full = await call({ store: fakeStore({ countVisitorRepos: async () => 2 }) });
  assert.equal(full.status, 409);
  assert.match(full.body.error, /up to 2/);

  const slots = createSlots(1);
  slots.tryAcquire();
  const busy = await call({ slots });
  assert.equal(busy.status, 503);
  assert.equal(busy.started(), null);
});

test('the slot is released when the job ends, and when saving the row fails', async () => {
  const slots = createSlots(1);
  let finish;
  const runJob = () => new Promise((resolve) => { finish = resolve; });
  await call({ slots, runJob });
  assert.equal(slots.used, 1);
  finish();
  await new Promise((r) => setImmediate(r));
  assert.equal(slots.used, 0);

  const slots2 = createSlots(1);
  await assert.rejects(call({ slots: slots2, store: fakeStore({ createVisitorRepo: async () => { throw new Error('db down'); } }) }), /db down/);
  assert.equal(slots2.used, 0);
});

test('publicRepo exposes only the fields the page needs', () => {
  const out = publicRepo({ id: 1, slug: 'a/b', status: 'ready', owner: 'secret', url: 'x', progress_done: 5, progress_total: 5 });
  assert.deepEqual(Object.keys(out).sort(), ['error', 'expires_at', 'id', 'progress_done', 'progress_total', 'slug', 'status']);
});

// ---- indexer and job ---------------------------------------------------------------------------

const deps = (over = {}) => ({
  target: { owner: 'a', repo: 'b', slug: 'a/b', ref: null },
  download: async () => Buffer.from('archive'),
  extract: () => ({ files: [{ path: 'a.js', text: 'x' }, { path: 'b.js', text: 'y' }], commit: 'abc123' }),
  chunk: (path) => [{ path, startLine: 1, endLine: 1, symbol: null, content: path }, { path, startLine: 2, endLine: 2, symbol: null, content: path }],
  embedText: (c) => c.content,
  embed: async (texts) => texts.map(() => [0, 1]),
  limits: { maxFiles: 10, maxChunks: 10, batch: 3, maxArchiveMB: 5 },
  ...over,
});

test('buildIndex reports progress in batches and returns vectors for every chunk', async () => {
  const seen = [];
  const out = await buildIndex(deps({ onTotal: (t) => seen.push(['total', t]), onProgress: (d, t) => seen.push([d, t]) }));
  assert.equal(out.chunks.length, 4);
  assert.equal(out.vectors.length, 4);
  assert.equal(out.commit, 'abc123');
  assert.deepEqual(seen, [['total', 4], [3, 4], [4, 4]]);
});

test('buildIndex stops before embedding when the repo is too big or empty', async () => {
  let embedded = false;
  const embed = async (t) => { embedded = true; return t.map(() => [0]); };
  await assert.rejects(buildIndex(deps({ embed, limits: { maxFiles: 10, maxChunks: 3, batch: 3 } })), /more than the 3 allowed/);
  assert.equal(embedded, false);
  await assert.rejects(buildIndex(deps({ extract: () => ({ files: [], commit: null }) })), /No readable source files/);
});

test('buildIndex turns a download failure into a friendly IndexError', async () => {
  const download = async () => { throw new Error('Repository not found (or private): a/b'); };
  await assert.rejects(buildIndex(deps({ download })), (e) => e instanceof IndexError && /private/.test(e.message));
});

test('createJob saves progress and finishes the repository', async () => {
  const store = fakeStore();
  const job = createJob({ store, build: (target, hooks) => buildIndex(deps({ ...hooks })) });
  await job(7, { slug: 'a/b', ref: null });
  assert.deepEqual(store.calls.filter((c) => c[0] === 'progress').at(-1), ['progress', 7, 4, 4]);
  assert.deepEqual(store.calls.at(-1), ['finish', 7, 4, 'abc123']);
});

test('createJob saves a known failure message as is, and hides unexpected errors', async () => {
  const store = fakeStore();
  await createJob({ store, build: async () => { throw new IndexError('Too big.'); } })(7, {});
  assert.deepEqual(store.calls.at(-1), ['fail', 7, 'Too big.']);

  const logged = [];
  const store2 = fakeStore();
  await createJob({ store: store2, log: (...a) => logged.push(a.join(' ')), build: async () => { throw new Error('ECONNRESET 10.0.0.5'); } })(8, {});
  const msg = store2.calls.at(-1)[2];
  assert.doesNotMatch(msg, /ECONNRESET|10\.0/);
  assert.match(logged[0], /ECONNRESET/);
});
