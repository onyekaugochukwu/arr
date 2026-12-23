<script lang="ts">
  import { tick } from 'svelte';
  import Icon from './Icon.svelte';
  import { engine } from '../r/client';
  import { app, ROOT, relPath } from '../state.svelte';
  import { localFolders } from '../lib/local-folders.svelte';

  let query = $state('');
  let files = $state<string[]>([]);
  let sel = $state(0);
  let input = $state<HTMLInputElement>();

  $effect(() => {
    if (!app.quickOpen) return;
    query = '';
    sel = 0;
    (async () => {
      const roots = [ROOT, ...localFolders.folders.filter((f) => f.status === 'connected').map((f) => f.mount)];
      const all: string[] = [];
      for (const r of roots) {
        const list: { path: string; dir: boolean }[] = await engine.call('scan', r);
        for (const e of list) if (!e.dir && !e.path.includes('/.arr/') && !e.path.includes('/__pycache__/')) all.push(e.path);
      }
      files = all;
    })();
    tick().then(() => input?.focus());
  });

  /** Characters of the query must appear in order; matches in the file name and at word starts score higher. */
  function score(path: string, q: string): number {
    if (!q) return 1;
    const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
    const p = relPath(path).toLowerCase();
    if (name.includes(q)) return 1000 - name.indexOf(q) - name.length / 100;
    let i = 0;
    let s = 0;
    let last = -2;
    for (let j = 0; j < p.length && i < q.length; j++) {
      if (p[j] === q[i]) {
        s += j === last + 1 ? 5 : 1;
        if (j === 0 || '/_-. '.includes(p[j - 1])) s += 3;
        last = j;
        i++;
      }
    }
    return i === q.length ? s : -1;
  }

  const matches = $derived(
    files
      .map((f) => ({ f, s: score(f, query.toLowerCase().replace(/\s+/g, '')) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || a.f.localeCompare(b.f))
      .slice(0, 50)
      .map((x) => x.f),
  );

  function pick(path: string | undefined) {
    if (!path) return;
    app.quickOpen = false;
    app.open(path);
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') (sel = Math.min(matches.length - 1, sel + 1)), e.preventDefault();
    else if (e.key === 'ArrowUp') (sel = Math.max(0, sel - 1)), e.preventDefault();
    else if (e.key === 'Enter') pick(matches[sel]);
    else if (e.key === 'Escape') app.quickOpen = false;
  }
</script>

{#if app.quickOpen}
  <div class="backdrop" onpointerdown={(e) => e.target === e.currentTarget && (app.quickOpen = false)} role="presentation">
    <div class="qo" role="dialog" aria-label="Go to file">
      <input bind:this={input} bind:value={query} oninput={() => (sel = 0)} onkeydown={onKey} placeholder="Type a file name to open it…" spellcheck="false" />
      <div class="list">
        {#each matches as m, i}
          <button class:sel={i === sel} onclick={() => pick(m)} onpointermove={() => (sel = i)}>
            <Icon name={/\.ipynb$/.test(m) ? 'notebook' : /\.r$/i.test(m) ? 'rlang' : /\.(csv|parquet|xlsx?)$/.test(m) ? 'table' : 'file'} size={14} />
            <span class="n">{m.slice(m.lastIndexOf('/') + 1)}</span>
            <span class="d">{relPath(m.slice(0, m.lastIndexOf('/')))}</span>
          </button>
        {:else}
          <p class="none">{files.length ? 'No matching files.' : 'Loading…'}</p>
        {/each}
      </div>
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 250;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding-top: 10vh;
    background: rgba(0, 0, 0, 0.2);
  }
  .qo {
    width: min(620px, 92vw);
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: var(--shadow);
    overflow: hidden;
  }
  input {
    width: 100%;
    border: none;
    border-bottom: 1px solid var(--border);
    background: var(--input-bg);
    color: var(--text);
    font: inherit;
    font-size: 14.5px;
    padding: 11px 14px;
    outline: none;
  }
  .list {
    max-height: 50vh;
    overflow: auto;
    padding: 4px;
  }
  button {
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    background: none;
    border: none;
    color: var(--text);
    font: inherit;
    font-size: 13.5px;
    padding: 6px 10px;
    border-radius: 6px;
    text-align: left;
    cursor: pointer;
  }
  button.sel {
    background: var(--selection);
  }
  .d {
    color: var(--text-faint);
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .none {
    color: var(--text-dim);
    font-size: 13px;
    padding: 8px 12px;
  }
</style>
