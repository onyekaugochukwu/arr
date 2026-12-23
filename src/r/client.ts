// The R engine: webR (R compiled to WebAssembly) running in its own worker, driven from here.
//
// Code runs through webR's console, so output streams as it is printed, readline() can ask
// for input, Ctrl+C interrupts, and plots arrive as pictures from webR's canvas device.
// arr's R kernel (kernel.R) marks rich output with "\x02ARR <kind> <json>\x03" lines.
// The student's files live in /workspace, kept in the browser's IndexedDB.
import { WebR } from 'webr';
import kernelSource from './kernel.R?raw';
import hintsSource from './hints.R?raw';
import { makeZip, readZip } from '../lib/zip';
import { repoBase, CRAN_MIRROR, bundledPackages } from './packages';
import { ShinyRunner } from './shiny';

export type PyEvent =
  | { event: 'stream'; data: { target: string; name: 'stdout' | 'stderr'; text: string } }
  | { event: 'display' | 'result'; data: { target: string; data: Record<string, string>; metadata?: Record<string, unknown> } }
  | { event: 'error'; data: { target: string; ename: string; evalue: string } }
  | { event: 'input'; data: { target: string; id: number; prompt: string } }
  | { event: 'debug'; data: { target: string; id: number; state: string } }
  | { event: 'busy'; data: { target: string; busy: boolean } }
  | { event: 'status'; data: { text: string } };
export type EngineEvent = PyEvent;

type Listener = (e: PyEvent) => void;

export interface FileEntry {
  name: string;
  dir: boolean;
  size: number;
  mtime: number;
}

export const ROOT = '/workspace';

let storageBroken = false;
/** The workspace's files in IndexedDB: one record per file or folder. */
const idb = (() => {
  let db: Promise<IDBDatabase> | null = null;
  const open = () =>
    (db ??= new Promise((resolve, reject) => {
      const r = indexedDB.open('arr-files', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('files', { keyPath: 'path' });
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    }));
  const tx = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => {
    const t = (await open()).transaction('files', mode);
    return new Promise<T>((resolve, reject) => {
      let req: IDBRequest<T>;
      try {
        req = fn(t.objectStore('files'));
      } catch (e) {
        try {
          t.abort();
        } catch {}
        return reject(e);
      }
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error ?? new Error('Saving was cancelled.'));
    });
  };
  // webR can hand back bytes in shared memory, which IndexedDB can't store: copy them first.
  const own = (d?: Uint8Array) => (d && !(d.buffer instanceof ArrayBuffer) ? new Uint8Array(d) : d);
  return {
    all: () => tx('readonly', (s) => s.getAll()) as Promise<{ path: string; dir: boolean; mtime: number; data?: Uint8Array }[]>,
    put: (rec: { path: string; dir: boolean; mtime: number; data?: Uint8Array }) => tx('readwrite', (s) => s.put({ ...rec, data: own(rec.data) })),
    remove: (path: string) => tx('readwrite', (s) => s.delete(path)),
  };
})();
const META = `${ROOT}/.arr`;
const HISTORY = `${META}/history`;
const TRASH = `${META}/trash`;
const TMP = '/tmp/arr';
const SNAPSHOT_EVERY = 5 * 60_000;
const KEEP_VERSIONS = 20;
const MAX_SNAPSHOT = 2 * 1024 * 1024;
const TRASH_DAYS = 30;

const TOP = '\u0001ARR>\u0001 ';
const MORE = '\u0001ARR+\u0001 ';
const enc = new TextEncoder();
const dec = new TextDecoder();
const rstr = (s: string) => JSON.stringify(s);
const rvec = (xs: string[]) => `c(${xs.map(rstr).join(', ')})`;

/** Packages a piece of code loads, so they can be installed before it runs. */
export function packagesUsed(code: string): string[] {
  const names = new Set<string>();
  const clean = code.replace(/#.*$/gm, '');
  for (const m of clean.matchAll(/\b(?:library|require|requireNamespace|loadNamespace)\s*\(\s*["']?([A-Za-z][A-Za-z0-9.]*)["']?/g)) names.add(m[1]!);
  for (const m of clean.matchAll(/\b([A-Za-z][A-Za-z0-9.]*):::?[A-Za-z.]/g)) names.add(m[1]!);
  for (const m of clean.matchAll(/\bp_load\s*\(([^)]*)\)/g)) for (const n of m[1]!.split(',')) names.add(n.trim().replace(/["']/g, ''));
  names.delete('webr');
  return [...names].filter((n) => /^[A-Za-z][A-Za-z0-9.]*$/.test(n));
}

interface Job {
  code: string;
  target: string;
  mode: 'run' | 'repl';
  resolve: (v: { prompt: 'top' | 'more'; marks: Record<string, any> }) => void;
}

interface Page {
  canvas: OffscreenCanvas;
  ctx: OffscreenCanvasRenderingContext2D;
  dirty: boolean;
  key: string;
}

export class REngine {
  private webR!: WebR;
  private listeners = new Set<Listener>();
  private queue: Job[] = [];
  private current: Job | null = null;
  private marks: Record<string, any> = {};
  private nextInput = 1;
  private pages = new Map<number, Page>();
  private pageSerial = 0;
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  ready!: Promise<{ python: string; r: string }>;
  /** webR can always interrupt R. */
  canInterrupt = true;
  // The app's requests go through the same gate as everything else, so a long console command
  // makes the app wait instead of losing its replies.
  readonly shiny = new ShinyRunner(() => ({ evalRString: (c: string) => this.evalS(c), evalRVoid: (c: string) => this.evalV(c), FS: this.FS }) as unknown as WebR);

  constructor() {
    this.start();
  }

  on(fn: Listener) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: PyEvent) {
    // One broken listener (a closed view, say) must not stop R's output reaching the others.
    for (const l of this.listeners) {
      try {
        l(e);
      } catch (err) {
        console.error('arr: an output listener failed', e.event, err);
      }
    }
  }

  /* ---------------- start-up ---------------- */

  private start() {
    const generation = ++this.generation;
    this.ready = (async () => {
      const base = new URL('webr/', document.baseURI).href;
      this.webR = new WebR({
        baseUrl: base,
        repoUrl: repoBase(),
        interactive: true,
        RArgs: ['--quiet'],
        REnv: { R_HOME: '/usr/lib/R', HOME: '/home/web_user', LANG: 'en_US.UTF-8', R_DEFAULT_DEVICE: 'canvas' },
      });
      await this.webR.init();
      const FS = this.webR.FS;
      await this.mkdirp(ROOT);
      await this.mkdirp(TMP);
      await FS.writeFile(`${TMP}/kernel.R`, enc.encode(kernelSource));
      await FS.writeFile(`${TMP}/hints.R`, enc.encode(hintsSource));
      const repos = rvec([repoBase(), CRAN_MIRROR]);
      await this.evalV(`
        source("${TMP}/kernel.R"); source("${TMP}/hints.R")
        options(prompt = ${rstr(TOP)}, continue = ${rstr(MORE)}, width = 100, warn = 1, useFancyQuotes = FALSE,
                webr_pkg_repos = ${repos}, repos = c(CRAN = ${rstr(CRAN_MIRROR)}),
                device = function(...) webr::canvas(width = 720, height = 450, pointsize = 13, bg = "white", ...),
                error = function() .arr$console_error(),
                pager = function(files, header, title, delete.file) .arr$pager(files, header, title, delete.file),
                help_type = "text", browser = function(url, ...) cat("Open this address in a new tab:", url, "\n"))
        try(webr::shim_install(), silent = TRUE)
        setwd(${rstr(ROOT)})
      `);
      await this.loadWorkspace();
      void this.pump(generation);
      this.purgeTrash().catch(() => {});
      const version = await this.evalS('paste(R.version$major, R.version$minor, sep = ".")');
      return { python: version, r: version };
    })();
  }

  private async mkdirp(path: string) {
    let at = '';
    for (const part of path.split('/').filter(Boolean)) {
      at += '/' + part;
      try {
        await this.FS.mkdir(at);
      } catch {
        /* already there */
      }
    }
  }

  /* ---------------- console output ---------------- */

  private async pump(generation: number) {
    for (;;) {
      let msg: any;
      try {
        msg = await this.webR.read();
      } catch {
        return;
      }
      if (generation !== this.generation) return;
      const target = this.current?.target ?? 'term';
      switch (msg.type) {
        case 'stdout':
          this.stdout(String(msg.data), target);
          break;
        case 'stderr':
          this.stream(target, 'stderr', String(msg.data) + '\n');
          break;
        case 'prompt':
          this.onPrompt(String(msg.data), target);
          break;
        case 'canvas':
          this.onCanvas(msg.data, target);
          break;
        case 'pager':
          await this.onPager(msg.data, target);
          break;
        case '_arr_shiny_ws':
          this.shiny.toClient(msg.data);
          break;
        case 'closed':
          return;
      }
    }
  }

  private stdout(line: string, target: string) {
    const at = line.indexOf('\u0002ARR ');
    if (at < 0) return this.stream(target, 'stdout', line + '\n');
    if (at > 0) this.stream(target, 'stdout', line.slice(0, at));
    const end = line.indexOf('\u0003', at);
    const body = line.slice(at + 5, end < 0 ? undefined : end);
    const space = body.indexOf(' ');
    const kind = body.slice(0, space);
    let payload: any = {};
    try {
      payload = JSON.parse(body.slice(space + 1));
    } catch {
      return;
    }
    if (kind === 'flush') return this.flushPages(target);
    if (kind === 'shiny') {
      this.shiny.opened(payload.app);
      for (const fn of shinyListeners) fn(payload);
      return;
    }
    if (kind === 'done' || kind === 'check') {
      this.marks[kind] = payload;
      return;
    }
    if (kind === 'result' || kind === 'display') {
      this.flushPages(target);
      this.emit({ event: kind, data: { target, ...payload } });
    } else if (kind === 'error') this.emit({ event: 'error', data: { target, ...payload } });
    const rest = end < 0 ? '' : line.slice(end + 1);
    if (rest) this.stream(target, 'stdout', rest + '\n');
  }

  private stream(target: string, name: 'stdout' | 'stderr', text: string) {
    if (!text) return;
    this.emit({ event: 'stream', data: { target, name, text } });
  }

  private pendingInput = new Map<number, string>();

  private onPrompt(prompt: string, target: string) {
    const job = this.current;
    if (prompt === TOP || prompt === MORE) {
      this.flushPages(target);
      if (!job) return;
      this.current = null;
      job.resolve({ prompt: prompt === TOP ? 'top' : 'more', marks: this.marks });
      this.marks = {};
      this.emit({ event: 'busy', data: { target: job.target, busy: false } });
      this.scheduleSync();
      this.next();
      return;
    }
    // R's own start-up prompt arrives with nothing running: nobody is asking for input.
    if (!job) return;
    // Anything else is R asking for input: readline(), menu(), scan(), a "Do you want to…?" question.
    // The console shows the question as output; a notebook shows it beside its input box.
    if (!target.startsWith('cell:')) this.stream(target, 'stdout', prompt);
    const id = this.nextInput++;
    this.pendingInput.set(id, target);
    this.emit({ event: 'input', data: { target, id, prompt } });
  }

  private onCanvas(data: any, target: string) {
    const id = Number(data?.id ?? 0);
    if (data?.event === 'canvasNewPage') {
      this.flushPage(id, target);
      this.pages.delete(id);
      return;
    }
    if (data?.event === 'canvasImage' && data.image) {
      const image = data.image as ImageBitmap;
      let page = this.pages.get(id);
      if (!page) {
        const canvas = new OffscreenCanvas(image.width, image.height);
        page = { canvas, ctx: canvas.getContext('2d')!, dirty: false, key: `${target}:plot${++this.pageSerial}` };
        this.pages.set(id, page);
      }
      page.ctx.drawImage(image, 0, 0);
      page.dirty = true;
    }
  }

  private flushPages(target: string) {
    for (const id of this.pages.keys()) this.flushPage(id, target);
  }

  private flushPage(id: number, target: string) {
    const page = this.pages.get(id);
    if (!page?.dirty) return;
    page.dirty = false;
    const key = page.key;
    // Read the pixels now: later drawing on the same page must not change this picture.
    const snapshot = new OffscreenCanvas(page.canvas.width, page.canvas.height);
    snapshot.getContext('2d')!.drawImage(page.canvas, 0, 0);
    void snapshot.convertToBlob({ type: 'image/png' }).then(async (blob) => {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      // Drawing more on the same plot (lines(), points()…) replaces the earlier picture.
      this.emit({ event: 'display', data: { target, data: { 'image/png': btoa(bin), 'text/plain': '<plot>' }, metadata: { arr: { plot: key }, width: Math.round(page.canvas.width / 2) } } });
    });
  }

  private async onPager(data: any, target: string) {
    try {
      // Read directly: R is in the middle of ?topic and the gate would wait for it.
      const text = dec.decode(await this.webR.FS.readFile(String(data.path))).replace(/_\x08/g, '');
      this.stream(target, 'stdout', text + '\n');
    } catch {
      /* nothing to show */
    }
  }

  /* ---------------- running code ---------------- */

  private exec(code: string, target: string, mode: Job['mode'] = 'run') {
    return new Promise<{ prompt: 'top' | 'more'; marks: Record<string, any> }>((resolve) => {
      this.queue.push({ code, target, mode, resolve });
      if (!this.current) this.next();
    });
  }

  /* R can run one thing at a time. A helper evaluation (the file scan, completions, the
     Variables panel) sent while a console command runs would be run *inside* that command
     and lost if it's interrupted, so helpers wait for the console and the console waits for helpers. */
  private evaluating = 0;
  private idleWaiters: (() => void)[] = [];
  private consoleIdle() {
    return !this.current && !this.queue.length;
  }
  private async helper<T>(fn: () => Promise<T>): Promise<T> {
    while (!this.consoleIdle()) await new Promise<void>((r) => this.idleWaiters.push(r));
    this.evaluating++;
    try {
      return await fn();
    } finally {
      if (--this.evaluating === 0 && !this.current) this.next();
    }
  }
  /** webR's file calls, behind the same gate. */
  private get FS(): WebR['FS'] {
    const fs = this.webR.FS as any;
    return new Proxy(fs, {
      get: (t, k) => (typeof t[k] === 'function' ? (...a: any[]) => this.helper(() => t[k](...a)) : t[k]),
    });
  }
  private evalS(code: string) {
    return this.helper(() => this.webR.evalRString(code));
  }
  private evalV(code: string) {
    return this.helper(() => this.webR.evalRVoid(code));
  }

  private next() {
    if (this.evaluating) return; // started again when the helpers finish
    const job = this.queue.shift();
    if (!job) {
      const waiters = this.idleWaiters.splice(0);
      waiters.forEach((w) => w());
      return;
    }
    this.current = job;
    this.marks = {};
    this.emit({ event: 'busy', data: { target: job.target, busy: true } });
    this.webR.writeConsole(job.code);
  }

  /** Installs packages the code needs but that aren't installed yet. */
  private async ensurePackages(code: string, target: string) {
    const used = packagesUsed(code);
    if (!used.length) return;
    let missing: string[] = [];
    try {
      missing = JSON.parse(await this.evalS(`.arr$missing_packages(${rvec(used)})`));
    } catch {
      return;
    }
    if (!missing.length) return;
    const bundled = new Set(bundledPackages());
    const offline = !navigator.onLine;
    const canGet = missing.filter((p) => bundled.has(p) || !offline);
    if (!canGet.length) return;
    this.emit({ event: 'status', data: { text: `Installing ${canGet.join(', ')}…` } });
    // A note, not an error: grey in the terminal, plain in a notebook.
    const note = `Installing ${canGet.join(', ')} (only the first time)…\n`;
    this.stream(target, 'stdout', target.startsWith('cell:') ? note : `\x1b[2m${note}\x1b[0m`);
    await this.exec(`webr::install(${rvec(canGet)}, repos = getOption("webr_pkg_repos"), quiet = TRUE)\n`, target);
    this.emit({ event: 'status', data: { text: '' } });
  }

  private async writeTemp(name: string, code: string) {
    const path = `${TMP}/${name}`;
    await this.FS.writeFile(path, enc.encode(code));
    return path;
  }

  async runCell(nb: string, code: string, t: string) {
    await this.ready;
    await this.ensurePackages(code, t);
    const file = await this.writeTemp('cell.R', code);
    const { marks } = await this.exec(`.arr$run_cell(${rstr(nb)}, ${rstr(file)})\n`, t);
    return marks.done?.ok !== false;
  }

  async runCheck(nb: string, code: string) {
    await this.ready;
    const file = await this.writeTemp('check.R', code);
    const { marks } = await this.exec(`.arr$run_check(${rstr(nb)}, ${rstr(file)})\n`, `check:${nb}`);
    return marks.check ?? { ok: false, message: 'The check could not run.' };
  }

  async runScript(path: string, argv: string[], t = 'term') {
    await this.ready;
    const code = dec.decode(await this.FS.readFile(path));
    await this.ensurePackages(code, t);
    if (isShinyApp(path, code)) return this.openShiny(path, argv, t);
    const { marks } = await this.exec(`.arr$run_script(${rstr(path)}, ${rvec(argv)})\n`, t);
    return marks.done?.ok === false ? 1 : 0;
  }

  /** Starts a Shiny app (a file or folder) and opens it in the App tab. */
  async openShiny(path: string, _argv: string[] = [], t = 'term') {
    await this.ready;
    await this.ensurePackages('library(shiny)', t);
    const { marks } = await this.exec(`.arr$run_code_text(${rstr(`.arr$shiny_open(${rstr(path)})`)})\n`, t);
    return marks.done?.ok === false ? 1 : 0;
  }

  async runCode(code: string, _argv: string[], t = 'term') {
    await this.ready;
    await this.ensurePackages(code, t);
    const file = await this.writeTemp('code.R', code);
    const { marks } = await this.exec(`.arr$run_code(${rstr(file)})\n`, t);
    return marks.done?.ok === false ? 1 : 0;
  }

  async restartNotebook(nb: string) {
    await this.evalV(`.arr$restart(${rstr(nb)})`);
  }

  async variables(nb: string) {
    return JSON.parse(await this.evalS(`.arr$variables(${rstr(nb)})`));
  }

  replStart() {
    return `R ${'' /* version filled by the shell */}running in your browser (webR).\nType q() or press Ctrl+D to leave. ?name opens help.`;
  }

  /** One console line. Returns 'more' when R needs the rest of an expression. */
  async replPush(line: string): Promise<'more' | 'done' | 'exit'> {
    if (/^\s*(q|quit)\s*\(\s*(save\s*=\s*["']\w+["']\s*)?\)\s*$/.test(line)) return 'exit';
    await this.ensurePackages(line, 'term');
    const { prompt } = await this.exec(line + '\n', 'term', 'repl');
    return prompt === 'more' ? 'more' : 'done';
  }

  /** Answers a pending readline() (null = Ctrl+D / cancelled, which interrupts). */
  sendInput(id: number, text: string | null) {
    if (!this.pendingInput.has(id)) return;
    this.pendingInput.delete(id);
    if (text === null) this.webR.interrupt();
    else this.webR.writeConsole(text + '\n');
  }

  async stop(): Promise<'interrupted' | 'restarted'> {
    this.queue.length = 0;
    // Only a console command is interrupted; a helper evaluation finishes by itself.
    if (this.current) this.webR.interrupt();
    else this.next();
    return 'interrupted';
  }

  /** Throws R away and starts a fresh one. Saved files are kept. */
  async restart() {
    // Save files first, unless R is busy (then saving would wait for the command being stopped).
    if (!this.current && !this.queue.length) await this.syncNow().catch(() => {});
    const job = this.current;
    const queued = this.queue.splice(0);
    this.current = null;
    try {
      this.webR.close();
    } catch {
      /* already gone */
    }
    job?.resolve({ prompt: 'top', marks: {} });
    for (const q of queued) q.resolve({ prompt: 'top', marks: {} });
    this.pages.clear();
    this.shiny.reset();
    this.start();
    for (const l of this.listeners) l({ event: 'busy', data: { target: '*', busy: false } });
    await this.ready;
    this.next(); // lets helper calls that were waiting for the stopped command go ahead
    await this.syncNow().catch(() => {});
  }

  /* ---------------- packages ---------------- */

  async install(names: string[], t = 'term') {
    await this.ready;
    if (!navigator.onLine && names.some((n) => !bundledPackages().includes(n))) {
      this.stream(t, 'stderr', 'Installing packages needs an internet connection (packages that ship with arr work offline).\n');
    }
    await this.exec(`webr::install(${rvec(names)}, repos = getOption("webr_pkg_repos"))\n`, t);
    const missing: string[] = JSON.parse(await this.evalS(`.arr$missing_packages(${rvec(names)})`));
    if (missing.length) {
      this.stream(t, 'stderr', `Could not install ${missing.join(', ')}. Not every CRAN package has been built to run in the browser yet.\n`);
      return 1;
    }
    this.stream(t, 'stdout', `Installed ${names.join(', ')}.\n`);
    return 0;
  }

  async installed(): Promise<{ name: string; version: string; priority: string }[]> {
    const j = JSON.parse(await this.evalS('.arr$installed()'));
    return (j.name as string[]).map((name, i) => ({ name, version: j.version[i], priority: j.priority[i] }));
  }

  /* ---------------- editor help ---------------- */

  async complete(line: string, col: number) {
    return JSON.parse(await this.evalS(`.arr$complete(${rstr(line)}, ${col | 0})`));
  }
  async signature(name: string, nb = '') {
    return JSON.parse(await this.evalS(`.arr$signature(${rstr(name)}, ${rstr(nb)})`));
  }
  async help(topic: string) {
    return JSON.parse(await this.evalS(`.arr$help(${rstr(topic)})`));
  }
  async checkSyntax(code: string) {
    const file = `${TMP}/lint.R`;
    await this.FS.writeFile(file, enc.encode(code));
    return JSON.parse(await this.evalS(`.arr$check_syntax(${rstr(file)})`));
  }
  async format(code: string) {
    const file = `${TMP}/format.R`;
    await this.FS.writeFile(file, enc.encode(code));
    return JSON.parse(await this.evalS(`.arr$format(${rstr(file)})`));
  }
  async framePage(spec: { file?: string; nb?: string; name?: string; sheet?: string; offset?: number; limit?: number; sort?: string | null; desc?: boolean; query?: string }) {
    if (spec.file) await this.ensurePackages(/\.xlsx?$/i.test(spec.file) ? 'library(readxl)' : /\.(parquet|feather|arrow)$/i.test(spec.file) ? 'library(nanoparquet)' : /\.json$/i.test(spec.file) ? 'library(jsonlite)' : '', 'term');
    const s = (v: unknown) => rstr(v == null ? '' : String(v));
    return JSON.parse(
      await this.evalS(
        `.arr$frame_page(${s(spec.file)}, ${s(spec.nb)}, ${s(spec.name)}, ${s(spec.sheet)}, ${Math.max(0, spec.offset ?? 0) | 0}, ${Math.min(1000, spec.limit ?? 100) | 0}, ${s(spec.sort)}, ${spec.desc ? 'TRUE' : 'FALSE'}, ${s(spec.query)})`,
      ),
    );
  }
  async frameColumn(spec: { file?: string; nb?: string; name?: string; sheet?: string }, column: string) {
    const s = (v: unknown) => rstr(v == null ? '' : String(v));
    return JSON.parse(await this.evalS(`.arr$frame_column(${s(spec.file)}, ${s(spec.nb)}, ${s(spec.name)}, ${s(spec.sheet)}, ${rstr(column)})`));
  }

  /* ---------------- files ---------------- */

  private async node(path: string) {
    try {
      return await this.FS.lookupPath(path);
    } catch {
      return null;
    }
  }
  async exists(path: string) {
    return (await this.node(path)) !== null;
  }
  async isDir(path: string) {
    return Boolean((await this.node(path))?.isFolder);
  }
  async list(dir: string): Promise<FileEntry[]> {
    const j = JSON.parse(await this.evalS(`.arr$list(${rstr(dir)})`));
    return (j.name as string[]).map((name, i) => ({ name, dir: Boolean(j.dir[i]), size: j.size[i] ?? 0, mtime: j.mtime[i] ?? 0 }));
  }
  async scan(dir: string) {
    if (!(await this.exists(dir))) return [];
    const j = JSON.parse(await this.evalS(`.arr$scan(${rstr(dir)})`));
    return (j.path as string[]).map((path, i) => ({ path, dir: Boolean(j.dir[i]), size: (j.size[i] as number) ?? 0, mtime: (j.mtime[i] as number) ?? 0 }));
  }
  async read(path: string, binary = false) {
    const bytes = await this.FS.readFile(path);
    return binary ? bytes : dec.decode(bytes);
  }
  async write(path: string, data: string | Uint8Array, opts?: { history?: boolean; force?: boolean }) {
    const dir = path.slice(0, path.lastIndexOf('/'));
    if (dir) await this.mkdirp(dir);
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    if (opts?.history) await this.snapshot(path, bytes, opts.force).catch((e) => console.warn('arr: snapshot failed', e));
    await this.FS.writeFile(path, bytes);
    await this.syncNow();
  }
  async mkdir(path: string) {
    await this.mkdirp(path);
    await this.syncNow();
  }
  async rename(from: string, to: string) {
    await this.FS.rename(from, to);
    await this.renameHistory(from, to).catch(() => {});
    await this.syncNow();
  }
  async remove(path: string) {
    await this.removeTree(path);
    await this.syncNow();
  }
  async localWrite(path: string, data: Uint8Array) {
    const dir = path.slice(0, path.lastIndexOf('/'));
    if (dir) await this.mkdirp(dir);
    await this.FS.writeFile(path, data);
    return Date.now();
  }
  async chdir(path: string) {
    await this.evalV(`setwd(${rstr(path)})`);
  }
  sync() {
    return this.syncNow();
  }

  private async removeTree(path: string) {
    const n = await this.node(path);
    if (!n) return;
    if (n.isFolder) {
      for (const child of Object.keys(n.contents ?? {})) await this.removeTree(`${path}/${child}`);
      await this.FS.rmdir(path);
    } else await this.FS.unlink(path);
  }

  private async children(path: string) {
    const n = await this.node(path);
    return n?.isFolder ? Object.keys(n.contents ?? {}) : [];
  }

  private scheduleSync() {
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => void this.syncNow(), 400);
  }

  /* ---------------- keeping files in the browser (IndexedDB) ----------------
   * webR's own IndexedDB file system needs its slower channel, which can't interrupt R or
   * wait for readline(). So arr keeps /workspace in IndexedDB itself: everything is copied
   * into R at start, and whatever changed is saved after each run and file operation. */

  private known = new Map<string, { size: number; mtime: number; dir: boolean }>();
  private saving: Promise<void> | null = null;
  private saveAgain = false;

  private async loadWorkspace() {
    let records: { path: string; dir: boolean; mtime: number; data?: Uint8Array }[] = [];
    try {
      records = await idb.all();
    } catch (e) {
      console.warn('arr: browser storage is not available; files will not be kept', e);
      storageBroken = true;
      return;
    }
    records.sort((a, b) => a.path.localeCompare(b.path));
    for (const r of records) {
      if (r.dir) await this.mkdirp(r.path);
      else {
        await this.mkdirp(r.path.slice(0, r.path.lastIndexOf('/')));
        await this.FS.writeFile(r.path, r.data ?? new Uint8Array());
      }
    }
    // Put back the modification times, so the Explorer and syncing see the real ones.
    const files = records.filter((r) => !r.dir);
    for (let i = 0; i < files.length; i += 500) {
      const chunk = files.slice(i, i + 500);
      await this.evalV(`invisible(Sys.setFileTime(${rvec(chunk.map((r) => r.path))}, as.POSIXct(c(${chunk.map((r) => (r.mtime / 1000).toFixed(3)).join(',')}), origin = "1970-01-01")))`).catch(() => {});
    }
    for (const f of await this.scan(ROOT)) this.known.set(f.path, { size: f.size, mtime: f.mtime, dir: f.dir });
  }

  /** Saves what changed in /workspace since the last save. */
  private async syncNow(): Promise<void> {
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = null;
    if (storageBroken) return;
    if (this.saving) {
      this.saveAgain = true;
      return this.saving;
    }
    this.saving = (async () => {
      do {
        this.saveAgain = false;
        try {
          const now = await this.scan(ROOT);
          const seen = new Set<string>();
          for (const f of now) {
            seen.add(f.path);
            const was = this.known.get(f.path);
            if (was && was.dir === f.dir && was.size === f.size && was.mtime === f.mtime) continue;
            if (f.dir) await idb.put({ path: f.path, dir: true, mtime: f.mtime });
            else await idb.put({ path: f.path, dir: false, mtime: f.mtime, data: await this.FS.readFile(f.path) });
            this.known.set(f.path, { size: f.size, mtime: f.mtime, dir: f.dir });
          }
          for (const path of [...this.known.keys()]) {
            if (seen.has(path)) continue;
            await idb.remove(path);
            this.known.delete(path);
          }
        } catch (e) {
          console.warn('arr: could not save files', e);
        }
      } while (this.saveAgain);
    })().finally(() => (this.saving = null));
    return this.saving;
  }

  /* ---------------- history, recycle bin, usage, backups ---------------- */

  private key(path: string) {
    return encodeURIComponent(path.slice(ROOT.length + 1));
  }
  private async versions(path: string) {
    return (await this.children(`${HISTORY}/${this.key(path)}`)).map(Number).filter((n) => !Number.isNaN(n)).sort((a, b) => b - a);
  }
  private async snapshot(path: string, next: Uint8Array, force = false) {
    if (!path.startsWith(ROOT + '/') || path.startsWith(META + '/')) return;
    const n = await this.node(path);
    if (!n || n.isFolder) return;
    const old = await this.FS.readFile(path);
    if (!old.length || old.length > MAX_SNAPSHOT) return;
    const list = await this.versions(path);
    if (!force && list.length && Date.now() - list[0]! < SNAPSHOT_EVERY) return;
    if (old.length === next.length && old.every((b, i) => b === next[i])) return;
    const dir = `${HISTORY}/${this.key(path)}`;
    await this.mkdirp(dir);
    await this.FS.writeFile(`${dir}/${Date.now()}`, old);
    for (const t of (await this.versions(path)).slice(KEEP_VERSIONS)) await this.FS.unlink(`${dir}/${t}`);
  }
  async history(path: string) {
    const dir = `${HISTORY}/${this.key(path)}`;
    const out: { time: number; size: number }[] = [];
    for (const time of await this.versions(path)) out.push({ time, size: (await this.FS.readFile(`${dir}/${time}`)).length });
    return out;
  }
  async historyRead(path: string, time: number) {
    return dec.decode(await this.FS.readFile(`${HISTORY}/${this.key(path)}/${time}`));
  }
  private async renameHistory(from: string, to: string) {
    const prefix = this.key(from);
    for (const k of await this.children(HISTORY)) {
      if (k === prefix || k.startsWith(prefix + '%2F')) {
        const target = `${HISTORY}/${this.key(to)}${k.slice(prefix.length)}`;
        if (!(await this.exists(target))) await this.FS.rename(`${HISTORY}/${k}`, target);
      }
    }
  }
  async trash(path: string) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const dir = `${TRASH}/${id}`;
    await this.mkdirp(dir);
    const isDir = await this.isDir(path);
    const name = path.slice(path.lastIndexOf('/') + 1);
    await this.FS.rename(path, `${dir}/${name}`);
    await this.FS.writeFile(`${dir}.json`, enc.encode(JSON.stringify({ path, time: Date.now(), dir: isDir })));
    await this.syncNow();
    return id;
  }
  private async treeSize(path: string): Promise<number> {
    const j = JSON.parse(await this.evalS(`.arr$scan(${rstr(path)})`));
    return (j.size as number[]).reduce((a, b) => a + (b || 0), 0);
  }
  async trashList() {
    const out: { id: string; path: string; time: number; dir: boolean; size: number }[] = [];
    for (const n of await this.children(TRASH)) {
      if (!n.endsWith('.json')) continue;
      const id = n.slice(0, -5);
      try {
        const meta = JSON.parse(dec.decode(await this.FS.readFile(`${TRASH}/${n}`)));
        out.push({ id, path: meta.path, time: meta.time, dir: !!meta.dir, size: await this.treeSize(`${TRASH}/${id}`) });
      } catch {
        /* skip a damaged entry */
      }
    }
    return out.sort((a, b) => b.time - a.time);
  }
  async trashRestore(id: string) {
    const meta = JSON.parse(dec.decode(await this.FS.readFile(`${TRASH}/${id}.json`)));
    const name = meta.path.slice(meta.path.lastIndexOf('/') + 1);
    let target: string = meta.path;
    if (await this.exists(target)) {
      const dot = meta.dir ? -1 : name.lastIndexOf('.');
      const stem = dot > 0 ? name.slice(0, dot) : name;
      const ext = dot > 0 ? name.slice(dot) : '';
      let n = 1;
      do target = `${meta.path.slice(0, meta.path.lastIndexOf('/'))}/${stem} (restored${n > 1 ? ' ' + n : ''})${ext}`;
      while ((await this.exists(target)) && ++n);
    }
    await this.mkdirp(target.slice(0, target.lastIndexOf('/')));
    await this.FS.rename(`${TRASH}/${id}/${name}`, target);
    await this.removeTree(`${TRASH}/${id}`);
    await this.FS.unlink(`${TRASH}/${id}.json`);
    await this.syncNow();
    return target;
  }
  async trashDelete(id?: string) {
    for (const item of await this.trashList()) {
      if (id && item.id !== id) continue;
      await this.removeTree(`${TRASH}/${item.id}`);
      await this.FS.unlink(`${TRASH}/${item.id}.json`);
    }
    await this.syncNow();
  }
  private async purgeTrash() {
    const cutoff = Date.now() - TRASH_DAYS * 86_400_000;
    for (const item of await this.trashList()) if (item.time < cutoff) await this.trashDelete(item.id);
  }
  async usage() {
    const all = (await this.scan(ROOT)).filter((f) => !f.dir && !f.path.startsWith(META + '/'));
    all.sort((a, b) => b.size - a.size);
    return {
      files: all.length,
      bytes: all.reduce((n, f) => n + f.size, 0),
      historyBytes: (await this.exists(HISTORY)) ? await this.treeSize(HISTORY) : 0,
      trashBytes: (await this.exists(TRASH)) ? await this.treeSize(TRASH) : 0,
      largest: all.slice(0, 5).map((f) => ({ path: f.path, size: f.size })),
    };
  }
  async backup() {
    const entries = [];
    for (const f of (await this.scan(ROOT)).sort((a, b) => a.path.localeCompare(b.path))) {
      const rel = f.path.slice(ROOT.length + 1);
      if (rel === '.arr' || rel.startsWith('.arr/')) continue;
      if (f.dir) {
        if (!(await this.children(f.path)).length) entries.push({ name: rel + '/', data: new Uint8Array() });
      } else entries.push({ name: rel, data: await this.FS.readFile(f.path) });
    }
    return makeZip(entries, 'arr backup');
  }
  async restore(bytes: Uint8Array, replace: boolean) {
    if (replace) for (const n of await this.children(ROOT)) if (n !== '.arr') await this.trash(`${ROOT}/${n}`);
    const { entries, comment } = await readZip(bytes);
    const names = entries.map((e) => e.name).filter((n) => !n.startsWith('__MACOSX/'));
    const tops = new Set(names.map((n) => n.split('/', 1)[0]));
    const strip = comment !== 'arr backup' && tops.size === 1 && names.every((n) => n.includes('/')) ? [...tops][0] + '/' : '';
    let count = 0;
    for (const e of entries) {
      if (e.name.startsWith('__MACOSX/')) continue;
      const rel = strip && e.name.startsWith(strip) ? e.name.slice(strip.length) : e.name;
      if (!rel || rel.startsWith('.arr/') || rel.split('/').includes('..')) continue;
      const target = `${ROOT}/${rel}`;
      if (rel.endsWith('/')) {
        await this.mkdirp(target.slice(0, -1));
        continue;
      }
      await this.mkdirp(target.slice(0, target.lastIndexOf('/')));
      await this.FS.writeFile(target, e.data);
      count++;
    }
    await this.syncNow();
    return count;
  }

  /** Search across files: [{path, line, col, text, cell}]. Notebooks are searched cell by cell. */
  async search(query: string, caseSensitive: boolean, regex: boolean, roots: string[]) {
    let pattern: RegExp;
    try {
      pattern = new RegExp(regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? '' : 'i');
    } catch (e: any) {
      return { error: `Invalid pattern: ${e.message}` };
    }
    const results: { path: string; cell: number | null; line: number; col: number; len: number; text: string }[] = [];
    const add = (path: string, cell: number | null, text: string) => {
      text.split('\n').forEach((ln, li) => {
        const m = pattern.exec(ln);
        if (m) results.push({ path, cell, line: li + 1, col: m.index + 1, len: m[0].length, text: ln.slice(0, 300) });
      });
    };
    for (const root of roots) {
      for (const f of await this.scan(root)) {
        if (f.dir || f.size > 2_000_000 || /\/\.(arr|git)\//.test(f.path)) continue;
        let text: string;
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(await this.FS.readFile(f.path));
        } catch {
          continue;
        }
        if (f.path.endsWith('.ipynb')) {
          try {
            (JSON.parse(text).cells ?? []).forEach((c: { source: string | string[] }, ci: number) => add(f.path, ci, Array.isArray(c.source) ? c.source.join('') : c.source));
          } catch {
            /* not valid JSON */
          }
        } else add(f.path, null, text);
        if (results.length >= 2000) return { results, truncated: true };
      }
    }
    return { results, truncated: false };
  }

  /* ---------------- the arr-style call interface ---------------- */

  call<T = any>(method: string, ...args: any[]): Promise<T> {
    const fn = (this as any)[method];
    if (typeof fn !== 'function') return Promise.reject(new Error(`arr can't do "${method}" yet.`));
    const p = (async () => {
      if (method !== 'ready') await this.ready;
      return fn.apply(this, args);
    })() as Promise<T>;
    if (MUTATING.has(method)) p.then(() => mutationListeners.forEach((fn) => fn(method, args[0]))).catch(() => {});
    return p;
  }

  /** The webR instance, for the Shiny app runner. */
  get r() {
    return this.webR;
  }
}

/** Calls that change files; listeners (like local-folder sync) hear about them. */
const MUTATING = new Set(['write', 'mkdir', 'rename', 'remove', 'trash', 'trashRestore', 'restore']);
export const mutationListeners = new Set<(method: string, path: unknown) => void>();
/** Hears when R has started a Shiny app that should open in the App tab. */
export const shinyListeners = new Set<(app: { app: string; title: string }) => void>();

/** A script that defines a Shiny app (rather than one that just uses shiny functions). */
export function isShinyApp(path: string, code: string) {
  return /(^|\/)(app|ui|server)\.R$/i.test(path) && /\bshiny\b|fluidPage|shinyApp|page_\w+\(/.test(code) || /\bshinyApp\s*\(/.test(code);
}

export const engine = new REngine();
