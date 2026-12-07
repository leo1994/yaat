// A deliberately small frontmatter reader. yaat supports a strict subset of YAML:
//   key: value
//   key: [a, "b c", 'd']
// Anything else fails loudly instead of being silently misread.

export type Frontmatter = Record<string, string | string[]>;

export interface Parsed {
  data: Frontmatter;
  body: string;
}

const LINE = /^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/;

export function parseFrontmatter(text: string, source = 'file'): Parsed {
  const normalized = text.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) return { data: {}, body: normalized };
  const end = normalized.indexOf('\n---', 3);
  if (end === -1) throw new Error(`${source}: frontmatter starts with --- but never ends`);
  const after = normalized.indexOf('\n', end + 1);
  const block = normalized.slice(4, end);
  const body = after === -1 ? '' : normalized.slice(after + 1);
  const data: Frontmatter = {};
  for (const raw of block.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const m = LINE.exec(line);
    if (!m) throw new Error(`${source}: unsupported frontmatter line "${line}" (only "key: value" and "key: [a, b]")`);
    const [, key, value] = m;
    if (key in data) throw new Error(`${source}: frontmatter key "${key}" appears twice`);
    data[key] = value.startsWith('[') ? parseList(value, source) : unquote(value);
  }
  return { data, body };
}

function parseList(value: string, source: string): string[] {
  if (!value.endsWith(']')) throw new Error(`${source}: list "${value}" must be on one line, as [a, b]`);
  const inner = value.slice(1, -1).trim();
  if (inner === '') return [];
  const items: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (const ch of inner) {
    if (quote) {
      if (ch === quote) quote = null;
      current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ',') {
      items.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (quote) throw new Error(`${source}: unclosed quote in list "${value}"`);
  items.push(current);
  return items.map((item) => {
    const v = unquote(item.trim());
    if (v === '') throw new Error(`${source}: empty item in list "${value}"`);
    return v;
  });
}

function unquote(value: string): string {
  const v = value.trim();
  if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) return v.slice(1, -1);
  return v;
}

export function getString(data: Frontmatter, key: string, source: string): string {
  const v = data[key];
  if (typeof v !== 'string' || v === '') throw new Error(`${source}: frontmatter needs "${key}: <value>"`);
  return v;
}

export function getList(data: Frontmatter, key: string): string[] {
  const v = data[key];
  if (v === undefined) return [];
  return Array.isArray(v) ? v : [v];
}
