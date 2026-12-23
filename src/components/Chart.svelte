<script lang="ts" module>
  import { engine } from '../r/client';

  let plotlyReady: Promise<any> | null = null;

  /** Plotly's JavaScript ships inside the Python plotly package, so it works offline. */
  function loadPlotly(): Promise<any> {
    plotlyReady ??= (async () => {
      if ((window as any).Plotly) return (window as any).Plotly;
      const js: string = await engine.call('plotlyJs');
      const el = document.createElement('script');
      el.textContent = js;
      document.head.appendChild(el);
      return (window as any).Plotly;
    })().catch((e) => {
      plotlyReady = null;
      throw e;
    });
    return plotlyReady;
  }
</script>

<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { app } from '../state.svelte';

  let { kind, spec }: { kind: 'plotly' | 'vega'; spec: any } = $props();
  let host: HTMLDivElement;
  let error = $state('');
  let cleanup: (() => void) | undefined;

  onMount(async () => {
    try {
      if (kind === 'plotly') {
        const Plotly = await loadPlotly();
        const data = typeof spec === 'string' ? JSON.parse(spec) : JSON.parse(JSON.stringify(spec));
        await Plotly.newPlot(host, data.data ?? [], { ...(data.layout ?? {}), autosize: true }, { responsive: true, displaylogo: false });
        cleanup = () => Plotly.purge(host);
      } else {
        const { default: embed } = await import('vega-embed');
        // A plain copy: notebook outputs are reactive proxies, which vega-embed can't clone.
        const plain = typeof spec === 'string' ? JSON.parse(spec) : JSON.parse(JSON.stringify(spec));
        const result = await embed(host, plain, {
          actions: { export: true, source: false, compiled: false, editor: false },
          theme: app.settings.theme === 'dark' ? 'dark' : undefined,
        });
        cleanup = () => result.finalize();
      }
    } catch (e: any) {
      error = `This chart couldn't be drawn: ${e?.message ?? e}`;
    }
  });

  onDestroy(() => cleanup?.());
</script>

<div class="chart {kind}" bind:this={host}></div>
{#if error}<p class="err">{error}</p>{/if}

<style>
  .chart.plotly {
    width: 100%;
    min-height: 360px;
    background: #fff;
    border-radius: 6px;
  }
  .chart.vega {
    padding: 4px 0;
  }
  .err {
    color: var(--danger);
    font-size: 13px;
  }
</style>
