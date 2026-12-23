// arr's terminal: the R console, plus a small shell implemented in TypeScript. R runs in
// the browser, so there's no real operating-system shell; this one provides the commands
// an R course needs, working on the files in /workspace.
import type { Terminal } from '@xterm/xterm';
import { engine } from '../r/client';
import { app, ROOT, dirName } from '../state.svelte';

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
};

const HELP = `${C.bold}arr terminal${C.reset}  ${C.dim}(R runs in your browser, so these are the commands available)${C.reset}

  ${C.cyan}R${C.reset}                       the R console           ${C.cyan}Rscript${C.reset} file.R [args]  run a script
  ${C.cyan}Rscript -e${C.reset} "code"       run a line of R         ${C.cyan}shiny${C.reset} app.R              open a Shiny app
  ${C.cyan}install${C.reset} name …          install CRAN packages   ${C.cyan}packages${C.reset}                 installed packages

  ${C.cyan}ls${C.reset} [-a] [path]   ${C.cyan}cd${C.reset} path   ${C.cyan}pwd${C.reset}   ${C.cyan}cat${C.reset} file   ${C.cyan}head${C.reset}/${C.cyan}tail${C.reset} [-n N] file   ${C.cyan}wc${C.reset} [-l] file
  ${C.cyan}mkdir${C.reset} [-p] dir   ${C.cyan}touch${C.reset} file   ${C.cyan}rm${C.reset} [-r] path   ${C.cyan}cp${C.reset} from to   ${C.cyan}mv${C.reset} from to
  ${C.cyan}echo${C.reset} text   ${C.cyan}grep${C.reset} [-i] text [file]   ${C.cyan}open${C.reset} file   ${C.cyan}clear${C.reset}   ${C.cyan}history${C.reset}

  Redirect output with ${C.cyan}>${C.reset} or ${C.cyan}>>${C.reset}, and pipe into head, tail, grep or wc with ${C.cyan}|${C.reset}.
  ${C.yellow}Ctrl+C${C.reset} stops a running program. ↑/↓ recall earlier commands, Tab completes file names.
`;

type Mode = 'prompt' | 'running' | 'repl';

interface Ctx {
  out: (s: string) => void;
  err: (s: string) => void;
  stdin?: string;
}

export class Shell {
  cwd = ROOT;
  private mode: Mode = 'prompt';
  private line = '';
  private pos = 0;
  private history: string[] = [];
  private histIdx = -1;
  private pendingInput: { id: number } | null = null;
  private replPrompt = '> ';
  private replRunning = false;
  /** When set, R's output is collected here (for > and |). */
  private capture: string[] | null = null;

  constructor(private term: Terminal) {
    try {
      this.history = JSON.parse(localStorage.getItem('arr:history') ?? '[]');
    } catch {}
    term.onData((d) => this.onData(d));
    engine.on((e) => {
      if (e.event === 'stream' && e.data.target === 'term') {
        if (e.data.name === 'stdout' && this.capture) this.capture.push(e.data.text);
        else this.write(e.data.name === 'stderr' ? C.red + e.data.text + C.reset : e.data.text);
      } else if (e.event === 'input' && e.data.target === 'term') {
        this.pendingInput = { id: e.data.id };
        this.line = '';
        this.pos = 0;
        this.term.write('\x1b[s'); // remember where typed input starts
      } else if (e.event === 'display' && e.data.target === 'term') {
        if (e.data.data['image/png']) {
          // Pictures are ready a moment after R returns: put the note above the prompt.
          const idle = this.mode !== 'running' && !this.replRunning && !this.pendingInput;
          if (idle) this.term.write('\r\x1b[2K');
          this.write(`${C.dim}[plot shown in the Plots window]${C.reset}\r\n`);
          if (idle) this.redraw();
        }
        figureListeners.forEach((fn) => fn(e.data.data));
      }
    });
  }

  /** Everything in the terminal's scrollback, as plain text (used by tests). */
  text() {
    const b = this.term.buffer.active;
    const out: string[] = [];
    for (let i = 0; i < b.length; i++) out.push(b.getLine(i)?.translateToString(true) ?? '');
    return out.join('\n').trimEnd();
  }

  start() {
    // Students start in the R console, like RStudio; q() switches to the file shell.
    this.write(`${C.bold}${C.blue}R${C.reset} console. Type R code here. ${C.dim}?name opens help · q() switches to the file shell (ls, Rscript…)${C.reset}\r\n`);
    this.mode = 'repl';
    this.prompt();
  }

  /* ---------------- output ---------------- */

  write(s: string) {
    this.term.write(s.replace(/\r?\n/g, '\r\n'));
  }

  private promptText() {
    if (this.mode === 'repl') return this.replPrompt;
    const where = this.cwd === ROOT ? '~' : this.cwd.startsWith(ROOT + '/') ? '~' + this.cwd.slice(ROOT.length) : this.cwd;
    return `${C.green}${C.bold}arr${C.reset}:${C.blue}${C.bold}${where}${C.reset}$ `;
  }

  private visibleLength(s: string) {
    return s.replace(/\x1b\[[0-9;]*m/g, '').length;
  }

  private prompt() {
    this.line = '';
    this.pos = 0;
    this.histIdx = -1;
    // Output that didn't end its line (cat("55")) would otherwise run into the prompt.
    const buf = this.term.buffer.active;
    const atLineStart = buf.cursorX === 0;
    this.term.write((atLineStart ? '' : '\r\n') + this.promptText());
  }

  private redraw(promptText = this.pendingInput ? '' : this.promptText()) {
    if (this.pendingInput) {
      // While a program waits for input, only redraw what the user typed.
      this.term.write('\x1b[u\x1b[K' + this.line);
    } else {
      this.term.write('\r\x1b[2K' + promptText + this.line);
    }
    const back = this.line.length - this.pos;
    if (back > 0) this.term.write(`\x1b[${back}D`);
  }

  /* ---------------- keyboard ---------------- */

  private onData(data: string) {
    if (data === '\x03') return this.ctrlC();
    if (this.mode === 'running' && !this.pendingInput) return; // typing while a program runs is ignored
    if (this.replRunning && !this.pendingInput) return;
    if (data === '\x04') return this.ctrlD();
    if (data === '\x0c') {
      this.term.clear();
      return;
    }
    if (data.length > 1 && !data.startsWith('\x1b')) {
      // Paste: run each complete line.
      const parts = data.replace(/\r\n?/g, '\n').split('\n');
      parts.forEach((p, i) => {
        this.insert(p);
        if (i < parts.length - 1) this.enter();
      });
      return;
    }
    switch (data) {
      case '\r':
        return this.enter();
      case '\x7f':
      case '\b':
        if (this.pos > 0) {
          this.line = this.line.slice(0, this.pos - 1) + this.line.slice(this.pos);
          this.pos--;
          this.redraw();
        }
        return;
      case '\x1b[3~':
        if (this.pos < this.line.length) {
          this.line = this.line.slice(0, this.pos) + this.line.slice(this.pos + 1);
          this.redraw();
        }
        return;
      case '\x1b[D':
        if (this.pos > 0) (this.pos--, this.term.write(data));
        return;
      case '\x1b[C':
        if (this.pos < this.line.length) (this.pos++, this.term.write(data));
        return;
      case '\x1b[H':
      case '\x01':
        this.pos = 0;
        return this.redraw();
      case '\x1b[F':
      case '\x05':
        this.pos = this.line.length;
        return this.redraw();
      case '\x1b[A':
        return this.historyStep(1);
      case '\x1b[B':
        return this.historyStep(-1);
      case '\t':
        return void this.complete();
    }
    if (data >= ' ' || data.length > 1) {
      if (data.startsWith('\x1b')) return;
      this.insert(data);
    }
  }

  private insert(s: string) {
    if (!s) return;
    this.line = this.line.slice(0, this.pos) + s + this.line.slice(this.pos);
    this.pos += s.length;
    if (this.pos === this.line.length && !this.pendingInput) this.term.write(s);
    else this.redraw();
  }

  private historyStep(dir: 1 | -1) {
    if (this.pendingInput || !this.history.length) return;
    this.histIdx = Math.max(-1, Math.min(this.history.length - 1, this.histIdx + dir));
    this.line = this.histIdx === -1 ? '' : this.history[this.history.length - 1 - this.histIdx];
    this.pos = this.line.length;
    this.redraw();
  }

  private async ctrlC() {
    if (this.pendingInput || this.mode === 'running' || this.replRunning) {
      this.write('^C\r\n');
      const how = await engine.stop();
      if (how === 'restarted') {
        this.write(`${C.yellow}R was restarted to stop the program (variables were cleared; your files are safe).${C.reset}\r\n`);
        this.pendingInput = null;
        this.replRunning = false;
        if (this.mode === 'repl') this.leaveRepl();
        this.mode = 'prompt';
        this.prompt();
      }
      return;
    }
    this.write('^C\r\n');
    this.replPrompt = '> ';
    this.prompt();
  }

  private ctrlD() {
    if (this.pendingInput) {
      const { id } = this.pendingInput;
      this.pendingInput = null;
      this.write('\r\n');
      engine.sendInput(id, null);
      return;
    }
    if (this.mode === 'repl' && !this.line) {
      this.write('\r\n');
      this.leaveRepl();
      this.prompt();
    }
  }

  private enter() {
    const text = this.line;
    if (this.pendingInput) {
      const { id } = this.pendingInput;
      this.pendingInput = null;
      this.write('\r\n');
      engine.sendInput(id, text);
      this.line = '';
      this.pos = 0;
      return;
    }
    this.write('\r\n');
    if (this.mode === 'repl') return void this.replLine(text);
    if (text.trim()) {
      if (this.history[this.history.length - 1] !== text) this.history.push(text);
      if (this.history.length > 200) this.history.shift();
      try {
        localStorage.setItem('arr:history', JSON.stringify(this.history));
      } catch {}
    }
    void this.execute(text);
  }

  /* ---------------- REPL ---------------- */

  private async replLine(text: string) {
    // q() / quit() leave the console here: R's own q() would ask to save and then stop R.
    if (this.replPrompt === '> ' && /^\s*(q|quit)\s*\(\s*(save\s*=\s*"(no|yes|ask)"\s*)?\)\s*;?\s*$/.test(text)) {
      this.leaveRepl();
      return this.prompt();
    }
    this.replRunning = true;
    let r: string;
    try {
      r = await engine.call('replPush', text);
    } catch {
      r = 'done';
    }
    this.replRunning = false;
    if (r === 'exit') {
      this.leaveRepl();
      return this.prompt();
    }
    this.replPrompt = r === 'more' ? '+ ' : '> ';
    this.prompt();
  }

  private leaveRepl() {
    this.mode = 'prompt';
    this.replPrompt = '> ';
    this.write(`${C.dim}Left the R console (your variables are kept). Type R to go back.${C.reset}\r\n`);
  }

  /** Opens the R console. */
  enterRepl() {
    this.mode = 'repl';
    this.replPrompt = '> ';
  }

  /** Shows code sent from the editor (Ctrl+Enter) as if typed at the console. */
  echo(code: string) {
    this.term.write('\r\x1b[2K');
    code.split('\n').forEach((line, i) => this.write(`${C.dim}${i ? '+ ' : '> '}${C.reset}${line}\n`));
  }

  /** Draws the prompt again after output from the editor. */
  reprompt() {
    if (this.pendingInput) return;
    if (this.mode === 'running') return;
    this.prompt();
  }

  /* ---------------- running commands ---------------- */

  /** Runs a command as if typed (used by the editor's Run button). */
  async run(command: string) {
    if (this.mode === 'repl' && !this.replRunning && !this.pendingInput) {
      // From the console: run it, then come back to the console.
      this.term.write('\r\x1b[2K' + `${C.dim}$ ${command}${C.reset}\r\n`);
      this.mode = 'running';
      try {
        for (const part of splitTop(command.trim(), '&&')) if ((await this.pipeline(part)) !== 0) break;
      } catch (e: any) {
        this.write(`${C.red}${e?.message ?? e}${C.reset}\r\n`);
      }
      if (this.mode === 'running') this.mode = 'repl';
      this.prompt();
      return;
    }
    if (this.mode !== 'prompt' || this.pendingInput) {
      app.toast('info', 'Wait for the current program to finish, or press Ctrl+C in the terminal.');
      return;
    }
    this.term.write('\r\x1b[2K' + this.promptText() + command + '\r\n');
    this.history.push(command);
    await this.execute(command);
  }

  private async execute(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return this.prompt();
    this.mode = 'running';
    try {
      for (const part of splitTop(trimmed, '&&')) {
        const code = await this.pipeline(part);
        if (code !== 0) break;
      }
    } catch (e: any) {
      this.write(`${C.red}${e?.message ?? e}${C.reset}\r\n`);
    }
    if (this.mode === 'running') this.mode = 'prompt';
    if (this.mode === 'prompt') this.prompt();
    else if (this.mode === 'repl') this.prompt();
  }

  private async pipeline(text: string): Promise<number> {
    const stages = splitTop(text, '|');
    // Output redirection on the last stage.
    let last = stages[stages.length - 1];
    let redirect: { path: string; append: boolean } | null = null;
    const m = /^(.*?)\s*(>>?)\s*(\S+)\s*$/.exec(last);
    if (m && !/^\s*Rscript\s+-e/.test(last)) {
      last = m[1];
      redirect = { path: this.resolve(unquote(m[3])), append: m[2] === '>>' };
      stages[stages.length - 1] = last;
    }
    let stdin: string | undefined;
    let code = 0;
    for (let i = 0; i < stages.length; i++) {
      const isLast = i === stages.length - 1;
      const collect = !isLast || !!redirect;
      const buf: string[] = [];
      const ctx: Ctx = {
        out: (s) => (collect ? buf.push(s) : this.write(s)),
        err: (s) => this.write(C.red + s + C.reset),
        stdin,
      };
      if (collect) this.capture = buf;
      try {
        code = await this.command(tokenize(stages[i]), ctx);
      } finally {
        this.capture = null;
      }
      stdin = buf.join('');
      if (code !== 0 && !isLast) break;
    }
    if (redirect) {
      let content = stdin ?? '';
      if (redirect.append && (await engine.call('exists', redirect.path))) content = (await engine.call('read', redirect.path)) + content;
      await engine.call('write', redirect.path, content);
      await app.refresh(dirName(redirect.path));
    }
    return code;
  }

  resolve(p: string): string {
    if (!p || p === '~') return ROOT;
    let full = p.startsWith('/') ? p : p.startsWith('~/') ? ROOT + p.slice(1) : `${this.cwd}/${p}`;
    const parts: string[] = [];
    for (const seg of full.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    }
    full = '/' + parts.join('/');
    return full;
  }

  private async readText(path: string, ctx: Ctx): Promise<string | null> {
    const full = this.resolve(path);
    if (!(await engine.call('exists', full))) {
      ctx.err(`${path}: No such file or directory\n`);
      return null;
    }
    if (await engine.call('isDir', full)) {
      ctx.err(`${path}: Is a directory\n`);
      return null;
    }
    return engine.call('read', full);
  }

  private async command(argv: string[], ctx: Ctx): Promise<number> {
    if (!argv.length) return 0;
    const [cmd, ...args] = argv;
    const flags = new Set(args.filter((a) => /^-[a-zA-Z]+$/.test(a)).flatMap((a) => [...a.slice(1)]));
    const plain = args.filter((a) => !/^-[a-zA-Z]+$/.test(a));
    switch (cmd) {
      case 'help':
        ctx.out(HELP);
        return 0;
      case 'clear':
      case 'cls':
        this.term.clear();
        return 0;
      case 'pwd':
        ctx.out(this.cwd + '\n');
        return 0;
      case 'cd': {
        const target = this.resolve(plain[0] ?? '~');
        if (!target.startsWith(ROOT) && !target.startsWith('/local/')) {
          ctx.err(`cd: you can only use folders inside your workspace (~) or folders opened from your computer (/local)\n`);
          return 1;
        }
        if (!(await engine.call('isDir', target))) {
          ctx.err(`cd: ${plain[0]}: No such directory\n`);
          return 1;
        }
        this.cwd = target;
        await engine.call('chdir', target);
        return 0;
      }
      case 'ls':
      case 'dir': {
        const targets = plain.length ? plain : ['.'];
        for (const t of targets) {
          const full = this.resolve(t);
          if (!(await engine.call('exists', full))) {
            ctx.err(`ls: ${t}: No such file or directory\n`);
            return 1;
          }
          if (!(await engine.call('isDir', full))) {
            ctx.out(t + '\n');
            continue;
          }
          const items: { name: string; dir: boolean; size: number }[] = await engine.call('list', full);
          const shown = items.filter((i) => flags.has('a') || !i.name.startsWith('.')).sort((a, b) => a.name.localeCompare(b.name));
          if (targets.length > 1) ctx.out(`${t}:\n`);
          if (flags.has('l')) {
            for (const i of shown) ctx.out(`${i.dir ? 'd' : '-'} ${String(i.size).padStart(9)}  ${i.dir ? C.blue + C.bold + i.name + C.reset + '/' : i.name}\n`);
          } else if (shown.length) {
            ctx.out(shown.map((i) => (i.dir ? `${C.blue}${C.bold}${i.name}${C.reset}/` : i.name)).join('  ') + '\n');
          }
        }
        return 0;
      }
      case 'cat': {
        if (!plain.length && ctx.stdin !== undefined) {
          ctx.out(ctx.stdin);
          return 0;
        }
        for (const f of plain) {
          const t = await this.readText(f, ctx);
          if (t === null) return 1;
          ctx.out(t.endsWith('\n') || !t ? t : t + '\n');
        }
        return 0;
      }
      case 'head':
      case 'tail': {
        const nIdx = args.indexOf('-n');
        const n = nIdx >= 0 ? parseInt(args[nIdx + 1], 10) || 10 : /^-\d+$/.test(args[0] ?? '') ? parseInt(args[0].slice(1), 10) : 10;
        const files = args.filter((a, i) => !a.startsWith('-') && args[i - 1] !== '-n');
        const text = files.length ? await this.readText(files[0], ctx) : (ctx.stdin ?? '');
        if (text === null) return 1;
        const lines = text.split('\n');
        if (lines[lines.length - 1] === '') lines.pop();
        const pick = cmd === 'head' ? lines.slice(0, n) : lines.slice(-n);
        ctx.out(pick.join('\n') + (pick.length ? '\n' : ''));
        return 0;
      }
      case 'wc': {
        const text = plain.length ? await this.readText(plain[0], ctx) : (ctx.stdin ?? '');
        if (text === null) return 1;
        const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
        if (flags.has('l')) ctx.out(`${lines}${plain[0] ? ' ' + plain[0] : ''}\n`);
        else ctx.out(`${lines} ${text.split(/\s+/).filter(Boolean).length} ${text.length}${plain[0] ? ' ' + plain[0] : ''}\n`);
        return 0;
      }
      case 'grep': {
        const [pattern, file] = plain;
        if (!pattern) {
          ctx.err('Usage: grep [-i] text [file]\n');
          return 2;
        }
        const text = file ? await this.readText(file, ctx) : (ctx.stdin ?? '');
        if (text === null) return 1;
        const needle = flags.has('i') ? pattern.toLowerCase() : pattern;
        const hits = text.split('\n').filter((l) => (flags.has('i') ? l.toLowerCase() : l).includes(needle));
        ctx.out(hits.map((h) => h + '\n').join(''));
        return hits.length ? 0 : 1;
      }
      case 'echo':
        ctx.out(args.join(' ') + '\n');
        return 0;
      case 'mkdir':
        for (const d of plain) {
          const full = this.resolve(d);
          if ((await engine.call('exists', full)) && !flags.has('p')) {
            ctx.err(`mkdir: ${d}: File exists\n`);
            return 1;
          }
          await engine.call('mkdir', full);
          await app.refresh(dirName(full));
        }
        return 0;
      case 'touch':
        for (const f of plain) {
          const full = this.resolve(f);
          if (!(await engine.call('exists', full))) await engine.call('write', full, '');
          await app.refresh(dirName(full));
        }
        return 0;
      case 'rm':
        for (const f of plain) {
          const full = this.resolve(f);
          if (full === ROOT || !(full.startsWith(ROOT + '/') || /^\/local\/[^/]+\/./.test(full))) {
            ctx.err(`rm: refusing to remove ${f}\n`);
            return 1;
          }
          if (!(await engine.call('exists', full))) {
            if (!flags.has('f')) ctx.err(`rm: ${f}: No such file or directory\n`);
            if (!flags.has('f')) return 1;
            continue;
          }
          if ((await engine.call('isDir', full)) && !flags.has('r')) {
            ctx.err(`rm: ${f}: is a directory (use rm -r)\n`);
            return 1;
          }
          await engine.call('remove', full);
          await app.refresh(dirName(full));
        }
        return 0;
      case 'cp':
      case 'mv': {
        if (plain.length !== 2) {
          ctx.err(`Usage: ${cmd} from to\n`);
          return 2;
        }
        const from = this.resolve(plain[0]);
        let to = this.resolve(plain[1]);
        if (!(await engine.call('exists', from))) {
          ctx.err(`${cmd}: ${plain[0]}: No such file or directory\n`);
          return 1;
        }
        if (await engine.call('isDir', to)) to = `${to}/${from.slice(from.lastIndexOf('/') + 1)}`;
        if (cmd === 'mv') await engine.call('rename', from, to);
        else {
          if (await engine.call('isDir', from)) {
            ctx.err('cp: copying folders is not supported\n');
            return 1;
          }
          await engine.call('write', to, await engine.call('read', from, true));
        }
        await app.refresh(dirName(from));
        await app.refresh(dirName(to));
        return 0;
      }
      case 'open': {
        const full = this.resolve(plain[0] ?? '');
        if (!(await engine.call('exists', full)) || (await engine.call('isDir', full))) {
          ctx.err(`open: ${plain[0] ?? ''}: not a file\n`);
          return 1;
        }
        app.open(full);
        return 0;
      }
      case 'history':
        ctx.out(this.history.map((h, i) => `${String(i + 1).padStart(4)}  ${h}\n`).join(''));
        return 0;
      case 'R':
      case 'r':
        if (args[0] === '--version') {
          ctx.out(`R version ${app.pythonVersion}, running in your browser (webR).\n`);
          return 0;
        }
        this.write(`${C.bold}R ${app.pythonVersion}${C.reset} running in your browser (webR). ${C.dim}?name opens help · q() goes back to the file shell${C.reset}\n`);
        this.mode = 'repl';
        return 0;
      case 'Rscript':
        return this.rscript(args, ctx);
      case 'shiny': {
        const path = this.resolve(plain[0] ?? 'app.R');
        if (!(await engine.call('exists', path))) {
          ctx.err(`shiny: no app at ${plain[0] ?? 'app.R'}\n`);
          return 1;
        }
        app.openShiny(path);
        ctx.out('The app opens in the App window.\n');
        return 0;
      }
      case 'install':
      case 'install.packages':
        if (!plain.length) {
          ctx.err('Usage: install name [name …]   (CRAN packages)\n');
          return 2;
        }
        return engine.call('install', plain.map((n) => n.replace(/^["'(]+|["')]+$/g, '')), 'term');
      case 'packages': {
        const list: { name: string; version: string; priority: string }[] = await engine.call('installed');
        const w = Math.max(18, ...list.map((p) => p.name.length));
        ctx.out(list.map((p) => `${p.name.padEnd(w)} ${p.version}${p.priority ? `  ${C.dim}(${p.priority})${C.reset}` : ''}\n`).join(''));
        ctx.out(`\n${list.length} packages installed. More install when you use them with library(), or with: install name\n`);
        return 0;
      }
      case 'exit':
        ctx.out('This terminal stays open; close the panel to hide it.\n');
        return 0;
      default:
        if (/\.r$/i.test(cmd)) return this.rscript([cmd, ...args], ctx);
        if (/^[A-Za-z.][\w.]*\s*\(|<-/.test(argv.join(' '))) {
          ctx.err(`That looks like R code. Type ${C.cyan}R${C.red} to open the R console first, or run it with ${C.cyan}Rscript -e "…"${C.red}.\n`);
          return 127;
        }
        ctx.err(`${cmd}: command not found. Type ${C.cyan}help${C.red} to see the available commands.\n`);
        return 127;
    }
  }

  private async rscript(args: string[], ctx: Ctx): Promise<number> {
    if (!args.length) {
      ctx.err('Usage: Rscript file.R [arguments]   or   Rscript -e "code"\n');
      return 2;
    }
    if (args[0] === '--version') {
      ctx.out(`Rscript (R) version ${app.pythonVersion}\n`);
      return 0;
    }
    if (args[0] === '-e') return engine.call('runCode', args.slice(1).join('\n'), [], 'term');
    const path = this.resolve(args[0]);
    if (!(await engine.call('exists', path))) {
      ctx.err(`Fatal error: cannot open file '${args[0]}': No such file or directory\n`);
      return 2;
    }
    return engine.call('runScript', path, args.slice(1), 'term');
  }

  /* ---------------- Tab completion ---------------- */

  private async complete() {
    if (this.pendingInput || this.mode === 'repl') return;
    const before = this.line.slice(0, this.pos);
    const m = /(\S*)$/.exec(before)!;
    const word = m[1];
    const isFirst = !before.slice(0, before.length - word.length).trim();
    const slash = word.lastIndexOf('/');
    const dirPart = slash >= 0 ? word.slice(0, slash + 1) : '';
    const stem = word.slice(slash + 1);
    let options: string[] = [];
    if (isFirst && !dirPart) {
      options = ['R', 'Rscript', 'shiny', 'install', 'packages', 'ls', 'cd', 'pwd', 'cat', 'head', 'tail', 'mkdir', 'touch', 'rm', 'cp', 'mv', 'echo', 'grep', 'wc', 'open', 'clear', 'history', 'help'].filter((c) => c.startsWith(stem));
    } else {
      const dir = this.resolve(dirPart || '.');
      try {
        const items: { name: string; dir: boolean }[] = await engine.call('list', dir);
        options = items.filter((i) => i.name.startsWith(stem)).map((i) => i.name + (i.dir ? '/' : ''));
      } catch {}
    }
    if (!options.length) return;
    if (options.length === 1) {
      const add = options[0].slice(stem.length) + (options[0].endsWith('/') || isFirst ? (isFirst ? ' ' : '') : ' ');
      this.insert(add);
      return;
    }
    let common = options[0];
    for (const o of options) while (!o.startsWith(common)) common = common.slice(0, -1);
    if (common.length > stem.length) return this.insert(common.slice(stem.length));
    this.write('\r\n' + options.join('  ') + '\r\n');
    this.redraw();
  }
}

/** Plots from code run in the terminal and the console. */
export const figureListeners = new Set<(data: Record<string, any>) => void>();

function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === q) q = null;
      cur += ch;
    } else if (ch === '"' || ch === "'") {
      q = ch;
      cur += ch;
    } else if (s.startsWith(sep, i) && (sep !== '|' || s[i + 1] !== '|')) {
      out.push(cur.trim());
      cur = '';
      i += sep.length - 1;
    } else cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

function tokenize(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q: string | null = null;
  let has = false;
  for (const ch of s) {
    if (q) {
      if (ch === q) q = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      q = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (cur || has) out.push(cur);
      cur = '';
      has = false;
    } else cur += ch;
  }
  if (cur || has) out.push(cur);
  return out;
}

const unquote = (s: string) => s.replace(/^(['"])(.*)\1$/, '$2');
