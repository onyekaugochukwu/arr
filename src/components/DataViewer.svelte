<script lang="ts" module>
  export interface Page {
    columns: string[];
    dtypes?: string[];
    index: (string | null)[];
    indexName: string | null;
    rows: (string | null)[][];
    total: number;
    matching: number;
    offset: number;
    sheets?: string[] | null;
    error?: string;
  }
  export interface Query {
    offset: number;
    limit: number;
    sort: string | null;
    desc: boolean;
    query: string;
    sheet?: string;
  }
  export interface ColumnInfo {
    dtype: string;
    count: number;
    missing: number;
    unique: number;
    stats?: Record<string, string | null>;
    top?: [string | null, number][];
  }
  export interface DataSource {
    load(q: Query): Promise<Page>;
    column(name: string, q: Query): Promise<ColumnInfo>;
  }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  let { source, title, version = 0, actions }: { source: DataSource; title: string; version?: number; actions?: Snippet } = $props();

  const LIMIT = 100;
  let q = $state<Query>({ offset: 0, limit: LIMIT, sort: null, desc: false, query: '' });
  let page = $state<Page | null>(null);
  let loading = $state(false);
  let error = $state('');
  let search = $state('');
  let info = $state<{ name: string; data: ColumnInfo | null; error?: string } | null>(null);
  let searchTimer: ReturnType<typeof setTimeout>;

  async function load() {
    loading = true;
    try {
      const p = await source.load($state.snapshot(q));
      if (p.error) {
        error = p.error;
        page = null;
      } else {
        error = '';
        page = p;
      }
    } catch (e: any) {
      error = String(e?.message ?? e);
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    version;
    source;
    q.offset;
    q.sort;
    q.desc;
    q.query;
    q.sheet;
    load();
  });

  function sortBy(col: string) {
    if (q.sort !== col) (q.sort = col), (q.desc = false);
    else if (!q.desc) q.desc = true;
    else (q.sort = null), (q.desc = false);
    q.offset = 0;
  }

  function onSearch() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      q.query = search;
      q.offset = 0;
    }, 250);
  }

  async function showColumn(name: string) {
    info = { name, data: null };
    try {
      info = { name, data: await source.column(name, $state.snapshot(q)) };
    } catch (e: any) {
      info = { name, data: null, error: String(e?.message ?? e) };
    }
  }

  const last = $derived(page ? Math.max(0, Math.floor((page.matching - 1) / LIMIT) * LIMIT) : 0);
  const fmt = (n: number) => n.toLocaleString();
</script>

<div class="viewer">
  <div class="bar">
    <span class="title">{title}</span>
    {#if page}
      <span class="shape">{fmt(page.total)} rows × {page.columns.length} columns{#if q.query} · {fmt(page.matching)} matching{/if}</span>
    {/if}
    <span class="grow"></span>
    {#if page?.sheets && page.sheets.length > 1}
      <select bind:value={q.sheet} onchange={() => (q.offset = 0)} title="Sheet">
        {#each page.sheets as s}<option value={s}>{s}</option>{/each}
      </select>
    {/if}
    <input class="search" placeholder="Search all columns…" bind:value={search} oninput={onSearch} />
    {#if page}
      <span class="pager">
        <button disabled={q.offset === 0} onclick={() => (q.offset = 0)} title="First page">«</button>
        <button disabled={q.offset === 0} onclick={() => (q.offset = Math.max(0, q.offset - LIMIT))} title="Previous page">‹</button>
        <span>{page.matching ? fmt(q.offset + 1) : 0}–{fmt(Math.min(q.offset + LIMIT, page.matching))} of {fmt(page.matching)}</span>
        <button disabled={q.offset >= last} onclick={() => (q.offset = q.offset + LIMIT)} title="Next page">›</button>
        <button disabled={q.offset >= last} onclick={() => (q.offset = last)} title="Last page">»</button>
      </span>
    {/if}
    <button class="icon" onclick={load} title="Reload"><Icon name="refresh" size={13} /></button>
    {@render actions?.()}
  </div>
  <div class="main">
    <div class="table" class:loading>
      {#if error}
        <p class="error">{error}</p>
      {:else if page}
        <table>
          <thead>
            <tr>
              <th class="idx">{page.indexName ?? ''}</th>
              {#each page.columns as c, i}
                <th class:sorted={q.sort === c}>
                  <button class="col" onclick={() => sortBy(c)} title="Sort by {c}">
                    <span class="cname">{c}</span>
                    {#if q.sort === c}<span class="arrow">{q.desc ? '▼' : '▲'}</span>{/if}
                  </button>
                  <span class="dtype">{page.dtypes?.[i] ?? ''}</span>
                  <button class="infobtn" onclick={() => showColumn(c)} title="Summary of {c}"><Icon name="info" size={11} /></button>
                </th>
              {/each}
            </tr>
          </thead>
          <tbody>
            {#each page.rows as row, r}
              <tr>
                <td class="idx">{page.indexName === null ? q.offset + r : page.index[r]}</td>
                {#each row as v}<td class:null={v === null} class:num={v !== null && /^-?[\d.]+(e[-+]?\d+)?$/i.test(v)}>{v === null ? 'NaN' : v}</td>{/each}
              </tr>
            {/each}
          </tbody>
        </table>
        {#if !page.rows.length}<p class="empty">No rows{q.query ? ' match your search' : ''}.</p>{/if}
      {:else}
        <p class="empty">Loading…</p>
      {/if}
    </div>
    {#if info}
      <aside class="colinfo">
        <header><b>{info.name}</b><button class="icon" onclick={() => (info = null)} aria-label="Close"><Icon name="x" size={12} /></button></header>
        {#if info.error}<p class="error">{info.error}</p>
        {:else if !info.data}<p class="empty">Loading…</p>
        {:else}
          {@const d = info.data}
          <dl>
            <dt>Type</dt><dd>{d.dtype}</dd>
            <dt>Values</dt><dd>{fmt(d.count)}</dd>
            <dt>Missing</dt><dd>{fmt(d.missing)}</dd>
            <dt>Distinct</dt><dd>{fmt(d.unique)}</dd>
            {#if d.stats}{#each Object.entries(d.stats) as [k, v]}<dt>{k}</dt><dd>{v}</dd>{/each}{/if}
          </dl>
          {#if d.top}
            <h4>Most common</h4>
            {@const max = Math.max(...d.top.map((t) => t[1]))}
            <ul class="top">
              {#each d.top as [v, n]}<li><span class="bar-bg" style="width:{(n / max) * 100}%"></span><span class="v">{v ?? 'NaN'}</span><span class="n">{fmt(n)}</span></li>{/each}
            </ul>
          {/if}
        {/if}
      </aside>
    {/if}
  </div>
</div>

<style>
  .viewer {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 10px;
    min-height: 36px;
    border-bottom: 1px solid var(--border);
    font-size: 12.5px;
    flex-wrap: wrap;
  }
  .title {
    font-weight: 600;
  }
  .shape {
    color: var(--text-dim);
  }
  .grow {
    flex: 1;
  }
  .search {
    width: 200px;
    font: inherit;
    padding: 4px 8px;
  }
  select {
    font: inherit;
    padding: 3px 6px;
  }
  .pager {
    display: flex;
    align-items: center;
    gap: 2px;
    color: var(--text-dim);
    white-space: nowrap;
  }
  .pager span {
    padding: 0 6px;
  }
  .pager button,
  .icon {
    background: none;
    border: none;
    color: var(--text-dim);
    cursor: pointer;
    padding: 3px 6px;
    border-radius: 4px;
    font: inherit;
    display: inline-flex;
  }
  .pager button:hover:not(:disabled),
  .icon:hover {
    background: var(--row-hover);
    color: var(--text);
  }
  .pager button:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .main {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .table {
    flex: 1;
    overflow: auto;
    transition: opacity 0.15s;
  }
  .table.loading {
    opacity: 0.6;
  }
  table {
    border-collapse: collapse;
    font-family: var(--mono);
    font-size: 12.5px;
  }
  th {
    position: sticky;
    top: 0;
    background: var(--panel);
    text-align: left;
    padding: 4px 6px 4px 10px;
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
    font-weight: 600;
    z-index: 1;
  }
  th.sorted {
    color: var(--accent);
  }
  .col {
    background: none;
    border: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
    padding: 0;
    display: inline-flex;
    gap: 4px;
    align-items: center;
  }
  .arrow {
    font-size: 9px;
  }
  .dtype {
    display: block;
    font-weight: 400;
    font-size: 10.5px;
    color: var(--text-faint);
  }
  .infobtn {
    background: none;
    border: none;
    color: var(--text-faint);
    cursor: pointer;
    padding: 0 2px;
    vertical-align: middle;
    opacity: 0;
  }
  th:hover .infobtn {
    opacity: 1;
  }
  td {
    padding: 3px 10px;
    border-bottom: 1px solid var(--grid-line);
    white-space: nowrap;
    max-width: 420px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  td.num {
    text-align: right;
  }
  td.null {
    color: var(--text-faint);
    font-style: italic;
  }
  tr:nth-child(odd) td {
    background: var(--row-alt);
  }
  .idx {
    color: var(--text-faint);
    text-align: right;
    position: sticky;
    left: 0;
    background: var(--panel);
    z-index: 0;
  }
  th.idx {
    z-index: 2;
  }
  .error {
    color: var(--danger);
    padding: 12px 16px;
    font-size: 13px;
  }
  .empty {
    color: var(--text-dim);
    padding: 12px 16px;
    font-size: 13px;
  }
  .colinfo {
    width: 260px;
    border-left: 1px solid var(--border);
    overflow: auto;
    padding: 10px 12px;
    font-size: 12.5px;
    background: var(--panel);
  }
  .colinfo header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 8px;
    word-break: break-all;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 4px 12px;
    margin: 0;
  }
  dt {
    color: var(--text-dim);
  }
  dd {
    margin: 0;
    font-family: var(--mono);
    text-align: right;
  }
  h4 {
    margin: 14px 0 6px;
    font-size: 12px;
    color: var(--text-dim);
  }
  .top {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .top li {
    position: relative;
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 3px 6px;
    margin-bottom: 2px;
  }
  .bar-bg {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    background: color-mix(in srgb, var(--accent) 22%, transparent);
    border-radius: 3px;
    z-index: 0;
  }
  .top .v,
  .top .n {
    position: relative;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .top .n {
    color: var(--text-dim);
  }
</style>
