<script lang="ts" module>
  export type NbOutput =
    | { output_type: 'stream'; name: 'stdout' | 'stderr'; text: string }
    | { output_type: 'display_data'; data: Record<string, any>; metadata: Record<string, unknown> }
    | { output_type: 'execute_result'; data: Record<string, any>; metadata: Record<string, unknown>; execution_count: number | null }
    | { output_type: 'error'; ename: string; evalue: string; traceback: string[] };
</script>

<script lang="ts">
  import DOMPurify from 'dompurify';
  import { marked } from 'marked';
  import Chart from './Chart.svelte';
  import ScriptFrame from './ScriptFrame.svelte';

  const vegaKey = (d: Record<string, unknown>) => Object.keys(d).find((k) => /^application\/vnd\.vega(lite)?\.v\d+[+.]json$/.test(k));

  let { output }: { output: NbOutput } = $props();

  const join = (v: string | string[]) => (Array.isArray(v) ? v.join('') : v);
  const html = (s: string) => DOMPurify.sanitize(s, { ADD_ATTR: ['target'] });
</script>

{#if output.output_type === 'stream'}
  <pre class="stream" class:stderr={output.name === 'stderr'}>{join(output.text)}</pre>
{:else if output.output_type === 'error'}
  {#if output.traceback?.length}<pre class="stream stderr error">{output.traceback.join('\n')}</pre>{/if}
{:else}
  {@const d = output.data}
  {@const vk = vegaKey(d)}
  {#if output.metadata?.arr === 'hint'}
    <div class="hint"><span class="bulb">💡</span><div class="html markdown">{@html html(marked.parse(join(d['text/markdown'])) as string)}</div></div>
  {:else if d['application/vnd.plotly.v1+json']}
    <Chart kind="plotly" spec={d['application/vnd.plotly.v1+json']} />
  {:else if vk}
    <Chart kind="vega" spec={d[vk]} />
  {:else if d['image/png']}
    <img class="figure" alt="Figure" src="data:image/png;base64,{join(d['image/png']).replace(/\s/g, '')}" />
  {:else if d['image/svg+xml']}
    <div class="html">{@html html(join(d['image/svg+xml']))}</div>
  {:else if d['text/html'] && /<script/i.test(join(d['text/html']))}
    <ScriptFrame html={join(d['text/html'])} />
  {:else if d['text/html']}
    <div class="html">{@html html(join(d['text/html']))}</div>
  {:else if d['text/markdown']}
    <div class="html markdown">{@html html(marked.parse(join(d['text/markdown'])) as string)}</div>
  {:else if d['text/plain'] !== undefined}
    <pre class="stream">{join(d['text/plain'])}</pre>
  {/if}
{/if}

<style>
  .hint {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    margin: 6px 0 2px;
    padding: 8px 12px;
    border-radius: 8px;
    border-left: 3px solid #56c8d8;
    background: color-mix(in srgb, #56c8d8 10%, transparent);
    font-size: 13.5px;
    line-height: 1.5;
  }
  .hint .markdown :global(p) {
    margin: 0;
  }
  .bulb {
    flex: none;
  }
  .stream {
    margin: 0;
    padding: 6px 10px;
    font-family: var(--mono);
    font-size: 12.8px;
    white-space: pre-wrap;
    word-break: break-word;
    line-height: 1.45;
    max-height: 600px;
    overflow: auto;
  }
  .stderr {
    color: var(--danger);
    background: color-mix(in srgb, var(--danger) 7%, transparent);
    border-radius: 4px;
  }
  .figure {
    max-width: 100%;
    background: #fff;
    border-radius: 6px;
    margin: 4px 10px;
  }
  .html {
    padding: 4px 10px;
    overflow: auto;
    max-height: 600px;
    font-size: 13px;
  }
  .html :global(table) {
    border-collapse: collapse;
    font-family: var(--mono);
    font-size: 12.5px;
  }
  .html :global(th),
  .html :global(td) {
    padding: 4px 10px;
    border-bottom: 1px solid var(--grid-line);
    text-align: right;
    white-space: nowrap;
  }
  .html :global(thead th) {
    border-bottom: 1px solid var(--border);
    font-weight: 600;
  }
  .html :global(tbody tr:nth-child(odd)) {
    background: var(--row-alt);
  }
  .html :global(tbody th) {
    color: var(--text-dim);
  }
</style>
