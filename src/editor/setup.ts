// Monaco (VS Code's editor) set up for arr: themes matching dbify and arr, and
// IntelliSense from R itself (R's own completion engine, help pages and parser).
import * as monaco from './monaco';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker&inline';
import { engine } from '../r/client';

export { monaco };

(self as any).MonacoEnvironment = { getWorker: () => new EditorWorker() };

monaco.editor.defineTheme('arr-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'keyword', foreground: 'c792ea', fontStyle: 'bold' },
    { token: 'string', foreground: 'c3e88d' },
    { token: 'number', foreground: 'f78c6c' },
    { token: 'comment', foreground: '6b7689', fontStyle: 'italic' },
    { token: 'type', foreground: 'ffcb6b' },
    { token: 'delimiter', foreground: '89ddff' },
  ],
  colors: {
    'editor.background': '#1b1f27',
    'editor.lineHighlightBackground': '#222733',
    'editor.selectionBackground': '#2f4a73',
    'editorCursor.foreground': '#4f9cf7',
    'editorLineNumber.foreground': '#4b5466',
    'editorLineNumber.activeForeground': '#a3abba',
    'editorWidget.background': '#20242d',
    'editorSuggestWidget.background': '#20242d',
    'editorSuggestWidget.selectedBackground': '#2f4a73',
    'editorHoverWidget.background': '#20242d',
    'editorGutter.background': '#1b1f27',
  },
});
monaco.editor.defineTheme('arr-light', {
  base: 'vs',
  inherit: true,
  rules: [
    { token: 'keyword', foreground: '7c3aed', fontStyle: 'bold' },
    { token: 'string', foreground: '15803d' },
    { token: 'number', foreground: 'c2410c' },
    { token: 'comment', foreground: '8a94a6', fontStyle: 'italic' },
  ],
  colors: { 'editor.background': '#ffffff', 'editor.lineHighlightBackground': '#f3f6fb', 'editorCursor.foreground': '#2f7fe0' },
});

/** Notebook cells use URIs like cell:/workspace/x.ipynb?id; scripts use file:///workspace/x.R. */
function context(model: monaco.editor.ITextModel): { path?: string; nb?: string } {
  const u = model.uri;
  return u.scheme === 'cell' ? { nb: u.path } : { path: u.path };
}

/** Set by the app: IntelliSense pauses while R is running code. */
export const editorState = { busy: false };

const LANG = 'r';
const KIND: Record<string, monaco.languages.CompletionItemKind> = {
  function: monaco.languages.CompletionItemKind.Function,
  variable: monaco.languages.CompletionItemKind.Variable,
  argument: monaco.languages.CompletionItemKind.Property,
  package: monaco.languages.CompletionItemKind.Module,
  word: monaco.languages.CompletionItemKind.Text,
};

/** The name (with any pkg:: prefix) under or just before the cursor. */
function nameAt(model: monaco.editor.ITextModel, position: monaco.Position): string | null {
  const line = model.getLineContent(position.lineNumber);
  const re = /[A-Za-z.][A-Za-z0-9._]*(?:::?[A-Za-z.][A-Za-z0-9._]*)?/g;
  for (const m of line.matchAll(re)) {
    const start = m.index! + 1;
    if (position.column >= start && position.column <= start + m[0].length) return m[0];
  }
  return null;
}

/** The function whose brackets the cursor is inside, and which argument it's on. */
function callAt(model: monaco.editor.ITextModel, position: monaco.Position): { name: string; arg: number } | null {
  const text = model.getValueInRange(new monaco.Range(Math.max(1, position.lineNumber - 20), 1, position.lineNumber, position.column));
  let depth = 0;
  let arg = 0;
  let quote: string | null = null;
  for (let i = text.length - 1; i >= 0; i--) {
    const ch = text[i]!;
    if (quote) {
      if (ch === quote && text[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ')' || ch === ']' || ch === '}') depth++;
    else if (ch === '(' || ch === '[' || ch === '{') {
      if (depth === 0) {
        if (ch !== '(') return null;
        const m = /([A-Za-z.][A-Za-z0-9._]*(?:::?[A-Za-z.][A-Za-z0-9._]*)?)\s*$/.exec(text.slice(0, i));
        return m ? { name: m[1]!, arg } : null;
      }
      depth--;
    } else if (ch === ',' && depth === 0) arg++;
  }
  return null;
}

monaco.languages.registerCompletionItemProvider(LANG, {
  triggerCharacters: ['$', '@', ':', '"', "'", '/'],
  async provideCompletionItems(model, position) {
    if (editorState.busy) return { suggestions: [] };
    const line = model.getLineContent(position.lineNumber);
    let found: { token: string; items: string[]; kinds: string[] };
    try {
      found = await engine.call('complete', line, position.column - 1);
    } catch {
      return { suggestions: [] };
    }
    const start = position.column - found.token.length;
    const range = new monaco.Range(position.lineNumber, Math.max(1, start), position.lineNumber, position.column);
    return {
      suggestions: found.items.map((label, i) => {
        // R completes "data$" style tokens with the prefix included; insert just the new part.
        const kind = found.kinds[i] ?? 'word';
        return {
          label,
          kind: KIND[kind] ?? monaco.languages.CompletionItemKind.Text,
          insertText: label.endsWith('=') ? label.slice(0, -1) + ' = ' : label,
          range,
          sortText: String(i).padStart(4, '0'),
          detail: kind === 'argument' ? 'argument' : kind === 'package' ? 'package' : undefined,
        } as monaco.languages.CompletionItem;
      }),
    };
  },
  async resolveCompletionItem(item) {
    if (editorState.busy || item.kind !== monaco.languages.CompletionItemKind.Function) return item;
    try {
      const s = await engine.call('signature', String(item.label), '');
      if (s.kind === 'function') {
        item.detail = `${s.name}(${s.params.join(', ')})`;
        if (s.title || s.description) item.documentation = { value: `**${s.title ?? ''}**${s.package ? ` _{${s.package}}_` : ''}\n\n${s.description ?? ''}` };
      }
    } catch {
      /* no help */
    }
    return item;
  },
});

monaco.languages.registerHoverProvider(LANG, {
  async provideHover(model, position) {
    if (editorState.busy) return null;
    const name = nameAt(model, position);
    if (!name) return null;
    const { nb } = context(model);
    let s: any;
    try {
      s = await engine.call('signature', name, nb ?? '');
    } catch {
      return null;
    }
    if (!s?.kind) return null;
    if (s.kind === 'value') return { contents: [{ value: '```text\n' + s.text + '\n```' }] };
    const contents: monaco.IMarkdownString[] = [{ value: '```r\n' + `${s.name}(${s.params.join(', ')})` + '\n```' }];
    if (s.title) contents.push({ value: `**${s.title}**${s.package && s.package !== 'R_GlobalEnv' ? ` _{${s.package}}_` : ''}` });
    if (s.description) contents.push({ value: s.description });
    contents.push({ value: `_Full help: press F1 on the name, or run \`?${s.name}\`_` });
    return { contents };
  },
});

monaco.languages.registerSignatureHelpProvider(LANG, {
  signatureHelpTriggerCharacters: ['(', ','],
  signatureHelpRetriggerCharacters: [','],
  async provideSignatureHelp(model, position) {
    if (editorState.busy) return null;
    const call = callAt(model, position);
    if (!call) return null;
    const { nb } = context(model);
    let s: any;
    try {
      s = await engine.call('signature', call.name, nb ?? '');
    } catch {
      return null;
    }
    if (s?.kind !== 'function') return null;
    return {
      value: {
        signatures: [{ label: `${s.name}(${s.params.join(', ')})`, parameters: s.params.map((p: string) => ({ label: p })), documentation: s.title ? { value: `**${s.title}**\n\n${s.description ?? ''}` } : undefined }],
        activeSignature: 0,
        activeParameter: Math.min(call.arg, Math.max(0, s.params.length - 1)),
      },
      dispose() {},
    };
  },
});

/** Opens a file in arr when "Go to definition" points at another workspace file. */
export const navigation: { open: (path: string, line: number, col: number) => void; notify?: (text: string) => void; help?: (topic: string) => void } = { open: () => {} };

const defineRe = (name: string) => new RegExp(`^\\s*(\`?${name.replace(/\./g, '\\.')}\`?)\\s*(<-|=|<<-)`, 'm');

/** Go to definition: where a name is assigned in this file (or cell). */
monaco.languages.registerDefinitionProvider(LANG, {
  provideDefinition(model, position) {
    const name = nameAt(model, position);
    if (!name || name.includes(':')) return null;
    const text = model.getValue();
    const m = defineRe(name).exec(text);
    if (!m) return null;
    const before = text.slice(0, m.index + m[0].indexOf(m[1]!));
    const line = before.split('\n').length;
    const col = before.length - before.lastIndexOf('\n');
    return { uri: model.uri, range: new monaco.Range(line, col, line, col + name.length) };
  },
});

/** F1 on a name opens its help page in the Help panel. */
export function helpForCursor(editor: monaco.editor.ICodeEditor) {
  const model = editor.getModel();
  const pos = editor.getPosition();
  if (!model || !pos) return;
  const name = nameAt(model, pos);
  if (name) navigation.help?.(name);
}

/** F2: rename a variable or function everywhere in this file (outside strings and comments). */
monaco.languages.registerRenameProvider(LANG, {
  provideRenameEdits(model, position, newName) {
    const name = nameAt(model, position);
    if (!name || name.includes(':')) return { edits: [], rejectReason: 'Put the cursor on a variable or function name.' };
    if (!/^[A-Za-z.][A-Za-z0-9._]*$/.test(newName)) return { edits: [], rejectReason: `${newName} isn't a valid R name.` };
    const edits: monaco.languages.IWorkspaceTextEdit[] = [];
    const versionId = model.getVersionId();
    for (let ln = 1; ln <= model.getLineCount(); ln++) {
      const line = model.getLineContent(ln);
      // Blank out strings and comments so names inside them stay as they are.
      const code = line.replace(/(["'])(?:\\.|(?!\1).)*\1/g, (s) => ' '.repeat(s.length)).replace(/#.*$/, (s) => ' '.repeat(s.length));
      const re = new RegExp(`(?<![A-Za-z0-9._$@])${name.replace(/\./g, '\\.')}(?![A-Za-z0-9._])`, 'g');
      for (const m of code.matchAll(re)) {
        edits.push({ resource: model.uri, versionId, textEdit: { range: new monaco.Range(ln, m.index! + 1, ln, m.index! + 1 + name.length), text: newName } });
      }
    }
    return { edits };
  },
});

export interface Problem {
  line: number;
  column: number;
  code: string;
  message: string;
  severity: 'error' | 'warning';
}

/** Underlines syntax errors, found by R's own parser, with a plain-English explanation. */
export async function lint(model: monaco.editor.ITextModel): Promise<Problem[]> {
  if (model.getLanguageId() !== LANG || editorState.busy) return [];
  let found: { line: number; col: number; message: string; hint?: string }[] = [];
  try {
    // Notebook magics (%%time) aren't R.
    const text = model.uri.scheme === 'cell' ? model.getValue().replace(/^\s*%%.*$/gm, '') : model.getValue();
    found = await engine.call('checkSyntax', text);
  } catch {
    return [];
  }
  const markers: monaco.editor.IMarkerData[] = found.map((d) => ({
    startLineNumber: d.line,
    startColumn: Math.max(1, d.col),
    endLineNumber: d.line,
    endColumn: Math.max(2, d.col + 1),
    message: d.hint ? `${d.message}\n\n${d.hint.replace(/`/g, '')}` : d.message,
    code: 'syntax',
    source: 'R',
    severity: monaco.MarkerSeverity.Error,
  }));
  monaco.editor.setModelMarkers(model, 'r', markers);
  return markers.map((m) => ({ line: m.startLineNumber, column: m.startColumn, code: 'syntax', message: m.message, severity: 'error' }));
}

/** Tidies R code with the styler package (installed the first time). */
export async function formatR(code: string): Promise<string> {
  const r = await engine.call('format', code);
  if (r.error) throw new Error(r.error);
  return r.text;
}

monaco.languages.registerDocumentFormattingEditProvider(LANG, {
  async provideDocumentFormattingEdits(model) {
    try {
      const text = await formatR(model.getValue());
      return [{ range: model.getFullModelRange(), text }];
    } catch (e: any) {
      navigation.notify?.(e?.message ?? String(e));
      return [];
    }
  },
});

export function languageFor(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return ({ r: 'r', rprofile: 'r', md: 'markdown', rmd: 'markdown', qmd: 'markdown', cfg: 'ini', ini: 'ini', toml: 'ini', sh: 'shell', yml: 'yaml', yaml: 'yaml', sql: 'sql' } as Record<string, string>)[ext] ?? 'plaintext';
}
