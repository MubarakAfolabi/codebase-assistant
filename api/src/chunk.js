// Splits a source file into chunks that start and end on natural boundaries (functions, classes,
// headings) so a retrieved chunk is a whole idea, and every chunk keeps its file path and line
// range for citations. Files with no recognised structure fall back to overlapping line windows.
import { extensionOf } from "./files.js";

const JS_START =
  /^(export\s+)?(default\s+)?(async\s+)?(function\b|class\b|interface\b|type\s+\w|enum\b|abstract\s+class\b|const\s+\w|let\s+\w|var\s+\w)/;
const JS_EXPORT = /^export\s/;
const PY_START = /^(async\s+def\s|def\s|class\s)/;
const GO_START = /^(func\s|type\s)/;
const MD_START = /^#{1,6}\s/;
const COMMENT_LINE = /^\s*(\/\/|\/\*|\*|#|@|"""|''')/;

const JS_EXT = new Set(["js", "jsx", "ts", "tsx", "mjs", "cjs"]);

function startTest(ext) {
  if (JS_EXT.has(ext))
    return (line) => JS_START.test(line) || JS_EXPORT.test(line);
  if (ext === "py") return (line) => PY_START.test(line) || /^@\w/.test(line);
  if (ext === "go") return (line) => GO_START.test(line);
  if (ext === "md" || ext === "mdx") return (line) => MD_START.test(line);
  return null;
}

// Best-effort name of the thing a segment defines, for display and for the embedding text.
export function symbolOf(line) {
  const l = line.trim();
  let m = l.match(
    /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:abstract\s+)?(?:function\*?|class|interface|enum)\s+([A-Za-z_$][\w$]*)/,
  );
  if (m) return m[1];
  m = l.match(/^(?:export\s+)?type\s+([A-Za-z_$][\w$]*)/);
  if (m) return m[1];
  m = l.match(/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/);
  if (m) return m[1];
  m =
    l.match(/^(?:async\s+)?def\s+([A-Za-z_]\w*)/) ||
    l.match(/^class\s+([A-Za-z_]\w*)/);
  if (m) return m[1];
  m =
    l.match(/^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/) ||
    l.match(/^type\s+([A-Za-z_]\w*)/);
  if (m) return m[1];
  m = l.match(/^#{1,6}\s+(.*)$/);
  if (m) return m[1].trim().slice(0, 60);
  return null;
}

// 0-based line numbers where a new top-level segment begins.
function boundaries(lines, ext) {
  const isStart = startTest(ext);
  if (!isStart) return [0];
  const starts = [];
  for (let i = 0; i < lines.length; i++) {
    if (!isStart(lines[i])) continue;
    // A line right under a decorator (@name) belongs to that decorator's segment.
    if (i > 0 && /^@\w/.test(lines[i - 1])) continue;
    // Pull the segment up over its leading comment or decorator lines.
    let s = i;
    while (s > 0 && COMMENT_LINE.test(lines[s - 1]) && !starts.includes(s - 1))
      s--;
    if (starts.length && starts[starts.length - 1] >= s) continue;
    starts.push(s);
  }
  if (starts[0] !== 0) starts.unshift(0);
  return starts;
}

export function chunkFile(path, text, { maxLines = 60, overlap = 6 } = {}) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  if (lines.length === 0) return [];
  const ext = extensionOf(path);
  const starts = boundaries(lines, ext);

  // 1. Segments between boundaries.
  const segments = starts.map((from, i) => {
    const to = (i + 1 < starts.length ? starts[i + 1] : lines.length) - 1;
    const isStart = startTest(ext);
    const symbol = isStart
      ? (lines
          .slice(from, to + 1)
          .filter(isStart)
          .map(symbolOf)
          .find(Boolean) ?? null)
      : null;
    return { from, to, symbol };
  });

  // 2. Merge neighbouring small segments so chunks are not tiny; split oversized ones.
  const chunks = [];
  let cur = null;
  const flush = () => {
    if (cur) chunks.push(cur);
    cur = null;
  };
  for (const seg of segments) {
    const size = seg.to - seg.from + 1;
    if (size > maxLines) {
      flush();
      const step = Math.max(1, maxLines - overlap);
      for (let s = seg.from, part = 1; s <= seg.to; s += step, part++) {
        const e = Math.min(seg.to, s + maxLines - 1);
        const label = seg.symbol ? `${seg.symbol} (part ${part})` : null;
        chunks.push({ from: s, to: e, symbol: label });
        if (e === seg.to) break;
      }
      continue;
    }
    if (cur && cur.to - cur.from + 1 + size <= maxLines) {
      cur.to = seg.to;
      if (
        seg.symbol &&
        cur.symbol &&
        !cur.symbol.split(", ").includes(seg.symbol)
      ) {
        cur.symbol = `${cur.symbol}, ${seg.symbol}`;
      } else if (seg.symbol && !cur.symbol) {
        cur.symbol = seg.symbol;
      }
    } else {
      flush();
      cur = { ...seg };
    }
  }
  flush();

  // 3. Trim blank edges, drop empty chunks, and attach text with 1-based line numbers.
  const out = [];
  for (const c of chunks) {
    let { from, to } = c;
    while (from <= to && lines[from].trim() === "") from++;
    while (to >= from && lines[to].trim() === "") to--;
    if (from > to) continue;
    out.push({
      path,
      startLine: from + 1,
      endLine: to + 1,
      symbol: c.symbol,
      content: lines.slice(from, to + 1).join("\n"),
    });
  }
  return out;
}

// The text that gets embedded: the path and symbol help the search match questions that name a file.
export function embedText(chunk) {
  const where = chunk.symbol ? `${chunk.path} (${chunk.symbol})` : chunk.path;
  return `File: ${where}\n${chunk.content}`;
}
