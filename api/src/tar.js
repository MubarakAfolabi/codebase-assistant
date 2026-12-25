// A small reader for the tar archives GitHub serves (no dependencies). Handles ustar headers,
// long paths in pax extended headers (type x) and GNU long names (type L).

function field(buf, start, len) {
  const slice = buf.subarray(start, start + len);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? len : end).toString('utf8');
}

function octal(buf, start, len) {
  const s = field(buf, start, len).trim();
  return s ? parseInt(s, 8) : 0;
}

function parsePax(text) {
  const out = {};
  let i = 0;
  const bytes = Buffer.from(text, 'utf8');
  while (i < bytes.length) {
    const space = bytes.indexOf(0x20, i);
    if (space === -1) break;
    const length = Number(bytes.subarray(i, space).toString());
    if (!Number.isFinite(length) || length <= 0) break;
    const record = bytes.subarray(space + 1, i + length - 1).toString('utf8');
    const eq = record.indexOf('=');
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
    i += length;
  }
  return out;
}

// Yields { path, content } for each regular file. The first path segment (the repo folder GitHub
// adds) is removed. `comment` is the commit id from the global header, when present.
export function readTar(buffer) {
  const files = [];
  let comment = null;
  let nextPath = null;
  let offset = 0;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const size = octal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 48);
    const bodyStart = offset + 512;
    const body = buffer.subarray(bodyStart, bodyStart + size);
    offset = bodyStart + Math.ceil(size / 512) * 512;

    if (type === 'g') {
      comment = parsePax(body.toString('utf8')).comment ?? comment;
    } else if (type === 'x') {
      nextPath = parsePax(body.toString('utf8')).path ?? nextPath;
    } else if (type === 'L') {
      nextPath = field(body, 0, body.length);
    } else if (type === '0') {
      const prefix = field(header, 345, 155);
      const name = nextPath ?? (prefix ? `${prefix}/${field(header, 0, 100)}` : field(header, 0, 100));
      nextPath = null;
      const path = name.split('/').slice(1).join('/');
      if (path) files.push({ path, content: body });
    } else {
      nextPath = null;
    }
  }
  return { files, commit: comment };
}
