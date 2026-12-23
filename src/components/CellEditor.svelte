<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { monaco, lint } from '../editor/setup';
  import { app } from '../state.svelte';

  let {
    model,
    language,
    onRun,
    onFocus,
    onEscape,
    debugLine = null,
    autofocus = false,
  }: {
    model: monaco.editor.ITextModel;
    language: 'r' | 'markdown' | 'sql';
    onRun: (how: 'stay' | 'next' | 'insert') => void;
    onFocus?: () => void;
    /** Esc: leave the editor (Jupyter's command mode). */
    onEscape?: () => void;
    /** Line where the debugger is paused in this cell, if any. */
    debugLine?: number | null;
    autofocus?: boolean;
  } = $props();

  let host: HTMLDivElement;
  let editor: monaco.editor.IStandaloneCodeEditor | undefined;
  let height = $state(40);
  let lintTimer: ReturnType<typeof setTimeout> | undefined;

  onMount(() => {
    editor = monaco.editor.create(host, {
      model,
      theme: app.settings.theme === 'dark' ? 'arr-dark' : 'arr-light',
      fontSize: app.fontSize,
      fontFamily: "'Cascadia Code', 'JetBrains Mono', Consolas, 'SF Mono', Menlo, monospace",
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      lineNumbers: language === 'r' ? 'on' : 'off',
      lineNumbersMinChars: 3,
      folding: false,
      glyphMargin: false,
      overviewRulerLanes: 0,
      hideCursorInOverviewRuler: true,
      renderLineHighlight: 'none',
      scrollbar: { vertical: 'hidden', alwaysConsumeMouseWheel: false, horizontalScrollbarSize: 6 },
      wordWrap: language === 'markdown' ? 'on' : 'off',
      tabSize: 2,
      automaticLayout: true,
      padding: { top: 8, bottom: 8 },
      quickSuggestions: language === 'r' ? { other: true, comments: false, strings: false } : false,
      fixedOverflowWidgets: true,
    });
    const update = () => (height = Math.max(40, editor!.getContentHeight()));
    editor.onDidContentSizeChange(update);
    update();
    // Actions (not addCommand): their shortcuts apply only to the editor that has focus.
    // addCommand shortcuts are global in Monaco, so with many cells the last one created would win.
    const NO_WIDGET = 'editorTextFocus && !suggestWidgetVisible && !parameterHintsVisible && !findWidgetVisible && !renameInputVisible';
    editor.addAction({ id: 'arr.run-next', label: 'Run cell and select below', keybindings: [monaco.KeyMod.Shift | monaco.KeyCode.Enter], run: () => onRun('next') });
    editor.addAction({ id: 'arr.run-stay', label: 'Run cell', keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter], run: () => onRun('stay') });
    editor.addAction({ id: 'arr.run-insert', label: 'Run cell and insert below', keybindings: [monaco.KeyMod.Alt | monaco.KeyCode.Enter], run: () => onRun('insert') });
    editor.onDidFocusEditorText(() => onFocus?.());
    // Esc leaves the cell (command mode), unless a suggestion list or other widget is open.
    editor.addAction({ id: 'arr.command-mode', label: 'Leave cell (command mode)', keybindings: [monaco.KeyCode.Escape], precondition: NO_WIDGET, keybindingContext: NO_WIDGET, run: () => onEscape?.() });
    editor.onDidChangeCursorPosition((e) => (app.cursor = { line: e.position.lineNumber, column: e.position.column }));
    if (language === 'r') {
      editor.onDidChangeModelContent(() => {
        clearTimeout(lintTimer);
        lintTimer = setTimeout(() => lint(model), 400);
      });
      lint(model);
    }
    if (autofocus) editor.focus();
  });

  $effect(() => {
    const size = app.fontSize;
    editor?.updateOptions({ fontSize: size });
  });

  let decorations: monaco.editor.IEditorDecorationsCollection | undefined;
  $effect(() => {
    const line = debugLine;
    if (!editor) return;
    decorations ??= editor.createDecorationsCollection();
    decorations.set(line ? [{ range: new monaco.Range(line, 1, line, 1), options: { isWholeLine: true, className: 'pc-debug-line' } }] : []);
  });

  onDestroy(() => {
    clearTimeout(lintTimer);
    editor?.dispose();
  });

  export function focus() {
    editor?.focus();
  }

  export function revealLine(line: number) {
    editor?.setPosition({ lineNumber: line, column: 1 });
    editor?.focus();
  }
</script>

<div class="cell-editor" bind:this={host} style="height:{height}px"></div>

<style>
  .cell-editor {
    width: 100%;
    border-radius: 6px;
    overflow: hidden;
  }
</style>
