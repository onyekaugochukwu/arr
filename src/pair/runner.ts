// Runner mode (?pair=runner): arr with no window of its own, for PairPal in Accord.
// The page that embeds it sends code over postMessage; R runs it here, in the host's browser,
// and every piece of output goes back as a message. The protocol is the same in pycode and dbify:
//
//   parent → runner  { pp: 1, type: 'hello' }                          (answered with 'ready')
//                    { pp: 1, type: 'run', id, code }
//                    { pp: 1, type: 'input', inputId, text }           (text null = cancel)
//                    { pp: 1, type: 'stop' }   { pp: 1, type: 'reset' }
//                    { pp: 1, type: 'file', name, data: Uint8Array }  (a data file the code can read)
//   runner → parent  { pp: 1, type: 'ready', app, lang, version, features: { input, interrupt } }
//                    { pp: 1, type: 'stream', id, name: 'stdout'|'stderr', text }
//                    { pp: 1, type: 'display', id, data: { mime: value }, metadata? }
//                    { pp: 1, type: 'error', id, ename, evalue }
//                    { pp: 1, type: 'input', id, inputId, prompt }
//                    { pp: 1, type: 'status', text }
//                    { pp: 1, type: 'done', id, ok, ms }
//
// Runner files live in /workspace/pair, separate from the student's own files. In an embedded
// frame the browser keeps this storage apart from arr's own site anyway.
import { engine } from '../r/client';

const NB = '/workspace/pair/pair.ipynb';
const TARGET = `cell:${NB}#pair`;
const DIR = '/workspace/pair';

let parentOrigin: string | null = null;
let current: string | null = null;
// Plots are finished a moment after R returns: they still belong to the last run.
let last: string | null = null;
const queue: { id: string; code: string }[] = [];
let running = false;

function post(msg: Record<string, unknown>, transfer: Transferable[] = []) {
  if (!parentOrigin) return;
  window.parent.postMessage({ pp: 1, ...msg }, parentOrigin, transfer);
}

engine.on((e) => {
  if (e.event === 'status') return post({ type: 'status', text: e.data.text });
  if (!('target' in e.data) || e.data.target !== TARGET) return;
  const id = current ?? last;
  if (!id) return;
  if (e.event === 'stream') post({ type: 'stream', id, name: e.data.name, text: e.data.text });
  else if (e.event === 'display' || e.event === 'result') post({ type: 'display', id, data: e.data.data, metadata: e.data.metadata ?? {} });
  else if (e.event === 'error') post({ type: 'error', id, ename: e.data.ename, evalue: e.data.evalue });
  else if (e.event === 'input') post({ type: 'input', id, inputId: e.data.id, prompt: e.data.prompt });
});

async function pump() {
  if (running) return;
  running = true;
  while (queue.length) {
    const job = queue.shift()!;
    current = job.id;
    const t0 = performance.now();
    let ok = false;
    try {
      ok = await engine.call('runCell', NB, job.code, TARGET);
    } catch (err) {
      post({ type: 'error', id: job.id, ename: 'Error', evalue: String((err as Error)?.message ?? err) });
    }
    const ms = Math.round(performance.now() - t0);
    last = job.id;
    current = null;
    await new Promise((r) => setTimeout(r, 250)); // let a plot that's still being drawn arrive first
    post({ type: 'done', id: job.id, ok, ms });
  }
  running = false;
}

window.addEventListener('message', async (ev) => {
  if (ev.source !== window.parent) return;
  const m = ev.data;
  if (!m || m.pp !== 1 || typeof m.type !== 'string') return;
  if (m.type === 'hello') {
    // The first page to say hello is the one this runner answers from then on.
    parentOrigin ??= ev.origin;
    if (ev.origin !== parentOrigin) return;
    const info = await engine.ready;
    await engine.call('mkdir', DIR).catch(() => {});
    await engine.call('chdir', DIR).catch(() => {});
    post({ type: 'ready', app: 'arr', lang: 'r', version: `R ${info.r}`, features: { input: crossOriginIsolated, interrupt: crossOriginIsolated } });
    return;
  }
  if (ev.origin !== parentOrigin) return;
  if (m.type === 'run' && typeof m.id === 'string' && typeof m.code === 'string') {
    queue.push({ id: m.id, code: m.code });
    void pump();
  } else if (m.type === 'input' && typeof m.inputId === 'number') {
    engine.call('sendInput', m.inputId, typeof m.text === 'string' ? m.text : null);
  } else if (m.type === 'stop') {
    queue.length = 0;
    // Without cross-origin isolation webR can't interrupt R: start it again instead.
    if (crossOriginIsolated) await engine.call('stop');
    else await restart();
  } else if (m.type === 'reset') {
    queue.length = 0;
    await engine.call('restartNotebook', NB).catch(() => restart());
    post({ type: 'status', text: 'Variables cleared.' });
  } else if (m.type === 'file' && typeof m.name === 'string' && m.data instanceof Uint8Array) {
    const name = m.name.replace(/[\\/]/g, '_').slice(0, 120);
    await engine.call('write', `${DIR}/${name}`, m.data);
  }
});

async function restart() {
  await engine.call('restart');
  await engine.ready;
  await engine.call('mkdir', DIR).catch(() => {});
  await engine.call('chdir', DIR).catch(() => {});
  post({ type: 'status', text: 'R was restarted.' });
}

document.body.innerHTML =
  '<p style="font:13px system-ui;color:#666;padding:12px">arr is running code for PairPal. This window has no controls of its own.</p>';
