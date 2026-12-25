import { NOT_SURE_MESSAGE, buildAnswerMessages } from './prompts.js';

// Returns the snippet numbers cited in the text that exist (1..max). Accepts [1], [1][3],
// [1, 3], [ 2 ] and [1-3].
export function extractCitations(text, max) {
  const found = new Set();
  for (const m of text.matchAll(/\[\s*(\d+(?:\s*(?:,|-|–|—|&|\band\b)\s*\d+)*)\s*\]/gi)) {
    for (const part of m[1].split(/\s*(?:,|&|\band\b)\s*/i)) {
      const range = part.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
      const from = Number(range ? range[1] : part);
      const to = Number(range ? range[2] : part);
      for (let n = Math.max(1, from); n <= Math.min(to, max); n++) found.add(n);
    }
  }
  return [...found].sort((a, b) => a - b);
}

// Words that appear in backticks without naming anything in the repository.
const COMMON = new Set([
  'async', 'await', 'function', 'const', 'let', 'var', 'return', 'true', 'false', 'null', 'undefined',
  'class', 'import', 'export', 'default', 'new', 'this', 'self', 'none', 'def', 'from', 'type', 'void',
  'string', 'number', 'boolean', 'object', 'array', 'json', 'http', 'https', 'get', 'post', 'put',
  'delete', 'npm', 'node', 'yarn', 'pnpm', 'git', 'api', 'url', 'env', 'for', 'while', 'and', 'not',
  'try', 'catch', 'throw', 'error', 'int', 'str', 'bool', 'list', 'dict', 'map', 'set', 'any',
]);

const FILE_EXT = /\.(js|jsx|ts|tsx|mjs|cjs|py|go|rs|java|kt|rb|php|cs|c|h|cpp|hpp|swift|sql|sh|css|scss|html|vue|svelte|md|mdx|txt|yaml|yml|toml|json)$/i;

// File paths and identifiers the answer puts in backticks. Each is a claim about the repository.
export function extractReferences(answer) {
  const refs = new Set();
  for (const m of answer.matchAll(/`([^`\n]{2,120})`/g)) {
    const span = m[1].trim();
    // A path or file name: contains a slash, or ends in a known file extension.
    const looksLikePath =
      /^[\w@$.\-/]+$/.test(span) &&
      !/^\d/.test(span) &&
      (span.includes('/') || FILE_EXT.test(span));
    if (looksLikePath) {
      refs.add(span.replace(/^\.\//, ''));
      continue;
    }
    for (const id of span.match(/[A-Za-z_$][\w$]{2,}/g) ?? []) {
      if (!COMMON.has(id.toLowerCase())) refs.add(id);
    }
  }
  return [...refs];
}

// Every file or identifier the answer names must occur in the snippets that were retrieved (as a
// path or inside the code). Returns the ones that do not.
export function findUnsupportedReferences(answer, snippets) {
  const haystack = snippets.map((s) => `${s.path}\n${s.content}`).join('\n');
  return extractReferences(answer).filter((ref) => !haystack.includes(ref));
}

// Removes citation markers that are not real snippet numbers, and a leading bullet marker.
export function tidyAnswer(text) {
  return text.replace(/^\s*[*\-•]\s+/, '').trim();
}

// True when the answer says the information is missing from the snippets, for example
// "the value is not shown in the provided snippets" or "I cannot determine this from the code".
export function admitsMissing(text) {
  const t = text.toLowerCase();
  const missing = /\b(is|are|was|were)? ?not (shown|provided|included|visible|present|specified|defined|available|given)\b|\b(isn't|aren't) (shown|provided|included|visible|specified|defined|available)\b|\b(cannot|can't|can not|unable to) (see|find|determine|tell|say|confirm)\b|\bdo(es)? not (say|show|specify|contain|include|mention)\b|\bno (information|mention|details?) (about|on|of)\b/;
  const where = /\b(snippets?|provided code|given code|code provided|context|passages?)\b/;
  return missing.test(t) && where.test(t);
}

export function githubUrl(s) {
  if (!s.slug || s.slug.startsWith('local/')) return null; // local folders have no GitHub page
  const ref = s.ref || 'HEAD';
  return `https://github.com/${s.slug}/blob/${ref}/${s.path}#L${s.start_line}-L${s.end_line}`;
}

export function makeExcerpt(content, max = 1200) {
  if (content.length <= max) return content;
  const cut = content.slice(0, max);
  const nl = cut.lastIndexOf('\n');
  return `${cut.slice(0, nl > max * 0.5 ? nl : max)}\n…`;
}

export function createCodeRag({ embed, search, generate, config = {} }) {
  const {
    k = 6,
    minScore = 0.4,
    maxQuestionLength = 500,
    checkReferences = true,
    debug = false,
  } = config;

  const reply = (status, answer, sources = [], extra = {}) => ({ status, answer, sources, ...extra });

  // `context` is passed to `search` untouched, for example { repo: "owner/name" }.
  return async function ask(rawQuestion, context = {}) {
    const question = String(rawQuestion ?? '').trim().slice(0, maxQuestionLength);
    if (!question) return reply('invalid', 'Please type a question.');

    const [vector] = await embed(question, 'query');
    const hits = await search(vector, k, context);
    const snippets = hits.filter((h) => h.score >= minScore);
    if (snippets.length === 0) {
      return reply('not_sure', NOT_SURE_MESSAGE, [], { reason: 'no_relevant_snippets' });
    }

    const raw = (await generate(buildAnswerMessages(question, snippets))).trim();
    const withDraft = debug ? { draft: raw } : {};
    if (raw.includes('NOT_COVERED')) {
      return reply('not_sure', NOT_SURE_MESSAGE, [], { reason: 'model_not_covered', ...withDraft });
    }

    const answer = tidyAnswer(raw);
    // The model sometimes admits the snippets lack the answer, in its own words, and cites anyway.
    if (admitsMissing(answer)) {
      return reply('not_sure', NOT_SURE_MESSAGE, [], { reason: 'model_hedged', ...withDraft });
    }
    const cited = extractCitations(answer, snippets.length);
    if (cited.length === 0) {
      return reply('not_sure', NOT_SURE_MESSAGE, [], { reason: 'no_citations', ...withDraft });
    }

    if (checkReferences) {
      const missing = findUnsupportedReferences(answer, snippets);
      if (missing.length > 0) {
        return reply('unverified', NOT_SURE_MESSAGE, [], {
          reason: 'references_not_in_sources',
          unsupported_claims: missing,
          ...(debug && { draft: answer }),
        });
      }
    }

    const sources = cited.map((n) => {
      const s = snippets[n - 1];
      return {
        n,
        repo: s.slug,
        path: s.path,
        startLine: s.start_line,
        endLine: s.end_line,
        symbol: s.symbol,
        url: githubUrl(s),
        excerpt: makeExcerpt(s.content),
        score: Number(s.score.toFixed(3)),
      };
    });
    return reply('ok', answer, sources);
  };
}
