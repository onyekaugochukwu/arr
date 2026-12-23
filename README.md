# arr

R for data science in the browser, with an editor that feels like RStudio and VS Code. Students write R scripts and notebooks, run Shiny apps and use the tidyverse. There's nothing to install, and it works offline. arr is the R sibling of [pycode](https://github.com/onyekaugochukwu/pycode) (Python) and [dbify](https://github.com/onyekaugochukwu/dbify) (SQL).

- **R console:** the terminal opens in an R console, as RStudio does. Values print, `readline()` and `menu()` work, **Ctrl+C** stops a running loop, `?median` shows help and plots go to the Plots window. `q()` switches to a small file shell.
- **Scripts:** a Monaco editor (the editor inside VS Code) with completions, hover help and signature help from R itself, go to definition, rename and red underlines for syntax errors as you type. Press **F5** to run the file, or **Ctrl+Enter** to run the current line or selection in the console. **Format** tidies code with styler.
- **Notebooks:** `.ipynb` files with R code and Markdown cells. Data frames show as tables, plots appear under the cell, and there's a Variables panel. Files are standard Jupyter format (R kernel), so they also open in Jupyter, VS Code and Colab. They export to `.R`.
- **Shiny:** run an `app.R` (or any script that calls `shinyApp()`/`runApp()`) and the app opens in an **App** tab. R serves it inside the browser; nothing is sent to a server.
- **Packages:** 234 CRAN packages ship with arr and work offline. These include the tidyverse (dplyr, ggplot2, tidyr, readr, purrr, stringr, forcats, lubridate), readxl, janitor, skimr, broom, data.table, shiny, bslib, DT, plotly, caret, lme4, rpart, randomForest, e1071, rsample, yardstick, infer, emmeans, car, psych, patchwork, ggrepel, corrplot, DBI/RSQLite, testthat, styler and lintr. Practice data comes too: gapminder, palmerpenguins, nycflights13, babynames and Lahman. `library(x)` installs a package the first time it's used. While online, `install.packages("x")` gets anything else that has been built for the browser from [webR's CRAN mirror](https://repo.r-wasm.org).
- **Errors in plain English:** each common error gets a hint underneath. Examples: a misspelt variable (with "Did you mean…?"), a function from a package that isn't loaded yet (`ggplot()` → load ggplot2), a missing comma or bracket, `} else` on its own line, text used as a number, a missing column, or a file that isn't there.
- **Terminal:** `R`, `Rscript file.R args`, `Rscript -e "code"`, `shiny app.R`, `install pkg`, `packages`, `ls`, `cd`, `cat`, `head`, `tail`, `grep`, `wc`, `mkdir`, `rm`, `cp`, `mv`, `echo`, `open`. Type `help` for the list.
- **Files** are kept in the browser (IndexedDB) on the student's computer. Students can upload files (or drag and drop them) and download them from the Explorer.
- **Protecting work:** every file keeps up to 20 earlier versions (File history, with a diff view). Deleted files go to a recycle bin for 30 days. **Back up** downloads everything as one .zip, which can be restored later or on another computer.
- **Folders on the computer** (Chrome/Edge): *Open folder…* works directly on a real folder, and every change is saved there.
- **Teaching:** exercise cells with a **Check** button (hidden checks you write with *Teacher tools* on), and presentation mode (Ctrl+Alt+P) for projecting.
- **Data:** a table viewer (sort, search, column summaries) for CSV, Excel and data frames from the Variables panel.

R runs on [webR](https://docs.r-wasm.org/webr/) (R 4.6 compiled to WebAssembly), in a background worker so the page stays responsive.

## Runner mode (PairPal)

Opened as `…/arr/?pair=runner` inside another page, arr shows no window. It runs R code that the page sends with `postMessage` and sends every output back: printed text, data frames as tables, plots as pictures, errors with their hints, and `done` when it has finished. [Accord](https://github.com/onyekaugochukwu/accord)'s PairPal uses this mode to run a shared R session in the host's browser. pycode and dbify use the same messages; `src/pair/runner.ts` describes them. Runner files go in `/workspace/pair`, apart from the student's own files.

## Ways to open it

Open the GitHub Pages site in Chrome or Edge (other modern browsers should work too, but the tests run in Chrome). To install it as an app (Chrome or Edge), click the install icon in the address bar. arr then opens from the Start menu or desktop and works offline. The first visit downloads R (about 45 MB). Each package downloads the first time it's used, and then stays available offline. **Settings & help → Save all bundled packages for offline use** saves every bundled package for offline use up front.

Files are stored per browser *and* per address.

## Develop

```bash
npm install
npm run fetch-packages   # downloads the bundled CRAN packages into vendor/repo (needs internet, ~200 MB)
npm run dev
npm run check            # type-check
npm run build            # dist/ (web app, R, packages and service worker)
npm test                 # end-to-end tests in Chrome
```

`fetch-packages` reads the package list in `scripts/fetch-packages.mjs` and adds their dependencies. It then downloads the WebAssembly builds from repo.r-wasm.org for the R version that matches the installed webR. To add packages, edit the list or run `PACKAGES="pkg1 pkg2" npm run fetch-packages`. In a network that needs a proxy, run it with `NODE_USE_ENV_PROXY=1`.

The tests cover the console, readline, plots, help, Ctrl+C, scripts and syntax errors, notebooks, the Variables panel and table viewer, exercise checks, completions, files surviving a reload, backups and working offline. When the packages are present, they also cover dplyr, ggplot2 and a Shiny app (page, plot and reactive output).

## Deploy

Every push to `main` runs `.github/workflows/deploy.yml`. It downloads the packages (cached between runs), type-checks, builds, runs the browser tests and publishes `dist/` to GitHub Pages. To turn it on once, go to the repository's **Settings → Pages** and set **Source** to **GitHub Actions**.

## How it fits together

| Part | Where |
| --- | --- |
| R engine: start-up, console, input, interrupts, plots, packages, files | `src/r/client.ts` |
| R side: running code, notebooks, errors, help, completions, Shiny | `src/r/kernel.R` |
| Plain-English error hints | `src/r/hints.R` |
| Shiny apps (requests and websocket over the service worker) | `src/r/shiny.ts`, `scripts/after-build.mjs` |
| Editor and R language support | `src/editor/` |
| Terminal and R console | `src/terminal/shell.svelte.ts` |
| Notebook | `src/components/Notebook.svelte`, `Output.svelte` |
| Service worker, offline cache and PWA manifest | `scripts/after-build.mjs` |

R can do one thing at a time. arr queues console commands and keeps its own helper calls (the file scan, completions, the Variables panel) from running in the middle of one. Otherwise **Ctrl+C** could cut off the helper's answer.

The service worker adds cross-origin isolation headers, which lets webR share memory with the page. That makes **Ctrl+C** and `readline()` work. Shiny apps run as [shinylive](https://github.com/posit-dev/shinylive) does: the App tab's requests go to the service worker, which hands them to R, and the app's websocket is replaced by a message channel. Thanks to Posit for shinylive (MIT) and webR (MIT).

## License

MIT
