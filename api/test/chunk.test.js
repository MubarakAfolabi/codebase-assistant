import test from 'node:test';
import assert from 'node:assert/strict';
import { chunkFile, embedText, symbolOf } from '../src/chunk.js';

const JS = `import fs from 'node:fs';

// Adds two numbers.
export function add(a, b) {
  return a + b;
}

export class Cart {
  total() {
    return 0;
  }
}

const TAX = 0.2;
`;

test('JS: one chunk when the file is small, with correct 1-based line range', () => {
  const chunks = chunkFile('src/math.js', JS);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].startLine, 1);
  assert.equal(chunks[0].endLine, 14);
  assert.match(chunks[0].symbol, /add/);
  assert.match(chunks[0].symbol, /Cart/);
});

test('JS: splits at function boundaries when the file is large and keeps leading comments', () => {
  const body = (n) => Array.from({ length: n }, (_, i) => `  step${i}();`).join('\n');
  const src = `// First helper\nexport function one() {\n${body(30)}\n}\n\n// Second helper\nexport function two() {\n${body(30)}\n}\n`;
  const chunks = chunkFile('a.js', src, { maxLines: 40 });
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].symbol, 'one');
  assert.equal(chunks[1].symbol, 'two');
  assert.match(chunks[1].content, /^\/\/ Second helper/);
  assert.equal(chunks[0].endLine + 2, chunks[1].startLine); // one blank line between
  assert.equal(chunks[1].content.split('\n').length, chunks[1].endLine - chunks[1].startLine + 1);
});

test('very long function is split into overlapping parts', () => {
  const src = `function big() {\n${Array.from({ length: 150 }, (_, i) => `  line${i}();`).join('\n')}\n}\n`;
  const chunks = chunkFile('big.js', src, { maxLines: 50, overlap: 5 });
  assert.ok(chunks.length >= 3);
  assert.equal(chunks[0].symbol, 'big (part 1)');
  assert.equal(chunks[1].startLine, chunks[0].endLine - 4); // overlap of 5 lines
  assert.equal(chunks.at(-1).endLine, 152);
});

test('Python: splits on def and class, decorators stay with their function', () => {
  const src = `import os\n\n@app.route("/")\ndef home():\n    return "hi"\n\nclass User:\n    pass\n`;
  const chunks = chunkFile('app.py', src, { maxLines: 4 });
  const symbols = chunks.map((c) => c.symbol);
  assert.ok(symbols.some((s) => s && s.includes('home')));
  const home = chunks.find((c) => c.symbol?.includes('home'));
  assert.match(home.content, /@app\.route/);
});

test('Markdown is split by heading', () => {
  const md = `# Title\nintro\n\n## Install\nrun it\n\n## Usage\nuse it\n`;
  const chunks = chunkFile('README.md', md, { maxLines: 3 });
  assert.deepEqual(chunks.map((c) => c.symbol), ['Title', 'Install', 'Usage']);
});

test('unknown file types fall back to line windows', () => {
  const text = Array.from({ length: 25 }, (_, i) => `row ${i}`).join('\n');
  const chunks = chunkFile('notes.txt', text, { maxLines: 10, overlap: 2 });
  assert.equal(chunks[0].startLine, 1);
  assert.equal(chunks[0].endLine, 10);
  assert.equal(chunks[1].startLine, 9);
  assert.equal(chunks.at(-1).endLine, 25);
});

test('empty and blank files give no chunks; CRLF is handled', () => {
  assert.deepEqual(chunkFile('a.js', ''), []);
  assert.deepEqual(chunkFile('a.js', '\n\n  \n'), []);
  const c = chunkFile('a.js', 'export const a = 1;\r\nexport const b = 2;\r\n');
  assert.equal(c[0].content, 'export const a = 1;\nexport const b = 2;');
});

test('embedText includes the path and symbol', () => {
  const [c] = chunkFile('src/util.js', 'export function slugify(s) {\n  return s;\n}\n');
  assert.equal(embedText(c).split('\n')[0], 'File: src/util.js (slugify)');
});

test('symbolOf', () => {
  assert.equal(symbolOf('export default async function load() {'), 'load');
  assert.equal(symbolOf('export const handler = async () => {'), 'handler');
  assert.equal(symbolOf('def run(self):'), 'run');
  assert.equal(symbolOf('func (s *Server) Start() error {'), 'Start');
  assert.equal(symbolOf('## Getting started'), 'Getting started');
});
