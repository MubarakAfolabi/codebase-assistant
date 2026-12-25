import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeResult, summarise } from '../src/grade.js';
import { readFileSync } from 'node:fs';
import { chunkFile } from '../src/chunk.js';
import { readDir } from '../src/localdir.js';

const ok = (...paths) => ({ status: 'ok', sources: paths.map((path) => ({ path })) });

test('answerable questions', () => {
  const q = { q: 'x', files: ['a.js', 'b.js'] };
  assert.equal(gradeResult(q, ok('b.js')), 'correct');
  assert.equal(gradeResult(q, ok('c.js')), 'wrong');
  assert.equal(gradeResult(q, { status: 'not_sure', sources: [] }), 'refused');
  assert.equal(gradeResult(q, { status: 'unverified', sources: [] }), 'refused');
});

test('not-covered questions', () => {
  const q = { q: 'x', files: [], covered: false };
  assert.equal(gradeResult(q, { status: 'not_sure' }), 'correct');
  assert.equal(gradeResult(q, { status: 'unverified' }), 'correct');
  assert.equal(gradeResult(q, ok('a.js')), 'made_up');
});

test('summarise', () => {
  const s = summarise([
    { grade: 'correct' }, { grade: 'wrong' }, { grade: 'refused' },
    { covered: false, grade: 'correct' }, { covered: false, grade: 'made_up' },
  ]);
  assert.deepEqual(s, { answerable: 3, correct: 1, wrong: 1, refused: 1, notCovered: 2, declinedOk: 1, madeUp: 1 });
});

test('eval questions point at files that exist in the fixture', () => {
  const { questions } = JSON.parse(readFileSync(new URL('../../eval/questions.json', import.meta.url), 'utf8'));
  const paths = new Set(readDir(new URL('../../fixtures/shop-api', import.meta.url).pathname).files.map((f) => f.path));
  for (const q of questions) for (const f of q.files) assert.ok(paths.has(f), `${f} missing for "${q.q}"`);
  assert.ok(questions.filter((q) => q.covered === false).length >= 3);
});

test('every fixture file is chunked with valid line ranges', () => {
  const { files } = readDir(new URL('../../fixtures/shop-api', import.meta.url).pathname);
  for (const f of files) {
    const total = f.text.replace(/\n$/, '').split('\n').length;
    for (const c of chunkFile(f.path, f.text)) {
      assert.ok(c.startLine >= 1 && c.endLine <= total && c.startLine <= c.endLine, f.path);
    }
  }
});
