// Downloads the CRAN packages that ship with arr, with everything they depend on, from webR's
// CRAN mirror (repo.r-wasm.org: CRAN packages built for the browser). They are written to
// vendor/repo/ as a CRAN-style repository, hosted with the app so they install without
// reaching CRAN and work offline once cached.
//
//   npm run fetch-packages            # the default list below
//   PACKAGES="sf terra" npm run fetch-packages   # extra packages on top
import { createWriteStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const webrVersion = JSON.parse(readFileSync('node_modules/webr/package.json', 'utf8')).version;
// The R version this webR runs (packages are built per R minor version). So far webR 0.X has
// shipped R 4.X (webR 0.6.1 runs R 4.6.0); set R_VERSION if that ever changes.
const R = process.env.R_VERSION || `4.${webrVersion.split('.')[1]}`;
const MIRROR = 'https://repo.r-wasm.org';
const CONTRIB = `bin/emscripten/contrib/${R}`;
const OUT = `vendor/repo/${CONTRIB}`;

/** What students reach for in a data-science course. Their dependencies come along automatically. */
const WANTED = [
  // the tidyverse and friends
  'tidyverse', 'dplyr', 'ggplot2', 'tidyr', 'readr', 'purrr', 'tibble', 'stringr', 'forcats', 'lubridate',
  'readxl', 'writexl', 'janitor', 'skimr', 'broom', 'modelr', 'scales', 'glue', 'jsonlite', 'data.table',
  'nanoparquet', 'hms',
  // charts
  'patchwork', 'ggrepel', 'viridisLite', 'RColorBrewer', 'corrplot', 'ggthemes', 'GGally',
  // apps, reports and interactive output
  'shiny', 'bslib', 'DT', 'plotly', 'htmlwidgets', 'knitr', 'markdown',
  // statistics and models
  'car', 'psych', 'lme4', 'rpart', 'rpart.plot', 'randomForest', 'e1071', 'caret', 'rsample', 'yardstick',
  'infer', 'emmeans', 'effectsize', 'performance',
  // practice data
  'gapminder', 'palmerpenguins', 'nycflights13', 'babynames', 'Lahman',
  // databases, testing and tidy code
  'DBI', 'RSQLite', 'testthat', 'styler', 'lintr',
  ...(process.env.PACKAGES || '').split(/[\s,]+/).filter(Boolean),
];

// The mirror is on S3, which answers 403 (not 404) for a file that isn't there.
async function get(url, optional = false) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (res.status === 404 || (optional && res.status === 403)) return null;
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      return res;
    } catch (err) {
      if (attempt >= 4) throw new Error(`Could not download ${url}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

function parseDcf(text) {
  return text
    .split(/\n\s*\n/)
    .filter((b) => b.trim())
    .map((block) => {
      const rec = {};
      let key = null;
      for (const line of block.split('\n')) {
        if (/^\s/.test(line) && key) rec[key] += ' ' + line.trim();
        else {
          const i = line.indexOf(':');
          key = line.slice(0, i);
          rec[key] = line.slice(i + 1).trim();
        }
      }
      rec.__raw = block.trim();
      return rec;
    });
}

const deps = (rec) =>
  ['Depends', 'Imports', 'LinkingTo']
    .flatMap((f) => (rec[f] || '').split(','))
    .map((d) => d.trim().replace(/\s*\(.*$/, ''))
    .filter((d) => d && d !== 'R');

console.log(`webR ${webrVersion}, R ${R}: reading ${MIRROR}/${CONTRIB}/PACKAGES`);
const index = await get(`${MIRROR}/${CONTRIB}/PACKAGES`);
if (!index) throw new Error('The package index was not found. Is R_VERSION right for this webR?');
const records = new Map(parseDcf(await index.text()).map((r) => [r.Package, r]));

// Packages that are part of R itself (base and recommended) come with webR.
const builtIn = new Set(['base', 'compiler', 'datasets', 'graphics', 'grDevices', 'grid', 'methods', 'parallel', 'splines', 'stats', 'stats4', 'tcltk', 'tools', 'utils', 'webr']);

const chosen = new Map();
const missing = [];
const queue = [...WANTED];
while (queue.length) {
  const name = queue.shift();
  if (chosen.has(name) || builtIn.has(name)) continue;
  const rec = records.get(name);
  if (!rec) {
    if (!missing.includes(name)) missing.push(name);
    continue;
  }
  chosen.set(name, rec);
  queue.push(...deps(rec));
}

mkdirSync(OUT, { recursive: true });
let bytes = 0;
let n = 0;
for (const rec of chosen.values()) {
  const base = `${rec.Package}_${rec.Version}`;
  // .tgz is the package; .data/.js.metadata are a ready-to-mount image webR uses when present.
  for (const ext of ['.tgz', '.data', '.js.metadata']) {
    const file = `${OUT}/${base}${ext}`;
    if (existsSync(file) && statSync(file).size > 0) {
      bytes += statSync(file).size;
      continue;
    }
    const res = await get(`${MIRROR}/${CONTRIB}/${base}${ext}`, ext !== '.tgz');
    if (!res) {
      if (ext === '.tgz') throw new Error(`${base}.tgz is listed but missing from the mirror`);
      continue;
    }
    await pipeline(Readable.fromWeb(res.body), createWriteStream(file));
    bytes += statSync(file).size;
  }
  n++;
  if (n % 20 === 0) console.log(`  ${n}/${chosen.size} packages`);
}

const dcf = [...chosen.values()].sort((a, b) => a.Package.localeCompare(b.Package)).map((r) => r.__raw).join('\n\n') + '\n';
writeFileSync(`${OUT}/PACKAGES`, dcf);
writeFileSync(`${OUT}/PACKAGES.gz`, gzipSync(dcf));
writeFileSync('vendor/repo/manifest.json', JSON.stringify({ r: R, webr: webrVersion, packages: [...chosen.keys()].sort() }, null, 2));
console.log(`${chosen.size} packages (${(bytes / 1048576).toFixed(0)} MB) in vendor/repo.`);
if (missing.length) console.log(`Not available for the browser (skipped): ${missing.join(', ')}`);
