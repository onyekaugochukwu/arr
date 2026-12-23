<script lang="ts">
  import { onMount, onDestroy, tick } from 'svelte';
  import DOMPurify from 'dompurify';
  import { marked } from 'marked';
  import { monaco } from '../editor/setup';
  import { engine } from '../r/client';
  import { app, relPath, flushers, baseName, dirName } from '../state.svelte';
  import CellEditor from './CellEditor.svelte';
  import Output, { type NbOutput } from './Output.svelte';
  import { cellRevealers } from '../editor/models';

  import Icon from './Icon.svelte';

  let { path }: { path: string } = $props();

  interface Cell {
    id: string;
    type: 'code' | 'markdown' | 'raw';
    model: monaco.editor.ITextModel;
    outputs: NbOutput[];
    count: number | null;
    running: boolean;
    queued: boolean;
    editing: boolean;
    metadata: Record<string, unknown>;
    input: { id: number; prompt: string; value: string } | null;
    /** How long the last run took (ms). */
    duration?: number | null;
    /** Latest exercise check result. */
    checking?: boolean;
    checkResult?: { ok: boolean; message: string } | null;
    showHint?: boolean;
  }

  interface Exercise {
    check: string;
    hint?: string;
    passed?: boolean;
  }
  const exerciseOf = (c: Cell): Exercise | undefined => (c.metadata.arr as { exercise?: Exercise } | undefined)?.exercise;
  function setExercise(c: Cell, ex: Exercise | undefined) {
    const arr = { ...((c.metadata.arr as object) ?? {}) } as Record<string, unknown>;
    if (ex) arr.exercise = ex;
    else delete arr.exercise;
    c.metadata = { ...c.metadata, arr };
    if (!Object.keys(arr).length) {
      const { arr: _, ...rest } = c.metadata;
      c.metadata = rest;
    }
  }
  /** Editor models for exercise check code (kept outside reactive state). */
  const checkModels = new Map<string, monaco.editor.ITextModel>();
  function checkModelFor(c: Cell) {
    const existing = checkModels.get(c.id);
    if (existing) return existing;
    const m = monaco.editor.createModel(exerciseOf(c)?.check ?? '', 'r', monaco.Uri.parse(`cell:${path}?check-${c.id}`));
    m.onDidChangeContent(() => {
      const ex = exerciseOf(c);
      if (ex) setExercise(c, { ...ex, check: m.getValue(), passed: false });
      markDirty();
    });
    checkModels.set(c.id, m);
    return m;
  }
  function toggleExercise(c: Cell) {
    if (exerciseOf(c)) {
      if (!window.confirm('Remove the exercise check from this cell?')) return;
      setExercise(c, undefined);
      checkModels.get(c.id)?.dispose();
      checkModels.delete(c.id);
    } else {
      setExercise(c, { check: '# Use assert to check the answer, e.g.\n# assert answer == 42, "Not quite: try again"\n' });
    }
    markDirty();
  }
  async function check(c: Cell) {
    const ex = exerciseOf(c);
    if (!ex) return;
    c.checking = true;
    c.checkResult = null;
    try {
      const ok = await runCell(c);
      c.checkResult = ok ? await engine.call('runCheck', path, ex.check) : { ok: false, message: 'Your code has an error. Fix it first, then press Check again.' };
      if (!!ex.passed !== !!c.checkResult?.ok) {
        setExercise(c, { ...ex, passed: !!c.checkResult?.ok });
        markDirty();
      }
    } catch (e: any) {
      c.checkResult = { ok: false, message: String(e?.message ?? e) };
    } finally {
      c.checking = false;
    }
  }
  const checkMd = (s: string) => DOMPurify.sanitize(marked.parseInline(s) as string);

  let cells = $state<Cell[]>([]);
  let meta: Record<string, unknown> = {};
  let error = $state('');
  let focused = $state<string | null>(null);
  let autofocusId = $state<string | null>(null);
  let counter = 0;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let unlisten: (() => void) | undefined;
  const editors: Record<string, CellEditor> = {};

  const targetOf = (id: string) => `cell:${path}#${id}`;
  const join = (v: unknown) => (Array.isArray(v) ? v.join('') : String(v ?? ''));
  let idSeq = 0;
  const newId = () => `c${Date.now().toString(36)}${(idSeq++).toString(36)}`;

  function makeCell(type: Cell['type'], source = '', extra: Partial<Cell> = {}): Cell {
    const id = extra.id ?? newId();
    const langOf = (_text: string) => (type !== 'code' ? 'markdown' : 'r');
    const model = monaco.editor.createModel(source, langOf(source), monaco.Uri.parse(`cell:${path}?${id}`));
    model.onDidChangeContent(() => {
      markDirty();
      const lang = langOf(model.getValue());
      if (lang !== model.getLanguageId()) {
        monaco.editor.setModelLanguage(model, lang);
      }
    });
    return { id, type, model, outputs: [], count: null, running: false, queued: false, editing: type !== 'markdown' || !source, metadata: {}, input: null, ...extra };
  }

  async function load() {
    try {
      const text: string = await engine.call('read', path);
      const nb = text.trim() ? JSON.parse(text) : { cells: [] };
      meta = nb.metadata ?? {};
      cells = (nb.cells ?? []).map((c: any) =>
        makeCell(c.cell_type === 'markdown' ? 'markdown' : c.cell_type === 'raw' ? 'raw' : 'code', join(c.source), {
          id: c.id && !cells.some((x) => x.id === c.id) ? String(c.id) : undefined,
          outputs: (c.outputs ?? []).map((o: any) => ({ ...o, text: o.text !== undefined ? join(o.text) : undefined })),
          count: c.execution_count ?? null,
          metadata: c.metadata ?? {},
          editing: c.cell_type !== 'markdown' || !join(c.source).trim(),
        }),
      );
      if (!cells.length) cells.push(makeCell('code'));
      app.setDirty(path, false);
    } catch (e: any) {
      error = `This notebook could not be read: ${e?.message ?? e}`;
    }
  }

  function serialize(): string {
    const lines = (s: string) => s.split(/(?<=\n)/);
    return JSON.stringify(
      {
        cells: cells.map((c) => {
          const base = { cell_type: c.type, id: c.id, metadata: c.metadata, source: lines(c.model.getValue()) };
          if (c.type !== 'code') return base;
          return {
            ...base,
            execution_count: c.count,
            outputs: c.outputs.map((o) => (o.output_type === 'stream' ? { ...o, text: lines(o.text) } : o)),
          };
        }),
        metadata: { ...meta, kernelspec: { name: 'ir', display_name: 'R (arr)', language: 'R' }, language_info: { name: 'R', version: app.pythonVersion, file_extension: '.r', mimetype: 'text/x-r-source' } },
        nbformat: 4,
        nbformat_minor: 5,
      },
      null,
      1,
    );
  }

  async function save() {
    clearTimeout(saveTimer);
    await app.writeFile(path, serialize());
  }

  function markDirty() {
    app.setDirty(path, true);
    if (app.settings.autoSave) {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 1200);
    }
  }

  /* ---------------- running ---------------- */

  let queue: Promise<unknown> = Promise.resolve();

  function runCell(cell: Cell, debug = false): Promise<boolean> {
    if (cell.type !== 'code') {
      cell.editing = false;
      return Promise.resolve(true);
    }
    cell.queued = true;
    const p = queue.then(async () => {
      cell.queued = false;
      cell.running = true;
      cell.outputs = [];
      cell.duration = null;
      const started = performance.now();
      try {
        const ok: boolean = debug
          ? await engine.call('debugCell', path, cell.model.getValue(), [], targetOf(cell.id))
          : await engine.call('runCell', path, cell.model.getValue(), targetOf(cell.id));
        cell.count = ++counter;
        return ok;
      } catch (e: any) {
        cell.outputs.push({ output_type: 'stream', name: 'stderr', text: String(e?.message ?? e) + '\n' });
        return false;
      } finally {
        cell.duration = performance.now() - started;
        cell.running = false;
        cell.input = null;
        markDirty();
      }
    });
    queue = p.catch(() => {});
    return p;
  }

  async function runAndMove(cell: Cell, how: 'stay' | 'next' | 'insert') {
    const i = cells.indexOf(cell);
    runCell(cell);
    if (how === 'stay') return;
    if (how === 'insert' || i === cells.length - 1) {
      const c = makeCell('code');
      cells.splice(i + 1, 0, c);
      autofocusId = c.id;
      await tick();
    }
    const next = cells[i + 1];
    if (next) {
      if (next.type === 'markdown') next.editing = true;
      await tick();
      editors[next.id]?.focus();
    }
  }

  let progress = $state<{ done: number; total: number } | null>(null);

  async function runAll(from = 0, to = cells.length) {
    const list = cells.slice(from, to);
    const code = list.filter((c) => c.type === 'code');
    progress = { done: 0, total: code.length };
    try {
      for (const c of list) {
        if (c.type === 'markdown') c.editing = !c.model.getValue().trim();
        else {
          if (!(await runCell(c))) break;
          progress = { done: progress.done + 1, total: code.length };
        }
      }
    } finally {
      progress = null;
    }
  }

  async function restart(clear = false) {
    await engine.call('restartNotebook', path);
    counter = 0;
    for (const c of cells) {
      c.count = null;
      if (clear) c.outputs = [];
    }
    app.variablesVersion++;
    app.toast('info', clear ? 'Restarted: variables and outputs cleared.' : 'Restarted: variables cleared. Run the cells again from the top.');
    if (clear) markDirty();
  }

  async function stop() {
    const how = await engine.stop();
    if (how === 'restarted') {
      for (const c of cells) {
        c.running = c.queued = false;
        c.input = null;
      }
      counter = 0;
      app.toast('info', 'R was restarted to stop the code. Variables were cleared; run the cells again from the top.');
    }
  }

  function clearOutputs() {
    for (const c of cells) {
      c.outputs = [];
      c.count = null;
    }
    markDirty();
  }

  /* ---------------- editing ---------------- */

  function addCell(type: 'code' | 'markdown', after?: Cell, opts: { above?: boolean; focus?: boolean } = {}) {
    const c = makeCell(type);
    const i = after ? cells.indexOf(after) + (opts.above ? 0 : 1) : cells.length;
    cells.splice(i, 0, c);
    if (opts.focus !== false) autofocusId = c.id;
    markDirty();
    return c;
  }

  let deleted: { type: Cell['type']; source: string; outputs: NbOutput[]; metadata: Record<string, unknown>; index: number }[] = [];

  function remove(cell: Cell) {
    const i = cells.indexOf(cell);
    deleted.push({ type: cell.type, source: cell.model.getValue(), outputs: cell.outputs, metadata: cell.metadata, index: i });
    cells.splice(i, 1);
    cell.model.dispose();
    if (!cells.length) cells.push(makeCell('code'));
    markDirty();
  }

  function undoDelete() {
    const d = deleted.pop();
    if (!d) return;
    const c = makeCell(d.type, d.source, { outputs: d.outputs, metadata: d.metadata, editing: d.type !== 'markdown' });
    cells.splice(Math.min(d.index, cells.length), 0, c);
    select(c);
    markDirty();
  }

  /* ---------------- command mode (Jupyter keyboard shortcuts) ---------------- */

  const cellEls: Record<string, HTMLDivElement> = {};
  let lastD = 0;

  function select(c: Cell | undefined) {
    if (!c) return;
    focused = c.id;
    tick().then(() => {
      cellEls[c.id]?.focus();
      cellEls[c.id]?.scrollIntoView({ block: 'nearest' });
    });
  }

  function enterCommandMode(c: Cell) {
    if (c.type === 'markdown' && c.model.getValue().trim()) c.editing = false;
    select(c);
  }

  function cellKey(e: KeyboardEvent, c: Cell) {
    if (e.target !== e.currentTarget) return; // typing inside the editor
    const i = cells.indexOf(c);
    const key = e.key.toLowerCase();
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      runCell(c);
      select(cells[i + 1] ?? addCell('code', c, { focus: false }));
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      runCell(c);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (c.type === 'markdown') c.editing = true;
      tick().then(() => editors[c.id]?.focus());
    } else if (plain && (e.key === 'ArrowUp' || key === 'k')) {
      e.preventDefault();
      select(cells[Math.max(0, i - 1)]);
    } else if (plain && (e.key === 'ArrowDown' || key === 'j')) {
      e.preventDefault();
      select(cells[Math.min(cells.length - 1, i + 1)]);
    } else if (plain && key === 'a') {
      select(addCell('code', c, { above: true, focus: false }));
    } else if (plain && key === 'b') {
      select(addCell('code', c, { focus: false }));
    } else if (plain && key === 'd') {
      if (Date.now() - lastD < 600) {
        lastD = 0;
        remove(c);
        select(cells[Math.min(i, cells.length - 1)]);
      } else lastD = Date.now();
    } else if (plain && key === 'z') {
      undoDelete();
    } else if (plain && key === 'm' && c.type === 'code') {
      toggleType(c);
      select(cells[i]);
    } else if (plain && key === 'y' && c.type === 'markdown') {
      toggleType(c);
      select(cells[i]);
    } else if (plain && key === 'o' && c.type === 'code') {
      toggleOutputs(c);
    }
  }

  /* ---------------- outputs: collapse ---------------- */

  const outputsHidden = (c: Cell) => !!(c.metadata.jupyter as { outputs_hidden?: boolean } | undefined)?.outputs_hidden;
  function toggleOutputs(c: Cell) {
    const jupyter = { ...((c.metadata.jupyter as object) ?? {}), outputs_hidden: !outputsHidden(c) };
    c.metadata = { ...c.metadata, jupyter };
    markDirty();
  }

  const fmtTime = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);

  /* ---------------- export ---------------- */

  let exportOpen = $state(false);
  const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  async function exportPy() {
    exportOpen = false;
    const parts = cells.map((c) => {
      const src = c.model.getValue();
      if (c.type === 'markdown') return `# %% [markdown]\n${src.split('\n').map((l) => (l ? `# ${l}` : '#')).join('\n')}`;
      // Notebook magics aren't R: keep them as comments.
      return `# %%\n${src.replace(/^(\s*)(%%.*)$/gm, '$1# $2')}`;
    });
    let target = path.replace(/\.ipynb$/i, '.R');
    for (let n = 2; await engine.call('exists', target); n++) target = path.replace(/\.ipynb$/i, `_${n}.R`);
    await app.writeFile(target, parts.join('\n\n') + '\n');
    await app.refresh(dirName(target));
    app.open(target);
    app.toast('success', `Saved as ${baseName(target)}. Each "# %%" line starts a cell.`);
  }

  function exportHtml() {
    exportOpen = false;
    const out = (o: NbOutput) => {
      if (o.output_type === 'stream') return `<pre class="${o.name}">${escapeHtml(o.text)}</pre>`;
      if (o.output_type === 'error') return `<pre class="stderr">${escapeHtml(o.ename + ': ' + o.evalue)}</pre>`;
      const d = o.data;
      const j = (v: unknown) => (Array.isArray(v) ? v.join('') : String(v ?? ''));
      if (o.metadata?.arr === 'hint') return `<div class="hint">💡 ${DOMPurify.sanitize(marked.parse(j(d['text/markdown'])) as string)}</div>`;
      if (d['image/png']) return `<img src="data:image/png;base64,${j(d['image/png']).replace(/\s/g, '')}">`;
      if (d['image/svg+xml']) return DOMPurify.sanitize(j(d['image/svg+xml']));
      if (d['application/vnd.plotly.v1+json'] || Object.keys(d).some((k) => k.includes('vega'))) return `<p class="note">(Interactive chart: open the notebook in arr to see it.)</p>`;
      if (d['text/html']) return `<div class="html">${DOMPurify.sanitize(j(d['text/html']))}</div>`;
      if (d['text/markdown']) return DOMPurify.sanitize(marked.parse(j(d['text/markdown'])) as string);
      return `<pre>${escapeHtml(j(d['text/plain']))}</pre>`;
    };
    const body = cells
      .map((c) =>
        c.type === 'markdown'
          ? `<section class="md">${DOMPurify.sanitize(marked.parse(c.model.getValue()) as string)}</section>`
          : `<section class="code"><div class="in"><span>[${c.count ?? ' '}]</span><pre>${escapeHtml(c.model.getValue())}</pre></div>${c.outputs.length && !outputsHidden(c) ? `<div class="out">${c.outputs.map(out).join('')}</div>` : ''}</section>`,
      )
      .join('\n');
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(baseName(path))}</title><style>
body{font:15px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;max-width:980px;margin:32px auto;padding:0 20px;color:#1f2430}
pre{font:13px/1.45 Consolas,"SF Mono",Menlo,monospace;margin:0;white-space:pre-wrap}
.in{display:flex;gap:10px;background:#f5f7fa;border:1px solid #e3e7ee;border-radius:6px;padding:8px 10px}
.in span{color:#8a94a6;font:12px monospace;padding-top:2px}
.out{padding:8px 10px 8px 46px}.out img{max-width:100%}.stderr{color:#c0392b}
.hint{background:#e8f7fa;border-left:3px solid #56c8d8;padding:6px 10px;border-radius:6px}.note{color:#8a94a6;font-style:italic}
table{border-collapse:collapse;font-size:13px}th,td{border:1px solid #e3e7ee;padding:3px 8px}section{margin:14px 0}
</style></head><body><h1 style="font-size:14px;color:#8a94a6">${escapeHtml(baseName(path))} · exported from arr</h1>${body}</body></html>`;
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = baseName(path).replace(/\.ipynb$/i, '.html');
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  function move(cell: Cell, d: -1 | 1) {
    const i = cells.indexOf(cell);
    const j = i + d;
    if (j < 0 || j >= cells.length) return;
    [cells[i], cells[j]] = [cells[j], cells[i]];
    markDirty();
  }

  function toggleType(cell: Cell) {
    const i = cells.indexOf(cell);
    const type = cell.type === 'code' ? 'markdown' : 'code';
    const c = makeCell(type, cell.model.getValue(), { id: undefined, editing: true });
    cell.model.dispose();
    cells[i] = c;
    markDirty();
  }

  function submitInput(cell: Cell) {
    if (!cell.input) return;
    const { id, value, prompt } = cell.input;
    cell.outputs.push({ output_type: 'stream', name: 'stdout', text: value + '\n' });
    cell.input = null;
    void prompt;
    engine.sendInput(id, value);
  }

  const md = (s: string) => DOMPurify.sanitize(marked.parse(s || '*Empty markdown cell. Double-click to edit.*') as string);

  onMount(async () => {
    await engine.ready.catch(() => {});
    await load();
    cellRevealers.set(path, (ci, line) => {
      const c = cells[ci];
      if (!c) return;
      focused = c.id;
      cellEls[c.id]?.scrollIntoView({ block: 'center' });
      if (c.type === 'code' || c.editing) tick().then(() => editors[c.id]?.revealLine(line));
    });
    unlisten = engine.on((e) => {
      const t = (e.data as { target?: string }).target;
      if (typeof t !== 'string' || !t.startsWith(`cell:${path}#`)) return;
      const cell = cells.find((c) => targetOf(c.id) === t);
      if (!cell) return;
      if (e.event === 'stream') {
        const last = cell.outputs[cell.outputs.length - 1];
        if (last?.output_type === 'stream' && last.name === e.data.name) last.text += e.data.text;
        else cell.outputs.push({ output_type: 'stream', name: e.data.name, text: e.data.text });
      } else if (e.event === 'display') {
        const plot = (e.data.metadata as { arr?: { plot?: string } } | undefined)?.arr?.plot;
        const same = plot ? cell.outputs.findIndex((o) => 'metadata' in o && (o.metadata as { arr?: { plot?: string } } | undefined)?.arr?.plot === plot) : -1;
        const out = { output_type: 'display_data' as const, data: e.data.data, metadata: e.data.metadata ?? {} };
        if (same >= 0) cell.outputs[same] = out;
        else cell.outputs.push(out);
      } else if (e.event === 'result') {
        cell.outputs.push({ output_type: 'execute_result', data: e.data.data, metadata: {}, execution_count: counter + 1 });
      } else if (e.event === 'error') {
        cell.outputs.push({ output_type: 'error', ename: e.data.ename, evalue: e.data.evalue, traceback: [] });
      } else if (e.event === 'input') {
        cell.input = { id: e.data.id, prompt: e.data.prompt, value: '' };
      }
    });
  });

  const flush = () => (app.tabs.find((t) => t.path === path)?.dirty ? save() : undefined);
  flushers.add(flush);

  onDestroy(() => {
    flushers.delete(flush);
    cellRevealers.delete(path);
    unlisten?.();
    if (saveTimer && app.settings.autoSave) save();
    clearTimeout(saveTimer);
    for (const c of cells) c.model.dispose();
    for (const m of checkModels.values()) m.dispose();
  });

  function onKey(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      save();
    }
  }

  const running = $derived(cells.some((c) => c.running || c.queued));
  const exercises = $derived(cells.filter((c) => exerciseOf(c)));
  const done = $derived(exercises.filter((c) => exerciseOf(c)?.passed).length);
</script>

<svelte:window onkeydown={onKey} />

<div class="nb">
  <div class="bar">
    <span class="crumbs">{relPath(path).split('/').join(' › ')}</span>
    <span class="sep"></span>
    <button class="btn ghost small" onclick={() => addCell('code', cells.find((c) => c.id === focused))}><Icon name="plus" size={13} /> Code</button>
    <button class="btn ghost small" onclick={() => addCell('markdown', cells.find((c) => c.id === focused))}><Icon name="plus" size={13} /> Markdown</button>
    <span class="sep"></span>
    <button class="btn ghost small" onclick={() => runAll()} disabled={app.status !== 'ready'} title="Run every cell from the top"><Icon name="play" size={12} /> Run all</button>
    {#if running}
      <button class="btn ghost small danger" onclick={stop} title="Stop the running cell"><Icon name="x" size={13} /> Stop</button>
    {/if}
    <button class="btn ghost small" onclick={() => restart(false)} title="Forget all variables"><Icon name="refresh" size={13} /> Restart</button>
    <button class="btn ghost small" onclick={clearOutputs}>Clear outputs</button>
    <span class="menuwrap">
      <button class="btn ghost small" onclick={() => (exportOpen = !exportOpen)}><Icon name="download" size={13} /> Export</button>
      {#if exportOpen}
        <div class="menu">
          <button onclick={exportHtml}>Web page (.html), to share or print</button>
          <button onclick={exportPy}>R script (.R), with # %% cells</button>
          <button onclick={() => ((exportOpen = false), app.download(path))}>Notebook (.ipynb)</button>
        </div>
      {/if}
    </span>
    {#if progress}
      <span class="runprog" title="Run all"><span class="track"><span style="width:{(progress.done / Math.max(1, progress.total)) * 100}%"></span></span>{progress.done}/{progress.total}</span>
    {/if}
    <span class="grow"></span>
    {#if exercises.length}
      <span class="progress" title="Exercises you've checked successfully"><Icon name="check" size={13} /> {done}/{exercises.length} exercises</span>
    {/if}
    <span class="kernel"><span class="dot" class:ready={app.status === 'ready' && !running} class:loading={app.status === 'starting' || running}></span>R {app.pythonVersion}</span>
  </div>

  <div class="cells">
    {#if error}
      <div class="nb-error">{error}</div>
    {/if}
    {#each cells as cell, i (cell.id)}
      {@const ex = cell.type === 'code' ? exerciseOf(cell) : undefined}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <div class="cell" class:focused={focused === cell.id} class:code={cell.type === 'code'} class:exercise={!!ex} onfocusin={() => (focused = cell.id)} role="group" tabindex="0" bind:this={cellEls[cell.id]} onkeydown={(e) => cellKey(e, cell)}>
        <div class="gutter">
          {#if cell.type === 'code'}
            <button class="run" onclick={() => runCell(cell)} disabled={app.status !== 'ready'} title="Run cell (Shift+Enter)">
              {#if cell.running}<span class="spin"></span>{:else}<Icon name="play" size={12} />{/if}
            </button>
            <span class="count">[{cell.running ? '*' : cell.queued ? '…' : (cell.count ?? ' ')}]</span>
            {#if false}<button class="dbg" onclick={() => runCell(cell, true)} disabled={app.status !== 'ready' || app.busy} title="Debug: run this cell line by line"><Icon name="bug" size={11} /></button>{/if}
            {#if cell.duration != null && !cell.running}<span class="time" title="How long this cell took to run">{fmtTime(cell.duration)}</span>{/if}
            {#if cell.outputs.length}<button class="otoggle" onclick={() => toggleOutputs(cell)} title={outputsHidden(cell) ? 'Show output (O)' : 'Hide output (O)'}>{outputsHidden(cell) ? '▸' : '▾'} out</button>{/if}
          {/if}
        </div>
        <div class="body">
          {#if ex}
            <div class="exbar">
              <span class="extag"><Icon name="book" size={12} /> Exercise{#if ex.passed}<span class="passed"> · done ✓</span>{/if}</span>
              <span class="grow"></span>
              {#if ex.hint}<button class="btn ghost small" onclick={() => (cell.showHint = !cell.showHint)}>{cell.showHint ? 'Hide hint' : 'Show hint'}</button>{/if}
              <button class="btn small primary" onclick={() => check(cell)} disabled={app.status !== 'ready' || cell.checking}>{cell.checking ? 'Checking…' : 'Check'}</button>
            </div>
            {#if cell.showHint && ex.hint}<div class="exhint">{@html checkMd(ex.hint)}</div>{/if}
          {/if}
          {#if cell.type === 'markdown' && !cell.editing}
            <div class="markdown" ondblclick={() => (cell.editing = true)} role="document">{@html md(cell.model.getValue())}</div>
          {:else}
            <CellEditor
              bind:this={editors[cell.id]}
              model={cell.model}
              language={cell.type === 'code' ? 'r' : 'markdown'}
              autofocus={autofocusId === cell.id}
              onRun={(how) => runAndMove(cell, how)}
              onFocus={() => {
                focused = cell.id;
                app.notebook = path;
              }}
              onEscape={() => enterCommandMode(cell)}
              debugLine={app.debug && app.debug.target === targetOf(cell.id) ? app.debug.line : null}
            />
          {/if}
          {#if ex && cell.checkResult}
            <div class="result" class:ok={cell.checkResult.ok}>
              {#if cell.checkResult.ok}<b>✓ Correct!</b> Well done.{:else}<b>✗</b> {@html checkMd(cell.checkResult.message)}{/if}
            </div>
          {/if}
          {#if ex && app.settings.teacher}
            <div class="teacher">
              <div class="tlabel">Check code <small>(runs after the student's code; use <code>assert</code>. Visible to you because Teacher tools are on.)</small></div>
              <CellEditor model={checkModelFor(cell)} language="r" onRun={() => check(cell)} />
              <label class="tlabel">Hint for students <small>(optional, Markdown)</small>
                <input value={ex.hint ?? ''} oninput={(e) => { setExercise(cell, { ...ex, hint: (e.currentTarget as HTMLInputElement).value || undefined }); markDirty(); }} />
              </label>
            </div>
          {/if}
          {#if (cell.outputs.length || cell.input) && outputsHidden(cell) && !cell.input}
            <button class="hidden-out" onclick={() => toggleOutputs(cell)}>… {cell.outputs.length} output{cell.outputs.length === 1 ? '' : 's'} hidden. Click to show.</button>
          {:else if cell.outputs.length || cell.input}
            <div class="outputs">
              {#each cell.outputs as o}<Output output={o} />{/each}
              {#if cell.input}
                <form class="input" onsubmit={(e) => (e.preventDefault(), submitInput(cell))}>
                  <label>
                    <span>{cell.input.prompt || 'input:'}</span>
                    <!-- svelte-ignore a11y_autofocus -->
                    <input bind:value={cell.input.value} autofocus />
                  </label>
                  <button class="btn small" type="submit">Enter</button>
                </form>
              {/if}
            </div>
          {/if}
        </div>
        <div class="tools">
          <button onclick={() => move(cell, -1)} disabled={i === 0} title="Move up">↑</button>
          <button onclick={() => move(cell, 1)} disabled={i === cells.length - 1} title="Move down">↓</button>
          <button onclick={() => toggleType(cell)} title="Switch between code and markdown">{cell.type === 'code' ? 'M↓' : '{ }'}</button>
          {#if app.settings.teacher && cell.type === 'code'}
            <button class:on={!!ex} onclick={() => toggleExercise(cell)} title={ex ? 'Remove the exercise check' : 'Make this cell an exercise with a Check button'}><Icon name="book" size={12} /></button>
          {/if}
          <button onclick={() => remove(cell)} title="Delete cell"><Icon name="trash" size={12} /></button>
        </div>
      </div>
      <div class="between">
        <button onclick={() => addCell('code', cell)}>+ Code</button>
        <button onclick={() => addCell('markdown', cell)}>+ Markdown</button>
      </div>
    {/each}
  </div>
</div>

<style>
  .nb {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 10px;
    min-height: 34px;
    border-bottom: 1px solid var(--border);
    flex-wrap: wrap;
  }
  .crumbs {
    font-size: 12.5px;
    color: var(--text-dim);
  }
  .sep {
    width: 1px;
    height: 18px;
    background: var(--border);
    margin: 0 4px;
  }
  .grow {
    flex: 1;
  }
  .danger {
    color: var(--danger) !important;
  }
  .kernel {
    display: flex;
    gap: 6px;
    align-items: center;
    font-size: 12px;
    color: var(--text-dim);
  }
  .time {
    display: block;
    font-size: 10px;
    color: var(--text-faint);
    text-align: right;
    margin-top: 2px;
  }
  .dbg {
    display: block;
    margin: 3px 0 0 auto;
    background: none;
    border: none;
    color: var(--text-faint);
    cursor: pointer;
    padding: 1px 2px;
    opacity: 0;
  }
  .cell:hover .dbg,
  .cell.focused .dbg {
    opacity: 1;
  }
  .dbg:hover:not(:disabled) {
    color: #e5b450;
  }
  .otoggle {
    display: block;
    margin: 4px 0 0 auto;
    background: none;
    border: none;
    color: var(--text-faint);
    font-size: 10.5px;
    cursor: pointer;
    padding: 0;
  }
  .otoggle:hover {
    color: var(--text);
  }
  .hidden-out {
    display: block;
    margin-top: 6px;
    background: none;
    border: 1px dashed var(--border);
    border-radius: 6px;
    color: var(--text-dim);
    font: inherit;
    font-size: 12.5px;
    padding: 4px 10px;
    cursor: pointer;
  }
  .menuwrap {
    position: relative;
  }
  .menu {
    position: absolute;
    top: 100%;
    left: 0;
    z-index: 20;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: var(--shadow);
    padding: 4px;
    width: 270px;
  }
  .menu button {
    display: block;
    width: 100%;
    background: none;
    border: none;
    color: var(--text);
    font: inherit;
    font-size: 13px;
    text-align: left;
    padding: 7px 9px;
    border-radius: 5px;
    cursor: pointer;
  }
  .menu button:hover {
    background: var(--row-hover);
  }
  .runprog {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    font-size: 11.5px;
    color: var(--text-dim);
    margin-left: 6px;
  }
  .track {
    width: 80px;
    height: 5px;
    border-radius: 3px;
    background: var(--input-bg);
    overflow: hidden;
    display: inline-block;
  }
  .track span {
    display: block;
    height: 100%;
    background: var(--accent);
    transition: width 0.2s;
  }
  .cell:focus {
    outline: none;
  }
  .cell:focus-visible,
  .cell:focus {
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .progress {
    display: flex;
    gap: 5px;
    align-items: center;
    font-size: 12px;
    color: var(--ok);
    margin-right: 10px;
  }
  .exbar {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 4px;
  }
  .extag {
    display: inline-flex;
    gap: 5px;
    align-items: center;
    font-size: 11.5px;
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: #c792ea;
  }
  .passed {
    color: var(--ok);
  }
  .exhint {
    font-size: 13px;
    padding: 6px 10px;
    margin-bottom: 6px;
    border-radius: 6px;
    background: var(--input-bg);
    color: var(--text-dim);
  }
  .result {
    margin-top: 6px;
    padding: 8px 12px;
    border-radius: 8px;
    font-size: 13.5px;
    line-height: 1.45;
    border-left: 3px solid var(--danger);
    background: color-mix(in srgb, var(--danger) 10%, transparent);
  }
  .result.ok {
    border-left-color: var(--ok);
    background: color-mix(in srgb, var(--ok) 12%, transparent);
  }
  .result :global(code) {
    font-family: var(--mono);
    font-size: 12.5px;
  }
  .teacher {
    margin-top: 8px;
    padding: 8px 10px;
    border: 1px dashed #c792ea;
    border-radius: 8px;
  }
  .tlabel {
    display: block;
    font-size: 12px;
    font-weight: 600;
    color: #c792ea;
    margin: 2px 0 4px;
  }
  .tlabel small {
    font-weight: 400;
    color: var(--text-dim);
  }
  .tlabel input {
    display: block;
    width: 100%;
    margin-top: 4px;
    font: inherit;
    font-weight: 400;
    font-size: 13px;
    padding: 5px 8px;
  }
  .cell.exercise {
    border-color: color-mix(in srgb, #c792ea 40%, transparent);
  }
  .cells {
    flex: 1;
    overflow: auto;
    padding: 14px 18px 120px 6px;
  }
  .nb-error {
    color: var(--danger);
    padding: 12px;
  }
  .cell {
    display: grid;
    grid-template-columns: 64px 1fr 28px;
    gap: 6px;
    border-radius: 8px;
    padding: 4px 4px 4px 0;
    border: 1px solid transparent;
    position: relative;
  }
  .cell.focused {
    border-color: var(--border);
    background: var(--panel);
  }
  .cell.focused::before {
    content: '';
    position: absolute;
    left: 0;
    top: 6px;
    bottom: 6px;
    width: 3px;
    border-radius: 2px;
    background: var(--accent);
  }
  .gutter {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
    padding-top: 6px;
  }
  .run {
    width: 26px;
    height: 26px;
    border-radius: 50%;
    border: 1px solid var(--border);
    background: var(--input-bg);
    color: var(--text-dim);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .run:hover:not(:disabled) {
    color: var(--ok);
    border-color: var(--ok);
  }
  .count {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--text-faint);
  }
  .spin {
    width: 12px;
    height: 12px;
    border: 2px solid var(--text-faint);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .body {
    min-width: 0;
  }
  .code .body > :global(.cell-editor) {
    border: 1px solid var(--border);
  }
  .markdown {
    padding: 4px 12px;
    font-size: 14.5px;
    line-height: 1.6;
    cursor: text;
  }
  .markdown :global(h1) {
    font-size: 24px;
    margin: 6px 0;
  }
  .markdown :global(h2) {
    font-size: 19px;
  }
  .markdown :global(code) {
    font-family: var(--mono);
    background: var(--input-bg);
    padding: 1px 5px;
    border-radius: 4px;
    font-size: 0.9em;
  }
  .outputs {
    padding: 6px 0 2px;
  }
  .input {
    display: flex;
    gap: 8px;
    align-items: center;
    padding: 4px 10px;
    font-family: var(--mono);
    font-size: 12.8px;
  }
  .input label {
    display: flex;
    gap: 8px;
    align-items: center;
    flex: 1;
  }
  .input input {
    flex: 1;
    font-family: var(--mono);
  }
  .tools {
    display: flex;
    flex-direction: column;
    gap: 2px;
    opacity: 0;
    padding-top: 4px;
  }
  .cell:hover .tools,
  .cell.focused .tools {
    opacity: 1;
  }
  .tools button {
    background: none;
    border: none;
    color: var(--text-faint);
    cursor: pointer;
    font-size: 11px;
    padding: 3px 0;
    border-radius: 4px;
    font-family: var(--mono);
  }
  .tools button.on {
    color: #c792ea;
  }
  .tools button:hover:not(:disabled) {
    color: var(--text);
    background: var(--row-hover);
  }
  .between {
    display: flex;
    justify-content: center;
    gap: 8px;
    height: 14px;
    opacity: 0;
    transition: opacity 0.1s;
  }
  .between:hover {
    opacity: 1;
  }
  .between button {
    background: var(--panel);
    border: 1px solid var(--border);
    color: var(--text-dim);
    border-radius: 10px;
    font-size: 11px;
    padding: 0 10px;
    cursor: pointer;
  }
</style>
