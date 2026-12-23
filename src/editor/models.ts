// One Monaco model per open file, shared by every view of that file.
import { monaco, languageFor } from './setup';
import { engine } from '../r/client';

interface Entry {
  model: monaco.editor.ITextModel;
  savedVersion: number;
}

const models = new Map<string, Entry>();

export async function openModel(path: string): Promise<Entry> {
  let e = models.get(path);
  if (e) return e;
  const text: string = await engine.call('read', path);
  const uri = monaco.Uri.file(path);
  const model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(text, languageFor(path), uri);
  e = { model, savedVersion: model.getAlternativeVersionId() };
  models.set(path, e);
  return e;
}

export function getEntry(path: string) {
  return models.get(path);
}

export function disposeModel(path: string) {
  models.get(path)?.model.dispose();
  models.delete(path);
}

export function renameModel(from: string, to: string) {
  const e = models.get(from);
  if (!e) return;
  const text = e.model.getValue();
  e.model.dispose();
  models.delete(from);
  const model = monaco.editor.createModel(text, languageFor(to), monaco.Uri.file(to));
  models.set(to, { model, savedVersion: model.getAlternativeVersionId() });
}

/** Reloads a file changed on disk (e.g. by a script), if it has no unsaved edits. */
export async function reloadIfClean(path: string) {
  const e = models.get(path);
  if (!e || e.model.getAlternativeVersionId() !== e.savedVersion) return;
  let text: string;
  try {
    text = await engine.call('read', path);
  } catch {
    return;
  }
  if (text !== e.model.getValue()) {
    e.model.setValue(text);
    e.savedVersion = e.model.getAlternativeVersionId();
  }
}

/** Editors register here so the Problems panel can jump to a line. */
export const revealers = new Map<string, (line: number, column: number) => void>();

/** Notebooks register here so search results can jump to a cell (and a line in it). */
export const cellRevealers = new Map<string, (cell: number, line: number) => void>();
