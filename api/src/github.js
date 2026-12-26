import zlib from "node:zlib";
import { readTar } from "./tar.js";
import { looksBinary, shouldIndex } from "./files.js";

// Accepts "owner/name", "https://github.com/owner/name", ".../name.git" and ".../name/tree/branch".
export function parseRepoUrl(input) {
  const text = String(input ?? "").trim();
  const m =
    text.match(
      /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([^?#]+?))?\/?(?:[?#].*)?$/i,
    ) || text.match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
  if (!m) return null;
  const [, owner, repo, ref] = m;
  if (!repo || repo === "." || repo === "..") return null;
  return { owner, repo, ref: ref || null, slug: `${owner}/${repo}` };
}

// Downloads the repository as one compressed archive (not one request per file).
export async function downloadRepo(
  { owner, repo, ref },
  { maxArchiveMB = 40, fetchImpl = fetch } = {},
) {
  const url = `https://codeload.github.com/${owner}/${repo}/tar.gz/${ref || "HEAD"}`;
  const res = await fetchImpl(url, {
    headers: { "User-Agent": "codebase-assistant" },
  });
  if (res.status === 404)
    throw new Error(`Repository not found (or private): ${owner}/${repo}`);
  if (!res.ok)
    throw new Error(`GitHub returned ${res.status} for ${owner}/${repo}`);
  const length = Number(res.headers.get("content-length") || 0);
  const limit = maxArchiveMB * 1024 * 1024;
  if (length > limit)
    throw new Error(`Repository is larger than ${maxArchiveMB} MB`);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > limit)
    throw new Error(`Repository is larger than ${maxArchiveMB} MB`);
  return data;
}

// Turns an archive into the text files worth indexing.
export function extractFiles(
  archive,
  { maxFiles = 400, maxFileBytes = 100_000 } = {},
) {
  const { files, commit } = readTar(zlib.gunzipSync(archive));
  const kept = [];
  let skipped = 0;
  for (const f of files) {
    if (
      !shouldIndex(f.path, f.content.length, { maxFileBytes }) ||
      looksBinary(f.content)
    ) {
      skipped++;
      continue;
    }
    kept.push({ path: f.path, text: f.content.toString("utf8") });
  }
  kept.sort((a, b) => a.path.localeCompare(b.path));
  return {
    files: kept.slice(0, maxFiles),
    skipped,
    truncated: kept.length > maxFiles,
    commit,
  };
}
