<script lang="ts">
  import { onDestroy } from 'svelte';
  import Icon from './Icon.svelte';
  import { engine } from '../r/client';
  import { monaco, languageFor } from '../editor/setup';
  import { app, baseName, dirName, relPath, formatBytes } from '../state.svelte';
  import type { TrashItem } from '../r/storage';

  /* ---------------- shared ---------------- */
  const close = () => (app.dialog = null);
  const when = (t: number) => {
    const d = new Date(t);
    const today = new Date();
    const sameDay = d.toDateString() === today.toDateString();
    return sameDay ? `Today, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  };

  /** Notebooks are compared by their cells' code and text, not their raw JSON. */
  function readable(path: string, text: string) {
    if (!/\.ipynb$/i.test(path)) return text;
    try {
      const nb = JSON.parse(text);
      return nb.cells
        .map((c: any, i: number) => `# ── Cell ${i + 1} (${c.cell_type}) ${'─'.repeat(40)}\n${Array.isArray(c.source) ? c.source.join('') : c.source}`)
        .join('\n\n');
    } catch {
      return text;
    }
  }

  /* ---------------- history ---------------- */
  let versions = $state<{ time: number; size: number }[]>([]);
  let selected = $state<number | null>(null);
  let diffHost = $state<HTMLDivElement>();
  let diff: monaco.editor.IStandaloneDiffEditor | undefined;
  let models: monaco.editor.ITextModel[] = [];
  let current = '';

  $effect(() => {
    const d = app.dialog;
    if (d?.kind !== 'history') return;
    selected = null;
    versions = [];
    engine.call('history', d.path).then(async (v) => {
      versions = v;
      current = await engine.call('read', d.path).catch(() => '');
      if (v.length) selected = v[0].time;
    });
  });

  $effect(() => {
    const d = app.dialog;
    if (d?.kind !== 'history' || selected == null || !diffHost) return;
    const time = selected;
    engine.call('historyRead', d.path, time).then((old: string) => {
      if (!diffHost) return;
      diff ??= monaco.editor.createDiffEditor(diffHost, {
        readOnly: true,
        originalEditable: false,
        automaticLayout: true,
        renderSideBySide: diffHost.clientWidth > 700,
        fontSize: app.fontSize - 1,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
      });
      const lang = /\.ipynb$/i.test(d.path) ? 'r' : languageFor(d.path);
      const o = monaco.editor.createModel(readable(d.path, old), lang);
      const m = monaco.editor.createModel(readable(d.path, current), lang);
      diff.setModel({ original: o, modified: m });
      models.forEach((x) => x.dispose());
      models = [o, m];
    });
  });

  function disposeDiff() {
    diff?.dispose();
    diff = undefined;
    models.forEach((x) => x.dispose());
    models = [];
  }
  $effect(() => {
    if (app.dialog?.kind !== 'history') disposeDiff();
  });
  onDestroy(disposeDiff);

  /* ---------------- recycle bin ---------------- */
  let bin = $state<TrashItem[]>([]);
  const loadBin = async () => (bin = await engine.call('trashList'));
  $effect(() => {
    if (app.dialog?.kind === 'bin') loadBin();
  });
  async function restoreItem(id: string) {
    await app.restoreFromBin(id);
    await loadBin();
  }
  async function deleteItem(item?: TrashItem) {
    const what = item ? `${baseName(item.path)} forever` : `everything in the recycle bin (${bin.length} item${bin.length === 1 ? '' : 's'})`;
    if (!window.confirm(`Delete ${what}? This can't be undone.`)) return;
    await engine.call('trashDelete', item?.id);
    await loadBin();
    app.refreshStorage();
  }

  /* ---------------- restore from backup ---------------- */
  let restoring = $state(false);
  async function restore(replace: boolean) {
    const d = app.dialog;
    if (d?.kind !== 'restore') return;
    restoring = true;
    try {
      await app.restore(d.file, replace);
      close();
    } catch (e: any) {
      app.toast('error', `Couldn't restore ${d.file.name}: ${e?.message ?? e}. Is it a .zip file?`);
    } finally {
      restoring = false;
    }
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && app.dialog && close()} />

{#if app.dialog}
  {@const d = app.dialog}
  <div class="backdrop" onpointerdown={(e) => e.target === e.currentTarget && close()} role="presentation">
    {#if d.kind === 'history'}
      <div class="dialog wide" role="dialog" aria-label="File history">
        <header>
          <h2><Icon name="history" size={16} /> History of {relPath(d.path)}</h2>
          <button class="x" onclick={close} aria-label="Close"><Icon name="x" size={14} /></button>
        </header>
        {#if !versions.length}
          <p class="empty">No earlier versions yet. arr keeps a version of a file every few minutes while you edit it (up to 20 per file).</p>
        {:else}
          <div class="hist">
            <ul class="versions">
              {#each versions as v}
                <li><button class:on={selected === v.time} onclick={() => (selected = v.time)}><span>{when(v.time)}</span><small>{formatBytes(v.size)}</small></button></li>
              {/each}
            </ul>
            <div class="diffwrap">
              <div class="legend"><span>Selected version</span><span>Current file</span></div>
              <div class="diff" bind:this={diffHost}></div>
            </div>
          </div>
          <footer>
            <span class="note">Red lines were in the selected version; green lines are in the file now.</span>
            <button class="btn" onclick={close}>Close</button>
            <button class="btn primary" disabled={selected == null} onclick={async () => { await app.restoreVersion(d.path, selected!); close(); }}>Restore this version</button>
          </footer>
        {/if}
      </div>
    {:else if d.kind === 'bin'}
      <div class="dialog" role="dialog" aria-label="Recycle bin">
        <header>
          <h2><Icon name="trash" size={16} /> Recycle bin</h2>
          <button class="x" onclick={close} aria-label="Close"><Icon name="x" size={14} /></button>
        </header>
        {#if !bin.length}
          <p class="empty">The recycle bin is empty. Files you delete in the Explorer stay here for 30 days.</p>
        {:else}
          <ul class="bin">
            {#each bin as item (item.id)}
              <li>
                <Icon name={item.dir ? 'folder' : 'file'} size={15} />
                <div class="meta">
                  <b>{baseName(item.path)}</b>
                  <small>from {relPath(dirName(item.path))} · deleted {when(item.time)} · {formatBytes(item.size)}</small>
                </div>
                <button class="btn small" onclick={() => restoreItem(item.id)}>Restore</button>
                <button class="btn small ghost danger" onclick={() => deleteItem(item)} title="Delete forever"><Icon name="x" size={12} /></button>
              </li>
            {/each}
          </ul>
          <footer>
            <span class="note">Items are deleted for good after 30 days.</span>
            <button class="btn danger" onclick={() => deleteItem()}>Empty recycle bin</button>
          </footer>
        {/if}
      </div>
    {:else if d.kind === 'restore'}
      <div class="dialog" role="dialog" aria-label="Restore from backup">
        <header>
          <h2><Icon name="restore" size={16} /> Restore from {d.file.name}</h2>
          <button class="x" onclick={close} aria-label="Close"><Icon name="x" size={14} /></button>
        </header>
        <div class="choices">
          <button class="choice" disabled={restoring} onclick={() => restore(false)}>
            <b>Add to my files</b>
            <span>Copies the backup's files in. Files with the same name are replaced; everything else stays.</span>
          </button>
          <button class="choice" disabled={restoring} onclick={() => restore(true)}>
            <b>Replace all my files</b>
            <span>Your files now become exactly what's in the backup. Your current files go to the recycle bin, so you can get them back.</span>
          </button>
        </div>
        {#if restoring}<p class="note pad">Restoring…</p>{/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.45);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 8vh;
    z-index: 200;
  }
  .dialog {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--shadow);
    width: min(560px, 94vw);
    max-height: 84vh;
    display: flex;
    flex-direction: column;
  }
  .dialog.wide {
    width: min(1200px, 96vw);
    height: 80vh;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 16px 10px;
  }
  h2 {
    margin: 0;
    font-size: 15px;
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .x {
    background: none;
    border: none;
    color: var(--text-dim);
    cursor: pointer;
    display: flex;
    padding: 4px;
  }
  .empty {
    padding: 8px 18px 20px;
    color: var(--text-dim);
    font-size: 13.5px;
    line-height: 1.5;
  }
  footer {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: flex-end;
    padding: 12px 16px;
    border-top: 1px solid var(--border);
  }
  .note {
    flex: 1;
    color: var(--text-dim);
    font-size: 12.5px;
  }
  .note.pad {
    padding: 0 18px 14px;
  }
  .hist {
    flex: 1;
    min-height: 0;
    display: flex;
    border-top: 1px solid var(--border);
  }
  .versions {
    list-style: none;
    margin: 0;
    padding: 6px;
    width: 210px;
    overflow: auto;
    border-right: 1px solid var(--border);
  }
  .versions button {
    width: 100%;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    background: none;
    border: none;
    color: var(--text);
    font: inherit;
    font-size: 13px;
    padding: 7px 10px;
    border-radius: 6px;
    cursor: pointer;
    text-align: left;
  }
  .versions button:hover {
    background: var(--row-hover);
  }
  .versions button.on {
    background: var(--selection);
  }
  .versions small {
    color: var(--text-dim);
    font-size: 11.5px;
  }
  .diffwrap {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .legend {
    display: grid;
    grid-template-columns: 1fr 1fr;
    font-size: 11.5px;
    color: var(--text-dim);
    padding: 5px 12px;
    border-bottom: 1px solid var(--border);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .diff {
    flex: 1;
    min-height: 0;
  }
  .bin {
    list-style: none;
    margin: 0;
    padding: 4px 10px 10px;
    overflow: auto;
  }
  .bin li {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 6px;
    border-bottom: 1px solid var(--grid-line);
  }
  .meta {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 13px;
  }
  .meta small {
    color: var(--text-dim);
    font-size: 11.5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .danger {
    color: var(--danger);
  }
  .choices {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 4px 16px 16px;
  }
  .choice {
    display: flex;
    flex-direction: column;
    gap: 4px;
    text-align: left;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px 14px;
    color: var(--text);
    font: inherit;
    cursor: pointer;
  }
  .choice:hover {
    border-color: var(--accent);
  }
  .choice span {
    color: var(--text-dim);
    font-size: 13px;
    line-height: 1.45;
  }
</style>
