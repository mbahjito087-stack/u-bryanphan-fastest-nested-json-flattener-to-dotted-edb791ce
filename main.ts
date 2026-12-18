// Fastest Nested JSON Flattener to Dotted CSV
//
// Reads a JSON array of objects from stdin and writes a deterministic CSV
// table to stdout:
//   - nested plain objects flatten into dotted keys (a.b.c)
//   - arrays stay as compact JSON strings
//   - null and missing fields become empty strings
//   - all unique column names, sorted lexicographically, form the header
//   - input row order is preserved
//   - fields containing a comma, quote, CR or LF are quoted (RFC 4180),
//     with embedded quotes doubled
//
// Speed notes (least CPU time wins): one JSON.parse, one flattening pass
// into null-prototype dictionaries (so "__proto__" and friends are ordinary
// columns), cells stored already CSV-escaped so the output pass is a plain
// join, and a single synchronous stdin read / stdout write.

import { readFileSync } from "node:fs";

const NEEDS_QUOTE = /[",\r\n]/;

// RFC 4180 escaping for one field. The regex test is a single native scan;
// the replace only runs for fields that actually need quoting.
function esc(s) {
  return NEEDS_QUOTE.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// Flatten one object into `out` (dotted key -> CSV-ready cell string),
// registering every leaf column in `seen`/`cols` the first time it appears.
// An empty nested object contributes no leaf and therefore no column.
// If two paths produce the same dotted key ({"a.b":1,"a":{"b":2}}), the
// later value wins, matching plain dictionary assignment.
function walk(obj, prefix, out, seen, cols) {
  for (const k in obj) {
    const v = obj[k];
    const key = prefix + k;
    const t = typeof v;
    if (t === "object" && v !== null && !Array.isArray(v)) {
      walk(v, key + ".", out, seen, cols);
      continue;
    }
    out[key] =
      v === null ? "" :
      t === "string" ? esc(v) :
      t === "object" ? esc(JSON.stringify(v)) :
      "" + v; // number or boolean: never needs quoting
    if (seen[key] === undefined) {
      seen[key] = 1;
      cols.push(key);
    }
  }
}

// Lexicographic order is by code point. The default string sort compares
// UTF-16 code units, which only disagrees when a supplementary-plane
// character (a surrogate pair) is compared against a BMP character at or
// above U+E000, so the native sort is used unless a column name actually
// contains a high surrogate.
const HAS_SURROGATE = /[\uD800-\uDBFF]/;

function cmpCodePoint(a, b) {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const ca = a.codePointAt(i);
    const cb = b.codePointAt(j);
    if (ca !== cb) return ca - cb;
    i += ca > 0xffff ? 2 : 1;
    j += cb > 0xffff ? 2 : 1;
  }
  return a.length - i - (b.length - j);
}

function main() {
  let data = readFileSync(0, "utf8");
  if (data.charCodeAt(0) === 0xfeff) data = data.slice(1); // strip BOM
  let rows;
  try {
    rows = JSON.parse(data);
  } catch {
    return; // empty / non-JSON input: no table to write
  }
  if (!Array.isArray(rows)) {
    rows = rows !== null && typeof rows === "object" ? [rows] : [];
  }

  const seen = Object.create(null);
  const cols = [];
  const flat = new Array(rows.length);
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const out = Object.create(null);
    if (row !== null && typeof row === "object") {
      walk(row, "", out, seen, cols);
    }
    flat[r] = out;
  }

  let surrogate = false;
  for (let i = 0; i < cols.length; i++) {
    if (HAS_SURROGATE.test(cols[i])) {
      surrogate = true;
      break;
    }
  }
  if (surrogate) cols.sort(cmpCodePoint);
  else cols.sort();

  const n = cols.length;
  const header = new Array(n);
  for (let i = 0; i < n; i++) header[i] = esc(cols[i]);

  const lines = new Array(flat.length + 1);
  lines[0] = header.join(",");
  const cells = new Array(n);
  for (let r = 0; r < flat.length; r++) {
    const out = flat[r];
    for (let i = 0; i < n; i++) {
      const v = out[cols[i]];
      cells[i] = v === undefined ? "" : v;
    }
    lines[r + 1] = cells.join(",");
  }
  process.stdout.write(lines.join("\n") + "\n");
}

main();
