import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { shouldIndex, looksBinary } from '../src/files.js';
import { parseRepoUrl, extractFiles, downloadRepo } from '../src/github.js';

test('parseRepoUrl accepts the common shapes', () => {
  assert.deepEqual(parseRepoUrl('expressjs/express'), { owner: 'expressjs', repo: 'express', ref: null, slug: 'expressjs/express' });
  assert.equal(parseRepoUrl('https://github.com/vercel/next.js').repo, 'next.js');
  assert.equal(parseRepoUrl('https://github.com/a/b.git').repo, 'b');
  assert.equal(parseRepoUrl('https://github.com/a/b/tree/dev').ref, 'dev');
  assert.equal(parseRepoUrl('https://github.com/a/b/').slug, 'a/b');
  assert.equal(parseRepoUrl('https://evil.com/a/b'), null);
  assert.equal(parseRepoUrl('not a repo'), null);
  assert.equal(parseRepoUrl(''), null);
});

test('shouldIndex keeps source and docs, skips noise', () => {
  assert.equal(shouldIndex('src/app.ts', 500), true);
  assert.equal(shouldIndex('README.md', 500), true);
  assert.equal(shouldIndex('package.json', 500), true);
  assert.equal(shouldIndex('Dockerfile', 500), true);
  assert.equal(shouldIndex('data/big.json', 500), false);
  assert.equal(shouldIndex('node_modules/x/index.js', 500), false);
  assert.equal(shouldIndex('package-lock.json', 500), false);
  assert.equal(shouldIndex('dist/app.min.js', 500), false);
  assert.equal(shouldIndex('logo.png', 500), false);
  assert.equal(shouldIndex('src/huge.js', 500_000), false);
  assert.equal(shouldIndex('src/empty.js', 0), false);
});

test('looksBinary', () => {
  assert.equal(looksBinary(Buffer.from('hello')), false);
  assert.equal(looksBinary(Buffer.from([104, 0, 105])), true);
});

function makeArchive() {
  const dir = mkdtempSync(path.join(tmpdir(), 'repo-'));
  const root = path.join(dir, 'demo-abc123');
  mkdirSync(path.join(root, 'src'), { recursive: true });
  mkdirSync(path.join(root, 'node_modules/dep'), { recursive: true });
  const deep = path.join(root, 'src', 'a'.repeat(60), 'b'.repeat(60));
  mkdirSync(deep, { recursive: true });
  writeFileSync(path.join(root, 'README.md'), '# Demo\nhello\n');
  writeFileSync(path.join(root, 'src/app.js'), 'export function run() {}\n');
  writeFileSync(path.join(deep, 'long-path-file.js'), 'export const x = 1;\n');
  writeFileSync(path.join(root, 'node_modules/dep/index.js'), 'ignored\n');
  writeFileSync(path.join(root, 'logo.png'), Buffer.from([137, 80, 78, 71, 0, 1, 2]));
  const out = path.join(dir, 'demo.tar.gz');
  execSync(`tar --format=pax -czf ${out} -C ${dir} demo-abc123`);
  return readFileSync(out);
}

test('extractFiles reads a real tar.gz, strips the root folder, and filters', () => {
  const { files, skipped } = extractFiles(makeArchive());
  const paths = files.map((f) => f.path);
  assert.ok(paths.includes('README.md'));
  assert.ok(paths.includes('src/app.js'));
  assert.ok(paths.some((p) => p.endsWith('long-path-file.js') && p.length > 120)); // pax long path
  assert.ok(!paths.some((p) => p.includes('node_modules')));
  assert.ok(!paths.includes('logo.png'));
  assert.ok(skipped >= 2);
  assert.equal(files.find((f) => f.path === 'src/app.js').text, 'export function run() {}\n');
});

test('extractFiles caps the number of files', () => {
  const r = extractFiles(makeArchive(), { maxFiles: 1 });
  assert.equal(r.files.length, 1);
  assert.equal(r.truncated, true);
});

test('downloadRepo reports not found and size problems clearly', async () => {
  const fake = (status, headers = {}, body = Buffer.alloc(0)) => async () => ({
    status, ok: status < 400,
    headers: { get: (k) => headers[k.toLowerCase()] },
    arrayBuffer: async () => body,
  });
  await assert.rejects(downloadRepo({ owner: 'a', repo: 'b' }, { fetchImpl: fake(404) }), /not found/i);
  await assert.rejects(downloadRepo({ owner: 'a', repo: 'b' }, { fetchImpl: fake(500) }), /500/);
  await assert.rejects(
    downloadRepo({ owner: 'a', repo: 'b' }, { fetchImpl: fake(200, { 'content-length': String(90 * 1024 * 1024) }), maxArchiveMB: 40 }),
    /larger than 40 MB/
  );
  const ok = await downloadRepo({ owner: 'a', repo: 'b' }, { fetchImpl: fake(200, {}, new Uint8Array([1, 2, 3]).buffer) });
  assert.equal(ok.length, 3);
});
