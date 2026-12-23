<script lang="ts">
  import { engine } from '../r/client';
  import { app, relPath, frameOf } from '../state.svelte';
  import CodeEditor from './CodeEditor.svelte';
  import DataViewer from './DataViewer.svelte';
  import { csvSource, engineSource } from '../lib/data-sources';
  import type { DataSource } from './DataViewer.svelte';

  let { path, kind }: { path: string; kind: 'image' | 'csv' | 'data' | 'frame' } = $props();

  let url = $state('');
  let source = $state<DataSource | null>(null);
  let asText = $state(false);
  let loadError = $state('');

  $effect(() => {
    app.fileChanged;
    loadError = '';
    if (kind === 'image') {
      engine.call('read', path, true).then((b: Uint8Array) => {
        if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(new Blob([b as BlobPart], { type: path.endsWith('.svg') ? 'image/svg+xml' : 'image/png' }));
      });
    } else if (kind === 'csv' && !asText) {
      engine
        .call('read', path)
        .then((t: string) => (source = csvSource(t, /\.tsv$/i.test(path) ? '\t' : ',')))
        .catch((e: any) => (loadError = String(e?.message ?? e)));
    } else if (kind === 'data') {
      source = engineSource({ file: path });
    }
  });

  const frame = $derived(kind === 'frame' ? frameOf(path) : null);
  const frameSource = $derived(frame ? engineSource({ nb: frame.nb, name: frame.name }) : null);
</script>

{#if kind === 'image'}
  <div class="image">{#if url}<img src={url} alt={relPath(path)} />{/if}</div>
{:else if kind === 'frame' && frame && frameSource}
  <DataViewer source={frameSource} title="{frame.name} · from {relPath(frame.nb)}" version={app.variablesVersion} />
{:else if asText}
  <div class="wrap">
    <div class="bar"><span>{relPath(path)}</span><button class="btn ghost small" onclick={() => (asText = false)}>Show as table</button></div>
    <div class="fill"><CodeEditor {path} /></div>
  </div>
{:else if loadError}
  <p class="error">{loadError}</p>
{:else if source}
  <DataViewer {source} title={relPath(path)} version={app.fileChanged}>
    {#snippet actions()}
      {#if kind === 'csv'}<button class="btn ghost small" onclick={() => (asText = true)}>Edit as text</button>{/if}
    {/snippet}
  </DataViewer>
{/if}

<style>
  .image {
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: auto;
    background: repeating-conic-gradient(var(--row-alt) 0% 25%, transparent 0% 50%) 50% / 20px 20px;
  }
  .image img {
    max-width: 95%;
    max-height: 95%;
  }
  .wrap {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .fill {
    flex: 1;
    min-height: 0;
  }
  .bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 4px 10px;
    min-height: 34px;
    border-bottom: 1px solid var(--border);
    font-size: 12.5px;
    color: var(--text-dim);
  }
  .error {
    color: var(--danger);
    padding: 16px;
  }
</style>
