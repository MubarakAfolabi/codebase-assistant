// Usage: npm run index -- owner/name            (or a full GitHub URL, optionally .../tree/branch)
// Downloads a public repository, splits it into chunks, embeds them and stores them.
// Or:    npm run index -- --dir ../fixtures/shop-api   (a local folder, stored as local/<folder name>)
// Re-running replaces the earlier index of the same repository.
import { pool, saveRepo } from '../src/db.js';
import { embed } from '../src/llm.js';
import { describeError } from '../src/errors.js';
import { chunkFile, embedText } from '../src/chunk.js';
import { downloadRepo, extractFiles, parseRepoUrl } from '../src/github.js';
import { readDir } from '../src/localdir.js';
import path from 'node:path';

const MAX_CHUNKS = Number(process.env.INDEX_MAX_CHUNKS || 1500);
const MAX_FILES = Number(process.env.INDEX_MAX_FILES || 400);
const BATCH = 16;

async function main() {
  const dirFlag = process.argv.indexOf('--dir');
  let target, loaded;
  if (dirFlag !== -1) {
    const dir = process.argv[dirFlag + 1];
    if (!dir) throw new Error('Usage: npm run index -- --dir path/to/folder');
    target = { slug: `local/${path.basename(path.resolve(dir))}`, ref: null, local: true };
    loaded = readDir(dir, { maxFiles: MAX_FILES });
  } else {
    target = parseRepoUrl(process.argv[2]);
    if (!target) {
      console.log('Usage: npm run index -- owner/name   (a public GitHub repository)\n       npm run index -- --dir path/to/folder');
      return;
    }
    console.log(`Downloading ${target.slug}${target.ref ? ` (${target.ref})` : ''}...`);
    loaded = extractFiles(await downloadRepo(target), { maxFiles: MAX_FILES });
  }
  const { files, skipped, truncated, commit } = loaded;
  console.log(`Kept ${files.length} files, skipped ${skipped}${truncated ? ` (stopped at INDEX_MAX_FILES=${MAX_FILES})` : ''}.`);

  const chunks = files.flatMap((f) => chunkFile(f.path, f.text));
  if (chunks.length === 0) throw new Error('No indexable files found.');
  if (chunks.length > MAX_CHUNKS) {
    throw new Error(
      `${chunks.length} chunks is more than INDEX_MAX_CHUNKS=${MAX_CHUNKS}. ` +
        'Raise the limit, or pick a smaller repository (free embedding tiers are rate limited).'
    );
  }
  console.log(`Embedding ${chunks.length} chunks...`);

  const vectors = [];
  for (let i = 0; i < chunks.length; i += BATCH) {
    vectors.push(...(await embed(chunks.slice(i, i + BATCH).map(embedText))));
    process.stdout.write(`\r  ${Math.min(i + BATCH, chunks.length)}/${chunks.length}`);
  }
  process.stdout.write('\n');

  await saveRepo({
    slug: target.slug,
    url: target.local ? target.slug : `https://github.com/${target.slug}`,
    ref: commit || target.ref,
    files: files.length,
    chunks,
    vectors,
  });
  console.log(`Indexed ${target.slug}: ${files.length} files, ${chunks.length} chunks.`);
}

main()
  .catch((err) => { console.error('Failed:', describeError(err)); process.exitCode = 1; })
  .finally(() => pool.end());
