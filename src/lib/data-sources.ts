// Where the table viewer gets its rows: R (notebook variables, Excel, Parquet…), or CSV
// parsed right here (instant, before R has read the file).
import { engine } from '../r/client';
import type { ColumnInfo, DataSource, Page, Query } from '../components/DataViewer.svelte';

export function engineSource(spec: { file?: string; nb?: string; name?: string }): DataSource {
  return {
    load: (q: Query) => engine.call('framePage', { ...spec, ...q }),
    column: (name: string, q: Query) => engine.call('frameColumn', { ...spec, sheet: q.sheet }, name),
  };
}

export function parseCsv(text: string, sep = ','): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') (cell += '"'), i++;
        else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) row.push(cell), (cell = '');
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      out.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    out.push(row);
  }
  return out;
}

const isNum = (v: string) => v.trim() !== '' && !Number.isNaN(Number(v));

export function csvSource(text: string, sep = ','): DataSource {
  const all = parseCsv(text, sep);
  const columns = all[0] ?? [];
  const body = all.slice(1).filter((r) => r.length > 1 || r[0] !== '');
  const numeric = columns.map((_, i) => body.length > 0 && body.every((r) => (r[i] ?? '') === '' || isNum(r[i])));
  const dtypes = numeric.map((n) => (n ? 'number' : 'text'));

  function view(q: Query) {
    let rows = body.map((r, i) => ({ r, i }));
    const needle = q.query.trim().toLowerCase();
    if (needle) rows = rows.filter(({ r }) => r.some((v) => v.toLowerCase().includes(needle)));
    if (q.sort !== null) {
      const c = columns.indexOf(q.sort);
      if (c >= 0) {
        const dir = q.desc ? -1 : 1;
        rows.sort((a, b) => {
          const x = a.r[c] ?? '';
          const y = b.r[c] ?? '';
          if (x === '' || y === '') return x === y ? 0 : x === '' ? 1 : -1; // blanks last
          return (numeric[c] ? Number(x) - Number(y) : x.localeCompare(y)) * dir;
        });
      }
    }
    return rows;
  }

  return {
    async load(q: Query): Promise<Page> {
      const rows = view(q);
      const page = rows.slice(q.offset, q.offset + q.limit);
      return {
        columns,
        dtypes,
        index: page.map(({ i }) => String(i)),
        indexName: '',
        rows: page.map(({ r }) => columns.map((_, c) => (r[c] === undefined || r[c] === '' ? null : r[c]))),
        total: body.length,
        matching: rows.length,
        offset: q.offset,
      };
    },
    async column(name: string): Promise<ColumnInfo> {
      const c = columns.indexOf(name);
      const vals = body.map((r) => r[c] ?? '');
      const present = vals.filter((v) => v !== '');
      const info: ColumnInfo = { dtype: dtypes[c], count: present.length, missing: vals.length - present.length, unique: new Set(present).size };
      if (numeric[c] && present.length) {
        const nums = present.map(Number).sort((a, b) => a - b);
        const mean = nums.reduce((s, n) => s + n, 0) / nums.length;
        const q = (p: number) => nums[Math.min(nums.length - 1, Math.floor(p * (nums.length - 1)))];
        const f = (n: number) => String(Number(n.toPrecision(6)));
        info.stats = { mean: f(mean), min: f(nums[0]), '25%': f(q(0.25)), '50%': f(q(0.5)), '75%': f(q(0.75)), max: f(nums[nums.length - 1]) };
      } else {
        const counts = new Map<string, number>();
        for (const v of present) counts.set(v, (counts.get(v) ?? 0) + 1);
        info.top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
      }
      return info;
    },
  };
}
