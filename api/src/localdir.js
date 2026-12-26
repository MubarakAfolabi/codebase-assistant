import fs from "node:fs";
import path from "node:path";
import { looksBinary, shouldIndex } from "./files.js";

// Reads the indexable text files of a local folder, with paths relative to it.
export function readDir(root, { maxFiles = 400, maxFileBytes = 100_000 } = {}) {
  const out = [];
  let skipped = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === ".git" || entry.name === "node_modules") continue;
        walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(root, full).split(path.sep).join("/");
        const buf = fs.readFileSync(full);
        if (shouldIndex(rel, buf.length, { maxFileBytes }) && !looksBinary(buf))
          out.push({ path: rel, text: buf.toString("utf8") });
        else skipped++;
      }
    }
  };
  walk(path.resolve(root));
  out.sort((a, b) => a.path.localeCompare(b.path));
  return {
    files: out.slice(0, maxFiles),
    skipped,
    truncated: out.length > maxFiles,
    commit: null,
  };
}
