<script lang="ts">
  import Icon from './Icon.svelte';
  import { app, ROOT, dirName } from '../state.svelte';
  import { localFolders, supported as localSupported } from '../lib/local-folders.svelte';

  let menu = $state<{ path: string; dir: boolean; x: number; y: number } | null>(null);
  let dragOver = $state<string | null>(null);
  let uploadInput: HTMLInputElement;
  let uploadDir = ROOT;

  function iconFor(name: string) {
    if (/\.ipynb$/i.test(name)) return 'notebook';
    if (/\.r$/i.test(name)) return 'rlang';
    if (/\.(png|jpe?g|gif|svg|webp)$/i.test(name)) return 'image';
    if (/\.(csv|tsv|xlsx?|xlsm|parquet|feather|arrow|jsonl|ndjson)$/i.test(name)) return 'table';
    return 'file';
  }

  function openMenu(e: MouseEvent, path: string, dir: boolean) {
    e.preventDefault();
    e.stopPropagation();
    menu = { path, dir, x: Math.min(e.clientX, window.innerWidth - 230), y: Math.min(e.clientY, window.innerHeight - 280) };
  }

  function act(fn: () => void) {
    menu = null;
    fn();
  }

  function upload(dir: string) {
    uploadDir = dir;
    uploadInput.click();
  }

  async function onDrop(e: DragEvent, dir: string) {
    e.preventDefault();
    e.stopPropagation();
    dragOver = null;
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length) await app.upload(files, dir);
  }

  const isActive = (p: string) => app.active === p;
</script>

{#snippet tree(dir: string, depth: number)}
  {#each app.tree[dir] ?? [] as f (f.name)}
    {@const path = `${dir}/${f.name}`}
    {#if f.dir}
      <button
        class="row"
        class:drop={dragOver === path}
        style="padding-left:{8 + depth * 14}px"
        onclick={() => app.toggleDir(path)}
        oncontextmenu={(e) => openMenu(e, path, true)}
        ondragover={(e) => {
          e.preventDefault();
          e.stopPropagation();
          dragOver = path;
        }}
        ondragleave={() => (dragOver = null)}
        ondrop={(e) => onDrop(e, path)}
      >
        <span class="chev" class:open={app.expanded[path]}><Icon name="chevron" size={11} /></span>
        <Icon name="folder" size={14} />
        <span class="name">{f.name}</span>
      </button>
      {#if app.expanded[path]}{@render tree(path, depth + 1)}{/if}
    {:else}
      {@const tab = app.tabs.find((t) => t.path === path)}
      <button class="row file" class:active={isActive(path)} style="padding-left:{22 + depth * 14}px" onclick={() => app.open(path)} oncontextmenu={(e) => openMenu(e, path, false)} title={path.slice(ROOT.length + 1)}>
        <span class="ficon {iconFor(f.name)}"><Icon name={iconFor(f.name)} size={14} /></span>
        <span class="name">{f.name}</span>
        {#if tab?.dirty}<span class="dirty">●</span>{/if}
      </button>
    {/if}
  {/each}
{/snippet}

<div class="explorer">
  <div class="head">
    <h2>Explorer</h2>
    <div class="actions">
      <button title="New R script" onclick={() => app.newFile(ROOT, 'untitled.R')}><Icon name="file" size={15} /></button>
      <button title="New notebook" onclick={() => app.newFile(ROOT, 'untitled.ipynb')}><Icon name="notebook" size={15} /></button>
      <button title="New folder" onclick={() => app.newFolder(ROOT)}><Icon name="newfolder" size={15} /></button>
      <button title="Upload files" onclick={() => upload(ROOT)}><Icon name="upload" size={15} /></button>
      <button title="Refresh" onclick={() => app.refreshAll()}><Icon name="refresh" size={14} /></button>
    </div>
  </div>
  <div
    class="tree"
    class:drop={dragOver === ROOT}
    oncontextmenu={(e) => openMenu(e, ROOT, true)}
    ondragover={(e) => {
      e.preventDefault();
      dragOver = ROOT;
    }}
    ondragleave={() => (dragOver = null)}
    ondrop={(e) => onDrop(e, ROOT)}
    role="tree"
    tabindex="-1"
  >
    {#if app.status === 'starting' && !app.tree[ROOT]}
      <p class="info">Starting R…</p>
    {:else if app.status === 'error'}
      <p class="info err">{app.statusText}</p>
    {:else}
      {@render tree(ROOT, 0)}
      {#if app.tree[ROOT] && !app.tree[ROOT].length}
        <p class="info">No files yet. Create one with the buttons above, or drop files here.</p>
      {/if}
      {#if localSupported}
        <div class="localhead">
          <span>On this computer</span>
          <button onclick={() => app.openLocalFolder()} title="Work directly on a folder from your computer (Chrome/Edge)"><Icon name="folder" size={13} /> Open folder…</button>
        </div>
        {#each localFolders.folders as f (f.mount)}
          <div class="lroot">
            <button class="row" onclick={() => f.status === 'connected' ? app.toggleDir(f.mount) : app.reconnectLocal(f)} oncontextmenu={(e) => f.status === 'connected' && openMenu(e, f.mount, true)} title="{f.name} on your computer: changes are saved there directly">
              <span class="chev" class:open={app.expanded[f.mount] && f.status === 'connected'}><Icon name="chevron" size={11} /></span>
              <Icon name="folder" size={14} />
              <span class="name"><b>{f.name}</b></span>
              {#if f.status === 'loading'}<span class="lstat">loading…</span>{:else if f.status === 'needs-permission'}<span class="lstat warn">click to reconnect</span>{/if}
            </button>
            <button class="lclose" onclick={() => app.closeLocal(f)} title="Close this folder (its files stay on your computer)"><Icon name="x" size={11} /></button>
          </div>
          {#if f.status === 'connected' && app.expanded[f.mount]}{@render tree(f.mount, 1)}{/if}
        {/each}
      {/if}
    {/if}
  </div>
  <div class="foot">
    <button onclick={() => app.backup()} title="Download all your files as one .zip"><Icon name="archive" size={14} /> Back up</button>
    <button onclick={() => (app.dialog = { kind: 'bin' })} title="Files you deleted (kept 30 days)"><Icon name="trash" size={14} /> Recycle bin</button>
  </div>
  <p class="tip">Right-click for more actions. Drop files here to upload them.</p>
</div>

<input type="file" multiple bind:this={uploadInput} hidden onchange={async () => {
  const files = Array.from(uploadInput.files ?? []);
  uploadInput.value = '';
  if (files.length) await app.upload(files, uploadDir);
}} />

{#if menu}
  {@const m = menu}
  {@const dir = m.dir ? m.path : dirName(m.path)}
  <div class="menu" style="left:{m.x}px; top:{m.y}px" role="menu">
    <button role="menuitem" onclick={() => act(() => app.newFile(dir, 'untitled.R'))}><Icon name="rlang" size={14} /> New R script</button>
    <button role="menuitem" onclick={() => act(() => app.newFile(dir, 'untitled.ipynb'))}><Icon name="notebook" size={14} /> New notebook</button>
    <button role="menuitem" onclick={() => act(() => app.newFile(dir, 'notes.txt'))}><Icon name="file" size={14} /> New file…</button>
    <button role="menuitem" onclick={() => act(() => app.newFolder(dir))}><Icon name="newfolder" size={14} /> New folder</button>
    <button role="menuitem" onclick={() => act(() => upload(dir))}><Icon name="upload" size={14} /> Upload files here…</button>
    {#if m.path !== ROOT && !/^\/local\/[^/]+$/.test(m.path)}
      <hr />
      {#if !m.dir}<button role="menuitem" onclick={() => act(() => app.openToSide(m.path))}><Icon name="column" size={14} /> Open to the side</button>{/if}
      {#if !m.dir}<button role="menuitem" onclick={() => act(() => app.download(m.path))}><Icon name="download" size={14} /> Download</button>{/if}
      {#if !m.dir}<button role="menuitem" onclick={() => act(() => (app.dialog = { kind: 'history', path: m.path }))}><Icon name="history" size={14} /> File history…</button>{/if}
      <button role="menuitem" onclick={() => act(() => app.rename(m.path))}><Icon name="type" size={14} /> Rename…</button>
      {#if !m.path.startsWith('/local/') || m.path.split('/').length > 3}
        <button role="menuitem" class="danger" onclick={() => act(() => app.remove(m.path))}><Icon name="trash" size={14} /> {m.path.startsWith('/local/') ? 'Delete from computer' : 'Move to recycle bin'}</button>
      {/if}
    {/if}
  </div>
{/if}

<svelte:window onclick={() => (menu = null)} onkeydown={(e) => e.key === 'Escape' && (menu = null)} />

<style>
  .explorer {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 8px 6px 14px;
  }
  h2 {
    margin: 0;
    font-size: 11.5px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--text-dim);
    font-weight: 700;
  }
  .actions {
    display: flex;
  }
  .actions button {
    background: none;
    border: none;
    color: var(--text-dim);
    padding: 4px 5px;
    border-radius: 5px;
    cursor: pointer;
    display: flex;
  }
  .actions button:hover {
    color: var(--text);
    background: var(--row-hover);
  }
  .tree {
    flex: 1;
    overflow: auto;
    padding-bottom: 20px;
    outline: none;
  }
  .tree.drop,
  .row.drop {
    outline: 2px dashed var(--accent);
    outline-offset: -2px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    background: none;
    border: none;
    color: var(--text);
    font: inherit;
    font-size: 13px;
    padding: 3px 8px;
    cursor: pointer;
    text-align: left;
    white-space: nowrap;
  }
  .row:hover {
    background: var(--row-hover);
  }
  .row.active {
    background: var(--selection);
  }
  .chev {
    display: inline-flex;
    color: var(--text-faint);
    transition: transform 0.12s;
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    flex: 1;
  }
  .ficon {
    display: inline-flex;
    color: var(--text-dim);
  }
  .ficon.rlang {
    color: #f5c542;
  }
  .ficon.notebook {
    color: #f0883e;
  }
  .ficon.table {
    color: #3fb27f;
  }
  .ficon.image {
    color: #c792ea;
  }
  .dirty {
    color: var(--text-dim);
    font-size: 11px;
  }
  .info {
    font-size: 12.5px;
    color: var(--text-dim);
    padding: 6px 14px;
    line-height: 1.5;
  }
  .info.err {
    color: var(--danger);
  }
  .localhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 14px 8px 2px 14px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
    font-size: 11px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--text-dim);
    font-weight: 700;
  }
  .localhead button {
    display: inline-flex;
    gap: 5px;
    align-items: center;
    background: none;
    border: none;
    color: var(--accent);
    font: inherit;
    font-size: 12px;
    text-transform: none;
    letter-spacing: 0;
    font-weight: 500;
    cursor: pointer;
  }
  .lroot {
    display: flex;
    align-items: center;
  }
  .lstat {
    font-size: 11px;
    color: var(--text-faint);
  }
  .lstat.warn {
    color: #e5b450;
  }
  .lclose {
    background: none;
    border: none;
    color: var(--text-faint);
    cursor: pointer;
    padding: 4px 8px;
    display: flex;
  }
  .lclose:hover {
    color: var(--text);
  }
  .tip {
    font-size: 11.5px;
    color: var(--text-faint);
    padding: 0 14px 10px;
    margin: 0;
  }
  .foot {
    display: flex;
    gap: 4px;
    padding: 6px 8px;
    border-top: 1px solid var(--border);
  }
  .foot button {
    flex: 1;
    display: flex;
    gap: 6px;
    align-items: center;
    justify-content: center;
    background: none;
    border: 1px solid transparent;
    color: var(--text-dim);
    font: inherit;
    font-size: 12.5px;
    padding: 5px 6px;
    border-radius: 6px;
    cursor: pointer;
  }
  .foot button:hover {
    color: var(--text);
    background: var(--row-hover);
  }
  .menu {
    position: fixed;
    z-index: 100;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 4px;
    box-shadow: var(--shadow);
    width: 220px;
  }
  .menu button {
    display: flex;
    gap: 9px;
    align-items: center;
    width: 100%;
    background: none;
    border: none;
    color: var(--text);
    text-align: left;
    padding: 7px 9px;
    border-radius: 5px;
    cursor: pointer;
    font: inherit;
    font-size: 13px;
  }
  .menu button:hover {
    background: var(--row-hover);
  }
  .menu .danger {
    color: var(--danger);
  }
  .menu hr {
    border: none;
    border-top: 1px solid var(--border);
    margin: 4px 0;
  }
</style>
