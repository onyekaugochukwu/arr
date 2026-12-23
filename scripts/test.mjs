// End-to-end tests in real Chrome, with dist/ served like GitHub Pages (no special headers:
// the service worker has to provide cross-origin isolation and offline use).
//   npm run build && node scripts/test.mjs      (Chrome from CHROME_PATH or /usr/bin/google-chrome)
// Package tests (tidyverse, Shiny) run when vendor/repo has packages (npm run fetch-packages).
import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { join, extname } from 'node:path';

mkdirSync('test-output', { recursive: true });
const chrome = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const bundled = existsSync('vendor/repo/manifest.json') ? JSON.parse(readFileSync('vendor/repo/manifest.json', 'utf8')).packages : [];
const withPackages = bundled.includes('dplyr') && bundled.includes('ggplot2') && bundled.includes('shiny');
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${!ok && detail ? `\n      ${String(detail).slice(0, 800).replace(/\n/g, '\n      ')}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const types = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.gz': 'application/gzip' };
const server = createServer((req, res) => {
  let f = join('dist', decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  if (!existsSync(f)) {
    res.writeHead(404);
    return res.end('not found');
  }
  res.writeHead(200, { 'Content-Type': types[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'], protocolTimeout: 900000 });
const errors = [];
const p = await browser.newPage();
await p.setViewport({ width: 1400, height: 900 });
p.on('pageerror', (e) => errors.push(e.message));
if (process.env.DEBUG) {
  p.on('framenavigated', (f) => f === p.mainFrame() && console.log('    [navigated]', f.url()));
  p.on('console', (m) => /error|warn/.test(m.type()) && console.log('    [console]', m.text().slice(0, 200)));
}
const E = (fn, ...a) =>
  Promise.race([
    p.evaluate(fn, ...a),
    sleep(Number(process.env.STEP_TIMEOUT ?? 300000)).then(async () => {
      const state = await p.evaluate(async () => {
        const x = window.arr.engine;
        const t = (pr) => Promise.race([pr.then(() => 'ok', (e) => 'err ' + e.message), new Promise((r) => setTimeout(() => r('HANG'), 3000))]);
        return JSON.stringify({ tabs: window.arr.app.tabs?.map((t) => t.path), current: x.current?.code, queue: x.queue?.length, saving: !!x.saving, ev: x.evaluating, cur: !!x.current, waiters: x.idleWaiters.length, evalR: await t(x.r.evalRString('"a"')), fs: await t(x.r.FS.readFile('/workspace/welcome.R')), term: window.arr.terminal.shell.text().slice(-200) });
      }).catch((e) => e.message);
      throw new Error('timed out: ' + String(fn).slice(0, 120) + '\n' + state);
    }),
  ]);
// After a reload arr may reload once more to become cross-origin isolated: wait for that page.
const ready = async () => {
  for (let i = 0; ; i++) {
    try {
      return await p.waitForFunction(() => window.arr?.app.status === 'ready' && window.arr.terminal.shell && crossOriginIsolated, { timeout: 45000 });
    } catch (e) {
      // A reload that raced arr's own start-up reload can leave a page without isolation: reload again.
      if (i >= 2) throw e;
      await p.reload().catch(() => {});
    }
  }
};
const termText = () => E(() => window.arr.terminal.shell.text());
async function waitFor(fn, timeout = 60000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < timeout) {
    v = await fn();
    if (v) return v;
    await sleep(150);
  }
  return v;
}
const waitTerm = (re, timeout) => waitFor(async () => (re.test(await termText()) ? termText() : null), timeout).then((v) => v ?? termText());
async function type(text) {
  await E(() => {
    window.arr.app.panelOpen = true;
    window.arr.app.panel = 'terminal';
  });
  await sleep(100);
  await p.focus('.xterm-helper-textarea');
  await p.keyboard.type(text, { delay: 3 });
  await p.keyboard.press('Enter');
}
const NB = '/workspace/notebooks/01_r_basics.ipynb';

try {
  console.log('\nStart-up');
  const t0 = Date.now();
  await p.goto(url);
  await ready();
  check(`R starts (${((Date.now() - t0) / 1000).toFixed(1)} s)`, true);
  await p.waitForFunction(() => crossOriginIsolated, { timeout: 30000 }).catch(() => {});
  check('the service worker makes the page cross-origin isolated', await E(() => crossOriginIsolated));
  check('R 4.x is running', /^4\.\d+/.test(await E(() => window.arr.app.pythonVersion)));
  const top = await waitFor(() => E(() => (window.arr.app.tree['/workspace'] ?? []).some((f) => f.name === 'welcome.R') && window.arr.app.tree['/workspace'].map((f) => f.name)));
  check('the sample files are created', ['apps', 'data', 'notebooks', 'welcome.R'].every((n) => top?.includes(n)), top);

  console.log('\nConsole');
  await type('x <- c(3, 1, 2); sort(x)');
  check('values print', /\[1\] 1 2 3/.test(await waitTerm(/\[1\] 1 2 3/)));
  await type('mean(xx)');
  const err = await waitTerm(/Hint:/);
  check('errors come with a plain-English hint', /object 'xx' not found/.test(err) && /no variable called xx/.test(err), err.slice(-300));
  await type('name <- readline("Your name? ")');
  await waitTerm(/Your name\? $/m, 10000);
  await type('Ada');
  await type('cat("Hello", name, "\\n")');
  check('readline() shows its question and reads the answer', /Hello Ada/.test(await waitTerm(/Hello Ada/)));
  await type('hist(rnorm(100))');
  check('plots go to the Plots window', /plot shown in the Plots window/.test(await waitTerm(/plot shown/)));
  await type('?median');
  check('?name prints the help page', /Median Value/.test(await waitTerm(/Median Value/)));
  await type('while (TRUE) {}');
  await sleep(1200);
  await p.keyboard.down('Control');
  await p.keyboard.press('c');
  await p.keyboard.up('Control');
  await sleep(800);
  await type('1 + 41');
  check('Ctrl+C stops a running loop', /\[1\] 42/.test(await waitTerm(/\[1\] 42/, 20000)));

  console.log('\nScripts and the file shell');
  await type('q()');
  await type('Rscript -e "cat(sum(1:10), \'\\n\')"');
  check('Rscript -e runs code', /^55\s*$/m.test(await waitTerm(/^55\s*$/m)));
  await E(() => window.arr.engine.call('write', '/workspace/bad.R', 'x <- c(1, 2\ny <- 3\n'));
  await type('Rscript bad.R');
  const bad = await waitTerm(/R found two things side by side/);
  check('a syntax error in a script is explained', /unexpected symbol/.test(bad) && /side by side/.test(bad), bad.slice(-300));
  await E(() => void window.arr.app.open('/workspace/bad.R'));
  const marked = await waitFor(() => E(() => (window.arr.app.problems['/workspace/bad.R'] ?? []).length), 15000);
  check('the editor underlines the syntax error', marked > 0);
  await type('R');

  console.log('\nNotebooks');
  await E((nb) => void window.arr.app.open(nb), NB);
  await p.waitForSelector('.cell', { timeout: 30000 });
  await sleep(800);
  await E(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Run all')).click());
  await waitFor(() => E(() => document.querySelectorAll('.cell img').length > 0 && !document.querySelector('.cell .running, .cell.running')), 60000);
  await sleep(1000);
  const tables = await E(() => document.querySelectorAll('.cell table.dataframe').length);
  check('data frames show as tables', tables >= 2, tables);
  check('plots show under the cell', (await E(() => document.querySelectorAll('.cell img').length)) >= 1);
  await p.screenshot({ path: 'test-output/notebook.png' });
  const vars = await E((nb) => window.arr.engine.call('variables', nb), NB);
  check('the Variables panel lists data frames with their size', vars.some((v) => v.name === 'customers' && v.size === '120 × 8' && v.table), JSON.stringify(vars).slice(0, 300));
  const page = await E((nb) => window.arr.engine.call('framePage', { nb, name: 'customers', offset: 0, limit: 5, sort: 'state', desc: true, query: 'lagos' }), NB);
  check('the table viewer searches and sorts', page.matching > 0 && page.matching < page.total && page.rows.length <= 5, JSON.stringify(page).slice(0, 300));
  const nbJson = JSON.parse(await E((nb) => window.arr.engine.call('read', nb), NB));
  const ex = nbJson.cells.find((c) => c.metadata?.arr?.exercise).metadata.arr.exercise.check;
  const before = await E((nb, ex) => window.arr.engine.call('runCheck', nb, ex), NB, ex);
  check('an unanswered exercise fails its check with a helpful message', !before.ok && /Replace the NA/.test(before.message), JSON.stringify(before));
  await E((nb) => window.arr.engine.call('runCell', nb, 'top_method <- names(which.max(table(payments$method)))', 'cell:x'), NB);
  const after = await E((nb, ex) => window.arr.engine.call('runCheck', nb, ex), NB, ex);
  check('a right answer passes its check', after.ok, JSON.stringify(after));

  console.log('\nEditor help');
  const comp = await E(() => window.arr.engine.call('complete', 'summ', 4));
  check('completions come from R', comp.items.includes('summary'), JSON.stringify(comp).slice(0, 200));
  const sig = await E(() => window.arr.engine.call('signature', 'median', ''));
  check('signature help names the arguments and the help title', sig.params?.[0] === 'x' && /Median/.test(sig.title), JSON.stringify(sig));

  console.log('\nFiles');
  await E(() => window.arr.engine.call('runCode', 'write.csv(head(mtcars), "/workspace/cars.csv")', [], 'term'));
  await sleep(1500);
  await p.reload();
  await ready();
  const kept = await waitFor(() => E(() => window.arr.engine.call('exists', '/workspace/cars.csv')), 20000);
  check('files written by R are still there after a reload', kept);
  const zip = await E(async () => Array.from(await window.arr.engine.call('backup')).length);
  check('a backup .zip is made', zip > 1000, zip);
  const restored = await E(async () => window.arr.engine.call('restore', await window.arr.engine.call('backup'), false));
  check('a backup can be restored', restored > 5, restored);

  console.log('\nOffline');
  await p.setOfflineMode(true);
  await p.reload();
  await ready().catch(() => {});
  check('arr opens and runs R with no internet', (await E(() => window.arr?.app.status)) === 'ready');
  await p.setOfflineMode(false);

  if (withPackages) {
    console.log('\nPackages');
    await E(() => void window.arr.app.open('/workspace/notebooks/02_tidyverse.ipynb'));
    await p.waitForSelector('.cell', { timeout: 30000 });
    await sleep(800);
    // Both notebooks are open now: work in the one whose title is "The tidyverse…".
    const inTidy = `[...document.querySelectorAll('.nb')].find((n) => n.innerText.includes('The tidyverse with Naija Mart'))`;
    await waitFor(() => E((q) => !!eval(q), inTidy), 30000);
    await E((q) => [...eval(q).querySelectorAll('button')].find((b) => b.textContent.includes('Run all')).click(), inTidy);
    await waitFor(() => E((q) => eval(q).querySelectorAll('.cell img').length > 0, inTidy), 240000);
    const out = await E((q) => eval(q).innerText, inTidy);
    check('dplyr installs from the bundled packages and runs', /Rows: 120/.test(out) && /Computers/.test(out), out.slice(0, 400));
    check('ggplot2 draws in a notebook', (await E((q) => eval(q).querySelectorAll('.cell img').length, inTidy)) >= 1);
    await p.screenshot({ path: 'test-output/tidyverse.png' });

    console.log('\nShiny');
    if (process.env.DEBUG) await E(() => { window.__events = []; window.arr.engine.on((e) => window.__events.push(JSON.stringify(e).slice(0, 300))); });
    await E(() => void window.arr.app.openShiny('/workspace/apps/sales/app.R'));
    await p.waitForSelector('.shiny iframe', { timeout: 240000 }).catch(async (e) => {
      console.log((await termText()).slice(-1500));
      if (process.env.DEBUG) console.log(await p.evaluate(() => window.__events.join('\n')));
      console.log(await p.evaluate(() => { const x = window.arr.engine; return JSON.stringify({ tabs: window.arr.app.tabs?.map((t) => t.path), current: x.current?.code, target: x.current?.target, queue: x.queue.map((j) => j.code), ev: x.evaluating, waiters: x.idleWaiters.length }); }));
      console.log(await p.evaluate(() => window.arr.engine.r.evalRString('paste(capture.output(tryCatch(.arr$shiny_open("/workspace/apps/sales/app.R"), error = function(e) paste("ERROR", conditionMessage(e)))), collapse = "\\n")').catch((e) => e.message)));
      await p.screenshot({ path: 'test-output/shiny-fail.png' });
      throw e;
    });
    const frame = await waitFor(async () => p.frames().find((f) => /__shiny\//.test(f.url())), 30000);
    const loaded = await waitFor(async () => (await frame?.evaluate(() => document.body?.innerText ?? '').catch(() => ''))?.includes('Naija Mart orders'), 60000);
    check('a Shiny app opens in the App tab', loaded);
    const plotted = await waitFor(async () => frame?.evaluate(() => !!document.querySelector('#fees img')).catch(() => false), 60000);
    check('the app draws its plot (the server side is running)', plotted);
    const summary = await waitFor(async () => frame?.evaluate(() => document.querySelector('#summary')?.textContent ?? '').catch(() => ''), 30000);
    check('reactive outputs update', /orders, average fee/.test(summary ?? ''), summary);
    await p.screenshot({ path: 'test-output/shiny.png' });
  } else console.log('\n(Package and Shiny tests skipped: run npm run fetch-packages first.)');

  console.log('\nRunner mode (PairPal in Accord)');
  {
    // A page on another address embeds arr as a runner, as Accord does.
    const parentServer = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<!doctype html><iframe id=f src="${url}?pair=runner"></iframe><script>
        window.msgs = []; addEventListener('message', (e) => e.data?.pp === 1 && msgs.push(e.data));
        window.send = (m) => document.getElementById('f').contentWindow.postMessage({ pp: 1, ...m }, '*');
      </script>`);
    });
    await new Promise((r) => parentServer.listen(0, '127.0.0.1', r));
    const host = await browser.newPage();
    await host.goto(`http://127.0.0.1:${parentServer.address().port}/`);
    const ready = await waitFor(async () => {
      await host.evaluate(() => send({ type: 'hello' }));
      return host.evaluate(() => msgs.find((m) => m.type === 'ready'));
    }, 120000);
    check('the runner says hello with its R version', ready?.lang === 'r' && /^R 4/.test(ready.version), JSON.stringify(ready));
    await host.evaluate(() => send({ type: 'run', id: 'a', code: 'x <- c(4, 8)\nmean(x)' }));
    await host.evaluate(() => send({ type: 'run', id: 'b', code: 'mean(xx)' }));
    const outs = await waitFor(() => host.evaluate(() => (msgs.some((m) => m.type === 'done' && m.id === 'b') ? msgs : null)), 60000);
    check('code sent to the runner runs and its output comes back', outs?.some((m) => m.id === 'a' && m.type === 'display' && m.data['text/plain'] === '[1] 6'), JSON.stringify(outs).slice(0, 400));
    check('errors come back with their hint', outs?.some((m) => m.id === 'b' && m.type === 'display' && /Did you mean `x`/.test(m.data['text/markdown'] ?? '')));
    await host.close();
    parentServer.close();
  }

  check('no errors on the page', !errors.length, errors.join('\n'));
} catch (e) {
  check('tests ran to the end', false, e?.stack ?? e);
  await p.screenshot({ path: 'test-output/failure.png' }).catch(() => {});
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
