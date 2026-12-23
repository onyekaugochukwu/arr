<script lang="ts">
  // A running Shiny app. Its pages are served by R through arr's service worker (see r/shiny.ts).
  import { engine } from '../r/client';
  import { app } from '../state.svelte';
  import Icon from './Icon.svelte';

  let { path }: { path: string } = $props();
  const m = $derived(/^shiny:([^#]+)#?(.*)$/.exec(path));
  const name = $derived(m?.[1] ?? '');
  const title = $derived(m?.[2] || 'Shiny app');
  let frame = $state<HTMLIFrameElement>();
  let stopped = $state(false);
  const controlled = typeof navigator !== 'undefined' && !!navigator.serviceWorker?.controller;

  function reload() {
    frame?.contentWindow?.location.reload();
  }
  async function stop() {
    stopped = true;
    await engine.shiny.stop(name);
    app.close(path);
  }
</script>

<div class="shiny">
  <div class="bar">
    <Icon name="app" size={14} />
    <span class="title">{title}</span>
    <span class="note">Running in your browser. Messages from the app appear in the terminal.</span>
    <button class="btn small" onclick={reload} title="Reload the app page"><Icon name="restore" size={13} /> Reload</button>
    <button class="btn small" onclick={stop} title="Stop the app"><Icon name="x" size={13} /> Stop</button>
  </div>
  {#if !controlled}
    <p class="warn">Shiny apps need arr's offline helper (service worker), which starts after the first reload. Reload the page and run the app again.</p>
  {:else if !stopped}
    <iframe bind:this={frame} src={`./__shiny/${name}/`} title={title} allow="clipboard-write; fullscreen"></iframe>
  {/if}
</div>

<style>
  .shiny {
    display: flex;
    flex-direction: column;
    height: 100%;
    background: #fff;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--border, #d0d7de);
    background: var(--bg2, #f6f8fa);
    color: var(--fg, #1f2328);
    font-size: 12.5px;
  }
  .title {
    font-weight: 600;
  }
  .note {
    flex: 1;
    opacity: 0.7;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  iframe {
    flex: 1;
    width: 100%;
    border: 0;
    background: #fff;
  }
  .warn {
    padding: 16px;
    color: #9a6700;
  }
</style>
