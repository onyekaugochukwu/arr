<script lang="ts">
  import { onMount } from 'svelte';
  import { Terminal } from '@xterm/xterm';
  import { FitAddon } from '@xterm/addon-fit';
  import '@xterm/xterm/css/xterm.css';
  import { Shell } from '../terminal/shell.svelte';
  import { terminal } from '../terminal/instance';
  import { app } from '../state.svelte';

  let { visible }: { visible: boolean } = $props();
  let host: HTMLDivElement;
  let term: Terminal;
  let fit: FitAddon;

  const themes = {
    dark: { background: '#1b1f27', foreground: '#e6e9ef', cursor: '#4f9cf7', selectionBackground: '#2f4a73', black: '#1b1f27', blue: '#4f9cf7', cyan: '#56c8d8', green: '#3fb27f', red: '#ef6461', yellow: '#e5b450', brightBlack: '#6b7689' },
    light: { background: '#ffffff', foreground: '#1f2430', cursor: '#2f7fe0', selectionBackground: '#cfe0fb', black: '#1f2430', blue: '#2f7fe0', cyan: '#0e7490', green: '#2c9a6a', red: '#d64541', yellow: '#a16207', brightBlack: '#8a94a6' },
  };

  onMount(() => {
    term = new Terminal({
      fontFamily: "'Cascadia Code', 'JetBrains Mono', Consolas, 'SF Mono', Menlo, monospace",
      fontSize: app.settings.present ? 20 : 13,
      cursorBlink: true,
      convertEol: false,
      scrollback: 5000,
      theme: themes[app.settings.theme],
      allowProposedApi: true,
    });
    fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    const shell = new Shell(term);
    terminal.shell = shell;
    // Wait for R, so the first prompt appears when commands work.
    term.write('\x1b[2mStarting R…\x1b[0m');
    const startShell = () => {
      term.write('\r\x1b[2K');
      shell.start();
    };
    if (app.status === 'ready') startShell();
    else {
      const stop = $effect.root(() => {
        $effect(() => {
          if (app.status === 'ready') {
            startShell();
            queueMicrotask(stop);
          } else if (app.status === 'error') {
            term.write(`\r\x1b[2K\x1b[31m${app.statusText}\x1b[0m\r\n`);
            queueMicrotask(stop);
          }
        });
      });
    }
    const ro = new ResizeObserver(() => {
      if (host.offsetWidth && host.offsetHeight) fit.fit();
    });
    ro.observe(host);
    return () => ro.disconnect();
  });

  $effect(() => {
    if (term) term.options.theme = themes[app.settings.theme];
  });
  $effect(() => {
    const size = app.settings.present ? 20 : 13;
    if (term && term.options.fontSize !== size) {
      term.options.fontSize = size;
      queueMicrotask(() => fit?.fit());
    }
  });
  $effect(() => {
    if (visible && term) {
      queueMicrotask(() => {
        fit.fit();
        term.focus();
      });
    }
  });
</script>

<div class="term" bind:this={host}></div>

<style>
  .term {
    height: 100%;
    width: 100%;
    padding: 4px 0 0 10px;
    background: var(--editor-bg);
  }
  .term :global(.xterm) {
    height: 100%;
  }
  .term :global(.xterm-viewport) {
    background: transparent !important;
  }
</style>
