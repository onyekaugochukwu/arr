<script lang="ts">
  import { app, formatBytes, relPath, BIG_WORKSPACE } from '../state.svelte';
  import Icon from './Icon.svelte';

  let restoreInput: HTMLInputElement;
  $effect(() => {
    app.refreshStorage();
  });
  import { bundledPackages } from '../r/packages';
  import { engine } from '../r/client';
  import { helpRequest } from '../state.svelte';

  const hosted = location.protocol.startsWith('http');
  const bundled = bundledPackages();
  const featured = ['tidyverse', 'dplyr', 'ggplot2', 'tidyr', 'readr', 'readxl', 'janitor', 'skimr', 'broom', 'data.table', 'shiny', 'plotly', 'DT', 'caret', 'lme4', 'randomForest', 'gapminder', 'palmerpenguins'];
  const shown = featured.filter((p) => bundled.includes(p));

  let topic = $state('');
  let helpText = $state<string | null>(null);
  let helpBusy = $state(false);
  async function lookUp(name = topic) {
    name = name.trim().replace(/^\?+/, '').replace(/\(\)$/, '');
    if (!name) return;
    topic = name;
    helpBusy = true;
    try {
      const r = await engine.call('help', name);
      helpText = r.text ?? `No help page called "${name}". Check the spelling, or load its package with library() first.`;
    } catch (e: any) {
      helpText = String(e?.message ?? e);
    } finally {
      helpBusy = false;
    }
  }
  // F1 in the editor (or ?name in a cell) asks for a page here.
  $effect(() => {
    if (helpRequest.topic) {
      const t = helpRequest.topic;
      helpRequest.topic = '';
      lookUp(t);
    }
  });

  let offline = $state<{ done: number; of: number } | null>(null);
  function cachePackages() {
    const sw = navigator.serviceWorker?.controller;
    if (!sw) return;
    offline = { done: 0, of: 1 };
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.packagesCached !== undefined) offline = { done: e.data.packagesCached, of: e.data.of };
    });
    sw.postMessage('cache-packages');
  }
</script>

<div class="help">
  <div class="head"><h2>Settings & help</h2></div>

  <section>
    <h3>R help</h3>
    <form class="lookup" onsubmit={(e) => { e.preventDefault(); lookUp(); }}>
      <input placeholder="A function, e.g. mean or dplyr::filter" bind:value={topic} aria-label="R help topic" />
      <button class="btn small" disabled={helpBusy}>Look up</button>
    </form>
    {#if helpText}<pre class="rhelp">{helpText}</pre>{/if}
  </section>

  <section>
    <h3>Settings</h3>
    <label class="row">
      Theme
      <select bind:value={app.settings.theme} onchange={() => app.saveSettings()}>
        <option value="dark">Dark</option>
        <option value="light">Light</option>
      </select>
    </label>
    <label class="row">
      Editor text size
      <select bind:value={app.settings.fontSize} onchange={() => app.saveSettings()}>
        {#each [12, 13, 14, 15, 16, 18, 20, 24] as s}<option value={s}>{s}px</option>{/each}
      </select>
    </label>
    <label class="row check"><input type="checkbox" bind:checked={app.settings.autoSave} onchange={() => app.saveSettings()} /> Save files automatically</label>
    <label class="row check"><input type="checkbox" bind:checked={app.settings.formatOnSave} onchange={() => app.saveSettings()} /> Format R files when saving (styler)</label>
    <label class="row check"><input type="checkbox" bind:checked={app.settings.present} onchange={() => app.saveSettings()} /> Presentation mode: large text for projecting (Ctrl+Alt+P)</label>
    <label class="row check"><input type="checkbox" bind:checked={app.settings.teacher} onchange={() => app.saveSettings()} /> Teacher tools: write exercise checks in notebooks</label>
    <button class="btn small" onclick={() => app.addSamples()}>Add the sample notebooks and data</button>
  </section>

  <section>
    <h3>Keyboard shortcuts</h3>
    <dl>
      <dt><kbd>F5</kbd></dt><dd>Run the current R script (or open a Shiny app)</dd>
      <dt><kbd>Ctrl</kbd>+<kbd>Enter</kbd> in a script</dt><dd>Run the selected lines (or the current line) in the R console</dd>
      <dt><kbd>Shift</kbd>+<kbd>Enter</kbd></dt><dd>Run a notebook cell and move on</dd>
      <dt><kbd>Ctrl</kbd>+<kbd>Enter</kbd></dt><dd>Run a notebook cell and stay</dd>
      <dt><kbd>Ctrl</kbd>+<kbd>S</kbd></dt><dd>Save</dd>
      <dt><kbd>Ctrl</kbd>+<kbd>Space</kbd></dt><dd>Show suggestions</dd>
      <dt><kbd>F12</kbd></dt><dd>Go to definition</dd>
      <dt><kbd>F2</kbd></dt><dd>Rename a variable or function everywhere</dd>
      <dt><kbd>F1</kbd> on a name</dt><dd>Open its R help page</dd>
      <dt><kbd>Ctrl</kbd>+<kbd>P</kbd></dt><dd>Go to a file by name</dd>
      <dt><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd></dt><dd>Search in all files</dd>
      <dt><kbd>Ctrl</kbd>+<kbd>\</kbd></dt><dd>Open the file in a second editor</dd>
      <dt><kbd>Esc</kbd></dt><dd>In a notebook cell: leave the editor. Then <kbd>A</kbd>/<kbd>B</kbd> add a cell above/below, <kbd>D</kbd><kbd>D</kbd> deletes (<kbd>Z</kbd> undoes), <kbd>M</kbd>/<kbd>Y</kbd> Markdown/code, <kbd>O</kbd> hides output, <kbd>↑</kbd><kbd>↓</kbd> move, <kbd>Enter</kbd> edits</dd>
      <dt><kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>P</kbd></dt><dd>Presentation mode (large text)</dd>
      <dt><kbd>Shift</kbd>+<kbd>Alt</kbd>+<kbd>F</kbd></dt><dd>Format the file</dd>
      <dt><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd></dt><dd>Command palette (in the editor)</dd>
      <dt><kbd>Ctrl</kbd>+<kbd>`</kbd></dt><dd>Show or hide the terminal</dd>
      <dt><kbd>Ctrl</kbd>+<kbd>C</kbd></dt><dd>Stop a running program (in the terminal)</dd>
    </dl>
  </section>

  <section>
    <h3>Packages</h3>
    <p>R {app.pythonVersion}, with base R and its recommended packages (MASS, lattice, Matrix, survival…). {bundled.length} more CRAN packages come with arr and install the first time you use them with <code>library()</code>, including:</p>
    <ul class="pkgs">
      {#each shown as p}<li><code>{p}</code></li>{/each}
    </ul>
    <p>Any other package: <code>install.packages("name")</code> in the console or a cell. It comes from webR's CRAN mirror (CRAN packages built for the browser) and needs internet. Packages that need software outside R, such as Java or a database server, can't run in a browser.</p>
    {#if hosted && navigator.serviceWorker?.controller}
      {#if offline && offline.done >= offline.of && offline.of > 1}
        <p class="small">All {offline.of} package files are saved for offline use.</p>
      {:else if offline}
        <p class="small">Saving packages for offline use… {offline.done} of {offline.of}</p>
      {:else}
        <button class="btn small" onclick={cachePackages}>Save all bundled packages for offline use</button>
        <p class="small">Packages are otherwise saved the first time you use them.</p>
      {/if}
    {/if}
  </section>

  <section>
    <h3>Your files</h3>
    <p>Your files are kept in this browser on this computer. A backup is one .zip of everything: keep it on Google Drive or email it to yourself, and use it to move your work to another computer.</p>
    <div class="btns">
      <button class="btn small primary" onclick={() => app.backup()}><Icon name="archive" size={13} /> Download backup</button>
      <button class="btn small" onclick={() => restoreInput.click()}><Icon name="restore" size={13} /> Restore from backup…</button>
      <button class="btn small" onclick={() => (app.dialog = { kind: 'bin' })}><Icon name="trash" size={13} /> Recycle bin</button>
    </div>
    <p class="small">{app.lastBackup ? `Last backup: ${new Date(app.lastBackup).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : 'No backup downloaded yet.'}</p>
    {#if app.storage}
      {@const st = app.storage}
      <dl class="usage">
        <dt>Your files</dt><dd>{formatBytes(st.bytes)} · {st.files} file{st.files === 1 ? '' : 's'}</dd>
        <dt>File history</dt><dd>{formatBytes(st.historyBytes)}</dd>
        <dt>Recycle bin</dt><dd>{formatBytes(st.trashBytes)}</dd>
        {#if st.quota}<dt>arr in total</dt><dd>{formatBytes(st.used)} (includes the app itself)</dd>{/if}
      </dl>
      <div class="meter" title="Your files compared with the 200 MB guideline"><span class:warn={st.bytes > BIG_WORKSPACE} style="width:{Math.min(100, (st.bytes / BIG_WORKSPACE) * 100)}%"></span></div>
      {#if st.largest.length}
        <p class="small">Largest files:</p>
        <ul class="largest">
          {#each st.largest as f}<li><button onclick={() => app.open(f.path)}>{relPath(f.path)}</button><span>{formatBytes(f.size)}</span></li>{/each}
        </ul>
      {/if}
      <p class="small">
        <Icon name="shield" size={12} />
        {st.persisted
          ? 'Protected: the browser won’t clear these files to free up disk space.'
          : 'Not yet protected from automatic clean-up when the disk is full. Installing arr as an app usually turns this on.'}
      </p>
    {/if}
    <input type="file" accept=".zip,application/zip" hidden bind:this={restoreInput} onchange={() => {
      const f = restoreInput.files?.[0];
      restoreInput.value = '';
      if (f) app.dialog = { kind: 'restore', file: f };
    }} />
  </section>

  <section>
    <h3>Use arr offline</h3>
    {#if hosted}
      <p><b>Install it as an app:</b> in Chrome or Edge, click the install icon at the right of the address bar. arr then opens from your desktop and works offline (after the first visit).</p>
    {/if}
  </section>
</div>

<style>
  .help {
    height: 100%;
    overflow: auto;
    padding-bottom: 20px;
  }
  .head {
    padding: 14px 14px 6px;
  }
  h2 {
    margin: 0;
    font-size: 11.5px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--text-dim);
    font-weight: 700;
  }
  section {
    padding: 4px 16px 8px;
  }
  h3 {
    font-size: 13.5px;
    margin: 12px 0 8px;
  }
  p {
    font-size: 13px;
    line-height: 1.55;
    color: var(--text-dim);
    margin: 0 0 8px;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 13px;
    margin-bottom: 8px;
  }
  .row.check {
    justify-content: flex-start;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 6px 10px;
    font-size: 12.5px;
    margin: 0;
  }
  dt {
    white-space: nowrap;
  }
  dd {
    margin: 0;
    color: var(--text-dim);
  }
  kbd {
    font-family: var(--mono);
    font-size: 11px;
    border: 1px solid var(--border);
    border-bottom-width: 2px;
    border-radius: 4px;
    padding: 0 4px;
    background: var(--input-bg);
  }
  code {
    font-family: var(--mono);
    font-size: 12px;
  }
  .pkgs {
    margin: 0 0 8px;
    padding-left: 18px;
    font-size: 12.5px;
    color: var(--text-dim);
    line-height: 1.8;
  }
  .btns {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
  }
  .btns .btn {
    display: inline-flex;
    gap: 6px;
    align-items: center;
  }
  .small {
    font-size: 12px;
    display: flex;
    gap: 5px;
    align-items: flex-start;
  }
  .usage {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 3px 10px;
    font-size: 12.5px;
    margin: 6px 0 8px;
  }
  .usage dt {
    color: var(--text-dim);
  }
  .usage dd {
    margin: 0;
  }
  .meter {
    height: 6px;
    border-radius: 3px;
    background: var(--input-bg);
    overflow: hidden;
    margin-bottom: 8px;
  }
  .meter span {
    display: block;
    height: 100%;
    background: var(--accent);
  }
  .meter span.warn {
    background: #e5b450;
  }
  .largest {
    list-style: none;
    margin: 0 0 8px;
    padding: 0;
    font-size: 12px;
  }
  .largest li {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 2px 0;
  }
  .largest button {
    background: none;
    border: none;
    color: var(--accent);
    font: inherit;
    padding: 0;
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: left;
  }
  .largest span {
    color: var(--text-dim);
    white-space: nowrap;
  }
  .lookup {
    display: flex;
    gap: 6px;
  }
  .lookup input {
    flex: 1;
    min-width: 0;
  }
  .rhelp {
    white-space: pre-wrap;
    font-size: 12px;
    max-height: 420px;
    overflow: auto;
    background: var(--bg2, rgba(127, 127, 127, 0.08));
    padding: 8px;
    border-radius: 6px;
  }
</style>
