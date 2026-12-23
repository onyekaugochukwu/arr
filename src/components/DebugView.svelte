<script lang="ts">
  // What the debugger sees where the program is paused: the call stack and variables.
  import { app, relPath } from '../state.svelte';

  let { narrow = false }: { narrow?: boolean } = $props();
</script>

{#snippet varTable(list: { name: string; type: string; size: string; value: string }[])}
  <table>
    <thead><tr><th>Name</th><th>Type</th><th>Size</th><th>Value</th></tr></thead>
    <tbody>
      {#each list as v}
        <tr class:changed={app.debugPrevious[v.name] !== undefined && app.debugPrevious[v.name] !== v.value} class:new={Object.keys(app.debugPrevious).length > 0 && app.debugPrevious[v.name] === undefined}>
          <td class="name">{v.name}</td><td class="type">{v.type}</td><td class="size">{v.size}</td><td class="value" title={v.value}>{v.value}</td>
        </tr>
      {/each}
    </tbody>
  </table>
{/snippet}

<div class="debugview" class:narrow>
    {#if !app.debug}
      <p class="empty">Running… The program pauses at the next breakpoint or step.</p>
    {:else}
      {@const d = app.debug}
      <div class="dbg-cols">
        <div class="stack">
          <h4>Call stack</h4>
          {#each d.stack as f, i}
            <div class="frame" class:top={i === 0}><b>{f.name}</b><span>{f.file.startsWith('/') ? relPath(f.file) : 'this cell'}:{f.line}</span></div>
          {/each}
        </div>
        <div class="vars">
          {#if d.locals.length}
            <h4>{d.stack[0]?.name === '(top level)' ? 'Variables' : `Variables in ${d.stack[0]?.name}`}</h4>
            {@render varTable(d.locals)}
          {:else}
            <h4>Variables</h4><p class="empty">None yet.</p>
          {/if}
          {#if d.globals.length}
            <h4>Top-level variables</h4>
            {@render varTable(d.globals)}
          {/if}
          <p class="legend"><span class="sw changed"></span> changed since the last step <span class="sw new"></span> new</p>
        </div>
      </div>
    {/if}
  </div>

<style>
  .debugview {
    height: 100%;
    overflow: auto;
  }
  .narrow {
    padding: 4px 12px;
    height: auto;
    flex: 1;
    min-height: 0;
  }
  .narrow .dbg-cols {
    flex-direction: column;
  }
  .narrow .stack {
    width: auto;
    border-right: none;
    border-bottom: 1px solid var(--border);
    padding: 0 0 8px;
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
    padding: 4px 8px;
    border-bottom: 1px solid var(--border);
  }
  td {
    padding: 3px 8px;
    border-bottom: 1px solid var(--grid-line);
    font-family: var(--mono);
    white-space: nowrap;
  }
  .narrow .type,
  .narrow .size,
  .narrow th:nth-child(2),
  .narrow th:nth-child(3) {
    display: none;
  }
  .name {
    color: #82aaff;
  }
  .type,
  .size {
    color: var(--text-dim);
  }
  .value {
    max-width: 420px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .dbg-cols {
    display: flex;
    gap: 16px;
    height: 100%;
  }
  .stack {
    width: 220px;
    flex: none;
    border-right: 1px solid var(--border);
    padding-right: 10px;
    overflow: auto;
  }
  .vars {
    flex: 1;
    min-width: 0;
    overflow: auto;
  }
  h4 {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-dim);
    margin: 8px 0 4px;
  }
  .frame {
    display: flex;
    flex-direction: column;
    font-size: 12.5px;
    padding: 4px 6px;
    border-radius: 5px;
  }
  .frame span {
    color: var(--text-faint);
    font-size: 11.5px;
    font-family: var(--mono);
  }
  .frame.top {
    background: color-mix(in srgb, #e5b450 16%, transparent);
  }
  tr.changed td {
    background: color-mix(in srgb, #e5b450 18%, transparent);
  }
  tr.new td {
    background: color-mix(in srgb, #3fb27f 16%, transparent);
  }
  .legend {
    font-size: 11.5px;
    color: var(--text-faint);
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .sw {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 2px;
  }
  .sw.changed {
    background: color-mix(in srgb, #e5b450 50%, transparent);
  }
  .sw.new {
    background: color-mix(in srgb, #3fb27f 45%, transparent);
    margin-left: 8px;
  }
</style>
