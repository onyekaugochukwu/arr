<script lang="ts">
  import Icon from './Icon.svelte';
  import { engine } from '../r/client';
  import { app, baseName, kindOf } from '../state.svelte';
  import { getEntry, revealers, cellRevealers } from '../editor/models';

  type Item = { label: string; level: number; kind: 'heading' | 'class' | 'def' | 'cell'; line: number; cell: number | null };
  let items = $state<Item[]>([]);
  const path = $derived(app.active);

  /** R: RStudio-style sections ("# Clean the data ----") and functions ("name <- function(…)"). */
  function fromR(text: string): Item[] {
    const out: Item[] = [];
    text.split('\n').forEach((ln, i) => {
      const sec = /^\s*(#+)\s*(.*?)\s*(-{4,}|={4,}|#{4,})\s*$/.exec(ln);
      if (sec) out.push({ label: sec[2] || 'Section', level: 0, kind: 'cell', line: i + 1, cell: null });
      const fn = /^(\s*)([A-Za-z.][\w.]*|`[^`]+`)\s*(<-|=|<<-)\s*function\s*\(/.exec(ln);
      if (fn) out.push({ label: fn[2].replace(/`/g, '') + '()', level: Math.floor(fn[1].replace(/\t/g, '  ').length / 2) ? 1 : 0, kind: 'def', line: i + 1, cell: null });
    });
    return out;
  }

  function fromNotebook(text: string): Item[] {
    const out: Item[] = [];
    try {
      const nb = JSON.parse(text);
      nb.cells.forEach((c: any, ci: number) => {
        const src = Array.isArray(c.source) ? c.source.join('') : String(c.source ?? '');
        if (c.cell_type === 'markdown') {
          src.split('\n').forEach((ln: string, li: number) => {
            const m = /^(#{1,6})\s+(.*)$/.exec(ln);
            if (m) out.push({ label: m[2].replace(/[*_`]/g, ''), level: m[1].length - 1, kind: 'heading', line: li + 1, cell: ci });
          });
        } else if (c.cell_type === 'code') {
          for (const it of fromR(src).filter((x) => x.level === 0 && x.kind !== 'cell')) out.push({ ...it, level: 1, cell: ci });
        }
      });
    } catch {
      /* not valid JSON yet */
    }
    return out;
  }

  $effect(() => {
    app.fileChanged;
    const p = path;
    if (!p) return void (items = []);
    const kind = kindOf(p);
    if (kind === 'notebook') engine.call('read', p).then((t: string) => (items = fromNotebook(t))).catch(() => (items = []));
    else if (/\.pyw?$/i.test(p)) {
      const e = getEntry(p);
      items = e ? fromR(e.model.getValue()) : [];
      const sub = e?.model.onDidChangeContent(() => (items = fromR(e.model.getValue())));
      return () => sub?.dispose();
    } else if (/\.md$/i.test(p)) {
      const e = getEntry(p);
      items = e ? (e.model.getValue().split('\n').flatMap((ln, i) => {
        const m = /^(#{1,6})\s+(.*)$/.exec(ln);
        return m ? [{ label: m[2], level: m[1].length - 1, kind: 'heading' as const, line: i + 1, cell: null }] : [];
      })) : [];
    } else items = [];
  });

  function go(it: Item) {
    if (!path) return;
    if (it.cell !== null) cellRevealers.get(path)?.(it.cell, it.line);
    else revealers.get(path)?.(it.line, 1);
  }
</script>

<div class="outline">
  <div class="head"><h2>Outline</h2>{#if path}<span class="of">{baseName(path)}</span>{/if}</div>
  {#if !items.length}
    <p class="empty">{path ? 'Headings in notebooks and Markdown, and sections and functions in R files, appear here.' : 'Open a file to see its outline.'}</p>
  {:else}
    <div class="list">
      {#each items as it}
        <button style="padding-left:{12 + it.level * 14}px" onclick={() => go(it)} class={it.kind}>
          <Icon name={it.kind === 'heading' ? 'type' : it.kind === 'class' ? 'table' : it.kind === 'cell' ? 'notebook' : 'statement'} size={12} />
          <span>{it.label}</span>
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .outline {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .head {
    display: flex;
    gap: 8px;
    align-items: baseline;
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
  .of {
    font-size: 12px;
    color: var(--text-faint);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .empty {
    font-size: 12.5px;
    color: var(--text-dim);
    padding: 4px 14px;
    line-height: 1.5;
  }
  .list {
    flex: 1;
    overflow: auto;
  }
  button {
    display: flex;
    align-items: center;
    gap: 7px;
    width: 100%;
    background: none;
    border: none;
    color: var(--text);
    font: inherit;
    font-size: 13px;
    text-align: left;
    padding: 4px 10px;
    cursor: pointer;
    white-space: nowrap;
  }
  button:hover {
    background: var(--row-hover);
  }
  button span {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .heading {
    font-weight: 600;
  }
  .class :global(svg) {
    color: #ffcb6b;
  }
  .def :global(svg) {
    color: #82aaff;
  }
</style>
