<script lang="ts">
  import Icon from './components/Icon.svelte';
  import Explorer from './components/Explorer.svelte';
  import Help from './components/Help.svelte';
  import Welcome from './components/Welcome.svelte';
  import CodeEditor from './components/CodeEditor.svelte';
  import Notebook from './components/Notebook.svelte';
  import FileViews from './components/FileViews.svelte';
  import TerminalPanel from './components/TerminalPanel.svelte';
  import Panels from './components/Panels.svelte';
  import Banner from './components/Banner.svelte';
  import Dialogs from './components/Dialogs.svelte';
  import Search from './components/Search.svelte';
  import Outline from './components/Outline.svelte';
  import QuickOpen from './components/QuickOpen.svelte';
  import DebugBar from './components/DebugBar.svelte';
  import ShinyView from './components/ShinyView.svelte';
  import DebugView from './components/DebugView.svelte';
  import { tick } from 'svelte';

  let searchPanel = $state<Search>();
  import { app, baseName, closeListeners, renameListeners, kindOf } from './state.svelte';
  import { disposeModel, renameModel } from './editor/models';
  import { engine } from './r/client';

  let sideWidth = $state(260);
  let panelHeight = $state(260);
  let installPrompt = $state<any>(null);
  let promptValue = $state('');

  closeListeners.add((p) => disposeModel(p));
  renameListeners.add((from, to) => renameModel(from, to));

  $effect(() => {
    document.documentElement.dataset.theme = app.settings.theme;
  });
  $effect(() => {
    document.documentElement.classList.toggle('present', app.settings.present);
  });

  function togglePresent() {
    app.settings.present = !app.settings.present;
    app.saveSettings();
    app.toast('info', app.settings.present ? 'Presentation mode: larger text everywhere. Press Ctrl+Alt+P to switch back.' : 'Presentation mode off.');
  }
  $effect(() => {
    if (app.prompt) promptValue = app.prompt.value;
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e;
  });

  function showSide(s: typeof app.side) {
    if (app.side === s && app.sideOpen) app.sideOpen = false;
    else {
      app.side = s;
      app.sideOpen = true;
    }
  }

  function toggleTheme() {
    app.settings.theme = app.settings.theme === 'dark' ? 'light' : 'dark';
    app.saveSettings();
  }

  function drag(e: PointerEvent, which: 'side' | 'panel') {
    const startY = e.clientY, startH = panelHeight;
    const move = (ev: PointerEvent) => {
      if (which === 'side') sideWidth = Math.max(180, Math.min(520, ev.clientX - 48));
      else panelHeight = Math.max(100, Math.min(window.innerHeight - 160, startH + (startY - ev.clientY)));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    e.preventDefault();
  }

  /** Shortcuts that must work even when the editor has focus (registered in the capture phase). */
  function onKeyCapture(e: KeyboardEvent) {
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      e.stopPropagation();
      app.quickOpen = true;
    } else if (ctrl && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      e.stopPropagation();
      app.side = 'search';
      app.sideOpen = true;
      tick().then(() => searchPanel?.focus());
    } else if (ctrl && e.shiftKey && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      showSide('explorer');
    } else if (ctrl && e.key === '\\') {
      e.preventDefault();
      e.stopPropagation();
      if (app.split) closeSplit();
      else if (app.active) app.openToSide(app.active);
    }
  }

  function closeSplit() {
    const p = app.split;
    app.split = null;
    if (p && !app.tabs.some((t) => t.path === p)) closeListeners.forEach((fn) => fn(p));
  }

  function onKey(e: KeyboardEvent) {
    if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      togglePresent();
      return;
    }
    if (e.ctrlKey && (e.key === '`' || e.code === 'Backquote')) {
      e.preventDefault();
      if (app.panelOpen && app.panel === 'terminal') app.panelOpen = false;
      else {
        app.panelOpen = true;
        app.panel = 'terminal';
      }
    }
  }

  function closePrompt(v: string | null) {
    app.prompt?.resolve(v);
    app.prompt = null;
  }

  const problemCount = $derived(Object.entries(app.problems).filter(([p]) => app.tabs.some((t) => t.path === p)).reduce((n, [, l]) => n + l.length, 0));
  const tabIcon = (p: string) => (p.startsWith('shiny:') ? 'app' : p.startsWith('frame:') || /\.(parquet|xlsx?|xlsm|feather|arrow|jsonl|ndjson|tsv)$/i.test(p) ? 'table' : /\.ipynb$/i.test(p) ? 'notebook' : /\.r$/i.test(p) ? 'rlang' : /\.(png|jpe?g|gif|svg|webp)$/i.test(p) ? 'image' : /\.csv$/i.test(p) ? 'table' : 'file');
</script>

<svelte:window onkeydown={onKey} onkeydowncapture={onKeyCapture} />

<div class="app">
  <div class="top">
    <nav class="rail" aria-label="Main">
      <button class="logo" title="Home" onclick={() => (app.active = null)}>
        <svg viewBox="0 0 64 64" width="28" height="28" aria-hidden="true"><ellipse cx="30" cy="28" rx="25" ry="17" fill="none" stroke="#9aa5b8" stroke-width="6" /><path d="M22 18h15a8 8 0 0 1 0 16h-15zM22 18v32M34 34l10 16" fill="none" stroke="#2f7fe0" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <button class="rail-btn" class:on={app.sideOpen && app.side === 'explorer'} onclick={() => showSide('explorer')} title="Explorer (Ctrl+Shift+E)"><Icon name="files" size={21} /></button>
      <button class="rail-btn" class:on={app.sideOpen && app.side === 'search'} onclick={() => { showSide('search'); tick().then(() => searchPanel?.focus()); }} title="Search in all files (Ctrl+Shift+F)"><Icon name="search" size={20} /></button>
      <button class="rail-btn" class:on={app.sideOpen && app.side === 'outline'} onclick={() => showSide('outline')} title="Outline of the current file"><Icon name="outline" size={20} /></button>
      {#if app.debugging}<button class="rail-btn" class:on={app.sideOpen && app.side === 'debug'} onclick={() => showSide('debug')} title="Debugger: variables and call stack"><Icon name="bug" size={20} /></button>{/if}
      <button class="rail-btn" class:on={app.panelOpen && app.panel === 'terminal'} onclick={() => { app.panelOpen = !(app.panelOpen && app.panel === 'terminal'); app.panel = 'terminal'; }} title="Terminal (Ctrl+`)"><Icon name="terminal" size={20} /></button>
      <span class="grow"></span>
      {#if installPrompt}
        <button class="rail-btn" onclick={async () => { await installPrompt.prompt(); installPrompt = null; }} title="Install arr as an app"><Icon name="install" size={20} /></button>
      {/if}
      <button class="rail-btn" class:on={app.settings.present} onclick={togglePresent} title="Presentation mode: large text for projecting (Ctrl+Alt+P)"><Icon name="display" size={20} /></button>
      <button class="rail-btn" onclick={toggleTheme} title="Switch theme"><Icon name={app.settings.theme === 'dark' ? 'sun' : 'moon'} size={20} /></button>
      <button class="rail-btn" class:on={app.sideOpen && app.side === 'help'} onclick={() => showSide('help')} title="Settings & help"><Icon name="settings" size={20} /></button>
    </nav>

    {#if app.sideOpen}
      <aside class="side" style="width:{sideWidth}px">
        {#if app.side === 'explorer'}<Explorer />{:else if app.side === 'search'}<Search bind:this={searchPanel} />{:else if app.side === 'outline'}<Outline />{:else if app.side === 'debug'}<div class="sidecol"><div class="sidehead">Debugger</div><DebugView narrow /></div>{:else}<Help />{/if}
      </aside>
      <div class="vsplit" onpointerdown={(e) => drag(e, 'side')} role="separator" aria-orientation="vertical" aria-label="Resize"></div>
    {/if}

    <main class="main">
      <div class="work">
        <Banner />
        <div class="tabbar" role="tablist">
          {#each app.tabs as t (t.path)}
            <div class="tab" class:on={t.path === app.active} role="tab" aria-selected={t.path === app.active} onauxclick={(e) => e.button === 1 && app.close(t.path)} title={t.path}>
              <button class="tab-title" onclick={() => { app.active = t.path; if (t.kind === 'notebook') app.notebook = t.path; app.persistTabs(); }}>
                <span class="ticon ti-{tabIcon(t.path)}"><Icon name={tabIcon(t.path)} size={13} /></span>
                <span class="tname">{baseName(t.path)}</span>
              </button>
              <button class="tab-x" class:dirty={t.dirty} onclick={() => app.close(t.path)} title={t.dirty ? 'Unsaved changes' : 'Close'}>
                {#if t.dirty}<span class="dot-dirty">●</span>{/if}<span class="x"><Icon name="x" size={12} /></span>
              </button>
            </div>
          {/each}
        </div>
        <div class="content" class:has-split={!!app.split}>
          <DebugBar />
          <div class="primary">
          {#each app.tabs as t (t.path)}
            <div class="view" class:hidden={t.path !== app.active}>
              {#if t.kind === 'notebook'}
                <Notebook path={t.path} />
              {:else if t.kind === 'shiny'}
                <ShinyView path={t.path} />
              {:else if t.kind === 'image' || t.kind === 'csv' || t.kind === 'data' || t.kind === 'frame'}
                <FileViews path={t.path} kind={t.kind} />
              {:else}
                <CodeEditor path={t.path} />
              {/if}
            </div>
          {/each}
          {#if !app.activeTab}
            <div class="view scroll"><Welcome /></div>
          {/if}
          </div>
          {#if app.split}
            {@const sp = app.split}
            <div class="secondary">
              <div class="sphead">
                <span class="ticon ti-{tabIcon(sp)}"><Icon name={tabIcon(sp)} size={13} /></span>
                <span class="tname">{baseName(sp)}</span>
                <span class="grow"></span>
                <button class="tab-x" onclick={closeSplit} title="Close the second editor (Ctrl+\)"><Icon name="x" size={12} /></button>
              </div>
              <div class="spbody">
                {#key sp}
                  {#if kindOf(sp) === 'notebook'}
                    <Notebook path={sp} />
                  {:else if ['image', 'csv', 'data', 'frame'].includes(kindOf(sp))}
                    <FileViews path={sp} kind={kindOf(sp) as 'image' | 'csv' | 'data' | 'frame'} />
                  {:else}
                    <CodeEditor path={sp} />
                  {/if}
                {/key}
              </div>
            </div>
          {/if}
        </div>
      </div>

      <div class="hsplit" class:hidden={!app.panelOpen} onpointerdown={(e) => drag(e, 'panel')} role="separator" aria-orientation="horizontal" aria-label="Resize"></div>
      <section class="panel" class:hidden={!app.panelOpen} style="height:{panelHeight}px">
        <div class="ptabs">
          {#each [['terminal', 'Terminal'], ['plots', 'Plots'], ['variables', 'Variables'], ['problems', 'Problems']] as [id, label]}
            <button class="ptab" class:on={app.panel === id} onclick={() => (app.panel = id as typeof app.panel)}>
              {label}{#if id === 'problems' && problemCount}<span class="badge">{problemCount}</span>{/if}
            </button>
          {/each}
          <span class="grow"></span>
          {#if app.busy}
            <button class="btn ghost small" onclick={() => engine.stop()} title="Stop the running program">■ Stop</button>
          {/if}
          <button class="pclose" onclick={() => (app.panelOpen = false)} title="Hide panel"><Icon name="x" size={13} /></button>
        </div>
        <div class="pbody">
          <div class="pfill" class:hidden={app.panel !== 'terminal'}><TerminalPanel visible={app.panelOpen && app.panel === 'terminal'} /></div>
          {#if app.panel !== 'terminal'}<div class="pfill"><Panels panel={app.panel as 'plots' | 'variables' | 'problems'} /></div>{/if}
        </div>
      </section>
    </main>
  </div>

  <footer class="status">
    <span class="st" class:busy={app.busy || app.status === 'starting'} class:err={app.status === 'error'}>
      <Icon name="rlang" size={13} /> R {app.pythonVersion || ''} · {app.statusText}
    </span>
    <span class="grow"></span>
    {#if app.activeTab && app.activeTab.kind !== 'image'}
      <span>Ln {app.cursor.line}, Col {app.cursor.column}</span>
      <span>Spaces: 2</span>
      <span>{app.activeTab.kind === 'notebook' ? 'Jupyter notebook' : /\.r$/i.test(app.activeTab.path) ? 'R' : 'Text'}</span>
    {/if}
    <button class="sbtn" onclick={() => { app.panelOpen = true; app.panel = 'problems'; }}><Icon name="warning" size={12} /> {problemCount}</button>
  </footer>
</div>

{#if app.prompt}
  <div class="backdrop" onpointerdown={(e) => e.target === e.currentTarget && closePrompt(null)} role="presentation">
    <form class="dialog" onsubmit={(e) => (e.preventDefault(), closePrompt(promptValue.trim() || null))}>
      <h2>{app.prompt.title}</h2>
      <!-- svelte-ignore a11y_autofocus -->
      <input bind:value={promptValue} autofocus spellcheck="false" onfocus={(e) => {
        const el = e.currentTarget as HTMLInputElement;
        const dot = el.value.lastIndexOf('.');
        el.setSelectionRange(0, dot > 0 ? dot : el.value.length);
      }} onkeydown={(e) => e.key === 'Escape' && closePrompt(null)} />
      <div class="actions">
        <button type="button" class="btn" onclick={() => closePrompt(null)}>Cancel</button>
        <button type="submit" class="btn primary">{app.prompt.ok}</button>
      </div>
    </form>
  </div>
{/if}

<Dialogs />
<QuickOpen />

<div class="toasts" aria-live="polite">
  {#each app.toasts as t (t.id)}
    <div class="toast {t.kind}">
      <span>{t.text}</span>
      {#if t.action}<button class="taction" onclick={() => { t.action?.run(); app.dismiss(t.id); }}>{t.action.label}</button>{/if}
      <button onclick={() => app.dismiss(t.id)} aria-label="Dismiss"><Icon name="x" size={12} /></button>
    </div>
  {/each}
</div>

<style>
  .app {
    display: flex;
    flex-direction: column;
    height: 100vh;
    overflow: hidden;
  }
  .top {
    flex: 1;
    display: flex;
    min-height: 0;
  }
  .rail {
    width: 48px;
    flex: none;
    background: var(--rail);
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 8px 0;
    gap: 4px;
    border-right: 1px solid var(--border);
  }
  .logo {
    background: none;
    border: none;
    cursor: pointer;
    padding: 2px;
    margin-bottom: 8px;
  }
  .rail-btn {
    width: 38px;
    height: 38px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: none;
    color: var(--text-dim);
    border-radius: 8px;
    cursor: pointer;
    position: relative;
  }
  .rail-btn:hover {
    color: var(--text);
    background: var(--row-hover);
  }
  .rail-btn.on {
    color: var(--text);
  }
  .rail-btn.on::before {
    content: '';
    position: absolute;
    left: -5px;
    top: 8px;
    bottom: 8px;
    width: 3px;
    border-radius: 2px;
    background: var(--accent);
  }
  .grow {
    flex: 1;
  }
  .sidecol {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .sidehead {
    padding: 10px 14px 2px;
    font-size: 11.5px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #e5b450;
    font-weight: 700;
  }
  .side {
    flex: none;
    background: var(--side);
    overflow: hidden;
  }
  .vsplit {
    width: 5px;
    margin: 0 -2px;
    z-index: 5;
    cursor: col-resize;
    background: linear-gradient(to right, transparent 2px, var(--border) 2px, var(--border) 3px, transparent 3px);
    flex: none;
  }
  .hsplit {
    height: 5px;
    margin: -2px 0;
    z-index: 5;
    cursor: row-resize;
    background: linear-gradient(to bottom, transparent 2px, var(--border) 2px, var(--border) 3px, transparent 3px);
    flex: none;
  }
  .vsplit:hover,
  .hsplit:hover {
    background: var(--accent);
  }
  .main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .work {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .tabbar {
    display: flex;
    background: var(--side);
    border-bottom: 1px solid var(--border);
    overflow-x: auto;
    min-height: 36px;
    scrollbar-width: thin;
  }
  .tab {
    display: flex;
    align-items: center;
    border-right: 1px solid var(--border);
    flex: none;
    max-width: 220px;
    position: relative;
  }
  .tab.on {
    background: var(--bg);
  }
  .tab.on::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    height: 2px;
    background: var(--accent);
  }
  .tab-title {
    display: flex;
    align-items: center;
    gap: 6px;
    background: none;
    border: none;
    color: var(--text-dim);
    font: inherit;
    font-size: 13px;
    padding: 0 4px 0 12px;
    height: 100%;
    cursor: pointer;
    min-width: 0;
  }
  .tab.on .tab-title {
    color: var(--text);
  }
  .tname {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ticon {
    display: inline-flex;
  }
  .ticon.ti-rlang {
    color: #f5c542;
  }
  .ticon.ti-notebook {
    color: #f0883e;
  }
  .ticon.ti-table {
    color: #3fb27f;
  }
  .tab-x {
    background: none;
    border: none;
    color: var(--text-faint);
    width: 22px;
    height: 22px;
    margin-right: 6px;
    border-radius: 4px;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .tab-x:hover {
    background: var(--row-hover);
    color: var(--text);
  }
  .tab-x .x {
    display: inline-flex;
  }
  .tab-x.dirty .x {
    display: none;
  }
  .tab-x.dirty:hover .x {
    display: inline-flex;
  }
  .tab-x.dirty:hover .dot-dirty {
    display: none;
  }
  .dot-dirty {
    font-size: 12px;
    color: var(--text);
  }
  .content {
    flex: 1;
    min-height: 0;
    position: relative;
    background: var(--bg);
    display: flex;
  }
  .primary {
    flex: 1;
    min-width: 0;
    position: relative;
  }
  .secondary {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    border-left: 1px solid var(--border);
  }
  .sphead {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 4px 0 12px;
    min-height: 30px;
    font-size: 12.5px;
    background: var(--side);
    border-bottom: 1px solid var(--border);
  }
  .spbody {
    flex: 1;
    min-height: 0;
    position: relative;
  }
  .view {
    position: absolute;
    inset: 0;
  }
  .scroll {
    overflow: auto;
  }
  .hidden {
    display: none !important;
  }
  .panel {
    flex: none;
    display: flex;
    flex-direction: column;
    background: var(--editor-bg);
  }
  .ptabs {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 8px;
    min-height: 32px;
    border-bottom: 1px solid var(--border);
  }
  .ptab {
    background: none;
    border: none;
    border-bottom: 2px solid transparent;
    color: var(--text-dim);
    font: inherit;
    font-size: 11.5px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    padding: 8px 10px 6px;
    cursor: pointer;
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .ptab.on {
    color: var(--text);
    border-bottom-color: var(--accent);
  }
  .badge {
    background: var(--input-bg);
    border-radius: 8px;
    padding: 0 6px;
    font-size: 10.5px;
  }
  .pclose {
    background: none;
    border: none;
    color: var(--text-faint);
    cursor: pointer;
    padding: 4px;
    display: flex;
  }
  .pbody {
    flex: 1;
    min-height: 0;
    position: relative;
  }
  .pfill {
    position: absolute;
    inset: 0;
  }
  .status {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 0 12px;
    height: 24px;
    flex: none;
    background: var(--accent-strong);
    color: #fff;
    font-size: 12px;
  }
  .st {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .st.busy {
    animation: pulse 1.2s ease-in-out infinite;
  }
  .st.err {
    color: #ffd4d4;
  }
  .sbtn {
    background: none;
    border: none;
    color: inherit;
    font: inherit;
    display: flex;
    gap: 4px;
    align-items: center;
    cursor: pointer;
  }
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.4);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 15vh;
    z-index: 200;
  }
  .dialog {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--shadow);
    width: min(460px, 92vw);
    padding: 18px 20px;
  }
  .dialog h2 {
    margin: 0 0 12px;
    font-size: 15px;
  }
  .dialog input {
    width: 100%;
    font-family: var(--mono);
    font-size: 14px;
    padding: 8px 10px;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 14px;
  }
  .toasts {
    position: fixed;
    right: 16px;
    bottom: 36px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    z-index: 300;
    max-width: 420px;
  }
  .toast {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    background: var(--panel);
    border: 1px solid var(--border);
    border-left: 4px solid var(--accent);
    border-radius: 8px;
    padding: 10px 12px;
    box-shadow: var(--shadow);
    font-size: 13.5px;
    line-height: 1.45;
  }
  .toast.success {
    border-left-color: var(--ok);
  }
  .toast.error {
    border-left-color: var(--danger);
  }
  .toast span {
    flex: 1;
  }
  .toast .taction {
    color: var(--accent);
    font: inherit;
    font-weight: 600;
    padding: 0 4px;
  }
  .toast button {
    background: none;
    border: none;
    color: var(--text-faint);
    cursor: pointer;
  }
</style>
