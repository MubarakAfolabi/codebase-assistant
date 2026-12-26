// Turns a GitHub repository into embedded chunks. Everything it needs is passed in, so it can be
// tested without the network, a database or a model.
export class IndexError extends Error {}

export async function buildIndex({
  target,
  download,
  extract,
  chunk,
  embedText,
  embed,
  limits,
  onTotal = () => {},
  onProgress = () => {},
}) {
  const { maxFiles, maxChunks, batch = 16, maxArchiveMB } = limits;

  let archive;
  try {
    archive = await download(target, { maxArchiveMB });
  } catch (err) {
    throw new IndexError(err.message || "Could not download the repository.");
  }

  const { files, commit } = extract(archive, { maxFiles });
  const chunks = files.flatMap((f) => chunk(f.path, f.text));
  if (chunks.length === 0)
    throw new IndexError(
      "No readable source files were found in this repository.",
    );
  if (chunks.length > maxChunks) {
    throw new IndexError(
      `This repository has about ${chunks.length} sections of code, more than the ${maxChunks} allowed for repositories you add. Try a smaller one.`,
    );
  }

  onTotal(chunks.length);
  const vectors = [];
  for (let i = 0; i < chunks.length; i += batch) {
    vectors.push(...(await embed(chunks.slice(i, i + batch).map(embedText))));
    onProgress(Math.min(i + batch, chunks.length), chunks.length);
  }
  return { files: files.length, chunks, vectors, commit };
}
