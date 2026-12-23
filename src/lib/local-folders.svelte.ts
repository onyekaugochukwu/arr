// Folders on the student's computer, opened with Chrome/Edge's File System Access API.
// Their files are loaded into memory at /local/<name> (not into browser storage), and
// every change arr makes is written straight back to the real folder. Changes made
// outside arr (in Explorer, Excel…) are picked up when the window regains focus.
import { engine, mutationListeners } from '../r/client';

export const LOCAL = '/local';
const SKIP = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', '.ipynb_checkpoints', '.mypy_cache', '.pytest_cache', '.DS_Store']);
const MAX_FILE = 50 * 1024 * 1024;

export interface LocalFolder {
  name: string;
  mount: string;
  handle: FileSystemDirectoryHandle;
  status: 'connected' | 'needs-permission' | 'loading';
  skipped: number;
}

type Entry = { size: number; mtime: number };

export const supported = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

/* ---------- remember folders between visits (handles can be stored in IndexedDB) ---------- */
function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('arr-local-folders', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('handles');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function store(name: string, handle: FileSystemDirectoryHandle | null) {
  const d = await db();
  await new Promise<void>((resolve, reject) => {
    const tx = d.transaction('handles', 'readwrite');
    if (handle) tx.objectStore('handles').put(handle, name);
    else tx.objectStore('handles').delete(name);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
async function storedHandles(): Promise<[string, FileSystemDirectoryHandle][]> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction('handles', 'readonly');
    const os = tx.objectStore('handles');
    const keys = os.getAllKeys();
    const vals = os.getAll();
    tx.oncomplete = () => resolve((keys.result as string[]).map((k, i) => [k, vals.result[i]]));
    tx.onerror = () => reject(tx.error);
  });
}

/* ---------- state ---------- */
export class LocalFolders {
  folders = $state<LocalFolder[]>([]);
  /** Last state written to / read from disk: path -> size and mtime (arr's side) and disk lastModified. */
  private synced = new Map<string, Map<string, Entry & { disk: number }>>();
  private dirs = new Map<string, Set<string>>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private syncing = false;
  onChange: () => void = () => {};
  onError: (msg: string) => void = () => {};

  async restore() {
    if (!supported) return;
    try {
      for (const [name, handle] of await storedHandles()) {
        const f: LocalFolder = { name, mount: `${LOCAL}/${name}`, handle, status: 'needs-permission', skipped: 0 };
        this.folders.push(f);
        if ((await (handle as any).queryPermission?.({ mode: 'readwrite' })) === 'granted') await this.load(f);
      }
    } catch {
      /* IndexedDB unavailable */
    }
    this.onChange();
  }

  /** Asks the student to pick a folder (must be called from a click). */
  async open() {
    const handle: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({ mode: 'readwrite', id: 'arr' });
    const existing = this.folders.find((f) => f.name === handle.name);
    if (existing && (await existing.handle.isSameEntry(handle))) return this.reconnect(existing);
    let name = handle.name;
    for (let n = 2; this.folders.some((f) => f.name === name); n++) name = `${handle.name}-${n}`;
    const f: LocalFolder = { name, mount: `${LOCAL}/${name}`, handle, status: 'loading', skipped: 0 };
    this.folders.push(f);
    await store(name, handle);
    await this.load(this.folders[this.folders.length - 1]);
    return this.folders[this.folders.length - 1];
  }

  /** Re-asks for permission (after a restart); must be called from a click. */
  async reconnect(f: LocalFolder) {
    const p = await (f.handle as any).requestPermission?.({ mode: 'readwrite' });
    if (p !== 'granted') throw new Error('arr needs permission to read and save files in this folder.');
    await this.load(f);
    return f;
  }

  async close(f: LocalFolder) {
    await this.flush();
    await engine.call('remove', f.mount).catch(() => {});
    this.synced.delete(f.mount);
    this.dirs.delete(f.mount);
    this.folders.splice(this.folders.indexOf(f), 1);
    await store(f.name, null);
    this.onChange();
  }

  /** Copies the folder's files into arr's memory. */
  private async load(f: LocalFolder) {
    f.status = 'loading';
    f.skipped = 0;
    await engine.call('remove', f.mount).catch(() => {});
    await engine.call('mkdir', f.mount);
    const synced = new Map<string, Entry & { disk: number }>();
    const dirs = new Set<string>();
    const walk = async (dir: FileSystemDirectoryHandle, rel: string) => {
      for await (const [name, h] of (dir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
        if (SKIP.has(name)) continue;
        const r = rel ? `${rel}/${name}` : name;
        if (h.kind === 'directory') {
          dirs.add(r);
          await engine.call('mkdir', `${f.mount}/${r}`);
          await walk(h as FileSystemDirectoryHandle, r);
        } else {
          const file = await (h as FileSystemFileHandle).getFile();
          if (file.size > MAX_FILE) {
            f.skipped++;
            continue;
          }
          const mtime: number = await engine.call('localWrite', `${f.mount}/${r}`, new Uint8Array(await file.arrayBuffer()));
          synced.set(r, { size: file.size, mtime, disk: file.lastModified });
        }
      }
    };
    try {
      await walk(f.handle, '');
      this.synced.set(f.mount, synced);
      this.dirs.set(f.mount, dirs);
      f.status = 'connected';
    } catch (e: any) {
      f.status = 'needs-permission';
      this.onError(`Couldn't read ${f.name}: ${e?.message ?? e}`);
    }
    this.onChange();
  }

  owns(path: string) {
    return this.folders.find((f) => path === f.mount || path.startsWith(f.mount + '/'));
  }

  /** Called after anything that may have changed files: writes changes back to disk soon. */
  schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 300);
  }

  async flush() {
    clearTimeout(this.timer);
    if (this.syncing) return this.schedule();
    this.syncing = true;
    try {
      for (const f of this.folders) if (f.status === 'connected') await this.toDisk(f);
    } finally {
      this.syncing = false;
    }
  }

  private async dirHandle(f: LocalFolder, rel: string, create: boolean) {
    let h = f.handle;
    for (const part of rel.split('/').filter(Boolean)) h = await h.getDirectoryHandle(part, { create });
    return h;
  }

  /** Writes arr's changes (new, changed, deleted files and folders) to the real folder. */
  private async toDisk(f: LocalFolder) {
    const before = this.synced.get(f.mount) ?? new Map();
    const beforeDirs = this.dirs.get(f.mount) ?? new Set();
    const now: { path: string; dir: boolean; size: number; mtime: number }[] = await engine.call('scan', f.mount);
    const files = new Map<string, Entry>();
    const dirs = new Set<string>();
    for (const e of now) {
      const rel = e.path.slice(f.mount.length + 1);
      if (e.dir) dirs.add(rel);
      else files.set(rel, e);
    }
    try {
      for (const d of [...dirs].sort()) if (!beforeDirs.has(d)) await this.dirHandle(f, d, true);
      for (const [rel, e] of files) {
        const old = before.get(rel);
        if (old && old.mtime === e.mtime && old.size === e.size) continue;
        const bytes: Uint8Array = await engine.call('read', `${f.mount}/${rel}`, true);
        const parent = await this.dirHandle(f, rel.slice(0, Math.max(0, rel.lastIndexOf('/'))), true);
        const fh = await parent.getFileHandle(rel.slice(rel.lastIndexOf('/') + 1), { create: true });
        const w = await fh.createWritable();
        await w.write(bytes as BlobPart);
        await w.close();
        before.set(rel, { ...e, disk: (await fh.getFile()).lastModified });
      }
      for (const rel of [...before.keys()]) {
        if (files.has(rel)) continue;
        const parent = await this.dirHandle(f, rel.slice(0, Math.max(0, rel.lastIndexOf('/'))), false).catch(() => null);
        await parent?.removeEntry(rel.slice(rel.lastIndexOf('/') + 1)).catch(() => {});
        before.delete(rel);
      }
      for (const d of [...beforeDirs].sort().reverse()) {
        if (dirs.has(d)) continue;
        const parent = await this.dirHandle(f, d.slice(0, Math.max(0, d.lastIndexOf('/'))), false).catch(() => null);
        await parent?.removeEntry(d.slice(d.lastIndexOf('/') + 1), { recursive: true }).catch(() => {});
      }
      this.synced.set(f.mount, before);
      this.dirs.set(f.mount, dirs);
    } catch (e: any) {
      this.onError(`Couldn't save to ${f.name} on your computer: ${e?.message ?? e}`);
    }
  }

  /** Picks up files changed outside arr. Returns true if anything changed. */
  async fromDisk(): Promise<boolean> {
    let changed = false;
    for (const f of this.folders) {
      if (f.status !== 'connected') continue;
      await this.flush();
      const synced = this.synced.get(f.mount) ?? new Map();
      const dirs = this.dirs.get(f.mount) ?? new Set();
      const seen = new Set<string>();
      const walk = async (dir: FileSystemDirectoryHandle, rel: string) => {
        for await (const [name, h] of (dir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
          if (SKIP.has(name)) continue;
          const r = rel ? `${rel}/${name}` : name;
          if (h.kind === 'directory') {
            if (!dirs.has(r)) {
              dirs.add(r);
              await engine.call('mkdir', `${f.mount}/${r}`);
              changed = true;
            }
            await walk(h as FileSystemDirectoryHandle, r);
            continue;
          }
          seen.add(r);
          const file = await (h as FileSystemFileHandle).getFile();
          const old = synced.get(r);
          if (old && old.disk === file.lastModified && old.size === file.size) continue;
          if (file.size > MAX_FILE) continue;
          const mtime: number = await engine.call('localWrite', `${f.mount}/${r}`, new Uint8Array(await file.arrayBuffer()));
          synced.set(r, { size: file.size, mtime, disk: file.lastModified });
          changed = true;
        }
      };
      try {
        await walk(f.handle, '');
      } catch {
        f.status = 'needs-permission';
        continue;
      }
      for (const r of [...synced.keys()]) {
        if (seen.has(r)) continue;
        await engine.call('remove', `${f.mount}/${r}`).catch(() => {});
        synced.delete(r);
        changed = true;
      }
    }
    return changed;
  }
}

export const localFolders = new LocalFolders();
mutationListeners.add((_method, path) => {
  if (typeof path === 'string' && localFolders.owns(path)) localFolders.schedule();
});
