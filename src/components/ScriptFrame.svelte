<script lang="ts">
  // HTML output that runs its own JavaScript (Bokeh, Folium maps, …) is shown in a
  // sandboxed frame: its scripts run, but can't touch arr or your files.
  import { onMount, onDestroy } from 'svelte';

  let { html }: { html: string } = $props();
  const id = Math.random().toString(36).slice(2);
  let height = $state(420);

  const resize = `<script>(function(){function s(){parent.postMessage({arrFrame:${JSON.stringify(id)},height:document.documentElement.scrollHeight},'*')}new ResizeObserver(s).observe(document.documentElement);addEventListener('load',s);setTimeout(s,500)})()<\/script>`;
  const doc = $derived(/<\/body>/i.test(html) ? html.replace(/<\/body>/i, resize + '</body>') : `<!doctype html><meta charset="utf-8"><body style="margin:0;font-family:system-ui">${html}${resize}</body>`);

  function onMessage(e: MessageEvent) {
    if (e.data?.arrFrame === id && typeof e.data.height === 'number') height = Math.min(1600, Math.max(60, e.data.height + 4));
  }
  onMount(() => window.addEventListener('message', onMessage));
  onDestroy(() => window.removeEventListener('message', onMessage));
</script>

<iframe title="Interactive output" sandbox="allow-scripts allow-popups" srcdoc={doc} style="height:{height}px"></iframe>

<style>
  iframe {
    width: 100%;
    border: none;
    background: #fff;
    border-radius: 6px;
  }
</style>
