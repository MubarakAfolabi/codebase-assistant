// Decides which files in a repository are worth indexing: source, docs and config that explain
// how the project works. Skips dependencies, build output, lockfiles, binaries and huge files.

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  "coverage",
  "vendor",
  "__pycache__",
  ".venv",
  "venv",
  "env",
  ".idea",
  ".vscode",
  "target",
  "bower_components",
  "third_party",
  ".gradle",
  "Pods",
]);

const SKIP_NAMES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lockb",
  "Cargo.lock",
  "poetry.lock",
  "composer.lock",
  "Gemfile.lock",
  "go.sum",
  "Pipfile.lock",
  ".DS_Store",
]);

const CODE_EXTENSIONS = new Set([
  "js",
  "jsx",
  "ts",
  "tsx",
  "mjs",
  "cjs",
  "py",
  "go",
  "rs",
  "java",
  "kt",
  "rb",
  "php",
  "cs",
  "c",
  "h",
  "cpp",
  "hpp",
  "swift",
  "sql",
  "sh",
  "css",
  "scss",
  "html",
  "vue",
  "svelte",
  "prisma",
  "graphql",
  "md",
  "mdx",
  "txt",
  "yaml",
  "yml",
  "toml",
]);

// JSON is often large data, so only the files that describe a project are kept.
const JSON_NAMES = new Set([
  "package.json",
  "tsconfig.json",
  "composer.json",
  "deno.json",
]);
const BARE_NAMES = new Set(["Dockerfile", "Makefile", "Procfile"]);

export function extensionOf(path) {
  const name = path.split("/").pop();
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
}

export function shouldIndex(path, size = 0, { maxFileBytes = 100_000 } = {}) {
  if (!path || size > maxFileBytes || size === 0) return false;
  const parts = path.split("/");
  const name = parts[parts.length - 1];
  if (parts.slice(0, -1).some((p) => SKIP_DIRS.has(p))) return false;
  if (SKIP_NAMES.has(name)) return false;
  if (/\.(min\.(js|css)|map)$/i.test(name)) return false;
  if (BARE_NAMES.has(name)) return true;
  const ext = extensionOf(name);
  if (ext === "json") return JSON_NAMES.has(name);
  return CODE_EXTENSIONS.has(ext);
}

// Text files never contain a NUL byte; binaries nearly always do.
export function looksBinary(buffer) {
  const n = Math.min(buffer.length, 8000);
  for (let i = 0; i < n; i++) if (buffer[i] === 0) return true;
  return false;
}
