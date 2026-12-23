<script lang="ts">
  import { engine } from '../r/client';
  import { app, baseName, relPath } from '../state.svelte';
  import { revealers } from '../editor/models';
  import { figureListeners } from '../terminal/shell.svelte';
  import Icon from './Icon.svelte';
  import Chart from './Chart.svelte';
  import DebugView from './DebugView.svelte';

  let { panel }: { panel: 'variables' | 'problems' | 'plots' } = $props();

  /* ---- variables of the active notebook ---- */
  let vars = $state<{ name: string; type: string; size: string; value: string; table?: boolean }[]>([]);
  $effect(() => {
    app.variablesVersion;
    const nb = app.notebook;
    if (panel !== 'variables' || !nb || app.status !== 'ready' || app.busy) return;
    engine.call('variables', nb).then((v) => (vars = v)).catch(() => (vars = []));
  });

  /* ---- problems ---- */
  const problems = $derived(
    Object.entries(app.problems)
      .filter(([p]) => app.tabs.some((t) => t.path === p))
      .flatMap(([path, list]) => list.map((pr) => ({ ...pr, path }))),
  );
  function go(path: string, line: number, column: number) {
    app.open(path);
    setTimeout(() => revealers.get(path)?.(line, column), 100);
  }

  /* ---- plots from scripts ---- */
  let plots = $state<Record<string, any>[]>([]);
  const vegaKey = (d: Record<string, unknown>) => Object.keys(d).find((k) => /^application\/vnd\.vega(lite)?\.v\d+[+.]json$/.test(k));
  figureListeners.add((data) => {
    if (data['image/png'] || data['application/vnd.plotly.v1+json'] || vegaKey(data)) {
      plots = [data, ...plots].slice(0, 20);
      app.panelOpen = true;
      app.panel = 'plots';
    }
  });
</script>

{#if panel === 'variables' && app.debugging}
  <div class="pane"><DebugView /></div>
{:else if panel === 'variables'}
  <div class="pane">
    {#if !app.notebook}
      <p class="empty">Run a notebook cell to see its variables here.</p>
    {:else if !vars.length}
      <p class="empty">No variables yet in {baseName(app.notebook)}.</p>
    {:else}
      <table>
        <thead><tr><th>Name</th><th>Type</th><th>Size</th><th>Value</th></tr></thead>
        <tbody>
          {#each vars as v}
            <tr><td class="name">{#if v.table}<button class="open" onclick={() => app.openFrame(app.notebook!, v.name)} title="Open in the table viewer"><Icon name="table" size={12} /> {v.name}</button>{:else}{v.name}{/if}</td><td class="type">{v.type}</td><td class="size">{v.size}</td><td class="value" title={v.value}>{v.value}</td></tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </div>
{:else if panel === 'problems'}
  <div class="pane">
    {#if !problems.length}
      <p class="empty">No problems found in open files.</p>
    {:else}
      {#each problems as p}
        <button class="problem" onclick={() => go(p.path, p.line, p.column)}>
          <span class="sev {p.severity}"><Icon name={p.severity === 'error' ? 'x' : 'warning'} size={13} /></span>
          <span class="msg">{p.message}</span>
          <span class="where">{relPath(p.path)} [{p.line}, {p.column}] · {p.code}</span>
        </button>
      {/each}
    {/if}
  </div>
{:else}
  <div class="pane plots">
    {#if !plots.length}
      <p class="empty">Figures from scripts (plt.show()) appear here. In notebooks they appear under the cell.</p>
    {:else}
      {#each plots as p}
        {@const vk = vegaKey(p)}
        {#if p['application/vnd.plotly.v1+json']}<div class="ichart"><Chart kind="plotly" spec={p['application/vnd.plotly.v1+json']} /></div>
        {:else if vk}<div class="ichart"><Chart kind="vega" spec={p[vk]} /></div>
        {:else}<img alt="Figure" src="data:image/png;base64,{p['image/png']}" />{/if}
      {/each}
    {/if}
  </div>
{/if}

<style>
  .pane {
    height: 100%;
    overflow: auto;
    padding: 4px 12px;
  }
  .empty {
    color: var(--text-dim);
    font-size: 13px;
  }
  table {
    border-collapse: collapse;
    width: 100%;
    font-size: 12.5px;
  }
  th {
    text-align: left;
    color: var(--text-dim);
    font-weight: 600;
    padding: 5px 10px;
    border-bottom: 1px solid var(--border);
    position: sticky;
    top: 0;
    background: var(--panel);
  }
  td {
    padding: 4px 10px;
    border-bottom: 1px solid var(--grid-line);
    font-family: var(--mono);
    white-space: nowrap;
  }
  .name {
    color: var(--fn-color, #82aaff);
  }
  .open {
    background: none;
    border: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
    padding: 0;
    display: inline-flex;
    gap: 5px;
    align-items: center;
    text-decoration: underline dotted;
  }
  .type,
  .size {
    color: var(--text-dim);
  }
  .value {
    max-width: 600px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .problem {
    display: flex;
    gap: 8px;
    align-items: center;
    width: 100%;
    background: none;
    border: none;
    color: var(--text);
    text-align: left;
    padding: 4px 4px;
    font: inherit;
    font-size: 13px;
    cursor: pointer;
    border-radius: 4px;
  }
  .problem:hover {
    background: var(--row-hover);
  }
  .sev.error {
    color: var(--danger);
  }
  .sev.warning {
    color: #e5b450;
  }
  .sev {
    display: inline-flex;
  }
  .where {
    color: var(--text-faint);
    font-size: 12px;
    white-space: nowrap;
  }
  .msg {
    flex: 0 1 auto;
  }
  .plots {
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
    align-items: flex-start;
    padding: 10px 12px;
  }
  .ichart {
    width: min(900px, 100%);
  }
  .plots img {
    max-height: 100%;
    max-width: 100%;
    background: #fff;
    border-radius: 6px;
  }
</style>
