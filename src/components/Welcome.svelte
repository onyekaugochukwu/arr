<script lang="ts">
  import Icon from './Icon.svelte';
  import { app, ROOT } from '../state.svelte';

  const sample = `${ROOT}/notebooks/01_r_basics.ipynb`;
  const hasSample = $derived(!!app.tree[`${ROOT}/notebooks`]?.some((f) => f.name === '01_r_basics.ipynb') || !!app.tree[ROOT]?.some((f) => f.name === 'notebooks'));
</script>

<div class="welcome">
  <header>
    <svg viewBox="0 0 64 64" width="56" height="56" aria-hidden="true"><ellipse cx="30" cy="28" rx="25" ry="17" fill="none" stroke="#9aa5b8" stroke-width="6" /><path d="M22 18h15a8 8 0 0 1 0 16h-15zM22 18v32M34 34l10 16" fill="none" stroke="#2f7fe0" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" /></svg>
    <div>
      <h1>arr</h1>
      <p>R for data science, in your browser. Notebooks, scripts, Shiny apps and a console: nothing to install, and your files stay on this computer.</p>
    </div>
  </header>

  <div class="cards">
    <button class="card" onclick={() => app.newFile(ROOT, 'untitled.R')}>
      <span class="ci py"><Icon name="rlang" size={22} /></span>
      <span class="ct">New R script</span>
      <span class="cd">Write a script, then press Run (F5), or run a line with Ctrl+Enter. Output appears in the console.</span>
    </button>
    <button class="card" onclick={() => app.newFile(ROOT, 'untitled.ipynb')}>
      <span class="ci nb"><Icon name="notebook" size={22} /></span>
      <span class="ct">New notebook</span>
      <span class="cd">Code and notes in cells, with tables and charts under each cell.</span>
    </button>
    {#if hasSample}
      <button class="card" onclick={() => app.open(sample)}>
        <span class="ci data"><Icon name="chart" size={22} /></span>
        <span class="ct">Open the R basics notebook</span>
        <span class="cd">Explore the Naija Mart store data, with exercises you can check.</span>
      </button>
    {/if}
  </div>

  <section class="tips">
    <h2>Good to know</h2>
    <ul>
      <li><kbd>F5</kbd> runs the current script · <kbd>Ctrl</kbd>+<kbd>Enter</kbd> runs the current line · <kbd>Shift</kbd>+<kbd>Enter</kbd> runs a notebook cell · <kbd>Ctrl</kbd>+<kbd>`</kbd> shows the console</li>
      <li>Suggestions appear as you type. Hover over a function for its help, or press <kbd>F1</kbd> for the full help page.</li>
      <li><code>library(dplyr)</code>, <code>library(ggplot2)</code> and the rest of the tidyverse install themselves the first time. <code>install.packages("name")</code> gets anything else from CRAN.</li>
      <li>A Shiny app (<code>app.R</code>) opens in an App tab when you run it. Try <code>apps/sales/app.R</code>.</li>
    </ul>
  </section>
</div>

<style>
  .welcome {
    max-width: 900px;
    margin: 0 auto;
    padding: 56px 32px 40px;
  }
  header {
    display: flex;
    gap: 18px;
    align-items: center;
    margin-bottom: 32px;
  }
  h1 {
    font-size: 34px;
    margin: 0;
    letter-spacing: -0.02em;
  }
  header p {
    margin: 4px 0 0;
    color: var(--text-dim);
    font-size: 15.5px;
    line-height: 1.5;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
    gap: 14px;
  }
  .card {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    text-align: left;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 18px;
    color: var(--text);
    font: inherit;
    cursor: pointer;
    transition:
      border-color 0.15s,
      transform 0.15s;
  }
  .card:hover {
    border-color: var(--accent);
    transform: translateY(-2px);
  }
  .ci {
    width: 40px;
    height: 40px;
    border-radius: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--row-hover);
  }
  .ci.py {
    color: #f5c542;
  }
  .ci.nb {
    color: #f0883e;
  }
  .ci.data {
    color: #3fb27f;
  }
  .ct {
    font-weight: 600;
    font-size: 15px;
  }
  .cd {
    color: var(--text-dim);
    font-size: 13px;
    line-height: 1.5;
  }
  .tips {
    margin-top: 34px;
    padding-top: 18px;
    border-top: 1px solid var(--border);
  }
  h2 {
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--text-dim);
    margin: 0 0 10px;
  }
  ul {
    margin: 0;
    padding-left: 18px;
    color: var(--text-dim);
    font-size: 13.5px;
    line-height: 2;
  }
  kbd {
    font-family: var(--mono);
    font-size: 11.5px;
    border: 1px solid var(--border);
    border-bottom-width: 2px;
    border-radius: 4px;
    padding: 0 5px;
    background: var(--input-bg);
  }
  code {
    font-family: var(--mono);
    font-size: 12.5px;
    background: var(--input-bg);
    padding: 1px 5px;
    border-radius: 4px;
  }
</style>
