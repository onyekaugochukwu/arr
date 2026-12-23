<script lang="ts">
  import Icon from './Icon.svelte';
  import { engine } from '../r/client';
  import { app, ROOT, relPath, kindOf } from '../state.svelte';
  import { revealers, cellRevealers } from '../editor/models';
  import { localFolders } from '../lib/local-folders.svelte';

  type Hit = { path: string; cell: number | null; line: number; col: number; len: number; text: string };

  let query = $state('');
  let caseSensitive = $state(false);
  let regex = $state(false);
  let results = $state<Hit[]>([]);
  let error = $state('');
  let truncated = $state(false);
  let searching = $state(false);
  let collapsed = $state<Record<string, boolean>>({});
  let timer: ReturnType<typeof setTimeout>;
  let input: HTMLInputElement;

  export function focus() {
    input?.focus();
    input?.select();
  }

  async function run() {
    const q = query;
    if (!q.trim()) {
      results = [];
      error = '';
      return;
    }
    searching = true;
    try {
      const roots = [ROOT, ...localFolders.folders.filter((f) => f.status === 'connected').map((f) => f.mount)];
      const r = await engine.call('search', q, caseSensitive, regex, roots);
      if (q !== query) return;
      error = r.error ?? '';
      results = r.results ?? [];
      truncated = !!r.truncated;
    } catch (e: any) {
      error = String(e?.message ?? e);
    } finally {
      searching = false;
    }
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(run, 250);
  }

  const groups = $derived.by(() => {
    const m = new Map<string, Hit[]>();
    for (const h of results) {
      if (!m.has(h.path)) m.set(h.path, []);
      m.get(h.path)!.push(h);
    }
    return [...m.entries()];
  });

  function go(h: Hit) {
    app.open(h.path);
    setTimeout(() => {
      if (h.cell !== null && kindOf(h.path) === 'notebook') cellRevealers.get(h.path)?.(h.cell, h.line);
      else revealers.get(h.path)?.(h.line, h.col);
    }, 350);
  }

  $effect(() => {
    // Search again when files change (after saves and runs).
    app.fileChanged;
    if (query) schedule();
  });
</script>

<div class="search">
  <div class="head"><h2>Search</h2></div>
  <div class="box">
    <input bind:this={input} bind:value={query} oninput={schedule} placeholder="Search in all files" spellcheck="false" onkeydown={(e) => e.key === 'Enter' && run()} />
    <button class:on={caseSensitive} onclick={() => ((caseSensitive = !caseSensitive), run())} title="Match case">Aa</button>
    <button class:on={regex} onclick={() => ((regex = !regex), run())} title="Use regular expression">.*</button>
  </div>
  {#if error}<p class="msg err">{error}</p>
  {:else if query && !searching && !results.length}<p class="msg">No results.</p>
  {:else if results.length}<p class="msg">{results.length}{truncated ? '+' : ''} result{results.length === 1 ? '' : 's'} in {groups.length} file{groups.length === 1 ? '' : 's'}</p>{/if}
  <div class="list">
    {#each groups as [path, hits] (path)}
      <button class="file" onclick={() => (collapsed[path] = !collapsed[path])}>
        <span class="chev" class:open={!collapsed[path]}><Icon name="chevron" size={10} /></span>
        <span class="fname">{path.slice(path.lastIndexOf('/') + 1)}</span>
        <span class="dir">{relPath(path.slice(0, path.lastIndexOf('/')))}</span>
        <span class="count">{hits.length}</span>
      </button>
      {#if !collapsed[path]}
        {#each hits as h}
          <button class="hit" onclick={() => go(h)} title={h.text}>
            {#if h.cell !== null}<span class="cell">cell {h.cell + 1}</span>{/if}
            <span class="pre">{h.text.slice(Math.max(0, h.col - 1 - 30), h.col - 1).trimStart()}</span><mark>{h.text.slice(h.col - 1, h.col - 1 + h.len)}</mark><span>{h.text.slice(h.col - 1 + h.len)}</span>
          </button>
        {/each}
      {/if}
    {/each}
  </div>
</div>

<style>
  .search {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .head {
    padding: 10px 14px 6px;
  }
  h2 {
    margin: 0;
    font-size: 11.5px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--text-dim);
    font-weight: 700;
  }
  .box {
    display: flex;
    gap: 2px;
    margin: 0 10px 6px;
    align-items: center;
    background: var(--input-bg);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding-right: 3px;
  }
  .box input {
    flex: 1;
    min-width: 0;
    border: none;
    background: none;
    font: inherit;
    font-size: 13px;
    padding: 6px 8px;
    outline: none;
    color: var(--text);
  }
  .box button {
    background: none;
    border: 1px solid transparent;
    color: var(--text-dim);
    font-family: var(--mono);
    font-size: 11.5px;
    padding: 1px 5px;
    border-radius: 4px;
    cursor: pointer;
  }
  .box button.on {
    color: var(--accent);
    border-color: var(--accent);
  }
  .msg {
    font-size: 12px;
    color: var(--text-dim);
    margin: 2px 14px 6px;
  }
  .msg.err {
    color: var(--danger);
  }
  .list {
    flex: 1;
    overflow: auto;
  }
  .file,
  .hit {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    background: none;
    border: none;
    color: var(--text);
    font: inherit;
    font-size: 12.5px;
    text-align: left;
    padding: 3px 10px;
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
  }
  .file:hover,
  .hit:hover {
    background: var(--row-hover);
  }
  .chev {
    display: inline-flex;
    color: var(--text-faint);
    transition: transform 0.12s;
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .fname {
    font-weight: 600;
  }
  .dir {
    color: var(--text-faint);
    font-size: 11.5px;
    overflow: hidden;
    text-overflow: ellipsis;
    flex: 1;
  }
  .count {
    font-size: 11px;
    background: var(--input-bg);
    border-radius: 8px;
    padding: 0 6px;
    color: var(--text-dim);
  }
  .hit {
    padding-left: 30px;
    font-family: var(--mono);
    font-size: 12px;
    display: block;
    text-overflow: ellipsis;
  }
  .pre {
    color: var(--text-dim);
  }
  mark {
    background: color-mix(in srgb, #e5b450 40%, transparent);
    color: inherit;
    border-radius: 2px;
  }
  .cell {
    font-family: var(--font, inherit);
    font-size: 10.5px;
    color: #f0883e;
    margin-right: 6px;
  }
</style>
