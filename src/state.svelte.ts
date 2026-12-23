import { shinyListeners, engine, type FileEntry, type PyEvent } from './r/client';
import { editorState, type Problem } from './editor/setup';
import { sampleFiles } from './sample/sample';
import { localFolders } from './lib/local-folders.svelte';

export const ROOT = '/workspace';

export type TabKind = 'code' | 'notebook' | 'image' | 'csv' | 'data' | 'frame' | 'shiny';

export interface Tab {
  path: string;
  kind: TabKind;
  dirty: boolean;
}

export interface Settings {
  theme: 'dark' | 'light';
  fontSize: number;
  autoSave: boolean;
  formatOnSave: boolean;
  /** Shows tools for writing exercise checks in notebooks. */
  teacher: boolean;
  /** Large text everywhere, for projecting in class. */
  present: boolean;
}

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error';
  text: string;
  action?: { label: string; run: () => void };
}

export type Dialog = { kind: 'history'; path: string } | { kind: 'bin' } | { kind: 'restore'; file: File } | null;
export type Side = 'explorer' | 'search' | 'outline' | 'help' | 'debug';

export interface DebugVar {
  name: string;
  type: string;
  size: string;
  value: string;
}
export interface DebugPause {
  target: string;
  id: number;
  file: string;
  line: number;
  stack: { name: string; file: string; line: number }[];
  locals: DebugVar[];
  globals: DebugVar[];
}

export interface StorageInfo {
  files: number;
  bytes: number;
  historyBytes: number;
  trashBytes: number;
  largest: { path: string; size: number }[];
  /** Whole-site usage and quota reported by the browser. */
  used: number;
  quota: number;
  persisted: boolean;
}

/** Above this, arr warns that the workspace is getting big (slower start-up). */
export const BIG_WORKSPACE = 200 * 1024 * 1024;
/** Suggest a backup when the last one is older than this. */
export const BACKUP_EVERY_DAYS = 7;

export const formatBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;

/** Functions that save unsaved editor changes right away (used when the tab is closing). */
export const flushers = new Set<() => Promise<void> | void>();

export interface Prompt {
  title: string;
  value: string;
  ok: string;
  resolve: (v: string | null) => void;
}

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem('arr:' + key);
    if (!v) return fallback;
    const parsed = JSON.parse(v);
    return Array.isArray(fallback) ? parsed : { ...fallback, ...parsed };
  } catch {
    return fallback;
  }
}
function save(key: string, v: unknown) {
  try {
    localStorage.setItem('arr:' + key, JSON.stringify(v));
  } catch {}
}

/** A notebook variable shown in the table viewer has the tab path `frame:<notebook>#<name>`. */
export const frameOf = (path: string) => {
  const m = /^frame:(.*)#([^#]+)$/.exec(path);
  return m ? { nb: m[1], name: m[2] } : null;
};

export function kindOf(path: string): TabKind {
  if (path.startsWith('frame:')) return 'frame';
  if (path.startsWith('shiny:')) return 'shiny';
  if (/\.ipynb$/i.test(path)) return 'notebook';
  if (/\.(parquet|xlsx|xlsm|xls|feather|arrow|jsonl|ndjson)$/i.test(path)) return 'data';
  if (/\.tsv$/i.test(path)) return 'csv';
  if (/\.(png|jpe?g|gif|svg|webp)$/i.test(path)) return 'image';
  if (/\.csv$/i.test(path)) return 'csv';
  return 'code';
}

export const baseName = (p: string) => (p.startsWith('frame:') ? `${frameOf(p)?.name} (table)` : p.startsWith('shiny:') ? `${p.split('#')[1] || 'Shiny app'} (app)` : p.slice(p.lastIndexOf('/') + 1));
export const dirName = (p: string) => p.slice(0, p.lastIndexOf('/')) || '/';
export const relPath = (p: string) => (p === ROOT ? '~' : p.startsWith(ROOT + '/') ? p.slice(ROOT.length + 1) : p);

class AppState {
  status = $state<'starting' | 'ready' | 'error'>('starting');
  statusText = $state('Starting R…');
  pythonVersion = $state('');
  busy = $state(false);
  busyTarget = $state('');
  tree = $state<Record<string, FileEntry[]>>({});
  expanded = $state<Record<string, boolean>>({ [ROOT]: true });
  tabs = $state<Tab[]>([]);
  active = $state<string | null>(null);
  sideOpen = $state(true);
  side = $state<Side>('explorer');
  panelOpen = $state(true);
  panel = $state<'terminal' | 'plots' | 'variables' | 'problems'>('terminal');
  settings = $state<Settings>(load('settings', { theme: 'dark', fontSize: 14, autoSave: true, formatOnSave: false, teacher: false, present: false }));
  problems = $state<Record<string, Problem[]>>({});
  toasts = $state<Toast[]>([]);
  prompt = $state<Prompt | null>(null);
  cursor = $state({ line: 1, column: 1 });
  /** Last notebook that was active, for the Variables panel. */
  notebook = $state<string | null>(null);
  variablesVersion = $state(0);
  dialog = $state<Dialog>(null);
  /** File shown in the second (right-hand) editor, or null. */
  split = $state<string | null>(null);
  /** Quick Open (Ctrl+P) is showing. */
  quickOpen = $state(false);
  /** A debugging session is running (from start until the program ends). */
  debugging = $state(false);
  /** Where the debugger is paused, or null while the program runs. */
  debug = $state<DebugPause | null>(null);
  /** Values at the previous pause, to highlight what changed. */
  debugPrevious = $state<Record<string, string>>({});
  sideBeforeDebug: { side: Side; open: boolean } = { side: 'explorer', open: true };
  /** Breakpoints: file path -> line numbers. */
  breakpoints = $state<Record<string, number[]>>(load('breakpoints', {}));
  storage = $state<StorageInfo | null>(null);
  /** Time of the last backup download (ms), or 0. */
  lastBackup = $state(Number(localStorage.getItem('arr:last-backup') || 0));
  /** When arr was first used in this browser (ms). */
  firstUse = $state(Number(localStorage.getItem('arr:first-use') || 0));
  /** A new version of arr is waiting: call this to switch to it. */
  updateReady = $state<null | (() => void)>(null);

  private toastId = 0;

  /** Editor text size, larger in presentation mode. */
  get fontSize() {
    return this.settings.present ? Math.max(20, this.settings.fontSize + 6) : this.settings.fontSize;
  }

  get activeTab() {
    return this.tabs.find((t) => t.path === this.active);
  }

  async start() {
    engine.on((e) => this.onEvent(e));
    shinyListeners.add(({ app, title }) => this.open(`shiny:${app}#${title}`));
    try {
      const info = await engine.ready;
      this.pythonVersion = info.python;
      this.status = 'ready';
      this.statusText = 'Ready';
    } catch (e: any) {
      this.status = 'error';
      this.statusText = `R failed to start: ${e?.message ?? e}`;
      return;
    }
    const top = await this.refresh(ROOT);
    if (!top.length && !localStorage.getItem('arr:seeded')) {
      for (const [rel, content] of Object.entries(sampleFiles())) await engine.call('write', `${ROOT}/${rel}`, content);
      localStorage.setItem('arr:seeded', '1');
      await this.refresh(ROOT);
    }
    if (!this.firstUse) {
      this.firstUse = Date.now();
      localStorage.setItem('arr:first-use', String(this.firstUse));
    }
    this.protectStorage();
    localFolders.onChange = () => {
      for (const f of localFolders.folders) if (f.status === 'connected') this.refresh(f.mount);
    };
    localFolders.onError = (msg) => this.toast('error', msg);
    await localFolders.restore();
    const ws = load<{ tabs: string[]; active: string | null }>('workspace', { tabs: [], active: null });
    for (const p of ws.tabs) if (!this.tabs.some((t) => t.path === p) && (await engine.call('exists', p))) this.tabs.push({ path: p, kind: kindOf(p), dirty: false });
    // Keep a file the student already opened while arr was starting.
    if (!this.active) this.active = this.tabs.some((t) => t.path === ws.active) ? ws.active : (this.tabs[0]?.path ?? null);
    for (const t of this.tabs) this.expandTo(t.path);
    setTimeout(() => this.preload(), 4000);
  }

  private onEvent(e: PyEvent) {
    if (e.event === 'busy') {
      this.busy = e.data.busy;
      this.busyTarget = e.data.busy ? e.data.target : '';
      editorState.busy = e.data.busy;
      if (!e.data.busy && this.debugging) {
        this.debugging = false;
        this.debug = null;
        this.debugPrevious = {};
        if (this.side === 'debug') {
          this.side = this.sideBeforeDebug.side;
          this.sideOpen = this.sideBeforeDebug.open;
        }
      }
      this.statusText = e.data.busy ? 'Running…' : 'Ready';
      if (!e.data.busy) {
        // Code may have created or changed files.
        this.refreshAll();
        this.variablesVersion++;
        this.refreshStorage();
        localFolders.schedule();
      }
    } else if (e.event === 'status') {
      this.statusText = e.data.text;
    } else if (e.event === 'debug') {
      const st = JSON.parse(e.data.state);
      if (!this.debugging) this.sideBeforeDebug = { side: this.side, open: this.sideOpen };
      this.debugging = true;
      this.debug = { target: e.data.target, id: e.data.id, ...st };
      this.statusText = `Paused at line ${st.line}`;
      // Variables and the call stack show in the side bar; the terminal stays visible for output.
      this.side = 'debug';
      this.sideOpen = true;
      if (st.file.startsWith('/')) {
        this.open(st.file);
        setTimeout(() => debugRevealers.forEach((fn) => fn(st.file, st.line)), 50);
      }
    }
  }

  /** Loads pandas in the background while the student reads, so the first `import pandas`
   *  is instant. Only when they have a notebook or a pandas script open (it uses memory). */
  private async preload() {
    /* R loads packages quickly enough on first use. */
  }

  /** Runs a Shiny app file or folder; R opens it in an App tab. */
  async openShiny(path: string) {
    this.panelOpen = true;
    this.panel = 'terminal';
    await engine.call('openShiny', path, [], 'term').catch((e: any) => this.toast('error', String(e?.message ?? e)));
  }

  /* ---------------- files ---------------- */

  async refresh(dir: string): Promise<FileEntry[]> {
    try {
      let list: FileEntry[] = await engine.call('list', dir);
      if (dir === ROOT) list = list.filter((f) => f.name !== '.arr'); // history and recycle bin
      list.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
      this.tree[dir] = list;
      return list;
    } catch {
      delete this.tree[dir];
      return [];
    }
  }

  async refreshAll() {
    for (const dir of Object.keys(this.tree)) await this.refresh(dir);
    this.fileChanged++;
  }

  /** Bumped when files may have changed on disk, so open editors can reload. */
  fileChanged = $state(0);

  expandTo(path: string) {
    let d = dirName(path);
    while (d.startsWith(ROOT)) {
      this.expanded[d] = true;
      if (!this.tree[d]) this.refresh(d);
      d = dirName(d);
    }
  }

  async toggleDir(path: string) {
    this.expanded[path] = !this.expanded[path];
    if (this.expanded[path]) await this.refresh(path);
  }

  open(path: string) {
    if (!this.tabs.some((t) => t.path === path)) this.tabs.push({ path, kind: kindOf(path), dirty: false });
    this.active = path;
    if (kindOf(path) === 'notebook') this.notebook = path;
    if (!/^(frame|shiny):/.test(path)) this.expandTo(path);
    this.persistTabs();
  }

  close(path: string) {
    const tab = this.tabs.find((t) => t.path === path);
    if (tab?.dirty && !window.confirm(`${baseName(path)} has unsaved changes. Close it anyway?`)) return;
    const i = this.tabs.findIndex((t) => t.path === path);
    this.tabs.splice(i, 1);
    if (this.active === path) this.active = this.tabs[Math.min(i, this.tabs.length - 1)]?.path ?? null;
    if (this.split !== path) closeListeners.forEach((fn) => fn(path));
    this.persistTabs();
  }

  /* ---------------- debugger ---------------- */

  toggleBreakpoint(path: string, line: number) {
    const list = new Set(this.breakpoints[path] ?? []);
    if (list.has(line)) list.delete(line);
    else list.add(line);
    if (list.size) this.breakpoints[path] = [...list].sort((a, b) => a - b);
    else delete this.breakpoints[path];
    save('breakpoints', this.breakpoints);
  }

  /** Sends continue / over / into / out / stop to the paused program. */
  debugCommand(cmd: 'continue' | 'over' | 'into' | 'out' | 'stop') {
    const d = this.debug;
    if (!d) {
      if (cmd === 'stop' && this.debugging) engine.stop();
      return;
    }
    this.debugPrevious = Object.fromEntries([...d.globals, ...d.locals].map((v) => [v.name, v.value]));
    this.debug = null;
    this.statusText = 'Running…';
    engine.sendInput(d.id, cmd);
  }

  /** Shows a file in the second editor, next to the main one. */
  openToSide(path: string) {
    if (kindOf(path) === 'notebook' && this.active === path) {
      this.toast('info', 'A notebook can be open in only one editor at a time. Open a different file to the side.');
      return;
    }
    this.split = path;
    if (!/^(frame|shiny):/.test(path)) this.expandTo(path);
  }

  /** Opens a notebook variable (DataFrame, Series…) in the table viewer. */
  openFrame(nb: string, name: string) {
    this.open(`frame:${nb}#${name}`);
  }

  persistTabs() {
    save('workspace', { tabs: this.tabs.map((t) => t.path).filter((p) => !/^(frame|shiny):/.test(p)), active: /^(frame|shiny):/.test(this.active ?? '') ? null : this.active });
  }

  setDirty(path: string, dirty: boolean) {
    const t = this.tabs.find((x) => x.path === path);
    if (t && t.dirty !== dirty) t.dirty = dirty;
  }

  /** Saves a file from an editor. The previous content is kept in the file's history. */
  async writeFile(path: string, content: string | Uint8Array) {
    await engine.call('write', path, content, { history: true });
    this.setDirty(path, false);
    await this.refresh(dirName(path));
  }

  async ask(title: string, value = '', ok = 'OK'): Promise<string | null> {
    return new Promise((resolve) => (this.prompt = { title, value, ok, resolve }));
  }

  async newFile(dir = ROOT, suggested = 'untitled.R') {
    const name = await this.ask(`New file in ${relPath(dir)}`, suggested, 'Create');
    if (!name) return;
    const path = `${dir}/${name.replace(/^\/+/, '')}`;
    if (await engine.call('exists', path)) return this.toast('error', `${name} already exists.`);
    const content = /\.ipynb$/i.test(name) ? EMPTY_NOTEBOOK : '';
    await this.writeFile(path, content);
    this.expanded[dir] = true;
    this.open(path);
  }

  async newFolder(dir = ROOT) {
    const name = await this.ask(`New folder in ${relPath(dir)}`, 'new_folder', 'Create');
    if (!name) return;
    await engine.call('mkdir', `${dir}/${name}`);
    this.expanded[dir] = true;
    await this.refresh(dir);
  }

  async rename(path: string) {
    const name = await this.ask(`Rename ${baseName(path)}`, baseName(path), 'Rename');
    if (!name || name === baseName(path)) return;
    const to = `${dirName(path)}/${name}`;
    if (await engine.call('exists', to)) return this.toast('error', `${name} already exists.`);
    await engine.call('rename', path, to);
    for (const t of this.tabs) {
      if (t.path === path || t.path.startsWith(path + '/')) {
        const old = t.path;
        t.path = to + t.path.slice(path.length);
        t.kind = kindOf(t.path);
        renameListeners.forEach((fn) => fn(old, t.path));
        if (this.active === old) this.active = t.path;
      }
    }
    await this.refresh(dirName(path));
    this.persistTabs();
  }

  /** Moves a file or folder to the recycle bin (with Undo). */
  async remove(path: string) {
    const local = localFolders.owns(path);
    if (local && !window.confirm(`Delete ${baseName(path)} from the folder on your computer (${local.name})? This can't be undone in arr.`)) return;
    for (const t of [...this.tabs]) if (t.path === path || t.path.startsWith(path + '/')) {
      t.dirty = false;
      this.close(t.path);
    }
    if (local) {
      await engine.call('remove', path);
      await this.refresh(dirName(path));
      return;
    }
    const id: string = await engine.call('trash', path);
    await this.refresh(dirName(path));
    this.toast('info', `Moved ${baseName(path)} to the recycle bin.`, {
      label: 'Undo',
      run: () => this.restoreFromBin(id),
    });
  }

  /** Puts back an earlier version of a file (the current one is kept in its history). */
  async restoreVersion(path: string, time: number) {
    const text: string = await engine.call('historyRead', path, time);
    const wasOpen = this.tabs.some((t) => t.path === path);
    if (wasOpen) {
      const t = this.tabs.find((x) => x.path === path)!;
      t.dirty = false;
      this.close(path);
    }
    await engine.call('write', path, text, { history: true, force: true });
    await this.refresh(dirName(path));
    if (wasOpen) this.open(path);
    this.toast('success', `Restored the version of ${baseName(path)} from ${new Date(time).toLocaleString()}.`);
  }

  async restoreFromBin(id: string) {
    const to: string = await engine.call('trashRestore', id);
    await this.refreshAll();
    this.expandTo(to);
    this.toast('success', `Restored ${relPath(to)}.`);
    return to;
  }

  /* ---------------- backups and storage ---------------- */

  async backup() {
    const bytes: Uint8Array = await engine.call('backup');
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/zip' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `arr-backup-${stamp}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    this.lastBackup = Date.now();
    localStorage.setItem('arr:last-backup', String(this.lastBackup));
    this.toast('success', `Backup downloaded (${formatBytes(bytes.length)}). Keep it somewhere safe, like Google Drive or email.`);
  }

  async restore(file: File, replace: boolean) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Close open files first (their content may change), then reopen the ones that still exist.
    const open = this.tabs.map((t) => t.path);
    const active = this.active;
    for (const t of [...this.tabs]) {
      t.dirty = false;
      this.close(t.path);
    }
    const n: number = await engine.call('restore', bytes, replace);
    this.tree = {};
    await this.refresh(ROOT);
    await this.refreshAll();
    for (const p of open) if (await engine.call('exists', p)) this.open(p);
    if (active && this.tabs.some((t) => t.path === active)) this.active = active;
    this.persistTabs();
    this.toast('success', `Restored ${n} file${n === 1 ? '' : 's'} from ${file.name}.${replace ? ' Your previous files are in the recycle bin.' : ''}`);
    this.refreshStorage();
  }

  /** Adds any sample files that are missing (never overwrites the student's files). */
  async addSamples() {
    let n = 0;
    for (const [rel, content] of Object.entries(sampleFiles())) {
      const p = `${ROOT}/${rel}`;
      if (!(await engine.call('exists', p))) {
        await engine.call('write', p, content);
        n++;
      }
    }
    await this.refreshAll();
    await this.refresh(ROOT);
    this.toast('success', n ? `Added ${n} sample file${n === 1 ? '' : 's'}.` : 'You already have all the sample files.');
  }

  /** Asks the browser not to clear arr's files when the disk is nearly full. */
  async protectStorage() {
    try {
      if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
    } catch {
      /* not supported */
    }
    this.refreshStorage();
  }

  async refreshStorage() {
    try {
      const u = await engine.call('usage');
      const est = (await navigator.storage?.estimate?.()) ?? {};
      const persisted = (await navigator.storage?.persisted?.()) ?? false;
      this.storage = { ...u, used: est.usage ?? 0, quota: est.quota ?? 0, persisted };
    } catch {
      /* ignore */
    }
  }

  /** Saves every unsaved editor right away, then flushes files to storage. */
  async flushAll() {
    await Promise.all([...flushers].map((f) => f()));
    await engine.call('sync').catch(() => {});
    await localFolders.flush();
  }

  /* ---------------- folders on the computer ---------------- */

  async openLocalFolder() {
    try {
      const f = await localFolders.open();
      if (f) {
        this.expanded[f.mount] = true;
        await this.refresh(f.mount);
        this.toast('success', `Opened ${f.name} from your computer. Changes are saved straight to that folder.${f.skipped ? ` (${f.skipped} file(s) over 50 MB were left out.)` : ''}`);
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') this.toast('error', `Couldn't open the folder: ${e?.message ?? e}`);
    }
  }

  async reconnectLocal(f: (typeof localFolders.folders)[number]) {
    try {
      await localFolders.reconnect(f);
      this.expanded[f.mount] = true;
      await this.refresh(f.mount);
    } catch (e: any) {
      this.toast('error', String(e?.message ?? e));
    }
  }

  async closeLocal(f: (typeof localFolders.folders)[number]) {
    for (const t of [...this.tabs]) if (t.path.startsWith(f.mount + '/')) this.close(t.path);
    await localFolders.close(f);
  }

  /** Picks up files changed in the folder by other programs. */
  async checkLocalChanges() {
    if (!localFolders.folders.length || this.busy) return;
    if (await localFolders.fromDisk()) {
      for (const f of localFolders.folders) await this.refresh(f.mount);
      await this.refreshAll();
    }
  }

  async upload(files: File[], dir = ROOT) {
    for (const f of files) {
      await engine.call('write', `${dir}/${f.name}`, new Uint8Array(await f.arrayBuffer()));
    }
    this.expanded[dir] = true;
    await this.refresh(dir);
    this.toast('success', `Uploaded ${files.length === 1 ? files[0].name : `${files.length} files`} to ${relPath(dir)}.`);
  }

  async download(path: string) {
    const bytes: Uint8Array = await engine.call('read', path, true);
    const url = URL.createObjectURL(new Blob([bytes as BlobPart]));
    const a = document.createElement('a');
    a.href = url;
    a.download = baseName(path);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  saveSettings() {
    save('settings', this.settings);
  }

  toast(kind: Toast['kind'], text: string, action?: Toast['action']) {
    const id = ++this.toastId;
    this.toasts.push({ id, kind, text, action });
    if (this.toasts.length > 3) this.toasts.splice(0, this.toasts.length - 3);
    setTimeout(() => this.dismiss(id), action ? 9000 : kind === 'error' ? 8000 : 4500);
  }

  dismiss(id: number) {
    const i = this.toasts.findIndex((t) => t.id === id);
    if (i >= 0) this.toasts.splice(i, 1);
  }
}

export const closeListeners = new Set<(path: string) => void>();
/** Asks the Help panel to show an R help page. */
export const helpRequest = $state({ topic: '' });
/** Editors register here to scroll to the line where the debugger paused. */
export const debugRevealers = new Set<(path: string, line: number) => void>();
export const renameListeners = new Set<(from: string, to: string) => void>();

export const EMPTY_NOTEBOOK = JSON.stringify(
  {
    cells: [{ cell_type: 'code', id: 'cell1', metadata: {}, source: [], execution_count: null, outputs: [] }],
    metadata: { kernelspec: { name: 'ir', display_name: 'R (arr)', language: 'R' }, language_info: { name: 'R', file_extension: '.r', mimetype: 'text/x-r-source' } },
    nbformat: 4,
    nbformat_minor: 5,
  },
  null,
  1,
);

export const app = new AppState();
